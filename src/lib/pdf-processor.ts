import { google } from "@ai-sdk/google";
import { generateText, Output } from "ai";
import { AllSchedulesSchema, PoolScheduleSchema, type PoolSchedule } from "./schedule-schema";
import { trackUsage } from "./llm-usage";

// EXTRACT_MODEL in the environment overrides this, to try another model without a code change
const EXTRACT_MODEL = process.env.EXTRACT_MODEL || "gemini-3.5-flash-lite";

export type ExtractHints = {
	pdfScheduleUrl?: string;
	sfRecParkUrl?: string;
	expectedPoolName?: string;
	/** labels the usage record; the caller knows which pool this is */
	poolId?: string;
	pdfHash?: string;
	/**
	 * The PDF's table cells read from its text layer (formatDayCells), which
	 * pins down what the image shows: which day column each cell sits in and
	 * which programs share it.
	 */
	cells?: string;
};

const SYSTEM_PROMPT = `
You are an expert data extractor for San Francisco public pool schedules.
Extract exactly the fields required by the provided JSON schema.
Important rules:
- Output must be valid JSON that strictly conforms to the schema.
- Use 12-hour time format 'h:mm[a|p]' for startTime and endTime (e.g., '9:00a', '2:15p'). No spaces.
- dayOfWeek must be one of Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday.
- Times and dates should be interpreted in Pacific Time.
- Try to extract scheduleSeason, scheduleStartDate (YYYY-MM-DD), scheduleEndDate (YYYY-MM-DD), and pool-level lanes from context if present; if not present, set them to null.
- A season that runs from December into January ends in the year after it starts: 'WINTER HOLIDAY 2026 (December 15-January 2)' is 2026-12-15 to 2027-01-02, and its January closures are in 2027 too.
- Keep program names exactly as written in the PDF (no normalization at this stage).
- If a single time block shows MULTIPLE programs sharing the same start/end time (e.g., 'Senior Lap Swim (6)' and 'Lap Swim (4)' stacked in the same box), you MUST output SEPARATE program entries: one per program, each with the same startTime/endTime and its own lanes value.
- If a program in a shared block runs to a different time (e.g., '(Lap swim until 4pm)'), give that program its own entry with that end time.
- Only output a session for a day whose column actually shows it. An empty cell means nothing runs then; never fill it from a neighboring day.
- When a program name includes a lane count in parentheses, e.g., 'Lap Swim (8)', set the per-program 'lanes' field to that number.
- If the block shows one program across all lanes (e.g., 'Lap Swim (10)'), set 'lanes' to that number. If no per-program lane count is shown, leave 'lanes' as null.
- If the text indicates a pool section like '(shallow)', '(deep)', '(Main Pool)' or '(2 lanes + Small Pool)', put that text in notes, not in programName. Everything else in parentheses stays in programName as written, including lane counts like '(6)' and levels like '(Beginner/Intermediate)'.
- Closure notices ('Pool CLOSED every 4th Thursday for staff training', 'Closed for In-Service August 22') are not sessions; don't output them as programs.
- Instead, list every closure the PDF's notes announce in scheduledClosures: holidays ('All city pools will be closed on Oct. 12 for Indigenous Peoples Day'), training or in-service days, and maintenance closures. Notices that say all city pools or all pools are closed apply to this pool too.
  - One entry per date, or per consecutive range ('Nov. 26 and 27' or '11/2-11/21' is one entry with startDate and endDate). A list like '9/7, 10/12, 11/11' is three entries.
  - Dates are YYYY-MM-DD in the schedule's year; a range that says the pool reopens on a date ends the day before it.
  - When only part of the day is closed ('Pool closed 12pm-2pm 8/27, 9/24, 10/22'), set startTime and endTime to that window; otherwise leave both null.
  - An early close ('Programs will end at 5 pm on 12/24 and 12/31', 'pool closes at 5:00pm on December 24') closes the rest of each of those days: startTime '5:00p', endTime '11:59p'.
  - A recurring rule with its dates listed ('every 4th Thursday: 8/27, 9/24, 10/22') becomes those dates. A recurring rule with no dates listed ('closed every 4th Thursday of the month') is left out: only output dates the PDF prints.
  - reason names the holiday or says why, e.g. 'Veterans Day', 'Thanksgiving' or 'staff training', never a date or a generic word like 'holidays'. When the PDF lists holiday dates without naming them, name the US holiday each date observes (10/12 is 'Indigenous Peoples Day'), or write 'Holiday' if you can't tell.
  - Closures of a single program (a note on one session saying 'CLOSED 10/22') stay in that program's notes, not here.
  - If the PDF announces no closures, return an empty array.`;

function cellsText(cells: string | undefined): string {
	if (!cells) return "";
	return `
The PDF's text layer, read cell by cell. Each line is one day's column, top to bottom, with cells separated by " | ". Every session you output must come from one of these cells, on that day:
${cells}`;
}

function extractInstructions(hints: ExtractHints | undefined): string {
	return `
Extract the complete weekly schedule from the attached pool schedule PDF.
Return a JSON array with a single pool object.
${hints?.expectedPoolName ? `This PDF is the schedule for "${hints.expectedPoolName}". Use this to set the pool's name; do not output a different pool.` : ""}
If known, set pdfScheduleUrl to: ${hints?.pdfScheduleUrl ?? ""}
If known, set sfRecParkUrl to: ${hints?.sfRecParkUrl ?? ""}`;
}

function runExtraction(pdfBuffer: Buffer, text: string, task: string, hints: ExtractHints | undefined): Promise<PoolSchedule[]> {
	const meta = {
		task,
		subject: hints?.poolId ?? hints?.expectedPoolName ?? "unknown",
		model: EXTRACT_MODEL,
		pdfHash: hints?.pdfHash,
	};
	const call = () => generateText({
		model: google(EXTRACT_MODEL),
		output: Output.array({ element: PoolScheduleSchema }),
		// deterministic extraction: avoid run-to-run drift on ambiguous cells
		temperature: 0,
		// retry transient API failures (429/5xx/network) with backoff
		maxRetries: 3,
		system: SYSTEM_PROMPT,
		messages: [
			{
				role: "user",
				content: [
					{ type: "text", text },
					{ type: "file", mediaType: "application/pdf", data: pdfBuffer },
				],
			},
		],
	});

	// validate again just to be safe
	return trackUsage(meta, call, (result) => AllSchedulesSchema.parse(result.output));
}

export async function extractScheduleFromPdf(pdfBuffer: Buffer, hints?: ExtractHints): Promise<PoolSchedule[]> {
	return runExtraction(pdfBuffer, extractInstructions(hints) + cellsText(hints?.cells), "pdf-extract", hints);
}

/**
 * Second pass after grounding found problems: the model gets its own output
 * back with the list of disagreements and returns a corrected extraction.
 */
export async function repairScheduleFromPdf(
	pdfBuffer: Buffer,
	previous: PoolSchedule[],
	issues: string[],
	hints?: ExtractHints
): Promise<PoolSchedule[]> {
	const text = `${extractInstructions(hints)}${cellsText(hints?.cells)}

A previous extraction of this PDF returned the JSON below, but checking it against the PDF's text found these problems:
${issues.map((issue) => `- ${issue}`).join("\n")}

Return the complete corrected extraction. Fix each problem from what the PDF shows: remove sessions it doesn't print, correct times and names, and add sessions that were missed. Keep everything else unchanged.

${JSON.stringify(previous)}`;
	return runExtraction(pdfBuffer, text, "pdf-extract", hints);
}
