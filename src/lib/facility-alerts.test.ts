import { describe, it, expect } from "@jest/globals";
import { load } from "cheerio";
import { dedupeAlertCandidates, findFacilityAlerts } from "./facility-alerts";

const PAGE_URL = "https://sfrecpark.org/Facilities/Facility/Details/Mission-Community-Pool-217";
const page = (body: string) => load(`<div class="editorContent fr-view">${body}</div>`);

const SEASON =
	"Mission Pool is closed for the season. We appreciate your use of the facility and your continuous support.";

describe("findFacilityAlerts", () => {
	it("reads a notice once when a span wraps its paragraphs", () => {
		// the Mission page as it read on 2026-12-03, cut down
		const $ = page(
			`<div><p><strong><span>Mission Pool </span></strong><span><br></span></p>` +
				`<span data-teams="true"><span style="font-size: 14px;">` +
				`<p>Dear Swimmers.</p><p>${SEASON}</p>` +
				`</span></span></div>`
		);
		expect(findFacilityAlerts($, PAGE_URL)).toEqual([{ text: SEASON, documentUrl: null }]);
	});

	it("puts a space where a <br> breaks the line", () => {
		const $ = page(`<p>Please note, the pool is closed today.<br>It reopens tomorrow.</p>`);
		expect(findFacilityAlerts($, PAGE_URL)).toEqual([
			{ text: "Please note, the pool is closed today. It reopens tomorrow.", documentUrl: null },
		]);
	});

	it("keeps the paragraph over a bold phrase inside it", () => {
		const $ = page(`<p><strong>Pool closed for maintenance</strong> from Dec 2 to Dec 22.</p>`);
		expect(findFacilityAlerts($, PAGE_URL)).toEqual([
			{ text: "Pool closed for maintenance from Dec 2 to Dec 22.", documentUrl: null },
		]);
	});

	it("gives prose the link of a document title it repeats", () => {
		const $ = load(
			`<div class="fr-view"><p>Garfield Pool Maintenance Closure, Aug 14 to Sep 7.</p></div>` +
				`<table><tr><th>Documents</th><td><a href="/DocumentCenter/View/1">Garfield Pool Maintenance Closure</a></td></tr></table>`
		);
		expect(findFacilityAlerts($, PAGE_URL)).toEqual([
			{
				text: "Garfield Pool Maintenance Closure, Aug 14 to Sep 7.",
				documentUrl: "https://sfrecpark.org/DocumentCenter/View/1",
			},
		]);
	});
});

describe("dedupeAlertCandidates", () => {
	it("ignores spacing and punctuation differences", () => {
		expect(
			dedupeAlertCandidates([
				{ text: "Dear Swimmers.Mission Pool is closed.", documentUrl: null },
				{ text: "Mission Pool is closed.", documentUrl: null },
			])
		).toEqual([{ text: "Dear Swimmers.Mission Pool is closed.", documentUrl: null }]);
	});

	it("matches whole words only, and keeps page order", () => {
		const candidates = [
			{ text: "Pool closed Dec 2.", documentUrl: null },
			{ text: "North Beach Pool closed Dec 22.", documentUrl: null },
		];
		expect(dedupeAlertCandidates(candidates)).toEqual(candidates);
	});
});
