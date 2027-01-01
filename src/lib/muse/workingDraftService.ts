import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createSchema, editSchema, requestSchema, photoSchema, parsePatch, requireFieldEvidence, type ReadableKind, type WritableKind, type Row, type Evidence } from "./schema";
import type { MuseStore, MuseTransaction, Proposal, MutationResult } from "./service";
import { photoSpecSchema, type MusePhotos } from "./photos";
import { revision } from "./revision";
import { currentProposals } from "./proposalLifecycle";
import { proposalArtistId, buildReviewPreview } from "./reviewPresentation";
import { dataOf, emptyDraft, fieldConflicts, same, sharedScope, summary, type DraftChange, type DraftConflict } from "./workingDraft";

export const workingReviewSchema = z.object({
  mode: z.literal("working_draft"), artistId: z.uuid(), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  reviewRevision: z.string().regex(/^[a-f0-9]{64}$/), action: z.enum(["approve", "discard"]), expandedScope: z.boolean(),
  publishProfile: z.boolean().default(false),
}).strict();
type Manifest = { reason: string; evidence: Evidence; idempotencyKey: string };

export class WorkingDraftService {
  constructor(private readonly store: MuseStore, private readonly photos?: MusePhotos) {}

  private async rows(tx: MuseTransaction, artistId: string) {
    const artist = await tx.get("artists", artistId);
    if (!artist) throw new Error("Artist not found.");
    const biographies: Row[] = [];
    for (const locale of ["en", "es"]) {
      const row = await tx.findBiography(artistId, locale);
      if (row) biographies.push(row);
    }
    return { artist, biographies };
  }

  private fromRows(artist: Row, pending: Proposal[], previous?: Proposal | null): Proposal | undefined {
    const saved = pending.find(p => p.action === "working_draft") ?? previous;
    if (saved?.status === "requested") { dataOf(saved); return structuredClone(saved); }
    const legacy = currentProposals(pending).filter(p => !["working_draft", "delete", "duplicate_flag"].includes(p.action));
    if (!legacy.length) return undefined;
    const draft = emptyDraft(artist, saved ?? undefined);
    draft.createdAt = saved?.createdAt ?? legacy[0].createdAt ?? "legacy";
    draft.before = legacy.find(p => p.kind === "artists")?.before ?? { id: artist.id, status: artist.status };
    const data = dataOf(draft);
    for (const p of legacy) {
      data.legacyIds.push(p.id);
      if (p.action === "photo") {
        data.photo = { spec: photoSpecSchema.parse(p.patch.photo), before: p.before, evidence: p.evidence, reason: p.reason, legacyPhotoId: p.id };
        continue;
      }
      let change = data.changes.find(c => c.kind === p.kind && c.recordId === p.recordId);
      if (!change) {
        change = { kind: p.kind, recordId: p.recordId, before: p.action === "create" ? null : p.before, patch: {}, publish: false,
          dependencies: p.dependencies, evidence: [], reason: p.reason };
        data.changes.push(change);
      }
      if (p.action === "publish") change.publish = true;
      else change.patch = { ...change.patch, ...p.patch };
      change.evidence = [...change.evidence, ...p.evidence];
      change.reason = p.reason;
    }
    if (data.changes.length > 3) throw new Error("This profile has conflicting legacy biography identities. Resolve the record identities before editing.");
    draft.evidence = legacy.flatMap(p => p.evidence);
    return draft;
  }

  private async load(tx: MuseTransaction, artist: Row) {
    return this.fromRows(artist, await tx.pendingForProfile(artist.id), await tx.workingForProfile(artist.id));
  }
  private async fresh(tx: MuseTransaction, artist: Row) {
    return await this.load(tx, artist) ?? emptyDraft(artist, await tx.workingForProfile(artist.id) ?? undefined);
  }
  private recordRevision(row: Row, draft?: Proposal) {
    return draft ? revision({ workingDraft: revision(draft), recordId: row.id, saved: revision(row) }) : revision(row);
  }
  private projected(row: Row, draft?: Proposal) {
    const change = draft && dataOf(draft).changes.find(c => c.recordId === row.id);
    return change ? { ...row, ...change.patch } : row;
  }
  private async locate(tx: MuseTransaction, kind: WritableKind, id: string) {
    const saved = await tx.get(kind, id);
    if (saved) {
      const artist = kind === "artists" ? saved : await tx.get("artists", String(saved.owner_artist_id));
      if (!artist) throw new Error("Owner artist not found.");
      return { artist, row: saved, draft: await this.load(tx, artist), virtual: false };
    }
    if (kind === "biographies") {
      const stored = await tx.workingForRecord(kind, id);
      const canonicalId = stored && dataOf(stored).resolvedIds?.[id];
      if (stored && canonicalId) {
        const row = await tx.get("biographies", canonicalId);
        const artist = await tx.get("artists", stored.recordId);
        if (row && artist && row.owner_artist_id === artist.id) return { artist, row, draft: await this.load(tx, artist), virtual: false };
      }
      const change = stored && dataOf(stored).changes.find(c => c.recordId === id && !c.before);
      if (stored && change) {
        const artist = await tx.get("artists", stored.recordId);
        if (artist) return { artist, row: change.patch as Row, draft: stored, virtual: true };
      }
    }
    throw new Error("Record not found.");
  }

  async get(kind: ReadableKind, id: string) {
    return this.store.transaction(async tx => {
      if (kind !== "artists" && kind !== "biographies") {
        const record = await tx.get(kind, id);
        if (!record) throw new Error("Record not found.");
        return { record, revision: revision(record), savedRevision: revision(record), savedRecord: record };
      }
      const { row, draft, virtual } = await this.locate(tx, kind, id);
      const record = this.projected(row, draft);
      const change = draft && dataOf(draft).changes.find(c => c.recordId === id);
      // Return canonical locale identities so Muse can edit existing documents.
      const biographies: Array<{ id: string; locale: unknown; status: unknown; revision: string; savedRevision: string | null }> | undefined = kind === "artists"
        ? (await this.rows(tx, row.id)).biographies.map(b => ({ id: b.id, locale: b.locale, status: b.status, revision: this.recordRevision(b, draft), savedRevision: revision(b) })) : undefined;
      if (biographies && draft) for (const entry of dataOf(draft).changes) {
        if (entry.kind === "biographies" && !entry.before && !biographies.some(b => b.locale === entry.patch.locale)) {
          biographies.push({ id: entry.recordId, locale: entry.patch.locale, status: "draft", revision: this.recordRevision(entry.patch as Row, draft), savedRevision: null });
        }
      }
      return { record, revision: this.recordRevision(row, draft), savedRecord: virtual ? null : row, savedRevision: virtual ? null : revision(row),
        biographies,
        workingDraft: draft ? summary(draft) : undefined,
        pendingEdit: draft && change ? { id: draft.id, revision: revision(draft), stale: fieldConflicts(change, virtual ? null : row).length > 0, applied: false } : undefined,
        proposedRecord: draft ? record : undefined };
    });
  }

  private async save(tx: MuseTransaction, draft: Proposal, manifest: Manifest, fingerprint: string, row?: Row) {
    const data = dataOf(draft);
    data.version++;
    if (data.photo) delete data.photo.legacyPhotoId;
    draft.reason = manifest.reason;
    draft.evidence = [...data.changes.flatMap(c => c.evidence), ...(data.photo?.evidence ?? [])];
    // Persist one mutable private snapshot; every earlier snapshot remains in the
    // existing append-only audit, never a second editable candidate.
    await tx.saveWorkingDraft(draft);
    await tx.supersede(data.legacyIds, draft.id, "Continued in the profile's single working draft. No catalog changes applied.");
    const record = row ? this.projected(row, draft) : undefined;
    const result: MutationResult = { outcome: "saved", record, revision: row ? this.recordRevision(row, draft) : undefined, workingDraft: summary(draft) };
    await tx.audit(manifest.idempotencyKey, fingerprint, result, null, manifest.reason, manifest.evidence, undefined, structuredClone(draft));
    return result;
  }

  async edit(input: unknown): Promise<MutationResult> {
    const args = editSchema.parse(input);
    const patch = parsePatch(args.kind, args.patch);
    requireFieldEvidence(Object.keys(patch), args.evidence);
    const fingerprint = revision({ operation: "working_edit", args });
    return this.store.transaction(async tx => {
      const replay = await tx.replay(args.idempotencyKey, fingerprint);
      if (replay) return replay;
      const { artist, row, draft: existing, virtual } = await this.locate(tx, args.kind, args.id);
      if (args.expectedRevision !== this.recordRevision(row, existing)) throw new Error("Working draft revision conflict. Read the current draft and reconcile your edit.");
      const draft = existing ?? await this.fresh(tx, artist);
      const data = dataOf(draft);
      let change = data.changes.find(c => c.kind === args.kind && c.recordId === row.id);
      if (!change) {
        change = { kind: args.kind, recordId: row.id, before: row, patch: {}, publish: false,
          dependencies: await tx.dependencies(args.kind, row), evidence: [], reason: args.reason };
        data.changes.push(change);
      }
      // A fresh explicitly supplied field resolves only that field's conflict.
      // Other work and other conflicts remain intact in the same draft.
      if (change.before && !virtual) for (const key of Object.keys(patch)) change.before[key] = row[key];
      const keys = new Set(Object.keys(patch));
      change.patch = { ...change.patch, ...patch };
      change.evidence = [...change.evidence.filter(e => !keys.has(e.field)), ...args.evidence];
      change.reason = args.reason;
      await tx.validate(args.kind, { ...row, ...change.patch });
      return this.save(tx, draft, args, fingerprint, row);
    });
  }

  async create(input: unknown): Promise<MutationResult> {
    const args = createSchema.parse(input);
    const fingerprint = revision({ operation: "working_create", args });
    return this.store.transaction(async tx => {
      const replay = await tx.replay(args.idempotencyKey, fingerprint);
      if (replay) return replay;
      if (args.kind === "artists") {
        const data = parsePatch("artists", args.data);
        requireFieldEvidence([...Object.keys(data), "dominican_origin", "identity_checked"], args.evidence);
        const row: Row = { ...data, id: randomUUID(), status: "draft" };
        await tx.validate("artists", row);
        const record = await tx.create("artists", row);
        const result: MutationResult = { outcome: "saved", record, revision: revision(record) };
        await tx.audit(args.idempotencyKey, fingerprint, result, null, args.reason, args.evidence);
        return result;
      }
      requireFieldEvidence(["document"], args.evidence);
      const { artist } = await this.rows(tx, args.data.ownerArtistId);
      const draft = await this.fresh(tx, artist);
      const data = dataOf(draft);
      const saved = await tx.findBiography(artist.id, args.data.locale);
      const existing = data.changes.find(c => c.kind === "biographies" && (c.before?.locale ?? c.patch.locale) === args.data.locale);
      if (existing || saved) throw new Error(`Biography already exists for ${args.data.locale}: ${saved?.id ?? existing!.recordId}. Read that UUID and keep editing the same working draft.`);
      const document = parsePatch("biographies", { document: args.data.document }).document;
      const id = randomUUID();
      const patch = { id, owner_artist_id: artist.id, locale: args.data.locale, document_type: "artist_biography", schema_version: 1, status: "draft", document };
      const change: DraftChange = { kind: "biographies", recordId: id, before: null, patch, publish: false,
        dependencies: {}, evidence: args.evidence, reason: args.reason };
      data.changes.push(change);
      await tx.validate("biographies", patch);
      return this.save(tx, draft, args, fingerprint, patch);
    });
  }

  async requestPublication(input: unknown): Promise<MutationResult> {
    const args = requestSchema.parse(input);
    requireFieldEvidence(["publish"], args.evidence);
    const fingerprint = revision({ operation: "working_publication", args });
    return this.store.transaction(async tx => {
      const replay = await tx.replay(args.idempotencyKey, fingerprint);
      if (replay) return replay;
      const { artist, row, draft: existing, virtual } = await this.locate(tx, args.kind, args.id);
      if (args.expectedRevision !== this.recordRevision(row, existing)) throw new Error("Working draft revision conflict. Re-read before requesting publication.");
      if (!["draft", "published"].includes(String(row.status))) throw new Error("This publication state requires separate editorial review.");
      const draft = existing ?? await this.fresh(tx, artist);
      const data = dataOf(draft);
      let change = data.changes.find(c => c.recordId === row.id);
      if (!change) {
        change = { kind: args.kind, recordId: row.id, before: virtual ? null : row, patch: {}, publish: true, dependencies: {}, evidence: args.evidence, reason: args.reason };
        data.changes.push(change);
      }
      change.publish = true;
      change.evidence = [...change.evidence.filter(e => e.field !== "publish"), ...args.evidence];
      return this.save(tx, draft, args, fingerprint, row);
    });
  }

  async preparePhoto(input: unknown) {
    const args = photoSchema.parse(input);
    requireFieldEvidence(["photo", "photo_identity", "photo_rights"], args.evidence);
    const record = await this.get("artists", args.id);
    if (record.revision !== args.expectedRevision) throw new Error("Working draft revision conflict. Re-read before uploading.");
    if (!this.photos) throw new Error("Photo storage is unavailable.");
    const fingerprint = revision({ operation: "working_photo", args });
    if (await this.store.transaction(tx => tx.replay(args.idempotencyKey, fingerprint))) throw new Error("This photo was already submitted; read the existing receipt.");
    return { ...await this.photos.authorize(args), method: "PUT", headers: { "Content-Type": args.mimeType }, maxBytes: 25 * 1024 * 1024,
      next: "Upload these exact bytes, then submit_artist_photo. The current public portrait remains unchanged until owner approval." };
  }
  async submitPhoto(input: unknown): Promise<MutationResult> {
    const args = photoSchema.parse(input);
    requireFieldEvidence(["photo", "photo_identity", "photo_rights"], args.evidence);
    const fingerprint = revision({ operation: "working_photo", args });
    const replay = await this.store.transaction(tx => tx.replay(args.idempotencyKey, fingerprint));
    if (replay) return replay;
    if (!this.photos) throw new Error("Photo storage is unavailable.");
    const processed = await this.photos.inspect(args);
    const { reason, evidence, ...identity } = args;
    const spec = photoSpecSchema.parse({ ...identity, outputSha256: processed.outputSha256 });
    return this.store.transaction(async tx => {
      const replay = await tx.replay(args.idempotencyKey, fingerprint);
      if (replay) return replay;
      const { artist, row, draft: existing } = await this.locate(tx, "artists", args.id);
      if (args.expectedRevision !== this.recordRevision(row, existing)) throw new Error("Working draft revision conflict. Re-read before submitting the photo.");
      const draft = existing ?? await this.fresh(tx, artist);
      dataOf(draft).photo = { spec, before: row, reason, evidence };
      return this.save(tx, draft, args, fingerprint, row);
    });
  }
  async photoPreview(id: string, expectedRevision?: string) {
    const draft = await this.store.transaction(tx => tx.proposal(id));
    if (!draft || draft.status !== "requested") throw new Error("Working photo draft not found.");
    if (expectedRevision && revision(draft) !== expectedRevision) throw new Error("Working draft changed; refresh the preview.");
    if (draft.action === "photo" && this.photos) return (await this.photos.inspect(photoSpecSchema.parse(draft.patch.photo))).output;
    const photo = dataOf(draft).photo;
    if (!photo || !this.photos) throw new Error("Working photo is unavailable.");
    return (await this.photos.inspect(photo.spec)).output;
  }

  private async context(tx: MuseTransaction, artistId: string) {
    const { artist, biographies } = await this.rows(tx, artistId);
    const draft = await this.load(tx, artist);
    const conflicts: DraftConflict[] = [];
    const shared: Record<string, unknown> = {};
    const targets: Array<{ change: DraftChange; current: Row | null }> = [];
    if (draft) {
      for (const change of dataOf(draft).changes) {
        const current = change.kind === "artists" ? artist : biographies.find(b => b.id === change.recordId) ?? null;
        conflicts.push(...fieldConflicts(change, current));
        if (!change.before && biographies.some(b => b.locale === change.patch.locale)) conflicts.push({ kind: change.kind, recordId: change.recordId, field: "biography_locale_already_exists" });
        targets.push({ change, current });
        if (change.kind === "artists") shared.artist = sharedScope(await tx.dependencies("artists", artist));
      }
      if (dataOf(draft).photo) {
        const photo = dataOf(draft).photo!;
        for (const field of ["has_image", "image_updated_at"]) if (!same(photo.before[field], artist[field])) conflicts.push({ kind: "artists", recordId: artist.id, field });
        shared.artist = sharedScope(await tx.dependencies("artists", artist));
      }
      if (!["draft", "published"].includes(String(artist.status))) conflicts.push({ kind: "artists", recordId: artist.id, field: "status" });
    }
    // The ticket binds the reviewed draft and current relevant fields/scope.
    // Analytics/unrelated fields cannot invalidate a biography approval.
    if (draft && artist.status === "draft" && !shared.artist) shared.artist = sharedScope(await tx.dependencies("artists", artist));
    const reviewRevision = revision({ biographies: biographies.map(b => ({ id: b.id, locale: b.locale, status: b.status, document: b.document })), draft: draft ? revision(draft) : null, status: artist.status, shared,
      targets: targets.map(({ change, current }) => ({ id: change.recordId, status: current?.status,
        fields: Object.fromEntries(Object.keys(change.patch).map(key => [key, current?.[key]])) })),
      photo: draft && dataOf(draft).photo ? [artist.has_image, artist.image_updated_at] : null });
    const needsExpandedScope = Object.values(shared).some(value => Object.values(value as Record<string, unknown>).some(n => typeof n === "number" && n > 0));
    return { artist, biographies, draft, conflicts, reviewRevision, needsExpandedScope, targets, shared };
  }

  async workspace() {
    const [pending, drafts] = await Promise.all([this.store.proposals(), this.store.recentDraftArtists()]);
    const ids = [...new Set([...drafts.map(a => a.id), ...pending.map(proposalArtistId)])];
    const { artists } = await this.store.reviewContext(ids, false);
    return { profiles: artists.map(artist => {
      const rows = pending.filter(p => proposalArtistId(p) === artist.id);
      const draft = this.fromRows(artist, rows);
      return { id: artist.id, name: String(this.projected(artist, draft).name ?? artist.id), status: String(artist.status), hasWorkingDraft: Boolean(draft),
        draftRevision: draft ? revision(draft) : null, requestIds: draft ? [draft.id] : [], recentDraft: drafts.some(a => a.id === artist.id),
        separateRequests: currentProposals(rows).filter(p => ["delete", "duplicate_flag"].includes(p.action)).map(proposal => ({ proposal, revision: revision(proposal) })) };
    }).sort((a, b) => Number(b.hasWorkingDraft) - Number(a.hasWorkingDraft) || a.name.localeCompare(b.name)) };
  }
  async approvalPackages() {
    const pending = await this.store.proposals();
    const ids = [...new Set(pending.map(proposalArtistId))].slice(0, 50);
    const { artists } = await this.store.reviewContext(ids, false);
    return artists.map(artist => {
      const rows = pending.filter(p => proposalArtistId(p) === artist.id);
      const draft = this.fromRows(artist, rows);
      return { artistId: artist.id, currentProposal: { revision: draft ? revision(draft) : revision([]), changes: draft ? dataOf(draft).changes : [] }, workingDraft: draft ? summary(draft) : null,
        changes: draft ? dataOf(draft).changes.map(c => ({ kind: c.kind, recordId: c.recordId, fields: Object.keys(c.patch), publicationRequested: c.publish })) : [],
        photoPending: Boolean(draft && dataOf(draft).photo),
        separateRequests: currentProposals(rows).filter(p => ["delete", "duplicate_flag"].includes(p.action)), applied: false };
    });
  }
  async preview(artistId: string, locale: "en" | "es") {
    return this.store.transaction(async tx => {
      const ctx = await this.context(tx, artistId);
      let artist = ctx.artist;
      let biographies = ctx.biographies;
      if (ctx.draft) for (const { change, current } of ctx.targets) {
        const projected = { ...(current ?? {}), ...change.patch, ...(change.publish || ctx.artist.status === "published" && change.kind === "biographies" ? { status: "published" } : {}) } as Row;
        if (change.kind === "artists") artist = projected;
        else biographies = [...biographies.filter(b => b.id !== change.recordId), projected];
      }
      const preview = buildReviewPreview(artist, biographies, undefined, false, locale);
      return { ...preview, photoProposalId: ctx.draft && dataOf(ctx.draft).photo ? dataOf(ctx.draft).photo!.legacyPhotoId ?? ctx.draft.id : null,
        photoRevision: ctx.draft && !dataOf(ctx.draft).photo?.legacyPhotoId ? revision(ctx.draft) : undefined,
        workingDraft: ctx.draft ? summary(ctx.draft) : null,
        conflicts: ctx.conflicts, reviewRevision: ctx.reviewRevision, needsExpandedScope: ctx.needsExpandedScope,
        publicationRequested: Boolean(ctx.draft && dataOf(ctx.draft).changes.some(c => c.publish || ctx.artist.status === "published" && c.kind === "biographies" && c.before?.status !== "published")),
        changedFields: ctx.draft ? dataOf(ctx.draft).changes.map(c => ({ kind: c.kind, locale: c.before?.locale ?? c.patch.locale, fields: Object.keys(c.patch), publicationRequested: c.publish })) : [],
        relatedEffects: Object.entries((ctx.shared.artist ?? {}) as Record<string, unknown>).filter(([, n]) => typeof n === "number" && n > 0).map(([key, count]) => ({
          name: key.split(".")[0].replaceAll("_", " "), count: Number(count), records: (((ctx.shared.artist ?? {}) as Record<string, unknown>)[`${key}.records`] ?? []) as string[] })),
        evidence: ctx.draft?.evidence ?? [], savedStatus: ctx.artist.status };
    });
  }

  async review(input: unknown, ownerId: string) {
    const args = workingReviewSchema.parse(input);
    let mediaAttempted = false;
    try {
      return await this.store.transaction(async tx => {
        const ctx = await this.context(tx, args.artistId);
        const draft = ctx.draft;
        if (!draft || revision(draft) !== args.expectedRevision) throw new Error("Working draft revision conflict. Refresh to review the latest saved draft; your work is preserved.");
        if (args.action === "discard") {
          await tx.supersede(dataOf(draft).legacyIds, draft.id, "Owner discarded the profile working changes.");
          await tx.saveWorkingDraft(draft);
          await tx.putProposal({ ...draft, status: "rejected" }, ownerId);
          await tx.audit(randomUUID(), revision(args), { outcome: "rejected", proposal: { ...draft, status: "rejected" } }, null, "Owner discarded working draft", draft.evidence, ownerId);
          return { outcome: "rejected" as const, refreshArtists: [] as string[], photoApplied: false, biographyOwnerArtistId: undefined as string | undefined };
        }
        if (ctx.conflicts.length) throw new Error(`Working draft conflict: ${ctx.conflicts.map(c => c.field).join(", ")}. Resolve those fields in this same draft; no changes were applied.`);
        if (ctx.reviewRevision !== args.reviewRevision) throw new Error("The reviewed fields or related scope changed. Refresh the preview; the working draft is preserved.");
        if (ctx.needsExpandedScope && !args.expandedScope) throw new Error("Explicit approval of affected shared records is required.");
        if (args.publishProfile && !["draft", "published"].includes(String(ctx.artist.status))) throw new Error("This profile cannot be published through this workflow.");
        const refresh = new Set<string>();
        let biographyOwnerArtistId: string | undefined;
        // Validate every target before any write or public media replacement.
        for (const { change, current } of ctx.targets) await tx.validate(change.kind, { ...(current ?? {}), ...change.patch } as Row);
        const photo = dataOf(draft).photo;
        const processed = photo ? await this.photos?.inspect(photo.spec) : undefined;
        if (photo && !processed) throw new Error("Staged photo is unavailable. The working draft is preserved.");
        for (const { change, current } of ctx.targets) {
          const publish = change.publish || args.publishProfile || ctx.artist.status === "published" && change.kind === "biographies";
          const patch = { ...change.patch, ...(publish ? { status: "published" } : {}) };
          const effective = current ? Object.fromEntries(Object.entries(patch).filter(([key, value]) => !same(current[key], value))) : patch;
          const record = current ? Object.keys(effective).length ? await tx.update(change.kind, current, effective) : current : await tx.create(change.kind, { ...patch, id: change.recordId, status: "draft" } as Row);
          if (!current) {
            const data = dataOf(draft);
            data.resolvedIds = { ...data.resolvedIds, [change.recordId]: record.id };
          }
          const saved = !current && publish ? await tx.update(change.kind, record, { status: "published" }) : record;
          for (const slug of await tx.publicArtistSlugs(change.kind, current ?? saved, saved)) refresh.add(slug);
          if (change.kind === "biographies") biographyOwnerArtistId = ctx.artist.id;
        }
        if (args.publishProfile) for (const biography of ctx.biographies) {
          if (!ctx.targets.some(t => t.change.recordId === biography.id) && biography.status !== "published") {
            if (biography.status !== "draft") throw new Error("A biography publication state needs separate review.");
            await tx.validate("biographies", biography);
            const record = await tx.update("biographies", biography, { status: "published" });
            for (const slug of await tx.publicArtistSlugs("biographies", biography, record)) refresh.add(slug);
            biographyOwnerArtistId = ctx.artist.id;
          }
        }
        if (args.publishProfile && ctx.artist.status !== "published" && !ctx.targets.some(t => t.change.kind === "artists")) {
          const current = await tx.get("artists", ctx.artist.id);
          if (!current) throw new Error("Artist missing.");
          const record = await tx.update("artists", current, { status: "published" });
          for (const slug of await tx.publicArtistSlugs("artists", current, record)) refresh.add(slug);
        }
        if (photo && processed) {
          mediaAttempted = true;
          await this.photos!.apply(photo.spec, processed.output);
          const current = await tx.get("artists", ctx.artist.id);
          if (!current) throw new Error("Artist missing.");
          const record = await tx.update("artists", current, { has_image: true, image_updated_at: new Date().toISOString() });
          for (const slug of await tx.publicArtistSlugs("artists", current, record)) refresh.add(slug);
        }
        await tx.saveWorkingDraft(draft);
        await tx.supersede(dataOf(draft).legacyIds, draft.id, "Owner reviewed the exact consolidated working draft.");
        const executed = { ...draft, status: "executed" as const };
        await tx.putProposal(executed, ownerId);
        await tx.audit(randomUUID(), revision(args), { outcome: "saved", proposal: executed }, null, "Owner approved profile working draft", draft.evidence, ownerId);
        // Combined profile/photo approvals use the existing artist refresh path;
        // biography-only approvals retain their narrower page refresh.
        if ((await tx.get("artists", ctx.artist.id))?.status !== "published" || photo || args.publishProfile || ctx.targets.some(t => t.change.kind === "artists")) biographyOwnerArtistId = undefined;
        return { outcome: "executed" as const, refreshArtists: [...refresh], photoApplied: Boolean(photo), biographyOwnerArtistId };
      });
    } catch (error) {
      if (mediaAttempted) throw new Error("Photo storage may already have changed. Stop and inspect the portrait, backup and working draft before retrying.");
      throw error;
    }
  }
}
