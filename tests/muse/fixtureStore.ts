import { randomUUID } from "node:crypto";
import type { MuseStore, MuseTransaction, Proposal, MutationResult, Dependencies } from "../../src/lib/muse/service";
import type { Row, ReadableKind } from "../../src/lib/muse/schema";

type State = {
  records: Record<string, Row>;
  proposals: Record<string, Proposal>;
  effects: Record<string, Dependencies>;
  audits: Array<{ key: string; fingerprint: string; result: MutationResult; ownerId?: string; workingSnapshot?: Proposal }>;
};
export class FixtureStore implements MuseStore {
  state: State = { records: {}, proposals: {}, effects: {}, audits: [] };
  private pending: Promise<unknown> = Promise.resolve();
  seed(kind: ReadableKind, row: Row) { this.state.records[`${kind}:${row.id}`] = structuredClone(row); }
  read(kind: ReadableKind, id: string) { return structuredClone(this.state.records[`${kind}:${id}`] ?? null); }
  async transaction<T>(fn: (tx: MuseTransaction) => Promise<T>): Promise<T> {
    const run = this.pending.then(async () => {
      const next = structuredClone(this.state);
      const recordKey = (kind: ReadableKind, row: Row) => `${kind}:${row.id}`;
      const result = await fn({
        findBiography: async (owner, locale) => structuredClone(Object.entries(next.records).find(([key, row]) => key.startsWith("biographies:") && row.owner_artist_id === owner && row.locale === locale)?.[1] ?? null),
        workingForProfile: async id => structuredClone(Object.values(next.proposals).find(p => p.action === "working_draft" && p.recordId === id) ?? null),
        workingForRecord: async (kind, id) => structuredClone(Object.values(next.proposals).find(p => p.action === "working_draft" && ((p.status === "requested" && (p.patch.changes as Array<{kind:string;recordId:string}>).some(c => c.kind === kind && c.recordId === id)) || Boolean((p.patch.resolvedIds as Record<string, string> | undefined)?.[id]))) ?? null),
        saveWorkingDraft: async proposal => { next.proposals[proposal.id] = structuredClone(proposal); },
        get: async (kind, id) => structuredClone(next.records[`${kind}:${id}`] ?? null),
        dependencies: async (kind, row) => kind === "biographies"
          ? { owner_is_not_draft: next.records[`artists:${row.owner_artist_id}`]?.status === "draft" ? 0 : 1 }
          : structuredClone(next.effects[row.id] ?? {}),
        validate: async (kind, row) => {
          if (kind === "artists") {
            const genres = [row.primary_genre, ...(Array.isArray(row.genres) ? row.genres : [])].filter(Boolean);
            if (genres.some(g => !["merengue", "bachata"].includes(String(g)))) throw new Error("Use only the existing frozen genres taxonomy.");
            if (Array.isArray(row.genres) && row.genres.includes(row.primary_genre)) throw new Error("Additional genres must not repeat the primary genre.");
          }
        },
        create: async (kind, row) => {
          if (kind === "biographies" && Object.entries(next.records).some(([key, existing]) => key.startsWith("biographies:") && existing.owner_artist_id === row.owner_artist_id && existing.locale === row.locale)) throw new Error("Biography revision conflict.");
          const saved = { ...row, revision: 1 };
          next.records[recordKey(kind, saved)] = saved;
          return structuredClone(saved);
        },
        update: async (kind, before, patch) => {
          const saved = { ...before, ...patch, revision: Number(before.revision ?? 0) + 1 };
          next.records[recordKey(kind, before)] = saved;
          return structuredClone(saved);
        },
        remove: async (kind, before) => { delete next.records[recordKey(kind, before)]; },
        publicArtistSlugs: async (kind, before, after) => {
          if (kind === "biographies") {
            const owner = next.records[`artists:${after?.owner_artist_id ?? before.owner_artist_id}`];
            return owner?.status === "published" ? [String(owner.slug)] : [];
          }
          return before.status === "published" || after?.status === "published" ? [...new Set([before.slug, after?.slug].filter((s): s is string => typeof s === "string"))] : [];
        },
        proposal: async id => structuredClone(next.proposals[id] ?? null),
        putProposal: async proposal => { next.proposals[proposal.id] = structuredClone(proposal); },
        pendingForProfile: async id => structuredClone(Object.values(next.proposals).filter(p => p.status === "requested" && (p.kind === "artists" ? p.recordId : String(p.patch.owner_artist_id ?? p.before.owner_artist_id ?? p.before.id)) === id)),
        supersede: async (ids, replacement, reason) => { for (const id of ids) if (next.proposals[id]?.status === "requested") next.proposals[id] = { ...next.proposals[id], status: "superseded", supersededBy: replacement, supersededReason: reason }; },
        replay: async (key, fingerprint) => {
          const audit = next.audits.find(a => a.key === key);
          if (audit && audit.fingerprint !== fingerprint) throw new Error("Idempotency key already belongs to a different request.");
          return audit ? structuredClone(audit.result) : null;
        },
        audit: async (key, fingerprint, result, _before, _reason, _evidence, ownerId, workingSnapshot) => {
          next.audits.push(structuredClone({ key, fingerprint, result, ownerId, workingSnapshot }));
        },
      });
      this.state = next;
      return result;
    });
    this.pending = run.catch(() => undefined);
    return run;
  }
  async search(kind: ReadableKind, query: string, limit: number) {
    return Object.entries(this.state.records).filter(([key, row]) => key.startsWith(`${kind}:`) && JSON.stringify(row).includes(query)).slice(0, limit).map(([, row]) => structuredClone(row));
  }
  async proposals() { return structuredClone(Object.values(this.state.proposals).filter(p => p.status === "requested")); }
  async proposalHistory(id: string) { return structuredClone(Object.values(this.state.proposals).filter(p => (p.kind === "artists" ? p.recordId : String(p.patch.owner_artist_id ?? p.before.owner_artist_id ?? p.before.id)) === id)); }
  async recentDraftArtists() {
    const ids = new Set(this.state.audits.flatMap(audit => audit.result.record ? [String(audit.result.record.owner_artist_id ?? audit.result.record.id)] : []));
    return structuredClone(Object.entries(this.state.records).filter(([key, row]) => key.startsWith("artists:") && row.status === "draft" && ids.has(row.id)).map(([, row]) => row));
  }
  async reviewContext(ids: string[], includeBiographies = true) {
    return { artists: structuredClone(Object.entries(this.state.records).filter(([key, row]) => key.startsWith("artists:") && ids.includes(row.id)).map(([, row]) => row)),
      biographies: includeBiographies ? structuredClone(Object.entries(this.state.records).filter(([key, row]) => key.startsWith("biographies:") && ids.includes(String(row.owner_artist_id))).map(([, row]) => row)) : [] };
  }
}
export const artistId = "1d195fde-1111-4111-8111-111111111111";
export const bioId = "2d195fde-2222-4222-8222-222222222222";
export const ownerId = "3d195fde-3333-4333-8333-333333333333";
export function fixture(status = "draft") {
  const store = new FixtureStore();
  store.seed("artists", { id: artistId, name: "Local fixture artist", slug: "local-fixture-artist", status, revision: 1 });
  return store;
}
export const document = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "A local test biography." }] }] };
export function evidence(...fields: string[]) { return fields.map(field => ({ field, source: "https://example.test/fixture", claim: `Synthetic fixture for ${field}, not catalog research.` })); }
export function manifest(...fields: string[]) { return { reason: "Local fixture verification", evidence: evidence(...fields), idempotencyKey: randomUUID() }; }
export function seedBiography(store: FixtureStore, status = "draft") {
  store.seed("biographies", { id: bioId, owner_artist_id: artistId, document_type: "artist_biography", locale: "en", schema_version: 1, status, revision: 1, document });
}
