// tests for combineNotifications: one push per pipeline run
import { describe, it, expect } from "@jest/globals";
import { combineNotifications, type NotificationOptions } from "./notification-digest";

const changelog = "https://github.com/fwextensions/sf-pools/tree/main/data/changelog";

const update: NotificationOptions = {
	title: "📝 Moderate update",
	message: "FALL 2026\nAug 16 – Dec 12\n⚠️ 1 warning(s):\n• ignored closure: Sava",
	priority: 0,
	url: "https://sfpools.org/changes/2026-11-27",
	urlTitle: "See What Changed",
};
const review: NotificationOptions = {
	title: "⚠️ Pool Schedule Needs Review",
	message: "1 pool(s) held at previous data: Mission\nOther pools published normally.",
	priority: 1,
	url: changelog,
	urlTitle: "View Changelog",
};
const closure: NotificationOptions = {
	title: "🚧 Pool Closure Update",
	message: "Sava — closure found\n  2026-12-02 to 2026-12-21 (annual maintenance)",
	priority: 1,
	url: "https://sfrecpark.org/DocumentCenter/View/1",
	urlTitle: "Open closure notice",
};

describe("combineNotifications", () => {
	it("returns null when nothing was queued", () => {
		expect(combineNotifications([])).toBeNull();
	});

	it("sends a lone notification unchanged", () => {
		expect(combineNotifications([update])).toBe(update);
	});

	it("leads with the most serious notification, first queued on a tie", () => {
		// queued in pipeline order: closure (during the build), review, update
		const combined = combineNotifications([closure, review, update])!;
		expect(combined.title).toBe("🚧 Pool Closure Update (+2 more)");
		expect(combined.priority).toBe(1);
		expect(combined.url).toBe(closure.url);
		expect(combined.urlTitle).toBe("Open closure notice");

		const sections = combined.message.split("\n\n");
		expect(sections.map((s) => s.split("\n")[0])).toEqual([
			"🚧 POOL CLOSURE UPDATE",
			"⚠️ POOL SCHEDULE NEEDS REVIEW",
			"📝 MODERATE UPDATE",
		]);
	});

	it("keeps every message's text", () => {
		const combined = combineNotifications([update, review, closure])!;
		for (const item of [update, review, closure]) {
			expect(combined.message).toContain(item.message);
		}
	});

	it("writes out the links the button doesn't carry", () => {
		const combined = combineNotifications([update, review])!;
		expect(combined.url).toBe(review.url);
		expect(combined.message).toContain(`See What Changed: ${update.url}`);
		expect(combined.message).not.toContain(`View Changelog: ${changelog}`);
	});

	it("writes out a link once however many sections share it", () => {
		const history = { ...update, url: changelog, urlTitle: "View Change History" };
		const combined = combineNotifications([closure, review, history])!;
		expect(combined.message.split(changelog)).toHaveLength(2);
	});

	it("treats a missing priority as normal", () => {
		const checked = { title: "🏊 Pool Schedules Checked", message: "No changes detected in pool schedules." };
		const low = { ...checked, priority: -1 as const };
		expect(combineNotifications([checked, low])!.priority).toBe(0);
		expect(combineNotifications([low, checked])!.title).toBe("🏊 Pool Schedules Checked (+1 more)");
	});
});
