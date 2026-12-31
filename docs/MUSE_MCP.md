# Muse MCP integration

Muse now uses Mangulina's existing Supabase backend. The MCP server and local
admin load the same project environment, use the existing `DATABASE_URL`, and
check that it belongs to the configured Supabase project. No separate local
Supabase stack or `MANGULINA_MCP_DATABASE_URL` setting is needed.

The server supports local transports and the deployed production endpoint;
**draft writes affect real catalog records**. No account,
role, credential, schema, grant, policy, auth setting or Supabase SSL setting was
created or changed during this implementation. No catalog records were modified.

## Permissions

| Tool | Behavior |
| --- | --- |
| `search_records` | Search up to 50 artists, biographies, recordings, releases, works or genres |
| `get_record` | Read one catalog record and its current revision |
| `create_draft` | Create a draft artist or structured English/Spanish biography |
| `edit_draft` | Edit allowlisted draft fields; queue consequential changes |
| `request_owner_approval` | Queue publication or deletion of an exact revision |
| `list_approval_requests` | Read current approval packages for up to 50 profiles |
| `list_project_documents` | List bundled rules/references, hashes and link availability |
| `read_project_document` | Read one explicitly allowlisted Markdown document |
| `prepare_artist_photo_upload` | Authorize an immutable staged original upload |
| `submit_artist_photo` | Validate/process the upload; isolated drafts apply, other targets queue |
| `flag_duplicate_artist` | Queue an advisory duplicate flag; never merge or delete |

Only isolated artists whose status is exactly `draft` can be edited directly.
Their own biography ownership rows, including published biographies, do not by
themselves block private artist-field or photo edits. Those documents are not
changed by an artist edit. All other shared dependencies remain protected. A biography can be
edited directly only when both the document and its artist are drafts.

Edits to published or other non-draft records, shared effects, existing slug
changes, publishing and deletions require owner approval. Creating a biography
for a non-draft artist also requires approval: even a new draft document can
change the public biography fallback. Muse cannot pass status in a patch or
approve a request. Its tool surface has no SQL, generic HTTP, account-management,
security-management, merge, generic media-upload or approval tool. Artist photos
use only the scoped flow below; other media types are not supported.

## Existing drafts and proposal history

Search first and reuse the existing artist UUID. Call `create_draft` only for a
truly new profile. Read `get_record` before editing and use its stored revision.
Fresh eligible draft edits update that same row, applying only the supplied
fields. Older pending edit fields are never replayed by a draft save.

Protected edits stay unapplied. A new edit against the same stored baseline
carries forward earlier proposed fields and their evidence into the current
candidate; a changed baseline requires a fresh candidate. Superseded attempts
retain their snapshots, evidence and reason in history and cannot be approved.
Distinct protected actions (including biography edits, photos, publication and
deletion) keep their own exact approval gates within one profile package.

`get_record` keeps `record` and `revision` authoritative for saved content. Its
optional `pendingEdit` and `proposedRecord` describe unapplied work; never copy
old proposed fields into an eligible draft save without a fresh explicit request.
`list_approval_requests` returns profile packages with `currentProposal.changes`.
Existing legacy requests are classified into current/history without applying or
rewriting them merely by opening the page. Future submissions supersede older
attempts transactionally. No pending request is automatically executed.

## Artist photos and duplicate flags

Photo support uses the existing artist-original and artist-image storage buckets
and the same JPEG/PNG/WebP decoding, orientation, centered 300×300 crop and WebP
quality-88 processing as the admin uploader. The admin route and MCP share the
processing helper. No bucket, policy, grant, key or schema change is needed.

Call `prepare_artist_photo_upload` with the exact artist UUID/current revision,
MIME type, byte size (up to 25 MiB), SHA-256, reason, idempotency UUID and evidence
fields `photo`, `photo_identity`, `photo_rights`. Upload those exact bytes with
HTTP PUT to the returned scoped URL, using its returned Content-Type header.
Then call `submit_artist_photo` with the same manifest. The MCP host must be able
to read its attachment and perform that upload; the server cannot read Muse's
local file path. Never print the scoped upload credential in chat.

The signed upload targets a unique non-overwriting object under
`muse/{artist UUID}/{idempotency UUID}` in the existing original bucket, never the
current portrait or original. The signed URL inherits existing bucket upload
limits; submission independently enforces the declared size through a bounded
15-second stream, byte hash, allowed image format and 25-million-pixel decoder
limit. No caller URL is fetched. Raw image bytes are not sent in MCP JSON.

As requested by the owner, isolated draft photos apply directly; published,
non-draft or shared targets create a photo proposal. An artist’s own biography
ownership alone does not block an otherwise eligible draft photo. The current public portrait remains
untouched while approval is pending. Muse Review provides an owner-authenticated
preview of the exact normalized image, evidence and dependency acknowledgement.
Approval rechecks the proposal, artist and dependency revisions and original /
processed hashes. Rejection does not apply the photo. Original and optimized
replacement remain inside the existing upload flow; any previous public portrait
is preserved in a non-overwriting backup before replacement.

Storage and PostgreSQL do not share an atomic transaction. If storage succeeds
but a later database step or response fails, the image may already have changed.
The tool reports that uncertainty and stops; inspect the decision, portrait and
backup before a manual retry. No automatic retry or fake success is returned.
Staged originals and backups are retained; rejecting a proposal does not delete
them. No deletion/cleanup capability is added. Draft-only work and duplicate
flags do not refresh production; committed public owner approvals use the
existing targeted refresh and report any refresh failure separately. Approved
public photos also invalidate the existing homepage-data image cache once, as
the admin photo uploader already does; no catalog-wide refresh is requested.

For possible duplicate profiles, use `flag_duplicate_artist` with both exact
UUIDs/revisions and `duplicate_identity` evidence. Continue work on the selected
retained profile through normal evidenced edits; do not copy claims merely
because another record contains them. The flag changes neither record nor their
relationships. Muse Review can acknowledge or dismiss the flag; neither button
merges or deletes anything. Any later deletion remains a separate human action.

Recording, release and Work metadata are read-only in this adapter. Their
visibility and governed relationships require separate reviewed write adapters;
a release's `Official` status is not an editorial draft state. Discography,
credits, identity, shared-record and import gates remain governed by
[discography.md](discography.md). Every write requires a reason, UUID idempotency
key and field-level evidence. Artist creation also requires `dominican_origin`
and `identity_checked` evidence. Muse must perform the research required by
[ARTIST_PROFILE_WORKFLOW.md](ARTIST_PROFILE_WORKFLOW.md); the server validates
structure and taxonomy, not the truth of source claims.

## Project documents through MCP

This server bundle registers 55 read-only Markdown resources and two read-only
tools, `list_project_documents` and `read_project_document`, for connectors that
only surface tools. Call the list tool, then read by the exact returned `path`.
Start with `AGENTS.md`, then the applicable governance and editorial workflows.
The equivalent resource URIs use `mangulina://project/` followed by the source path.

The fixed allowlist contains `AGENTS.md` and these files under `docs/`:
`AI_INSTRUCTIONS.md`, `DATA_GOVERNANCE.md`, `ROLE_DICTIONARY.md`,
`ARTIST_PROFILE_WORKFLOW.md`, `EDITORIAL_BIOGRAPHY_FORMAT.md`, `discography.md`,
`AI_PRODUCTION_USAGE_POLICY.md`, and `SUPABASE_SECURITY_POLICY.md`.
The expanded allowlist is maintained in `scripts/muse-document-paths.json`.
It includes the linked ontology, editorial governance, role vocabulary, version
identity, cleanup, slug redirects, implementation and validation references,
plus the existing linked historical/task reports and technical documentation.
Each list/read result includes `context` and `references`: linked paths indicate
whether they are bundled or outside the reviewed bundle. A reviewed relocation
map in `scripts/muse-document-relocations.json` resolves archived paths; metadata
preserves the original reference and `relocatedFrom` alongside the canonical path.
Source document text is preserved exactly; there is no runtime basename guessing.
Historical reports describe earlier tasks and never authorize repeating writes.
Vendor-specific root instructions and roadmap/version references remain explicitly
outside this editorial bundle; request required unavailable material from the editor.
Existing publication/deletion/public/shared-record
approval gates still apply, including biography publication through Muse.

Content is bundled at release time; each document includes its source path and
SHA-256 hash, context and reference availability. No arbitrary paths, local filesystem browsing, or document-editing
tool is exposed. The remote endpoint's existing authentication protects resources
and tools alike. Reading these documents does not query or modify the catalog.

After an allowlisted source changes, run `node scripts/build-muse-documents.mjs`
before freezing the release snapshot. Run the same command with `--check` to
reject stale content. The generated JSON under `src/lib/muse/` is included in the
application bundle even though raw `docs/` files are excluded from Vercel uploads.
Local checks verify all exact source contents and both MCP resource/tool reads.
Bulk document tests use in-memory MCP to avoid the production rate limit; a
separate fixture verifies linked documents over authenticated remote transport.
This server bundle has eleven tools. List metadata first, then read the core rules and
task-relevant references; historical reports are available on demand and need
not all be loaded for each task. Deployment history and observed release checks
belong in release reports rather than defining this bundle's capabilities.
For the original nine-document release history, see
[the document-access release report](reports/muse-project-documents-2026-12-28.md).

## Your existing admin approves changes

The dashboard's Muse Review card opens `/admin/muse-review`. The dashboard,
review page and API share the same owner check. Mangulina's sole configured
bootstrap admin is already an owner; that account needs no additional UUID or
second login. An explicit `MANGULINA_MCP_OWNER_ID`, if set, takes precedence.
Multiple bootstrap admins or membership-only owners require that explicit
selection. Editors and ordinary admins cannot approve Muse changes.

Muse Review presents profiles rather than raw draft comparisons. Its owner-only
list includes pending requests and up to 50 recent Muse-touched drafts from the
latest 200 saved audit operations, including profiles created from scratch with
no pending request. This is a recent workspace, not a claim that every draft is
complete or ready to publish. Each profile links to the existing admin editor.

The private preview uses the public site's portrait, facts and biography display
components without opening a draft's public URL, registering analytics or changing
publication state. Drafts open on their saved working content. Each profile has
one current proposal area, with separately labeled protected actions and exact
individual approvals; earlier attempts appear in read-only history. Draft biographies are labeled and still need their own
publication approval. Preview covers profile details and prose; discography,
relationships, awards and other media remain in the existing editor. Artist
references are displayed as text in preview rather than linking to draft URLs.
Stale requests show current saved content and disable approval until refreshed.

The human reviews the rendered result, evidence and dependent record IDs/revisions.
Shared effects require explicit acknowledgment. Changed proposals, target records
or dependency inventories invalidate approval. Artist deletion with dependencies
or stored media remains blocked until the existing cleanup workflow is completed.
The user instruction for this integration requires approval even where another
editorial workflow normally permits biography publication.

Browser approval uses the existing Supabase login and is independent of Muse's
credential. The review API requires same-origin POST requests and rejects MCP
bearer credentials. It accepts the canonical production origin, its own trusted
Vercel deployment hostname, and local development outside Vercel. No deployment
is required to use the local admin against the existing backend.

## Atomic writes and public freshness

The PostgreSQL adapter uses the existing `artists`, `editorial_documents`,
`editorial_decisions` and `editorial_audit_events` tables. Decisions use
`decision_type = 'muse.record_change'` and namespaced JSON metadata. Automated
requests use the existing `service_process` actor type; human decisions use
`human_editor` with the authenticated owner's UUID.

Record writes, approval state and audit/idempotency results commit atomically.
Serializable transactions, row locks and a transaction-level advisory lock
protect the revision and draft/publication checks across both server processes.
Structured biographies use the existing revision-checked
`upsert_editorial_document` function and its reference reconciliation.

An exact idempotency replay returns the original receipt. Reusing a key for a
different payload is rejected. A queued receipt is not evidence of subsequent
approval. Stop and reconcile after a revision conflict or ambiguous database
failure; never replay an approved write just to refresh a page.

Dependency inventories discover foreign keys and preserve exact related IDs and
content revisions. More than 50 rows in a relation, or composite artist foreign
keys, require a separately scoped human review instead of an unbounded scan.

After an owner-approved public change commits, the adapter gathers the affected
artist slugs, historical slugs and published biography owners. The review API
makes one deduplicated request to Mangulina's existing `/api/revalidate` endpoint,
using the existing server-side `REVALIDATION_TOKEN`. It never requests
`allArtists`. The existing endpoint also invalidates artist directory listings;
that existing behavior is preserved. Draft-only changes and rejections do not
refresh production. A missing token or refresh failure reports that the database
change was saved while public refresh remains pending; it does not retry writes.

## Start Muse's local connector

Use the existing project environment. The CLI loads it with Next's environment
precedence relative to the repository, regardless of the host's working directory.
Backend credentials stay inside the server process; do not put them in Muse's
connector configuration or copy them into another environment file.

For a local host that launches stdio MCP servers:

The same secret-free configuration is saved in `tools/muse-mcp.config.json`.

```json
{
  "mcpServers": {
    "mangulina": {
      "command": "node",
      "args": [
        "C:/Mangulina/node_modules/tsx/dist/cli.mjs",
        "--tsconfig",
        "C:/Mangulina/tsconfig.muse.json",
        "C:/Mangulina/tools/muse-mcp.ts",
        "stdio"
      ]
    }
  }
}
```

This mode requires no new bearer credential. The equivalent project command is
`npm run mcp:muse`; normally the MCP host starts and owns that child process.

Alternatively, `npm run mcp:muse:http` serves Streamable HTTP at
`http://127.0.0.1:3334/mcp`. HTTP requires a human-configured dedicated
`MANGULINA_MCP_TOKEN` of at least 32 characters; do not reuse a Supabase key.
`MANGULINA_MCP_PORT` optionally changes the port. No token was generated or stored
by the assistant. HTTP binds to loopback, checks Host and Origin, accepts POST,
limits JSON bodies to 1 MiB and caps usage at 60 requests/minute and four concurrent
requests. The local transport needs no public tunnel; the production endpoint
below is deployed separately as part of the application.

## Remote production endpoint (live)

The Next.js Streamable HTTP endpoint is `https://mangulina.do/api/mcp`.
Use the release reports for deployment identifiers, dates and observed checks.
Real-record write/approval execution is not exercised by read-only connection
checks; the approval boundaries are covered with local fixture tests.

Muse's remote connector uses name `Mangulina`, transport `Streamable HTTP`, and
its dedicated bearer token. If its form takes a raw token, enter only the token;
if it takes a custom header, use `Authorization: Bearer <token>`. Do not enter
Supabase keys, the database URL, an admin password or the local stdio JSON.

The public route requires `MANGULINA_MCP_TOKEN` before constructing its backend.
Missing configuration returns 503; missing/invalid authentication returns 401.
It accepts only its own canonical or trusted Vercel deployment host, validates
Origin when present, bounds request bodies and uses per-instance request limits.
No browser admin cookie authorizes an MCP call. Public/shared writes still queue
for independent owner review; there is no approval tool.

The production environment must already contain the existing `DATABASE_URL` and
a human-configured dedicated `MANGULINA_MCP_TOKEN`. The assistant may inspect
variable names but must not move database credentials into Vercel. The owner
uses the normal login and dashboard link at `https://mangulina.do/admin`.

Release inventory and gates are recorded in
[the combined release report](reports/mcp-combined-release-2026-12-28.md).

A cloud-only connector cannot reach localhost. Use the production endpoint for
Muse.ai's remote connector. The actual Muse.ai account configuration has not been
changed; the JSON above applies only to a local stdio host.

Start the existing admin with `npm run dev` and use your normal login at
`http://localhost:3000/admin`. The Muse Review card uses that existing owner account.

## Connection and TLS

Remote database connections must match the project in the existing Supabase URL,
either through its direct database hostname or Supabase's pooler plus the project
username suffix. Arbitrary host/query overrides and disabled TLS are rejected.
A fully local fixture stack is supported only when both configured services are
loopback; it is not required for the actual application.

Remote TLS always verifies the hostname and certificate chain using Supabase's
public Root 2021 CA. The public certificate is bundled in
`src/lib/muse/supabaseCa.ts`; it is not a credential or private key. Nothing is
installed into the OS trust store. Its SHA-256 fingerprint is
`807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA`, valid until
April 26, 2031. Source:
[Supabase's certificate download](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt).
See [Supabase's SSL documentation](https://supabase.com/docs/guides/platform/ssl-enforcement)
and [node-postgres SSL handling](https://node-postgres.com/features/ssl).
Certificate verification is never bypassed. Future CA rotation requires a reviewed
update of this public trust artifact, not a change to Supabase settings.

## Verification and file manifest

Local checks:

```powershell
npm run mcp:muse:check
node node_modules/tsx/dist/cli.mjs --test tests/muse/*.test.ts tests/auth/adminAuthorization.test.ts
```

Write, deletion and approval tests use synthetic records and mocked connections.
They never mutate the live catalog. Do not use production artists as test fixtures.
Two explicit diagnostics contact the existing backend only when deliberately run:

- `tools/muse-check-backend.ts`: BEGIN READ ONLY, one metadata query, ROLLBACK.
- `tools/muse-check-mcp.ts`: initialize the real stdio server, discover its tools,
  read genre ID 1 and disconnect. No write, account or refresh tools are called.

The earlier local-server backend checks succeeded: required tables, columns and biography RPC are present;
the official MCP client discovered six tools and read the taxonomy record through
the actual server entrypoint. Earlier DNS/TLS connection attempts stopped before
SQL. No catalog writes, cache refreshes, security changes or deployments were
performed during those earlier backend diagnostics. The subsequent production
deployment is documented above. Live draft writes and browser approval execution were deliberately not
tested against real records. This is a verified backend connection, not evidence
that Muse.ai's connector has already been configured or that live writes were tested.

Changed runtime files for this correction:

- `src/lib/muse/config.ts`: existing backend selection, project matching, TLS and
  local browser-origin checks.
- `src/lib/muse/postgres.ts`: verified connection options and public refresh targets.
- `src/lib/muse/supabaseCa.ts`: provider public CA certificate and provenance.
- `src/lib/muse/localStore.ts`: shared service initializer for the existing backend.
- `src/lib/muse/service.ts`: refresh plans for committed owner approvals.
- `src/lib/muse/server.ts`: accurate real-catalog tool descriptions.
- `src/lib/muse/revalidation.ts`: bounded post-approval refresh with failure reporting.
- `tools/muse-environment.ts`, `tools/muse-mcp.ts`: existing Next environment loading.
- `tools/muse-mcp.config.json`: secret-free stdio launch configuration.
- `tools/muse-check-backend.ts`, `tools/muse-check-mcp.ts`: opt-in read-only diagnostics.
- `src/app/api/admin/muse-review/route.ts`: shared backend and post-approval refresh.
- `src/components/admin/MuseReview.tsx`, `messages/en.json`, `messages/es.json`:
  real-backend copy and saved-versus-refresh-pending messages.
- `tsconfig.muse.json`: type-check all Muse tools.
- `tests/muse/config.test.ts`, `tests/muse/postgres.test.ts`,
  `tests/muse/service.test.ts`, `tests/muse/fixtureStore.ts`,
  `tests/muse/revalidation.test.ts`: connection, policy and refresh coverage.
- `.env.example`, `docs/BUILD_NOTES.md`, `docs/MUSE_MCP.md`: placeholder-only
  optional settings and corrected setup instructions.

This supersedes the initial isolated-database prototype. That prototype's loopback
restriction applied to the database and authentication service and prevented using
Mangulina's existing catalog. Local transports remain loopback; the deployed MCP
and owner-review routes use the production application. The database and login
use Mangulina's existing Supabase project.
