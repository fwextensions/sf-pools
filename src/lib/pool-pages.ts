// Each facility gets a page at /pools/<slug>. The slugs are public URLs, so
// they're spelled out here rather than derived from the pool ids, which can
// change without breaking links. North Beach's warm and cool pools are one
// building at one address, so they share a page.

import { isClosureActive, type Closure } from "@/lib/closures";
import { createPoolCalendar } from "@/lib/pool-calendar";
import type { PoolSchedule } from "@/lib/schedule-schema";
import type { PoolRecord } from "@/lib/site-data";
import { formatScheduleDate } from "@/lib/utils";
import { toTitleCase } from "@/lib/program-taxonomy";
import { POOL_TOKENS, getPoolToken, type PoolToken } from "./pool-tokens";

const SLUG_BY_POOL_ID: Record<string, string> = {
	balboa: "balboa",
	coffman: "coffman",
	garfield: "garfield",
	hamilton: "hamilton",
	mission: "mission",
	mlk: "mlk",
	northBeachCool: "north-beach",
	northBeachWarm: "north-beach",
	rossi: "rossi",
	sava: "sava",
};

// every pool with a token must have a page; throwing at module load fails the
// build rather than leaving a pool's links pointing nowhere
for (const token of POOL_TOKENS) {
	if (!SLUG_BY_POOL_ID[token.id]) {
		throw new Error(`pool-pages: pool id "${token.id}" has no page slug`);
	}
}

export type PoolPage = {
	slug: string;
	/** what people call it: "Balboa Pool", "North Beach Pool" */
	name: string;
	/** the city's name for the building: "Balboa Aquatics Center" */
	facilityName: string;
	/** street address without the city */
	address: string;
	/** the ZIP code, for structured data */
	postalCode?: string;
	/** "(415) 831-6805", when the facility's page lists one */
	phone?: string;
	/** the facility's page on sfrecpark.org */
	pageUrl: string;
	/** the pools on this page, in POOL_TOKENS order */
	pools: Array<{ schedule: PoolSchedule; token: PoolToken | null; standing: ScheduleStanding }>;
};

/**
 * Whether a pool's weekly schedule is worth showing on a date, or what stands
 * in for it: a closure with no end date, such as a pool closed for the season,
 * or a printed schedule that has run out with no newer one in force. A dated
 * closure leaves the schedule showing, since it comes back when the closure
 * ends, unless the schedule has run out too.
 */
export type ScheduleStanding =
	| { kind: "open" }
	| { kind: "closed"; closure: Closure }
	| { kind: "ended"; endDate: string; nextStart: string | null };

const OPEN: ScheduleStanding = { kind: "open" };

/** the standing of `schedule`, the one in force on `date` */
export function scheduleStanding(schedule: PoolSchedule, upcoming: PoolSchedule[], date: string): ScheduleStanding {
	const closure = schedule.closure;
	if (closure?.suppressPrograms && closure.indefinite && isClosureActive(closure, date)) {
		return { kind: "closed", closure };
	}
	if (schedule.scheduleEndDate && date > schedule.scheduleEndDate) {
		// a schedule that ran out during a dated closure: the closure says
		// when the pool reopens, which says more than that the schedule ended
		if (closure?.suppressPrograms && isClosureActive(closure, date)) return { kind: "closed", closure };
		const next = upcoming.find((u) => u.id === schedule.id && u.scheduleStartDate && u.scheduleStartDate > date);
		return { kind: "ended", endDate: schedule.scheduleEndDate, nextStart: next?.scheduleStartDate ?? null };
	}
	return OPEN;
}

/** "Closed for the season", for a pool list's row, or null for a pool that's open */
export function standingNote(standing: ScheduleStanding): string | null {
	switch (standing.kind) {
		case "open":
			return null;
		case "closed":
			if (standing.closure.seasonal && !standing.closure.endDate) return "Closed for the season";
			return standing.closure.endDate
				? `Closed through ${formatScheduleDate(standing.closure.endDate, { month: "short", day: "numeric" })}`
				: "Closed until further notice";
		case "ended":
			return "No current schedule";
	}
}

/**
 * What a pool list says about a page: its open pools' sessions a week, or why
 * it has none ("Closed for the season")
 */
export function pageListing(page: PoolPage): { sessions: number } | { note: string } {
	const open = page.pools.filter(({ standing }) => standing.kind === "open");
	if (!open.length) return { note: standingNote(page.pools[0]!.standing)! };
	return { sessions: open.reduce((n, { schedule }) => n + schedule.programs.length, 0) };
}

/**
 * "The Fall 2026 schedule ended Nov 21. SF Rec & Parks hasn't posted the next
 * one yet.", for a pool whose printed schedule has run out
 */
export function endedNotice(schedule: PoolSchedule, standing: Extract<ScheduleStanding, { kind: "ended" }>): string {
	const day = (date: string) => formatScheduleDate(date, { month: "short", day: "numeric" });
	const season = schedule.scheduleSeason ? `${toTitleCase(schedule.scheduleSeason)} ` : "";
	return `The ${season}schedule ended ${day(standing.endDate)}. ` +
		(standing.nextStart
			? `The next one starts ${day(standing.nextStart)}.`
			: "SF Rec & Parks hasn't posted the next one yet.");
}

/** what buildPoolPages needs to show each pool as it stands on a date */
export type PoolPagesAsOf = { upcoming: PoolSchedule[]; date: string };

/** the page a pool's details live on, or null for an id without one */
export function poolPageSlug(poolId: string): string | null {
	return SLUG_BY_POOL_ID[poolId] ?? null;
}

/** a link to a pool's page, falling back to the list of pools */
export function poolPageHref(poolId: string): string {
	const slug = poolPageSlug(poolId);
	return slug ? `/pools/${slug}` : "/pools";
}

/** what a link needs to know to name a session */
export type SessionRef = { dayOfWeek: string; startTime: string; title: string };

/**
 * The ?session= value naming one weekly session on its pool's page, from the
 * weekday, start time and title: "tue-1230p-lap-swim". No pool has two
 * sessions with the same title starting at the same time on one day. A page
 * shared by two pools (North Beach) starts it with the pool's code, since
 * both can run a lap swim at once: "nbw-fri-900a-lap-swim".
 */
export function sessionParam(poolId: string, session: SessionRef): string {
	const slug = SLUG_BY_POOL_ID[poolId];
	const shared = POOL_TOKENS.filter((t) => SLUG_BY_POOL_ID[t.id] === slug).length > 1;
	const parts = [
		session.dayOfWeek.slice(0, 3),
		session.startTime.replace(/[^a-z0-9]/gi, ""),
		session.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, ""),
	];
	if (shared) parts.unshift(getPoolToken(poolId)?.code ?? poolId);
	return parts.join("-").toLowerCase();
}

/**
 * a link to a pool's page with one or more of its sessions picked out, their
 * keys joined with commas (which a key never holds)
 */
export function poolSessionHref(poolId: string, sessions: SessionRef | SessionRef[]): string {
	const href = poolPageHref(poolId);
	const list = Array.isArray(sessions) ? sessions : [sessions];
	if (!poolPageSlug(poolId) || !list.length) return href;
	const keys = [...new Set(list.map((session) => sessionParam(poolId, session)))];
	return `${href}?session=${keys.join(",")}`;
}

/** every slug, in the order the pages are listed */
export function poolPageSlugs(): string[] {
	return [...new Set(POOL_TOKENS.map((t) => SLUG_BY_POOL_ID[t.id]!))];
}

/**
 * One page per slug, in POOL_TOKENS order, from the scrapers' pool list and
 * the published schedules. A slug whose pools have no published schedule is
 * left out, so its page 404s rather than rendering empty. Given `asOf`, each
 * pool has its schedule in force on that date and its standing then;
 * without, the current schedules, all open.
 */
export function buildPoolPages(records: PoolRecord[], schedules: PoolSchedule[], asOf?: PoolPagesAsOf): PoolPage[] {
	const recordById = new Map(records.map((r) => [r.id, r]));
	const inForce = asOf ? schedulesInForce(schedules, asOf.upcoming, asOf.date) : schedules;
	const scheduleById = new Map(inForce.map((s) => [s.id, s]));
	const standingOf = (schedule: PoolSchedule) =>
		asOf ? scheduleStanding(schedule, asOf.upcoming, asOf.date) : OPEN;
	const pages = new Map<string, PoolPage>();

	for (const token of POOL_TOKENS) {
		const slug = SLUG_BY_POOL_ID[token.id]!;
		const schedule = scheduleById.get(token.id);
		if (!schedule) continue;
		const page = pages.get(slug);
		if (page) {
			page.pools.push({ schedule, token: getPoolToken(token.id), standing: standingOf(schedule) });
			continue;
		}
		const record = recordById.get(token.id);
		pages.set(slug, {
			slug,
			// the full name without the "(Warm)" that tells North Beach's two apart
			name: token.fullName.replace(/\s*\(.*\)$/, ""),
			facilityName: (record?.name ?? schedule.name).replace(/\s+-\s+\w+ Pool$/, ""),
			address: (record?.address ?? schedule.address ?? "").replace(/, San Francisco$/, ""),
			postalCode: record?.postalCode,
			phone: record?.phone,
			pageUrl: record?.pageUrl ?? schedule.sfRecParkUrl ?? "",
			pools: [{ schedule, token, standing: standingOf(schedule) }],
		});
	}

	return [...pages.values()];
}

/**
 * Each pool's schedule in force on `date`: a newer PDF that has started takes
 * over, as it does in the grid and Now & Soon, which go by the pool calendar,
 * rather than waiting for the weekly run to promote it into the current
 * schedules. The pool pages and their markdown copies both build from this.
 */
export function schedulesInForce(schedules: PoolSchedule[], upcoming: PoolSchedule[], date: string): PoolSchedule[] {
	const calendar = createPoolCalendar(schedules, upcoming);
	return schedules.map((s) => calendar.scheduleOn(s.id, date) ?? s);
}
