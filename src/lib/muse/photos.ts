import { createHash } from "node:crypto";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabaseService";
import { ARTIST_ORIGINAL_BUCKET, ARTIST_PUBLIC_BUCKET, ARTIST_IMAGE_EXTENSIONS, processArtistImage } from "@/lib/artistImageProcessing";
import { photoSchema, type PhotoInput } from "./schema";

export const photoSpecSchema = photoSchema.omit({ reason: true, evidence: true }).extend({ outputSha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export type PhotoSpec = z.infer<typeof photoSpecSchema>;
export const photoPath = (input: Pick<PhotoInput, "id" | "idempotencyKey" | "mimeType">) => `muse/${input.id}/${input.idempotencyKey}.${ARTIST_IMAGE_EXTENSIONS[input.mimeType]}`;
export const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export async function readPhotoStream(stream: ReadableStream<Uint8Array>, expectedSize: number) {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > expectedSize) throw new Error("The uploaded photo size does not match the manifest.");
      chunks.push(Buffer.from(next.value));
    }
    if (total !== expectedSize) throw new Error("The uploaded photo size does not match the manifest.");
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export interface MusePhotos {
  authorize(input: PhotoInput): Promise<{ signedUrl: string }>;
  inspect(input: PhotoInput | PhotoSpec): Promise<{ output: Buffer; outputSha256: string }>;
  apply(spec: PhotoSpec, output: Buffer): Promise<void>;
}

export class SupabaseMusePhotos implements MusePhotos {
  constructor(private readonly client: typeof createServiceRoleClient = createServiceRoleClient) {}
  async authorize(input: PhotoInput) {
    const { data, error } = await this.client().storage.from(ARTIST_ORIGINAL_BUCKET).createSignedUploadUrl(photoPath(input), { upsert: false });
    if (error || !data?.signedUrl) throw new Error("Could not authorize the scoped artist photo upload.");
    return { signedUrl: data.signedUrl };
  }
  async inspect(input: PhotoInput | PhotoSpec) {
    const { data, error } = await this.client().storage.from(ARTIST_ORIGINAL_BUCKET).download(photoPath(input), {}, { signal: AbortSignal.timeout(15_000) }).asStream();
    if (error || !data) throw new Error("The staged photo is unavailable. Upload the original before submitting.");
    const bytes = await readPhotoStream(data, input.fileSize);
    if (digest(bytes) !== input.sha256) throw new Error("The uploaded photo hash does not match the manifest.");
    const output = await processArtistImage(bytes, ARTIST_IMAGE_EXTENSIONS[input.mimeType]);
    const outputSha256 = digest(output);
    if ("outputSha256" in input && outputSha256 !== input.outputSha256) throw new Error("The processed photo changed. Prepare a new request for review.");
    return { output, outputSha256 };
  }
  async apply(spec: PhotoSpec, output: Buffer) {
    if (digest(output) !== spec.outputSha256) throw new Error("Photo output integrity check failed.");
    const db = this.client();
    const publicPath = `${spec.id}.webp`;
    // Preserve the previous public portrait before replacing it. An existing
    // immutable backup is never overwritten on a manual retry.
    const previous = await db.storage.from(ARTIST_PUBLIC_BUCKET).download(publicPath);
    if (previous.error && !["404", "NotFound", "NoSuchKey"].includes(String((previous.error as { statusCode?: string }).statusCode ?? previous.error.name))) {
      // Supabase commonly reports missing objects as status 400 with "not found".
      if (!/not found|does not exist/i.test(previous.error.message)) throw new Error("Could not verify the previous portrait; no replacement attempted.");
    }
    if (previous.data) {
      if (previous.data.size > 25 * 1024 * 1024) throw new Error("Previous portrait exceeds the backup limit.");
      const backupPath = `muse/${spec.id}/${spec.idempotencyKey}.previous.webp`;
      const existing = await db.storage.from(ARTIST_ORIGINAL_BUCKET).download(backupPath);
      if (!existing.data) {
        const backup = await db.storage.from(ARTIST_ORIGINAL_BUCKET).upload(backupPath, previous.data, { upsert: false, contentType: "image/webp" });
        if (backup.error) throw new Error("Could not preserve the previous portrait; no replacement attempted.");
      }
    }
    const { error } = await db.storage.from(ARTIST_PUBLIC_BUCKET).upload(publicPath, output, { upsert: true, contentType: "image/webp", cacheControl: "0" });
    if (error) throw new Error("Photo storage outcome could not be confirmed. Stop and inspect before retrying.");
  }
}
