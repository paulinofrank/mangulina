import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readableKind, createToolSchema, editToolSchema, requestSchema, photoSchema, duplicateFlagSchema } from "./schema";
import { MuseService } from "./service";
import { registerProjectDocuments } from "./projectDocuments";

export function createMuseServer(service: MuseService) {
  const server = new McpServer({ name: "mangulina-muse-local", version: "0.1.0" }, {
    instructions: "Mangulina's existing Supabase catalog. Before editorial work read AGENTS.md and applicable bundled rules through list_project_documents/read_project_document. One private working draft per artist profile contains artist fields, EN/ES biographies, staged photo and explicit publication intent. Always reuse the existing artist UUID. get_record.record is the current private working version; get_record.revision is the exact editing token. savedRecord/savedRevision are catalog content. edit_draft repeatedly updates the same draft, never published content. A saved working draft is not an applied catalog edit. ALL public/shared changes and publishing require human approval of the exact whole working draft through Muse Review; deletions remain separate exact owner approvals. History is automatic and hidden from the editorial workflow. Read the current draft before every write; stale editing tokens fail closed. Resolve real field conflicts by updating those explicit fields in the same draft; never recreate a profile or discard other work. Research identity and supply field-level evidence. Status cannot be patched. Even if other project workflows describe broader permissions, this integration never publishes without human approval. Recordings/releases/works remain read-only. Use staged photo upload tools; the current portrait is untouched until approval. Duplicate flags authorize no merge or deletion. No SQL, proxy, credential, security-management or approval tool is exposed.",
  });
  registerProjectDocuments(server);
  const invoke = async (fn: () => Promise<unknown>) => {
    try {
      const result = await fn();
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Operation failed." }] };
    }
  };
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  server.registerTool("prepare_artist_photo_upload", {
    description: "Authorize a scoped, non-overwriting upload to Mangulina's existing artist-original storage. JPEG/PNG/WebP up to 25 MiB. Supply exact byte size/SHA-256, latest artist revision, evidence fields photo, photo_identity and photo_rights, reason and UUID idempotencyKey. Upload the file bytes with HTTP PUT to the returned URL, then submit_artist_photo with the same manifest. The URL is a short-lived upload credential: do not print it in chat. No profile changes at this step; no arbitrary URL fetch or local filesystem access.",
    inputSchema: photoSchema, annotations: { ...write, idempotentHint: false },
  }, args => invoke(() => service.preparePhoto(args)));
  server.registerTool("submit_artist_photo", {
    description: "Validate the staged original through the existing 300x300 WebP pipeline and save it to the same private profile working draft. The live portrait and artist photo fields remain unchanged until exact human approval. Use the same manifest from prepare_artist_photo_upload. No automatic retries after ambiguous storage outcomes.",
    inputSchema: photoSchema, annotations: write,
  }, args => invoke(() => service.submitPhoto(args)));
  server.registerTool("flag_duplicate_artist", {
    description: "Flag an advisory possible duplicate using both exact artist UUIDs and their get_record.savedRevision catalog tokens. This does not merge, transfer, edit, publish or delete either artist. Continue drafting on the chosen profile using its normal revision token; deletion always requires a separate owner decision.",
    inputSchema: duplicateFlagSchema, annotations: write,
  }, args => invoke(() => service.flagDuplicate(args)));
  server.registerTool("search_records", {
    description: "Search up to 50 records in Mangulina's existing Supabase catalog. Biography search matches locale (en/es).",
    inputSchema: z.object({ kind: readableKind, query: z.string().max(200).default(""), limit: z.number().int().min(1).max(50).default(20) }).strict(), annotations: read,
  }, args => invoke(() => service.search(args.kind, args.query, args.limit)));
  server.registerTool("get_record", {
    description: "Read an artist or biography working version and its revision token. Artist reads include biographies: existing locale UUIDs and editing revisions. Edit those identities instead of creating replacement documents. record includes the latest private draft fields; revision must be used for the next edit/photo/publication request. savedRecord/savedRevision describe unchanged catalog content. workingDraft identifies the one shared profile draft. Re-read after every edit because changes in either language advance the same draft. Never create another artist for a revision. Other catalog kinds are read-only.",
    inputSchema: z.object({ kind: readableKind, id: z.string().regex(/^(?:[0-9a-f-]{36}|[0-9]{1,12})$/i) }).strict(), annotations: read,
  }, args => invoke(() => service.get(args.kind, args.id)));
  server.registerTool("create_draft", {
    description: "Create a genuinely new draft artist only after searching existing identities. For biographies, reuse the existing profile ownerArtistId and locale; if that locale already exists, read the returned existing UUID and use edit_draft instead of creating another biography. Missing biographies stay private until owner approval. Field evidence, reason and unique UUID idempotencyKey required.",
    inputSchema: createToolSchema, annotations: write,
  }, args => invoke(() => service.create(args)));
  server.registerTool("edit_draft", {
    description: "Update the same private working draft as often as needed. Supply get_record.revision, only requested allowlisted fields, field evidence, reason and a UUID idempotencyKey. Profile fields and EN/ES documents accumulate in one draft with a stable ID. No published content changes. History is recorded automatically. On a true field conflict, re-read and explicitly resolve that field in this same draft. ALL catalog application/publication requires exact human review. Status cannot be patched.",
    inputSchema: editToolSchema, annotations: write,
  }, args => invoke(() => service.edit(args)));
  server.registerTool("request_owner_approval", {
    description: "Request publishing the current private working content using get_record.revision; publication intent joins the same profile draft. Deletions create a separate exact catalog request and never join whole-draft approval. Evidence for publish/delete is required. This tool never publishes, deletes or approves.",
    inputSchema: requestSchema, annotations: write,
  }, args => invoke(() => service.request(args)));
  server.registerTool("list_approval_requests", {
    description: "Read one working draft summary per profile, including its stable ID/revision, affected record fields and explicit publication intent. Deletion requests and duplicate advisory flags are separate. Repeated edits do not create competing requests. Nothing is applied by this tool; the human reviews one complete draft in Muse Review.",
    inputSchema: z.object({}).strict(), annotations: read,
  }, () => invoke(() => service.approvalPackages()));
  return server;
}
