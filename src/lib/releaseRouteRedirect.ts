import { notFound, permanentRedirect } from "next/navigation";
import { getPathname } from "@/i18n/navigation";
import { getReleaseBySlug, type ReleasePageData } from "@/lib/releaseApi";

/**
 * Resolve a public release route by slug.
 *
 * - Missing or non-public releases invoke `notFound()` (404).
 * - Historical slugs resolved via `release_redirects` invoke `permanentRedirect()`
 *   (HTTP 308) to the current canonical release slug, preserving locale.
 * - Current slugs return the resolved release directly with no redirect.
 */
export async function resolveReleaseRoute(
  cleanSlug: string,
  locale: string,
): Promise<ReleasePageData> {
  const release = await getReleaseBySlug(cleanSlug);

  if (!release) {
    notFound();
  }

  if (release.slug && release.slug !== cleanSlug) {
    permanentRedirect(
      getPathname({
        locale,
        href: `/releases/${release.slug}`,
      }),
    );
  }

  return release;
}
