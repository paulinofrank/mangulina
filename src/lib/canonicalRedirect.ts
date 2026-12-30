import type { NextRequest } from "next/server";

export const CANONICAL_HOST = "mangulina.do";
export const WWW_HOST = "www.mangulina.do";
export const WWW_HOST_PATTERN = "www\\.mangulina\\.do";

/**
 * Next.js config-level permanent (308) redirects for `www.mangulina.do`.
 *
 * Runs before `src/proxy.ts` and covers paths containing dots (`/robots.txt`,
 * `/sitemap.xml`, child sitemaps, static files) that the proxy matcher skips.
 * Ordered so `/en` and `/en/:path*` collapse to the unprefixed canonical
 * `https://mangulina.do` address in a single permanent redirect hop.
 *
 * Next.js compiles `has[].value` as a regular expression, so dots in the host
 * pattern must be escaped (`www\\.mangulina\\.do`).
 */
export const wwwHostRedirects = [
  {
    source: "/en",
    has: [{ type: "host" as const, value: WWW_HOST_PATTERN }],
    destination: `https://${CANONICAL_HOST}/`,
    permanent: true,
  },
  {
    source: "/en/:path*",
    has: [{ type: "host" as const, value: WWW_HOST_PATTERN }],
    destination: `https://${CANONICAL_HOST}/:path*`,
    permanent: true,
  },
  {
    source: "/:path*",
    has: [{ type: "host" as const, value: WWW_HOST_PATTERN }],
    destination: `https://${CANONICAL_HOST}/:path*`,
    permanent: true,
  },
];

export function isEnglishPath(pathname: string) {
  return pathname === "/en" || pathname.startsWith("/en/");
}

export function isSpanishPath(pathname: string) {
  return pathname === "/es" || pathname.startsWith("/es/");
}

export function stripEnglishPrefix(pathname: string) {
  if (pathname === "/en" || pathname === "/en/") return "/";
  return pathname.replace(/^\/en(?=\/)/, "");
}

export function getNormalizedRequestHost(req: NextRequest) {
  const rawHost =
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    req.nextUrl.host ||
    "";
  const firstHost = rawHost.split(",")[0]?.trim().toLowerCase() ?? "";
  return firstHost.replace(/:\d+$/, "");
}

/**
 * Resolves permanent (308) host and English-prefix canonicalization in a single
 * redirect hop when practical.
 *
 * - `www.mangulina.do` -> `https://mangulina.do` (preserving path, `/es` prefix, and query)
 * - `/en`, `/en/`, `/en/...` -> `/`, `/`, `/...` (preserving query)
 * - Combined `www.mangulina.do/en/...` -> `https://mangulina.do/...` in one hop
 * - Bare `mangulina.do`, `localhost`, and preview hosts without `/en` return null.
 */
export function getCanonicalRedirectUrl(req: NextRequest): URL | null {
  const isWww = getNormalizedRequestHost(req) === WWW_HOST;
  const pathname = req.nextUrl.pathname;
  const isEnglish = isEnglishPath(pathname);

  if (!isWww && !isEnglish) return null;

  const url = req.nextUrl.clone();
  if (isWww) {
    url.protocol = "https:";
    url.hostname = CANONICAL_HOST;
    url.port = "";
  }
  if (isEnglish) {
    url.pathname = stripEnglishPrefix(pathname);
  }
  return url;
}
