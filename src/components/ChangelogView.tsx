import Link from "next/link";
import {
	formatShortDate,
	type ChangeKind,
	type ChangeRow,
	type ChangelogDetail,
	type ChangelogSummary,
	type ClosureRow,
	type PoolChanges,
} from "@/lib/changelog-data";
import PoolChip from "./PoolChip";
import { ExternalLinkIcon } from "@/components/icons";

const RAW_JSON_URL = "https://github.com/fwextensions/sf-pools/blob/main/data/changelog";

// a pool with more rows than this shows the first few and folds the rest away,
// so one reworked schedule doesn't bury the other pools
const FOLD_AFTER = 10;
const SHOWN_WHEN_FOLDED = 8;

const TAGS: Record<ChangeKind, { label: string; className: string }> = {
	moved: { label: "CHANGED", className: "bg-tint text-ink-2" },
	added: { label: "NEW", className: "bg-added-tint text-added" },
	removed: { label: "REMOVED", className: "bg-removed-tint text-removed" },
};

function plural(count: number, one: string, many = `${one}s`): string {
	return `${count} ${count === 1 ? one : many}`;
}

function poolCounts(pool: PoolChanges): string {
	return [
		pool.moved && `${pool.moved} CHANGED`,
		pool.added && `${pool.added} NEW`,
		pool.removed && `${pool.removed} REMOVED`,
	]
		.filter(Boolean)
		.join(" · ");
}

// On a phone each row stacks: day and tag, then the program, then the times.
// From 900px up it's one line in a six-column table, and the times wrapper
// dissolves so its three pieces take their own columns.
const ROW_GRID =
	"min-[900px]:grid-cols-[110px_minmax(0,1fr)_150px_24px_150px_84px] min-[900px]:items-center min-[900px]:gap-3";

// an empty was/now column holds a dash in the table, but on a phone the times
// share one line and a lone dash beside them reads as a stray mark
function Blank() {
	return <span className="hidden font-normal text-ink-2 min-[900px]:inline">—</span>;
}

function Row({ row }: { row: ChangeRow }) {
	const tag = TAGS[row.kind];
	return (
		<li
			className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b border-line py-2 text-body [grid-template-areas:'day_tag'_'program_program'_'times_times'] min-[900px]:min-h-9 min-[900px]:py-1.5 min-[900px]:[grid-template-areas:none] ${ROW_GRID}`}
		>
			<span className="font-medium [grid-area:day] min-[900px]:[grid-area:auto]">{row.day}</span>
			<span className="[grid-area:program] min-[900px]:[grid-area:auto]">{row.program}</span>
			<span className="flex items-baseline gap-2 [grid-area:times] min-[900px]:contents">
				{/* the table keeps an empty cell for each missing piece, but on a phone
				    an empty piece would still take a gap and indent the times */}
				<span className={`${row.kind === "removed" ? "text-ink-2 line-through" : "text-ink-2"} ${row.was ? "" : "max-[899px]:hidden"}`}>
					{row.was ?? <Blank />}
				</span>
				<span aria-hidden className={`text-ink-2 ${row.kind === "moved" ? "" : "max-[899px]:hidden"}`}>
					{row.kind === "moved" ? "→" : ""}
				</span>
				<span className={`font-semibold ${row.now ? "" : "max-[899px]:hidden"}`}>{row.now ?? <Blank />}</span>
			</span>
			<span
				className={`tag self-start justify-self-end [grid-area:tag] min-[900px]:self-center min-[900px]:[grid-area:auto] ${tag.className}`}
			>
				{tag.label}
			</span>
		</li>
	);
}

function PoolSection({ pool }: { pool: PoolChanges }) {
	const folded = pool.rows.length > FOLD_AFTER;
	const shown = folded ? pool.rows.slice(0, SHOWN_WHEN_FOLDED) : pool.rows;
	const hidden = folded ? pool.rows.slice(SHOWN_WHEN_FOLDED) : [];

	return (
		<section
			className="flex flex-col border-t-[3px] pt-2.5"
			style={{ borderColor: pool.token?.color ?? "var(--color-ink)" }}
		>
			<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-line pb-2.5">
				{pool.token && <PoolChip token={pool.token} />}
				<h3 className="flex-1 whitespace-nowrap text-body font-semibold">
					{pool.name}
					{/* a newly posted schedule's changes, listed before they start */}
					{pool.effectiveDate && (
						<span className="ml-2.5 font-mono text-label font-medium tracking-[.08em] text-alert">
							FROM {formatShortDate(pool.effectiveDate).toUpperCase()}
						</span>
					)}
				</h3>
				{/* the counts and the link wrap together, so the link stays at the right */}
				<span className="ml-auto font-mono text-label tracking-[.08em] text-ink-2">
					{poolCounts(pool)}
					{pool.pdfUrl && (
						<>
							{" · "}
							<a
								href={pool.pdfUrl}
								target="_blank"
								rel="noreferrer"
								aria-label={`${pool.name} schedule PDF`}
								data-pool={pool.name}
								className="link-inline whitespace-nowrap"
							>
								PDF<ExternalLinkIcon />
							</a>
						</>
					)}
				</span>
			</div>
			<div
				aria-hidden
				className={`font-mono hidden border-b border-line pb-1.5 pt-2 text-label tracking-[.08em] text-ink-2 min-[900px]:grid ${ROW_GRID}`}
			>
				<span>DAY</span>
				<span>PROGRAM</span>
				<span>WAS</span>
				<span />
				<span>NOW</span>
				<span />
			</div>
			<ul>
				{shown.map((row, i) => (
					<Row key={i} row={row} />
				))}
			</ul>
			{folded && (
				// opening it hides the button along with revealing the rest; there's
				// no "show fewer", since the rows above it would jump out from under it
				<details className="[&[open]>summary]:hidden">
					<summary className="control mt-2.5 list-none font-mono text-label font-semibold tracking-[.08em] hover:border-ink [&::-webkit-details-marker]:hidden">
						{/* trimmed to the caps, so the label centers in the box rather
						    than riding above the room left for descenders */}
						<span className="inline-block [text-box:trim-both_cap_alphabetic]">SHOW ALL {pool.rows.length} CHANGES</span>
					</summary>
					<ul>
						{hidden.map((row, i) => (
							<Row key={i} row={row} />
						))}
					</ul>
				</details>
			)}
		</section>
	);
}

const CLOSURE_TAGS: Record<ClosureRow["kind"], { label: string; className: string }> = {
	closed: { label: "CLOSED", className: "bg-alert-tint text-alert" },
	reopened: { label: "REOPENED", className: "bg-added-tint text-added" },
};

// a pool that closed or reopened: its programs didn't change, so there are no
// rows, just what happened
function ClosureSection({ closure }: { closure: ClosureRow }) {
	const tag = CLOSURE_TAGS[closure.kind];
	return (
		<section
			className="flex flex-col border-t-[3px] pt-2.5"
			style={{ borderColor: closure.token?.color ?? "var(--color-ink)" }}
		>
			<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-line pb-2.5">
				{closure.token && <PoolChip token={closure.token} />}
				<h3 className="flex-1 whitespace-nowrap text-body font-semibold">{closure.name}</h3>
				<span className={`tag ${tag.className}`}>{tag.label}</span>
			</div>
			<p className="border-b border-line py-2 text-body">
				{closure.text}
				{closure.sourceUrl && (
					<>
						{" "}
						<a href={closure.sourceUrl} target="_blank" rel="noreferrer" className="link-inline whitespace-nowrap">
							Read the notice<ExternalLinkIcon />
						</a>
					</>
				)}
			</p>
		</section>
	);
}

function UpdateList({ updates, current }: { updates: ChangelogSummary[]; current: string }) {
	return (
		<nav aria-label="Updates" className="flex flex-col border-t-2 border-ink min-[900px]:sticky min-[900px]:top-[calc(var(--site-sticky-h)+1rem)]">
			<div className="font-mono pb-2 pt-3 text-label font-semibold tracking-[.08em]">ALL UPDATES</div>
			{updates.map((update) => {
				const selected = update.date === current;
				return (
					<Link
						key={update.date}
						href={`/changes/${update.date}`}
						aria-current={selected ? "page" : undefined}
						className={`flex flex-col gap-1 border-b border-l-[3px] border-b-line py-3 pl-[11px] hover:bg-tint ${
							selected ? "border-l-ink bg-tint" : "border-l-transparent"
						}`}
					>
						<span className="font-mono text-small font-semibold tracking-[.04em]">
							{formatShortDate(update.at).toUpperCase()}
						</span>
						<span className="text-small text-ink-2">
							{plural(update.totalChanges, "change")} at {plural(update.poolsChanged, "pool")}
						</span>
						{update.newSeason && update.season && (
							<span className="tag self-start bg-added-tint text-added">
								NEW SEASON: {update.season.toUpperCase()}
							</span>
						)}
					</Link>
				);
			})}
		</nav>
	);
}

export default function ChangelogView({
	detail,
	updates,
}: {
	detail: ChangelogDetail | null;
	updates: ChangelogSummary[];
}) {
	const stats = detail && [
		{ value: detail.poolsChanged, label: "POOLS CHANGED" },
		{ value: detail.moved, label: "SESSIONS CHANGED" },
		{ value: detail.added, label: "SESSIONS ADDED" },
		{ value: detail.removed, label: "SESSIONS REMOVED" },
	];
	const range =
		detail?.scheduleStartDate && detail.scheduleEndDate
			? `${formatShortDate(detail.scheduleStartDate)} – ${formatShortDate(detail.scheduleEndDate)}`
			: null;
	const seasonLine = [detail?.season, range].filter(Boolean).join(" · ").toUpperCase();

	return (
		<main>
			<header className="pt-6">
				<h1 className="text-title font-semibold leading-tight">Schedule changes</h1>
				<p className="mt-1.5 max-w-[62ch] text-body text-ink-2">
					What changed in each weekly update, pool by pool. The schedules are checked every Friday; weeks
					with no changes aren&rsquo;t listed. Times are Pacific.
				</p>
			</header>

			{!detail || !stats ? (
				<p className="mt-6 bg-tint px-3 py-2.5 text-body">
					No schedule changes have been recorded yet.
				</p>
			) : (
				<div className="mt-7 flex flex-col-reverse gap-12 min-[900px]:grid min-[900px]:grid-cols-[220px_minmax(0,1fr)] min-[900px]:items-start min-[900px]:gap-14">
					<UpdateList updates={updates} current={detail.date} />

					<article className="flex flex-col gap-9">
						<section className="flex flex-col gap-4 border-t-2 border-ink pt-4">
							<div className="flex flex-col gap-1 min-[900px]:flex-row min-[900px]:items-baseline min-[900px]:justify-between">
								<h2 className="text-heading font-semibold">
									{formatShortDate(detail.at, { weekday: "long", month: "long" })}
								</h2>
								{seasonLine && (
									<span className="font-mono text-label tracking-[.08em] text-ink-2">{seasonLine}</span>
								)}
							</div>
							<div className="grid grid-cols-2 gap-1 min-[900px]:grid-cols-4">
								{stats.map(({ value, label }) => (
									<div key={label} className="flex flex-col gap-1 bg-tint px-3.5 py-3">
										<span className="text-heading font-semibold">{value}</span>
										<span className="font-mono text-label tracking-[.08em] text-ink-2">{label}</span>
									</div>
								))}
							</div>
						</section>

						{detail.closures.map((closure) => (
							<ClosureSection key={`${closure.name}|${closure.kind}`} closure={closure} />
						))}

						{detail.pools.map((pool) => (
							<PoolSection key={`${pool.name}|${pool.effectiveDate ?? ""}`} pool={pool} />
						))}

						<div className="font-mono flex flex-wrap items-baseline justify-between gap-3 text-label tracking-[.08em]">
							<span className="flex gap-6">
								{detail.older && (
									<Link href={`/changes/${detail.older.date}`} className="link-inline">
										← {formatShortDate(detail.older.at).toUpperCase()}
									</Link>
								)}
								{detail.newer && (
									<Link href={`/changes/${detail.newer.date}`} className="link-inline">
										{formatShortDate(detail.newer.at).toUpperCase()} →
									</Link>
								)}
							</span>
							<a
								href={`${RAW_JSON_URL}/${detail.date}.json`}
								target="_blank"
								rel="noreferrer"
								className="link-utility"
							>
								Raw JSON<ExternalLinkIcon />
							</a>
						</div>
					</article>
				</div>
			)}
		</main>
	);
}
