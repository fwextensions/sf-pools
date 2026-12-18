import { describe, it, expect } from "@jest/globals";
import type { PoolSchedule } from "@/lib/schedule-schema";
import type { Closure } from "./closures";
import { addDays, createPoolCalendar, isAllDay } from "./pool-calendar";

const pool = (id: string, programs: Array<[string, string, string]>) =>
	({
		id,
		name: id,
		programs: programs.map(([dayOfWeek, startTime, endTime]) => ({
			programName: "Lap Swim",
			dayOfWeek,
			startTime,
			endTime,
			tags: ["activity:lap"],
		})),
	}) as unknown as PoolSchedule;

// the sessions in the seven days from `today`, as "Weekday start"
const week = (pools: PoolSchedule[], today: string) =>
	createPoolCalendar(pools)
		.sessions(today, addDays(today, 6))
		.map((s) => `${s.dayOfWeek} ${s.startTime}`);

// the PDFs' closures in the seven days from `today`
const closures = (pools: PoolSchedule[], today: string) => createPoolCalendar(pools).closures(today, addDays(today, 6));

describe("sessions", () => {
	it("places every pool's programs on their dates with their times parsed, leaving out unreadable ones", () => {
		// Mon Oct 12 through Sun Oct 18
		const sessions = createPoolCalendar([
			pool("balboa", [
				["Monday", "9:30a", "11:00a"],
				["Monday", "noon", "1:00p"],
			]),
			pool("mlk", [["Tuesday", "6:00a", "7:00a"]]),
		]).sessions("2026-10-12", "2026-10-18");
		expect(sessions.map((s) => [s.poolId, s.date, s.dayOfWeek, s.startMin, s.endMin, s.title])).toEqual([
			["balboa", "2026-10-12", "Monday", 570, 660, "Lap Swim"],
			["mlk", "2026-10-13", "Tuesday", 360, 420, "Lap Swim"],
		]);
	});

	// MLK's winter Thursday Lap Swim 6-7pm: "CLOSED (12/24, 12/31)"
	it("leaves out a program on the dates its own notes close it", () => {
		const mlk = {
			id: "mlk",
			name: "mlk",
			programs: [
				{ programName: "Lap Swim", dayOfWeek: "Thursday", startTime: "6:00p", endTime: "7:00p", notes: "CLOSED (12/24, 12/31)", tags: [] },
				{ programName: "Masters", dayOfWeek: "Thursday", startTime: "7:00p", endTime: "8:30p", notes: "", tags: [] },
			],
		} as unknown as PoolSchedule;
		const sessions = createPoolCalendar([mlk]).sessions("2026-12-17", "2027-01-07");
		expect(sessions.map((s) => `${s.date} ${s.startTime}`).sort()).toEqual([
			"2026-12-17 6:00p",
			"2026-12-17 7:00p",
			"2026-12-24 7:00p",
			"2026-12-31 7:00p",
			"2027-01-07 6:00p",
			"2027-01-07 7:00p",
		]);
		expect(sessions.every((s) => !("notes" in s))).toBe(true);
	});

	it("repeats the week for every date asked for, however far out", () => {
		const sessions = createPoolCalendar([pool("mlk", [["Tuesday", "6:00a", "7:00a"]])]).sessions(
			"2027-03-01",
			"2027-03-31"
		);
		expect(sessions.map((s) => s.date)).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23", "2027-03-30"]);
	});
});

describe("closed days", () => {
	const closure: Closure = {
		summary: "",
		rawText: "",
		startDate: "2026-10-13",
		endDate: "2026-11-01",
		indefinite: false,
		sourceUrl: null,
		reason: null,
		scope: "whole-pool",
		source: "pattern",
		suppressPrograms: true,
		confidence: null,
		disagreement: null,
	};
	const northBeach = {
		...pool("northBeachCool", [
			["Monday", "9:00a", "10:00a"],
			["Tuesday", "9:00a", "10:00a"],
			["Saturday", "9:00a", "10:00a"],
		]),
		closure,
	};

	it("drops the sessions on the days the closure covers", () => {
		// Fri Oct 9: the coming Tuesday is Oct 13, the first closed day
		expect(week([northBeach], "2026-10-09")).toEqual(["Monday 9:00a", "Saturday 9:00a"]);
	});

	it("brings the sessions back after the closure's last day", () => {
		// Thu Oct 29: Thu through Sun are closed; Mon Nov 2 reopens
		expect(week([northBeach], "2026-10-29")).toEqual(["Monday 9:00a", "Tuesday 9:00a"]);
	});

	it("leaves a pool alone before its closure starts", () => {
		expect(week([northBeach], "2026-10-05")).toEqual(["Monday 9:00a", "Tuesday 9:00a", "Saturday 9:00a"]);
	});

	it("ignores a closure that isn't allowed to hide programs", () => {
		const partial = { ...northBeach, closure: { ...closure, suppressPrograms: false } };
		expect(week([partial], "2026-10-20")).toHaveLength(3);
		expect(createPoolCalendar([partial]).closuresOn("northBeachCool", "2026-10-20")).toEqual([]);
	});

	it("says why the pool is closed on a date", () => {
		expect(createPoolCalendar([northBeach]).closuresOn("northBeachCool", "2026-10-20")).toEqual([
			{ kind: "alert", closure },
		]);
	});

	describe("closures from the PDF's notes", () => {
		const rossi = pool("rossi", [
			["Monday", "9:00a", "10:00a"],
			["Thursday", "10:15a", "12:00p"],
			["Thursday", "11:00a", "1:30p"],
			["Thursday", "2:00p", "3:30p"],
		]);
		const holiday = {
			startDate: "2026-10-12",
			endDate: "2026-10-12",
			startTime: null,
			endTime: null,
			reason: "Indigenous Peoples Day",
		};
		const training = {
			...holiday,
			startDate: "2026-10-22",
			endDate: "2026-10-22",
			startTime: "12:00p",
			endTime: "2:00p",
			reason: "training",
		};
		const withClosures = { ...rossi, scheduledClosures: [holiday, training] };

		it("drops every session on a holiday", () => {
			// Sat Oct 10: the coming Monday is the holiday
			expect(week([withClosures], "2026-10-10")).toEqual(["Thursday 10:15a", "Thursday 11:00a", "Thursday 2:00p"]);
		});

		it("drops only the sessions a partial closure overlaps", () => {
			// Tue Oct 20: the coming Thursday is the training day, closed 12-2;
			// sessions that end as it starts or start as it ends still run
			expect(week([withClosures], "2026-10-20")).toEqual(["Monday 9:00a", "Thursday 10:15a", "Thursday 2:00p"]);
			const reasons = createPoolCalendar([withClosures]).closuresOn("rossi", "2026-10-22");
			expect(reasons).toEqual([{ kind: "scheduled", closure: training }]);
			expect(isAllDay(reasons[0]!)).toBe(false);
		});

		it("leaves the week alone when no closure date falls in it", () => {
			expect(week([withClosures], "2026-10-13")).toHaveLength(4);
		});
	});
});

describe("printed schedule dates", () => {
	// Mission's schedule runs Tue Oct 20 through Sat Nov 21
	const mission = {
		...pool("mission", [
			["Monday", "9:00a", "10:00a"],
			["Saturday", "9:00a", "10:00a"],
		]),
		scheduleStartDate: "2026-10-20",
		scheduleEndDate: "2026-11-21",
	} as PoolSchedule;

	it("has no sessions after the schedule's last day or before its first", () => {
		// Thu Nov 19 to Wed Nov 25: Sat Nov 21 runs, Mon Nov 23 doesn't
		expect(week([mission], "2026-11-19")).toEqual(["Saturday 9:00a"]);
		// Sat Oct 17 to Fri Oct 23: Mon Oct 19 is before the start
		expect(week([mission], "2026-10-17")).toEqual([]);
	});

	it("says the date is outside the schedule", () => {
		const calendar = createPoolCalendar([mission]);
		expect(calendar.closuresOn("mission", "2026-11-23")).toEqual([{ kind: "ended", endDate: "2026-11-21" }]);
		expect(calendar.closuresOn("mission", "2026-10-19")).toEqual([{ kind: "not-started", startDate: "2026-10-20" }]);
		expect(calendar.closuresOn("mission", "2026-11-02")).toEqual([]);
	});

	it("keeps repeating a schedule that prints no end date", () => {
		const open = { ...mission, scheduleEndDate: null } as PoolSchedule;
		expect(createPoolCalendar([open]).sessions("2027-06-01", "2027-06-07")).toHaveLength(2);
	});

	it("lists the schedules that end or start inside a range, a gap per date", () => {
		const balboa = { ...pool("balboa", []), scheduleStartDate: "2026-09-01", scheduleEndDate: "2026-12-12" } as PoolSchedule;
		const coffman = { ...balboa, id: "coffman" } as PoolSchedule;
		const calendar = createPoolCalendar([mission, balboa, coffman]);
		expect(calendar.scheduleGaps("2026-11-19", "2026-11-25")).toEqual([
			{ kind: "ends", date: "2026-11-21", poolIds: ["mission"] },
		]);
		expect(calendar.scheduleGaps("2026-12-10", "2026-12-16")).toEqual([
			{ kind: "ends", date: "2026-11-21", poolIds: ["mission"] },
			{ kind: "ends", date: "2026-12-12", poolIds: ["balboa", "coffman"] },
		]);
		expect(calendar.scheduleGaps("2026-10-17", "2026-10-23")).toEqual([
			{ kind: "starts", date: "2026-10-20", poolIds: ["mission"] },
		]);
		expect(calendar.scheduleGaps("2026-11-02", "2026-11-08")).toEqual([]);
	});

	it("leaves out a pool closed for the season, whose closure says more", () => {
		const closure: Closure = {
			summary: "",
			rawText: "Mission Pool is closed for the season.",
			startDate: null,
			endDate: null,
			indefinite: true,
			seasonal: true,
			reopens: null,
			sourceUrl: null,
			reason: null,
			scope: "whole-pool",
			source: "pattern",
			suppressPrograms: true,
			confidence: null,
			disagreement: null,
		};
		const closed = { ...mission, closure } as PoolSchedule;
		expect(createPoolCalendar([closed]).scheduleGaps("2026-11-19", "2026-11-25")).toEqual([]);
	});

	it("leaves out a schedule that runs out during a dated closure, until the closure ends", () => {
		const dated: Closure = {
			summary: "",
			rawText: "Mission Pool is closed Nov 15 - 30.",
			startDate: "2026-11-15",
			endDate: "2026-11-30",
			indefinite: false,
			sourceUrl: null,
			reason: null,
			scope: "whole-pool",
			source: "pattern",
			suppressPrograms: true,
			confidence: null,
			disagreement: null,
		};
		const calendar = createPoolCalendar([{ ...mission, closure: dated } as PoolSchedule]);
		expect(calendar.scheduleGaps("2026-11-19", "2026-11-25")).toEqual([]);
		expect(calendar.scheduleGaps("2026-12-01", "2026-12-07")).toEqual([
			{ kind: "ends", date: "2026-11-21", poolIds: ["mission"] },
		]);
	});
});

describe("upcoming schedules", () => {
	// Mission's fall part ends Sat Oct 17 and the next part starts Tue Oct 20
	const fall = {
		...pool("mission", [["Monday", "9:00a", "10:00a"]]),
		scheduleStartDate: "2026-08-18",
		scheduleEndDate: "2026-10-17",
	} as PoolSchedule;
	const next = {
		...pool("mission", [["Tuesday", "7:00a", "8:00a"]]),
		scheduleStartDate: "2026-10-20",
		scheduleEndDate: "2026-11-21",
	} as PoolSchedule;

	it("switches to the upcoming schedule on its start date", () => {
		// Mon Oct 12 to Sun Oct 25: the fall Monday, then the new Tuesday
		const sessions = createPoolCalendar([fall], [next]).sessions("2026-10-12", "2026-10-25");
		expect(sessions.map((s) => `${s.date} ${s.startTime}`).sort()).toEqual(["2026-10-12 9:00a", "2026-10-20 7:00a"]);
	});

	it("answers for the schedule in force on the date", () => {
		const calendar = createPoolCalendar([fall], [next]);
		expect(calendar.closuresOn("mission", "2026-10-18")).toEqual([{ kind: "ended", endDate: "2026-10-17" }]);
		expect(calendar.closuresOn("mission", "2026-10-20")).toEqual([]);
		expect(calendar.closuresOn("mission", "2026-11-23")).toEqual([{ kind: "ended", endDate: "2026-11-21" }]);
	});

	it("names the schedule in force on a date", () => {
		const calendar = createPoolCalendar([fall], [next]);
		expect(calendar.scheduleOn("mission", "2026-10-19")).toBe(fall);
		expect(calendar.scheduleOn("mission", "2026-10-20")).toBe(next);
		expect(calendar.scheduleOn("rossi", "2026-10-20")).toBeUndefined();
	});

	it("takes over from a schedule that prints no end date", () => {
		const open = { ...fall, scheduleEndDate: null } as PoolSchedule;
		const sessions = createPoolCalendar([open], [next]).sessions("2026-10-19", "2026-10-27");
		expect(sessions.map((s) => s.date)).toEqual(["2026-10-19", "2026-10-20", "2026-10-27"]);
	});

	it("ignores an upcoming schedule with no start date", () => {
		const undated = { ...next, scheduleStartDate: null } as PoolSchedule;
		expect(createPoolCalendar([fall], [undated]).sessions("2026-10-19", "2026-10-25")).toEqual([]);
	});

	it("keeps each schedule's PDF closures to its own dates", () => {
		const holiday = (date: string) => ({ startDate: date, endDate: date, startTime: null, endTime: null, reason: "Holiday" });
		// the fall PDF lists a day after its own end; the next one lists Oct 21
		const withNotes = { ...fall, scheduledClosures: [holiday("2026-10-22")] } as PoolSchedule;
		const nextNotes = { ...next, scheduledClosures: [holiday("2026-10-21")] } as PoolSchedule;
		const calendar = createPoolCalendar([withNotes], [nextNotes]);
		expect(calendar.closures("2026-10-19", "2026-10-25").map((c) => c.startDate)).toEqual(["2026-10-21"]);
	});

	it("says when a posted schedule follows a gap, or takes over straight away", () => {
		const calendar = createPoolCalendar([fall], [next]);
		expect(calendar.scheduleGaps("2026-10-15", "2026-10-21")).toEqual([
			{ kind: "ends", date: "2026-10-17", nextStart: "2026-10-20", poolIds: ["mission"] },
		]);
		// after the new one starts, only its own end is a gap
		expect(calendar.scheduleGaps("2026-10-21", "2026-10-27")).toEqual([]);
		const seamless = { ...next, scheduleStartDate: "2026-10-18" } as PoolSchedule;
		expect(createPoolCalendar([fall], [seamless]).scheduleGaps("2026-10-15", "2026-10-21")).toEqual([
			{ kind: "changes", date: "2026-10-18", poolIds: ["mission"] },
		]);
	});

	it("starts a pool that only has an upcoming schedule on its start date", () => {
		const calendar = createPoolCalendar([], [next]);
		expect(calendar.sessions("2026-10-12", "2026-10-25").map((s) => s.date)).toEqual(["2026-10-20"]);
		expect(calendar.scheduleGaps("2026-10-15", "2026-10-21")).toEqual([
			{ kind: "starts", date: "2026-10-20", poolIds: ["mission"] },
		]);
	});
});

describe("closures", () => {
	const day = (startDate: string, reason: string, more: object = {}) => ({
		startDate,
		endDate: startDate,
		startTime: null,
		endTime: null,
		reason,
		...more,
	});
	const withClosures = (id: string, scheduledClosures: object[], closure: Closure | null = null) =>
		({ ...pool(id, []), scheduledClosures, closure }) as unknown as PoolSchedule;
	const maintenance: Closure = {
		summary: "",
		rawText: "",
		startDate: "2026-10-13",
		endDate: "2026-11-01",
		indefinite: false,
		sourceUrl: null,
		reason: "maintenance",
		scope: "whole-pool",
		source: "pattern",
		suppressPrograms: true,
		confidence: null,
		disagreement: null,
	};

	it("groups a holiday every pool lists into one closure, in the PDFs' majority wording", () => {
		const all = [
			withClosures("balboa", [day("2026-10-12", "Indigenous Peoples Day")]),
			withClosures("hamilton", [day("2026-10-12", "Indigenous People's Day")]),
			withClosures("rossi", [day("2026-10-12", "Indigenous Peoples Day"), day("2026-11-11", "Veterans Day")]),
		];
		expect(closures(all, "2026-10-12")).toEqual([
			{
				startDate: "2026-10-12",
				endDate: "2026-10-12",
				reason: "Indigenous Peoples Day",
				windows: [{ startTime: null, endTime: null, poolIds: ["balboa", "hamilton", "rossi"] }],
			},
		]);
	});

	it("puts a training day each PDF words and times differently in one closure, a window per set of hours", () => {
		const all = [
			withClosures("balboa", [day("2026-10-22", "Aquatics division training", { startTime: "11:30a", endTime: "2:00p" })]),
			withClosures("coffman", [day("2026-10-22", "Training")]),
			withClosures("garfield", [day("2026-10-22", "staff training", { startTime: "11:00a", endTime: "2:00p" })]),
			withClosures("rossi", [day("2026-10-22", "training", { startTime: "12:00p", endTime: "2:00p" })]),
			withClosures("sava", [day("2026-10-22", "staff training", { startTime: "12:00p", endTime: "2:00p" })]),
		];
		expect(closures(all, "2026-10-20")).toEqual([
			{
				startDate: "2026-10-22",
				endDate: "2026-10-22",
				reason: "Training",
				windows: [
					{ startTime: null, endTime: null, poolIds: ["coffman"] },
					{ startTime: "11:00a", endTime: "2:00p", poolIds: ["garfield"] },
					{ startTime: "11:30a", endTime: "2:00p", poolIds: ["balboa"] },
					{ startTime: "12:00p", endTime: "2:00p", poolIds: ["rossi", "sava"] },
				],
			},
		]);
	});

	it("treats a hyphenated reason as the same word run together, and joins one sharing a word with any", () => {
		// the Dec 12, 2026 in-service day, as four PDFs word it
		const all = [
			withClosures("balboa", [day("2026-12-12", "Inservice training")]),
			withClosures("coffman", [day("2026-12-12", "In-Service", { startTime: "9:00a", endTime: "2:00p" })]),
			withClosures("mlk", [day("2026-12-12", "Training Closures")]),
		];
		expect(closures(all, "2026-12-08")).toEqual([
			{
				startDate: "2026-12-12",
				endDate: "2026-12-12",
				reason: "In-Service",
				windows: [
					{ startTime: null, endTime: null, poolIds: ["balboa", "mlk"] },
					{ startTime: "9:00a", endTime: "2:00p", poolIds: ["coffman"] },
				],
			},
		]);
	});

	it("keeps unrelated closures on the same day apart, the one with an all-day closure first", () => {
		const all = [
			withClosures("rossi", [day("2026-11-11", "staff training", { startTime: "12:00p", endTime: "2:00p" })]),
			withClosures("balboa", [day("2026-11-11", "Veterans Day")]),
		];
		expect(closures(all, "2026-11-09").map((c) => c.reason)).toEqual(["Veterans Day", "staff training"]);
	});

	it("covers the dates asked for, from one day to several weeks", () => {
		const all = [withClosures("rossi", [day("2026-11-11", "Veterans Day"), day("2026-11-26", "Thanksgiving")])];
		const calendar = createPoolCalendar(all);
		expect(calendar.closures("2026-11-11", "2026-11-11").map((c) => c.reason)).toEqual(["Veterans Day"]);
		expect(calendar.closures("2026-11-12", "2026-11-25")).toEqual([]);
		expect(calendar.closures("2026-11-01", "2026-11-30").map((c) => c.reason)).toEqual(["Veterans Day", "Thanksgiving"]);
	});

	it("includes a range that overlaps the week and leaves out pools an alert already closes", () => {
		const all = [
			withClosures("rossi", [day("2026-11-02", "annual maintenance", { endDate: "2026-11-21" })]),
			withClosures("northBeachCool", [day("2026-10-13", "ANNUAL MAINTENANCE", { endDate: "2026-10-31" })], maintenance),
		];
		expect(closures(all, "2026-10-30").map((c) => c.windows.map((w) => w.poolIds))).toEqual([[["rossi"]]]);
	});
});

describe("city holidays", () => {
	const holidays = [
		{ date: "2026-11-11", name: "Veterans Day", observed: false },
		{ date: "2026-11-26", name: "Thanksgiving Day", observed: false },
		{ date: "2026-11-27", name: "Day after Thanksgiving", observed: false },
	];
	const garfield = pool("garfield", [
		["Wednesday", "9:00a", "10:00a"],
		["Thursday", "9:00a", "10:00a"],
	]);
	const sava = pool("sava", [
		["Wednesday", "9:00a", "10:00a"],
		["Thursday", "9:00a", "10:00a"],
		["Friday", "9:00a", "10:00a"],
	]);
	const thanksgiving = {
		startDate: "2026-11-26",
		endDate: "2026-11-27",
		startTime: null,
		endTime: null,
		reason: "Thanksgiving",
	};

	it("drops a pool's sessions on a holiday its PDF leaves out", () => {
		const sessions = createPoolCalendar([garfield], [], holidays).sessions("2026-11-09", "2026-11-15");
		expect(sessions.map((s) => s.date)).toEqual(["2026-11-12"]);
		expect(createPoolCalendar([garfield], [], holidays).closuresOn("garfield", "2026-11-11")).toEqual([
			{
				kind: "scheduled",
				closure: { startDate: "2026-11-11", endDate: "2026-11-11", startTime: null, endTime: null, reason: "Veterans Day" },
			},
		]);
	});

	it("keeps the PDF's own closure for a holiday it lists, not the city's as well", () => {
		const calendar = createPoolCalendar([{ ...sava, scheduledClosures: [thanksgiving] }], [], holidays);
		expect(calendar.closuresOn("sava", "2026-11-26")).toEqual([{ kind: "scheduled", closure: thanksgiving }]);
	});

	it("joins a pool its PDF leaves out to the notice of the pools that list the holiday", () => {
		const calendar = createPoolCalendar([{ ...sava, scheduledClosures: [thanksgiving] }, garfield], [], holidays);
		expect(calendar.closures("2026-11-23", "2026-11-29")).toEqual([
			{
				startDate: "2026-11-26",
				endDate: "2026-11-27",
				reason: "Thanksgiving",
				windows: [{ startTime: null, endTime: null, poolIds: ["sava", "garfield"] }],
			},
		]);
	});

	it("adds no closure on a holiday that falls on a day the pool doesn't run", () => {
		const calendar = createPoolCalendar([pool("mlk", [["Tuesday", "9:00a", "10:00a"]])], [], holidays);
		expect(calendar.closures("2026-11-09", "2026-11-29")).toEqual([]);
	});

	it("adds no closure on a holiday outside the pool's printed schedule", () => {
		const ended = { ...garfield, scheduleEndDate: "2026-11-21" } as PoolSchedule;
		const calendar = createPoolCalendar([ended], [], holidays);
		expect(calendar.closures("2026-11-23", "2026-11-29")).toEqual([]);
		expect(calendar.closuresOn("garfield", "2026-11-26")).toEqual([{ kind: "ended", endDate: "2026-11-21" }]);
	});
});
