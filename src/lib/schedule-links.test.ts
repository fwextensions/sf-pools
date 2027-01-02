import { describe, it, expect, jest } from "@jest/globals";
import { parseLinkDateRange, pickCurrentScheduleLink, pickUpcomingScheduleLink, withTitleDates, withoutRules } from "./schedule-links";

// link texts as they appeared on the facility pages, 2026-10-06
const MLK_PT1 = { href: "https://sfrecpark.org/DocumentCenter/View/29802", text: "MLK Pool_Fall2026_pt1_Aug 18_Sep26" };
const MLK_PT2 = { href: "https://sfrecpark.org/DocumentCenter/View/30210", text: "MLK Pool_Fall2026_pt2_Sep29_Dec 12" };

describe("parseLinkDateRange", () => {
	const today = "2026-10-06";

	it("reads the facility pages' link texts", () => {
		expect(parseLinkDateRange(MLK_PT1.text, today)).toEqual({ start: "2026-08-18", end: "2026-09-26" });
		expect(parseLinkDateRange(MLK_PT2.text, today)).toEqual({ start: "2026-09-29", end: "2026-12-12" });
		expect(parseLinkDateRange("2026 Balboa Fall Schedule (Sept 1-Dec 12)", today)).toEqual({ start: "2026-09-01", end: "2026-12-12" });
		expect(parseLinkDateRange("Garfield Pool_FALL 2026_Sept 8 to Dec 10", today)).toEqual({ start: "2026-09-08", end: "2026-12-10" });
		expect(parseLinkDateRange("Hamilton Pool _ Fall 2026 _ August 18 to December 12", today)).toEqual({ start: "2026-08-18", end: "2026-12-12" });
		expect(parseLinkDateRange("RossiPool_Fall2026_Aug16toDec10", today)).toEqual({ start: "2026-08-16", end: "2026-12-10" });
		expect(parseLinkDateRange("Mission_Pool_Fall2026_Aug18_toOct17 (1) (2)", today)).toEqual({ start: "2026-08-18", end: "2026-10-17" });
		expect(parseLinkDateRange("NB Pool_Fall2026_Sept1_Dec12_ WARM POOL   (1)", today)).toEqual({ start: "2026-09-01", end: "2026-12-12" });
	});

	it("doesn't read a year as a day", () => {
		expect(parseLinkDateRange("Winter Dec 2026 to Feb 2027", today)).toBeNull();
	});

	it("wraps a range past December into the next year", () => {
		expect(parseLinkDateRange("Winter Dec 15 - Mar 1", "2026-11-20")).toEqual({ start: "2026-12-15", end: "2027-03-01" });
	});

	it("reads a second day in the same month", () => {
		expect(parseLinkDateRange("2027 Balboa Pool Winter Schedule January 5-16", "2027-01-01")).toEqual({ start: "2027-01-05", end: "2027-01-16" });
		expect(parseLinkDateRange("Rossi_WinterHoliday26_Dec13-31", "2026-12-10")).toEqual({ start: "2026-12-13", end: "2026-12-31" });
		expect(parseLinkDateRange("Sava Pool (January 5th - 16th)", "2027-01-01")).toEqual({ start: "2027-01-05", end: "2027-01-16" });
	});

	it("picks the year that puts the range nearest today, whatever the label says", () => {
		// posted in December for January
		expect(parseLinkDateRange("MLK_Winter26_Jan06_Mar14_FINAL", "2025-12-17")).toEqual({ start: "2026-01-06", end: "2026-03-14" });
		// a part that ended last week is still this year's
		expect(parseLinkDateRange("Mission_Pool_Aug18_toOct17", "2026-10-25")).toEqual({ start: "2026-08-18", end: "2026-10-17" });
		// and so is one that ended months ago, rather than next year's
		expect(parseLinkDateRange("Mission_Pool_Aug18_toOct17", "2027-03-01")).toEqual({ start: "2026-08-18", end: "2026-10-17" });
		// "Winter Holiday 2026" named for the year it starts in, and the year it ends in
		expect(parseLinkDateRange("Hamilton Winter Holiday 2026 (Dec 15-Jan 2)", "2026-12-10")).toEqual({ start: "2026-12-15", end: "2027-01-02" });
		expect(parseLinkDateRange("Hamilton Winter Holiday 2026 (Dec 15-Jan 2)", "2025-12-10")).toEqual({ start: "2025-12-15", end: "2026-01-02" });
		// "Winter 26" for Jan-Mar 2026 in Jan 2026, and for Jan-Mar 2027 in Jan 2027
		expect(parseLinkDateRange("BALBOA POOL WINTER 26 Jan20_Mar14", "2026-01-10")).toEqual({ start: "2026-01-20", end: "2026-03-14" });
		expect(parseLinkDateRange("Sava_Pool_Winter_26_Jan5_Mar13", "2027-01-01")).toEqual({ start: "2027-01-05", end: "2027-03-13" });
	});

	it("reads the facility pages' link texts of 2027-01-01", () => {
		const today = "2027-01-01";
		expect(parseLinkDateRange("Coffman Pool_WinterHolidays26_Dec15_Jan2 (1)", today)).toEqual({ start: "2026-12-15", end: "2027-01-02" });
		expect(parseLinkDateRange("GARFIELD POOL_WINTER HOLIDAY 26_ Dec13-Dec31", today)).toEqual({ start: "2026-12-13", end: "2026-12-31" });
		expect(parseLinkDateRange("GARFIELD POOL_WINTER 27_ Jan4-Mar11 (1)", today)).toEqual({ start: "2027-01-04", end: "2027-03-11" });
		expect(parseLinkDateRange("HamiltonPool_WinterHoliday26_ Dec15toJan2", today)).toEqual({ start: "2026-12-15", end: "2027-01-02" });
		expect(parseLinkDateRange("Hamilton Pool _ Winter 27 _ Jan 5 to Mar 13", today)).toEqual({ start: "2027-01-05", end: "2027-03-13" });
		expect(parseLinkDateRange("NB Pool_WINTERHOLIDAY26_DEC15_JAN2_ COOL POOL", today)).toEqual({ start: "2026-12-15", end: "2027-01-02" });
		expect(parseLinkDateRange("NB Pool_Winter2027_Jan5_Mar13_ WARM POOL    (1)", today)).toEqual({ start: "2027-01-05", end: "2027-03-13" });
		expect(parseLinkDateRange("Rossi_WinterHoliday26_Dec13-31", today)).toEqual({ start: "2026-12-13", end: "2026-12-31" });
		expect(parseLinkDateRange("Rossi_Winter27__January4-March11", today)).toEqual({ start: "2027-01-04", end: "2027-03-11" });
		expect(parseLinkDateRange("Sava_Pool_WinterHoliday26_Dec5-Jan2 (1)", today)).toEqual({ start: "2026-12-05", end: "2027-01-02" });
		expect(parseLinkDateRange("Balboa Winter Holiday Schedule 2026", today)).toBeNull();
	});

	it("returns null without two dates", () => {
		expect(parseLinkDateRange("MLK Pool Schedule", today)).toBeNull();
		expect(parseLinkDateRange("Coffman Pool Fall 2026 starting Aug 18", today)).toBeNull();
	});
});

describe("pickCurrentScheduleLink", () => {
	const links = [MLK_PT1, MLK_PT2];

	it("picks the part whose range covers today", () => {
		expect(pickCurrentScheduleLink(links, "2026-09-25")).toBe(MLK_PT1);
		expect(pickCurrentScheduleLink(links, "2026-10-06")).toBe(MLK_PT2);
	});

	it("picks the next part to start in a gap between parts", () => {
		expect(pickCurrentScheduleLink(links, "2026-09-27")).toBe(MLK_PT2);
	});

	it("picks the next part to start before any has begun", () => {
		expect(pickCurrentScheduleLink(links, "2026-08-01")).toBe(MLK_PT1);
	});

	it("picks the most recent part once all have ended", () => {
		expect(pickCurrentScheduleLink(links, "2026-12-20")).toBe(MLK_PT2);
	});

	it("doesn't depend on the order the page lists them in", () => {
		expect(pickCurrentScheduleLink([MLK_PT2, MLK_PT1], "2026-09-01")).toBe(MLK_PT1);
	});

	it("keeps the holiday schedule current until winter starts", () => {
		const holiday = { href: "https://sfrecpark.org/DocumentCenter/View/30658", text: "Coffman Pool_WinterHolidays26_Dec15_Jan2 (1)" };
		const winter = { href: "https://sfrecpark.org/DocumentCenter/View/30752", text: "Coffman Pool Winter 2027 Jan5_Mar13 (1)" };
		expect(pickCurrentScheduleLink([holiday, winter], "2027-01-01")).toBe(holiday);
		expect(pickUpcomingScheduleLink([holiday, winter], holiday, "2027-01-01")?.link).toBe(winter);
		expect(pickCurrentScheduleLink([holiday, winter], "2027-01-08")).toBe(winter);
		expect(pickUpcomingScheduleLink([holiday, winter], winter, "2027-01-08")).toBeNull();
	});

	it("picks the newest upload when any link has no readable dates", () => {
		const undatedPt2 = { href: "https://sfrecpark.org/DocumentCenter/View/30210", text: "MLK Pool_Fall2026_pt2 (1) (2)" };
		// pt1's range covers the day, but pt2's is unknown, so dates can't decide
		expect(pickCurrentScheduleLink([MLK_PT1, undatedPt2], "2026-09-25")).toBe(undatedPt2);
		const a = { href: "/DocumentCenter/View/29001", text: "Pool Schedule" };
		const b = { href: "/DocumentCenter/View/29000", text: "Pool Schedule (1)" };
		expect(pickCurrentScheduleLink([a, b], "2026-10-06")).toBe(a);
		expect(pickCurrentScheduleLink([b, a], "2026-10-06")).toBe(a);
	});

	it("falls back to the first link when nothing tells them apart", () => {
		const a = { href: "a", text: "Pool Schedule" };
		const b = { href: "b", text: "Pool Schedule (Spanish)" };
		expect(pickCurrentScheduleLink([a, b], "2026-10-06")).toBe(a);
	});

	it("handles one link or none", () => {
		expect(pickCurrentScheduleLink([MLK_PT1], "2026-12-20")).toBe(MLK_PT1);
		expect(pickCurrentScheduleLink([], "2026-10-06")).toBeNull();
	});
});

describe("pickUpcomingScheduleLink", () => {
	const links = [MLK_PT1, MLK_PT2];

	it("picks the part that follows the current one", () => {
		expect(pickUpcomingScheduleLink(links, MLK_PT1, "2026-09-01")).toEqual({
			link: MLK_PT2,
			range: { start: "2026-09-29", end: "2026-12-12" },
		});
	});

	it("has none once the last part is current", () => {
		expect(pickUpcomingScheduleLink(links, MLK_PT2, "2026-10-06")).toBeNull();
	});

	it("skips a part that starts no later than the current one", () => {
		// before either starts, pt1 is current and pt2 still comes after it
		expect(pickUpcomingScheduleLink(links, MLK_PT1, "2026-08-01")?.link).toBe(MLK_PT2);
		expect(pickUpcomingScheduleLink([MLK_PT2, MLK_PT1], MLK_PT2, "2026-08-01")).toBeNull();
	});

	it("has none when any link has no readable dates", () => {
		const undated = { href: "https://sfrecpark.org/DocumentCenter/View/30300", text: "MLK Pool Winter" };
		expect(pickUpcomingScheduleLink([MLK_PT1, MLK_PT2, undated], MLK_PT1, "2026-09-01")).toBeNull();
	});
});

describe("withTitleDates", () => {
	// Balboa's Documents row on 2027-01-01
	const holiday = { href: "https://sfrecpark.org/DocumentCenter/View/30649", text: "Balboa Winter Holiday Schedule 2026" };
	const winter = { href: "https://sfrecpark.org/DocumentCenter/View/30759", text: "2027 Balboa Pool Winter Schedule January 5-16" };
	const rules = { href: "https://sfrecpark.org/DocumentCenter/View/19018/Facility--deck-rules-in-English", text: "" };
	const titles: Record<string, string> = {
		[holiday.href]: "BALBOA POOL WINTER HOLIDAY 2026 SCHEDULE (December 15-January 2)",
	};
	const readTitle = async (href: string) => titles[href] ?? "";

	it("dates a link from its PDF's title, so the right schedule is current", async () => {
		const links = await withTitleDates(withoutRules([holiday, winter, rules]), "2027-01-01", readTitle);
		expect(links.map((l) => l.href)).toEqual([holiday.href, winter.href]);
		expect(pickCurrentScheduleLink(links, "2027-01-01")?.href).toBe(holiday.href);
		expect(pickUpcomingScheduleLink(links, links[0], "2027-01-01")?.link.href).toBe(winter.href);
	});

	it("reads no PDF when every link is dated", async () => {
		const read = jest.fn(readTitle);
		await withTitleDates([winter], "2027-01-01", read);
		expect(read).not.toHaveBeenCalled();
	});

	it("leaves a link whose title can't be read", async () => {
		const links = await withTitleDates([holiday, winter], "2027-01-01", async () => { throw new Error("offline"); });
		expect(links[0]).toBe(holiday);
	});
});
