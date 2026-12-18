/**
 * Reloads a tab that has fallen behind the site.
 *
 * A page works out its dates when it mounts: the week grid's seven columns,
 * which of each pool's printed schedules is in force, which closures have
 * ended. Its schedules, though, are the ones its deploy was built with. A tab
 * left in the background for days keeps both, and when it comes back, or
 * when iOS rebuilds it from the copy it kept, it can pair today's date with
 * last week's schedules. Once those schedules have run out, the grid has no
 * sessions at all and the programs list is empty.
 *
 * So a page reloads itself when it comes back to a new day in San Francisco,
 * and when it was away for a while (or just loaded, maybe from a copy) and
 * the server has a different build from the one it is running. A tab that
 * never goes out of view, like one left up on a desktop screen for days,
 * checks the same on a timer, but only once nobody has touched it for a few
 * minutes, so a page never reloads under someone using it. The filters live
 * in the url, so a reload keeps them.
 */
import { pacificToday } from "./closures";
import { reloadOnce } from "./stale-deploy";

export const VERSION_PATH = "/api/version";
// a tab switched away from and straight back to is not worth a request
export const ASK_AFTER_HIDDEN_MS = 10 * 60_000;
// how often a tab that stays in view checks, and how long it must have gone
// without a touch, click, key or scroll before it may reload
export const TICK_MS = 15 * 60_000;
export const IDLE_BEFORE_RELOAD_MS = 5 * 60_000;

export type StaleTabReason = "new_day" | "new_build";

/** what a page coming back into view should do */
export function onReturnAction(loadedDay: string, today: string, hiddenFor: number): "reload" | "ask" | "none" {
	if (today !== loadedDay) return "reload";
	if (hiddenFor >= ASK_AFTER_HIDDEN_MS) return "ask";
	return "none";
}

/** what a page that has stayed in view should do on its timer */
export function onTickAction(loadedDay: string, today: string, idleFor: number): "reload" | "ask" | "none" {
	if (idleFor < IDLE_BEFORE_RELOAD_MS) return "none";
	return today !== loadedDay ? "reload" : "ask";
}

/** the build the server has now, or null when it can't say */
export async function fetchServerBuild(fetcher: typeof fetch = fetch): Promise<string | null> {
	try {
		const response = await fetcher(VERSION_PATH, { cache: "no-store" });
		if (!response.ok) return null;
		const { build } = (await response.json()) as { build?: unknown };
		return typeof build === "string" && build ? build : null;
	} catch {
		// offline, or the request was cut off by the tab going away again
		return null;
	}
}

export function installStaleTabCheck(onReload?: (reason: StaleTabReason) => void) {
	const build = process.env.NEXT_PUBLIC_BUILD_ID;
	// next dev rebuilds under a running page, which is no reason to reload it
	if (typeof window === "undefined" || !build || process.env.NODE_ENV !== "production") return;

	const loadedDay = pacificToday();
	let hiddenAt = document.visibilityState === "hidden" ? Date.now() : null;
	let lastInputAt = Date.now();
	let asking = false;

	const reload = (reason: StaleTabReason) => reloadOnce(() => onReload?.(reason));

	async function ask() {
		if (asking) return;
		asking = true;
		const current = await fetchServerBuild();
		asking = false;
		if (current && current !== build) reload("new_build");
	}

	function onReturn(hiddenFor: number) {
		const action = onReturnAction(loadedDay, pacificToday(), hiddenFor);
		if (action === "reload") reload("new_day");
		else if (action === "ask") void ask();
	}

	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") {
			hiddenAt = Date.now();
			return;
		}
		const hiddenFor = hiddenAt == null ? 0 : Date.now() - hiddenAt;
		hiddenAt = null;
		onReturn(hiddenFor);
	});
	// a page brought back from the back/forward cache was frozen for who
	// knows how long, without a visibilitychange to say so
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) onReturn(Infinity);
	});
	const touched = () => {
		lastInputAt = Date.now();
	};
	for (const type of ["pointerdown", "keydown", "wheel", "scroll", "touchstart"]) {
		window.addEventListener(type, touched, { capture: true, passive: true });
	}
	// a hidden page is handled when it comes back; browsers slow or freeze its
	// timers anyway
	window.setInterval(() => {
		if (document.visibilityState !== "visible") return;
		const action = onTickAction(loadedDay, pacificToday(), Date.now() - lastInputAt);
		if (action === "reload") reload("new_day");
		else if (action === "ask") void ask();
	}, TICK_MS);
	// a load isn't always from the network: a restored tab can be rebuilt
	// from the browser's own copy of a page from days ago
	void ask();
}
