import Link from "next/link";
import PoolChip from "@/components/PoolChip";
import { pageListing, type PoolPage } from "@/lib/pool-pages";

/**
 * A row per pool page, linking to it: the pools list shows every pool, and a
 * pool's own page shows the others below its schedule.
 */
export default function PoolList({ pages, className = "" }: { pages: PoolPage[]; className?: string }) {
	return (
		<ul className={`flex flex-col ${className}`}>
			{pages.map((page) => {
				const listing = pageListing(page);
				return (
					<li key={page.slug} className="border-b border-line">
						<Link
							href={`/pools/${page.slug}`}
							className="group flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3"
						>
							{/* the chips and name stay on one row, the name wrapping
								beside the chips rather than dropping below them */}
							<span className="flex min-w-0 items-start gap-x-3 text-heading leading-tight">
								<span className="flex h-[1lh] flex-none items-center gap-1">
									{page.pools.map(({ schedule, token }) => (
										<PoolChip key={schedule.id} token={token} />
									))}
								</span>
								<span className="self-baseline font-semibold text-ink underline-offset-[3px] group-hover:underline">
									{page.facilityName}
								</span>
							</span>
							<span className="text-body text-ink-2">{page.address}</span>
							<span className="ml-auto font-mono text-label font-medium text-ink-2">
								{"note" in listing
									? listing.note.toUpperCase()
									: `${listing.sessions} SESSION${listing.sessions === 1 ? "" : "S"} A WEEK`}
							</span>
						</Link>
					</li>
				);
			})}
		</ul>
	);
}
