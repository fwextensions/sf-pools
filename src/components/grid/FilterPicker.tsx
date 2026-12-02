"use client";

import PoolChip from "@/components/PoolChip";
import { POOL_TOKENS } from "@/lib/pool-tokens";
import PoolChip from "@/components/PoolChip";
import { tagLabel } from "@/lib/program-taxonomy";
import { Undo2 } from "lucide-react";
import type { FilterView, GridModel } from "@/lib/grid/grid-model";

// The program and pool pickers, shared by the desktop sidebar and the mobile
// panels, and the buttons that clear them.

// A picker row's checkbox. Clicking it fills or drains the box (the
// picker-checkbox styles in globals.css), and data-just is how the styles
// tell a click from a box that was ticked by the URL or emptied by CLEAR:
// it's set here, outside React's view of the element, and taken off again
// when the last animation of the fill (the tick) or the drain has ended.
function PickerCheckbox({ checked, onChange }: { checked: boolean; onChange: () => void }) {
	return (
		<input
			type="checkbox"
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
	return <div>{filters.groups.map((cat) => (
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
						onChange={() => model.toggleTag(name)}
					/>
					<span className="flex-1 text-body text-ink">{tagLabel(name)}</span>
					<span className="font-mono text-small font-medium text-ink-2">
						{filters.tagCounts.get(name)}
					</span>
				</label>
			))}
		</div>
	))}</div>;
}

// a checkbox like the program rows', then the pool's chip and name
export function PoolRows({ model, filters }: { model: GridModel; filters: FilterView }) {
	const selectedPools = filters.pools;
	return <div className="mx-4 flex flex-col gap-0.5 py-1.5">{POOL_TOKENS.map((token) => {
		return (
			<label
				key={token.id}
				className="flex cursor-pointer items-center gap-2.5 py-1.5"
			>
				<PickerCheckbox
					checked={selectedPools.includes(token.id)}
					onChange={() => model.togglePool(token.id)}
				/>
				<PoolChip token={token} />
				<span className="flex-1 text-body text-ink">{token.name}</span>
			</label>
		);
	})}</div>;
}

// the pool picker from 560px up: one row of chips over the grid, which also
// serves as its legend. Each is a toggle with a checkbox square drawn like
// the program ones; once any pool is picked the others fade, as their
// blocks do in the grid
export function PoolToggles({ model, filters }: { model: GridModel; filters: FilterView }) {
	const { poolSet } = filters.filter;
	const selectedPools = filters.pools;
	return (
		<div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
			<span className="font-mono text-label font-semibold tracking-[.08em] text-ink-2">POOLS</span>
			{POOL_TOKENS.map((token) => {
				const selected = selectedPools.includes(token.id);
				const active = !poolSet || poolSet.has(token.id);
				return (
					<button
						key={token.id}
						type="button"
						aria-pressed={selected}
						aria-label={token.fullName}
						onClick={() => model.togglePool(token.id)}
						className="flex cursor-pointer items-center gap-1.5 py-1"
						style={{ opacity: active ? 1 : 0.45 }}
					>
						<span aria-hidden className={`picker-checkbox ${selected ? "picker-checkbox-on" : ""}`} />
						<PoolChip token={token} />
					</button>
				);
			})}
		</div>
	);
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
					? "cursor-pointer border border-line-strong bg-page px-2 py-px font-mono text-label font-medium leading-none text-ink-2"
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
