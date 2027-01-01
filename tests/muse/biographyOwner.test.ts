import assert from "node:assert/strict";
import test from "node:test";
import { MuseService, revision } from "../../src/lib/muse/service";
import { WorkingDraftService } from "../../src/lib/muse/workingDraftService";
import { artistId, bioId, fixture, manifest, seedBiography, ownerId } from "./fixtureStore";

test("working biography publication and separate deletion retain page-only owner refresh", async () => {
  for (const action of ["publish", "delete"] as const) {
    const store = fixture("published"); seedBiography(store, "draft");
    const service = new MuseService(store);
    const current = await service.get("biographies", bioId);
    const pending = await service.request({ kind: "biographies", id: bioId, action,
      expectedRevision: current.revision, ...manifest(action) });
    const preview = action === "publish" ? await new WorkingDraftService(store).preview(artistId, "en") : null;
    const result = preview
      ? await service.reviewWorkingDraft({mode:"working_draft",artistId,expectedRevision:preview.workingDraft!.revision,
        reviewRevision:preview.reviewRevision,action:"approve",expandedScope:true,publishProfile:false},ownerId)
      : await service.review(pending.proposal!.id,revision(pending.proposal),"approve",ownerId,true);
    assert.equal(result.outcome,"executed");
    assert.equal(result.biographyOwnerArtistId,artistId);
  }
});
