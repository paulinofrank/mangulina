import type { Evidence, Row, WritableKind } from "./schema";
import type { Dependencies, Proposal } from "./service";
import type { PhotoSpec } from "./photos";
import { revision } from "./revision";

export type DraftChange = {
  kind: WritableKind; recordId: string; before: Row | null;
  patch: Record<string, unknown>; publish: boolean;
  dependencies: Dependencies; evidence: Evidence; reason: string;
};
export type DraftPhoto = { spec: PhotoSpec; before: Row; evidence: Evidence; reason: string; legacyPhotoId?: string };
export type DraftData = { version: number; changes: DraftChange[]; photo?: DraftPhoto; legacyIds: string[]; resolvedIds?: Record<string, string> };
export type DraftConflict = { recordId: string; kind: WritableKind; field: string };
export type DraftSummary = { id: string; revision: string; version: number; applied: false };
export const summary = (p: Proposal): DraftSummary => ({ id: p.id, revision: revision(p), version: dataOf(p).version, applied: false });
export function dataOf(p: Proposal): DraftData {
  const data = p.patch as unknown as DraftData;
  if (p.action !== "working_draft" || !Number.isInteger(data.version) || data.version < 1 || !Array.isArray(data.changes) || data.changes.length > 3 || !Array.isArray(data.legacyIds)) throw new Error("Invalid profile working draft.");
  return data;
}
export function draftId(artistId: string) {
  const hash = revision({ museWorkingDraft: artistId });
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
export function same(a: unknown, b: unknown) { return revision(a) === revision(b); }
export function fieldConflicts(change: DraftChange, current: Row | null): DraftConflict[] {
  if (!change.before) return current ? [{ recordId: change.recordId, kind: change.kind, field: "new_record_already_exists" }] : [];
  if (!current) return [{ recordId: change.recordId, kind: change.kind, field: "record_missing" }];
  const fields = Object.keys(change.patch).filter(key => !same(current[key], change.before?.[key]) && !same(current[key], change.patch[key]));
  if (!["draft", "published"].includes(String(current.status))) fields.push("status");
  return [...new Set(fields)].map(field => ({ recordId: change.recordId, kind: change.kind, field }));
}

// Compare shared relationships, not an artist's analytics or the other biography
// being approved in this same transaction. New/changed external dependencies
// require a fresh owner review; they never discard the working content.
export function sharedScope(dependencies: Dependencies) {
  return Object.fromEntries(Object.entries(dependencies).filter(([key]) =>
    !/^(?:owner_|editorial_documents\.owner_artist_id|artist_view_events\.|artist_daily_views\.|artist_views\.)/.test(key)));
}

export function emptyDraft(artist: Row, previous?: Proposal): Proposal {
  return { id: previous?.id ?? draftId(artist.id), kind: "artists", recordId: artist.id, action: "working_draft", before: artist,
    patch: { version: previous ? dataOf(previous).version : 1, changes: [], legacyIds: [], resolvedIds: previous ? dataOf(previous).resolvedIds ?? {} : {} }, dependencies: {}, evidence: [], reason: "Profile working draft", status: "requested", createdAt: previous?.createdAt ?? new Date().toISOString() };
}
