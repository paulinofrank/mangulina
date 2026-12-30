import { SITE_URL } from "@/lib/seo";
import { MAX_SLUGS_PER_ENTITY } from "@/lib/revalidationRequest";
import type { MuseEnvironment } from "./config";

export async function refreshApprovedMuseArtists(
  slugs: string[], env: MuseEnvironment = process.env, request: typeof fetch = fetch,
): Promise<{ status: "skipped" | "refreshed" | "pending"; artists: string[] }> {
  const artists = [...new Set(slugs)].sort();
  if (!artists.length) return { status: "skipped", artists };
  if (!env.REVALIDATION_TOKEN || artists.length > MAX_SLUGS_PER_ENTITY) return { status: "pending", artists };
  try {
    // Only a committed, owner-approved public change reaches this function.
    // One deduplicated request, never a catalog-wide invalidation or retry.
    const response = await request(`${SITE_URL}/api/revalidate`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.REVALIDATION_TOKEN}` },
      body: JSON.stringify({ artists, songs: [], releases: [], allArtists: false }),
    });
    if (!response.ok) return { status: "pending", artists };
    const body = await response.json();
    return { status: body.ok === true ? "refreshed" : "pending", artists };
  } catch { return { status: "pending", artists }; }
}
