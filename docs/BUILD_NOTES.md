# Build Configuration Notes - Multilingual Infrastructure

> **Read this first (2027-01-01).** The sections marked "historical" record the first multilingual build. Do not follow them as instructions: do not add `force-dynamic`, `revalidate = false` or `dynamicParams = false` to a page because of them. Each of those options does something different, and caching changes need their own review. The root `middleware.ts` and `i18n.config.ts` no longer exist; the current files are `src/proxy.ts`, `src/i18n/routing.ts` and `src/i18n/request.ts`.

## Status at the first multilingual build (historical)

The multilingual infrastructure has been successfully implemented. All components, translations, and language selection systems are functional in development. There is a known issue with static pre-rendering during the production build that requires a workaround.

## Build Issue (historical)

**Error:** "Couldn't find next-intl config file during pre-rendering"

**Affected Routes:**
- `/releases/[decade]`
- `/provinces/[slug]`
- `/debug`
- And other statically pre-rendered routes

**Root Cause:**
Next-intl's server-side config discovery mechanism cannot locate the `i18n.config.ts` file in all pre-rendering contexts during the build phase.

## Workaround Solutions (historical, do not apply)

### Option 1: Disable Static Pre-rendering for Affected Routes (Phase 1)

Add the following to affected page files:

```typescript
// Disable static pre-rendering
export const revalidate = false;
// or
export const dynamic = 'force-dynamic';
```

This ensures the page is rendered on-demand with proper i18n context available.

**Location to add:**
- `src/app/releases/[decade]/page.tsx`
- `src/app/provinces/[slug]/page.tsx`
- `src/app/debug/page.tsx`
- Any other dynamically generated routes

### Option 2: Selective Static Generation

Keep static generation for the home page and well-known routes, disable it for dynamic routes:

```typescript
// In page files:
export const revalidate = false; // On-demand rendering
// or
export const dynamicParams = false; // Limit to pre-generated params only
```

### Option 3: Environment-Based Configuration

For development vs. production builds, you can check the build environment and adjust accordingly.

## Testing Development Build

### Windows drive-root watcher workaround

Use `npm run dev` to start the development server. Next.js 16.3.1 watches the
project's parent directory to detect project deletion. For a checkout such as
`C:\Mangulina`, Watchpack scans `C:\` and can report `EINVAL` for protected
Windows system files.

The dev command preloads `scripts/dev-watchpack.cjs`, which adds an ignore filter
for drive-root swap, hibernation, and dump-stack files on Windows. It preserves
existing watcher filters, config reloads, and directory-deletion detection.
The preload is inherited by Next.js restart workers; production commands and
non-Windows watchers are unaffected. Restart an already running dev server to
apply it. Recheck whether this workaround is needed when upgrading Next.js.

The development server should work without issues:

```bash
npm run dev
```

## Testing Production Build

### Deployment exclusions and Product Analytics

Keep the root tooling-data exclusion in `.vercelignore` anchored as `/data`.
An unanchored `data` rule also excludes
`src/app/api/admin/analytics/data/route.ts`, so the deployed Product Analytics
request returns 404 even though the dashboard page and local endpoint work.
After changing deployment exclusions, verify that the upload includes this
route and that the authenticated production request succeeds after redeploying.

Historical test of the workaround above, kept for reference only:

1. Add `export const dynamic = 'force-dynamic'` to problematic pages
2. Run: `npm run build`
3. Run: `npm run start`

## Next Steps (historical)

For Phase 1.5 or Phase 2:

1. Apply one of the workaround solutions to complete the build
2. Investigate next-intl config discovery in static rendering context
3. Consider upgrading next-intl if a fix is available in newer versions
4. Review next-intl documentation for any configuration options that may help

## File Locations

- **Locale config:** `src/i18n/routing.ts` and `src/i18n/request.ts`
- **Middleware:** `src/proxy.ts`
- **Messages:** `messages/en.json`, `messages/es.json` (root)
- **Components:** 
  - `src/components/providers/LanguageSelectionModal.tsx`
  - `src/components/organisms/Navbar.tsx` (language link in the floating bottom nav — the site's only language switcher after the first-visit modal)
  - The header toggle (`src/components/LanguageSwitcher.tsx`) and the footer's mobile-only language link were removed.

## Configuration Files at the first build (historical)

- `middleware.ts` - Locale routing (no import from i18n.config)
- `i18n.config.ts` - next-intl server config
- `src/app/layout.tsx` - Client provider setup with direct message imports
- `tsconfig.json` - Updated to include root-level files

All functionality is in place and ready for either the workaround or for a more permanent fix in a follow-up phase.

## Production usage and release authorization

Follow [AI_PRODUCTION_USAGE_POLICY.md](AI_PRODUCTION_USAGE_POLICY.md). Routine development and verification stay local. Inspect commands for remote calls before running them. The release checklist below applies only after the user explicitly authorizes a production release; it does not authorize deployment, promotion, a preview deployment, or broad production checks by itself. Preserve the required SEO checks during an authorized release.

## Public catalog indexing release check

For public catalog rendering, pagination, metadata, or navigation changes, run `npm run check:seo -- --deployment https://STAGED-DEPLOYMENT.vercel.app` before promotion, then `npm run check:seo` on production. A failure blocks promotion. See [SEO_RELEASE_CHECKS.md](SEO_RELEASE_CHECKS.md). Keep unrelated work outside the release snapshot. This is a CLI release check, not an enforced hosting CI gate.
