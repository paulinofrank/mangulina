import { Pool, type PoolClient } from "pg";
import { getMusePoolConfig, type MuseEnvironment } from "./config";
import { parsePatch, type ReadableKind, type Row, type WritableKind } from "./schema";
import type { Dependencies, MuseStore, MuseTransaction, MutationResult, Proposal } from "./service";
import { revision } from "./service";
import { collectEditorialReferences } from "@/lib/editorial/references";

const tables: Record<ReadableKind, { table: string; title: string }> = {
  artists: { table: "artists", title: "name" },
  biographies: { table: "editorial_documents", title: "locale" },
  recordings: { table: "recordings", title: "title" },
  releases: { table: "releases", title: "title" },
  works: { table: "works", title: "preferred_title" },
  genres: { table: "genres", title: "name" },
};
const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const rowOf = (rows: Array<{ row: Row }>) => rows[0]?.row ?? null;
const proposalValue = `(metadata->'muse_proposal') || jsonb_build_object('createdAt', COALESCE(metadata->'muse_proposal'->>'createdAt', requested_at::text), 'status', CASE WHEN status='cancelled' THEN 'superseded' ELSE status END)`;
const profileValue = `CASE WHEN metadata->'muse_proposal'->>'kind'='artists' THEN metadata->'muse_proposal'->>'recordId' ELSE COALESCE(metadata->'muse_proposal'->'patch'->>'owner_artist_id',metadata->'muse_proposal'->'before'->>'owner_artist_id',metadata->'muse_proposal'->'before'->>'id') END`;

export class PostgresMuseStore implements MuseStore {
  private readonly pool: Pool;
  constructor(env: MuseEnvironment = process.env, pool?: Pool) {
    const config = getMusePoolConfig(env);
    this.pool = pool ?? new Pool(config);
  }
  close() { return this.pool.end(); }
  async transaction<T>(fn: (tx: MuseTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
      // One integration writer across both the MCP process and the Next admin.
      // Existing editor writes are also protected by row locks and snapshots.
      await client.query("SELECT pg_advisory_xact_lock(183641205, 1)");
      const result = await fn(new PostgresTransaction(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try { await client.query("ROLLBACK"); }
      catch {
        broken = true;
        throw new Error("Transaction outcome could not be confirmed. Stop and inspect the database before retrying.", { cause: error });
      }
      if (error && typeof error === "object" && "code" in error && error.code === "40001") throw new Error("Revision conflict. Re-read and reconcile; do not retry automatically.");
      throw error;
    } finally { client.release(broken); }
  }
  async search(kind: ReadableKind, query: string, limit: number) {
    const { table, title } = tables[kind];
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    const { rows } = await this.pool.query<{ row: Row }>(
      `SELECT to_jsonb(t) AS row FROM public.${quote(table)} t WHERE ${quote(title)} ILIKE $1 ORDER BY ${quote(title)}, id LIMIT $2`,
      [pattern, Math.min(Math.max(limit, 1), 50)],
    );
    return rows.map(r => r.row);
  }
  async proposals() {
    const { rows } = await this.pool.query<{ proposal: Proposal }>(
      `SELECT ${proposalValue} AS proposal FROM public.editorial_decisions WHERE decision_type='muse.record_change' AND status='requested' ORDER BY requested_at DESC,id DESC LIMIT 201`,
    );
    if (rows.length > 200) throw new Error("The pending proposal set exceeds the bounded review scope.");
    return rows.map(row => row.proposal).reverse();
  }
  async proposalHistory(artistId: string) {
    const { rows } = await this.pool.query<{ proposal: Proposal }>(`SELECT ${proposalValue} AS proposal FROM public.editorial_decisions
      WHERE decision_type='muse.record_change' AND (${profileValue})=$1 ORDER BY requested_at DESC,id DESC LIMIT 100`, [artistId]);
    return rows.map(row => row.proposal).reverse();
  }
  async recentDraftArtists() {
    const { rows } = await this.pool.query<{ row: Row }>(`WITH recent AS (
      SELECT COALESCE(metadata->'result'->'record'->>'owner_artist_id', metadata->'result'->'record'->>'id') AS artist_id
      FROM public.editorial_audit_events WHERE metadata->>'integration'='muse' AND metadata->'result'->'record' IS NOT NULL
      ORDER BY occurred_at DESC, id DESC LIMIT 200
    ) SELECT to_jsonb(a) AS row FROM public.artists a
      WHERE a.status='draft' AND a.id::text IN (SELECT artist_id FROM recent)
      ORDER BY a.updated_at DESC NULLS LAST, a.id LIMIT 50`);
    return rows.map(row => row.row);
  }
  async reviewContext(ids: string[], includeBiographies = true) {
    if (ids.length > 100 || ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Review scope exceeds the bounded artist set.");
    if (!ids.length) return { artists: [], biographies: [] };
    const [artists, biographies] = await Promise.all([
      this.pool.query<{ row: Row }>("SELECT to_jsonb(a) AS row FROM public.artists a WHERE id=ANY($1::uuid[]) LIMIT 100", [ids]),
      includeBiographies ? this.pool.query<{ row: Row }>("SELECT to_jsonb(d) AS row FROM public.editorial_documents d WHERE owner_artist_id=ANY($1::uuid[]) AND document_type='artist_biography' LIMIT 201", [ids]) : Promise.resolve({ rows: [] }),
    ]);
    if (biographies.rows.length > 200) throw new Error("Biography review scope exceeds the bounded set.");
    return { artists: artists.rows.map(row => row.row), biographies: biographies.rows.map(row => row.row) };
  }
}

class PostgresTransaction implements MuseTransaction {
  constructor(private readonly db: PoolClient) {}
  async findBiography(ownerId: string, locale: string) {
    const { rows } = await this.db.query<{ row: Row }>("SELECT to_jsonb(d) AS row FROM public.editorial_documents d WHERE owner_artist_id=$1 AND locale=$2 AND document_type='artist_biography' LIMIT 2 FOR UPDATE", [ownerId, locale]);
    if (rows.length > 1) throw new Error("Duplicate biography identities require editorial review.");
    return rowOf(rows);
  }
  async workingForProfile(artistId: string) {
    const { rows } = await this.db.query<{ proposal: Proposal }>(`SELECT ${proposalValue} AS proposal FROM public.editorial_decisions
      WHERE decision_type='muse.record_change' AND metadata->'muse_proposal'->>'action'='working_draft'
      AND metadata->'muse_proposal'->>'recordId'=$1 ORDER BY requested_at DESC,id DESC LIMIT 2 FOR UPDATE`, [artistId]);
    if (rows.length > 1) throw new Error("Multiple working draft identities require editorial review.");
    return rows[0]?.proposal ?? null;
  }
  async workingForRecord(kind: WritableKind, id: string) {
    const { rows } = await this.db.query<{ proposal: Proposal }>(`SELECT ${proposalValue} AS proposal FROM public.editorial_decisions
      WHERE decision_type='muse.record_change' AND metadata->'muse_proposal'->>'action'='working_draft'
      AND ((status='requested' AND EXISTS (SELECT 1 FROM jsonb_array_elements(metadata->'muse_proposal'->'patch'->'changes') c WHERE c->>'kind'=$1 AND c->>'recordId'=$2))
        OR ($1='biographies' AND (metadata->'muse_proposal'->'patch'->'resolvedIds') ? $2))
      LIMIT 2 FOR UPDATE`, [kind, id]);
    if (rows.length > 1) throw new Error("Ambiguous working record identity.");
    return rows[0]?.proposal ?? null;
  }
  async saveWorkingDraft(proposal: Proposal) {
    if (proposal.action !== "working_draft" || proposal.status !== "requested") throw new Error("Invalid working draft save.");
    const result = await this.db.query(`INSERT INTO public.editorial_decisions(id,decision_type,status,reason,requires_independent_approval,previous_canonical_state,resulting_canonical_state,metadata)
      VALUES($1,'muse.record_change','requested',$2,true,$3::jsonb,$4::jsonb,$5::jsonb)
      ON CONFLICT(id) DO UPDATE SET status='requested',reason=EXCLUDED.reason,previous_canonical_state=EXCLUDED.previous_canonical_state,
      resulting_canonical_state=EXCLUDED.resulting_canonical_state,metadata=EXCLUDED.metadata,approved_by=NULL,decided_by=NULL,decided_at=NULL
      WHERE editorial_decisions.decision_type='muse.record_change'
      AND editorial_decisions.metadata->'muse_proposal'->>'action'='working_draft'
      AND editorial_decisions.metadata->'muse_proposal'->>'recordId'=$6`,
    [proposal.id, proposal.reason, JSON.stringify(proposal.before), JSON.stringify(proposal.patch), JSON.stringify({ integration: "muse", muse_proposal: proposal }), proposal.recordId]);
    if (result.rowCount !== 1) throw new Error("Working draft identity conflict. No catalog changes applied.");
  }
  async get(kind: ReadableKind, id: string) {
    const { table } = tables[kind];
    if (kind === "biographies") {
      const { rows } = await this.db.query<{ owner_artist_id: string }>("SELECT owner_artist_id FROM public.editorial_documents WHERE id=$1", [id]);
      if (rows[0]) await this.get("artists", rows[0].owner_artist_id);
    }
    // Genre IDs use the existing numeric taxonomy; all other exposed IDs UUIDs.
    const { rows } = await this.db.query<{ row: Row }>(`SELECT to_jsonb(t) AS row FROM public.${quote(table)} t WHERE id=$1 FOR UPDATE`, [id]);
    return rowOf(rows);
  }
  async dependencies(kind: WritableKind, row: Row): Promise<Dependencies> {
    if (kind === "biographies") {
      const owner = await this.get("artists", String(row.owner_artist_id));
      return { owner_is_not_draft: owner?.status === "draft" ? 0 : 1, owner_records: owner ? [JSON.stringify({ id: owner.id, revision: revision(owner) })] : [] };
    }
    // Inventory every existing FK to artists, including future relations. Never
    // silently cascade-delete or infer a draft artist is an isolated record.
    const { rows: foreignKeys } = await this.db.query<{ table_name: string; column_name: string }>(`
      SELECT DISTINCT child.relname AS table_name, a.attname AS column_name
      FROM pg_constraint c JOIN pg_class child ON child.oid=c.conrelid
      JOIN pg_namespace ns ON ns.oid=child.relnamespace
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
      WHERE c.contype='f' AND c.confrelid='public.artists'::regclass
        AND ns.nspname='public' AND cardinality(c.conkey)=1`);
    const { rows: composite } = await this.db.query<{ present: boolean }>("SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid='public.artists'::regclass AND cardinality(conkey)>1) AS present");
    if (composite[0]?.present) throw new Error("Composite artist dependencies require a human inventory before Muse can change this record.");
    const dependencies: Dependencies = {};
    for (const fk of foreignKeys) {
      const { rows } = await this.db.query<{ row: Row }>(
        `SELECT to_jsonb(t) AS row FROM public.${quote(fk.table_name)} t WHERE ${quote(fk.column_name)}=$1 LIMIT 51 FOR SHARE`, [row.id],
      );
      if (rows.length > 50) throw new Error("More than 50 dependent records require a separately scoped human review. No changes were made.");
      const key = `${fk.table_name}.${fk.column_name}`;
      for (const { row: dependent } of rows) {
        // A draft's own unpublished biographies are in the same workspace,
        // but still inventoried and locked against concurrent publication.
        const category = key + (fk.table_name === "editorial_documents" && dependent.status === "draft" ? ".draft" : "");
        dependencies[category] = Number(dependencies[category] ?? 0) + 1;
        const recordsKey = `${category}.records`;
        const records = (dependencies[recordsKey] ?? []) as string[];
        records.push(JSON.stringify({ id: dependent.id ?? null, revision: revision(dependent) }));
        dependencies[recordsKey] = records.sort();
      }
    }
    return dependencies;
  }
  async validate(kind: WritableKind, row: Row) {
    if (kind === "biographies") {
      const { document } = parsePatch("biographies", { document: row.document });
      for (const reference of collectEditorialReferences(1, document)) {
        if (!await this.get("artists", reference.targetArtistId)) throw new Error("Biography references a missing artist.");
      }
      return;
    }
    const genreValues = [row.primary_genre, ...(Array.isArray(row.genres) ? row.genres : [])].filter((v): v is string => typeof v === "string" && !!v);
    if (Array.isArray(row.occupations) && (row.occupations.includes(row.primary_role) || row.primary_role === "singer" && row.occupations.includes("vocalist"))) throw new Error("Additional occupations must not repeat the primary role.");
    if (Array.isArray(row.genres) && row.genres.includes(row.primary_genre)) throw new Error("Additional genres must not repeat the primary genre.");
    if (genreValues.length) {
      const { rows } = await this.db.query<{ slug: string }>("SELECT slug FROM public.genres WHERE slug=ANY($1::text[])", [genreValues]);
      const allowed = new Set(rows.map(r => r.slug));
      if (genreValues.some(value => !allowed.has(value))) throw new Error("Use only the existing frozen genres taxonomy.");
    }
    if (Array.isArray(row.instruments) && row.instruments.length) {
      const codes = row.instruments.filter(v => v !== "voice");
      if (codes.length) {
        const { rows } = await this.db.query<{ code: string }>("SELECT code FROM public.instruments WHERE code=ANY($1::text[])", [codes]);
        const allowed = new Set(rows.map(r => r.code));
        if (codes.some(code => !allowed.has(String(code)))) throw new Error("Use only the existing instruments catalog.");
      }
    }
  }
  async create(kind: WritableKind, row: Row) {
    if (kind === "biographies") {
      await this.db.query("SELECT * FROM public.upsert_editorial_document($1,$2,$3,$4,$5,$6::jsonb,$7)", ["artist_biography", row.owner_artist_id, row.locale, 1, "draft", JSON.stringify(row.document), 0]);
      const { rows } = await this.db.query<{ row: Row }>("SELECT to_jsonb(d) AS row FROM public.editorial_documents d WHERE owner_artist_id=$1 AND locale=$2 AND document_type='artist_biography'", [row.owner_artist_id, row.locale]);
      if (!rows[0]) throw new Error("Biography write returned no record.");
      return rows[0].row;
    }
    const columns = Object.keys(row);
    const { rows } = await this.db.query<{ row: Row }>(
      `INSERT INTO public.artists AS t (${columns.map(quote).join(",")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(",")}) RETURNING to_jsonb(t) AS row`,
      columns.map(column => column === "occupations" ? JSON.stringify(row[column]) : row[column]),
    );
    return rows[0].row;
  }
  async update(kind: WritableKind, before: Row, patch: Record<string, unknown>) {
    if (kind === "biographies") {
      const next = { ...before, ...patch };
      await this.db.query("SELECT * FROM public.upsert_editorial_document($1,$2,$3,$4,$5,$6::jsonb,$7)", ["artist_biography", before.owner_artist_id, before.locale, 1, next.status, JSON.stringify(next.document), before.revision]);
    } else {
      const columns = Object.keys(patch);
      await this.db.query(`UPDATE public.artists SET ${columns.map((column, i) => `${quote(column)}=$${i + 1}`).join(",")} WHERE id=$${columns.length + 1}`, [...columns.map(c => c === "occupations" ? JSON.stringify(patch[c]) : patch[c]), before.id]);
    }
    const record = await this.get(kind, before.id);
    if (!record) throw new Error("The saved record could not be read.");
    return record;
  }
  async remove(kind: WritableKind, before: Row) {
    // Governed service checks dependencies before reaching this point.
    await this.db.query(`DELETE FROM public.${quote(tables[kind].table)} WHERE id=$1`, [before.id]);
  }
  async publicArtistSlugs(kind: WritableKind, before: Row, after: Row | undefined) {
    const slugs = new Set<string>();
    const add = (row: Row | undefined) => {
      if (!row) return;
      for (const slug of [row.slug, ...(Array.isArray(row.slug_history) ? row.slug_history : [])]) {
        if (typeof slug === "string" && slug) slugs.add(slug);
      }
    };
    if (kind === "biographies") {
      const owner = await this.get("artists", String(after?.owner_artist_id ?? before.owner_artist_id));
      if (owner?.status === "published") add(owner);
    } else if (before.status === "published" || after?.status === "published") {
      add(before); add(after);
      const { rows } = await this.db.query<{ row: Row }>(`SELECT DISTINCT to_jsonb(a) AS row
        FROM public.editorial_entity_references r JOIN public.editorial_documents d ON d.id=r.editorial_document_id
        JOIN public.artists a ON a.id=d.owner_artist_id
        WHERE r.target_artist_id=$1 AND d.status='published' AND a.status='published' LIMIT 51`, [before.id]);
      if (rows.length > 50) throw new Error("Public reference refresh exceeds the approved bounded scope.");
      for (const row of rows) add(row.row);
    }
    return [...slugs].sort();
  }
  async proposal(id: string) {
    const { rows } = await this.db.query<{ proposal: Proposal }>(`SELECT ${proposalValue} AS proposal FROM public.editorial_decisions WHERE id=$1 AND decision_type='muse.record_change' FOR UPDATE`, [id]);
    return rows[0]?.proposal ?? null;
  }
  async pendingForProfile(artistId: string) {
    const { rows } = await this.db.query<{ proposal: Proposal }>(`SELECT ${proposalValue} AS proposal FROM public.editorial_decisions
      WHERE decision_type='muse.record_change' AND status='requested' AND (${profileValue})=$1
      ORDER BY requested_at,id LIMIT 101 FOR UPDATE`, [artistId]);
    if (rows.length > 100) throw new Error("This profile has too many pending requests for a bounded revision. Ask the owner to review its history.");
    return rows.map(row => row.proposal);
  }
  async supersede(ids: string[], replacement: string, reason: string) {
    if (!ids.length) return;
    await this.db.query(`UPDATE public.editorial_decisions SET status='cancelled',
      metadata=jsonb_set(metadata,'{muse_proposal}',metadata->'muse_proposal' || jsonb_build_object('status','superseded','supersededBy',$2::text,'supersededReason',$3::text))
      WHERE id=ANY($1::uuid[]) AND decision_type='muse.record_change' AND status='requested'`, [ids, replacement, reason]);
  }
  async putProposal(proposal: Proposal, ownerId?: string) {
    if (!ownerId) {
      await this.db.query(`INSERT INTO public.editorial_decisions(id,decision_type,status,reason,requires_independent_approval,previous_canonical_state,resulting_canonical_state,metadata)
        VALUES($1,'muse.record_change','requested',$2,true,$3::jsonb,$4::jsonb,$5::jsonb)`,
      [proposal.id, proposal.reason, JSON.stringify(proposal.before), JSON.stringify(proposal.patch), JSON.stringify({ integration: "muse", muse_proposal: proposal })]);
    } else {
      await this.db.query(`UPDATE public.editorial_decisions SET status=$2, approved_by=CASE WHEN $2='executed' THEN $3::uuid ELSE NULL END, decided_by=$3, decided_at=now(), metadata=jsonb_set(metadata,'{muse_proposal}',$4::jsonb) WHERE id=$1 AND status='requested'`,
      [proposal.id, proposal.status, ownerId, JSON.stringify(proposal)]);
    }
  }
  async replay(key: string, fingerprint: string) {
    const { rows } = await this.db.query<{ metadata: { fingerprint: string; result: MutationResult } }>("SELECT metadata FROM public.editorial_audit_events WHERE metadata->>'integration'='muse' AND metadata->>'muse_key'=$1 LIMIT 1", [key]);
    if (!rows[0]) return null;
    if (rows[0].metadata.fingerprint !== fingerprint) throw new Error("Idempotency key already belongs to a different request.");
    return rows[0].metadata.result;
  }
  async audit(key: string, fingerprint: string, result: MutationResult, before: Row | null, reason: string, evidence: Proposal["evidence"], ownerId?: string, workingSnapshot?: Proposal) {
    await this.db.query(`INSERT INTO public.editorial_audit_events(event_type,actor_type,decision_id,row_id,before_state,after_state,reason,metadata,actor_user_id)
      VALUES($1,$8,$2,$3,$4::jsonb,$5::jsonb,$6,$7::jsonb,$9)`,
    [`muse.${result.outcome}`, result.proposal?.id ?? null, result.record?.id ?? before?.id ?? null, JSON.stringify(before), JSON.stringify(result.record ?? result.proposal?.patch ?? null), reason,
      JSON.stringify(json({ integration: "muse", muse_key: key, fingerprint, result, evidence, working_snapshot: workingSnapshot })), ownerId ? "human_editor" : "service_process", ownerId ?? null]);
  }
}
