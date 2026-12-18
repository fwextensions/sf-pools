import type { PoolSchedule } from "./schedule-schema";

// Winter schedule PDFs print their dates without a year ("WINTER HOLIDAY 2026
// SCHEDULE (December 15-January 2)"), and the model reading them can put the
// wrong year on both ends: Balboa's came back as 2025-12-15..2026-01-02, which
// the site then showed as a schedule that ended last January. The model's
// month and day are right; only the year needs fixing, and the date the PDF
// is read on says which year it must be.

function shiftYears(date: string, years: number): string {
	return `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
}

function monthsBefore(date: string, months: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCMonth(d.getUTCMonth() - months);
	return d.toISOString().slice(0, 10);
}

/**
 * Put a schedule's season and closure dates in the years they must fall in,
 * given that the PDF is on a facility page today:
 * - a season that ends before it starts ends the next year, along with the
 *   closures dated before its start (Dec 15..Jan 2 read as 2026-12-15..2026-01-02)
 * - a season that ended more than half a year ago is moved forward by whole
 *   years, closures with it, since nobody posts a schedule that ran out last
 *   winter (2025-12-15..2026-01-02 read on 2026-12-12); one that starts more
 *   than half a year from now is moved back the same way
 * Returns the schedule unchanged when its dates already make sense.
 */
export function fixScheduleYears(schedule: PoolSchedule, today: string): PoolSchedule {
	let start = schedule.scheduleStartDate ?? null;
	let end = schedule.scheduleEndDate ?? null;
	let closures = schedule.scheduledClosures ?? [];

	if (start && end && end < start) {
		const seasonStart = start;
		while (end < start) end = shiftYears(end, 1);
		const lastEnd = end;
		closures = closures.map((c) => {
			if (c.startDate >= seasonStart) return c;
			const next = { ...c, startDate: shiftYears(c.startDate, 1), endDate: shiftYears(c.endDate, 1) };
			return next.startDate <= lastEnd ? next : c;
		});
	}

	// a season a year off either way: one that ended more than half a year ago
	// moves forward, one that starts more than half a year from now moves back.
	// Schedules go up weeks before they start, never months, so this holds
	// whichever year the PDF's label names ("Winter 26" for Jan-Mar 2026, or
	// "Winter Holiday 2026" for Dec 2026-Jan 2027).
	const oldest = monthsBefore(today, 6);
	const latest = monthsBefore(today, -6);
	let years = 0;
	while (end && shiftYears(end, years) < oldest) years++;
	if (!years) while (start && shiftYears(start, years) > latest) years--;
	if (years) {
		start = start && shiftYears(start, years);
		end = end && shiftYears(end, years);
		closures = closures.map((c) => ({
			...c,
			startDate: shiftYears(c.startDate, years),
			endDate: shiftYears(c.endDate, years),
		}));
	}

	if (end === (schedule.scheduleEndDate ?? null) && start === (schedule.scheduleStartDate ?? null) && closures === (schedule.scheduledClosures ?? [])) {
		return schedule;
	}
	return {
		...schedule,
		scheduleStartDate: start,
		scheduleEndDate: end,
		...(schedule.scheduledClosures ? { scheduledClosures: closures } : {}),
	};
}
