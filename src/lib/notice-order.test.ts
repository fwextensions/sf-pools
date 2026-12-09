// tests for notice-order.ts: which notice above the week grid comes first
import { describe, it, expect } from "@jest/globals";
import type { Closure } from "./closures";
import { alertRank, compareNotices, gapRank, NoticeTier, sharedClosureRank } from "./notice-order";

const today = "2026-12-08";

function closure(overrides: Partial<Closure>): Closure {
	return {
		summary: "",
		rawText: "",
		startDate: null,
		endDate: null,
		indefinite: false,
		sourceUrl: null,
		reason: null,
		scope: "whole-pool",
		source: "pattern",
		suppressPrograms: true,
		confidence: null,
		disagreement: null,
		...overrides,
	};
}

describe("notice order", () => {
	const sava = closure({ startDate: "2026-12-02", endDate: "2026-12-21" });
	const mission = closure({ indefinite: true, seasonal: true });
	const later = closure({ startDate: "2026-12-11", endDate: "2026-12-14" });
	const training = { startDate: "2026-12-10", endDate: "2026-12-10", reason: "training", windows: [] };
	const holidayToday = { ...training, startDate: today, endDate: today };
	const gap = { kind: "ends" as const, date: "2026-12-12", poolIds: ["rossi"] };

	it("ranks today's closures, then planned ones, then schedule gaps, then long closures", () => {
		expect(alertRank(sava, today).tier).toBe(NoticeTier.today);
		expect(sharedClosureRank(holidayToday, today).tier).toBe(NoticeTier.today);
		expect(alertRank(later, today).tier).toBe(NoticeTier.planned);
		expect(sharedClosureRank(training, today).tier).toBe(NoticeTier.planned);
		expect(gapRank(gap).tier).toBe(NoticeTier.schedule);
		expect(alertRank(mission, today).tier).toBe(NoticeTier.longTerm);
		expect(alertRank(closure({ indefinite: true, startDate: "2026-12-01" }), today).tier).toBe(NoticeTier.longTerm);
	});

	it("puts a notice with no dates read from it among the planned ones, after those with dates", () => {
		const ranks = [alertRank(null, today), sharedClosureRank(training, today), alertRank(later, today)].sort(compareNotices);
		expect(ranks.map((r) => r.date)).toEqual(["2026-12-10", "2026-12-11", "9999-12-31"]);
	});

	it("sorts by tier first, then by date", () => {
		const ranks = [alertRank(mission, today), gapRank(gap), alertRank(later, today), alertRank(sava, today)];
		expect(ranks.sort(compareNotices).map((r) => r.tier)).toEqual([
			NoticeTier.today,
			NoticeTier.planned,
			NoticeTier.schedule,
			NoticeTier.longTerm,
		]);
	});
});
