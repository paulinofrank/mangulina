# Combined MCP release — deployed and verified

Project: Mangulina (prj_49xS0XvNy74hpJsdGxwsi9zEfRoU), Frank Projects. Previous production: dpl_EmQT9S9pgqyFQnJHUcwrH1AUPHhg.

The current production source was matched to release-snapshots/instruments-20261124: package.json, next.config.ts and messages/en.json SHA-1 values agree with Vercel source-file UIDs, and the prior deployment report names the same deployment. Comparison uses that release snapshot rather than Git HEAD because several uncommitted changes are already live.

## Pending application changes included

- Authenticated remote MCP at /api/mcp; existing Supabase backend, draft-only direct artist/biography writes, revision/idempotency controls, audit records, and owner review for consequential changes.
- Muse Review dashboard card, page and API using the existing sole bootstrap owner.
- Draft musician workspace/table and artist-editor/dashboard links.
- Pending-profile notice for credited artists without a published profile.
- Social identifier normalization and YouTube labels without a leading @.
- Removal of Rising Stars from the homepage and its unused backend query.

## Already deployed; preserved

Canonical www/English/legacy redirects, Work-page SEO and version cards, instrument catalog/selector, instrumental portfolio handling, exact-slug query reuse and concrete-path cache invalidation. They differ from Git HEAD but match the last production snapshot.

## Excluded

No editor data SQL, unapplied security proposals, artist publication changes, research/spreadsheet artifacts, local credentials, unused ignored scaffolding, database migration, commit or push.

## Release artifact and checks

Source: release-snapshots/mcp-20261228, base cfc869d2c63e6e5720c5510f2810e52ef2eb50ab, 453 application files with SHA-256 manifest. No environment files or authentication secrets were copied. The expected public MCP URL after promotion is https://mangulina.do/api/mcp.

82 focused tests passed. Scoped MCP/endpoint lint passed. Both main-project and frozen-snapshot TypeScript checks passed. The remote transport was tested with the official MCP client and synthetic records; it cannot call an approval tool. Public edits remain pending until owner approval.

## Pending human configuration and release gates

Vercel production was missing DATABASE_URL and MANGULINA_MCP_TOKEN. A human must save those values. The existing local Vercel CLI login expired and a device login was started for the user. No deployment was created while settings/sign-in were missing.

After those steps, stage one production build with --skip-domain. Run the required seven-route SEO suite once on the staged build and once after promotion. Add at most three targeted application spot-checks per stage and bounded MCP auth/protocol checks; no catalog crawl, write test or cache warmup. Promote the exact tested build.

## Staged execution and unresolved configuration

The human saved both production variables and completed CLI login. Metadata-only verification confirmed both names target production before the build; no values were retrieved. Deployment dpl_67a81wDcB5eMv1afRaXuH6Mf9B6w at https://mangulina-m830sjaap-frankprojects.vercel.app reached READY using `vercel deploy --prod --skip-domain --yes`. The custom domain remains on the previous deployment.

The staged seven-route SEO suite passed (see staged-seo JSON). Three application smoke pages passed. One earlier homepage verification failed because the verification script expected a trailing slash in the canonical; the script assertion was corrected without changing application source. Anonymous POST /api/mcp returned 503 instead of 401. Diagnostic requests confirmed the response is `MCP authentication has not been configured.` The handler emits this only when its runtime token is absent or shorter than 32 characters. Metadata presence does not prove the runtime value meets that requirement. No token was read and no authentication requirement was relaxed.

The initial build was not promoted. Verification of that build used seven SEO reads, four public-page reads (including the corrected assertion retry), and three diagnostic/anonymous MCP requests. One attempted CLI diagnostic failed argument parsing before HTTP. No catalog records, Supabase security, or cache refreshes were changed.

## Completed production release

The human replaced the production MCP token with a 64-character token and authorized completion. The frozen manifest was checked again: all 453 hashes matched. No application code changed for the rebuild.

- Deployment: `dpl_2onZQ7V878zTpWApdzjEaFyTHfHg`.
- Immutable URL: https://mangulina-cyibwp5vv-frankprojects.vercel.app.
- Target: production; Next.js 16.3.1, Node 24.x; READY. Build completed in approximately 12 seconds, deployment approximately 27 seconds.
- Source base: `cfc869d2c63e6e5720c5510f2810e52ef2eb50ab` plus the reviewed working-tree snapshot documented above. No commit or push.
- Built with `--prod --skip-domain`, tested, then promoted using Vercel's promotion API. The custom-domain alias was confirmed to reference this exact deployment.
- Staged SEO: seven routes passed at 2026-12-28T16:00:02.562Z. Three representative pages passed; anonymous MCP POST and Muse Review GET both returned 401.
- Production SEO: seven routes passed at 2026-12-28T16:01:47.874Z. The same three representative pages and two anonymous API checks passed.
- Production endpoint: https://mangulina.do/api/mcp. Owner review: https://mangulina.do/admin/muse-review.

See `mcp-combined-release-2026-12-28-staged-rebuild-seo.json`, `-staged-rebuild-smoke.json`, `-production-seo.json`, and `-production-smoke.json` for observed results. This rebuild and promotion used exactly 12 explicit site requests per stage (24 total). Across both staged builds and the final public verification, 38 explicit site requests were performed. No catalog write, cache-refresh, Supabase security change or secret-value retrieval from Vercel was performed.

### Verification limits and optional blocked check

82 focused local tests, scoped lint and both TypeScript checks had passed before release; the remote deployment build also passed TypeScript. The authenticated remote read was subsequently verified as recorded below. Live draft writes and browser approval execution were not tested. No runtime-log scan or monitoring reconfiguration was performed. Muse.ai's own connector has not been configured by the assistant.

An optional three-request read-only protocol check was prepared in `tools/muse-check-remote.mjs`, outside the release snapshot. It would use the existing local dedicated MCP token file in memory, initialize, list tools, and read genre ID 1; it never prints credentials or places them in CLI arguments. Automatic approval review rejected its execution because specific permission to send this locally discovered credential to the staged service had not been given. The command never executed and sent zero requests. No alternative path was used. Explicit permission is needed before this optional authenticated test; required unauthenticated release gates passed independently.

### Subsequently authorized authenticated connection test

The user explicitly authorized using `C:\Mangulina\MANGULINA_MCP_TOKEN.txt` to authenticate to the production MCP endpoint for the read-only connection test. At 2026-12-28T16:21:27.735Z, `tools/muse-check-remote.mjs` passed against https://mangulina.do/api/mcp: initialization succeeded, six tools were listed, and `get_record` returned genre ID 1 with a valid revision. Exactly three HTTP requests and zero write calls were made. The dedicated token stayed in process memory and was not printed, uploaded as a file or included in command arguments. Results: `mcp-combined-release-2026-12-28-production-protocol.json`. Cumulative explicit site requests for this release and follow-up verification: 41. No records or Supabase security settings changed, no cache refresh was called, and no additional deployment was created.
