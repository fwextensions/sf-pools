// The build this deploy is running, for a tab that has been in the background
// to ask whether it's still the current one (see lib/stale-tab). Static, so
// each deploy answers with its own id; the tab asks with no-store.
export const dynamic = "force-static";

export function GET(): Response {
	return Response.json({ build: process.env.NEXT_PUBLIC_BUILD_ID ?? null });
}
