import { describe, it, expect } from "@jest/globals";
import { programClosedOn } from "./program-closures";

describe("programClosedOn", () => {
	// MLK's winter 2026 Thursday cells
	it("reads the dates in a program's CLOSED note", () => {
		expect(programClosedOn("(shallow) CLOSED (12/24)", "2026-12-24")).toBe(true);
		expect(programClosedOn("CLOSED (12/24, 12/31)", "2026-12-24")).toBe(true);
		expect(programClosedOn("CLOSED (12/24, 12/31)", "2026-12-31")).toBe(true);
		expect(programClosedOn("CLOSED (12/24, 12/31)", "2026-12-17")).toBe(false);
	});

	it("takes the note with or without parentheses, and checks a printed year", () => {
		expect(programClosedOn("Closed 10/22", "2026-10-22")).toBe(true);
		expect(programClosedOn("closed 12/24/26", "2026-12-24")).toBe(true);
		expect(programClosedOn("closed 12/24/2025", "2026-12-24")).toBe(false);
		expect(programClosedOn("CLOSED 12/24 & 12/31", "2026-12-31")).toBe(true);
	});

	it("ignores notes that don't close the program", () => {
		expect(programClosedOn("(shallow)", "2026-12-24")).toBe(false);
		expect(programClosedOn("Main Pool", "2026-12-24")).toBe(false);
		expect(programClosedOn("may vary 12/24", "2026-12-24")).toBe(false);
		expect(programClosedOn(null, "2026-12-24")).toBe(false);
	});
});
