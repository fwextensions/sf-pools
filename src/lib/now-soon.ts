// Where each pool stands for the Now & Soon page: open now, opening again
// later today, and its first opening after today, with the countdown, what
// comes next and why a pool is quiet.
//
// Pure functions over the pool calendar, so the view only lays out what this
// returns. Times are minutes past midnight on a Pacific date; a date is
// "YYYY-MM-DD", which compares correctly as a string.
import type { PoolSchedule } from "@/lib/schedule-schema";
import { describeClosure, isClosureActive } from "@/lib/closures";
import { formatScheduleDate } from "@/lib/utils";
import type { Day, Session } from "@/lib/sessions";
import { addDays, isAllDay, weekdayOf, type PoolCalendar } from "@/lib/pool-calendar";
import { spansOnOneScale, type SessionSpan } from "@/lib/session-span";

/** Drop-in counts only the sessions you can walk in on; Everything counts all */
export type Mode = "drop-in" | "all";

/** the programs the page filters on, as program category slugs, shared with the grid's ?program= */
export const PROGRAM_CHOICES = ["lap", "family", "senior"] as const;
export type ProgramChoice = (typeof PROGRAM_CHOICES)[number];

export type NowSoonOptions = { mode: Mode; program: ProgramChoice | null };

export type Moment = { day: Day; date: string; minutes: number };

/** how far ahead find_sessions' "soon" looks */
export const SOON_MINUTES = 120;

const DAY_END = 24 * 60;

/** the stretch of time a run of sessions keeps the pool open */
export type Stretch = {
	start: number;
	end: number;
	startTime: string;
	endTime: string;
	/**
	 * when the programs on at the start of the stretch finish, each carried on
	 * through back to back sessions of the same program; before `end` when a
	 * different program follows without a break
	 */
	namesEnd: number;
	namesEndTime: string;
	/** what is on at the start of the stretch */
	names: string[];
	/** the sessions on at the start of the stretch, the ones `names` names */
	running: Session[];
	/** the label of a restricted session in the stretch, in Everything mode */
	restricted: string | null;
	/** the first change of program inside the stretch */
	then: { names: string[]; at: string } | null;
};

export type OpenStanding = { pool: PoolSchedule; stretch: Stretch };
/**
 * a pool's first opening after today, within a week: `day` is "Tomorrow" or
 * the weekday's three-letter abbreviation. With none, `note` says why;
 * `closedFor` names a whole-day closure today
 */
export type LaterStanding = {
	pool: PoolSchedule;
	day: string | null;
	stretch: Stretch | null;
	note: string | null;
	closedFor: string | null;
};

export type NowSoonView = {
	open: OpenStanding[];
	/** each pool's next opening later today */
	soon: OpenStanding[];
	/** every pool's first opening after today */
	later: LaterStanding[];
	/** the noun the headings use: "drop-in", "lap swim", "sessions" */
	noun: string;
};

/** "45m", "1h 03m", "2h" */
export function formatDuration(minutes: number): string {
	const m = Math.max(0, Math.round(minutes));
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	const rest = m % 60;
	return rest ? `${h}h ${String(rest).padStart(2, "0")}m` : `${h}h`;
}

/**
 * One name, two joined with a dot, three or more as "first +N more"; the full
 * list goes in the title attribute.
 */
export function joinNames(names: string[]): string {
	if (names.length <= 2) return names.join(" · ");
	return `${names[0]} +${names.length - 1} more`;
}

// the tag on a row in Everything mode, in the words the grid's tags use
const TAG_LABELS: Array<[string, string]> = [
	["access:rental", "Private"],
	["access:school-group", "School group"],
	["access:registration", "Reg req'd"],
	["access:contact-coach", "Contact coach"],
];

export function restrictedLabel(tags: string[]): string | null {
	for (const [tag, label] of TAG_LABELS) if (tags.includes(tag)) return label;
	// lessons and teams need a sign-up even when the PDF prints no marker
	return tags.includes("access:drop-in") ? null : "Reg req'd";
}

export function qualifies(s: Pick<Session, "tags">, { mode, program }: Pick<NowSoonOptions, "mode" | "program">): boolean {
	if (s.tags.includes("access:closed")) return false;
	if (mode === "drop-in" && !s.tags.includes("access:drop-in")) return false;
	return !program || s.tags.includes(`program:${program}`);
}

function unique(list: string[]): string[] {
	return [...new Set(list)];
}

/**
 * The stretch the pool stays open from minute `at`: the sessions running then,
 * extended through every session that starts before the stretch ends, so back
 * to back sessions read as one opening. Null when nothing runs at `at`.
 */
export function stretchAt(sessions: Session[], at: number): Stretch | null {
	const sorted = [...sessions].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
	const running = sorted.filter((s) => s.startMin <= at && at < s.endMin);
	if (!running.length) return null;

	let end = Math.max(...running.map((s) => s.endMin));
	let endTime = running.find((s) => s.endMin === end)!.endTime;
	const later: Session[] = [];
	for (const s of sorted) {
		if (s.startMin > end) break;
		if (s.startMin <= at) continue;
		later.push(s);
		if (s.endMin > end) {
			end = s.endMin;
			endTime = s.endTime;
		}
	}

	const names = unique(running.map((s) => s.title));
	let namesEnd = end;
	let namesEndTime = endTime;
	if (later.length) {
		// each program running now, until it stops without the same program
		// carrying straight on
		const runEnds = names.map((title) => {
			let runEnd = Math.max(...running.filter((s) => s.title === title).map((s) => s.endMin));
			let runEndTime = running.find((s) => s.title === title && s.endMin === runEnd)!.endTime;
			for (const s of later) {
				if (s.title !== title || s.startMin > runEnd || s.endMin <= runEnd) continue;
				runEnd = s.endMin;
				runEndTime = s.endTime;
			}
			return { runEnd, runEndTime };
		});
		const last = runEnds.reduce((a, b) => (b.runEnd > a.runEnd ? b : a));
		namesEnd = last.runEnd;
		namesEndTime = last.runEndTime;
	}
	const change = later.find((s) => !names.includes(s.title));
	const then = change
		? {
				names: unique(later.filter((s) => s.startMin === change.startMin && !names.includes(s.title)).map((s) => s.title)),
				at: change.startTime,
			}
		: null;
	const start = Math.min(...running.map((s) => s.startMin));

	return {
		start,
		end,
		startTime: running.find((s) => s.startMin === start)!.startTime,
		endTime,
		namesEnd,
		namesEndTime,
		names,
		running,
		restricted: unique(running.map((s) => restrictedLabel(s.tags)).filter((l): l is string => !!l))[0] ?? null,
		then,
	};
}

/**
 * The first qualifying opening after today, looking no further than a week
 * from today.
 */
function findNext(wanted: (offset: number) => Session[]): { offset: number; startMin: number } | null {
	for (let offset = 1; offset < 7; offset++) {
		const first = wanted(offset)[0];
		if (first) return { offset, startMin: first.startMin };
	}
	return null;
}

export function nowSoon(
	pools: PoolSchedule[],
	calendar: PoolCalendar,
	now: Moment,
	options: NowSoonOptions
): NowSoonView {
	const programName = options.program
		? { lap: "lap swim", family: "family swim", senior: "senior swim" }[options.program]
		: null;
	const noun = programName ?? (options.mode === "drop-in" ? "drop-in" : "sessions");

	const open: OpenStanding[] = [];
	const soon: OpenStanding[] = [];
	const later: LaterStanding[] = [];
	// minutes from the start of today to each later pool's next opening
	const nextAt = new Map<LaterStanding, number>();

	// the week from today, as far as a next opening is looked for
	const sessionsByPool = new Map<string, Session[]>();
	for (const s of calendar.sessions(now.date, addDays(now.date, 6))) {
		const list = sessionsByPool.get(s.poolId);
		if (list) list.push(s);
		else sessionsByPool.set(s.poolId, [s]);
	}

	for (const pool of pools) {
		const all = sessionsByPool.get(pool.id) ?? [];
		// the sessions on the date `offset` days out that pass the program and
		// access filters
		const wanted = (offset: number) => {
			const date = addDays(now.date, offset);
			return all.filter((s) => s.date === date && qualifies(s, options)).sort((a, b) => a.startMin - b.startMin);
		};
		const today = wanted(0);

		// a pool can show in all three: open now, opening again later today,
		// and its first opening after today
		const current = stretchAt(today, now.minutes);
		if (current) open.push({ pool, stretch: current });
		const next = today.find((s) => s.startMin > (current?.end ?? now.minutes));
		if (next) soon.push({ pool, stretch: stretchAt(today, next.startMin)! });

		const found = findNext(wanted);
		const closedFor = dayClosure(calendar, pool, now.date);
		const openToday = !!(current || next);
		const standing: LaterStanding = {
			pool,
			day: found ? (found.offset === 1 ? "Tomorrow" : weekdayOf(addDays(now.date, found.offset)).slice(0, 3)) : null,
			stretch: found ? stretchAt(wanted(found.offset), found.startMin) : null,
			// the closure says why the week is empty, so it stands in for the
			// note; a pool open today has the rest of the week to explain
			note:
				found || closedFor
					? null
					: absenceNote(calendar, pool, now.date, openToday ? 1 : 0, noun, openToday ? "after today" : "this week"),
			closedFor,
		};
		later.push(standing);
		if (found) nextAt.set(standing, found.offset * DAY_END + found.startMin);
	}

	// open pools whose programs end first lead, matching the countdowns, since
	// they are the ones to hurry for
	open.sort(
		(a, b) => a.stretch.namesEnd - b.stretch.namesEnd || a.stretch.end - b.stretch.end || comparePools(a, b)
	);
	soon.sort((a, b) => a.stretch.start - b.stretch.start || comparePools(a, b));
	// later pools in the order they next open; those with nothing this week
	// follow, by name
	later.sort((a, b) => (nextAt.get(a) ?? Infinity) - (nextAt.get(b) ?? Infinity) || comparePools(a, b));

	return { open, soon, later, noun };
}

function poolName(pool: PoolSchedule): string {
	return pool.shortName || pool.name || "";
}

function comparePools(a: { pool: PoolSchedule }, b: { pool: PoolSchedule }): number {
	return poolName(a.pool).localeCompare(poolName(b.pool));
}

const shortDate = (date: string) => formatScheduleDate(date, { month: "short", day: "numeric" });

/**
 * "Closed today for Indigenous Peoples Day", or "Closed through Nov 1 for
 * annual maintenance", when the pool is closed all day on `date`, whether the
 * facility page or the PDF says so. Where both do, the longer closure wins.
 */
function dayClosure(calendar: PoolCalendar, pool: PoolSchedule, date: string): string | null {
	// a null end is a closure until further notice
	const covering: Array<{ end: string | null; reason: string | null; seasonal?: boolean }> = [];
	for (const r of calendar.closuresOn(pool.id, date)) {
		if (r.kind === "scheduled" && isAllDay(r)) covering.push({ end: r.closure.endDate, reason: r.closure.reason });
		if (r.kind === "alert") {
			const end = r.closure.indefinite ? null : r.closure.endDate;
			covering.push({ end, reason: r.closure.reason, seasonal: r.closure.seasonal });
		}
	}
	if (!covering.length) return null;
	const longest = covering.reduce((a, b) => (a.end === null || (b.end !== null && a.end >= b.end) ? a : b));
	if (longest.end === null && longest.seasonal) return "Closed for the season";
	const until =
		longest.end === null ? "until further notice" : longest.end > date ? `through ${shortDate(longest.end)}` : "today";
	return `Closed ${until}${longest.reason ? ` for ${longest.reason}` : ""}`;
}

/**
 * Why a pool has nothing for the rest of the week from `skip` days out: a
 * closure, a printed schedule that has run out or not begun, or simply nothing
 * that matches. Only shown when there is no next opening to say it instead.
 */
function absenceNote(
	calendar: PoolCalendar,
	pool: PoolSchedule,
	today: string,
	skip: number,
	noun: string,
	span: string
): string {
	// the facility page's closure, when it reaches into the week
	const week = Array.from({ length: 7 - skip }, (_, i) => addDays(today, skip + i));
	const alert = week.flatMap((date) => calendar.closuresOn(pool.id, date)).find((r) => r.kind === "alert");
	if (alert?.kind === "alert") {
		const closure = alert.closure;
		const verb = isClosureActive(closure, today) ? "Closed" : "Closes";
		return [verb, describeClosure(closure)].filter(Boolean).join(" ");
	}
	const ended = calendar.closuresOn(pool.id, week[0]!).find((r) => r.kind === "ended");
	if (ended?.kind === "ended") return `Schedule ${skip ? "ends" : "ended"} ${shortDate(ended.endDate)}`;
	const starts = calendar.closuresOn(pool.id, addDays(today, 6)).find((r) => r.kind === "not-started");
	if (starts?.kind === "not-started") return `New schedule starts ${shortDate(starts.startDate)}`;
	return `No ${noun} ${span}`;
}

/**
 * Bars for the Now and Soon rows on one timeline across both lists, from the
 * times each row shows: when the stretch starts to when its programs end.
 * What is left of a running session, from now on, is marked darker, so every
 * Now row's dark stretch starts at the same point; Soon rows sit to its right
 * with nothing marked.
 */
export function nowSoonSpans(
	open: OpenStanding[],
	soon: OpenStanding[],
	now: number
): { open: SessionSpan[]; soon: SessionSpan[] } {
	const spans = spansOnOneScale(
		[
			...open.map(({ stretch }) => ({ start: stretch.start, end: stretch.namesEnd, mark: [now, stretch.namesEnd] as [number, number] })),
			...soon.map(({ stretch }) => ({ start: stretch.start, end: stretch.namesEnd, mark: null })),
		],
		[now, now]
	);
	return { open: spans.slice(0, open.length), soon: spans.slice(open.length) };
}
