// tests for closures.ts
import { describe, it, expect } from "@jest/globals";
import {
	detectClosure,
	parseDateRange,
	isClosureActive,
	hasClosureEnded,
	pacificToday,
	formatClosurePeriod,
	checkClosureSanity,
	mergeClosure,
	checkScheduledClosure,
	formatScheduledClosure,
	scheduledClosuresOn,
	readReopening,
	describeClosure,
	closuresNotSuperseded,
	reopeningLine,
	type ClosureEnrichment,
	type ScheduledClosure,
} from "./closures";

const opts = { referenceDate: "2026-09-04" };

describe("parseDateRange", () => {
	it("reads the document-title style range", () => {
		// the shape SF Rec & Park uses for notice PDFs
		expect(parseDateRange("Garfield Pool Maintenance Closure 8-14_9-7 2026", 2026)).toEqual({
			startDate: "2026-08-14",
			endDate: "2026-09-07",
		});
	});

	it("prefers a year written in the text over the reference year", () => {
		const r = parseDateRange("Closure 8-14_9-7 2027", 2026);
		expect(r.startDate).toBe("2027-08-14");
	});

	it("reads a named month range", () => {
		expect(parseDateRange("Closed August 14 - September 7, 2026", 2026)).toEqual({
			startDate: "2026-08-14",
			endDate: "2026-09-07",
		});
	});

	it("reads a range written with 'through' and abbreviated months", () => {
		expect(parseDateRange("Closed Aug 14 through Sept 7", 2026)).toEqual({
			startDate: "2026-08-14",
			endDate: "2026-09-07",
		});
	});

	it("reads a range within one month", () => {
		expect(parseDateRange("Closed December 22 - 26", 2026)).toEqual({
			startDate: "2026-12-22",
			endDate: "2026-12-26",
		});
	});

	it("reads an end-only range", () => {
		expect(parseDateRange("Pool closed through September 7", 2026)).toEqual({
			startDate: null,
			endDate: "2026-09-07",
		});
	});

	it("ends a from/reopen closure the day before it reopens", () => {
		expect(
			parseDateRange(
				"Please note, North Beach Pool will be closed for its annual maintenance from October 13 and reopen on November 2.",
				2026
			)
		).toEqual({ startDate: "2026-10-13", endDate: "2026-11-01" });
	});

	it("reads numeric dates the way the Rossi notice writes them", () => {
		expect(
			parseDateRange(
				"Please note, Rossi Pool will be closed for its annual maintenance from 11/2 and reopen on 11/22. For schedules of our other pools please visit:",
				2026
			)
		).toEqual({ startDate: "2026-11-02", endDate: "2026-11-21" });
		expect(parseDateRange("Pool closed 12/20 - 1/5", 2026)).toEqual({ startDate: "2026-12-20", endDate: "2027-01-05" });
		expect(parseDateRange("Pool closed through 9/7", 2026)).toEqual({ startDate: null, endDate: "2026-09-07" });
		expect(parseDateRange("Pool closed for repairs, reopens 9/8", 2026)).toEqual({ startDate: null, endDate: "2026-09-07" });
	});

	it("leaves a time range alone", () => {
		expect(parseDateRange("Pool closed 12pm-2pm for training", 2026)).toEqual({ startDate: null, endDate: null });
	});

	it("ends a reopen-only closure the day before it reopens", () => {
		expect(parseDateRange("Pool closed for repairs, reopens September 8", 2026)).toEqual({
			startDate: null,
			endDate: "2026-09-07",
		});
	});

	it("rolls the end into the next year when the range wraps", () => {
		expect(parseDateRange("Closure 12-20_1-5", 2026)).toEqual({
			startDate: "2026-12-20",
			endDate: "2027-01-05",
		});
	});

	it("rejects impossible dates", () => {
		expect(parseDateRange("Closure 2-30_3-1", 2026).startDate).toBeNull();
	});

	it("returns nulls when there is no date", () => {
		expect(parseDateRange("Pool closed for maintenance", 2026)).toEqual({
			startDate: null,
			endDate: null,
		});
	});
});

describe("detectClosure", () => {
	it("detects the Garfield maintenance closure from its document title", () => {
		const c = detectClosure("Garfield Pool Maintenance Closure 8-14_9-7 2026", opts);
		expect(c).not.toBeNull();
		expect(c!.startDate).toBe("2026-08-14");
		expect(c!.endDate).toBe("2026-09-07");
		expect(c!.indefinite).toBe(false);
	});

	it("detects an indefinite closure", () => {
		const c = detectClosure("Mission Pool is closed until further notice", opts);
		expect(c).not.toBeNull();
		expect(c!.indefinite).toBe(true);
		expect(c!.endDate).toBeNull();
	});

	it("carries the source PDF url through", () => {
		const c = detectClosure("Pool Closure 8-14_9-7 2026", {
			...opts,
			sourceUrl: "https://sfrecpark.org/DocumentCenter/View/29808",
		});
		expect(c!.sourceUrl).toBe("https://sfrecpark.org/DocumentCenter/View/29808");
	});

	it("ignores text that is not about a closure", () => {
		expect(detectClosure("Please note that registration opens Sept 7", opts)).toBeNull();
	});

	it("ignores a closure with no stated duration", () => {
		// not enough to hide a whole schedule over
		expect(detectClosure("The pool is closed for maintenance", opts)).toBeNull();
	});

	it("ignores closures of parts of the facility", () => {
		expect(
			detectClosure("The locker room is closed August 14 - September 7", opts)
		).toBeNull();
		expect(detectClosure("Diving board closed through Sept 7", opts)).toBeNull();
	});

	it("ignores a holiday closure", () => {
		// one-day observances shouldn't blank out a schedule
		expect(
			detectClosure("All pools closed Friday, June 19 in observance of Juneteenth", opts)
		).toBeNull();
	});
});

describe("isClosureActive", () => {
	const closure = detectClosure("Pool Closure 8-14_9-7 2026", opts)!;

	it("is active inside the range", () => {
		expect(isClosureActive(closure, "2026-09-04")).toBe(true);
	});

	it("is active on the boundary days", () => {
		expect(isClosureActive(closure, "2026-08-14")).toBe(true);
		expect(isClosureActive(closure, "2026-09-07")).toBe(true);
	});

	it("expires on its own once the end date passes", () => {
		expect(isClosureActive(closure, "2026-09-08")).toBe(false);
	});

	it("is not yet active before it starts", () => {
		expect(isClosureActive(closure, "2026-08-13")).toBe(false);
	});

	it("treats an indefinite closure as ongoing", () => {
		const indefinite = detectClosure("Closed until further notice", opts)!;
		expect(isClosureActive(indefinite, "2030-01-01")).toBe(true);
	});
});

describe("formatClosurePeriod", () => {
	it("formats a full range", () => {
		expect(formatClosurePeriod(detectClosure("Closure 8-14_9-7 2026", opts)!)).toBe(
			"Aug 14 – Sep 7"
		);
	});

	it("formats an end-only closure", () => {
		expect(formatClosurePeriod(detectClosure("Closed through September 7, 2026", opts)!)).toBe(
			"through Sep 7"
		);
	});

	it("formats an indefinite closure", () => {
		expect(formatClosurePeriod(detectClosure("Closed until further notice", opts)!)).toBe(
			"until further notice"
		);
	});
});

describe("checkClosureSanity", () => {
	const base = detectClosure("Pool Closure 8-14_9-7 2026", opts)!;

	it("accepts a normal closure", () => {
		expect(checkClosureSanity(base, "2026-09-04")).toBeNull();
	});

	it("accepts an indefinite closure without dates", () => {
		expect(checkClosureSanity(detectClosure("Closed until further notice", opts)!, "2026-09-04"))
			.toBeNull();
	});

	it("rejects a range that ends before it starts", () => {
		expect(
			checkClosureSanity({ ...base, startDate: "2026-09-07", endDate: "2026-08-14" }, "2026-09-04")
		).toMatch(/ends before/);
	});

	it("rejects an implausibly long closure", () => {
		expect(
			checkClosureSanity({ ...base, startDate: "2026-01-01", endDate: "2028-01-01" }, "2026-09-04")
		).toMatch(/spans/);
	});

	it("rejects a closure ending years in the future", () => {
		expect(
			checkClosureSanity({ ...base, startDate: null, endDate: "2031-01-01" }, "2026-09-04")
		).toMatch(/implausibly far off/);
	});

	it("rejects a closure that ended long ago", () => {
		expect(
			checkClosureSanity({ ...base, startDate: null, endDate: "2020-01-01" }, "2026-09-04")
		).toMatch(/long past/);
	});
});

describe("mergeClosure", () => {
	const mergeOpts = { today: "2026-09-04", rawText: "Pool Closure 8-14_9-7 2026" };
	const pattern = detectClosure("Pool Closure 8-14_9-7 2026", opts)!;

	function enrichment(overrides: Partial<ClosureEnrichment> = {}): ClosureEnrichment {
		return {
			isClosure: true,
			scope: "whole-pool",
			startDate: "2026-08-14",
			endDate: "2026-09-07",
			indefinite: false,
			reason: "maintenance",
			summary: "Closed for maintenance until September 7.",
			confidence: 0.95,
			...overrides,
		};
	}

	it("fills a start the patterns missed from the model", () => {
		const endOnly = detectClosure("Pool closed through September 7", opts)!;
		const merged = mergeClosure(endOnly, enrichment(), mergeOpts)!;
		expect(merged.startDate).toBe("2026-08-14");
		expect(merged.endDate).toBe("2026-09-07");
	});

	it("ignores a model start that falls after the end", () => {
		const endOnly = detectClosure("Pool closed through September 7", opts)!;
		const merged = mergeClosure(endOnly, enrichment({ startDate: "2026-09-10" }), mergeOpts)!;
		expect(merged.startDate).toBeNull();
	});

	it("keeps the pattern reading when there is no enrichment", () => {
		expect(mergeClosure(pattern, null, mergeOpts)).toBe(pattern);
	});

	it("adds the reason and summary without moving the dates", () => {
		const merged = mergeClosure(pattern, enrichment(), mergeOpts)!;
		expect(merged.startDate).toBe("2026-08-14");
		expect(merged.endDate).toBe("2026-09-07");
		expect(merged.reason).toBe("maintenance");
		expect(merged.summary).toMatch(/maintenance/);
		expect(merged.source).toBe("pattern+model");
		expect(merged.suppressPrograms).toBe(true);
	});

	it("keeps the pattern's dates when the model disagrees, and records it", () => {
		const merged = mergeClosure(pattern, enrichment({ endDate: "2026-10-31" }), mergeOpts)!;
		// the pattern read text we can point at; the model's date does not win
		expect(merged.endDate).toBe("2026-09-07");
		expect(merged.disagreement).toMatch(/2026-10-31/);
		expect(merged.suppressPrograms).toBe(true);
	});

	it("lets the model veto suppression by reading a closure as partial", () => {
		const merged = mergeClosure(pattern, enrichment({ scope: "partial" }), mergeOpts)!;
		expect(merged.suppressPrograms).toBe(false);
		expect(merged.disagreement).toMatch(/partial/);
	});

	it("lets the model veto suppression by rejecting the closure entirely", () => {
		const merged = mergeClosure(pattern, enrichment({ isClosure: false }), mergeOpts)!;
		expect(merged.suppressPrograms).toBe(false);
	});

	it("accepts a confident model-only closure the patterns missed", () => {
		const merged = mergeClosure(null, enrichment(), mergeOpts)!;
		expect(merged.source).toBe("model");
		expect(merged.suppressPrograms).toBe(true);
		expect(merged.endDate).toBe("2026-09-07");
	});

	it("refuses a model-only closure below the confidence bar", () => {
		expect(mergeClosure(null, enrichment({ confidence: 0.5 }), mergeOpts)).toBeNull();
	});

	it("refuses a model-only partial closure", () => {
		expect(mergeClosure(null, enrichment({ scope: "partial" }), mergeOpts)).toBeNull();
	});

	it("keeps a model-only closure visible but harmless when its dates fail sanity", () => {
		// a hallucinated range must never blank a schedule
		const merged = mergeClosure(
			null,
			enrichment({ startDate: "2026-09-07", endDate: "2026-08-14" }),
			mergeOpts
		)!;
		expect(merged.suppressPrograms).toBe(false);
		expect(merged.disagreement).toMatch(/sanity/);
	});
});

describe("hasClosureEnded", () => {
	const closure = detectClosure("Pool Closure 10-13_11-1 2026", opts)!;

	it("is false before and during the closure, true after its last day", () => {
		expect(hasClosureEnded(closure, "2026-10-09")).toBe(false);
		expect(hasClosureEnded(closure, "2026-11-01")).toBe(false);
		expect(hasClosureEnded(closure, "2026-11-02")).toBe(true);
	});

	it("never ends an indefinite closure", () => {
		expect(hasClosureEnded(detectClosure("Closed until further notice", opts)!, "2030-01-01")).toBe(false);
	});
});

describe("pacificToday", () => {
	it("gives the San Francisco date, not the UTC one", () => {
		// 2026-10-09 05:00 UTC is still the evening of Oct 8 in San Francisco
		expect(pacificToday(new Date("2026-10-09T05:00:00Z"))).toBe("2026-10-08");
		expect(pacificToday(new Date("2026-10-09T08:00:00Z"))).toBe("2026-10-09");
	});
});

describe("scheduled closures", () => {
	const holiday = (overrides: Partial<ScheduledClosure> = {}): ScheduledClosure => ({
		startDate: "2026-10-12",
		endDate: "2026-10-12",
		startTime: null,
		endTime: null,
		reason: "Indigenous Peoples Day",
		...overrides,
	});
	const season = { startDate: "2026-09-01", endDate: "2026-12-12" };

	it("accepts a holiday, a range and a time window inside the season", () => {
		expect(checkScheduledClosure(holiday(), season)).toBeNull();
		expect(checkScheduledClosure(holiday({ startDate: "2026-11-26", endDate: "2026-11-27" }), season)).toBeNull();
		expect(checkScheduledClosure(holiday({ startTime: "12:00p", endTime: "2:00p" }), season)).toBeNull();
		expect(checkScheduledClosure(holiday(), {})).toBeNull();
	});

	it("rejects dates that would hide sessions on a misread", () => {
		expect(checkScheduledClosure(holiday({ startDate: "2026-02-30", endDate: "2026-02-30" }), {})).toBe("not a real date");
		expect(checkScheduledClosure(holiday({ endDate: "2026-10-11" }), season)).toBe("ends before it starts");
		expect(checkScheduledClosure(holiday({ endDate: "2026-12-31" }), season)).toMatch(/spans/);
		expect(checkScheduledClosure(holiday({ startTime: "12:00p" }), season)).toMatch(/time window/);
		// a year misread as last year's holiday
		expect(checkScheduledClosure(holiday({ startDate: "2025-10-12", endDate: "2025-10-12" }), season)).toMatch(
			/before the season/
		);
		expect(checkScheduledClosure(holiday({ startDate: "2027-01-01", endDate: "2027-01-01" }), season)).toMatch(
			/after the season/
		);
	});

	it("finds the closures covering a date", () => {
		const thanksgiving = holiday({ startDate: "2026-11-26", endDate: "2026-11-27", reason: "Thanksgiving" });
		expect(scheduledClosuresOn([holiday(), thanksgiving], "2026-11-27")).toEqual([thanksgiving]);
		expect(scheduledClosuresOn([holiday()], "2026-10-13")).toEqual([]);
		expect(scheduledClosuresOn(null, "2026-10-12")).toEqual([]);
	});

	it("formats a day, a range and a window", () => {
		expect(formatScheduledClosure(holiday())).toBe("Oct 12");
		expect(formatScheduledClosure(holiday({ startDate: "2026-11-26", endDate: "2026-11-27" }))).toBe("Nov 26 – 27");
		expect(formatScheduledClosure(holiday({ startDate: "2026-10-30", endDate: "2026-11-02" }))).toBe(
			"Oct 30 – Nov 2"
		);
		expect(formatScheduledClosure(holiday({ startTime: "12:00p", endTime: "2:00p" }))).toBe("Oct 12, 12:00p–2:00p");
	});
});

// Mission's notice once its outdoor season ended, December 2026
const MISSION_SEASON =
	"Mission Pool is closed for the season. We appreciate your use of the facility and your continuous support. " +
	"We had a great season and hope you did too. The pool will reopen for 2027 season in mid-May.";

describe("seasonal closures", () => {
	it("reads a pool closed for the season as closed until it reopens", () => {
		const c = detectClosure(MISSION_SEASON, { referenceDate: "2026-11-28" })!;
		expect(c).toMatchObject({
			startDate: null,
			endDate: null,
			indefinite: true,
			seasonal: true,
			reopens: "mid-May 2027",
			suppressPrograms: true,
		});
		expect(isClosureActive(c, "2027-03-01")).toBe(true);
		expect(describeClosure(c)).toBe("for the season");
		expect(reopeningLine(c)).toBe("Reopens mid-May 2027.");
	});

	it("keeps a seasonal closure's reopening date when the notice gives one", () => {
		const c = detectClosure("Closed for the season. The pool reopens May 18, 2027.", { referenceDate: "2026-11-28" })!;
		expect(c).toMatchObject({ endDate: "2027-05-17", indefinite: false, seasonal: true, reopens: null });
	});

	it("isn't seasonal for a closure that only mentions a season", () => {
		const c = detectClosure("Pool closed until further notice", opts)!;
		expect(c.seasonal).toBe(false);
		expect(describeClosure(c)).toBe("until further notice");
		expect(reopeningLine(c)).toBe("No reopening date has been announced.");
	});
});

describe("readReopening", () => {
	it("takes the year the notice names", () => {
		expect(readReopening(MISSION_SEASON, "2026-11-28")).toBe("mid-May 2027");
	});

	it("takes the next time the month comes round when no year is named", () => {
		expect(readReopening("It will reopen in early March.", "2026-11-28")).toBe("early-March 2027");
		expect(readReopening("It will reopen in late December.", "2026-11-28")).toBe("late-December 2026");
	});

	it("reads a season of the year", () => {
		expect(readReopening("We'll reopen next spring.", "2026-11-28")).toBe("spring 2027");
	});

	it("is null when the notice doesn't say", () => {
		expect(readReopening("Closed for the season. Thanks for swimming!", "2026-11-28")).toBeNull();
	});
});

describe("dated closures", () => {
	// Sava's facility page, December 2026
	const sava = detectClosure("Sava Pool is closed for Annual Maintenance Dec 2 and reopening on Dec 22.", {
		referenceDate: "2026-12-05",
	})!;

	it("says the day the pool reopens, as the notice does", () => {
		expect(formatClosurePeriod(sava)).toBe("Dec 2 – 21");
		expect(reopeningLine(sava)).toBe("Reopens Tuesday, December 22.");
	});

	it("drops the PDF's all-day closures the facility page's closure overlaps", () => {
		const pdf: ScheduledClosure = { startDate: "2026-12-01", endDate: "2026-12-19", startTime: null, endTime: null, reason: "annual maintenance" };
		const later: ScheduledClosure = { ...pdf, startDate: "2026-12-25", endDate: "2026-12-25", reason: "Christmas" };
		const training: ScheduledClosure = { ...pdf, startDate: "2026-12-03", endDate: "2026-12-03", startTime: "12:00p", endTime: "2:00p" };
		expect(closuresNotSuperseded([pdf, later, training], sava)).toEqual([later, training]);
		expect(closuresNotSuperseded([pdf], { ...sava, suppressPrograms: false })).toEqual([pdf]);
		expect(closuresNotSuperseded([pdf], null)).toEqual([pdf]);
	});
});
