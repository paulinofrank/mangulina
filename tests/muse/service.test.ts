import assert from "node:assert/strict";
import test from "node:test";
import { MuseService, revision } from "../../src/lib/muse/service";
import { artistId, bioId, ownerId, fixture, document, manifest, seedBiography } from "./fixtureStore";

const createArtist = () => ({ kind: "artists", data: { name: "New fixture", slug: "new-fixture" }, ...manifest("name", "slug", "identity_checked", "dominican_origin") });
function edit(service: MuseService, expectedRevision: string, patch = { name: "Corrected fixture" }) {
  return service.edit({ kind: "artists", id: artistId, expectedRevision, patch, ...manifest(...Object.keys(patch)) });
}

test("create forces draft and requires identity/origin and field evidence", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy");
  const result = await service.create(createArtist());
  assert.equal(result.record?.status, "draft");
  assert.equal(store.state.audits.length, 1);
  await assert.rejects(service.create({ ...createArtist(), evidence: manifest("name", "slug").evidence }), /dominican_origin/);
  await assert.rejects(service.create({ ...createArtist(), data: { name: "Unsafe", slug: "unsafe", status: "published" } }), /Unrecognized key/);
});

test("isolated draft editing preserves untouched fields and fails on stale revisions", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy");
  const read = await service.get("artists", artistId);
  const saved = await edit(service, read.revision);
  assert.equal(saved.outcome, "saved");
  assert.equal(saved.record?.slug, "local-fixture-artist");
  assert.equal(saved.record?.status, "draft");
  await assert.rejects(edit(service, read.revision), /Revision conflict/);
  assert.equal(store.state.audits.length, 1);
});

test("parallel edits of the same snapshot cannot overwrite each other", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy");
  const { revision: rev } = await service.get("artists", artistId);
  const results = await Promise.allSettled([edit(service, rev), edit(service, rev, { name: "Other fixture" })]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected").length, 1);
});

test("exact request replay is idempotent and key reuse for different payloads is denied", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy"); const args = createArtist();
  const [first, replay] = await Promise.all([service.create(args), service.create(args)]);
  assert.deepEqual(first, replay);
  assert.equal(store.state.audits.length, 1);
  await assert.rejects(service.create({ ...args, data: { ...args.data, name: "Different fixture" } }), /different request/);
});

test("published edits are immutable requests until exact owner approval", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const read = await service.get("artists", artistId);
  const queued = await edit(service, read.revision);
  assert.equal(queued.outcome, "approval_required");
  assert.equal(store.read("artists", artistId)?.name, "Local fixture artist");
  const p = queued.proposal!;
  const result = await service.review(p.id, revision(p), "approve", ownerId, false);
  assert.equal(result.outcome, "executed");
  assert.deepEqual(result.refreshArtists, ["local-fixture-artist"]);
  assert.equal(store.read("artists", artistId)?.name, "Corrected fixture");
  assert.equal(store.state.audits.at(-1)?.ownerId, ownerId);
  await assert.rejects(service.review(p.id, revision(p), "approve", ownerId, false), /no longer pending/);
});

test("non-draft states, shared records and slug changes all require review", async () => {
  for (const status of ["published", "hidden", "needs_review", "duplicate", null]) {
    const store = fixture(); store.state.records[`artists:${artistId}`].status = status;
    const service = new MuseService(store, undefined, "legacy");
    const read = await service.get("artists", artistId);
    assert.equal((await edit(service, read.revision)).outcome, "approval_required");
  }
  const store = fixture(); store.state.effects[artistId] = { "work_credits.artist_id": 1 };
  const service = new MuseService(store, undefined, "legacy"); const read = await service.get("artists", artistId);
  const p = (await edit(service, read.revision)).proposal!;
  await assert.rejects(service.review(p.id, revision(p), "approve", ownerId, false), /dependent\/shared/);
  assert.equal((await service.review(p.id, revision(p), "approve", ownerId, true)).outcome, "executed");
  const next = await service.get("artists", artistId);
  assert.equal((await service.edit({ kind: "artists", id: artistId, expectedRevision: next.revision, patch: { slug: "another-slug" }, ...manifest("slug") })).outcome, "approval_required");
});

test("publishing and deleting drafts always queue; requests never apply themselves", async () => {
  for (const action of ["publish", "delete"] as const) {
    const store = fixture(); const service = new MuseService(store, undefined, "legacy");
    const read = await service.get("artists", artistId);
    const result = await service.request({ kind: "artists", id: artistId, action, expectedRevision: read.revision, ...manifest(action) });
    assert.equal(result.outcome, "approval_required");
    assert.equal(store.read("artists", artistId)?.status, "draft");
    const p = result.proposal!;
    await service.review(p.id, revision(p), "approve", ownerId, false);
    assert.equal(store.read("artists", artistId)?.status, action === "publish" ? "published" : undefined);
  }
});

test("review rejects stale records, changed dependency inventory and changed manifests", async () => {
  for (const change of ["record", "dependencies", "proposal"] as const) {
    const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
    const read = await service.get("artists", artistId);
    const p = (await edit(service, read.revision)).proposal!;
    if (change === "record") store.state.records[`artists:${artistId}`].name = "Human edit";
    if (change === "dependencies") store.state.effects[artistId] = { "release_artists.artist_id": 2 };
    if (change === "proposal") store.state.proposals[p.id].patch = { name: "Different proposal" };
    await assert.rejects(service.review(p.id, revision(p), "approve", ownerId, true), /conflict|changed/i);
    assert.equal(store.state.proposals[p.id].status, "requested");
  }
});

test("owner rejection is audited and leaves the target untouched", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const p = (await edit(service, (await service.get("artists", artistId)).revision)).proposal!;
  await service.review(p.id, revision(p), "reject", ownerId, false);
  assert.equal(store.read("artists", artistId)?.name, "Local fixture artist");
  assert.equal(store.state.audits.at(-1)?.result.outcome, "rejected");
  assert.equal((await service.proposals()).length, 0);
});

test("deleting an artist with dependencies or media is blocked even after approval", async () => {
  for (const media of [false, true]) {
    const store = fixture(); const service = new MuseService(store, undefined, "legacy");
    if (media) store.state.records[`artists:${artistId}`].has_image = true;
    else store.state.effects[artistId] = { "editorial_documents.owner_artist_id.draft": 1 };
    const p = (await service.request({ kind: "artists", id: artistId, action: "delete", expectedRevision: (await service.get("artists", artistId)).revision, ...manifest("delete") })).proposal!;
    await assert.rejects(service.review(p.id, revision(p), "approve", ownerId, true), /cleanup workflow/);
    assert.ok(store.read("artists", artistId));
  }
});

test("draft biography writes use structured validation and owner publication gates", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy");
  const result = await service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "en", document }, ...manifest("document") });
  assert.equal(result.record?.status, "draft");
  await assert.rejects(service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "es", document: { type: "script" } }, ...manifest("document") }), /Unsupported|Unexpected|doc/);
  store.state.records[`artists:${artistId}`].status = "published";
  const read = await service.get("biographies", String(result.record?.id));
  const updated = await service.edit({ kind: "biographies", id: read.record.id, expectedRevision: read.revision, patch: { document }, ...manifest("document") });
  assert.equal(updated.outcome, "approval_required");
  const created = await service.create({ kind: "biographies", data: { ownerArtistId: artistId, locale: "es", document }, ...manifest("document") });
  assert.equal(created.outcome, "approval_required");
  assert.equal(created.proposal?.action, "create");
  const p = created.proposal!;
  await service.review(p.id, revision(p), "approve", ownerId, true);
  assert.equal(Object.keys(store.state.records).filter(k => k.startsWith("biographies:")).length, 2);
});

test("published biographies of draft artists still require owner approval", async () => {
  const store = fixture(); seedBiography(store, "published"); const service = new MuseService(store, undefined, "legacy");
  const read = await service.get("biographies", bioId);
  assert.equal((await service.edit({ kind: "biographies", id: bioId, expectedRevision: read.revision, patch: { document }, ...manifest("document") })).outcome, "approval_required");
});

test("field allowlists, evidence and frozen taxonomy fail closed", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy"); const read = await service.get("artists", artistId);
  for (const field of ["status", "id", "slug_history", "bio", "biography", "has_image", "admin_members", "metadata", "__proto__"]) {
    await assert.rejects(service.edit({ kind: "artists", id: artistId, expectedRevision: read.revision, patch: { [field]: "published" }, ...manifest(field) }));
  }
  await assert.rejects(service.edit({ kind: "artists", id: artistId, expectedRevision: read.revision, patch: { name: "Fixture" }, ...manifest("wrong_field") }), /Field-level evidence/);
  await assert.rejects(service.edit({ kind: "artists", id: artistId, expectedRevision: read.revision, patch: { primary_genre: "invented" }, ...manifest("primary_genre") }), /frozen/);
  await assert.rejects(service.create({ ...createArtist(), kind: "recordings" }), /Invalid discriminator/);
  assert.equal(store.state.audits.length, 0);
});
