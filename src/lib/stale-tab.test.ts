// tests for stale-tab.ts
import { describe, it, expect, jest } from "@jest/globals";
import { ASK_AFTER_HIDDEN_MS, IDLE_BEFORE_RELOAD_MS, fetchServerBuild, onReturnAction, onTickAction, VERSION_PATH } from "./stale-tab";

describe("onReturnAction", () => {
	it("reloads a page that comes back on a later day, however briefly it was away", () => {
		expect(onReturnAction("2026-12-12", "2026-12-18", 0)).toBe("reload");
	});

	it("asks the server after a long enough absence on the same day", () => {
		expect(onReturnAction("2026-12-18", "2026-12-18", ASK_AFTER_HIDDEN_MS)).toBe("ask");
		expect(onReturnAction("2026-12-18", "2026-12-18", Infinity)).toBe("ask");
	});

	it("leaves a quick switch away and back alone", () => {
		expect(onReturnAction("2026-12-18", "2026-12-18", ASK_AFTER_HIDDEN_MS - 1)).toBe("none");
	});
});

describe("onTickAction", () => {
	it("never acts while someone has been using the page", () => {
		expect(onTickAction("2026-12-12", "2026-12-18", IDLE_BEFORE_RELOAD_MS - 1)).toBe("none");
	});

	it("reloads a page left on screen into a new day once it's idle", () => {
		expect(onTickAction("2026-12-12", "2026-12-18", IDLE_BEFORE_RELOAD_MS)).toBe("reload");
	});

	it("asks the server about an idle page on the same day", () => {
		expect(onTickAction("2026-12-18", "2026-12-18", IDLE_BEFORE_RELOAD_MS)).toBe("ask");
	});
});

describe("fetchServerBuild", () => {
	const answer = (body: unknown, ok = true) =>
		jest.fn(async () => ({ ok, json: async () => body }) as Response) as unknown as typeof fetch;

	it("asks for the version past every cache", async () => {
		const fetcher = answer({ build: "dpl_new" });
		expect(await fetchServerBuild(fetcher)).toBe("dpl_new");
		expect(fetcher).toHaveBeenCalledWith(VERSION_PATH, { cache: "no-store" });
	});

	it("can't say when the request fails or the answer has no build", async () => {
		expect(await fetchServerBuild(answer({ build: "dpl_new" }, false))).toBeNull();
		expect(await fetchServerBuild(answer({ build: null }))).toBeNull();
		expect(await fetchServerBuild(jest.fn(async () => { throw new TypeError("Load failed"); }) as unknown as typeof fetch)).toBeNull();
	});
});
