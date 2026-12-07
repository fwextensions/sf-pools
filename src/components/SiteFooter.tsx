import Link from "next/link";
import { formatShortDate, listChangelogs } from "@/lib/changelog-data";
import { ExternalLinkIcon } from "@/components/icons";
import { loadAlerts } from "@/lib/site-data";

const REC_PARK_URL = "https://sfrecpark.org";
const GITHUB_URL = "https://github.com/fwextensions/sf-pools";

// every weekly run rewrites the alerts file, so its timestamp is the last time
// the schedules were checked, whether or not anything changed
async function readLastChecked(): Promise<string | null> {
	return (await loadAlerts())?.lastUpdated ?? null;
}

// the schedules are checked every Friday, so the date only needs calling out
// when a run has been missed. The site is rebuilt nightly, so this stays
// within a day of true even though the footer is prerendered
const STALE_AFTER_DAYS = 8;

function isStale(checked: string, now: Date = new Date()): boolean {
	return now.getTime() - new Date(checked).getTime() > STALE_AFTER_DAYS * 24 * 60 * 60 * 1000;
}

// on a phone the two groups run together as one list of full-width rows,
// so the group labels drop out; from 900px up they're two labelled columns
const linkClass =
	"flex h-12 items-center border-b border-line text-body font-medium text-ink underline-offset-[3px] hover:underline " +
	"min-[900px]:h-auto min-[900px]:border-0";
const groupLabelClass =
	"font-mono hidden text-label font-medium tracking-[.08em] text-ink-2 min-[900px]:mb-1 min-[900px]:block";

export default async function SiteFooter() {
	const [lastChecked, changelogs] = await Promise.all([readLastChecked(), listChangelogs()]);
	const lastChange = changelogs[0] ?? null;

	return (
		<footer className="mt-16 border-t-2 border-ink pt-6 min-[900px]:pt-7">
			<div className="flex flex-col gap-5 min-[900px]:grid min-[900px]:grid-cols-[2fr_1fr_1fr] min-[900px]:gap-12">
				<div className="flex max-w-[460px] flex-col gap-2.5">
					<div className="font-mono text-small font-semibold tracking-[.08em]">SF POOLS</div>
					<p className="text-body leading-relaxed text-ink-2">
						Schedules pulled from the PDFs that SF Rec &amp; Parks publishes. This is an independent project, not a
						city site, so check the official page before you go.
					</p>
				</div>
				<div className="flex flex-col border-t border-line min-[900px]:contents">
					<nav aria-label="This site" className="flex flex-col min-[900px]:gap-3">
						<div className={groupLabelClass}>THIS SITE</div>
						<Link href="/pools" className={linkClass}>
							Pools
						</Link>
						<Link href="/about" className={linkClass}>
							About
						</Link>
						<Link href="/changes" className={linkClass}>
							Schedule changes
						</Link>
					</nav>
					<nav aria-label="Elsewhere" className="flex flex-col min-[900px]:gap-3">
						<div className={groupLabelClass}>ELSEWHERE</div>
						<a href={REC_PARK_URL} target="_blank" rel="noreferrer" className={linkClass}>
							SF Rec &amp; Parks<ExternalLinkIcon />
						</a>
						<a href={GITHUB_URL} target="_blank" rel="noreferrer" className={linkClass}>
							Code on GitHub<ExternalLinkIcon />
						</a>
					</nav>
				</div>
			</div>
			<div className="font-mono mt-5 flex flex-col gap-1 text-label tracking-[.08em] text-ink-2 min-[900px]:mt-9 min-[900px]:flex-row min-[900px]:items-baseline min-[900px]:justify-between min-[900px]:border-t min-[900px]:border-line min-[900px]:pt-3.5">
				{lastChecked && (
					<span className={isStale(lastChecked) ? "text-alert" : undefined}>
						SCHEDULES CHECKED {formatShortDate(lastChecked, { weekday: "short" }).toUpperCase()}
						{isStale(lastChecked) && " · MAY BE OUT OF DATE"}
					</span>
				)}
				{lastChange && (
					<Link
						href="/changes"
						className="link-inline hidden min-[900px]:inline"
					>
						WHAT CHANGED →
					</Link>
				)}
			</div>
		</footer>
	);
}
