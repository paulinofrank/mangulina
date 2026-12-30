import sharp from "sharp";

export const ARTIST_ORIGINAL_BUCKET = "artists-images-original";
export const ARTIST_PUBLIC_BUCKET = "artists-images";
export const ARTIST_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const ARTIST_IMAGE_EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export type ArtistImageMime = keyof typeof ARTIST_IMAGE_EXTENSIONS;

// Shared by the existing admin upload and the MCP adapter.
export async function processArtistImage(input: Buffer, expectedExtension: string) {
  if (!input.length || input.length > ARTIST_IMAGE_MAX_BYTES) throw new Error("The image is too large.");
  const image = sharp(input, { failOn: "warning", limitInputPixels: 25_000_000 });
  const metadata = await image.metadata();
  const formats: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp" };
  if (!metadata.format || formats[metadata.format] !== expectedExtension) throw new Error("Unsupported image type.");
  return image.rotate().resize(300, 300, { fit: "cover", position: "centre" }).webp({ quality: 88 }).toBuffer();
}
