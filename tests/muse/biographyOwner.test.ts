import assert from "node:assert/strict";
import test from "node:test";
import { MuseService, revision } from "../../src/lib/muse/service";
import { artistId, bioId, fixture, manifest, seedBiography, document } from "./fixtureStore";

test("approved biography changes carry their owner for page-only refresh, including deletion", async () => {
  for (const action of ["publish", "delete"] as const) {
    const store = fixture("published"); seedBiography(store, "draft");
    const service = new MuseService(store);
    const pending = await service.request({ kind: "biographies", id: bioId, action,
      expectedRevision: revision(store.read("biographies", bioId)), ...manifest(action) });
    const proposal = pending.proposal!;
    const result = await service.review(proposal.id, revision(proposal), "approve", "11111111-1111-4111-8111-111111111111", true);
    assert.equal(result.outcome, "executed");
    if (result.outcome === "executed") assert.equal(result.biographyOwnerArtistId, artistId);
  }
});
