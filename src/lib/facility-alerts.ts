// Finds alert text on a pool's facility page. Used by scripts/scrape-alerts.ts;
// kept out of anything the browser imports so cheerio stays out of the bundle.
import { load } from "cheerio";
import type { AnyNode } from "domhandler";

type CheerioApi = ReturnType<typeof load>;

/** a candidate alert, plus the notice PDF it came from when there is one */
export type AlertCandidate = { text: string; documentUrl: string | null };

// keywords that suggest an alert or notice
const ALERT_KEYWORDS = [
	"closed",
	"closure",
	"cancelled",
	"canceled",
	"suspended",
	"temporarily",
	"until further notice",
	"out of service",
	"broken",
	"emergency",
	"please note",
	"attention",
	"important notice",
	"advisory",
	"warning",
];

// patterns to exclude (boilerplate text)
const EXCLUDE_PATTERNS = [
	"report a maintenance issue",
	"call 311",
	"click here to report",
	"this pool offers",
	"playground is located",
	"the project includes",
	"register at sfrecpark.org",
	"pre-registration required",
];

// text-length bounds for candidate alerts
export const MIN_PROSE_LEN = 20;
const MIN_DOC_TITLE_LEN = 8;
export const MAX_ALERT_LEN = 500;

// elements that start a new line, so their text must not run into a neighbour's
const BLOCK_TAGS = new Set([
	"p", "div", "li", "br", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6",
	"ul", "ol", "blockquote", "section", "article",
]);

// a prose candidate holding one of these is a wrapper around paragraphs that
// are checked on their own
const BLOCK_SELECTOR = "p, div, li, ul, ol, table, blockquote";

export function isRealAlert(text: string): boolean {
	const lower = text.toLowerCase();
	// must contain an alert keyword
	if (!ALERT_KEYWORDS.some((kw) => lower.includes(kw))) {
		return false;
	}
	// must not be boilerplate
	if (EXCLUDE_PATTERNS.some((pat) => lower.includes(pat))) {
		return false;
	}
	return true;
}

export function cleanText(text: string): string {
	return text
		.replace(/ /g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * An element's text with a space where a block element or <br> breaks the
 * line. cheerio's .text() joins "<p>Dear Swimmers.</p><p>Mission Pool..."
 * into "Dear Swimmers.Mission Pool...".
 */
export function blockText(nodes: AnyNode[]): string {
	let out = "";
	for (const node of nodes) {
		if (node.type === "text") {
			out += node.data;
		} else if ("children" in node && "name" in node) {
			const isBlock = BLOCK_TAGS.has(node.name);
			if (isBlock) out += " ";
			out += blockText(node.children);
			if (isBlock) out += " ";
		}
	}
	return out;
}

/** alert text from prose in the page's main content area */
export function collectProseAlerts($page: CheerioApi): AlertCandidate[] {
	const found: AlertCandidate[] = [];

	$page(".editorContent.fr-view, .fr-view").each((_i, el) => {
		const $el = $page(el);
		// skip footer/navigation
		if ($el.closest(".footer, .nav, .header, .cp-Splash").length) return;

		// check paragraphs for alert content
		$el.find("p, strong, span").each((_j, item) => {
			const $item = $page(item);
			// a span wrapping several paragraphs would repeat them as one run-on
			// alert; the paragraphs themselves are checked instead
			if ($item.find(BLOCK_SELECTOR).length) return;
			const text = cleanText(blockText([item]));
			// skip very short or very long text
			if (text.length < MIN_PROSE_LEN || text.length > MAX_ALERT_LEN) return;
			if (isRealAlert(text)) found.push({ text, documentUrl: null });
		});
	});

	return found;
}

/**
 * alert text from the facility page's Documents table. closures are often
 * posted only as a linked PDF whose title carries the notice (e.g. "Garfield
 * Pool Maintenance Closure 8-14_9-7 2026") with no matching prose on the page.
 */
export function collectDocumentAlerts($page: CheerioApi, pageUrl: string): AlertCandidate[] {
	const found: AlertCandidate[] = [];

	$page("th").each((_i, th) => {
		if (cleanText($page(th).text()).toLowerCase() !== "documents") return;

		$page(th)
			.siblings("td")
			.find("a")
			.each((_j, a) => {
				const title = cleanText($page(a).text());
				// document titles are terser than prose, so allow shorter text
				if (title.length < MIN_DOC_TITLE_LEN || title.length > MAX_ALERT_LEN) return;
				if (!isRealAlert(title)) return;
				// link the alert to the notice itself so a reader can open it
				const href = $page(a).attr("href");
				found.push({
					text: title,
					documentUrl: href ? new URL(href, pageUrl).toString() : null,
				});
			});
	});

	return found;
}

/** lowercase words only, so spacing and punctuation differences don't matter */
function normalize(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Drops candidates that repeat another one. The same notice often turns up
 * more than once: a <strong> inside its <p>, nested styled spans, or prose
 * that also appears as a document title. A candidate whose words all appear,
 * as an unbroken run inside a longer candidate is dropped in favour of the longer one,
 * which keeps any dates the shorter one left out. A dropped document title
 * passes its PDF link to the candidate that replaced it.
 */
export function dedupeAlertCandidates(candidates: AlertCandidate[]): AlertCandidate[] {
	const items = candidates.map((c) => ({ ...c, key: normalize(c.text) }));
	const kept: typeof items = [];

	// longest first, so each candidate only needs checking against those kept
	const byLength = [...items].sort((a, b) => b.key.length - a.key.length);
	for (const item of byLength) {
		const container = kept.find((k) => ` ${k.key} `.includes(` ${item.key} `));
		if (container) {
			container.documentUrl ??= item.documentUrl;
			continue;
		}
		kept.push(item);
	}

	// back in page order
	return items
		.filter((item) => kept.includes(item))
		.map(({ text, documentUrl }) => ({ text, documentUrl }));
}

/** every distinct alert on a facility page */
export function findFacilityAlerts($page: CheerioApi, pageUrl: string): AlertCandidate[] {
	return dedupeAlertCandidates([
		...collectProseAlerts($page),
		...collectDocumentAlerts($page, pageUrl),
	]);
}
