// Markdown copies of the pool pages and the pool list, served at the page's
// URL plus ".md" as the llms.txt proposal suggests, and linked from each page
// with rel="alternate". They say what the HTML pages say, from the same data
// and the same wording helpers, so an agent reading one isn't told something
// the page doesn't show.
//
// Each copy is written once per build and served until the next one, so
// nothing here may say "today" or "this week": dates are absolute, and only
// closures that have already ended are dropped, as on the page.

import { passPrices, type AdmissionFeesData } from "./admission-fees";
import { endedNotice, pageListing, type PoolPage } from "./pool-pages";
import type { PoolAlert } from "./site-data";
import type { PoolSchedule, ProgramEntry } from "./schedule-schema";
import { closuresNotSuperseded, describeClosure, formatScheduledClosure, reopeningLine, type Closure } from "./closures";
import { formatGridQuery } from "./grid/url";
import { describeProgram } from "./program-display";
import { toTitleCase } from "./program-taxonomy";
import { DAYS } from "./sessions";
import { parseTimeToMinutes } from "./time";
import { formatScheduleDate } from "./utils";

export const CHECK_BEFORE_GOING =
	"SF Pools is an independent project, not a city site. Schedules are read from SF Rec & Park's PDFs by a model and can be wrong, so confirm with the pool's PDF or SF Rec & Park page before going.";

/** the markdown copy of a page at `path` */
export function markdownPath(path: string): string {
	return path === "/" ? "/index.html.md" : `${path.replace(/\/$/, "")}.md`;
}

/** "Lap Swim *", "[Rentals]": text that markdown would otherwise read as markup */
export function escapeMarkdown(text: string): string {
	return text.replace(/([\\`*_[\]<>#|])/g, "\\$1");
}

// a time that doesn't parse sorts last, as on the page
function startOrLast(p: ProgramEntry): number {
	return parseTimeToMinutes(p.startTime) ?? Number.MAX_SAFE_INTEGER;
}

// "2 LN" is a badge's shorthand; in a sentence it's lanes
function badgeText(badge: string): string {
	const lanes = /^(\d+) LN$/.exec(badge);
	return lanes ? `${lanes[1]} lane${lanes[1] === "1" ? "" : "s"}` : badge;
}

function sessionLines(program: ProgramEntry): string[] {
	const { title, badges, notes } = describeProgram(program);
	const details = badges.map(badgeText);
	const line = `- ${program.startTime}–${program.endTime} ${escapeMarkdown(title)}` +
		(details.length ? ` (${escapeMarkdown(details.join(", "))})` : "");
	return [line, ...notes.map((note) => `  - ${escapeMarkdown(note)}`)];
}

function poolLabel(page: PoolPage, schedule: PoolSchedule, token: PoolPage["pools"][number]["token"]): string {
	// North Beach's two pools say which is which
	return page.pools.length === 1
		? "Weekly schedule"
		: `${token?.name.match(/\((\w+)\)/)?.[1] ?? schedule.shortName} pool weekly schedule`;
}

function closureLine(closure: Closure): string {
	const clause = describeClosure(closure);
	return `**Closed${clause ? ` ${escapeMarkdown(clause)}` : ""}.** ${reopeningLine(closure)}` +
		(closure.sourceUrl ? ` [Read the notice](${closure.sourceUrl})` : "");
}

function scheduleSection(page: PoolPage, entry: PoolPage["pools"][number], today: string): string[] {
	const { schedule, token, standing } = entry;
	const programs = schedule.programs || [];
	const out = [`## ${poolLabel(page, schedule, token)}`, ""];

	// a pool closed with no end in sight, or whose schedule has run out, has
	// no week to list, as on the page
	if (standing.kind === "closed") return [...out, closureLine(standing.closure), ""];
	if (standing.kind === "ended") return [...out, endedNotice(schedule, standing), ""];

	const dates = [schedule.scheduleStartDate, schedule.scheduleEndDate]
		.filter(Boolean)
		.map((d) => formatScheduleDate(d, { year: "numeric", month: "short", day: "numeric" }))
		.join(" – ");
	const period = [schedule.scheduleSeason ? toTitleCase(schedule.scheduleSeason) : null, dates]
		.filter(Boolean)
		.join(" ");
	if (period) out.push(`Schedule: ${period}`, "");

	out.push(`${programs.length} session${programs.length === 1 ? "" : "s"} a week` +
		(schedule.lanes ? `, ${schedule.lanes} lanes` : "") + ".", "");

	if (schedule.closure) out.push(closureLine(schedule.closure), "");

	const closed = closuresNotSuperseded(schedule.scheduledClosures, schedule.closure)
		.filter((c) => c.endDate >= today)
		.sort((a, b) => a.startDate.localeCompare(b.startDate));
	if (closed.length) {
		out.push("Closed on these dates, which the schedule below doesn't show:", "");
		for (const c of closed) out.push(`- ${formatScheduledClosure(c)}${c.reason ? ` ${escapeMarkdown(c.reason)}` : ""}`);
		out.push("");
	}

	for (const day of DAYS) {
		const dayPrograms = programs.filter((p) => p.dayOfWeek === day).sort((a, b) => startOrLast(a) - startOrLast(b));
		out.push(`### ${day}`, "");
		out.push(...(dayPrograms.length ? dayPrograms.flatMap(sessionLines) : ["No sessions."]), "");
	}
	return out;
}

export type PoolMarkdownOptions = {
	siteUrl: string;
	/** the pool's alerts; those already parsed into a closure show with the schedule */
	alerts: PoolAlert[];
	/** YYYY-MM-DD in Pacific time; closures that ended before it are left out */
	today: string;
	/** the other pool pages, listed at the end */
	others?: PoolPage[];
};

/** /pools/<slug>.md: what the pool's page shows */
export function poolPageMarkdown(page: PoolPage, { siteUrl, alerts, today, others = [] }: PoolMarkdownOptions): string {
	const site = siteUrl.replace(/\/$/, "");
	const poolIds = page.pools.map(({ schedule }) => schedule.id);
	const grid = formatGridQuery({ tags: [], pools: poolIds, cell: null });
	const single = page.pools.length === 1;
	const notices = alerts.filter((a) => poolIds.includes(a.poolId) && !a.closure);
	const mapsQuery = encodeURIComponent(`${page.facilityName}, ${page.address}, San Francisco, CA`);

	const out = [
		`# ${escapeMarkdown(page.facilityName)}`,
		"",
		`> ${CHECK_BEFORE_GOING} Times are Pacific.`,
		"",
		`- Address: [${escapeMarkdown(page.address)}, San Francisco](https://www.google.com/maps/search/?api=1&query=${mapsQuery})`,
	];
	if (page.phone) out.push(`- Phone: ${page.phone}`);
	for (const { schedule, token, standing } of page.pools) {
		// a closed pool's last PDF is a schedule it isn't running
		if (!schedule.pdfScheduleUrl || standing.kind === "closed") continue;
		out.push(`- ${single ? "Schedule PDF" : `${token?.name ?? schedule.shortName} schedule PDF`}: ${schedule.pdfScheduleUrl}`);
	}
	if (page.pageUrl) out.push(`- SF Rec & Parks page: ${page.pageUrl}`);
	out.push(`- Web page: ${site}/pools/${page.slug}`);
	out.push(`- Week grid for this pool: ${site}/${grid ? `?${grid}` : ""}`);
	out.push("");

	if (notices.length) {
		out.push("## Alerts", "");
		for (const alert of notices) {
			const text = escapeMarkdown(alert.alertText);
			out.push(`- ${alert.documentUrl ? `[${text}](${alert.documentUrl})` : text}`);
		}
		out.push("");
	}

	for (const entry of page.pools) out.push(...scheduleSection(page, entry, today));

	out.push("## Other pools", "");
	out.push(...others.map((p) => poolLink(p, site)));
	out.push(`- [All pools](${site}${markdownPath("/pools")})`, "");
	return out.join("\n").replace(/\n+$/, "\n");
}

function poolLink(page: PoolPage, site: string): string {
	const listing = pageListing(page);
	return `- [${escapeMarkdown(page.facilityName)}](${site}${markdownPath(`/pools/${page.slug}`)}): ` +
		`${escapeMarkdown(page.address)}, ` +
		("note" in listing
			? listing.note.toLowerCase()
			: `${listing.sessions} session${listing.sessions === 1 ? "" : "s"} a week`);
}

const dollars = (price: number) => `$${price.toLocaleString("en-US")}`;

// "Children 0-17", or "Medi-Cal" for a group named by who qualifies, as the page puts it
function groupLabel({ name, detail }: { name: string; detail: string | null }): string {
	if (detail && !/\d/.test(detail)) return detail.replace(/\s+recipients?$/i, "");
	return detail ? `${name} ${detail}` : name;
}

function feesSection(fees: AdmissionFeesData): string[] {
	const out = [
		"## Admission fees",
		"",
		"The same at every pool. To purchase a swim pass or register for a class, visit https://sfrecpark.org/register. Drop-in visitors can pay the entry fee with exact cash or credit card at the pool entrance.",
		"",
	];
	for (const pass of passPrices(fees.groups)) {
		out.push(`### ${escapeMarkdown(pass.name)}`, "");
		for (const { groups, price } of pass.prices) {
			out.push(`- ${escapeMarkdown(groups.map(groupLabel).join(" / "))}: ${dollars(price)}`);
		}
		out.push("");
	}
	const effective = fees.effectiveDate
		? `Effective ${formatScheduleDate(fees.effectiveDate, { month: "long", day: "numeric", year: "numeric" })}. `
		: "";
	out.push(`${effective}The full list of passes is in the [fee notice PDF](${fees.source}).`);
	return out;
}

/** /pools.md: the pool list, and what a swim costs */
export function poolsIndexMarkdown(pages: PoolPage[], siteUrl: string, fees: AdmissionFeesData | null = null): string {
	const site = siteUrl.replace(/\/$/, "");
	const out = [
		"# Pools",
		"",
		"> San Francisco's public pools, run by SF Rec & Parks. Each pool's page has its address and its full weekly schedule.",
		"",
	];
	out.push(...pages.map((page) => poolLink(page, site)));
	if (fees) out.push("", ...feesSection(fees));
	return out.join("\n") + "\n";
}

/** the headers every markdown copy is served with */
export function markdownHeaders(canonicalUrl: string): HeadersInit {
	return {
		"Content-Type": "text/markdown; charset=utf-8",
		// the HTML page is the one search engines should list
		Link: `<${canonicalUrl}>; rel="canonical"`,
	};
}
