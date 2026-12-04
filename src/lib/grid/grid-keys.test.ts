import { describe, it, expect } from "@jest/globals";
import { cellAnnouncement, cellLabel, moveCell, spokenHour } from "./grid-keys";
import type { Session } from "@/lib/sessions";

const hours = [6, 7, 8, 9];

describe("moveCell", () => {
	it("steps a day or an hour with the arrows", () => {
		const cell = { day: "Wednesday" as const, hour: 7 };
		expect(moveCell(cell, "ArrowLeft", hours)).toEqual({ day: "Tuesday", hour: 7 });
		expect(moveCell(cell, "ArrowRight", hours)).toEqual({ day: "Thursday", hour: 7 });
		expect(moveCell(cell, "ArrowUp", hours)).toEqual({ day: "Wednesday", hour: 6 });
		expect(moveCell(cell, "ArrowDown", hours)).toEqual({ day: "Wednesday", hour: 8 });
	});

	it("stops at the edges", () => {
		expect(moveCell({ day: "Monday", hour: 6 }, "ArrowLeft", hours)).toEqual({ day: "Monday", hour: 6 });
		expect(moveCell({ day: "Monday", hour: 6 }, "ArrowUp", hours)).toEqual({ day: "Monday", hour: 6 });
		expect(moveCell({ day: "Sunday", hour: 9 }, "ArrowRight", hours)).toEqual({ day: "Sunday", hour: 9 });
		expect(moveCell({ day: "Sunday", hour: 9 }, "ArrowDown", hours)).toEqual({ day: "Sunday", hour: 9 });
	});

	it("goes to the ends of the row with Home and End, and the corners with Ctrl", () => {
		const cell = { day: "Wednesday" as const, hour: 8 };
		expect(moveCell(cell, "Home", hours)).toEqual({ day: "Monday", hour: 8 });
		expect(moveCell(cell, "End", hours)).toEqual({ day: "Sunday", hour: 8 });
		expect(moveCell(cell, "Home", hours, true)).toEqual({ day: "Monday", hour: 6 });
		expect(moveCell(cell, "End", hours, true)).toEqual({ day: "Sunday", hour: 9 });
	});

	it("ignores other keys and cells outside the rows", () => {
		expect(moveCell({ day: "Monday", hour: 7 }, "Enter", hours)).toBeNull();
		expect(moveCell({ day: "Monday", hour: 20 }, "ArrowDown", hours)).toBeNull();
	});
});

describe("spokenHour", () => {
	it("spells out am and pm", () => {
		expect(spokenHour(7)).toBe("7am");
		expect(spokenHour(12)).toBe("12pm");
		expect(spokenHour(13)).toBe("1pm");
		expect(spokenHour(24)).toBe("12am");
	});
});

describe("cellAnnouncement", () => {
	const session = (poolId: string, tag: string): Session => ({
		poolId,
		title: tag,
		badges: [],
		tags: [tag],
		dayOfWeek: "Thursday",
		date: "2026-10-15",
		startTime: "7:00a",
		endTime: "8:00a",
		startMin: 420,
		endMin: 480,
	});
	const sessions = [session("balboa", "activity:lap"), session("rossi", "activity:lap"), session("rossi", "activity:family")];
	const all = { matchesTags: () => true, poolSet: null };

	it("counts the sessions the list shows", () => {
		expect(cellAnnouncement(sessions, { day: "Thursday", hour: 7 }, all)).toBe(
			"Thursday 7am to 8am: 3 sessions, listed below the grid."
		);
		expect(
			cellAnnouncement(sessions, { day: "Thursday", hour: 7 }, { matchesTags: all.matchesTags, poolSet: new Set(["balboa"]) })
		).toBe("Thursday 7am to 8am: 1 session, listed below the grid.");
	});

	it("says why a cell is empty", () => {
		expect(cellAnnouncement(sessions, { day: "Friday", hour: 11 }, all)).toBe(
			"Friday 11am to 12pm: no sessions. Nothing is scheduled at any pool in this hour."
		);
		expect(
			cellAnnouncement(sessions, { day: "Thursday", hour: 7 }, { matchesTags: all.matchesTags, poolSet: new Set(["sava"]) })
		).toBe("Thursday 7am to 8am: no sessions. Your pool filter hides 3 sessions here.");
	});

	it("says when the selection is cleared", () => {
		expect(cellAnnouncement(sessions, null, all)).toBe("Selection cleared.");
	});
});

describe("cellLabel", () => {
	const cell = { day: "Tuesday" as const, hour: 7 };
	const key = (pool: string) => `Tuesday|7|${pool}`;
	const scheduled = new Set([key("balboa"), key("rossi"), key("mlk")]);

	it("names every scheduled pool with no filters", () => {
		expect(cellLabel(cell, scheduled, scheduled, null)).toBe("Tuesday 7am: Balboa, MLK, Rossi");
	});

	it("names only the pools the pool filter keeps, and counts the rest", () => {
		expect(cellLabel(cell, scheduled, scheduled, new Set(["balboa"]))).toBe(
			"Tuesday 7am: Balboa; 2 pools hidden by filters"
		);
	});

	it("counts pools the program filter hides", () => {
		expect(cellLabel(cell, new Set([key("rossi")]), scheduled, null)).toBe(
			"Tuesday 7am: Rossi; 2 pools hidden by filters"
		);
	});

	it("says when the filters hide everything", () => {
		expect(cellLabel(cell, scheduled, scheduled, new Set(["sava"]))).toBe(
			"Tuesday 7am: no matching sessions; 3 pools hidden by filters"
		);
		expect(cellLabel(cell, new Set([key("rossi")]), scheduled, new Set(["balboa"]))).toBe(
			"Tuesday 7am: no matching sessions; 3 pools hidden by filters"
		);
	});

	it("says when nothing is scheduled", () => {
		expect(cellLabel({ day: "Monday", hour: 6 }, scheduled, scheduled, null)).toBe("Monday 6am: no sessions");
	});
});
