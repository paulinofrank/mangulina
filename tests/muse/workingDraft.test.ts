import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { MuseService, revision } from "../../src/lib/muse/service";
import { WorkingDraftService } from "../../src/lib/muse/workingDraftService";
import { dataOf } from "../../src/lib/muse/workingDraft";
import type { MusePhotos } from "../../src/lib/muse/photos";
import { artistId, bioId, ownerId, fixture, manifest, seedBiography, document } from "./fixtureStore";

const prose = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const esId = "4d195fde-4444-4444-8444-444444444444";
function setup(status = "published", biographyStatus = "published") {
  const store = fixture(status);
  seedBiography(store, biographyStatus);
  store.seed("biographies", { ...store.read("biographies", bioId)!, id: esId, locale: "es" });
  const service = new MuseService(store);
  const engine = new WorkingDraftService(store);
  return { store, service, engine };
}
async function edit(service: MuseService, kind: "artists" | "biographies", id: string, patch: Record<string, unknown>) {
  const read = await service.get(kind, id);
  return service.edit({ kind, id, expectedRevision: read.revision, patch, ...manifest(...Object.keys(patch)) });
}
async function approval(engine: WorkingDraftService, extra: Record<string, unknown> = {}) {
  const preview = await engine.preview(artistId, "en");
  return { mode: "working_draft", artistId, expectedRevision: preview.workingDraft!.revision, reviewRevision: preview.reviewRevision,
    action: "approve", expandedScope: true, publishProfile: false, ...extra };
}

test("artist reads expose biography identities and editing tokens without duplicate creation", async () => {
  const { store, service } = setup();
  const before = structuredClone(store.state.records);
  const artist = await service.get("artists", artistId);
  assert.ok("biographies" in artist);
  assert.deepEqual(artist.biographies?.map(b => b.id).sort(), [bioId, esId].sort());
  const english = artist.biographies!.find(b => b.locale === "en")!;
  await service.edit({ kind: "biographies", id: english.id, expectedRevision: english.revision,
    patch: { document: prose("Updated existing biography") }, ...manifest("document") });
  assert.deepEqual(store.state.records, before);
  await assert.rejects(service.create({ kind:"biographies", data:{ ownerArtistId:artistId,locale:"en",document }, ...manifest("document") }), /Biography already exists/);
});

test("repeated profile/EN/ES edits share one stable draft; public records and history are not competing requests", async () => {
  const { store, service, engine } = setup();
  const before = structuredClone(store.state.records);
  const first = await edit(service, "artists", artistId, { stage_name: "Working stage name" });
  await edit(service, "biographies", bioId, { document: prose("First English pass") });
  await edit(service, "biographies", esId, { document: prose("Spanish pass") });
  const latest = await edit(service, "biographies", bioId, { document: prose("Latest English pass") });
  assert.equal(first.workingDraft?.id, latest.workingDraft?.id);
  assert.equal(Object.keys(store.state.proposals).length, 1);
  assert.equal(store.state.audits.length, 4);
  assert.equal(dataOf(store.state.audits[0].workingSnapshot!).version, first.workingDraft!.version);
  assert.equal(dataOf(store.state.audits[0].workingSnapshot!).changes.length, 1);
  assert.equal(store.state.audits[0].result.workingDraft?.version, first.workingDraft?.version);
  assert.deepEqual(store.state.records, before);
  const current = await service.get("biographies", bioId);
  assert.deepEqual(current.record.document, prose("Latest English pass"));
  assert.deepEqual(current.savedRecord?.document, document);
  const en = await engine.preview(artistId, "en"), es = await engine.preview(artistId, "es");
  assert.equal(en.artist.stage_name, "Working stage name");
  assert.deepEqual(en.biography.document?.document, prose("Latest English pass"));
  assert.deepEqual(es.biography.document?.document, prose("Spanish pass"));
  assert.equal("history" in en, false);
  assert.equal((await engine.workspace()).profiles[0].hasWorkingDraft, true);
});

test("one exact owner approval applies both biographies atomically while preserving publication, genres and photo", async () => {
  const { store, service, engine } = setup();
  store.seed("artists", { ...store.read("artists", artistId)!, primary_genre: "bachata", genres: [], has_image: true, image_updated_at: "fixture-photo" });
  const artist = store.read("artists", artistId);
  await edit(service, "biographies", bioId, { document: prose("EN approved") });
  await edit(service, "biographies", esId, { document: prose("ES approved") });
  await engine.review(await approval(engine), ownerId);
  assert.deepEqual(store.read("artists", artistId), artist);
  assert.deepEqual(store.read("biographies", bioId)?.document, prose("EN approved"));
  assert.deepEqual(store.read("biographies", esId)?.document, prose("ES approved"));
  assert.equal(store.read("biographies", bioId)?.status, "published");
  assert.equal(store.read("biographies", esId)?.status, "published");
  assert.equal((await engine.approvalPackages()).length, 0);
  const id = Object.keys(store.state.proposals)[0];
  await edit(service, "artists", artistId, { stage_name: "Another working pass" });
  assert.equal(Object.keys(store.state.proposals).length, 1);
  assert.equal(Object.keys(store.state.proposals)[0], id);
  assert.equal(store.read("artists", artistId)?.stage_name, undefined);
});

test("no-op profile fields skip catalog writes and combined approvals retain artist refresh scope", async () => {
  const { store, service, engine } = setup();
  const before = structuredClone(store.read("artists", artistId)!);
  const update = store.transaction.bind(store);
  let artistWrites = 0;
  store.transaction = async work => update(async tx => {
    const original = tx.update.bind(tx);
    tx.update = async (kind, row, patch) => { if (kind === "artists") artistWrites++; return original(kind, row, patch); };
    return work(tx);
  });
  await edit(service, "artists", artistId, { name: before.name });
  await edit(service, "biographies", bioId, { document: prose("Combined approved biography") });
  const result = await engine.review(await approval(engine), ownerId);
  assert.equal(artistWrites, 0);
  assert.deepEqual(store.read("artists", artistId), before);
  assert.equal(result.biographyOwnerArtistId, undefined);
  assert.ok(result.refreshArtists.length > 0);
});

test("new draft artists and missing biographies have stable identities and never publish on a Muse save", async () => {
  const store = fixture("draft"), service = new MuseService(store), engine = new WorkingDraftService(store);
  const first = await service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "en", document }, ...manifest("document") });
  await assert.rejects(service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "en", document: prose("Second pass") }, ...manifest("document") }), /Biography already exists/);
  assert.equal(store.read("biographies", first.record!.id), null);
  await edit(service, "biographies", first.record!.id, { document: prose("Third pass") });
  await service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "es", document }, ...manifest("document") });
  assert.equal(dataOf(Object.values(store.state.proposals)[0]).changes.length, 2);
  await engine.review(await approval(engine), ownerId);
  assert.equal(store.read("artists", artistId)?.status, "draft");
  assert.equal(store.read("biographies", first.record!.id)?.status, "draft");
  const en = await service.get("biographies", first.record!.id);
  await service.request({ kind: "biographies", id: en.record.id, action: "publish", expectedRevision: en.revision, ...manifest("publish") });
  assert.equal(store.read("biographies", en.record.id)?.status, "draft");
  await engine.review(await approval(engine, { publishProfile: true }), ownerId);
  assert.equal(store.read("artists", artistId)?.status, "published");
  assert.equal(store.read("biographies", en.record.id)?.status, "published");
  assert.ok(Object.entries(store.state.records).filter(([key]) => key.startsWith("biographies:")).every(([, row]) => row.status === "published"));
});

test("unrelated saved changes and analytics do not invalidate drafts; true field conflicts preserve all work", async () => {
  const { store, service, engine } = setup();
  await edit(service, "artists", artistId, { stage_name: "Muse stage", first_name: "Working first" });
  const ticket = await approval(engine);
  store.seed("artists", { ...store.read("artists", artistId)!, views: 50, updated_at: "later", last_name: "Human correction" });
  await engine.review(ticket, ownerId);
  assert.equal(store.read("artists", artistId)?.last_name, "Human correction");
  assert.equal(store.read("artists", artistId)?.views, 50);
  await edit(service, "artists", artistId, { stage_name: "Muse second stage", first_name: "Keep this work" });
  const sameId = (await engine.preview(artistId, "en")).workingDraft!.id;
  store.seed("artists", { ...store.read("artists", artistId)!, stage_name: "Human second stage" });
  const conflicted = await engine.preview(artistId, "en");
  assert.deepEqual(conflicted.conflicts.map(c => c.field), ["stage_name"]);
  await assert.rejects(engine.review(await approval(engine), ownerId), /Working draft conflict/);
  assert.equal((await service.get("artists", artistId)).record.first_name, "Keep this work");
  await edit(service, "artists", artistId, { stage_name: "Explicit resolved stage" });
  assert.equal((await engine.preview(artistId, "en")).workingDraft!.id, sameId);
  assert.equal((await engine.preview(artistId, "en")).conflicts.length, 0);
  await engine.review(await approval(engine), ownerId);
  assert.equal(store.read("artists", artistId)?.stage_name, "Explicit resolved stage");
  assert.equal(store.read("artists", artistId)?.first_name, "Keep this work");
});

test("edits after preview revoke approval, concurrent edits cannot overwrite work, and replay is idempotent", async () => {
  const { store, service, engine } = setup();
  const read = await service.get("artists", artistId);
  const args = { kind: "artists", id: artistId, expectedRevision: read.revision, patch: { stage_name: "First" }, ...manifest("stage_name") };
  const first = await service.edit(args);
  assert.deepEqual(await service.edit(args), first);
  const staleApproval = await approval(engine);
  const current = await service.get("artists", artistId);
  const results = await Promise.allSettled([
    service.edit({ kind: "artists", id: artistId, expectedRevision: current.revision, patch: { first_name: "Winner" }, ...manifest("first_name") }),
    service.edit({ kind: "artists", id: artistId, expectedRevision: current.revision, patch: { first_name: "Loser" }, ...manifest("first_name") }),
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  await assert.rejects(engine.review(staleApproval, ownerId), /Working draft revision conflict/);
  assert.equal(store.read("artists", artistId)?.first_name, undefined);
});

test("legacy edit/publication requests become one read-only projection, never auto-apply or mutate on GET", async () => {
  const { store, service, engine } = setup("draft", "draft");
  const legacy = new MuseService(store, undefined, "legacy");
  const first = await legacy.request({ kind: "biographies", id: bioId, action: "publish", expectedRevision: revision(store.read("biographies", bioId)), ...manifest("publish") });
  const second = await legacy.request({ kind: "biographies", id: esId, action: "publish", expectedRevision: revision(store.read("biographies", esId)), ...manifest("publish") });
  const before = structuredClone(store.state);
  const preview = await engine.preview(artistId, "en");
  assert.equal(preview.publicationRequested, true);
  assert.equal((await engine.workspace()).profiles[0].hasWorkingDraft, true);
  assert.deepEqual(store.state, before);
  await edit(service, "biographies", bioId, { document: prose("Keep editing same draft") });
  assert.equal(store.state.proposals[first.proposal!.id].status, "superseded");
  assert.equal(store.state.proposals[second.proposal!.id].status, "superseded");
  assert.equal(store.read("biographies", bioId)?.status, "draft");
  assert.equal((await engine.preview(artistId, "es")).workingDraft!.id, preview.workingDraft!.id);
});

test("deletions remain separate exact owner decisions and never execute with whole-draft approval", async () => {
  const { store, service, engine } = setup();
  await edit(service, "biographies", bioId, { document: prose("Keep EN") });
  const read = await service.get("biographies", esId);
  const deletion = await service.request({ kind: "biographies", id: esId, action: "delete", expectedRevision: read.revision, ...manifest("delete") });
  await engine.review(await approval(engine), ownerId);
  assert.ok(store.read("biographies", esId));
  assert.equal(store.state.proposals[deletion.proposal!.id].status, "requested");
  await service.review(deletion.proposal!.id, revision(deletion.proposal), "reject", ownerId, false);
  assert.ok(store.read("biographies", esId));
});

test("shared scope changes require a new preview/acknowledgment without deleting the working draft", async () => {
  const { store, service, engine } = setup();
  await edit(service, "artists", artistId, { stage_name: "Pending shared edit" });
  const ticket = await approval(engine);
  store.state.effects[artistId] = { "recording_credits.artist_id": 1, "recording_credits.artist_id.records": ["credit-1"] };
  await assert.rejects(engine.review(ticket, ownerId), /related scope changed/);
  await assert.rejects(engine.review(await approval(engine, { expandedScope: false }), ownerId), /Explicit approval/);
  assert.equal((await service.get("artists", artistId)).record.stage_name, "Pending shared edit");
  await engine.review(await approval(engine), ownerId);
});

test("validation failure rolls back all biographies together and leaves the exact draft available", async () => {
  const { store, service, engine } = setup();
  await edit(service, "biographies", bioId, { document: prose("EN pending") });
  await edit(service, "biographies", esId, { document: prose("ES pending") });
  const records = structuredClone(store.state.records);
  const transaction = store.transaction.bind(store);
  store.transaction = fn => transaction(tx => fn({ ...tx, update: async (kind, before, patch) => {
    if (before.id === esId) throw new Error("Fixture write failed");
    return tx.update(kind, before, patch);
  } }));
  await assert.rejects(engine.review(await approval(engine), ownerId), /Fixture write failed/);
  assert.deepEqual(store.state.records, records);
  assert.equal((await engine.preview(artistId, "en")).workingDraft?.id, Object.values(store.state.proposals)[0].id);
});

test("photos stay staged across repeated draft saves and cannot replace a public portrait until approval", async () => {
  const store = fixture("published");
  let applies = 0;
  const photos: MusePhotos = { authorize: async () => ({ signedUrl: "https://fixture.test/immutable" }), inspect: async () => ({ output: Buffer.from("fixture"), outputSha256: "a".repeat(64) }), apply: async () => { applies++; } };
  const service = new MuseService(store, photos), engine = new WorkingDraftService(store, photos);
  const before = store.read("artists", artistId);
  const read = await service.get("artists", artistId);
  const args = { id: artistId, expectedRevision: read.revision, mimeType: "image/png", fileSize: 7, sha256: "b".repeat(64), ...manifest("photo", "photo_identity", "photo_rights") };
  await service.preparePhoto(args);
  const saved = await service.submitPhoto(args);
  await edit(service, "artists", artistId, { stage_name: "New stage" });
  assert.equal(applies, 0);
  assert.deepEqual(store.read("artists", artistId), before);
  assert.equal((await engine.preview(artistId, "en")).photoProposalId, saved.workingDraft!.id);
  await assert.rejects(engine.photoPreview(saved.workingDraft!.id, saved.workingDraft!.revision), /changed/);
  await engine.review(await approval(engine), ownerId);
  assert.equal(applies, 1);
  assert.equal(store.read("artists", artistId)?.has_image, true);
});

test("discarding a working draft changes no catalog data; the same identity can be edited afterward", async () => {
  const { store, service, engine } = setup();
  const before = structuredClone(store.state.records);
  await edit(service, "artists", artistId, { stage_name: "Discard me" });
  const id = (await engine.preview(artistId, "en")).workingDraft!.id;
  await engine.review(await approval(engine, { action: "discard" }), ownerId);
  assert.deepEqual(store.state.records, before);
  const next = await edit(service, "artists", artistId, { first_name: "New private work" });
  assert.equal(next.workingDraft!.id, id);
  assert.equal((await service.get("artists", artistId)).record.stage_name, undefined);
  assert.equal(store.read("artists", artistId)?.first_name, undefined);
});


test("private biography IDs resolve to the governed RPC catalog identity after approval and later draft cycles", async () => {
  const store = fixture(), service = new MuseService(store), engine = new WorkingDraftService(store);
  const transaction = store.transaction.bind(store);
  store.transaction = fn => transaction(tx => fn({ ...tx, create: async (kind, row) => tx.create(kind, kind === "biographies" ? { ...row, id: randomUUID() } : row) }));
  const created = await service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "en", document }, ...manifest("document") });
  const privateId = created.record!.id;
  await engine.review(await approval(engine), ownerId);
  const canonical = await service.get("biographies", privateId);
  assert.notEqual(canonical.record.id, privateId);
  assert.equal(canonical.record.owner_artist_id, artistId);
  await edit(service, "artists", artistId, { first_name: "Next pass" });
  assert.equal((await service.get("biographies", privateId)).record.id, canonical.record.id);
});


test("approving a published profile includes its new biography publication, but Muse never publishes it", async () => {
  const store = fixture("published"), service = new MuseService(store), engine = new WorkingDraftService(store);
  const created = await service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "en", document }, ...manifest("document") });
  assert.equal(store.read("biographies", created.record!.id), null);
  assert.equal((await engine.preview(artistId, "en")).publicationRequested, true);
  await engine.review(await approval(engine), ownerId);
  assert.equal((await service.get("biographies", created.record!.id)).record.status, "published");
  assert.equal(store.read("artists", artistId)?.status, "published");
});
