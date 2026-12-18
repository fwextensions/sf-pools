import { describe, it, expect } from "@jest/globals";
import { fixScheduleYears } from "./schedule-years";
import type { PoolSchedule } from "./schedule-schema";

function schedule(start: string | null, end: string | null, closures: Array<[string, string]> = []): PoolSchedule {
	return {
		id: "balboa",
		name: "Balboa Aquatics Center",
		nameTitle: null,
		shortName: "Balboa",
		scheduleSeason: "Winter Holiday 2026",
		scheduleStartDate: start,
		scheduleEndDate: end,
		scheduledClosures: closures.map(([startDate, endDate]) => ({ startDate, endDate, startTime: null, endTime: null, reason: "Holiday" })),
		programs: [],
	} as PoolSchedule;
}

function dates(s: PoolSchedule) {
	return {
		start: s.scheduleStartDate,
		end: s.scheduleEndDate,
		closures: (s.scheduledClosures ?? []).map((c) => c.startDate),
	};
}

describe("fixScheduleYears", () => {
	// what the model returned for Balboa's "WINTER HOLIDAY 2026 SCHEDULE (December 15-January 2)" on 2026-12-12
	it("moves a winter schedule read a year early to this winter", () => {
		const read = schedule("2025-12-15", "2026-01-02", [["2025-12-25", "2025-12-25"], ["2026-01-01", "2026-01-01"]]);
		expect(dates(fixScheduleYears(read, "2026-12-12"))).toEqual({
			start: "2026-12-15",
			end: "2027-01-02",
			closures: ["2026-12-25", "2027-01-01"],
		});
	});

	it("ends a season that wraps past December in the next year", () => {
		const read = schedule("2026-12-15", "2026-01-02", [["2026-12-25", "2026-12-25"], ["2026-01-01", "2026-01-01"]]);
		expect(dates(fixScheduleYears(read, "2026-12-12"))).toEqual({
			start: "2026-12-15",
			end: "2027-01-02",
			closures: ["2026-12-25", "2027-01-01"],
		});
	});

	it("leaves a schedule that's right alone", () => {
		const right = schedule("2026-12-15", "2027-01-02", [["2026-12-25", "2026-12-25"], ["2027-01-01", "2027-01-01"]]);
		expect(fixScheduleYears(right, "2026-12-12")).toBe(right);
		const fall = schedule("2026-08-18", "2026-12-12");
		expect(fixScheduleYears(fall, "2026-12-19")).toBe(fall);
		// a schedule read in January that ended days ago stays where it is
		const winter = schedule("2026-12-15", "2027-01-02");
		expect(fixScheduleYears(winter, "2027-01-09")).toBe(winter);
	});

	it("leaves a schedule with no season dates alone", () => {
		const none = schedule(null, null);
		expect(fixScheduleYears(none, "2026-12-12")).toBe(none);
	});
});
