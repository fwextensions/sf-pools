"use client";

import { useEffect, useState } from "react";
import type { GridModel } from "@/lib/grid/grid-model";
import { cellAnnouncement } from "@/lib/grid/grid-keys";

/**
 * A screen reader hears nothing when the list under the grid changes, so
 * this status region says what picking a cell did: how many sessions are now
 * listed, or why there are none. Only for a cell the reader settles on, by a
 * click, a key or the end of a drag, not each one a drag passes over. One per
 * page, rather than in each copy of the detail list, so it's said only once.
 */
export default function CellAnnouncer({ model }: { model: GridModel }) {
	const [message, setMessage] = useState("");

	useEffect(
		() =>
			model.subscribe((change) => {
				if (change.kind !== "cell") return;
				const { filter } = model.getFilters();
				setMessage(cellAnnouncement(model.sessions, model.getCommittedCell(), filter));
			}),
		[model]
	);

	return (
		<div role="status" className="sr-only">
			{message}
		</div>
	);
}
