import { z } from "zod";
import { validateEditorialDocument } from "@/lib/editorial/validate";
import { normalizeSocialUsername, normalizeSpotifyArtistId, normalizeYoutubeIdentifier } from "@/lib/artistSocialLinks";
import { DOMINICAN_PROVINCES } from "@/lib/artistDirectoryShared";
import type { EditorialDocumentV1 } from "@/types/editorialDocument";

export const writableKind = z.enum(["artists", "biographies"]);
export const readableKind = z.enum(["artists", "biographies", "recordings", "releases", "works", "genres"]);
export type WritableKind = z.infer<typeof writableKind>;
export type ReadableKind = z.infer<typeof readableKind>;
export type Row = Record<string, unknown> & { id: string };
const text = z.string().trim().min(1).max(2000);
const optionalText = text.nullable().optional();
const year = z.number().int().min(1).max(9999).nullable().optional();
const date = z.iso.date().nullable().optional();
const names = z.array(text).max(50).optional();

// An explicit field allowlist: no status, UUID reassignment, compatibility
// biographies, slug history, media flags, arbitrary JSON, or security fields.
export const artistPatch = z.object({
  name: text.optional(), sort_name: optionalText, slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(160).optional(),
  stage_name: optionalText, first_name: optionalText, middle_name: optionalText,
  last_name: optionalText, second_last_name: optionalText,
  date_of_birth: date, birth_year: year, date_of_death: date, death_year: year,
  formation_year: year, dissolution_year: year, birth_place: optionalText,
  province: text.refine(v => v === "Nacido en el Exterior" || DOMINICAN_PROVINCES.has(v)).nullable().optional(), disambiguation: optionalText, aliases: names,
  type: z.enum(["solo_artist", "duo", "group"]).nullable().optional(),
  primary_role: z.enum(["singer", "musician", "composer", "songwriter", "lyricist", "producer", "arranger", "bandleader", "musical_director", "orchestra", "dj", "rapper"]).nullable().optional(),
  occupations: z.array(z.enum(["singer", "rapper", "songwriter", "composer", "lyricist", "arranger", "producer", "bandleader", "conductor", "musician", "accordionist", "bassist", "drummer", "guitarist", "percussionist", "pianist", "saxophonist", "violinist", "dj", "singer-songwriter", "vocal coach", "music educator", "actress", "writer"])).max(25).optional(),
  instruments: names, artist_tags: z.array(z.enum(["christian", "secular", "legend", "emerging"])).max(4).optional(),
  gender: z.enum(["male", "female", "other"]).nullable().optional(), ended: z.boolean().optional(),
  wikidata_id: z.string().regex(/^Q[1-9][0-9]*$/).nullable().optional(),
  primary_genre: optionalText, genres: names,
  website: z.url().refine(v => /^https?:\/\//.test(v)).nullable().optional(),
  facebook: optionalText, instagram: optionalText, youtube: optionalText,
  spotify: optionalText,
}).strict();

export const biographyPatch = z.object({ document: z.unknown() }).strict();
export const evidenceSchema = z.array(z.object({
  field: text, source: text.describe("Exact source URL or physical/archive reference; not an AI answer."),
  claim: text.describe("What this source supports, with limitations."),
}).strict()).min(1).max(100);
export type Evidence = z.infer<typeof evidenceSchema>;
const manifest = { reason: text, evidence: evidenceSchema, idempotencyKey: z.uuid() };
export const photoSchema = z.object({
  id: z.uuid().toLowerCase(), expectedRevision: z.string().regex(/^[0-9a-f]{64}$/),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  fileSize: z.number().int().min(1).max(25 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  ...manifest, idempotencyKey: z.uuid().toLowerCase(),
}).strict();
export type PhotoInput = z.infer<typeof photoSchema>;
export const duplicateFlagSchema = z.object({
  retainedArtistId: z.uuid().toLowerCase(), retainedRevision: z.string().regex(/^[0-9a-f]{64}$/),
  duplicateArtistId: z.uuid().toLowerCase(), duplicateRevision: z.string().regex(/^[0-9a-f]{64}$/),
  ...manifest,
}).strict().refine(value => value.retainedArtistId !== value.duplicateArtistId, "Choose two distinct artist records.");
export const createSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("artists"), data: artistPatch.required({ name: true, slug: true }), ...manifest }).strict(),
  z.object({ kind: z.literal("biographies"), data: z.object({ ownerArtistId: z.uuid(), locale: z.enum(["en", "es"]), document: z.unknown() }).strict(), ...manifest }).strict(),
]);
// MCP requires an object at the root of each input schema. The service's
// discriminated union additionally enforces that kind matches its payload.
export const createToolSchema = z.object({
  kind: writableKind,
  data: z.union([artistPatch.required({ name: true, slug: true }), z.object({ ownerArtistId: z.uuid(), locale: z.enum(["en", "es"]), document: z.unknown() }).strict()]),
  ...manifest,
}).strict();
const editing = { id: z.uuid(), expectedRevision: text, ...manifest };
export const editSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("artists"), patch: artistPatch, ...editing }).strict(),
  z.object({ kind: z.literal("biographies"), patch: biographyPatch, ...editing }).strict(),
]);
export const editToolSchema = z.object({ kind: writableKind, patch: z.union([artistPatch, biographyPatch]), ...editing }).strict();
export const requestSchema = z.object({
  kind: writableKind, id: z.uuid(), expectedRevision: text,
  action: z.enum(["publish", "delete"]), ...manifest,
}).strict();
export type CreateInput = z.infer<typeof createSchema>;
export type EditInput = z.infer<typeof editSchema>;
export type RequestInput = z.infer<typeof requestSchema>;

export function parsePatch(kind: "artists", value: unknown): z.infer<typeof artistPatch>;
export function parsePatch(kind: "biographies", value: unknown): { document: EditorialDocumentV1 };
export function parsePatch(kind: WritableKind, value: unknown): Record<string, unknown>;
export function parsePatch(kind: WritableKind, value: unknown) {
  if (kind === "biographies") {
    const patch = biographyPatch.parse(value);
    if (patch.document === undefined) throw new Error("A structured biography document is required.");
    const validation = validateEditorialDocument(1, patch.document);
    if (!validation.ok) throw new Error(validation.issues.map(i => `${i.path}: ${i.message}`).join("; "));
    return { document: validation.document };
  }
  const patch = artistPatch.parse(value);
  if (!Object.keys(patch).length) throw new Error("Provide at least one editable field.");
  for (const field of ["facebook", "instagram"] as const) {
    if (patch[field]) {
      const handle = normalizeSocialUsername(patch[field]);
      if (!handle || !/^[a-zA-Z0-9._-]+$/.test(handle)) throw new Error(`Invalid ${field} handle.`);
      patch[field] = handle;
    }
  }
  if (patch.youtube) {
    const handle = normalizeYoutubeIdentifier(patch.youtube);
    if (!handle || !/^(?:(?:channel|c|user)\/)?[a-zA-Z0-9._-]+$/.test(handle)) throw new Error("Invalid YouTube identifier.");
    patch.youtube = handle;
  }
  if (patch.spotify) {
    const id = normalizeSpotifyArtistId(patch.spotify);
    if (!id) throw new Error("Provide a Spotify artist ID or artist URL.");
    patch.spotify = id;
  }
  return patch;
}

export function requireFieldEvidence(fields: string[], evidence: Evidence) {
  const missing = fields.filter(field => !evidence.some(item => item.field === field));
  if (missing.length) throw new Error(`Field-level evidence is required for: ${missing.join(", ")}.`);
}
