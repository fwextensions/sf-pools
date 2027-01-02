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
// ("Aug 18", "Sep26", "Sept 1", "December 12", "JANUARY 5TH"), even run into
// the word before it ("Aug16toDec10"), optionally followed by a second day in
// the same month ("January 5-16", "Dec13-31"). A day can't run into more
// digits, so "Dec 2026" isn't read as Dec 20.
const MONTH_DAY = /(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*(\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:\s*(?:-|–|—|to)\s*(\d{1,2})(?![\d:])(?:st|nd|rd|th)?(?![a-z]))?/gi;

const DAY_MS = 24 * 60 * 60 * 1000;

/** schedules go up weeks ahead but can stay listed for months after they end */
const FUTURE_WEIGHT = 2;

function iso(year: number, month: number, day: number): string {
	return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysBetween(from: string, to: string): number {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * Read a date range out of a schedule link's text, e.g.
 * "MLK Pool_Fall2026_pt2_Sep29_Dec 12" -> 2026-09-29..2026-12-12. Uses the
 * first and last dates it finds; a range that wraps past December ends the
 * following year. Returns null when the text doesn't name two dates.
 *
 * The year in the text isn't used: the pools label seasons inconsistently
 * ("Winter 26" for Jan-Mar 2026 one year and for Jan-Mar 2027 the next,
 * "Winter Holiday 2026" for Dec 2026-Jan 2027, "WinterHolidays26" beside
 * "Winter27"). Instead the range takes the year that puts it nearest today:
 * covering today, else starting soonest or having ended most recently, with
 * days ahead counting double, since a schedule goes up weeks before it starts
 * but can stay listed for months after it ends.
 */
export function parseLinkDateRange(text: string, today: string): LinkDateRange | null {
	const dates: Array<{ month: number; day: number }> = [];
	for (const m of text.matchAll(MONTH_DAY)) {
		const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
		for (const raw of [m[2], m[3]]) {
			const day = Number(raw);
			if (raw && day >= 1 && day <= 31) dates.push({ month, day });
		}
	}
	if (dates.length < 2) return null;

	const first = dates[0];
	const last = dates[dates.length - 1];
	const wraps = last.month < first.month || (last.month === first.month && last.day < first.day);
	const year = Number(today.slice(0, 4));
	const distance = ({ start, end }: LinkDateRange) =>
		today < start ? daysBetween(today, start) * FUTURE_WEIGHT : today > end ? daysBetween(end, today) : 0;

	let best: LinkDateRange | null = null;
	for (const startYear of [year - 1, year, year + 1]) {
		const range = {
			start: iso(startYear, first.month, first.day),
			end: iso(wraps ? startYear + 1 : startYear, last.month, last.day),
		};
		if (!best || distance(range) < distance(best)) best = range;
	}
	return best;
}

/** the DocumentCenter id in a link's href; the site numbers uploads in order */
function documentId(href: string): number {
	const m = href.match(/\/DocumentCenter\/View\/(\d+)/i);
	return m ? Number(m[1]) : -1;
}

/**
 * Give links whose text names no dates the dates printed in their PDF's
 * title, which `readTitle` fetches: Balboa's "Winter Holiday Schedule 2026"
 * link says nothing of December 15-January 2, but its PDF does. A link
 * whose title can't be read is left as it is.
 */
export async function withTitleDates<T extends ScheduleLink>(
	links: T[],
	today: string,
	readTitle: (href: string) => Promise<string>
): Promise<T[]> {
	if (links.every((link) => parseLinkDateRange(link.text, today))) return links;
	return Promise.all(
		links.map(async (link) => {
			if (parseLinkDateRange(link.text, today)) return link;
			const title = await readTitle(link.href).catch(() => "");
			return parseLinkDateRange(title, today) ? { ...link, text: `${link.text} (${title})`.trim() } : link;
		})
	);
}

/**
 * Drop links to the deck rules, which share the Documents row with the
 * schedules on most facility pages.
 */
export function withoutRules<T extends ScheduleLink>(links: T[]): T[] {
	return links.filter((link) => !/rules/i.test(link.href));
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
