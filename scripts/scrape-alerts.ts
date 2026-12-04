// Scrape pool alerts from SF Rec & Park website
import "dotenv/config";
import { writeFile, readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { load } from "cheerio";
import type { AlertsData, PoolAlert, PoolRecord } from "../src/lib/site-data";
import { fetchText } from "./http";
import { detectClosure, mergeClosure, type Closure } from "../src/lib/closures";
import { enrichClosure } from "../src/lib/closure-enrichment";
import { formatUsageSummary, sessionUsage } from "../src/lib/llm-usage";
import { fetchPdfBuffer } from "./http";
import {
	cleanText,
	findFacilityAlerts,
	isRealAlert,
	MAX_ALERT_LEN,
	MIN_PROSE_LEN,
} from "../src/lib/facility-alerts";

const LIST_URL = "https://sfrecpark.org/482/Swimming-Pools";
const OUT_DIR = path.join(process.cwd(), "public", "data");
const OUT_FILE = path.join(OUT_DIR, "alerts.json");
const POOLS_FILE = path.join(process.cwd(), "data", "pools.json");

function sleep(ms: number) {
	return new Promise((res) => setTimeout(res, ms));
}

async function loadPools(): Promise<PoolRecord[]> {
	try {
		const raw = await readFile(POOLS_FILE, "utf-8");
		return JSON.parse(raw);
	} catch {
		return [];
	}
}

async function scrapeSiteWideAlerts(): Promise<string[]> {
	console.log("Scraping site-wide alerts from:", LIST_URL);
	const html = await fetchText(LIST_URL);
	const $ = load(html);

	const alerts: string[] = [];

	// look for the main content area
	$(".fr-view").each((_i, el) => {
		const $el = $(el);
		// skip footer/navigation areas
		if ($el.closest(".footer, .nav, .header").length) return;

		// look for list items or paragraphs that might be alerts
		$el.find("li, p").each((_j, item) => {
			const text = cleanText($(item).text());
			// skip very short or very long text
			if (text.length < MIN_PROSE_LEN || text.length > MAX_ALERT_LEN) return;
			// check for alert keywords
			if (isRealAlert(text)) {
				// avoid duplicates
				if (!alerts.includes(text)) {
					alerts.push(text);
				}
			}
		});
	});

	return alerts;
}

type CheerioApi = ReturnType<typeof load>;

async function scrapePoolAlerts(): Promise<PoolAlert[]> {
	// pools.json is the source of truth for facility page URLs
	const pools = await loadPools();
	if (pools.length === 0) {
		console.warn("Could not load pools.json, skipping pool alerts");
		return [];
	}

	const alerts: PoolAlert[] = [];
	const now = new Date().toISOString();
	// several pools can share one facility page (North Beach warm + cool), so
	// fetch each distinct page once and attribute its alerts to every pool on it
	const pageCache = new Map<string, CheerioApi>();

	for (const pool of pools) {
		try {
			let $page = pageCache.get(pool.pageUrl);
			if (!$page) {
				await sleep(400);
				console.log("Checking alerts for:", pool.shortName);
				$page = load(await fetchText(pool.pageUrl));
				pageCache.set(pool.pageUrl, $page);
			} else {
				console.log("Checking alerts for:", pool.shortName, "(cached page)");
			}

			// near-duplicates (a notice repeated in nested elements, or as both
			// prose and a document title) are already merged here
			for (const { text: alertText, documentUrl } of findFacilityAlerts($page, pool.pageUrl)) {
				alerts.push({
					poolId: pool.id,
					poolName: pool.shortName,
					pageUrl: pool.pageUrl,
					alertText,
					scrapedAt: now,
					documentUrl,
					// the deterministic floor; enrichClosureAlerts may refine this
					closure: detectClosure(alertText, {
						referenceDate: now,
						sourceUrl: documentUrl,
					}),
				});
			}
		} catch (err) {
			console.warn("Failed to check alerts for", pool.shortName, err);
		}
	}

	return alerts;
}

export async function scrapeAllAlerts(): Promise<AlertsData> {
	const siteWideAlerts = await scrapeSiteWideAlerts();
	const poolAlerts = await scrapePoolAlerts();
	await enrichClosureAlerts(poolAlerts, new Date().toISOString().slice(0, 10));

	return {
		siteWideAlerts,
		poolAlerts,
		lastUpdated: new Date().toISOString(),
	};
}

export async function loadPreviousAlerts(): Promise<AlertsData | null> {
	try {
		const raw = await readFile(OUT_FILE, "utf-8");
		return JSON.parse(raw) as AlertsData;
	} catch {
		return null;
	}
}

export function findNewAlerts(
	previous: AlertsData | null,
	current: AlertsData
): { newSiteWide: string[]; newPoolAlerts: PoolAlert[] } {
	if (!previous) {
		return {
			newSiteWide: current.siteWideAlerts,
			newPoolAlerts: current.poolAlerts,
		};
	}

	const newSiteWide = current.siteWideAlerts.filter(
		(a) => !previous.siteWideAlerts.includes(a)
	);

	const newPoolAlerts = current.poolAlerts.filter((a) => {
		return !previous.poolAlerts.some(
			(p) => p.poolName === a.poolName && p.alertText === a.alertText
		);
	});

	return { newSiteWide, newPoolAlerts };
}

/**
 * Run every closure-shaped alert past the model. Only alerts that already look
 * like a closure are sent, so this costs a handful of short calls a week rather
 * than one per alert. Failures are swallowed by enrichClosure, leaving the
 * deterministic reading in place.
 */
export async function enrichClosureAlerts(alerts: PoolAlert[], today: string): Promise<void> {
	for (const alert of alerts) {
		// the patterns found a closure, or the text mentions one but was too vague
		// for them — both are worth a second read
		const worthEnriching = alert.closure !== null || /clos(ed|ure|ing)/i.test(alert.alertText);
		if (!worthEnriching) continue;

		// the notice PDF is where the real detail lives; a failed download just
		// means the model reads the link text alone
		let pdfBuffer: Buffer | null = null;
		if (alert.documentUrl) {
			try {
				pdfBuffer = await fetchPdfBuffer(alert.documentUrl);
			} catch (err) {
				console.warn("could not fetch notice pdf for", alert.poolName, err);
			}
		}

		const enrichment = await enrichClosure({
			text: alert.alertText,
			pdfBuffer,
			poolName: alert.poolName,
			today,
		});
		if (!enrichment) continue;

		alert.closure = mergeClosure(alert.closure, enrichment, {
			today,
			rawText: alert.alertText,
			sourceUrl: alert.documentUrl,
		});

		if (alert.closure) {
			console.log(
				`  closure [${alert.poolName}] ${alert.closure.source}: ${alert.closure.summary}` +
					(alert.closure.suppressPrograms ? "" : " (programs NOT hidden)") +
					(alert.closure.disagreement ? ` -- ${alert.closure.disagreement}` : "")
			);
		}
	}
}

export type ClosureChange = {
	alert: PoolAlert;
	closure: Closure;
	kind: "new" | "changed";
	/** what moved, for the notification */
	detail: string;
};

function closureFingerprint(c: Closure): string {
	// deliberately excludes the model-written summary: if that ever drifts
	// between runs it would re-notify every week for the same closure. Everything
	// here is either scraped text or a decision derived from it.
	return [c.startDate, c.endDate, c.indefinite, c.suppressPrograms, c.rawText].join("|");
}

/**
 * Closures that appeared or moved since the last scrape. Used to notify once
 * when a closure is first seen and again only if it actually changes, rather
 * than every week for the length of the closure.
 */
export function findClosureChanges(
	previous: AlertsData | null,
	current: AlertsData
): ClosureChange[] {
	const changes: ClosureChange[] = [];
	const prevByPool = new Map<string, PoolAlert>();
	for (const a of previous?.poolAlerts ?? []) {
		if (a.closure) prevByPool.set(a.poolId, a);
	}

	for (const alert of current.poolAlerts) {
		const closure = alert.closure;
		if (!closure) continue;
		const prev = prevByPool.get(alert.poolId);
		if (!prev?.closure) {
			changes.push({ alert, closure, kind: "new", detail: "newly announced" });
			continue;
		}
		if (closureFingerprint(prev.closure) !== closureFingerprint(closure)) {
			const was = prev.closure.endDate ?? (prev.closure.indefinite ? "indefinite" : "unknown");
			const now = closure.endDate ?? (closure.indefinite ? "indefinite" : "unknown");
			changes.push({
				alert,
				closure,
				kind: "changed",
				detail: was === now ? "notice updated" : `end moved ${was} -> ${now}`,
			});
		}
	}

	return changes;
}

export async function main(options: { notify?: boolean } = {}) {
	const previous = await loadPreviousAlerts();
	const current = await scrapeAllAlerts();

	console.log("\n--- Results ---");
	console.log("Site-wide alerts:", current.siteWideAlerts.length);
	console.log("Pool alerts:", current.poolAlerts.length);

	if (current.poolAlerts.length > 0) {
		console.log("\nPool alerts found:");
		for (const a of current.poolAlerts) {
			console.log(`  [${a.poolName}] ${a.alertText.slice(0, 80)}...`);
		}
	}

	// closures notify separately, with their dates and notice link, so they are
	// excluded here rather than announced twice
	const closureChanges = findClosureChanges(previous, current);
	if (closureChanges.length > 0) {
		console.log("\n🚧 Closure changes:");
		for (const c of closureChanges) {
			console.log(`  [${c.alert.poolName}] ${c.kind}: ${c.detail}`);
		}
		if (options.notify) {
			const { notifyClosureChange } = await import("./notify");
			await notifyClosureChange(closureChanges);
		}
	}

	// check for new alerts
	const { newSiteWide, newPoolAlerts } = findNewAlerts(previous, current);
	const newNonClosureAlerts = newPoolAlerts.filter((a) => !a.closure);
	if (newSiteWide.length > 0 || newNonClosureAlerts.length > 0) {
		console.log("\n🆕 New alerts detected!");
		console.log("  New site-wide:", newSiteWide.length);
		console.log("  New pool alerts:", newNonClosureAlerts.length);

		// send notification if requested
		if (options.notify) {
			const { notifyNewAlerts } = await import("./notify");
			await notifyNewAlerts(newSiteWide, newNonClosureAlerts);
		}
	}

	await mkdir(OUT_DIR, { recursive: true });
	await writeFile(OUT_FILE, JSON.stringify(current, null, "\t"), "utf-8");
	console.log("\nWrote:", OUT_FILE);
	const usageSummary = formatUsageSummary(sessionUsage("closure-enrich"));
	if (usageSummary) console.log(usageSummary);

	return { current, newSiteWide, newPoolAlerts };
}

if (import.meta.main) {
	const notify = process.argv.includes("--notify");
	main({ notify }).catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
