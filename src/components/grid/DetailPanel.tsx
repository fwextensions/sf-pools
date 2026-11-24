"use client";

import Link from "next/link";
import { memo, useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";
import ProgramName from "@/components/ProgramName";
import PoolChip from "@/components/PoolChip";
import SessionBar from "@/components/SessionBar";
import { tagLabel } from "@/lib/program-taxonomy";
import { cellDetail, emptyCellMessage, sessionSpans } from "@/lib/grid/cell-detail";
import type { FilterView, GridModel } from "@/lib/grid/grid-model";
import { formatHour } from "@/lib/grid/sessions";
import { spokenHour } from "@/lib/grid/grid-keys";
import { poolSessionHref } from "@/lib/pool-pages";
import HeightRatchet from "./HeightRatchet";

// a session you cannot simply show up for says so on the card; drop-in is the
// unremarkable case and stays unlabelled
function accessNote(tags: string[]): string | null {
	for (const tag of ["access:closed", "access:rental", "access:school-group", "access:registration"]) {
		if (tags.includes(tag)) return tagLabel(tag);
	}
	return null;
}

const noSelection = () => null;

// the one part of the page that does depend on the selected cell, so the one
// part that re-renders as a drag moves it
const DetailPanel = memo(function DetailPanel({
	model,
	filters,
	canDrag,
	ratchet,
	holdFloor = false,
	idle,
}: {
	model: GridModel;
	filters: FilterView;
	canDrag: boolean;
	ratchet: boolean;
	holdFloor?: boolean;
	/** what the panel shows while no cell is picked: Now & Soon */
	idle: ReactNode;
}) {
	const subscribe = useCallback(
		(onChange: () => void) =>
			model.subscribe((change) => {
				if (change.kind !== "filters") onChange();
			}),
		[model]
	);
	const selectedCell = useSyncExternalStore(subscribe, model.getCell, noSelection);
	const { filter } = filters;
	// what the list's height floor resets on
	const filterKey = `${filters.tags.join(",")}|${filters.pools.join(",")}`;

	// the cell's sessions that pass both filters, or why there are none
	const cellView = useMemo(
		() => (selectedCell ? cellDetail(model.sessions, selectedCell, filter) : null),
		[selectedCell, model, filter]
	);
	const detail = cellView?.rows ?? null;
	const spans = useMemo(
		() => (detail && selectedCell ? sessionSpans(detail, selectedCell.hour) : []),
		[detail, selectedCell]
	);
	const emptyReason = cellView?.empty ?? null;
	const emptyAction =
		emptyReason?.kind === "programs"
			? { what: "programs" as const, label: "SHOW ALL PROGRAMS" }
			: emptyReason?.kind === "pools"
				? { what: "pools" as const, label: "SHOW ALL POOLS" }
				: emptyReason?.kind === "both"
					? { what: "all" as const, label: "CLEAR FILTERS" }
					: null;

	if (!selectedCell) return <div className="mt-5">{idle}</div>;

	return (
		<div className="mt-4 border-t-2 border-ink pt-2.5">
			<div className="flex items-center justify-between gap-3">
				{/* a heading, so a screen reader can jump to the sessions from the
				    grid, or past them */}
				<h2 className="whitespace-nowrap text-body font-semibold text-ink">
					{/* read as "Monday 7am to 8am" rather than the terse marks */}
					<span aria-hidden>{`${selectedCell.day} · ${formatHour(selectedCell.hour)}–${formatHour(selectedCell.hour + 1)}`}</span>
					<span className="sr-only">{`${selectedCell.day} ${spokenHour(selectedCell.hour)} to ${spokenHour(selectedCell.hour + 1)}`}</span>
				</h2>
				<span className="flex items-center gap-3">
					{/* a phone hasn't the width for the count beside the button,
					    and the list it heads is short enough to count */}
					{detail ? (
						<span className="hidden whitespace-nowrap font-mono text-label font-medium text-ink-2 min-[560px]:inline">
							{detail.length} SESSION{detail.length === 1 ? "" : "S"}
						</span>
					) : null}
					{/* the same as clicking the cell again, which deselects it */}
					<button
						type="button"
						onClick={() => model.selectCell(null, "click")}
						className="control whitespace-nowrap font-mono text-label font-semibold tracking-[.08em] text-ink-2 hover:border-ink"
					>
						<span className="inline-block [text-box:trim-both_cap_alphabetic]">BACK TO NOW</span>
					</button>
				</span>
			</div>
			<HeightRatchet enabled={ratchet} resetKey={filterKey} hold={holdFloor}>
			{/* a real list, so a screen reader says how many sessions it holds */}
			{detail?.length ? <ul>{detail.map((d, i) => {
				const access = accessNote(d.tags);
				const span = spans[i];
				return (
					// the whole row links to the pool's page, like the rows of the
					// pools list, with the program name underlining on hover. The
					// page picks this session out of the week
					<li key={i}>
						<Link
							href={poolSessionHref(d.pool.id, { dayOfWeek: d.day, startTime: d.startTime, title: d.title })}
							className="group relative flex items-baseline gap-2.5 border-b border-line py-2 text-body"
						>
							<PoolChip token={d.pool} />
							{/* a wrapping flex row rather than inline text, so the lanes
							    and access note start flush left when they drop to a second
							    line instead of keeping the gap that separates them from
							    the name */}
							<span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 font-medium text-ink">
								<span className="underline-offset-[3px] group-hover:underline"><ProgramName name={d.title} /></span>
								{d.badges.length ? (
									<span className="meta whitespace-nowrap">{d.badges.join(" · ")}</span>
								) : null}
								{/* set like the lanes rather than as a filled tag, whose
								    padding and smaller type stood out in the list */}
								{access ? <span className="meta whitespace-nowrap">{access}</span> : null}
							</span>
							<span className="font-mono text-small font-medium text-ink-2">
								{d.startTime}–{d.endTime}
							</span>
							{span ? <SessionBar span={span} /> : null}
						</Link>
					</li>
				);
			})}</ul> : null}
			{emptyReason ? (
				emptyAction ? (
					// a wrapping flex row, so the button starts flush left when it
					// drops below the message instead of keeping its side gap
					<div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 py-3.5 text-body text-ink-2">
						<span>{emptyCellMessage(emptyReason)}</span>
						<button
							type="button"
							onClick={() => model.clearFilters(emptyAction.what, "empty_cell")}
							className="control font-mono text-label font-semibold tracking-[.08em] text-ink-2 hover:border-ink"
						>
							<span className="inline-block [text-box:trim-both_cap_alphabetic]">{emptyAction.label}</span>
						</button>
					</div>
				) : (
					<div className="py-3.5 text-body text-ink-2">
						{emptyCellMessage(emptyReason)}
						{" "}Try {canDrag ? "dragging across" : "tapping a colored cell in"} the grid.
					</div>
				)
			) : null}
			</HeightRatchet>
		</div>
	);
});

export default DetailPanel;
