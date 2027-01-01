import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { MuseService, revision, type Proposal } from "../../src/lib/muse/service";
import { artistId, bioId, ownerId, fixture, manifest, seedBiography, document } from "./fixtureStore";

test("draft artist fields update the same UUID despite own published biographies; published prose stays protected", async () => {
  const store = fixture(); seedBiography(store, "published");
  store.state.effects[artistId] = { "editorial_documents.owner_artist_id": 2 };
  const service = new MuseService(store, undefined, "legacy");
  const beforeBiography = store.read("biographies", bioId);
  const result = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(store.read("artists", artistId)), patch: { primary_role: "musician" }, ...manifest("primary_role") });
  assert.equal(result.outcome, "saved"); assert.equal(result.record?.id, artistId);
  assert.equal(result.record?.status, "draft"); assert.equal(result.record?.primary_role, "musician");
  assert.deepEqual(store.read("biographies", bioId), beforeBiography);
  assert.equal((await service.proposals()).length, 0);
  const proposed = { ...document, content: [{ type: "paragraph", content: [{ type: "text", text: "A proposed published-document correction." }] }] };
  const bio = await service.edit({ kind: "biographies", id: bioId, expectedRevision: revision(beforeBiography), patch: { document: proposed }, ...manifest("document") });
  assert.equal(bio.outcome, "approval_required");
  assert.deepEqual(store.read("biographies", bioId), beforeBiography);
});

test("repeated protected edits have one current change, preserve provenance/history, and remain unapplied", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const original = store.read("artists", artistId)!;
  const first = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(original), patch: { name: "Proposed name" }, ...manifest("name") });
  const latest = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(original), patch: { primary_role: "musician" }, ...manifest("primary_role") });
  assert.equal((await service.proposals()).length, 1);
  assert.deepEqual(latest.proposal!.patch, { name: "Proposed name", primary_role: "musician" });
  assert.ok(latest.proposal!.evidence.some(e => e.field === "name"));
  assert.deepEqual(latest.supersededRequestIds, [first.proposal!.id]);
  assert.equal(store.state.proposals[first.proposal!.id].status, "superseded");
  assert.deepEqual(store.state.proposals[first.proposal!.id].patch, first.proposal!.patch);
  assert.deepEqual(store.read("artists", artistId), original);
  const packages = await service.approvalPackages();
  assert.equal(packages.length, 1); assert.equal(packages[0].currentProposal.changes.length, 1);
  const read = await service.get("artists", artistId);
  assert.equal(read.record.name, original.name); assert.equal(read.proposedRecord?.name, "Proposed name");
  assert.equal(read.pendingEdit?.applied, false);
  await assert.rejects(service.review(first.proposal!.id, revision(first.proposal), "approve", ownerId, true), /no longer pending/);
  assert.deepEqual(store.read("artists", artistId), original);
});

test("a fresh draft save archives old edit attempts without replaying their fields or cancelling publication", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const old = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(store.read("artists", artistId)), patch: { aliases: ["Do not auto-apply this old alias"] }, ...manifest("aliases") });
  store.seed("artists", { ...store.read("artists", artistId)!, status: "draft" });
  const publication = await service.request({ kind: "artists", id: artistId, action: "publish", expectedRevision: revision(store.read("artists", artistId)), ...manifest("publish") });
  const result = await service.edit({ kind: "artists", id: artistId, expectedRevision: revision(store.read("artists", artistId)), patch: { primary_role: "musician" }, ...manifest("primary_role") });
  assert.equal(result.outcome, "saved"); assert.equal(result.record?.id, artistId);
  assert.equal(result.record?.aliases, undefined); assert.equal(result.record?.status, "draft");
  assert.equal(store.state.proposals[old.proposal!.id].status, "superseded");
  assert.equal(store.state.proposals[publication.proposal!.id].status, "requested");
});

test("legacy repeated requests are grouped into current/history read-only and older IDs cannot be approved", async () => {
  const store = fixture("published"); const service = new MuseService(store, undefined, "legacy");
  const before = store.read("artists", artistId)!;
  const older: Proposal = { id: randomUUID(), kind: "artists", recordId: artistId, action: "edit", before, patch: { name: "Older attempt" }, dependencies: {}, ...manifest("name"), status: "requested" };
  const current = { ...older, id: randomUUID(), patch: { name: "Latest attempt" } };
  store.state.proposals[older.id] = older; store.state.proposals[current.id] = current;
  const state = structuredClone(store.state);
  const workspace = await service.reviewWorkspace();
  assert.deepEqual(workspace.profiles[0].requestIds, [current.id]);
  const preview = await service.reviewPreview(artistId, current.id, "en");
  assert.equal(preview.history?.[0].id, older.id);
  assert.equal(preview.history?.[0].status, "superseded");
  assert.deepEqual(store.state, state);
  await assert.rejects(service.review(older.id, revision(older), "approve", ownerId, true), /in history/);
  assert.deepEqual(store.state, state);
});

test("concurrent protected edits retain both fields in the current proposal and preserve shared gates", async () => {
  const store = fixture(); store.state.effects[artistId] = { "work_credits.artist_id": 1 };
  const service = new MuseService(store, undefined, "legacy"); const expectedRevision = revision(store.read("artists", artistId));
  await Promise.all([
    service.edit({ kind: "artists", id: artistId, expectedRevision, patch: { name: "Proposed name" }, ...manifest("name") }),
    service.edit({ kind: "artists", id: artistId, expectedRevision, patch: { primary_role: "musician" }, ...manifest("primary_role") }),
  ]);
  const [current] = await service.proposals();
  assert.deepEqual(current.patch, { name: "Proposed name", primary_role: "musician" });
  assert.equal(store.read("artists", artistId)?.primary_role, undefined);
  await assert.rejects(service.review(current.id, revision(current), "approve", ownerId, false), /dependent\/shared/);
});
