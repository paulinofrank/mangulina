# Muse project documents — deployed and verified

Authorized scope: expose the nine requested governance/workflow documents to Muse
through read-only MCP access. No catalog artists, UUIDs or releases are in scope.

## Changes

- `scripts/build-muse-documents.mjs`: explicit nine-file allowlist, source hashes,
  deterministic bundle generation and `--check` freshness verification.
- `src/lib/muse/projectDocuments.generated.json`: exact UTF-8 content of AGENTS.md
  and the eight requested docs, with source paths, titles, resource URIs and SHA-256.
- `src/lib/muse/projectDocuments.ts`: nine MCP resources plus read-only
  `list_project_documents` and `read_project_document` tools. No arbitrary file
  paths, writes, URLs or directory traversal. Runtime uses a bundled import,
  so raw docs remain excluded from the deployment upload.
- `src/lib/muse/server.ts`: register resources/tools, instruct clients to retrieve
  governance before editorial work, clarify all publishing (including biographies)
  still requires owner approval. Tool count changes from six to eight.
- `tests/muse/projectDocuments.test.ts`: official MCP client against the remote
  handler with fixtures, verify all nine exact source/resource/tool contents and
  hashes; deny non-allowlisted paths; throw on any catalog service access.
- `tests/muse/transport.test.ts`, `tests/muse/remote.test.ts`: expected tool surface.
- `tools/muse-check-remote.mjs`: expected tool count updated for the next release;
  not run against the currently deployed six-tool server.
- `docs/MUSE_MCP.md`: usage, fixed scope, release snapshot freshness and pending deployment.

## Verification

40 focused Muse/authorization tests passed, including existing draft/publication,
deletion, shared-record, authentication and transport boundaries. Scoped ESLint
passed. Muse TypeScript check passed after correcting a test's resource text-union
narrowing. Bundle freshness check passed. Tests used fixture services and localhost
or in-memory transports; no production requests, catalog writes, cache refreshes,
Supabase security changes, deployment, commit or push were performed.

## Release boundary

The user explicitly authorized production deployment of the document-access
addition while retaining all approval requirements. A new isolated snapshot was
frozen from the previous production release plus only the three specific runtime
files. The prior release artifact was not overwritten and unrelated working-tree
changes were excluded. Bundle freshness passed before freezing.
Source document changes appear remotely only after a new deployment.
Linked documents outside the nine-file allowlist remain unavailable; Muse must
ask for them when necessary. No claim is made that the connector has already
discovered the new resources or tools in its own interface.

## Production execution

- Previous deployment: `dpl_2onZQ7V878zTpWApdzjEaFyTHfHg` (six tools).
- New deployment: `dpl_DUVf1pzj58C6uczmff761JFi13Ki`, READY, production.
- Immutable URL: https://mangulina-i7byvrsum-frankprojects.vercel.app.
- Live endpoint unchanged: https://mangulina.do/api/mcp.
- Team/project: Frank Projects / Mangulina, `team_F1zAZJuK32zFWVzIjMD2x4OF` /
  `prj_49xS0XvNy74hpJsdGxwsi9zEfRoU`.
- Source: `release-snapshots/muse-documents-20261228/release-manifest.json`, 455
  application files, base commit `cfc869d2c63e6e5720c5510f2810e52ef2eb50ab` plus
  the frozen reviewed sources. No commit or push. No secrets copied.
- Only runtime changes: `src/lib/muse/server.ts`, `projectDocuments.ts` and
  `projectDocuments.generated.json`. Approval execution/service/database/auth
  modules are identical to the previous release.
- Built via `vercel deploy --prod --skip-domain --yes`; compile 2.5 seconds,
  TypeScript 5.3 seconds, deployment READY approximately 31 seconds after creation.
- Staged checks passed before promotion: seven SEO routes, two anonymous API
  checks (both 401), eight authenticated read-only protocol checks. Exact document
  reads use the tool for AGENTS.md and resource for ARTIST_PROFILE_WORKFLOW.md;
  all nine listed document hashes match the bundled source. Unlisted `.env.local`
  request is rejected. Genre ID 1 read succeeds. Eight tools, nine resources.
- Promoted the same tested production deployment using Vercel promotion API;
  confirmed `mangulina.do` alias points to that exact deployment.
- Post-promotion verification passed with the same 17-request suite. Production
  protocol check completed 2026-12-28T16:43:47.904Z.

Reports: `muse-documents-2026-12-28-{staged,production}-{seo,auth,protocol}.json`.
There was one new staged production build and one promotion, exactly 34 explicit
site requests across both stages, no retries, no catalog writes, no cache
refreshes and no Supabase security changes. The existing dedicated MCP token
was used only in memory for the explicitly authorized read-only checks; it was
not printed or placed in command arguments. No runtime-log scan or monitoring
changes were performed. Live draft-write and human approval execution remain
untested against real records; those boundaries passed the local fixture tests.

Muse may need a connector refresh or new conversation to discover its new tools.
Ask it to call `list_project_documents`, then `read_project_document` for
`AGENTS.md` and each applicable rule/workflow document. Existing publishing,
deletion, shared-record, slug and published-record approval gates remain intact.
