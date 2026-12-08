import type { Metadata } from "next";
import AdmissionFees from "@/components/pools/AdmissionFees";
import PoolAnchorRedirect from "@/components/pools/PoolAnchorRedirect";
import PoolList from "@/components/pools/PoolList";
import { markdownPath } from "@/lib/page-markdown";
import { buildPoolPages } from "@/lib/pool-pages";
import { pacificToday } from "@/lib/closures";
import { loadAdmissionFees, loadPools, loadSchedules, loadUpcomingSchedules } from "@/lib/site-data";

export const metadata: Metadata = {
	title: "Pools",
	description: "San Francisco's public swimming pools, with each one's address and weekly swim schedule, and what a swim costs.",
	alternates: { canonical: "/pools", types: { "text/markdown": markdownPath("/pools") } },
};

export default async function PoolsPage() {
	const [records, schedules, upcoming, fees] = await Promise.all([
		loadPools(),
		loadSchedules(),
		loadUpcomingSchedules(),
		loadAdmissionFees(),
	]);
	// each pool as it stands when the page is built, as on its own page
	const pages = buildPoolPages(records, schedules, { upcoming, date: pacificToday() });

	return (
		<main>
			<header className="pt-6 pb-3">
				<h1 className="text-title font-semibold leading-tight">Pools</h1>
				<p className="mt-1.5 max-w-[62ch] text-body text-ink-2">
					San Francisco&rsquo;s public pools, run by SF Rec &amp; Parks. Each page has the pool&rsquo;s
					address and its full weekly schedule.
				</p>
			</header>

			<PoolList pages={pages} className="mt-3 border-t-2 border-ink" />
			{fees ? <AdmissionFees fees={fees} /> : null}
			<PoolAnchorRedirect />
		</main>
	);
}
