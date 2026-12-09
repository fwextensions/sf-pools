import { formatScheduleDate } from "./utils";

/**
 * Closure detection for scraped pool alerts.
 *
 * SF Rec & Park announces pool closures as free text — sometimes a paragraph on
 * the facility page, more often just the title of a linked PDF ("Garfield Pool
 * Maintenance Closure 8-14_9-7 2026"). This module turns that text into a
 * structured closure so the site can hide a closed pool's programs and say when
 * it reopens, instead of showing a schedule nobody can swim.
 *
 * The bar for reporting a closure is deliberately high: suppressing a pool's
 * programs on a false positive is worse than showing the alert on its own. A
 * closure is only reported when the text reads as a whole-pool closure *and*
 * carries a date range or says it is indefinite.
 */

export type Closure = {
	/** a human-readable line; the raw alert text unless a model improved on it */
	summary: string;
	/** the alert text exactly as scraped, kept so a bad parse stays diagnosable */
	rawText: string;
	/** YYYY-MM-DD, or null when the text only gives an end */
	startDate: string | null;
	/** YYYY-MM-DD, or null when the closure is indefinite */
	endDate: string | null;
	/** "until further notice" — closed with no announced end */
	indefinite: boolean;
	/**
	 * "closed for the season": shut until the pool's next season starts rather
	 * than for a stretch of maintenance. Older data leaves it out
	 */
	seasonal?: boolean;
	/**
	 * when the notice says the pool reopens, as loosely as it says it ("mid-May
	 * 2027"), for a closure with no end date. Older data leaves it out
	 */
	reopens?: string | null;
	/** the notice PDF on sfrecpark.org, when the alert came from a document link */
	sourceUrl: string | null;
	/** why the pool is shut, when the notice says ("maintenance", "renovation") */
	reason: string | null;
	/** whether the whole pool is shut or only part of the facility */
	scope: ClosureScope;
	/** which layer produced this closure */
	source: ClosureSource;
	/**
	 * Whether the pool's programs should be hidden. Only ever true for a
	 * whole-pool closure that passed the sanity checks — this is the field the
	 * pipeline acts on, so everything that could wrongly blank a schedule has to
	 * come through here.
	 */
	suppressPrograms: boolean;
	/** the model's self-reported confidence, when a model was involved */
	confidence: number | null;
	/** set when the deterministic and model readings disagree, for review */
	disagreement: string | null;
};

export type ClosureScope = "whole-pool" | "partial";

export type ClosureSource = "pattern" | "model" | "pattern+model";

/** phrases that mean the pool itself is shut */
const CLOSURE_PATTERNS = [/\bclosure\b/i, /\bclosed\b/i, /\bclosing\b/i];

/**
 * Notices that mention a closure but not of the pool. Suppressing a whole
 * schedule because the locker room is being painted would be worse than
 * showing no closure at all, so anything matching these is left as a plain
 * alert.
 */
const PARTIAL_CLOSURE_PATTERNS = [
	/locker\s*room/i,
	/diving\s*board/i,
	/\bsauna\b/i,
	/\bslide\b/i,
	/parking/i,
	/community\s*room/i,
	/\bholiday\b/i,
	/observance/i,
];

const MONTHS: Record<string, number> = {
	jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
	jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function iso(year: number, month: number, day: number): string | null {
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	const d = new Date(Date.UTC(year, month - 1, day));
	// reject impossible dates that Date would roll over (e.g. Feb 30)
	if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
	return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthFromName(name: string): number | null {
	return MONTHS[name.slice(0, 4).toLowerCase()] ?? MONTHS[name.slice(0, 3).toLowerCase()] ?? null;
}

function dayAfter(date: string): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + 1);
	return d.toISOString().slice(0, 10);
}

function dayBefore(date: string): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 1);
	return d.toISOString().slice(0, 10);
}

type DateRange = { startDate: string | null; endDate: string | null };

// one day as the notices write it, "November 2" or "11/2": four groups, the
// month name and day or the month and day numbers
const DAY = String.raw`(?:([A-Za-z]{3,9})\.?\s+(\d{1,2})\b|(\d{1,2})\/(\d{1,2})\b)`;

// the month and day from DAY's four groups, starting at group `first`
function monthDay(match: RegExpExecArray, first: number): { month: number; day: number } | null {
	if (match[first]) {
		const month = monthFromName(match[first]!);
		return month ? { month, day: +match[first + 1]! } : null;
	}
	return { month: +match[first + 2]!, day: +match[first + 3]! };
}

/**
 * Pull a date range out of closure text. Handles the shapes SF Rec & Park
 * actually publishes; returns nulls when nothing recognisable is present.
 *
 * `referenceYear` supplies the year for formats that omit it, which is most of
 * them.
 */
export function parseDateRange(text: string, referenceYear: number): DateRange {
	// an explicit 4-digit year anywhere in the text wins over the reference year
	const yearMatch = /\b(20\d{2})\b/.exec(text);
	const year = yearMatch ? parseInt(yearMatch[1]!, 10) : referenceYear;

	// "8-14_9-7 2026" — the document-title style, an underscore between the
	// two M-D pairs
	const compact = /\b(\d{1,2})[-/](\d{1,2})\s*[_–—]\s*(\d{1,2})[-/](\d{1,2})\b/.exec(text);
	if (compact) {
		const startDate = iso(year, +compact[1]!, +compact[2]!);
		let endDate = iso(year, +compact[3]!, +compact[4]!);
		// a range that ends before it starts has crossed a year boundary
		if (startDate && endDate && endDate < startDate) {
			endDate = iso(year + 1, +compact[3]!, +compact[4]!);
		}
		return { startDate, endDate };
	}

	// "11/2 - 11/21" / "11/2 through 11/21"
	const numeric = /\b(\d{1,2})\/(\d{1,2})\s*(?:-|–|—|to|thru|through|until)\s*(\d{1,2})\/(\d{1,2})\b/i.exec(text);
	if (numeric) {
		const startDate = iso(year, +numeric[1]!, +numeric[2]!);
		let endDate = iso(year, +numeric[3]!, +numeric[4]!);
		if (startDate && endDate && endDate < startDate) {
			endDate = iso(year + 1, +numeric[3]!, +numeric[4]!);
		}
		return { startDate, endDate };
	}

	// "August 14 - September 7" / "Aug 14 through Sept 7, 2026"
	const named =
		/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})\s*(?:-|–|—|to|thru|through|until)\s*([A-Za-z]{3,9})\.?\s+(\d{1,2})\b/i.exec(
			text
		);
	if (named) {
		const m1 = monthFromName(named[1]!);
		const m2 = monthFromName(named[3]!);
		if (m1 && m2) {
			const startDate = iso(year, m1, +named[2]!);
			let endDate = iso(year, m2, +named[4]!);
			if (startDate && endDate && endDate < startDate) {
				endDate = iso(year + 1, m2, +named[4]!);
			}
			return { startDate, endDate };
		}
	}

	// "August 14 - 21" — one month, two days
	const sameMonth = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})\s*(?:-|–|—|to|thru|through)\s*(\d{1,2})\b/i.exec(
		text
	);
	if (sameMonth) {
		const m = monthFromName(sameMonth[1]!);
		if (m) {
			return {
				startDate: iso(year, m, +sameMonth[2]!),
				endDate: iso(year, m, +sameMonth[3]!),
			};
		}
	}

	// "closed from October 13 and reopen on November 2", "from 11/2 and
	// reopen on 11/22", or "closed ... Dec 2 and reopening on Dec 22" — the reopening day is the first open one, so the
	// closure ends the day before it
	const fromReopen = new RegExp(`\\b(?:from\\s+)?${DAY}[^.]*?\\breopen(?:s|ing)?(?:\\s+on)?\\s+${DAY}`, "i").exec(text);
	if (fromReopen) {
		const start = monthDay(fromReopen, 1);
		const end = monthDay(fromReopen, 5);
		if (start && end) {
			const startDate = iso(year, start.month, start.day);
			let reopen = iso(year, end.month, end.day);
			if (startDate && reopen && reopen <= startDate) {
				reopen = iso(year + 1, end.month, end.day);
			}
			return { startDate, endDate: reopen && dayBefore(reopen) };
		}
	}

	// "closed through September 7" — an end with no announced start
	const endOnly = new RegExp(`\\b(?:through|thru|until)\\s+${DAY}`, "i").exec(text);
	const end = endOnly && monthDay(endOnly, 1);
	if (end) return { startDate: null, endDate: iso(year, end.month, end.day) };

	// "reopens September 8" — closed through the day before
	const reopenOnly = new RegExp(`\\breopen(?:s|ing)?(?:\\s+on)?\\s+${DAY}`, "i").exec(text);
	const reopenDay = reopenOnly && monthDay(reopenOnly, 1);
	const reopen = reopenDay ? iso(year, reopenDay.month, reopenDay.day) : null;
	if (reopen) return { startDate: null, endDate: dayBefore(reopen) };

	return { startDate: null, endDate: null };
}

/** "closed for the season", "closed for the winter season" */
const SEASONAL = /\bclosed\s+for\s+the\s+(?:\w+\s+)?season\b/i;

const MONTH_NAMES = [
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
];

const SEASON_MONTHS: Record<string, number> = { spring: 3, summer: 6, fall: 9, autumn: 9, winter: 12 };

/**
 * When a notice says the pool reopens, as loosely as it says it: "The pool will
 * reopen for 2027 season in mid-May" is "mid-May 2027". The year is the one the
 * notice names, else the next time that month comes round after
 * `referenceDate`. Null when there's no reopening month to go by.
 */
export function readReopening(text: string, referenceDate: string): string | null {
	const match =
		/\breopen\w*\b[^.]*?\b(?:(early|mid|late)[-\s]+)?(jan\w*|feb\w*|mar\w*|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|spring|summer|fall|autumn|winter)\b(?:,?\s+(20\d{2}))?/i.exec(
			text
		);
	if (!match) return null;
	const word = match[2]!.toLowerCase();
	const season = SEASON_MONTHS[word];
	const month = season ?? monthFromName(word);
	if (!month) return null;

	const [refYear, refMonth] = referenceDate.split("-").map(Number) as [number, number];
	// "reopen for 2027 season", or a year anywhere in the text
	const named = match[3] ?? /\b(20\d{2})\s+season\b/i.exec(text)?.[1] ?? /\b(20\d{2})\b/.exec(text)?.[1];
	const year = named ? +named : month < refMonth ? refYear + 1 : refYear;
	const name = season ? word : MONTH_NAMES[month - 1]!;
	return `${match[1] ? `${match[1].toLowerCase()}-` : ""}${name} ${year}`;
}

export type DetectClosureOptions = {
	/** ISO date the alert was scraped, used to fill in omitted years */
	referenceDate: string;
	/** the notice PDF the text came from, when there is one */
	sourceUrl?: string | null;
};

/**
 * Read a closure out of alert text, or return null when the text doesn't
 * clearly describe a whole-pool closure with a known duration.
 */
export function detectClosure(text: string, opts: DetectClosureOptions): Closure | null {
	if (!CLOSURE_PATTERNS.some((p) => p.test(text))) return null;
	if (PARTIAL_CLOSURE_PATTERNS.some((p) => p.test(text))) return null;

	const referenceYear = new Date(opts.referenceDate).getUTCFullYear();
	const { startDate, endDate } = parseDateRange(text, referenceYear);
	const seasonal = SEASONAL.test(text);
	// a pool closed for the season is shut until it reopens, whenever that is
	const indefinite = /until\s+further\s+notice/i.test(text) || (seasonal && !endDate);

	// without an end date or an explicit "indefinitely", we can't say how long
	// the pool is shut — not enough to hide a schedule over
	if (!endDate && !indefinite) return null;

	return {
		summary: text,
		rawText: text,
		startDate,
		endDate: indefinite ? null : endDate,
		indefinite,
		seasonal,
		reopens: indefinite ? readReopening(text, opts.referenceDate) : null,
		sourceUrl: opts.sourceUrl ?? null,
		reason: null,
		scope: "whole-pool",
		source: "pattern",
		suppressPrograms: true,
		confidence: null,
		disagreement: null,
	};
}

/** the longest closure we'll believe without a human looking at it */
export const MAX_CLOSURE_DAYS = 400;

function daysBetween(startDate: string, endDate: string): number {
	const ms = Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`);
	return Math.round(ms / 86_400_000);
}

/**
 * Reject closures whose dates don't make sense. This is the guard on the model
 * path: a hallucinated range that reads as plausible JSON would otherwise hide
 * a working pool's schedule, and nobody reports a schedule they can't see.
 *
 * Returns null when the closure is sane, or the reason it isn't.
 */
export function checkClosureSanity(closure: Closure, today: string): string | null {
	if (closure.indefinite) return null;
	if (!closure.endDate) return "no end date and not marked indefinite";

	if (closure.startDate) {
		if (closure.endDate < closure.startDate) return "ends before it starts";
		const span = daysBetween(closure.startDate, closure.endDate);
		if (span > MAX_CLOSURE_DAYS) return `spans ${span} days`;
	}

	// a notice about a date years away is far more likely a misparse than news
	const yearBefore = shiftYears(today, -1);
	const twoYearsAfter = shiftYears(today, 2);
	if (closure.endDate < yearBefore) return `ends ${closure.endDate}, long past`;
	if (closure.endDate > twoYearsAfter) return `ends ${closure.endDate}, implausibly far off`;

	return null;
}

function shiftYears(date: string, years: number): string {
	const [y, m, d] = date.split("-").map(Number);
	return `${y! + years}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** True when the closure covers `today`. */
export function isClosureActive(closure: Closure, today: string): boolean {
	if (closure.startDate && today < closure.startDate) return false;
	if (closure.indefinite) return true;
	if (!closure.endDate) return false;
	return today <= closure.endDate;
}

/** True once the last day of a dated closure has passed. */
export function hasClosureEnded(closure: Closure, today: string): boolean {
	return !closure.indefinite && !!closure.endDate && today > closure.endDate;
}

/** today's date in San Francisco, YYYY-MM-DD */
export function pacificToday(now: Date = new Date()): string {
	// en-CA formats as YYYY-MM-DD
	return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

/**
 * What follows "Closed" in a line about the closure: "for the season", "Aug 14
 * – Sep 7 for maintenance", "until further notice".
 */
export function describeClosure(closure: Closure): string {
	if (closure.seasonal && !closure.endDate) return "for the season";
	return [formatClosurePeriod(closure), closure.reason ? `for ${closure.reason}` : ""].filter(Boolean).join(" ");
}

/**
 * "Reopens Tuesday, December 22.", the day after the closure's last, as the
 * city's notices put it; "Reopens mid-May 2027." when there's only a rough
 * reopening
 */
export function reopeningLine(closure: Closure): string {
	if (closure.endDate) {
		const reopens = formatScheduleDate(dayAfter(closure.endDate), { weekday: "long", month: "long", day: "numeric" });
		return `Reopens ${reopens}.`;
	}
	return closure.reopens ? `Reopens ${closure.reopens}.` : "No reopening date has been announced.";
}

/** "Aug 14 – Sep 7" / "through Sep 7" / "until further notice" */
export function formatClosurePeriod(closure: Closure): string {
	if (closure.indefinite) return "until further notice";

	const fmt = (d: string) => formatScheduleDate(d, { month: "short", day: "numeric" });

	if (closure.startDate && closure.endDate) {
		// "Dec 2 – 21" when the month repeats, "Nov 30 – Dec 21" when it doesn't
		const sameMonth = closure.startDate.slice(0, 7) === closure.endDate.slice(0, 7);
		return `${fmt(closure.startDate)} – ${sameMonth ? String(Number(closure.endDate.slice(8))) : fmt(closure.endDate)}`;
	}
	if (closure.endDate) return `through ${fmt(closure.endDate)}`;
	return "";
}

/**
 * What a model reported about one alert. Mirrors the schema the enrichment
 * step asks for; kept here so the merge rules can be tested without the SDK.
 */
export type ClosureEnrichment = {
	isClosure: boolean;
	scope: ClosureScope;
	startDate: string | null;
	endDate: string | null;
	indefinite: boolean;
	reason: string | null;
	summary: string;
	confidence: number;
};

/** a model-only closure needs at least this much confidence to hide a schedule */
export const MODEL_SUPPRESS_CONFIDENCE = 0.8;

/**
 * Combine the deterministic reading with the model's. The pattern layer is the
 * floor: when it found a closure, its dates stand, because they came from text
 * we can point at rather than from a generation. The model contributes what
 * regexes can't — the reason, a readable summary, and closures written in a
 * shape the patterns don't cover.
 *
 * The model may *narrow* the outcome but not widen it. It can veto suppression
 * (by reading a notice as partial, or as not a closure at all), since a wrong
 * veto merely shows a schedule that was already showing. It can only cause
 * suppression on its own when it is confident, says the whole pool is shut, and
 * the dates survive checkClosureSanity.
 */
export function mergeClosure(
	pattern: Closure | null,
	enrichment: ClosureEnrichment | null,
	opts: { today: string; rawText: string; sourceUrl?: string | null }
): Closure | null {
	if (!enrichment) return pattern;

	if (pattern) {
		const disagreements: string[] = [];
		if (!enrichment.isClosure) {
			disagreements.push("model does not read this as a closure");
		} else if (enrichment.scope === "partial") {
			disagreements.push("model reads this as a partial closure");
		}
		if (enrichment.isClosure && enrichment.endDate && enrichment.endDate !== pattern.endDate) {
			disagreements.push(
				`model read the end as ${enrichment.endDate}, pattern read ${pattern.endDate ?? "none"}`
			);
		}

		// the model can pull the pool back out of suppression, never push it in
		const vetoed = !enrichment.isClosure || enrichment.scope === "partial";

		// a start the patterns missed only shortens the closure, so the model's
		// can fill it, as long as it falls before the end
		const startDate =
			pattern.startDate ??
			(enrichment.isClosure &&
			enrichment.startDate &&
			(!pattern.endDate || enrichment.startDate <= pattern.endDate)
				? enrichment.startDate
				: null);

		return {
			...pattern,
			startDate,
			summary: enrichment.isClosure ? enrichment.summary : pattern.summary,
			reason: enrichment.reason,
			scope: enrichment.scope,
			source: "pattern+model",
			suppressPrograms: !vetoed,
			confidence: enrichment.confidence,
			disagreement: disagreements.length > 0 ? disagreements.join("; ") : null,
		};
	}

	// nothing from the patterns: the model is on its own, so the bar is higher
	if (!enrichment.isClosure || enrichment.scope !== "whole-pool") return null;
	if (enrichment.confidence < MODEL_SUPPRESS_CONFIDENCE) return null;

	const candidate: Closure = {
		summary: enrichment.summary,
		rawText: opts.rawText,
		startDate: enrichment.startDate,
		endDate: enrichment.indefinite ? null : enrichment.endDate,
		indefinite: enrichment.indefinite,
		seasonal: SEASONAL.test(opts.rawText),
		reopens: enrichment.indefinite ? readReopening(opts.rawText, opts.today) : null,
		sourceUrl: opts.sourceUrl ?? null,
		reason: enrichment.reason,
		scope: "whole-pool",
		source: "model",
		suppressPrograms: true,
		confidence: enrichment.confidence,
		disagreement: null,
	};

	const problem = checkClosureSanity(candidate, opts.today);
	if (problem) {
		// keep it visible as an alert, but don't let it blank a schedule
		return { ...candidate, suppressPrograms: false, disagreement: `failed sanity check: ${problem}` };
	}

	return candidate;
}

/**
 * A closure the schedule PDF itself announces in its notes: a holiday ("All
 * city pools will be closed on Oct. 12 for Indigenous Peoples Day"), a staff
 * training window ("Pool closed 12pm-2pm 8/27, 9/24, 10/22") or a maintenance
 * stretch. Unlike an alert closure these are planned with the schedule, a pool
 * can have several, and some shut only part of a day.
 */
export type ScheduledClosure = {
	/** YYYY-MM-DD, the first closed day */
	startDate: string;
	/** YYYY-MM-DD, the last closed day; the same as startDate for a single day */
	endDate: string;
	/** h:mm[a|p] when only part of each day is closed, else null for all day */
	startTime: string | null;
	endTime: string | null;
	/** why, as the PDF puts it ("Indigenous Peoples Day", "staff training") */
	reason: string | null;
};


/** the longest stretch a schedule's own closure note may cover */
export const MAX_SCHEDULED_CLOSURE_DAYS = 60;

/**
 * Why an extracted schedule closure can't be trusted, or null when it can. A
 * misread date would hide a day of sessions that are actually running, so a
 * closure has to sit inside the schedule's own season (when the PDF gives
 * one), be a real range, and not run implausibly long.
 */
export function checkScheduledClosure(
	closure: ScheduledClosure,
	season: { startDate?: string | null; endDate?: string | null }
): string | null {
	if (!iso(...ymd(closure.startDate)) || !iso(...ymd(closure.endDate))) return "not a real date";
	if (closure.endDate < closure.startDate) return "ends before it starts";
	const span = daysBetween(closure.startDate, closure.endDate);
	if (span > MAX_SCHEDULED_CLOSURE_DAYS) return `spans ${span} days`;
	if ((closure.startTime == null) !== (closure.endTime == null)) return "has only one end of its time window";
	if (season.startDate && closure.endDate < season.startDate) return `ends before the season starts (${season.startDate})`;
	if (season.endDate && closure.startDate > season.endDate) return `starts after the season ends (${season.endDate})`;
	return null;
}

function ymd(date: string): [number, number, number] {
	const [y, m, d] = date.split("-").map(Number);
	return [y!, m!, d!];
}

/**
 * A schedule's closures, less the all-day ones its facility page's closure
 * overlaps. Those are the same closure announced before its dates settled, and
 * the facility page is the later word: Sava's PDF and the maintenance list
 * said Dec 1 – 19, its page Dec 2, reopening Dec 22.
 */
export function closuresNotSuperseded(
	scheduled: ScheduledClosure[] | null | undefined,
	closure: Closure | null | undefined
): ScheduledClosure[] {
	const list = scheduled ?? [];
	// a notice the release rules don't trust to hide sessions doesn't speak
	// over the PDF either
	if (!closure?.suppressPrograms) return list;
	const start = closure.startDate ?? "";
	const end = closure.indefinite || !closure.endDate ? "9999-12-31" : closure.endDate;
	return list.filter((c) => !(c.startTime == null && c.startDate <= end && start <= c.endDate));
}

/** the scheduled closures covering `date`, all-day and partial alike */
export function scheduledClosuresOn(closures: ScheduledClosure[] | null | undefined, date: string): ScheduledClosure[] {
	return (closures ?? []).filter((c) => c.startDate <= date && date <= c.endDate);
}

/** "Oct 12" / "Nov 26 – 27" / "Oct 22, 11:30a–2:00p" */
export function formatScheduledClosure(closure: ScheduledClosure): string {
	const fmt = (d: string) => formatScheduleDate(d, { month: "short", day: "numeric" });
	let when = fmt(closure.startDate);
	if (closure.endDate !== closure.startDate) {
		// "Nov 26 – 27" when the month repeats, "Oct 30 – Nov 2" when it doesn't
		const sameMonth = closure.startDate.slice(0, 7) === closure.endDate.slice(0, 7);
		when += ` – ${sameMonth ? String(Number(closure.endDate.slice(8))) : fmt(closure.endDate)}`;
	}
	if (closure.startTime && closure.endTime) when += `, ${closure.startTime}–${closure.endTime}`;
	return when;
}
