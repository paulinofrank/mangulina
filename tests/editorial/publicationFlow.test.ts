import assert from "node:assert/strict";
import test from "node:test";
import { refreshBiographyOwnerPages, saveAndRefreshEditorialDocument } from "../../src/lib/editorial/publicationFlow";

test("publication, published edits, and unpublishing refresh only the committed owner after saving", async () => {
  for (const status of ["published", "draft"] as const) {
    const events: string[] = [];
    const result = await saveAndRefreshEditorialDocument(async () => {
      events.push("commit");
      return { ownerArtistId: "owner", revision: 8, status };
    }, async id => {
      await refreshBiographyOwnerPages(id, async ownerId => {
        assert.equal(ownerId, "owner");
        events.push("lookup");
        return { slug: "mike-alid", status: "published" };
      }, slug => events.push(`refresh:${slug}`));
    });
    assert.deepEqual(events, ["commit", "lookup", "refresh:mike-alid"]);
    assert.equal(result.refresh.status, "refreshed");
    assert.equal(result.document.revision, 8);
  }
});

test("a failed write or revision conflict never invalidates a page", async () => {
  let refreshes = 0;
  await assert.rejects(saveAndRefreshEditorialDocument(async () => {
    throw new Error("revision conflict");
  }, async () => { refreshes++; }), /revision conflict/);
  assert.equal(refreshes, 0);
});

test("lookup errors, missing public slug, and invalidation failures preserve the save and report pending", async () => {
  const failures = [
    async () => { throw new Error("lookup unavailable"); },
    async () => null,
    async () => ({ slug: null, status: "published" }),
    async () => ({ slug: "mike-alid", status: "published" }),
  ];
  for (const loadOwner of failures) {
    let writes = 0;
    const result = await saveAndRefreshEditorialDocument(async () => {
      writes++;
      return { ownerArtistId: "owner", revision: 9 };
    }, id => refreshBiographyOwnerPages(id, loadOwner, () => { throw new Error("cache unavailable"); }));
    assert.equal(writes, 1);
    assert.equal(result.document.revision, 9);
    assert.equal(result.refresh.status, "pending");
  }
});

test("biographies prepared for a draft artist do not invalidate public pages", async () => {
  await refreshBiographyOwnerPages("draft-owner", async () => ({ slug: "draft-owner", status: "draft" }), () => {
    assert.fail("Draft artist must not invalidate public pages");
  });
});
