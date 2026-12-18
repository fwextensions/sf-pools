// A PDF can close one program on a few dates without closing the pool, by
// printing it in that program's cell: MLK's Thursday Lap Swim says "CLOSED
// (12/24, 12/31)". The extractor keeps that in the program's notes, so the
// dates are read from there.

// "closed" and the month/day dates that follow it, with or without
// parentheses: "CLOSED (12/24, 12/31)", "Closed 10/22", "closed 12/24/26"
const CLOSED_DATES = /closed\s*\(?\s*((?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?:\s*(?:,|&|and)\s*)?)+)/gi;
const DATE = /(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/g;

/**
 * Whether a program's notes say it's closed on `date` (YYYY-MM-DD). A date
 * without a year matches that month and day in any year; the program only
 * runs while its schedule is in force, which pins the year down.
 */
export function programClosedOn(notes: string | null | undefined, date: string): boolean {
	if (!notes || !/closed/i.test(notes)) return false;
	const year = Number(date.slice(0, 4));
	const month = Number(date.slice(5, 7));
	const day = Number(date.slice(8, 10));
	for (const list of notes.matchAll(CLOSED_DATES)) {
		for (const m of list[1]!.matchAll(DATE)) {
			if (Number(m[1]) !== month || Number(m[2]) !== day) continue;
			if (!m[3]) return true;
			const y = Number(m[3]);
			if ((y < 100 ? 2000 + y : y) === year) return true;
		}
	}
	return false;
}
