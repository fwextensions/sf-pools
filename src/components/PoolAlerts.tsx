import type { AlertsData, PoolAlert } from "@/lib/site-data";
import { PoolSchedule } from "@/lib/schedule-schema";
import ClosureNotice from "@/components/ClosureNotice";
import AlertCarousel from "@/components/AlertCarousel";
import type { ClosureWindow, ScheduleGap, SharedClosure } from "@/lib/pool-calendar";
import { formatScheduleDate } from "@/lib/utils";
import { hasClosureEnded } from "@/lib/closures";
import { alertShowsFor, type EmergencyAlert } from "@/lib/emergency-alerts";
import EmergencyAlertNotice from "@/components/EmergencyAlertNotice";
import { alertRank, compareNotices, gapRank, NoticeTier, sharedClosureRank, type NoticeRank } from "@/lib/notice-order";

type Props = {
	alerts?: AlertsData | null;
	/** Rec & Park emergency alerts that read as affecting the pools */
	emergencyAlerts?: EmergencyAlert[];
	pools: PoolSchedule[];
	selectedPools: string[];
	/** closures from the PDFs' notes that fall in the week the grid shows */
	weekClosures?: SharedClosure[];
	/** printed schedules that end, start or change inside that week */
	scheduleGaps?: ScheduleGap[];
	/** the first date the grid shows */
	from?: string;
}

export default function PoolAlerts({ alerts, emergencyAlerts = [], pools, selectedPools, weekClosures = [], scheduleGaps = [], from = "" }: Props) {
	// a facility page can keep a closure notice up after the pool reopens,
	// until the next weekly scrape drops it; one that has ended says nothing
	const poolAlerts = (alerts?.poolAlerts ?? []).filter((a) => !(from && a.closure && hasClosureEnded(a.closure, from)));
	// a closure shows when any pool it names is in the filter
	const relevantClosures = weekClosures
		.map((c) => ({
			...c,
			windows: c.windows
				.map((w) => ({
					...w,
					poolIds: selectedPools.length === 0 ? w.poolIds : w.poolIds.filter((id) => selectedPools.includes(id)),
				}))
				.filter((w) => w.poolIds.length > 0),
		}))
		.filter((c) => c.windows.length > 0);
	const relevantGaps = scheduleGaps
		.map((g) => ({
			...g,
			poolIds: selectedPools.length === 0 ? g.poolIds : g.poolIds.filter((id) => selectedPools.includes(id)),
		}))
		.filter((g) => g.poolIds.length > 0);

	// filter alerts to match selected pools (or show all if no pools selected)
	const relevantAlerts = selectedPools.length === 0
		? poolAlerts
		: poolAlerts.filter((a) => {
			return selectedPools.some((poolId) => {
				const poolMeta = pools.find((p) => p.id === poolId);
				if (!poolMeta) return false;
				
				const shortName = poolMeta.shortName;
				const titleName = poolMeta.nameTitle;
				const alertLower = a.poolName.toLowerCase();

				// exact matches
				if (a.poolName === shortName || a.poolName === titleName) {
					return true;
				}

				// check if alert contains significant words from pool name
				const commonWords = new Set(
					["pool", "swimming", "aquatic", "aquatics", "center"]);
				const shortNameLower = shortName?.toLowerCase() || "";
				const poolWords = shortNameLower.split(/[\s-]+/).filter(w => w.length > 2 && !commonWords.has(w));
				const alertWords = alertLower.split(/[\s-]+/).filter(w => w.length > 2 && !commonWords.has(w));
				const matchCount = poolWords.filter(pw => alertWords.some(aw => aw.includes(pw) || pw.includes(aw))).length;

				if (matchCount >= 2) {
					return true;
				}

				return false;
			});
		});

	// an alert for every pool shows whatever the filter; one naming pools,
	// only with one of them in it
	const relevantEmergencies = emergencyAlerts.filter((a) => alertShowsFor(a, selectedPools));

	if (relevantEmergencies.length === 0 && relevantAlerts.length === 0 && relevantClosures.length === 0 && relevantGaps.length === 0) {
		return null;
	}

	const poolName = (id: string) => {
		const pool = pools.find((p) => p.id === id);
		return pool?.shortName || pool?.nameTitle || id;
	};

	type Card = NoticeRank & { key: string; node: React.ReactNode };
	const cards: Card[] = [
		...relevantEmergencies.map((a): Card => ({
			tier: NoticeTier.emergency,
			date: "",
			key: `emergency-${a.id}`,
			node: <EmergencyAlertNotice key={`emergency-${a.id}`} alert={a} />,
		})),
		...relevantClosures.map((c): Card => {
			const key = `week-${c.startDate}-${c.endDate}-${c.reason}`;
			return { ...sharedClosureRank(c, from), key, node: <SharedClosureCard key={key} closure={c} poolName={poolName} /> };
		}),
		...relevantGaps.map((g): Card => {
			const key = `gap-${g.kind}-${g.date}-${g.nextStart ?? ""}`;
			return { ...gapRank(g), key, node: <GapCard key={key} gap={g} from={from} poolName={poolName} /> };
		}),
		...relevantAlerts.map((alert, i): Card => {
			const key = `pool-${i}`;
			return { ...alertRank(alert.closure, from), key, node: <AlertCard key={key} alert={alert} /> };
		}),
	];
	cards.sort(compareNotices);

	return (
		// one row that scrolls sideways once there are more than fit; one or
		// two (three on a desktop) share the row between them. What affects a
		// visit today leads, and a pool closed for the season trails
		<AlertCarousel count={cards.length}>{cards.map((c) => c.node)}</AlertCarousel>
	);
}

function SharedClosureCard({ closure: c, poolName }: { closure: SharedClosure; poolName: (id: string) => string }) {
	return (
		<div className="font-sans border-l-[3px] border-alert bg-alert-tint px-3 py-2.5">
			<div className="font-mono text-label font-semibold tracking-[.08em] text-alert">
				<span aria-hidden className="status-dot ring-2 ring-alert ring-inset" />
				CLOSED
			</div>
			{c.windows.length === 1 ? (
				<>
					<p className="mt-1 text-body font-medium text-ink">
						{formatWhen(c, c.windows[0])}
						{c.reason ? ` for ${c.reason}` : ""}
					</p>
					<p className="mt-0.5 text-small text-ink-2">
						{c.windows[0]!.poolIds.map(poolName).join(", ")}
					</p>
				</>
			) : (
				// pools closing different hours for the same thing, such
				// as a training day, share a notice with a line per window
				<>
					<p className="mt-1 text-body font-medium text-ink">
						{formatWhen(c)}
						{c.reason ? ` for ${c.reason}` : ""}
					</p>
					<ul className="mt-0.5 text-small text-ink-2">
						{c.windows.map((w) => (
							<li key={`${w.startTime}-${w.endTime}`}>
								{w.poolIds.map(poolName).join(", ")}
								{" · "}
								{w.startTime && w.endTime ? `${w.startTime}–${w.endTime}` : "all day"}
							</li>
						))}
					</ul>
				</>
			)}
		</div>
	);
}

function GapCard({ gap: g, from, poolName }: { gap: ScheduleGap; from: string; poolName: (id: string) => string }) {
	if (g.kind === "changes") {
		// a posted schedule takes over mid-week: not a problem, so not
		// in the alert colors, but the grid's times change that day
		return (
			<div className="font-sans border-l-[3px] border-line-strong bg-tint px-3 py-2.5">
				<div className="font-mono text-label font-semibold tracking-[.08em] text-ink-2">
					NEW SCHEDULE
				</div>
				<p className="mt-1 text-body font-medium text-ink">
					New schedule from {formatDay(g.date)}
				</p>
				<p className="mt-0.5 text-small text-ink-2">
					{g.poolIds.map(poolName).join(", ")} · the times shown change that day
				</p>
			</div>
		);
	}
	// the grid has no sessions for these pools past the end of their
	// printed schedule, or before the start of the next one
	return (
		<div className="font-sans border-l-[3px] border-alert bg-alert-tint px-3 py-2.5">
			<div className="font-mono text-label font-semibold tracking-[.08em] text-alert">
				<span aria-hidden className="status-dot ring-2 ring-alert ring-inset" />
				NO SCHEDULE
			</div>
			<p className="mt-1 text-body font-medium text-ink">
				{g.kind === "starts"
					? `New schedule starts ${formatDay(g.date)}`
					: `Schedule ${g.date < from ? "ended" : "ends"} ${formatDay(g.date)}`}
			</p>
			<p className="mt-0.5 text-small text-ink-2">
				{g.poolIds.map(poolName).join(", ")}
				{g.kind === "starts"
					? " · nothing listed before then"
					: g.nextStart
						? ` · nothing listed until the new one starts ${formatDay(g.nextStart)}`
						: " · nothing listed after that until a new one is posted"}
			</p>
		</div>
	);
}

function AlertCard({ alert }: { alert: PoolAlert }) {
	// a parsed closure renders as its date range and linked notice; a
	// plain alert still shows its text
	if (alert.closure) return <ClosureNotice closure={alert.closure} poolName={alert.poolName} />;
	return (
		<div
			className="font-sans border-l-[3px] border-alert bg-alert-tint px-3 py-2.5"
			data-pool={alert.poolName}
		>
			<div className="font-mono text-label font-semibold tracking-[.08em] text-alert">
				ALERT
			</div>
			<p className="mt-1 text-body text-ink">
				<span className="font-medium">{alert.poolName}: </span>
				{alert.documentUrl ? (
					<a
						href={alert.documentUrl}
						target="_blank"
						rel="noreferrer"
						className="link-inline"
					>
						{alert.alertText}
					</a>
				) : (
					alert.alertText
				)}
			</p>
		</div>
	);
}

/** "Mon Oct 12" */
function formatDay(date: string): string {
	return formatScheduleDate(date, { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
}

/** "Mon Oct 12" / "Mon Nov 2 – Sat Nov 21" / "Thu Oct 22, 12:00p–2:00p" */
function formatWhen(c: SharedClosure, window?: ClosureWindow): string {
	let when = formatDay(c.startDate);
	if (c.endDate !== c.startDate) when += ` – ${formatDay(c.endDate)}`;
	if (window?.startTime && window.endTime) when += `, ${window.startTime}–${window.endTime}`;
	return when;
}
