import { loadChangelogs, type ChangelogEntry, type ClosureChange, type ProgramChange } from "./site-data";
import { findPool } from "./pool-mapping";
import { POOL_TOKENS, getPoolToken, type PoolToken } from "./pool-tokens";
import { parseTimeToMinutes } from "./time";

const DAY_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export type ChangeKind = "moved" | "added" | "removed";

export type ChangeRow = {
	kind: ChangeKind;
	day: string;
	program: string;
	was: string | null;
	now: string | null;
};

export type PoolChanges = {
	name: string;
	token: PoolToken | null;
	/** the schedule PDF the update read; older entries don't record one */
	pdfUrl: string | null;
	/** YYYY-MM-DD the changes start on, for a newly posted schedule; null for the schedule in force */
	effectiveDate: string | null;
	moved: number;
	added: number;
	removed: number;
	rows: ChangeRow[];
};

/** a pool that closed or reopened in an update */
export type ClosureRow = {
	name: string;
	token: PoolToken | null;
	kind: ClosureChange["kind"];
	text: string;
	sourceUrl: string | null;
};

export type ChangelogSummary = {
	/** the update's key: its file name and URL segment */
	date: string;
	/**
	 * when the update ran, to label it with. Older keys are UTC dates, so a
	 * Friday-evening run in San Francisco was keyed as Saturday; formatting this
	 * timestamp in Pacific time gives the day it actually ran
	 */
	at: string;
	totalChanges: number;
	poolsChanged: number;
	season: string | null;
	/** the first update of a new season, going by the season's name */
	newSeason: boolean;
};

export type ChangelogLink = { date: string; at: string };

export type ChangelogDetail = ChangelogSummary & {
	moved: number;
	added: number;
	removed: number;
	scheduleStartDate: string | null;
	scheduleEndDate: string | null;
	pools: PoolChanges[];
	/** pools that closed or reopened, ahead of the schedule changes */
	closures: ClosureRow[];
	/** the neighboring updates, for stepping through them */
	older: ChangelogLink | null;
	newer: ChangelogLink | null;
};

// "7:30p" → minutes past midnight, for ordering rows within a day
function startMinutes(range: string | undefined): number {
	return parseTimeToMinutes(range?.match(/^\d{1,2}:\d{2}[ap]/)?.[0] ?? "") ?? 0;
}

function toRow(change: ProgramChange): ChangeRow {
	return {
		kind: change.type === "modified" ? "moved" : change.type,
		day: change.day,
		program: change.program,
		was: change.oldTime ?? null,
		now: change.newTime ?? null,
	};
}

function rowOrder(a: ChangeRow, b: ChangeRow): number {
	return (
		DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day) ||
		startMinutes(a.was ?? a.now ?? undefined) - startMinutes(b.was ?? b.now ?? undefined)
	);
}

/**
 * Every changelog worth showing a visitor. The directory also holds files from
 * before the format settled (no severity or totals), timestamped re-runs of a
 * day that already has a file, and runs that only recorded warnings, none of
 * which describe a schedule change. A run where a pool only closed or
 * reopened is one.
 */
async function readEntries(): Promise<ChangelogEntry[]> {
	return (await loadChangelogs()).filter(
		(e) => typeof e.totalChanges === "number" && (e.totalChanges > 0 || !!e.closures?.length)
	);
}

// "Spring 2026 pt.1", "SPRING" and "spring" are all the same season as far as
// a visitor cares; the PDFs aren't consistent about the rest of the name
function seasonKey(season: string | null): string | null {
	return season?.trim().split(/\s+/)[0]?.toLowerCase() || null;
}

// entries are newest first, so the one before an entry in time is at index + 1.
// The changelog's own seasonChanged flag also fires when a start date moves
// within a season, so it isn't used here
function summarize(entry: ChangelogEntry, index: number, entries: ChangelogEntry[]): ChangelogSummary {
	const season = seasonKey(entry.scheduleSeason);
	const previous = entries[index + 1];
	return {
		date: entry.date,
		at: entry.timestamp || entry.date,
		// a pool closing or reopening is a change to it, like a session moving
		totalChanges: entry.totalChanges + (entry.closures?.length ?? 0),
		poolsChanged: entry.poolsChanged,
		season: entry.scheduleSeason,
		newSeason: !!season && !!previous && season !== seasonKey(previous.scheduleSeason),
	};
}

export async function listChangelogs(): Promise<ChangelogSummary[]> {
	return (await readEntries()).map(summarize);
}

export async function getChangelog(date?: string): Promise<ChangelogDetail | null> {
	const entries = await readEntries();
	const index = date ? entries.findIndex((e) => e.date === date) : 0;
	const entry = entries[index];
	if (!entry) return null;

	const pools = entry.pools
		.map((pool): PoolChanges => {
			const rows = pool.changes.map(toRow).sort(rowOrder);
			const poolMeta = findPool(pool.poolName);
			return {
				name: poolMeta?.displayName ?? pool.poolName,
				token: poolMeta ? getPoolToken(poolMeta.id) : null,
				pdfUrl: pool.pdfUrl ?? null,
				effectiveDate: pool.effectiveDate ?? null,
				moved: pool.programsModified,
				added: pool.programsAdded,
				removed: pool.programsRemoved,
				rows,
			};
		})
		// the grid's fixed pool order, so a pool is always in the same place;
		// a pool's changes in force come before those a posted schedule will make
		.sort(
			(a, b) =>
				poolIndex(a) - poolIndex(b) || (a.effectiveDate ?? "").localeCompare(b.effectiveDate ?? "")
		);

	return {
		...summarize(entry, index, entries),
		moved: entry.totalProgramsModified,
		added: entry.totalProgramsAdded,
		removed: entry.totalProgramsRemoved,
		scheduleStartDate: entry.scheduleStartDate,
		scheduleEndDate: entry.scheduleEndDate,
		pools,
		closures: (entry.closures ?? [])
			.map((c): ClosureRow => {
				const poolMeta = findPool(c.poolName);
				return {
					name: poolMeta?.displayName ?? c.poolName,
					token: poolMeta ? getPoolToken(poolMeta.id) : null,
					kind: c.kind,
					text: c.text,
					sourceUrl: c.sourceUrl ?? null,
				};
			})
			.sort((a, b) => poolIndex(a) - poolIndex(b)),
		older: link(entries[index + 1]),
		newer: link(entries[index - 1]),
	};
}

function link(entry: ChangelogEntry | undefined): ChangelogLink | null {
	return entry ? { date: entry.date, at: entry.timestamp || entry.date } : null;
}

function poolIndex(pool: { token: PoolToken | null }): number {
	const index = pool.token ? POOL_TOKENS.indexOf(pool.token) : -1;
	return index === -1 ? POOL_TOKENS.length : index;
}

/**
 * "Sep 11" for a changelog date or an ISO timestamp, read in Pacific time. A
 * bare date is taken at noon UTC so no US time zone can shift it a day.
 */
export function formatShortDate(value: string, options: Intl.DateTimeFormatOptions = {}): string {
	const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		timeZone: "America/Los_Angeles",
		...options,
	});
}
