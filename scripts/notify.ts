// Pushover notification integration for schedule updates
import "dotenv/config";
import { appendFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { ChangelogEntry } from "../src/lib/site-data";
import { combineNotifications, type NotificationOptions } from "../src/lib/notification-digest";

const PUSHOVER_API_URL = "https://api.pushover.net/1/messages.json";
const SITE_URL = "https://sfpools.org";
const GITHUB_REPO = "fwextensions/sf-pools";
const GITHUB_CHANGELOG_PATH = "data/changelog";
// Pushover counts the message in characters, not UTF-16 code units
const PUSHOVER_MESSAGE_LIMIT = 1024;

export type { NotificationOptions };

/**
 * When set, notifications are appended to this file (one JSON object per line)
 * instead of being pushed, and `notify.ts flush` sends them as one push at the
 * end of the run. The schedule workflow sets it so a run sends one message.
 */
const QUEUE_FILE = process.env.NOTIFY_QUEUE;

/** The Actions run this is part of, whose log holds the full notification text. */
function actionsRunUrl(): string | null {
	const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
	if (!GITHUB_SERVER_URL || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) return null;
	return `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
}

/**
 * Cuts the message to Pushover's limit, keeping the footer intact so the link
 * to the full text survives however long the body is.
 */
export function fitMessage(message: string, footer = "", limit = PUSHOVER_MESSAGE_LIMIT): string {
	const tail = footer ? `\n\n${footer}` : "";
	const chars = Array.from(message);
	const room = limit - Array.from(tail).length;
	if (chars.length <= room) return message + tail;
	return chars.slice(0, Math.max(0, room - 1)).join("").trimEnd() + "…" + tail;
}

function logNotification(options: NotificationOptions): void {
	const lines = [
		`Title: ${options.title}`,
		`Priority: ${options.priority ?? 0}`,
		...(options.url ? [`Link: ${options.urlTitle ?? options.url} (${options.url})`] : []),
		"",
		options.message,
	];
	if (process.env.GITHUB_ACTIONS) {
		console.log(`::group::Notification: ${options.title}`);
		console.log(lines.join("\n"));
		console.log("::endgroup::");
	} else {
		console.log(lines.join("\n"));
	}
}

export async function sendNotification(options: NotificationOptions): Promise<boolean> {
	// the log keeps the untrimmed text, which the push links to when it's cut
	logNotification(options);

	if (QUEUE_FILE) {
		await appendFile(QUEUE_FILE, JSON.stringify(options) + "\n", "utf-8");
		console.log(`Notification queued in ${QUEUE_FILE}`);
		return true;
	}

	return pushNotification(options);
}

/** Sends everything queued in NOTIFY_QUEUE as one push and empties the queue. */
export async function flushNotifications(): Promise<boolean> {
	if (!QUEUE_FILE) {
		console.warn("NOTIFY_QUEUE isn't set, so there's nothing to flush");
		return true;
	}

	let raw = "";
	try {
		raw = await readFile(QUEUE_FILE, "utf-8");
	} catch {
		// nothing was queued
	}
	const items = raw
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line) as NotificationOptions);
	const combined = combineNotifications(items);
	if (!combined) {
		console.log("No notifications queued");
		return true;
	}

	if (items.length > 1) {
		console.log(`Combining ${items.length} queued notifications into one push`);
		logNotification(combined);
	}
	const ok = await pushNotification(combined);
	// a failed push keeps the queue, so a rerun of this step can retry it
	if (ok) await rm(QUEUE_FILE, { force: true });
	return ok;
}

async function pushNotification(options: NotificationOptions): Promise<boolean> {
	const userKey = process.env.PUSHOVER_USER_KEY;
	const apiToken = process.env.PUSHOVER_API_TOKEN;

	if (!userKey || !apiToken) {
		console.warn("Pushover credentials not configured, skipping notification");
		return false;
	}

	const runUrl = actionsRunUrl();
	const body = new URLSearchParams({
		token: apiToken,
		user: userKey,
		title: options.title,
		message: fitMessage(options.message, runUrl ? `Full text in the run log: ${runUrl}` : ""),
		priority: String(options.priority ?? 0),
	});

	if (options.url) {
		body.set("url", options.url);
	}
	if (options.urlTitle) {
		body.set("url_title", options.urlTitle);
	}

	try {
		const res = await fetch(PUSHOVER_API_URL, {
			method: "POST",
			body,
		});

		if (!res.ok) {
			const text = await res.text();
			console.error("Pushover API error:", res.status, text);
			return false;
		}

		console.log("Notification sent successfully");
		return true;
	} catch (err) {
		console.error("Failed to send notification:", err);
		return false;
	}
}

function formatDateRange(start: string | null, end: string | null): string {
	if (!start || !end) return "";
	// format as "Jan 6 – Mar 14"
	const startDate = new Date(start + "T00:00:00");
	const endDate = new Date(end + "T00:00:00");
	const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
	return `${startDate.toLocaleDateString("en-US", opts)} – ${endDate.toLocaleDateString("en-US", opts)}`;
}

function severityEmoji(severity: string): string {
	switch (severity) {
		case "wholesale": return "🔄"; // new season
		case "major": return "📢";
		case "moderate": return "📝";
		case "minor": return "✏️";
		default: return "";
	}
}

function severityLabel(severity: string): string {
	switch (severity) {
		case "wholesale": return "New schedule season";
		case "major": return "Major update";
		case "moderate": return "Moderate update";
		case "minor": return "Minor update";
		default: return "Update";
	}
}

// a run takes a few hours and can cross midnight UTC, so "this run's changelog"
// means one written recently rather than one dated today
const CHANGELOG_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export async function loadLatestChangelog(): Promise<ChangelogEntry | null> {
	const changelogDir = path.join(process.cwd(), "data", "changelog");
	try {
		const { readdir } = await import("node:fs/promises");
		const files = await readdir(changelogDir);
		const jsonFiles = files.filter((f) => f.endsWith(".json")).sort().reverse();
		if (jsonFiles.length === 0) return null;
		const latest = path.join(changelogDir, jsonFiles[0]!);
		const raw = await readFile(latest, "utf-8");
		return JSON.parse(raw) as ChangelogEntry;
	} catch {
		return null;
	}
}

/**
 * The changelog written by the current run, or null. A changelog is only saved
 * when programs changed or there were warnings, so a run that just bumps
 * timestamps leaves the newest file weeks old — reporting that one would
 * present stale changes as today's.
 */
export async function loadCurrentChangelog(): Promise<ChangelogEntry | null> {
	const entry = await loadLatestChangelog();
	if (!entry) return null;
	const age = Date.now() - new Date(entry.timestamp).getTime();
	return age >= 0 && age <= CHANGELOG_MAX_AGE_MS ? entry : null;
}

export async function notifyScheduleUpdate(changelog?: ChangelogEntry | null): Promise<boolean> {
	const entry = changelog ?? await loadCurrentChangelog();

	// the published data changed (timestamps, alerts) but no programs did
	if (!entry) {
		return notifyScheduleNoChanges();
	}

	let title = "🏊 Pool Schedules Updated";
	let message = "Schedules have been updated.";
	let url = `${SITE_URL}/pools`;
	let urlTitle = "View Pools";

	if (entry) {
		const emoji = severityEmoji(entry.changeSeverity);
		const label = severityLabel(entry.changeSeverity);
		title = [emoji, label].filter(Boolean).join(" ");

		const lines: string[] = [];

		// schedule date range
		if (entry.scheduleSeason) {
			lines.push(entry.scheduleSeason);
		}
		const dateRange = formatDateRange(entry.scheduleStartDate, entry.scheduleEndDate);
		if (dateRange) {
			lines.push(dateRange);
		}

		// change summary
		const parts: string[] = [];
		if (entry.totalProgramsAdded > 0) parts.push(`+${entry.totalProgramsAdded}`);
		if (entry.totalProgramsRemoved > 0) parts.push(`-${entry.totalProgramsRemoved}`);
		if (entry.totalProgramsModified > 0) parts.push(`~${entry.totalProgramsModified}`);
		if (parts.length > 0) {
			lines.push(`${entry.poolsChanged} pool(s): ${parts.join(" ")} programs`);
		}

		// warnings (including extraction anomalies) in full; sendNotification
		// trims the message as a whole if it runs past Pushover's limit. When a
		// pool was held back, the review notification already lists why, so
		// those warnings aren't repeated here
		const warnings = entry.warnings.filter((w) => !reviewCovers(entry, w));
		if (warnings.length > 0) {
			lines.push(`⚠️ ${warnings.length} warning(s):`);
			for (const w of warnings) {
				lines.push(`• ${w}`);
			}
		}

		message = lines.join("\n");

		// the site's changelog page only exists for runs that changed programs;
		// a run that just recorded warnings has nothing to show there
		if (entry.totalChanges > 0) {
			url = `${SITE_URL}/changes/${entry.date}`;
			urlTitle = "See What Changed";
		} else {
			url = `https://github.com/${GITHUB_REPO}/tree/main/${GITHUB_CHANGELOG_PATH}`;
			urlTitle = "View Change History";
		}
	}

	return sendNotification({
		title,
		message,
		priority: 0,
		url,
		urlTitle,
	});
}

export async function notifyScheduleNoChanges(): Promise<boolean> {
	return sendNotification({
		title: "🏊 Pool Schedules Checked",
		message: "No changes detected in pool schedules.",
		priority: -1,
	});
}

export async function notifyBuildFailed(changelog?: ChangelogEntry | null): Promise<boolean> {
	const entry = changelog ?? (await loadCurrentChangelog());

	const lines: string[] = ["Schedule build failed — review required before it can ship."];
	if (entry) {
		lines.push(`Severity: ${severityLabel(entry.changeSeverity)}`);
		if (entry.warnings.length > 0) {
			lines.push(`⚠️ ${entry.warnings.length} warning(s):`);
			for (const w of entry.warnings) {
				lines.push(`• ${w}`);
			}
		}
	}

	return sendNotification({
		title: "⚠️ Pool Schedule Build Failed",
		message: lines.join("\n"),
		priority: 1,
		url: `https://github.com/${GITHUB_REPO}/tree/main/${GITHUB_CHANGELOG_PATH}`,
		urlTitle: "View Changelog",
	});
}

/** whether notifyReviewRequired reports this warning for the run */
function reviewCovers(entry: ChangelogEntry, warning: string): boolean {
	return (entry.quarantinedPools ?? []).length > 0 &&
		(warning.startsWith("anomaly:") || warning.startsWith("quarantined:"));
}

/**
 * Sent when healthy pools shipped but one or more were held back. This is the
 * parse-failure signal: the site stays current while a human checks why a
 * specific pool's extract looked corrupt. No-ops when nothing was quarantined.
 */
export async function notifyReviewRequired(changelog?: ChangelogEntry | null): Promise<boolean> {
	const entry = changelog ?? (await loadCurrentChangelog());
	const quarantined = entry?.quarantinedPools ?? [];
	if (!entry || quarantined.length === 0) return true;

	const lines: string[] = [
		`${quarantined.length} pool(s) held at previous data: ${quarantined.join(", ")}`,
		"Other pools published normally.",
	];

	// the anomaly warnings say *why* each pool was held back
	const reasons = entry.warnings.filter((w) => w.startsWith("anomaly:"));
	if (reasons.length > 0) {
		lines.push("");
		for (const w of reasons) {
			lines.push(`• ${w.replace(/^anomaly: /, "")}`);
		}
	}

	return sendNotification({
		title: "⚠️ Pool Schedule Needs Review",
		message: lines.join("\n"),
		priority: 1,
		url: `https://github.com/${GITHUB_REPO}/tree/main/${GITHUB_CHANGELOG_PATH}`,
		urlTitle: "View Changelog",
	});
}

export type ClosureNotificationInput = {
	kind: "new" | "changed";
	detail: string;
	alert: { poolName: string; documentUrl: string | null };
	closure: {
		summary: string;
		rawText: string;
		startDate: string | null;
		endDate: string | null;
		indefinite: boolean;
		reason: string | null;
		source: string;
		suppressPrograms: boolean;
		confidence: number | null;
		disagreement: string | null;
	};
};

/**
 * Sent when a closure is first seen or when its dates move — not every week for
 * the length of the closure. Carries the notice link and the text it was read
 * from, since a pool's programs get hidden on the strength of this.
 */
export async function notifyClosureChange(
	changes: ClosureNotificationInput[]
): Promise<boolean> {
	if (changes.length === 0) return true;

	const lines: string[] = [];
	for (const { kind, detail, alert, closure } of changes) {
		const period = closure.indefinite
			? "until further notice"
			: [closure.startDate, closure.endDate].filter(Boolean).join(" to ") || "dates unclear";
		lines.push(`${alert.poolName} — ${kind === "new" ? "closure found" : detail}`);
		lines.push(`  ${period}${closure.reason ? ` (${closure.reason})` : ""}`);
		lines.push(`  "${closure.rawText.slice(0, 120)}"`);
		lines.push(
			`  read by ${closure.source}` +
				(closure.confidence !== null ? `, confidence ${closure.confidence.toFixed(2)}` : "")
		);
		lines.push(`  programs ${closure.suppressPrograms ? "HIDDEN" : "still shown"}`);
		if (closure.disagreement) lines.push(`  ⚠ ${closure.disagreement}`);
		lines.push("");
	}

	// link the notice itself when there's exactly one, so the alert is tappable
	const singleDoc = changes.length === 1 ? changes[0]!.alert.documentUrl ?? undefined : undefined;

	return sendNotification({
		title: `🚧 Pool Closure ${changes.length > 1 ? "Updates" : "Update"}`,
		message: lines.join("\n").trim(),
		priority: 1,
		url: singleDoc ?? `https://github.com/${GITHUB_REPO}/tree/main/${GITHUB_CHANGELOG_PATH}`,
		urlTitle: singleDoc ? "Open closure notice" : "View Changelog",
	});
}

export async function notifyError(error: string): Promise<boolean> {
	return sendNotification({
		title: "⚠️ Pool Schedule Update Failed",
		message: error,
		priority: 1,
	});
}

export type PoolAlert = {
	poolName: string;
	alertText: string;
};

export async function notifyNewAlerts(
	siteWideAlerts: string[],
	poolAlerts: PoolAlert[]
): Promise<boolean> {
	const totalAlerts = siteWideAlerts.length + poolAlerts.length;
	if (totalAlerts === 0) return true;

	const lines: string[] = [];

	if (siteWideAlerts.length > 0) {
		lines.push(`📢 ${siteWideAlerts.length} site-wide alert(s)`);
		for (const a of siteWideAlerts.slice(0, 2)) {
			lines.push(`• ${a.slice(0, 80)}${a.length > 80 ? "..." : ""}`);
		}
	}

	if (poolAlerts.length > 0) {
		if (lines.length > 0) lines.push("");
		lines.push(`🏊 ${poolAlerts.length} pool alert(s)`);
		for (const a of poolAlerts.slice(0, 3)) {
			lines.push(`• ${a.poolName}: ${a.alertText.slice(0, 60)}${a.alertText.length > 60 ? "..." : ""}`);
		}
		if (poolAlerts.length > 3) {
			lines.push(`  ...and ${poolAlerts.length - 3} more`);
		}
	}

	return sendNotification({
		title: `🚨 ${totalAlerts} New Pool Alert${totalAlerts > 1 ? "s" : ""}`,
		message: lines.join("\n"),
		priority: 1, // high priority for alerts
		url: `${SITE_URL}/`,
		urlTitle: "View Alerts",
	});
}

// CLI interface
if (import.meta.main) {
	const args = process.argv.slice(2);
	const type = args[0];

	if (type === "update") {
		// load changelog and send rich notification
		notifyScheduleUpdate().then((ok) => {
			process.exit(ok ? 0 : 1);
		});
	} else if (type === "no-changes") {
		notifyScheduleNoChanges().then((ok) => {
			process.exit(ok ? 0 : 1);
		});
	} else if (type === "build-failed") {
		// load the changelog (incl. anomaly warnings) and send a failure alert
		notifyBuildFailed().then((ok) => {
			process.exit(ok ? 0 : 1);
		});
	} else if (type === "review-required") {
		// no-ops unless the latest run quarantined a pool
		notifyReviewRequired().then((ok) => {
			process.exit(ok ? 0 : 1);
		});
	} else if (type === "flush") {
		// send everything the run queued in NOTIFY_QUEUE as one push
		flushNotifications().then((ok) => {
			process.exit(ok ? 0 : 1);
		});
	} else if (type === "error") {
		const message = args.slice(1).join(" ");
		notifyError(message || "An error occurred during schedule update.").then((ok) => {
			process.exit(ok ? 0 : 1);
		});
	} else if (type === "alerts") {
		// load alerts from scrape-alerts and notify
		import("./scrape-alerts").then(async ({ loadPreviousAlerts }) => {
			const alerts = await loadPreviousAlerts();
			if (!alerts) {
				console.log("No alerts file found");
				process.exit(0);
			}
			const ok = await notifyNewAlerts(alerts.siteWideAlerts, alerts.poolAlerts);
			process.exit(ok ? 0 : 1);
		});
	} else {
		console.log(
			"Usage: tsx scripts/notify.ts <update|no-changes|build-failed|review-required|flush|error|alerts> [message]"
		);
		process.exit(1);
	}
}
