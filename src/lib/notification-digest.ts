// Folds the notifications one pipeline run queues up into a single push, so a
// run that finds a closure, holds a pool back and records warnings sends one
// message instead of three.

export type NotificationPriority = -2 | -1 | 0 | 1 | 2;

export type NotificationOptions = {
	title: string;
	message: string;
	priority?: NotificationPriority;
	url?: string;
	urlTitle?: string;
};

/**
 * Combines queued notifications into one. The most serious one (the first of
 * them on a tie, so queue order breaks ties) gives the title, priority and
 * link button; every notification becomes a section of the message, most
 * serious first, so if the message gets trimmed it's the least important
 * sections that lose out. A section whose link isn't the button's, or an
 * earlier section's, keeps it as a line of text, which Pushover makes tappable.
 */
export function combineNotifications(items: NotificationOptions[]): NotificationOptions | null {
	if (items.length === 0) return null;
	if (items.length === 1) return items[0]!;

	// a stable sort, so equal priorities stay in the order they were queued
	const sorted = items
		.map((item, index) => ({ item, index }))
		.sort((a, b) => (b.item.priority ?? 0) - (a.item.priority ?? 0) || a.index - b.index)
		.map(({ item }) => item);
	const lead = sorted[0]!;

	const shownUrls = new Set([lead.url]);
	const sections = sorted.map(({ title, message, url, urlTitle }) => {
		const lines = [title.trim().toUpperCase(), message.trim()];
		if (url && !shownUrls.has(url)) {
			lines.push(`${urlTitle ?? "Link"}: ${url}`);
			shownUrls.add(url);
		}
		return lines.join("\n");
	});

	const others = sorted.length - 1;

	return {
		title: `${lead.title.trim()} (+${others} more)`,
		message: sections.join("\n\n"),
		priority: lead.priority ?? 0,
		...(lead.url ? { url: lead.url } : {}),
		...(lead.urlTitle ? { urlTitle: lead.urlTitle } : {}),
	};
}
