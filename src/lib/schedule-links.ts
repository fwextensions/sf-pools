// A facility page can list several schedule PDFs for the same pool when the
// season is split into parts (MLK posts "pt1_Aug 18_Sep26" and "pt2_Sep29_Dec 12"
// side by side). The link text is the only place the date range shows up
// before the PDF is downloaded, so it's what we pick the current one from.

export type ScheduleLink = {
	href: string;
	text: string;
};

export type LinkDateRange = {
	/** YYYY-MM-DD */
	start: string;
	/** YYYY-MM-DD */
	end: string;
};

const MONTHS: Record<string, number> = {
	jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
	jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

// a month name or abbreviation followed by a day, with or without a space
// ("Aug 18", "Sep26", "Sept 1", "December 12"), even run into the word before
// it ("Aug16toDec10"). The day can't run into more digits, so "Dec 2026" isn't
// read as Dec 20.
const MONTH_DAY = /(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*(\d{1,2})(?!\d)/gi;

function iso(year: number, month: number, day: number): string {
	return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Read a date range out of a schedule link's text, e.g.
 * "MLK Pool_Fall2026_pt2_Sep29_Dec 12" -> 2026-09-29..2026-12-12. Uses the
 * first and last month-day pair it finds. The year comes from the text when it
 * has one, otherwise from today; a range that wraps past December ends the
 * following year. Without a year, a range that would have ended more than half
 * a year ago is read as next year's: winter's "Jan06_Mar14" goes up in
 * December, and one that would start more than half a year out as last
 * year's: "Dec15_Jan2" is still listed in January. With a year, a range that
 * wraps past December and would start more than half a year out is read as
 * starting the year before, since a label's year can name the season's end.
 * Two-digit labels ("WinterHoliday26") aren't read as years. Returns null when the text doesn't name two dates.
 */
export function parseLinkDateRange(text: string, today: string): LinkDateRange | null {
	const dates: Array<{ month: number; day: number }> = [];
	for (const m of text.matchAll(MONTH_DAY)) {
		const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
		const day = Number(m[2]);
		if (day >= 1 && day <= 31) dates.push({ month, day });
	}
	if (dates.length < 2) return null;

	const first = dates[0];
	const last = dates[dates.length - 1];
	const yearMatch = text.match(/20\d\d/);
	let startYear = yearMatch ? Number(yearMatch[0]) : Number(today.slice(0, 4));
	const wraps = last.month < first.month;
	if (!yearMatch && iso(startYear + (wraps ? 1 : 0), last.month, last.day) < monthsBefore(today, 6)) startYear++;
	// and one that would start over half a year out is last year's: the
	// holiday schedule's "Dec15_Jan2" is still up in January
	else if (!yearMatch && iso(startYear, first.month, first.day) > monthsBefore(today, -6)) startYear--;
	// a label's year can name either end of a Dec-Jan season ("Winter Holiday
	// 2026" for Dec 2026-Jan 2027, "Winter 26" for Jan-Mar 2026); schedules go
	// up weeks ahead, not months, so one starting over half a year out is last
	// year's label on this winter
	if (yearMatch && wraps && iso(startYear, first.month, first.day) > monthsBefore(today, -6)) startYear--;
	const endYear = wraps ? startYear + 1 : startYear;

	return {
		start: iso(startYear, first.month, first.day),
		end: iso(endYear, last.month, last.day),
	};
}

function monthsBefore(date: string, months: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCMonth(d.getUTCMonth() - months);
	return d.toISOString().slice(0, 10);
}

/** the DocumentCenter id in a link's href; the site numbers uploads in order */
function documentId(href: string): number {
	const m = href.match(/\/DocumentCenter\/View\/(\d+)/i);
	return m ? Number(m[1]) : -1;
}

/**
 * Pick the schedule that applies today from several links for the same pool:
 * the one whose range covers today, else the next one to start, else the one
 * that ended most recently. That needs a readable range on every link; when
 * any link's text has none, the newest upload (highest DocumentCenter id)
 * wins instead, since a later part is posted after the one it follows.
 */
export function pickCurrentScheduleLink<T extends ScheduleLink>(links: T[], today: string): T | null {
	if (links.length <= 1) return links[0] ?? null;

	const parsed = links.map((link) => ({ link, range: parseLinkDateRange(link.text, today) }));
	if (parsed.some(({ range }) => range === null)) {
		return links.reduce((newest, link) => (documentId(link.href) > documentId(newest.href) ? link : newest));
	}
	const dated = parsed as Array<{ link: T; range: LinkDateRange }>;

	const current = dated
		.filter(({ range }) => range.start <= today && today <= range.end)
		.sort((a, b) => b.range.start.localeCompare(a.range.start));
	if (current.length) return current[0].link;

	const upcoming = dated
		.filter(({ range }) => range.start > today)
		.sort((a, b) => a.range.start.localeCompare(b.range.start));
	if (upcoming.length) return upcoming[0].link;

	const past = [...dated].sort((a, b) => b.range.end.localeCompare(a.range.end));
	return past[0].link;
}

/**
 * The schedule that takes over from `current` later: of the links whose
 * range starts after today and after the current one's start, the first to
 * start. Null when there's none, or when any link's text has no readable
 * dates, since then the order the parts run in isn't known.
 */
export function pickUpcomingScheduleLink<T extends ScheduleLink>(
	links: T[],
	current: T | null,
	today: string
): { link: T; range: LinkDateRange } | null {
	const parsed = links.map((link) => ({ link, range: parseLinkDateRange(link.text, today) }));
	if (parsed.some(({ range }) => range === null)) return null;
	const dated = parsed as Array<{ link: T; range: LinkDateRange }>;
	const currentStart = dated.find(({ link }) => link === current)?.range.start ?? today;
	const after = currentStart > today ? currentStart : today;
	const next = dated
		.filter(({ link, range }) => link !== current && range.start > after)
		.sort((a, b) => a.range.start.localeCompare(b.range.start));
	return next[0] ?? null;
}
