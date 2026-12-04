// The week grid's keyboard model and what it says to a screen reader, kept
// apart from the DOM so tests can drive them directly.
import type { GridFilter } from "./filters";
import { cellDetail, emptyCellMessage } from "./cell-detail";
import { DAYS, hitKey, type Day, type GridCell } from "./sessions";
import { POOL_TOKENS } from "@/lib/pool-tokens";
import type { Session } from "@/lib/sessions";

/**
 * Where a key press moves the grid's focus from `cell`, or null for a key the
 * grid doesn't handle. The arrows step a day or an hour and stop at the
 * edges, Home and End go to the ends of the row, and with Ctrl (or Cmd) to
 * the first and last cells of the whole grid. `hours` are the grid's rows.
 */
export function moveCell(
	cell: GridCell,
	key: string,
	hours: number[],
	toCorner = false
): GridCell | null {
	const dayIndex = DAYS.indexOf(cell.day);
	const hourIndex = hours.indexOf(cell.hour);
	if (dayIndex < 0 || hourIndex < 0 || !hours.length) return null;
	const at = (d: number, h: number): GridCell => ({
		day: DAYS[Math.min(Math.max(d, 0), DAYS.length - 1)],
		hour: hours[Math.min(Math.max(h, 0), hours.length - 1)],
	});
	switch (key) {
		case "ArrowLeft":
			return at(dayIndex - 1, hourIndex);
		case "ArrowRight":
			return at(dayIndex + 1, hourIndex);
		case "ArrowUp":
			return at(dayIndex, hourIndex - 1);
		case "ArrowDown":
			return at(dayIndex, hourIndex + 1);
		case "Home":
			return toCorner ? at(0, 0) : at(0, hourIndex);
		case "End":
			return toCorner ? at(DAYS.length - 1, hours.length - 1) : at(DAYS.length - 1, hourIndex);
		default:
			return null;
	}
}

// 7am rather than the grid's terse 7a
export function spokenHour(hour: number): string {
	return (hour % 12 === 0 ? 12 : hour % 12) + (hour < 12 || hour === 24 ? "am" : "pm");
}

/**
 * What the status region announces once a cell is picked: the hour, then how
 * many sessions the detail list below the grid now holds, or why it holds
 * none. Null clears the selection.
 */
export function cellAnnouncement(
	sessions: Session[],
	cell: GridCell | null,
	filter: Pick<GridFilter, "matchesTags" | "poolSet">
): string {
	if (!cell) return "Selection cleared.";
	const when = `${cell.day as Day} ${spokenHour(cell.hour)} to ${spokenHour(cell.hour + 1)}`;
	const { rows, empty } = cellDetail(sessions, cell, filter);
	if (empty) return `${when}: no sessions. ${emptyCellMessage(empty)}`;
	return `${when}: ${rows.length} session${rows.length === 1 ? "" : "s"}, listed below the grid.`;
}

/**
 * A grid cell's name for a screen reader: its day and hour, then the pools
 * the grid shows in it, which are the ones that pass both filters, as the
 * lanes do. Pools the filters fade out are counted after them rather than
 * named, so a cell the filters emptied still reads as busy, like it looks.
 * `shown` holds day|hour|pool keys that pass the program filter, `scheduled`
 * every one, and a null `poolSet` means no pool filter.
 */
export function cellLabel(
	cell: GridCell,
	shown: Set<string>,
	scheduled: Set<string>,
	poolSet: Set<string> | null
): string {
	const when = `${cell.day} ${spokenHour(cell.hour)}`;
	const names: string[] = [];
	let hidden = 0;
	for (const token of POOL_TOKENS) {
		const key = hitKey(cell.day, cell.hour, token.id);
		if (!scheduled.has(key)) continue;
		if (shown.has(key) && (poolSet == null || poolSet.has(token.id))) names.push(token.name);
		else hidden++;
	}
	const more = hidden ? `${hidden} pool${hidden === 1 ? "" : "s"} hidden by filters` : "";
	if (names.length) return `${when}: ${names.join(", ")}${more ? `; ${more}` : ""}`;
	return more ? `${when}: no matching sessions; ${more}` : `${when}: no sessions`;
}
