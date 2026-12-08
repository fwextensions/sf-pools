// /pools.md (see the rewrites in next.config.ts): the pool list and the
// admission fees as markdown
import { markdownHeaders, poolsIndexMarkdown } from "@/lib/page-markdown";
import { buildPoolPages } from "@/lib/pool-pages";
import { pacificToday } from "@/lib/closures";
import { loadAdmissionFees, loadPools, loadSchedules, loadUpcomingSchedules } from "@/lib/site-data";
import { SITE_URL } from "@/lib/site-url";

export const dynamic = "force-static";

export async function GET(): Promise<Response> {
	const [records, schedules, upcoming, fees] = await Promise.all([
		loadPools(),
		loadSchedules(),
		loadUpcomingSchedules(),
		loadAdmissionFees(),
	]);
	const pages = buildPoolPages(records, schedules, { upcoming, date: pacificToday() });
	const text = poolsIndexMarkdown(pages, SITE_URL, fees);
	return new Response(text, { headers: markdownHeaders(`${SITE_URL}/pools`) });
}
