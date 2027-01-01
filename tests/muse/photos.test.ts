import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMuseServer } from "../../src/lib/muse/server";
import { MuseService, revision } from "../../src/lib/muse/service";
import { SupabaseMusePhotos, photoPath, digest, readPhotoStream } from "../../src/lib/muse/photos";
import { photoSchema, type PhotoInput } from "../../src/lib/muse/schema";
import { processArtistImage, ARTIST_ORIGINAL_BUCKET, ARTIST_PUBLIC_BUCKET } from "../../src/lib/artistImageProcessing";
import { createServiceRoleClient } from "../../src/lib/supabaseService";
import { fixture, artistId, ownerId, manifest, evidence } from "./fixtureStore";

function storageFixture() {
  const objects = new Map<string, Buffer>();
  const uploads: Array<{ bucket: string; path: string; upsert: boolean }> = [];
  const authorizations: Array<{ path: string; upsert: boolean }> = [];
  let ambiguousPublicFailure = false;
  const missing = { message: "Object not found", statusCode: "404", name: "StorageApiError" };
  const client = { storage: { from: (bucket: string) => ({
    createSignedUploadUrl: async (path: string, options: { upsert: boolean }) => {
      authorizations.push({ path, ...options });
      return { data: { signedUrl: `https://storage.example.test/scoped/${path}` }, error: null };
    },
    download: (path: string) => {
      const bytes = objects.get(`${bucket}/${path}`);
      const result = bytes ? { data: new Blob([new Uint8Array(bytes)]), error: null } : { data: null, error: missing };
      return Object.assign(Promise.resolve(result), { asStream: async () => ({ data: result.data?.stream() ?? null, error: result.error }) });
    },
    upload: async (path: string, bytes: Buffer | Blob, options: { upsert: boolean }) => {
      uploads.push({ bucket, path, upsert: options.upsert });
      if (objects.has(`${bucket}/${path}`) && !options.upsert) return { error: { message: "Object already exists" } };
      objects.set(`${bucket}/${path}`, Buffer.isBuffer(bytes) ? Buffer.from(bytes) : Buffer.from(await bytes.arrayBuffer()));
      return { error: ambiguousPublicFailure && bucket === ARTIST_PUBLIC_BUCKET ? { message: "Connection lost after upload" } : null };
    },
  }) } } as unknown as ReturnType<typeof createServiceRoleClient>;
  return { objects, uploads, authorizations, photos: new SupabaseMusePhotos(() => client), failAmbiguously() { ambiguousPublicFailure = true; } };
}
async function setup(status = "draft") {
  const store = fixture(status);
  const storage = storageFixture();
  const service = new MuseService(store, storage.photos, "legacy");
  const bytes = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#337799" } }).jpeg().toBuffer();
  const input: PhotoInput = { id: artistId, expectedRevision: revision(store.read("artists", artistId)), mimeType: "image/jpeg", fileSize: bytes.length, sha256: digest(bytes), ...manifest("photo", "photo_identity", "photo_rights") };
  storage.objects.set(`${ARTIST_ORIGINAL_BUCKET}/${photoPath(input)}`, bytes);
  return { store, storage, service, bytes, input };
}

test("photo authorization grants only an immutable staging path after revision/evidence checks", async () => {
  const { service, storage, input } = await setup("published");
  const result = await service.preparePhoto(input);
  assert.equal(result.method, "PUT");
  assert.ok(result.signedUrl.includes(`/muse/${artistId}/${input.idempotencyKey}.jpg`));
  assert.equal(storage.authorizations[0].upsert, false);
  assert.equal(storage.uploads.length, 0);
  await assert.rejects(service.preparePhoto({ ...input, expectedRevision: "0".repeat(64) }), /Revision conflict/);
  await assert.rejects(service.preparePhoto({ ...input, evidence: evidence("photo") }), /photo_identity.*photo_rights/);
  await assert.rejects(service.preparePhoto({ ...input, url: "http://localhost/private" }));
  assert.throws(() => photoSchema.parse({ ...input, fileSize: 25 * 1024 * 1024 + 1 }));
  assert.equal(storage.authorizations.length, 1);
});

test("isolated draft photo uses the existing WebP pipeline and idempotency receipt without publication", async () => {
  const { service, storage, input, store } = await setup();
  const result = await service.submitPhoto(input);
  assert.equal(result.outcome, "saved");
  assert.equal(store.read("artists", artistId)?.status, "draft");
  assert.equal(store.read("artists", artistId)?.has_image, true);
  assert.equal(result.photo?.sha256, input.sha256);
  const output = storage.objects.get(`${ARTIST_PUBLIC_BUCKET}/${artistId}.webp`)!;
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.format, "webp"); assert.equal(metadata.width, 300); assert.equal(metadata.height, 300);
  assert.deepEqual(await service.submitPhoto(input), result);
  assert.equal(storage.uploads.filter(item => item.bucket === ARTIST_PUBLIC_BUCKET).length, 1);
  await assert.rejects(service.preparePhoto(input), /already been submitted|Revision conflict/);
});

test("published photo stays untouched until exact owner approval; preview and previous-portrait backup match", async () => {
  const { service, storage, input, store } = await setup("published");
  const old = await sharp({ create: { width: 30, height: 30, channels: 3, background: "#993322" } }).webp().toBuffer();
  storage.objects.set(`${ARTIST_PUBLIC_BUCKET}/${artistId}.webp`, old);
  const result = await service.submitPhoto(input);
  assert.equal(result.outcome, "approval_required");
  assert.equal(storage.uploads.length, 0);
  assert.deepEqual(storage.objects.get(`${ARTIST_PUBLIC_BUCKET}/${artistId}.webp`), old);
  assert.equal(store.read("artists", artistId)?.has_image, undefined);
  const proposal = result.proposal!;
  const preview = await service.photoPreview(proposal.id);
  await assert.rejects(service.review(proposal.id, "0".repeat(64), "approve", ownerId, true), /proposal changed/);
  const reviewed = await service.review(proposal.id, revision(proposal), "approve", ownerId, true);
  assert.equal(reviewed.outcome, "executed");
  assert.deepEqual(storage.objects.get(`${ARTIST_PUBLIC_BUCKET}/${artistId}.webp`), preview);
  assert.deepEqual(storage.objects.get(`${ARTIST_ORIGINAL_BUCKET}/muse/${artistId}/${input.idempotencyKey}.previous.webp`), old);
  assert.equal(store.read("artists", artistId)?.status, "published");
  assert.deepEqual(reviewed.refreshArtists, ["local-fixture-artist"]);
});

test("shared drafts queue photos; changed dependencies and rejection never apply the image", async () => {
  const { service, storage, input, store } = await setup();
  store.state.effects[artistId] = { "work_credits.artist_id": 2 };
  const result = await service.submitPhoto(input);
  assert.equal(result.outcome, "approval_required");
  const proposal = result.proposal!;
  await assert.rejects(service.review(proposal.id, revision(proposal), "approve", ownerId, false), /Explicit approval/);
  store.state.effects[artistId] = { "work_credits.artist_id": 3 };
  await assert.rejects(service.review(proposal.id, revision(proposal), "approve", ownerId, true), /Dependencies changed/);
  await service.review(proposal.id, revision(proposal), "reject", ownerId, false);
  assert.equal(storage.uploads.length, 0);
});

test("stale artists, changed source bytes, MIME mismatch and invalid images fail before portrait writes", async () => {
  const { service, storage, input, bytes, store } = await setup("published");
  const result = await service.submitPhoto(input);
  storage.objects.set(`${ARTIST_ORIGINAL_BUCKET}/${photoPath(input)}`, Buffer.from("not an image"));
  await assert.rejects(service.review(result.proposal!.id, revision(result.proposal), "approve", ownerId, true), /size does not match/);
  storage.objects.set(`${ARTIST_ORIGINAL_BUCKET}/${photoPath(input)}`, bytes);
  store.seed("artists", { ...store.read("artists", artistId)!, name: "Changed after request" });
  await assert.rejects(service.review(result.proposal!.id, revision(result.proposal), "approve", ownerId, true), /Revision conflict/);
  await assert.rejects(storage.photos.inspect({ ...input, sha256: "0".repeat(64) }), /hash does not match/);
  await assert.rejects(processArtistImage(bytes, "png"), /Unsupported image type/);
  await assert.rejects(processArtistImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>'), "jpg"), /Unsupported image type/);
  assert.equal(storage.uploads.length, 0);
});

test("ambiguous image-storage failures stop without retries or a false database success", async () => {
  const { service, storage, input, store } = await setup();
  storage.failAmbiguously();
  await assert.rejects(service.submitPhoto(input), /storage may already have changed.*inspect/i);
  assert.equal(store.read("artists", artistId)?.has_image, undefined);
  assert.equal(storage.uploads.filter(item => item.bucket === ARTIST_PUBLIC_BUCKET).length, 1);
  assert.ok(storage.objects.has(`${ARTIST_PUBLIC_BUCKET}/${artistId}.webp`));
});

test("duplicate flags preserve both exact records and acknowledge/dismiss without deletion or merging", async () => {
  const { service, store, storage } = await setup();
  const otherId = randomUUID();
  store.seed("artists", { id: otherId, name: "Possible duplicate fixture", status: "published" });
  const before = structuredClone(store.state.records);
  const input = { retainedArtistId: artistId, retainedRevision: revision(store.read("artists", artistId)), duplicateArtistId: otherId, duplicateRevision: revision(store.read("artists", otherId)), ...manifest("duplicate_identity") };
  const result = await service.flagDuplicate(input);
  assert.equal(result.outcome, "flagged"); assert.equal(result.proposal?.action, "duplicate_flag");
  assert.deepEqual(await service.flagDuplicate(input), result);
  assert.deepEqual(store.state.records, before);
  const reviewed = await service.review(result.proposal!.id, revision(result.proposal), "approve", ownerId, false);
  assert.equal(reviewed.outcome, "flag_reviewed");
  assert.deepEqual(store.state.records, before);
  assert.equal(storage.uploads.length, 0);
  await assert.rejects(service.flagDuplicate({ ...input, idempotencyKey: randomUUID(), duplicateRevision: "0".repeat(64) }), /Revision conflict/);
});

test("an oversized streamed upload is cancelled before buffering the full object", async () => {
  let cancelled = false;
  let reads = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { reads++; controller.enqueue(new Uint8Array(512)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readPhotoStream(stream, 600), /size does not match/);
  assert.equal(cancelled, true);
  assert.ok(reads <= 3);
});

test("official MCP client can authorize/submit a photo and flag a duplicate without public writes", async () => {
  const { service, storage, input, store } = await setup("published");
  const server = createMuseServer(service);
  const client = new Client({ name: "photo-fixture", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  try {
    const upload = await client.callTool({ name: "prepare_artist_photo_upload", arguments: input });
    assert.ok(!upload.isError);
    const submitted = await client.callTool({ name: "submit_artist_photo", arguments: input });
    assert.ok(!submitted.isError);
    const receipt = JSON.parse((submitted.content as Array<{ text: string }>)[0].text);
    assert.equal(receipt.outcome, "approval_required");
    const duplicate = randomUUID();
    store.seed("artists", { id: duplicate, name: "Duplicate fixture", status: "draft" });
    const flagged = await client.callTool({ name: "flag_duplicate_artist", arguments: {
      retainedArtistId: artistId, retainedRevision: input.expectedRevision,
      duplicateArtistId: duplicate, duplicateRevision: revision(store.read("artists", duplicate)), ...manifest("duplicate_identity"),
    } });
    assert.ok(!flagged.isError);
    assert.equal(storage.uploads.length, 0);
    assert.equal(store.read("artists", artistId)?.has_image, undefined);
    assert.equal((await client.callTool({ name: "approve_request", arguments: {} })).isError, true);
  } finally { await client.close(); await server.close(); }
});

test("a draft published after upload authorization cannot receive an automatic photo change", async () => {
  const { service, storage, input, store } = await setup();
  await service.preparePhoto(input);
  store.seed("artists", { ...store.read("artists", artistId)!, status: "published" });
  await assert.rejects(service.submitPhoto(input), /Revision conflict/);
  assert.equal(storage.uploads.length, 0);
});
