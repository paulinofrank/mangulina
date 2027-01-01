import type { ArtistProfileData } from "@/lib/artistApi";
import type { Proposal } from "./service";
import type { Row } from "./schema";
import type { ResolvedEditorialDocument } from "@/types/editorialDocument";
import { validateEditorialDocument } from "@/lib/editorial/validate";
import { getLegacyArtistBiography } from "@/lib/editorial/biographyFallback";
import type { ReviewHistoryEntry } from "./proposalLifecycle";

export type ReviewProfile = { id: string; name: string; status: string; requestIds: string[]; recentDraft: boolean };
export type ReviewPreview = {
  artist: ArtistProfileData; proposalId: string | null; stale: boolean; photoProposalId: string | null; photoRevision?: string;
  biography: { document: ResolvedEditorialDocument | null; legacy: string | null; status: string; locale: "en" | "es" };
  history?: ReviewHistoryEntry[];
};
export function proposalArtistId(proposal: Proposal) {
  return proposal.kind === "artists" ? proposal.recordId : String(proposal.patch.owner_artist_id ?? proposal.before.owner_artist_id ?? proposal.before.id);
}
export function reviewProfiles(artists: Row[], drafts: Row[], proposals: Proposal[]): ReviewProfile[] {
  const byId = new Map([...drafts, ...artists].map(row => [row.id, row]));
  for (const p of proposals) {
    const id = proposalArtistId(p);
    if (!byId.has(id)) byId.set(id, { id, name: p.kind === "artists" ? p.before.name : id, status: p.kind === "artists" ? p.before.status : "draft" });
  }
  return [...byId.values()].map(row => ({ id: row.id, name: String(row.name ?? row.id), status: String(row.status ?? "draft"), requestIds: proposals.filter(p => proposalArtistId(p) === row.id).map(p => p.id), recentDraft: drafts.some(d => d.id === row.id) }))
    .sort((a, b) => Number(b.requestIds.length > 0) - Number(a.requestIds.length > 0) || a.name.localeCompare(b.name));
}
export function artistForPreview(row: Row): ArtistProfileData {
  const text = (key: string) => typeof row[key] === "string" ? row[key] : null;
  const number = (key: string) => typeof row[key] === "number" ? row[key] : null;
  const array = (key: string) => Array.isArray(row[key]) ? row[key].filter((v): v is string => typeof v === "string") : [];
  const values = (key: string): string[] | Record<string, unknown> | null => Array.isArray(row[key]) ? array(key) : row[key] && typeof row[key] === "object" ? row[key] as Record<string, unknown> : null;
  const type = typeof row.type === "string" && ["solo_artist", "person", "duo", "group", "orchestra", "choir", "collective", "other"].includes(row.type) ? row.type as ArtistProfileData["type"] : null;
  return { id: row.id, name: String(row.name ?? ""), slug: String(row.slug ?? ""), type,
    first_name: text("first_name"), middle_name: text("middle_name"), last_name: text("last_name"), second_last_name: text("second_last_name"), stage_name: text("stage_name"),
    date_of_birth: text("date_of_birth"), date_of_death: text("date_of_death"), birth_place: text("birth_place"), province: text("province"),
    primary_role: text("primary_role"), primary_genre: text("primary_genre"), website: text("website"), youtube: text("youtube"), facebook: text("facebook"), instagram: text("instagram"), spotify: text("spotify"),
    bio_en: text("bio_en"), bio_es: text("bio_es"), image_updated_at: text("image_updated_at"),
    ended: typeof row.ended === "boolean" ? row.ended : null, views: null, has_image: row.has_image === true,
    death_year: number("death_year"), formation_year: number("formation_year"), dissolution_year: number("dissolution_year"),
    occupations: values("occupations"), instruments: values("instruments"),
    genres: array("genres"), artist_tags: array("artist_tags"), aliases: array("aliases"), pseudonyms: array("pseudonyms"), awards: [],
  };
}
export function buildReviewPreview(artist: Row, documents: Row[], proposal: Proposal | undefined, stale: boolean, locale: "en" | "es"): ReviewPreview {
  // Preview exactly one request. Never implicitly combine other approvals.
  let projected = artist;
  let bios = documents.filter(row => row.owner_artist_id === artist.id);
  const active = !stale ? proposal : undefined;
  if (active?.kind === "artists" && active.action === "edit") projected = { ...artist, ...active.patch };
  if (active?.kind === "artists" && active.action === "publish") projected = { ...artist, status: "published" };
  if (active?.kind === "biographies" && active.action !== "duplicate_flag" && active.action !== "photo" && active.action !== "delete") {
    const existing = bios.find(row => row.id === active.recordId);
    const next = active.action === "create" ? active.patch as Row : existing ? { ...existing, ...active.patch, ...(active.action === "publish" ? { status: "published" } : {}) } : undefined;
    bios = bios.filter(row => row.id !== active.recordId);
    if (next) bios = [...bios, next];
  }
  const bio = bios.find(row => row.locale === locale) ?? (locale === "es" ? bios.find(row => row.locale === "en") : undefined);
  let document: ResolvedEditorialDocument | null = null;
  if (bio) {
    const validated = validateEditorialDocument(1, bio.document);
    if (!validated.ok) throw new Error("The biography is not valid for preview. Open the editor to inspect it.");
    document = { id: bio.id, documentType: "artist_biography", ownerArtistId: artist.id, locale: bio.locale === "es" ? "es" : "en", schemaVersion: 1, revision: Number(bio.revision ?? 0), document: validated.document, references: {}, integrityIssues: [] };
  }
  return { artist: artistForPreview(projected), proposalId: proposal?.id ?? null, stale,
    photoProposalId: active?.action === "photo" ? active.id : null,
    biography: { document, legacy: document ? null : getLegacyArtistBiography(locale, String(projected.bio_en ?? ""), String(projected.bio_es ?? "")), status: String(bio?.status ?? "legacy"), locale: document?.locale ?? locale } };
}
