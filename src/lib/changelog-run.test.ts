// tests for computeRunChangelog in scripts/changelog.ts: listing a posted
// schedule's changes when it's first found, not when it takes over
import { describe, it, expect } from "@jest/globals";
import { computeClosureChanges, computeRunChangelog, mergeChangelogs } from "../../scripts/changelog";
import type { Closure } from "./closures";
import type { PoolSchedule } from "./schedule-schema";

const schedule = (pdf: string, start: string | null, lapEnd: string) =>
	({
		id: "sava",
		name: "Sava Pool",
		pdfScheduleUrl: `https://sfrecpark.org/DocumentCenter/View/${pdf}`,
		scheduleStartDate: start,
		programs: [
			{ programName: "Lap Swim", dayOfWeek: "Wednesday", startTime: "2:30p", endTime: lapEnd },
			{ programName: "Lap Swim", dayOfWeek: "Thursday", startTime: "7:00a", endTime: "9:00a" },
		],
	}) as unknown as PoolSchedule;

const fall2 = schedule("30037", "2026-08-29", "3:30p");
const fall3 = schedule("30374", "2026-11-03", "5:30p");

describe("computeRunChangelog", () => {
	it("lists a newly posted schedule's changes with the date they start", () => {
		const entry = computeRunChangelog({ previous: [fall2], previousUpcoming: [], current: [fall2], upcoming: [fall3] });
		expect(entry.pools).toEqual([
			expect.objectContaining({
				poolName: "Sava Pool",
				effectiveDate: "2026-11-03",
				pdfUrl: fall3.pdfScheduleUrl,
				changes: [{ type: "modified", program: "Lap Swim", day: "Wednesday", oldTime: "2:30p–3:30p", newTime: "2:30p–5:30p" }],
			}),
		]);
		expect([entry.totalChanges, entry.poolsChanged, entry.changeSeverity]).toEqual([1, 1, "minor"]);
	});

	it("lists nothing again while the posted schedule stays the same", () => {
		const entry = computeRunChangelog({ previous: [fall2], previousUpcoming: [fall3], current: [fall2], upcoming: [fall3] });
		expect(entry.pools).toEqual([]);
	});

	it("lists only the edits to a schedule posted before", () => {
		const revised = schedule("30374", "2026-11-03", "6:00p");
		const entry = computeRunChangelog({ previous: [fall2], previousUpcoming: [fall3], current: [fall2], upcoming: [revised] });
		expect(entry.pools[0]!.changes).toEqual([
			{ type: "modified", program: "Lap Swim", day: "Wednesday", oldTime: "2:30p–5:30p", newTime: "2:30p–6:00p" },
		]);
	});

	it("doesn't list a posted schedule's changes again when it takes over", () => {
		const entry = computeRunChangelog({ previous: [fall2], previousUpcoming: [fall3], current: [fall3], upcoming: [] });
		expect(entry.pools).toEqual([]);
		expect(entry.totalChanges).toBe(0);
	});

	it("still lists changes to a schedule that takes over without having been posted first", () => {
		const entry = computeRunChangelog({ previous: [fall2], previousUpcoming: [], current: [fall3], upcoming: [] });
		expect(entry.pools[0]).toMatchObject({ poolName: "Sava Pool", programsModified: 1 });
		expect(entry.pools[0]!.effectiveDate).toBeUndefined();
	});
});

describe("mergeChangelogs with posted schedules", () => {
	it("keeps a pool's changes in force apart from a posted schedule's", () => {
		const first = computeRunChangelog({ previous: [fall2], previousUpcoming: [], current: [fall2], upcoming: [fall3] });
		const thursday = schedule("30037", "2026-08-29", "3:30p");
		thursday.programs[1] = { ...thursday.programs[1]!, endTime: "9:30a" };
		const second = computeRunChangelog({ previous: [fall2], previousUpcoming: [fall3], current: [thursday], upcoming: [fall3] });
		const merged = mergeChangelogs(first, second);
		expect(merged.pools.map((p) => [p.effectiveDate ?? null, p.changes.length])).toEqual([
			["2026-11-03", 1],
			[null, 1],
		]);
		expect([merged.poolsChanged, merged.totalChanges]).toEqual([1, 2]);
	});
});

const seasonal: Closure = {
	summary: "Sava Pool is closed for the season.",
	rawText: "Sava Pool is closed for the season.",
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

describe("computeClosureChanges", () => {
	const closed = { ...fall2, closure: seasonal } as PoolSchedule;

	it("lists a pool that closed, though its programs didn't change", () => {
		const entry = computeRunChangelog({ previous: [fall2], previousUpcoming: [], current: [closed], upcoming: [] });
		expect(entry.closures).toEqual([
			{ poolName: "Sava Pool", kind: "closed", text: "Closed for the season. Reopens mid-May 2027." },
		]);
		expect([entry.totalChanges, entry.poolsChanged]).toEqual([0, 1]);
	});

	it("says nothing more while the pool stays closed", () => {
		expect(computeClosureChanges([closed], [closed])).toEqual([]);
	});

	it("lists a pool whose closure went away", () => {
		expect(computeClosureChanges([closed], [fall2])).toEqual([
			{ poolName: "Sava Pool", kind: "reopened", text: "Was closed for the season." },
		]);
	});

	it("lists a closure whose dates moved", () => {
		const dated = { ...seasonal, seasonal: false, indefinite: false, startDate: "2026-12-01", endDate: "2026-12-19", reason: "maintenance" };
		const moved = { ...dated, endDate: "2026-12-21" };
		const changes = computeClosureChanges([{ ...fall2, closure: dated } as PoolSchedule], [{ ...fall2, closure: moved } as PoolSchedule]);
		expect(changes).toEqual([
			{ poolName: "Sava Pool", kind: "closed", text: "Closed Dec 1 – Dec 21 for maintenance. Schedules resume after December 21." },
		]);
	});

	it("ignores a closure not trusted to hide sessions", () => {
		const shaky = { ...fall2, closure: { ...seasonal, suppressPrograms: false } } as PoolSchedule;
		expect(computeClosureChanges([fall2], [shaky])).toEqual([]);
	});

	it("cancels a closure a same-day rerun saw lifted", () => {
		const first = computeRunChangelog({ previous: [fall2], previousUpcoming: [], current: [closed], upcoming: [] });
		const rerun = computeRunChangelog({ previous: [closed], previousUpcoming: [], current: [fall2], upcoming: [] });
		const merged = mergeChangelogs(first, rerun);
		expect(merged.closures).toBeUndefined();
		expect(merged.poolsChanged).toBe(0);
	});
});
