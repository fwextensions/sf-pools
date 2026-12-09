// The order of the notices above the week grid. What changes a visit today
// comes first; a pool closed for the season goes last, since once you know,
// you stop checking that pool for a while.
import { isClosureActive, type Closure } from "@/lib/closures";
import type { ScheduleGap, SharedClosure } from "@/lib/pool-calendar";

export const NoticeTier = {
	/** Rec & Park's emergency alerts, which can override everything else */
	emergency: 0,
	/** a closure covering today, all day or for some hours */
	today: 1,
	/**
	 * a facility page's notice we couldn't read dates from, which might be
	 * about today, then the closures later in the week
	 */
	planned: 2,
	/** a printed schedule that ends, starts or changes with no closure to explain it */
	schedule: 3,
	/** closed for the season, or until further notice */
	longTerm: 4,
} as const;

export type NoticeRank = { tier: number; date: string };

// a notice with no date sorts before the dated ones in its tier
const UNDATED = "";

/** a facility page's notice, with or without a closure read from it */
export function alertRank(closure: Closure | null | undefined, today: string): NoticeRank {
	if (!closure) return { tier: NoticeTier.planned, date: UNDATED };
	if (closure.indefinite || !closure.endDate) return { tier: NoticeTier.longTerm, date: closure.startDate ?? "" };
	return isClosureActive(closure, today)
		? { tier: NoticeTier.today, date: closure.startDate ?? "" }
		: { tier: NoticeTier.planned, date: closure.startDate ?? UNDATED };
}

/** a closure from the PDFs' notes, shared by the pools that list it */
export function sharedClosureRank(closure: SharedClosure, today: string): NoticeRank {
	return closure.startDate <= today
		? { tier: NoticeTier.today, date: closure.startDate }
		: { tier: NoticeTier.planned, date: closure.startDate };
}

export function gapRank(gap: ScheduleGap): NoticeRank {
	return { tier: NoticeTier.schedule, date: gap.date };
}

/** by tier, then by date; ties keep the order they came in */
export function compareNotices(a: NoticeRank, b: NoticeRank): number {
	return a.tier - b.tier || a.date.localeCompare(b.date);
}
