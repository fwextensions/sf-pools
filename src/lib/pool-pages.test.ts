import { describe, it, expect } from "@jest/globals";
import type { PoolSchedule } from "./schedule-schema";
import type { PoolRecord } from "./site-data";
import type { Closure } from "./closures";
import {
	buildPoolPages,
	endedNotice,
	pageListing,
	poolPageHref,
	poolPageSlugs,
	poolSessionHref,
	scheduleStanding,
	sessionParam,
	standingNote,
} from "./pool-pages";
import { POOL_TOKENS } from "./pool-tokens";

function schedule(id: string, name: string): PoolSchedule {
	return { id, name, nameTitle: null, shortName: null, programs: [] } as unknown as PoolSchedule;
}

function record(id: string, name: string, address: string, pageUrl: string): PoolRecord {
	return { id, name, nameTitle: name, shortName: name, address, pageUrl };
}

describe("pool pages", () => {
	it("gives every pool a page", () => {
		for (const token of POOL_TOKENS) {
			expect(poolPageHref(token.id)).toMatch(/^\/pools\/[a-z-]+$/);
		}
	});

	it("lists each slug once, in lane order", () => {
		expect(poolPageSlugs()).toEqual([
			"balboa", "coffman", "garfield", "hamilton", "mission", "mlk", "north-beach", "rossi", "sava",
		]);
	});

	it("names a session by its day, start time and title", () => {
		const session = { dayOfWeek: "Tuesday", startTime: "12:30p", title: "Rec/Family Swim" };
		expect(sessionParam("mlk", session)).toBe("tue-1230p-rec-family-swim");
		expect(poolSessionHref("mlk", session)).toBe("/pools/mlk?session=tue-1230p-rec-family-swim");
	});

	it("joins several sessions' keys with commas", () => {
		const lap = { dayOfWeek: "Tuesday", startTime: "12:30p", title: "Lap Swim" };
		const rec = { dayOfWeek: "Tuesday", startTime: "12:30p", title: "Rec/Family Swim" };
		expect(poolSessionHref("mlk", [lap, rec, lap])).toBe("/pools/mlk?session=tue-1230p-lap-swim,tue-1230p-rec-family-swim");
		expect(poolSessionHref("mlk", [])).toBe("/pools/mlk");
	});

	it("adds the pool's code on a page two pools share", () => {
		const session = { dayOfWeek: "Friday", startTime: "9:00a", title: "Lap Swim (Lap/Therapy)" };
		expect(sessionParam("northBeachWarm", session)).toBe("nbw-fri-900a-lap-swim-lap-therapy");
	});

	it("falls back to the list of pools for a pool without a page", () => {
		expect(poolPageHref("atlantis")).toBe("/pools");
	});

	it("puts North Beach's two pools on one page", () => {
		const pageUrl = "https://sfrecpark.org/Facilities/Facility/Details/North-Beach-Pool-218";
		const pages = buildPoolPages(
			[
				record("northBeachCool", "North Beach Aquatics Center - Cool Pool", "661 Lombard St, San Francisco", pageUrl),
				record("northBeachWarm", "North Beach Aquatics Center - Warm Pool", "661 Lombard St, San Francisco", pageUrl),
			],
			[schedule("northBeachWarm", "Warm"), schedule("northBeachCool", "Cool")]
		);
		expect(pages).toHaveLength(1);
		expect(pages[0]).toMatchObject({
			slug: "north-beach",
			name: "North Beach Pool",
			facilityName: "North Beach Aquatics Center",
			address: "661 Lombard St",
			pageUrl,
		});
		expect(pages[0]!.pools.map(({ schedule }) => schedule.id)).toEqual(["northBeachCool", "northBeachWarm"]);
	});

	it("names a page from the pool's full name", () => {
		const pages = buildPoolPages(
			[record("mlk", "Martin Luther King Jr. Swimming Pool", "5701 3rd St, San Francisco", "https://example.org")],
			[schedule("mlk", "Martin Luther King Jr. Swimming Pool")]
		);
		expect(pages[0]).toMatchObject({ slug: "mlk", name: "Martin Luther King Jr. Pool" });
	});

	it("leaves out a pool with no published schedule", () => {
		expect(buildPoolPages([record("sava", "Sava Pool", "x", "y")], [])).toEqual([]);
	});
});

const seasonal: Closure = {
	summary: "Mission Pool is closed for the season.",
	rawText: "Mission Pool is closed for the season.",
	startDate: null,
	endDate: null,
	indefinite: true,
	seasonal: true,
	reopens: "mid-May 2027",
	sourceUrl: null,
	reason: null,
	scope: "whole-pool",
	source: "pattern",
	suppressPrograms: true,
	confidence: null,
	disagreement: null,
};

function fall(overrides: Partial<PoolSchedule> = {}): PoolSchedule {
	return {
		...schedule("mission", "Mission Aquatic Center"),
		scheduleSeason: "FALL 2026",
		scheduleStartDate: "2026-10-20",
		scheduleEndDate: "2026-11-21",
		programs: [{ programName: "Lap Swim", dayOfWeek: "Tuesday", startTime: "8:00a", endTime: "9:00a" }],
		...overrides,
	} as PoolSchedule;
}

describe("scheduleStanding", () => {
	it("is open while the schedule runs", () => {
		expect(scheduleStanding(fall(), [], "2026-11-01")).toEqual({ kind: "open" });
	});

	it("is closed while a closure with no end date runs", () => {
		expect(scheduleStanding(fall({ closure: seasonal }), [], "2026-12-06")).toEqual({ kind: "closed", closure: seasonal });
	});

	it("stays open through a dated closure, whose schedule comes back", () => {
		const dated = { ...seasonal, seasonal: false, indefinite: false, startDate: "2026-11-01", endDate: "2026-11-10" };
		expect(scheduleStanding(fall({ closure: dated }), [], "2026-11-05")).toEqual({ kind: "open" });
	});

	it("ignores a closure not trusted to hide sessions", () => {
		const shaky = { ...seasonal, suppressPrograms: false };
		expect(scheduleStanding(fall({ closure: shaky }), [], "2026-11-05")).toEqual({ kind: "open" });
	});

	it("has run out after its printed end, until the next schedule starts", () => {
		const next = fall({ scheduleStartDate: "2027-01-05", scheduleEndDate: null });
		expect(scheduleStanding(fall(), [], "2026-12-06")).toEqual({ kind: "ended", endDate: "2026-11-21", nextStart: null });
		expect(scheduleStanding(fall(), [next], "2026-12-06")).toEqual({ kind: "ended", endDate: "2026-11-21", nextStart: "2027-01-05" });
	});

	it("is closed when the schedule runs out during a dated closure", () => {
		const dated = { ...seasonal, seasonal: false, indefinite: false, reopens: null, startDate: "2026-11-15", endDate: "2026-12-21" };
		const standing = scheduleStanding(fall({ closure: dated }), [], "2026-12-06");
		expect(standing).toEqual({ kind: "closed", closure: dated });
		expect(standingNote(standing)).toBe("Closed through Dec 21");
	});

	it("says which schedule ran out and what comes next", () => {
		expect(endedNotice(fall(), { kind: "ended", endDate: "2026-11-21", nextStart: null })).toBe(
			"The Fall 2026 schedule ended Nov 21. SF Rec & Parks hasn't posted the next one yet."
		);
		expect(endedNotice(fall(), { kind: "ended", endDate: "2026-11-21", nextStart: "2027-01-05" })).toBe(
			"The Fall 2026 schedule ended Nov 21. The next one starts Jan 5."
		);
	});
});

describe("pool pages as of a date", () => {
	const records = [record("mission", "Mission Aquatic Center", "101 Linda St", "u")];

	it("lists a pool closed for the season by why, not by its old sessions", () => {
		const [page] = buildPoolPages(records, [fall({ closure: seasonal })], { upcoming: [], date: "2026-12-06" });
		expect(page!.pools[0]!.standing.kind).toBe("closed");
		expect(pageListing(page!)).toEqual({ note: "Closed for the season" });
	});

	it("counts the sessions of a pool that's open", () => {
		const [page] = buildPoolPages(records, [fall()], { upcoming: [], date: "2026-11-01" });
		expect(pageListing(page!)).toEqual({ sessions: 1 });
	});

	it("treats every pool as open without a date", () => {
		const [page] = buildPoolPages(records, [fall({ closure: seasonal })]);
		expect(page!.pools[0]!.standing).toEqual({ kind: "open" });
	});
});
