import { randomUUID } from "node:crypto";
import {
  createSchema, editSchema, requestSchema, photoSchema, duplicateFlagSchema, parsePatch, requireFieldEvidence,
  type Row, type ReadableKind, type WritableKind, type Evidence,
} from "./schema";
import { photoSpecSchema, type MusePhotos, type PhotoSpec } from "./photos";
import { proposalArtistId, reviewProfiles, buildReviewPreview } from "./reviewPresentation";
import { currentProposals, proposalLane, proposalHistory } from "./proposalLifecycle";
import { revision } from "./revision";
import { WorkingDraftService } from "./workingDraftService";

export type Dependencies = Record<string, number | string[]>;
export type Proposal = {
  id: string; kind: WritableKind; recordId: string; action: "create" | "edit" | "publish" | "delete" | "photo" | "duplicate_flag" | "working_draft";
  before: Row; patch: Record<string, unknown>; dependencies: Dependencies;
  reason: string; evidence: Evidence; status: "requested" | "executed" | "rejected" | "superseded";
  createdAt?: string; supersededBy?: string; supersededReason?: string;
};
export type MutationResult = { outcome: "saved" | "approval_required" | "rejected" | "flagged"; record?: Row; revision?: string; proposal?: Proposal; photo?: PhotoSpec; refreshArtists?: string[]; supersededRequestIds?: string[]; workingDraft?: import("./workingDraft").DraftSummary };
export interface MuseTransaction {
  get(kind: ReadableKind, id: string): Promise<Row | null>;
  dependencies(kind: WritableKind, row: Row): Promise<Dependencies>;
  validate(kind: WritableKind, row: Row): Promise<void>;
  create(kind: WritableKind, row: Row): Promise<Row>;
  update(kind: WritableKind, before: Row, patch: Record<string, unknown>): Promise<Row>;
  remove(kind: WritableKind, before: Row): Promise<void>;
  publicArtistSlugs(kind: WritableKind, before: Row, after: Row | undefined): Promise<string[]>;
  proposal(id: string): Promise<Proposal | null>;
  putProposal(proposal: Proposal, ownerId?: string): Promise<void>;
  pendingForProfile(artistId: string): Promise<Proposal[]>;
  workingForProfile(artistId: string): Promise<Proposal | null>;
  findBiography(ownerId: string, locale: string): Promise<Row | null>;
  workingForRecord(kind: WritableKind, id: string): Promise<Proposal | null>;
  saveWorkingDraft(proposal: Proposal): Promise<void>;
  supersede(ids: string[], replacement: string, reason: string): Promise<void>;
  replay(key: string, fingerprint: string): Promise<MutationResult | null>;
  audit(key: string, fingerprint: string, result: MutationResult, before: Row | null, reason: string, evidence: Evidence, ownerId?: string, workingSnapshot?: Proposal): Promise<void>;
}
export interface MuseStore {
  transaction<T>(fn: (tx: MuseTransaction) => Promise<T>): Promise<T>;
  search(kind: ReadableKind, query: string, limit: number): Promise<Row[]>;
  proposals(): Promise<Proposal[]>;
  proposalHistory(artistId: string): Promise<Proposal[]>;
  recentDraftArtists(): Promise<Row[]>;
  reviewContext(ids: string[], includeBiographies?: boolean): Promise<{ artists: Row[]; biographies: Row[] }>;
}

export { revision } from "./revision";
const hasDependencies = (deps: Dependencies) => Object.values(deps).some(n => typeof n === "number" && n > 0);

async function assertDraft(tx: MuseTransaction, kind: WritableKind, row: Row, deps: Dependencies) {
  // Own biography rows are not changed by edits to a draft artist's fields.
  // Published biography CONTENT still fails row.status === draft below.
  const affecting = Object.fromEntries(Object.entries(deps).filter(([key]) => kind !== "artists" || !/^editorial_documents\.owner_artist_id(?:\.|$)/.test(key)));
  if (row.status !== "draft" || hasDependencies(affecting)) return false;
  if (kind === "biographies") {
    const owner = await tx.get("artists", String(row.owner_artist_id));
    return owner?.status === "draft";
  }
  return true;
}

export class MuseService {
  private readonly working: WorkingDraftService | undefined;
  constructor(private readonly store: MuseStore, private readonly photos?: MusePhotos, mode: "working" | "legacy" = "working") {
    if (mode === "working") this.working = new WorkingDraftService(store, photos);
  }

  private async queue(tx: MuseTransaction, proposal: Proposal) {
    proposal.createdAt = new Date().toISOString();
    const prior = (await tx.pendingForProfile(proposalArtistId(proposal))).filter(p => proposalLane(p) === proposalLane(proposal));
    const latest = prior.at(-1);
    if (proposal.action === "edit" && latest && revision(latest.before) === revision(proposal.before)) {
      // Preserve earlier proposed fields only on the same stored revision.
      const incoming = new Set(Object.keys(proposal.patch));
      proposal.patch = parsePatch(proposal.kind, { ...latest.patch, ...proposal.patch });
      proposal.evidence = [...latest.evidence.filter(e => !incoming.has(e.field)), ...proposal.evidence];
      requireFieldEvidence(Object.keys(proposal.patch), proposal.evidence);
      await tx.validate(proposal.kind, { ...proposal.before, ...proposal.patch });
    }
    await tx.putProposal(proposal);
    await tx.supersede(prior.map(p => p.id), proposal.id, "Replaced by the latest proposal for this protected change. Nothing was applied.");
    return prior.map(p => p.id);
  }
  private async retireDraftEdits(tx: MuseTransaction, kind: WritableKind, before: Row, replacement: string) {
    const artistId = kind === "artists" ? before.id : String(before.owner_artist_id);
    const prior = (await tx.pendingForProfile(artistId)).filter(p => p.kind === kind && p.recordId === before.id && p.action === "edit");
    await tx.supersede(prior.map(p => p.id), `draft-save:${replacement}`, "A fresh edit saved this draft in place. Earlier queued edits were not applied; inspect history for their original intent.");
    return prior.map(p => p.id);
  }

  private photoStore() {
    if (!this.photos) throw new Error("Photo storage is unavailable.");
    return this.photos;
  }
  async preparePhoto(input: unknown) {
    if (this.working) return this.working.preparePhoto(input);
    const args = photoSchema.parse(input);
    requireFieldEvidence(["photo", "photo_identity", "photo_rights"], args.evidence);
    await this.store.transaction(async tx => {
      const record = await tx.get("artists", args.id);
      if (!record || revision(record) !== args.expectedRevision) throw new Error("Revision conflict. Re-read the artist before uploading.");
      // A previously submitted idempotency key cannot be repurposed for bytes.
      if (await tx.replay(args.idempotencyKey, revision({ operation: "photo", args }))) throw new Error("This upload has already been submitted. Read the saved receipt; do not upload again.");
    });
    const upload = await this.photoStore().authorize(args);
    return { ...upload, method: "PUT", headers: { "Content-Type": args.mimeType }, maxBytes: 25 * 1024 * 1024,
      next: "Upload the exact file bytes to this scoped URL, then call submit_artist_photo with the same manifest. Do not print the upload URL in chat. No profile photo has changed." };
  }
  async submitPhoto(input: unknown): Promise<MutationResult> {
    if (this.working) return this.working.submitPhoto(input);
    const args = photoSchema.parse(input);
    requireFieldEvidence(["photo", "photo_identity", "photo_rights"], args.evidence);
    const fingerprint = revision({ operation: "photo", args });
    const replay = await this.store.transaction(tx => tx.replay(args.idempotencyKey, fingerprint));
    if (replay) return replay;
    const processed = await this.photoStore().inspect(args);
    const { reason, evidence, ...identity } = args;
    const spec = photoSpecSchema.parse({ ...identity, outputSha256: processed.outputSha256 });
    let mediaAttempted = false;
    try {
      return await this.store.transaction(async tx => {
        const prior = await tx.replay(args.idempotencyKey, fingerprint);
        if (prior) return prior;
        const before = await tx.get("artists", args.id);
        if (!before || revision(before) !== args.expectedRevision) throw new Error("Revision conflict. Re-read the artist and prepare a new photo request.");
        const dependencies = await tx.dependencies("artists", before);
        let result: MutationResult;
        if (await assertDraft(tx, "artists", before, dependencies)) {
          await tx.validate("artists", before);
          mediaAttempted = true;
          await this.photoStore().apply(spec, processed.output);
          const record = await tx.update("artists", before, { has_image: true, image_updated_at: new Date().toISOString() });
          const prior = (await tx.pendingForProfile(args.id)).filter(p => p.recordId === args.id && p.action === "photo");
          await tx.supersede(prior.map(p => p.id), `draft-photo:${args.idempotencyKey}`, "A fresh photo was saved to this draft. Older photo requests were not applied.");
          result = { outcome: "saved", record, revision: revision(record), photo: spec, supersededRequestIds: prior.map(p => p.id) };
        } else {
          const proposal: Proposal = { id: randomUUID(), kind: "artists", recordId: args.id, action: "photo", before, patch: { photo: spec }, dependencies, reason, evidence, status: "requested" };
          const supersededRequestIds = await this.queue(tx, proposal);
          result = { outcome: "approval_required", proposal, supersededRequestIds };
        }
        await tx.audit(args.idempotencyKey, fingerprint, result, before, reason, evidence);
        return result;
      });
    } catch (error) {
      if (mediaAttempted) throw new Error("Photo storage may already have changed, even if database completion failed. Stop and inspect the receipt, portrait and preserved backup before retrying.");
      throw error;
    }
  }
  async photoPreview(id: string, expectedRevision?: string) {
    if (this.working) return this.working.photoPreview(id, expectedRevision);
    const proposal = await this.store.transaction(tx => tx.proposal(id));
    if (!proposal || proposal.action !== "photo" || proposal.status !== "requested") throw new Error("Pending photo request not found.");
    return (await this.photoStore().inspect(photoSpecSchema.parse(proposal.patch.photo))).output;
  }
  async flagDuplicate(input: unknown): Promise<MutationResult> {
    const args = duplicateFlagSchema.parse(input);
    requireFieldEvidence(["duplicate_identity"], args.evidence);
    const fingerprint = revision({ operation: "duplicate_flag", args });
    return this.store.transaction(async tx => {
      const prior = await tx.replay(args.idempotencyKey, fingerprint);
      if (prior) return prior;
      // Stable lock order for the two named records; neither is changed.
      const rows = new Map<string, Row>();
      for (const id of [args.retainedArtistId, args.duplicateArtistId].sort()) {
        const row = await tx.get("artists", id);
        if (!row) throw new Error("Artist record not found.");
        rows.set(id, row);
      }
      const retained = rows.get(args.retainedArtistId)!;
      const duplicate = rows.get(args.duplicateArtistId)!;
      if (revision(retained) !== args.retainedRevision || revision(duplicate) !== args.duplicateRevision) throw new Error("Revision conflict. Re-read both artist records before flagging.");
      const proposal: Proposal = { id: randomUUID(), kind: "artists", recordId: duplicate.id, action: "duplicate_flag", before: duplicate,
        patch: { retainedArtistId: retained.id, retainedRevision: args.retainedRevision, advisory: "Review only. No merge, transfer, publication or deletion is authorized or executed by this flag." },
        dependencies: {}, reason: args.reason, evidence: args.evidence, status: "requested" };
      const supersededRequestIds = await this.queue(tx, proposal);
      const result: MutationResult = { outcome: "flagged", proposal, supersededRequestIds };
      await tx.audit(args.idempotencyKey, fingerprint, result, duplicate, args.reason, args.evidence);
      return result;
    });
  }

  async search(kind: ReadableKind, query = "", limit = 20) {
    if (this.working && (kind === "artists" || kind === "biographies")) {
      const rows = await this.store.search(kind, query, limit);
      return Promise.all(rows.map(row => this.working!.get(kind, row.id)));
    }
    return (await this.store.search(kind, query, limit)).map(record => ({ record, revision: revision(record) }));
  }
  async get(kind: ReadableKind, id: string) {
    if (this.working) return this.working.get(kind, id);
    return this.store.transaction(async tx => {
      const record = await tx.get(kind, id);
      if (!record) throw new Error("Record not found.");
      const artistId = kind === "artists" ? record.id : String(record.owner_artist_id ?? "");
      const pending = artistId ? currentProposals(await tx.pendingForProfile(artistId)).find(p => p.kind === kind && p.recordId === id && p.action === "edit") : undefined;
      const current = pending && revision(pending.before) === revision(record);
      return { record, revision: revision(record), savedRecord: record, savedRevision: revision(record), ...(pending ? { pendingEdit: { id: pending.id, revision: revision(pending), stale: !current, applied: false }, proposedRecord: current ? { ...record, ...pending.patch } : null } : {}) };
    });
  }
  async proposals() { return currentProposals(await this.store.proposals()); }
  async approvalPackages() {
    if (this.working) return this.working.approvalPackages();
    const proposals = await this.proposals();
    const ids = [...new Set(proposals.map(proposalArtistId))].slice(0, 50);
    return ids.map(artistId => { const changes = proposals.filter(p => proposalArtistId(p) === artistId); return { artistId, currentProposal: { revision: revision(changes), changes }, applied: false }; });
  }
  async reviewWorkspace() {
    if (this.working) return this.working.workspace();
    const [proposals, drafts] = await Promise.all([this.proposals(), this.store.recentDraftArtists()]);
    const ids = [...new Set([...drafts.map(row => row.id), ...proposals.map(proposalArtistId)])];
    const context = await this.store.reviewContext(ids, false);
    return { proposals: proposals.map(proposal => ({ proposal, revision: revision(proposal) })), profiles: reviewProfiles(context.artists, drafts, proposals) };
  }
  async reviewPreview(artistId: string, proposalId: string | undefined, locale: "en" | "es") {
    if (this.working) return this.working.preview(artistId, locale);
    const proposals = proposalId ? await this.proposals() : [];
    const proposal = proposalId ? proposals.find(p => p.id === proposalId) : undefined;
    if (proposalId && (!proposal || proposalArtistId(proposal) !== artistId)) throw new Error("The request is no longer available for this profile. Refresh the list.");
    const context = await this.store.reviewContext([artistId]);
    const artist = context.artists.find(row => row.id === artistId);
    if (!artist) throw new Error("Artist not found. Refresh the review list.");
    const target = proposal?.kind === "biographies" && proposal.action !== "create" ? context.biographies.find(row => row.id === proposal.recordId) : artist;
    const stale = Boolean(proposal && (!target || revision(target) !== revision(proposal.before)));
    const history = proposalHistory(await this.store.proposalHistory(artistId));
    return { ...buildReviewPreview(artist, context.biographies, proposal, stale, locale), history };
  }

  async create(input: unknown): Promise<MutationResult> {
    if (this.working) return this.working.create(input);
    const args = createSchema.parse(input);
    const fingerprint = revision({ operation: "create", args });
    return this.store.transaction(async tx => {
      const prior = await tx.replay(args.idempotencyKey, fingerprint);
      if (prior) return prior;
      let row: Row;
      let existingOwner: Row | null = null;
      if (args.kind === "artists") {
        const data = parsePatch("artists", args.data);
        if (!data.name || !data.slug) throw new Error("An evidenced name and unique slug are required for a new artist.");
        requireFieldEvidence([...Object.keys(data), "dominican_origin", "identity_checked"], args.evidence);
        row = { ...data, id: randomUUID(), status: "draft" };
      } else {
        const { ownerArtistId, locale, ...data } = args.data;
        if (typeof ownerArtistId !== "string" || !/^[0-9a-f-]{36}$/i.test(ownerArtistId) || !["en", "es"].includes(String(locale))) throw new Error("A valid ownerArtistId and en/es locale are required.");
        const owner = await tx.get("artists", ownerArtistId);
        if (!owner) throw new Error("Owner artist not found.");
        existingOwner = owner;
        const patch = parsePatch("biographies", data);
        requireFieldEvidence(["document"], args.evidence);
        row = { ...patch, id: randomUUID(), owner_artist_id: ownerArtistId, locale, document_type: "artist_biography", schema_version: 1, status: "draft" };
      }
      await tx.validate(args.kind, row);
      if (existingOwner && existingOwner.status !== "draft") {
        const dependencies = await tx.dependencies("biographies", row);
        const proposal: Proposal = { id: randomUUID(), kind: "biographies", recordId: row.id, action: "create", before: existingOwner, patch: row, dependencies, reason: args.reason, evidence: args.evidence, status: "requested" };
        const supersededRequestIds = await this.queue(tx, proposal);
        const result: MutationResult = { outcome: "approval_required", proposal, supersededRequestIds };
        await tx.audit(args.idempotencyKey, fingerprint, result, existingOwner, args.reason, args.evidence);
        return result;
      }
      const record = await tx.create(args.kind, row);
      const result: MutationResult = { outcome: "saved", record, revision: revision(record) };
      await tx.audit(args.idempotencyKey, fingerprint, result, null, args.reason, args.evidence);
      return result;
    });
  }

  async edit(input: unknown): Promise<MutationResult> {
    if (this.working) return this.working.edit(input);
    const args = editSchema.parse(input);
    const patch = parsePatch(args.kind, args.patch);
    requireFieldEvidence(Object.keys(patch), args.evidence);
    return this.change({ ...args, action: "edit" as const, patch }, revision({ operation: "edit", args }));
  }
  async request(input: unknown): Promise<MutationResult> {
    const args = requestSchema.parse(input);
    if (this.working && args.action === "publish") return this.working.requestPublication(input);
    const fingerprint = revision({ operation: "request", args });
    if (this.working && args.action === "delete") {
      const replay = await this.store.transaction(tx => tx.replay(args.idempotencyKey, fingerprint));
      if (replay) return replay;
      const read = await this.working.get(args.kind, args.id);
      if (args.expectedRevision !== read.revision && args.expectedRevision !== read.savedRevision) throw new Error("Deletion revision conflict. Re-read the record.");
      if (!read.savedRevision) throw new Error("An unsaved working biography is not a catalog record to delete.");
      args.expectedRevision = read.savedRevision;
      args.id = read.record.id;
    }
    requireFieldEvidence([args.action], args.evidence);
    return this.change({ ...args, patch: {} }, fingerprint);
  }
  private async change(args: {
    kind: WritableKind; id: string; expectedRevision: string; action: Proposal["action"];
    patch: Record<string, unknown>; reason: string; evidence: Evidence; idempotencyKey: string;
  }, fingerprint: string): Promise<MutationResult> {
    return this.store.transaction(async tx => {
      const replay = await tx.replay(args.idempotencyKey, fingerprint);
      if (replay) return replay;
      const before = await tx.get(args.kind, args.id);
      if (!before) throw new Error("Record not found.");
      if (revision(before) !== args.expectedRevision) throw new Error("Revision conflict. Re-read the record and reconcile the changes; do not retry automatically.");
      const dependencies = await tx.dependencies(args.kind, before);
      const next = { ...before, ...args.patch };
      await tx.validate(args.kind, next);
      let result: MutationResult;
      if (args.action === "edit" && await assertDraft(tx, args.kind, before, dependencies) && !("slug" in args.patch && args.patch.slug !== before.slug)) {
        const record = await tx.update(args.kind, before, args.patch);
        const supersededRequestIds = await this.retireDraftEdits(tx, args.kind, before, args.idempotencyKey);
        result = { outcome: "saved", record, revision: revision(record), supersededRequestIds };
      } else {
        const proposal: Proposal = { id: randomUUID(), kind: args.kind, recordId: args.id, action: args.action, before, patch: args.patch, dependencies, reason: args.reason, evidence: args.evidence, status: "requested" };
        const supersededRequestIds = await this.queue(tx, proposal);
        result = { outcome: "approval_required", proposal, supersededRequestIds };
      }
      await tx.audit(args.idempotencyKey, fingerprint, result, before, args.reason, args.evidence);
      return result;
    });
  }

  async reviewWorkingDraft(input: unknown, ownerId: string) {
    if (!this.working) throw new Error("Working draft review is unavailable.");
    return this.working.review(input, ownerId);
  }

  // Deliberately absent from the MCP tool surface. The owner-only admin route
  // authenticates independently; a tool argument cannot select this identity.
  async review(id: string, expectedProposalRevision: string, resolution: "approve" | "reject", ownerId: string, expandedScope: boolean) {
    let mediaAttempted = false;
    return this.store.transaction(async tx => {
      const proposal = await tx.proposal(id);
      if (this.working && proposal && !["delete", "duplicate_flag"].includes(proposal.action)) throw new Error("Review the profile working draft instead of an individual request.");
      if (!proposal || proposal.status !== "requested") throw new Error("This request is no longer pending. Reload the review queue.");
      if (!currentProposals(await tx.pendingForProfile(proposalArtistId(proposal))).some(p => p.id === id)) throw new Error("This older request is in history. Review the current proposal instead.");
      if (revision(proposal) !== expectedProposalRevision) throw new Error("The reviewed proposal changed. Reload before deciding.");
      if (proposal.action === "duplicate_flag") {
        // Acknowledge/dismiss a flag only. Never execute a deletion or merge.
        const status = resolution === "approve" ? "executed" as const : "rejected" as const;
        const reviewed = { ...proposal, status };
        await tx.putProposal(reviewed, ownerId);
        await tx.audit(randomUUID(), revision({ id, ownerId, resolution }), { outcome: "flagged", proposal: reviewed }, proposal.before, `Owner ${resolution === "approve" ? "acknowledged" : "dismissed"} duplicate flag: ${proposal.reason}`, proposal.evidence, ownerId);
        return { outcome: "flag_reviewed" as const, refreshArtists: [] as string[] };
      }
      if (resolution === "reject") {
        const rejected = { ...proposal, status: "rejected" as const };
        await tx.putProposal(rejected, ownerId);
        await tx.audit(randomUUID(), revision({ id, ownerId, resolution }), { outcome: "rejected", proposal: rejected }, proposal.before, `Owner rejected: ${proposal.reason}`, proposal.evidence, ownerId);
        return { outcome: "rejected" as const };
      }
      const before = proposal.action === "create"
        ? await tx.get("artists", String(proposal.patch.owner_artist_id))
        : await tx.get(proposal.kind, proposal.recordId);
      if (!before || revision(before) !== revision(proposal.before)) throw new Error("Revision conflict. The record changed after this request; Muse must prepare a new proposal.");
      const dependencies = await tx.dependencies(proposal.kind, proposal.action === "create" ? proposal.patch as Row : before);
      if (revision(dependencies) !== revision(proposal.dependencies)) throw new Error("Dependencies changed after this request. Prepare a new proposal.");
      if (hasDependencies(dependencies) && !expandedScope) throw new Error("Explicit approval of the listed dependent/shared records is required.");
      if (proposal.action === "delete" && proposal.kind === "artists" && (hasDependencies(dependencies) || before.has_image === true)) throw new Error("Artist deletion is blocked by dependencies or stored media. Use the existing admin cleanup workflow.");
      let patch = proposal.action === "publish" ? { status: "published" } : proposal.patch;
      let photoOutput: Awaited<ReturnType<MusePhotos["inspect"]>> | undefined;
      if (proposal.action === "photo") {
        const spec = photoSpecSchema.parse(proposal.patch.photo);
        if (spec.id !== before.id || spec.expectedRevision !== revision(before)) throw new Error("Photo target revision changed. Prepare a new request.");
        photoOutput = await this.photoStore().inspect(spec);
        patch = { has_image: true, image_updated_at: new Date().toISOString() };
      }
      await tx.validate(proposal.kind, { ...before, ...patch });
      if (photoOutput) {
        mediaAttempted = true;
        await this.photoStore().apply(photoSpecSchema.parse(proposal.patch.photo), photoOutput.output);
      }
      let record: Row | undefined;
      if (proposal.action === "create") record = await tx.create(proposal.kind, proposal.patch as Row);
      else if (proposal.action === "delete") await tx.remove(proposal.kind, before);
      else record = await tx.update(proposal.kind, before, patch);
      const refreshArtists = await tx.publicArtistSlugs(proposal.kind, before, record);
      await tx.putProposal({ ...proposal, status: "executed" }, ownerId);
      const result: MutationResult = { outcome: "saved", record, revision: record ? revision(record) : undefined, proposal: { ...proposal, status: "executed" }, refreshArtists };
      await tx.audit(randomUUID(), revision({ id, ownerId, expectedProposalRevision }), result, before, `Owner approved: ${proposal.reason}`, proposal.evidence, ownerId);
      const biographyOwnerArtistId = proposal.kind === "biographies"
        ? String(record?.owner_artist_id ?? before.owner_artist_id) : undefined;
      return { outcome: "executed" as const, record, refreshArtists, photoApplied: proposal.action === "photo", biographyOwnerArtistId };
    }).catch(error => {
      if (mediaAttempted) throw new Error("Owner-approved photo storage may already have changed, even if database completion failed. Stop and inspect the portrait, backup and decision before retrying.");
      throw error;
    });
  }
}
