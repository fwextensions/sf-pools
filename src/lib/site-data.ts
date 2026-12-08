// The files the weekly pipeline publishes and the site reads at build time:
// their paths, their shapes, and what a missing one means. Every page is
// prerendered, so a schedule or pool list that can't be read fails the build
// rather than shipping an empty grid. Alerts and upcoming schedules are
// optional, since the site still works without the facility notices, a
// schedule posted ahead of its season or the city's holidays.
//
// The scripts that write these files import their types from here.
import fs from "node:fs/promises";
import path from "node:path";
import { AllSchedulesSchema, type PoolSchedule } from "@/lib/schedule-schema";
import type { Closure } from "@/lib/closures";
import type { CityHoliday, CityHolidaysData } from "@/lib/city-holidays";
import type { AdmissionFeesData } from "@/lib/admission-fees";
import type { EmergencyAlert, EmergencyAlertsData } from "@/lib/emergency-alerts";

/** one pool in data/pools.json, the list the scrapers start from */
export type PoolRecord = {
	id: string;
	name: string;
	nameTitle: string;
	shortName: string;
	address: string;
	postalCode?: string;
	/** the facility's number as its sfrecpark.org page lists it, "(415) 831-6805" */
	phone?: string;
	pageUrl: string;
	// optional keyword used to disambiguate when one facility page hosts multiple
	// schedule PDFs (e.g. North Beach has separate "warm" and "cool" pool schedules)
	scheduleMatch?: string;
};

export type PoolAlert = {
	poolId: string;
	poolName: string;
	pageUrl: string;
	alertText: string;
	scrapedAt: string;
	/** the notice PDF on sfrecpark.org, when the alert came from a document link */
	documentUrl: string | null;
	/** set when the text describes a whole-pool closure with a known duration */
	closure: Closure | null;
};

/** public/data/alerts.json */
export type AlertsData = {
	siteWideAlerts: string[];
	poolAlerts: PoolAlert[];
	lastUpdated: string;
};

export type ProgramChange = {
	type: "added" | "removed" | "modified";
	program: string;
	day: string;
	oldTime?: string;
	newTime?: string;
	details?: string;
};

export type PoolChange = {
	poolName: string;
	/** the schedule PDF this run read, so a reader can check the changes against it */
	pdfUrl?: string;
	/**
	 * YYYY-MM-DD, set when these are the changes a newly posted schedule will
	 * make on the date it starts, rather than changes to the schedule in force
	 */
	effectiveDate?: string;
	programsAdded: number;
	programsRemoved: number;
	programsModified: number;
	changes: ProgramChange[];
};

/**
 * A pool that a run found newly closed by its facility page's notice, or no
 * longer closed. Its programs don't change when it closes, so without this the
 * changes page would say nothing.
 */
export type ClosureChange = {
	poolName: string;
	kind: "closed" | "reopened";
	/** "Closed for the season. Reopens mid-May 2027." */
	text: string;
	/** the closure notice, when the city published one as a document */
	sourceUrl?: string;
};

export type ChangeSeverity = "none" | "minor" | "moderate" | "major" | "wholesale";

/** one run's data/changelog/YYYY-MM-DD.json */
export type ChangelogEntry = {
	date: string;
	timestamp: string;
	poolsChanged: number;
	totalProgramsAdded: number;
	totalProgramsRemoved: number;
	totalProgramsModified: number;
	totalChanges: number;
	changeSeverity: ChangeSeverity;
	scheduleStartDate: string | null;
	scheduleEndDate: string | null;
	scheduleSeason: string | null;
	/**
	 * true when the source PDFs themselves declare a new season or a later start
	 * date than the previous run. High churn plus this is a rollover the city
	 * announced; high churn without it is unexplained and worth a closer look.
	 */
	seasonChanged: boolean;
	/** pools held back at their previous data because this run's extract failed health checks */
	quarantinedPools: string[];
	pools: PoolChange[];
	/** pools that closed or reopened; older entries leave it out */
	closures?: ClosureChange[];
	warnings: string[];
};

// Each path is spelled out from process.cwd() so the bundler can see which
// files a server function reads and ship only those; a path joined from a
// variable is more than it can follow, so it would ship the whole project.
// Tests point process.cwd() at a folder of fixtures.
const SCHEDULES_FILE = () => path.join(process.cwd(), "public", "data", "all_schedules.json");
const UPCOMING_FILE = () => path.join(process.cwd(), "public", "data", "upcoming_schedules.json");
const ALERTS_FILE = () => path.join(process.cwd(), "public", "data", "alerts.json");
const EMERGENCY_ALERTS_FILE = () => path.join(process.cwd(), "public", "data", "emergency_alerts.json");
const HOLIDAYS_FILE = () => path.join(process.cwd(), "public", "data", "city_holidays.json");
const FEES_FILE = () => path.join(process.cwd(), "public", "data", "admission_fees.json");
const POOLS_FILE = () => path.join(process.cwd(), "data", "pools.json");
const CHANGELOG_DIR = () => path.join(process.cwd(), "data", "changelog");

// the path as the error messages give it, from the project's root
const shown = (file: string) => path.relative(process.cwd(), file);

async function readJson(file: string): Promise<unknown> {
	try {
		return JSON.parse(await fs.readFile(file, "utf-8"));
	} catch (error) {
		throw new Error(`can't read ${shown(file)}: ${(error as Error).message}`);
	}
}

function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

async function readSchedules(file: string): Promise<PoolSchedule[]> {
	const parsed = AllSchedulesSchema.safeParse(await readJson(file));
	if (!parsed.success) {
		const issue = parsed.error.issues[0]!;
		throw new Error(`${shown(file)} doesn't match the schedule schema at ${issue.path.join(".")}: ${issue.message}`);
	}
	return parsed.data;
}

/** every pool's schedule, checked against the extraction schema; throws when it can't be read */
export async function loadSchedules(): Promise<PoolSchedule[]> {
	return readSchedules(SCHEDULES_FILE());
}

/**
 * The schedules already posted to take over from the current ones, each from
 * its scheduleStartDate; none when the file is missing. Throws when it can't
 * be read, like the current schedules.
 */
export async function loadUpcomingSchedules(): Promise<PoolSchedule[]> {
	const file = UPCOMING_FILE();
	try {
		await fs.access(file);
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
	return readSchedules(file);
}

/** the facility pages' notices, or null when the alerts file is missing */
export async function loadAlerts(): Promise<AlertsData | null> {
	const file = ALERTS_FILE();
	try {
		await fs.access(file);
	} catch (error) {
		if (isMissing(error)) return null;
		throw error;
	}
	return (await readJson(file)) as AlertsData;
}

/**
 * Rec & Park's emergency alerts that read as affecting the pools, none when
 * the file is missing. The emergency alerts workflow keeps the file, apart from the
 * weekly pipeline's alerts.json.
 */
export async function loadEmergencyAlerts(): Promise<EmergencyAlert[]> {
	const file = EMERGENCY_ALERTS_FILE();
	try {
		await fs.access(file);
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
	return ((await readJson(file)) as EmergencyAlertsData).alerts.filter((a) => a.affectsPools);
}

/** the city's holidays, none when the file is missing */
export async function loadCityHolidays(): Promise<CityHoliday[]> {
	const file = HOLIDAYS_FILE();
	try {
		await fs.access(file);
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
	return ((await readJson(file)) as CityHolidaysData).holidays;
}

/** the citywide admission fees, or null when the fees file is missing */
export async function loadAdmissionFees(): Promise<AdmissionFeesData | null> {
	const file = FEES_FILE();
	try {
		await fs.access(file);
	} catch (error) {
		if (isMissing(error)) return null;
		throw error;
	}
	return (await readJson(file)) as AdmissionFeesData;
}

/** the pools the scrapers visit; throws when the list can't be read */
export async function loadPools(): Promise<PoolRecord[]> {
	return (await readJson(POOLS_FILE())) as PoolRecord[];
}

/**
 * Every run's changelog, newest first. A file that doesn't parse is left out
 * rather than failing the build, so one bad run only loses its own page.
 */
export async function loadChangelogs(): Promise<ChangelogEntry[]> {
	const dir = CHANGELOG_DIR();
	let files: string[];
	try {
		files = await fs.readdir(dir);
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}

	const entries: ChangelogEntry[] = [];
	for (const file of files) {
		if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(file)) continue;
		try {
			entries.push(JSON.parse(await fs.readFile(path.join(dir, file), "utf-8")) as ChangelogEntry);
		} catch {
			// a malformed file just doesn't get a page
		}
	}
	return entries.sort((a, b) => b.date.localeCompare(a.date));
}
