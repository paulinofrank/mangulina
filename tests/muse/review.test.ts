import assert from "node:assert/strict";
import test from "node:test";
import { MuseService, revision } from "../../src/lib/muse/service";
import { artistId, bioId, fixture, manifest, seedBiography, document } from "./fixtureStore";

test("approved biography changes carry their owner for page-only refresh, including deletion", async () => {
  for (const action of ["publish", "delete"] as const) {
    const store = fixture("published"); seedBiography(store, "draft");
    const service = new MuseService(store, undefined, "legacy");
    const pending = await service.request({ kind: "biographies", id: bioId, action,
      expectedRevision: revision(store.read("biographies", bioId)), ...manifest(action) });
    const proposal = pending.proposal!;
    const result = await service.review(proposal.id, revision(proposal), "approve", "11111111-1111-4111-8111-111111111111", true);
    assert.equal(result.outcome, "executed");
    if (result.outcome === "executed") assert.equal(result.biographyOwnerArtistId, artistId);
  }
});

test("the workspace includes new Muse drafts without pending requests and groups requests by artist", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const created = await service.create({ kind: "artists", data: { name: "New fixture profile", slug: "new-fixture-profile" }, ...manifest("name", "slug", "identity_checked", "dominican_origin") });
  const pending = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(store.read("artists", artistId)), patch: { name: "Proposed fixture name" }, ...manifest("name") });
  const workspace = await service.reviewWorkspace();
  assert.equal(workspace.profiles.length, 2);
  assert.equal(workspace.profiles.find(p => p.id === created.record!.id)?.requestIds.length, 0);
  assert.equal(workspace.profiles.find(p => p.id === created.record!.id)?.recentDraft, true);
  assert.deepEqual(workspace.profiles.find(p => p.id === artistId)?.requestIds, [pending.proposal!.id]);
});

test("the current protected edit includes earlier proposed fields without applying them or approving history", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const original = store.read("artists", artistId)!;
  const first = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(original), patch: { name: "Proposed name" }, ...manifest("name") });
  const latest = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(original), patch: { primary_role: "musician" }, ...manifest("primary_role") });
  const before = structuredClone(store.state);
  await assert.rejects(service.reviewPreview(artistId, first.proposal!.id, "en"), /no longer available/);
  const preview = await service.reviewPreview(artistId, latest.proposal!.id, "en");
  assert.equal(preview.artist.name, "Proposed name");
  assert.equal(preview.artist.primary_role, "musician");
  assert.equal(preview.stale, false);
  assert.deepEqual(store.state, before);
  assert.equal(preview.history?.[0].id, first.proposal!.id);
  assert.equal((await service.reviewPreview(artistId, undefined, "en")).artist.name, original.name);
});

test("outdated previews show current content and keep the existing stale-approval gate", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const pending = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(store.read("artists", artistId)), patch: { name: "Old proposal" }, ...manifest("name") });
  store.seed("artists", { ...store.read("artists", artistId)!, name: "Current saved name" });
  const preview = await service.reviewPreview(artistId, pending.proposal!.id, "en");
  assert.equal(preview.stale, true); assert.equal(preview.artist.name, "Current saved name");
  await assert.rejects(service.reviewPreview("11111111-1111-4111-8111-111111111111", pending.proposal!.id, "en"), /no longer available/);
});

test("biography previews render the selected document proposal and label draft content without publishing", async () => {
  const store = fixture(); seedBiography(store, "published"); const service = new MuseService(store, undefined, "legacy");
  const proposed = { ...document, content: [{ type: "paragraph", content: [{ type: "text", text: "Proposed biography text." }] }] };
  const pending = await service.edit({ kind: "biographies", id: bioId, expectedRevision: revision(store.read("biographies", bioId)), patch: { document: proposed }, ...manifest("document") });
  const preview = await service.reviewPreview(artistId, pending.proposal!.id, "en");
  assert.deepEqual(preview.biography.document?.document, proposed);
  assert.deepEqual(store.read("biographies", bioId)?.document, document);
  assert.equal(store.read("artists", artistId)?.status, "draft");
  store.seed("biographies", { ...store.read("biographies", bioId)!, status: "draft" });
  assert.equal((await service.reviewPreview(artistId, undefined, "es")).biography.status, "draft");
  assert.equal((await service.reviewPreview(artistId, undefined, "es")).biography.locale, "en");
});
