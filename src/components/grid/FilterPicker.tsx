"use client";

import PoolChip from "@/components/PoolChip";
import { POOL_TOKENS } from "@/lib/pool-tokens";
import { tagLabel } from "@/lib/program-taxonomy";
import { Undo2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { FilterView, GridModel } from "@/lib/grid/grid-model";

// The program and pool pickers, shared by the desktop sidebar and the mobile
// panels, and the buttons that clear them.

// A picker row's checkbox. Clicking it fills or drains the box (the
// picker-checkbox styles in globals.css), and data-just is how the styles
// tell a click from a box that was ticked by the URL or emptied by CLEAR:
// it's set here, outside React's view of the element, and taken off again
// when the last animation of the fill (the tick) or the drain has ended.
function PickerCheckbox({ checked, stop, onChange }: { checked: boolean; stop: boolean; onChange: () => void }) {
	return (
		<input
			type="checkbox"
			// PickerGroup moves the Tab stop around after this first render; the
			// prop never changes, so React leaves those moves alone
			tabIndex={stop ? 0 : -1}
			checked={checked}
			onChange={(event) => {
				event.currentTarget.dataset.just = "";
				onChange();
			}}
			onAnimationEnd={(event) => {
				if (event.animationName === "picker-tick" || event.animationName === "picker-drain") {
					delete event.currentTarget.dataset.just;
				}
			}}
			className="picker-checkbox"
		/>
	);
}

// Each picker is one stop in the Tab order rather than one per box: a single
// checkbox carries tabindex 0, the arrow keys and Home/End move it through
// the list, and Space ticks the box as usual. The stop starts on the first
// ticked box, or the first box (useFirstStop), and stays wherever the focus
// last was
function pickerBoxes(root: HTMLElement | null): HTMLInputElement[] {
	return [...(root?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])];
}

function setPickerStop(root: HTMLElement | null, box: HTMLInputElement) {
	for (const other of pickerBoxes(root)) {
		if (other !== box && other.tabIndex === 0) other.tabIndex = -1;
	}
	box.tabIndex = 0;
}

function PickerGroup({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
	const root = useRef<HTMLDivElement>(null);
	const setStop = (box: HTMLInputElement) => setPickerStop(root.current, box);

	function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
		const all = pickerBoxes(root.current);
		const at = all.indexOf(e.target as HTMLInputElement);
		if (at < 0) return;
		const to =
			e.key === "ArrowDown" || e.key === "ArrowRight" ? Math.min(at + 1, all.length - 1)
			: e.key === "ArrowUp" || e.key === "ArrowLeft" ? Math.max(at - 1, 0)
			: e.key === "Home" ? 0
			: e.key === "End" ? all.length - 1
			: null;
		if (to == null) return;
		e.preventDefault();
		setStop(all[to]);
		all[to].focus();
	}

	return (
		<div
			ref={root}
			role="group"
			aria-label={label}
			onKeyDown={onKeyDown}
			onFocus={(e) => {
				if (e.target instanceof HTMLInputElement) setStop(e.target);
			}}
			className={className}
		>
			{children}
		</div>
	);
}

// which box holds the Tab stop in the first render, server one included: the
// first ticked, or else the first. Kept from then on so the prop holds still
function useFirstStop(names: string[], checked: (name: string) => boolean): string | undefined {
	const [stop] = useState(() => names.find(checked) ?? names[0]);
	return stop;
}

// the program categories, one block per group with a rule between them. The
// groups have no heading or checkbox of their own; the rule is enough to
// keep the open swims apart from the lessons and the private bookings.
export function CategoryRows({
	model,
	filters,
	compact,
}: {
	model: GridModel;
	filters: FilterView;
	compact: boolean;
}) {
	const tagSet = new Set(filters.tags);
	const stop = useFirstStop(filters.groups.flatMap((cat) => cat.tags), (name) => tagSet.has(name));
	return <PickerGroup label="Programs">{filters.groups.map((cat) => (
		<div
			key={cat.id}
			// inset to match the PROGRAMS and POOLS rules, and the last group
			// leaves the rule under it to the POOLS heading
			className={`mx-4 flex flex-col gap-0.5 border-b border-line last:border-b-0 ${compact ? "py-1.5" : "py-2"}`}
		>
			{cat.tags.map((name) => (
				<label
					key={name}
					className="flex cursor-pointer items-center gap-2.5 py-1.5"
				>
					<PickerCheckbox
						checked={tagSet.has(name)}
						stop={name === stop}
						onChange={() => model.toggleTag(name)}
					/>
					<span className="flex-1 text-body text-ink">{tagLabel(name)}</span>
					<span className="font-mono text-small font-medium text-ink-2">
						{filters.tagCounts.get(name)}
					</span>
				</label>
			))}
		</div>
	))}</PickerGroup>;
}

// a checkbox like the program rows', then the pool's chip and name
export function PoolRows({ model, filters }: { model: GridModel; filters: FilterView }) {
	const selectedPools = filters.pools;
	const stop = useFirstStop(POOL_TOKENS.map((token) => token.id), (id) => selectedPools.includes(id));
	return <PickerGroup label="Pools" className="mx-4 flex flex-col gap-0.5 py-1.5">{POOL_TOKENS.map((token) => {
		return (
			<label
				key={token.id}
				className="flex cursor-pointer items-center gap-2.5 py-1.5"
			>
				<PickerCheckbox
					checked={selectedPools.includes(token.id)}
					stop={token.id === stop}
					onChange={() => model.togglePool(token.id)}
				/>
				<PoolChip token={token} />
				<span className="flex-1 text-body text-ink">{token.name}</span>
			</label>
		);
	})}</PickerGroup>;
}

// compact is for the sidebar, where it sits beside the PROGRAMS label and
// must fit inside that line's height, or the whole sidebar drops when the
// first filter is picked and the button appears
export function ClearButton({ model, compact = false }: { model: GridModel; compact?: boolean }) {
	return (
		<button
			type="button"
			onClick={() => model.clearFilters("all")}
			className={
				compact
					? "cursor-pointer border border-control-edge bg-page px-2 py-px font-mono text-label font-medium leading-none text-ink-2"
					: "control font-mono text-small font-medium text-ink-2"
			}
		>
			CLEAR
		</button>
	);
}

// the word CLEAR wrapped the chip row to a second line once two pools were
// picked (the counts widen both chips), which shoves the grid down in focus
// mode, so on mobile it's Lucide's undo icon sized like the focus toggle
export function ClearIconButton({ model }: { model: GridModel }) {
	return (
		<button
			type="button"
			onClick={() => model.clearFilters("all")}
			aria-label="Clear filters"
			title="Clear filters"
			className="control w-11 flex-none px-0 text-ink"
		>
			<Undo2 aria-hidden className="inline-block h-4 w-4 align-middle" />
		</button>
	);
}
