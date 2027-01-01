import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { PostgresMuseStore } from "../../src/lib/muse/postgres";
import { artistId } from "./fixtureStore";

type Call = { sql: string; values?: unknown[] };
function connection(respond: (sql: string, values?: unknown[]) => unknown[] = () => []) {
  const calls: Call[] = [];
  let released = false;
  const client = {
    query: async (sql: string, values?: unknown[]) => { calls.push({ sql, values }); return { rows: respond(sql, values), rowCount: 1 }; },
    release: () => { released = true; },
  };
  // A deliberately tiny pg fixture: no real socket or database is opened.
  const pool = { connect: async () => client, query: client.query, end: async () => {} } as unknown as Pool;
  const store = new PostgresMuseStore({ DATABASE_URL: "postgres://127.0.0.1:54322/postgres", SUPABASE_URL: "http://127.0.0.1:54321" }, pool);
  return { store, calls, released: () => released };
}

test("PostgreSQL transactions commit only after the complete operation, including audit", async () => {
  const db = connection();
  await db.store.transaction(async tx => {
    await tx.audit("fixture-key", "fixture-fingerprint", { outcome: "saved" }, null, "Fixture write", []);
  });
  assert.equal(db.calls[0].sql, "BEGIN ISOLATION LEVEL SERIALIZABLE");
  assert.match(db.calls[1].sql, /pg_advisory_xact_lock/);
  assert.match(db.calls[2].sql, /INSERT INTO public.editorial_audit_events/);
  assert.equal(db.calls.at(-1)?.sql, "COMMIT");
  assert.ok(db.released());
});

test("review context reads only named artist UUIDs and skips biography reads for the profile list", async () => {
  const db = connection(sql => sql.includes("FROM public.artists") ? [{ row: { id: artistId, name: "Private draft", status: "draft" } }] : []);
  const context = await db.store.reviewContext([artistId], false);
  assert.equal(context.artists[0].id, artistId);
  assert.equal(db.calls.length, 1);
  assert.deepEqual(db.calls[0].values, [[artistId]]);
  assert.match(db.calls[0].sql, /id=ANY\(\$1::uuid\[\]\)/);
  await assert.rejects(db.store.reviewContext(Array(101).fill(artistId)), /bounded artist set/);
  await assert.rejects(db.store.reviewContext(["not-an-artist-id"]), /bounded artist set/);
  assert.equal(db.calls.length, 1);
});

test("write failures roll back and release the connection without retrying", async () => {
  const db = connection();
  await assert.rejects(db.store.transaction(async () => { throw new Error("Audit fixture failed"); }), /Audit fixture/);
  assert.equal(db.calls.at(-1)?.sql, "ROLLBACK");
  assert.equal(db.calls.filter(c => c.sql === "COMMIT").length, 0);
  assert.ok(db.released());
  const conflict = connection();
  await assert.rejects(conflict.store.transaction(async () => {
    throw Object.assign(new Error("serialization failure"), { code: "40001" });
  }), /Revision conflict/);
});

test("artist writes parameterize values, serialize JSON occupations and lock the saved row", async () => {
  const db = connection(sql => sql.includes("SELECT to_jsonb(t)") ? [{ row: { id: artistId, status: "draft" } }] : []);
  const maliciousValue = "Fixture'); DELETE FROM public.artists; --";
  await db.store.transaction(async tx => {
    await tx.update("artists", { id: artistId }, { name: maliciousValue, occupations: ["composer"] });
  });
  const update = db.calls.find(c => c.sql.startsWith("UPDATE public.artists"))!;
  assert.ok(!update.sql.includes(maliciousValue));
  assert.deepEqual(update.values, [maliciousValue, '["composer"]', artistId]);
  assert.ok(db.calls.some(c => /FOR UPDATE/.test(c.sql)));
});

test("dependency inventory locks related rows and includes exact IDs and revisions", async () => {
  const db = connection(sql => {
    if (sql.includes("SELECT DISTINCT child.relname")) return [{ table_name: "editorial_documents", column_name: "owner_artist_id" }];
    if (sql.includes("SELECT EXISTS")) return [{ present: false }];
    if (sql.includes('public."editorial_documents"')) return [{ row: { id: "fixture-biography", status: "draft", document: { type: "doc" } } }];
    return [];
  });
  const deps = await db.store.transaction(tx => tx.dependencies("artists", { id: artistId }));
  assert.equal(deps["editorial_documents.owner_artist_id.draft"], 1);
  const records = deps["editorial_documents.owner_artist_id.draft.records"] as string[];
  assert.equal(JSON.parse(records[0]).id, "fixture-biography");
  assert.match(JSON.parse(records[0]).revision, /^[a-f0-9]{64}$/);
  assert.ok(db.calls.some(c => /LIMIT 51 FOR SHARE/.test(c.sql)));
});

test("oversized or unsupported dependency inventories fail closed", async () => {
  for (const composite of [false, true]) {
    const db = connection(sql => {
      if (sql.includes("SELECT DISTINCT child.relname")) return [{ table_name: "recordings", column_name: "artist_id" }];
      if (sql.includes("SELECT EXISTS")) return [{ present: composite }];
      if (sql.includes("LIMIT 51")) return Array.from({ length: 51 }, (_, i) => ({ row: { id: String(i) } }));
      return [];
    });
    await assert.rejects(db.store.transaction(tx => tx.dependencies("artists", { id: artistId })), /Composite|50 dependent/);
    assert.equal(db.calls.at(-1)?.sql, "ROLLBACK");
  }
});

test("biographies use the existing governed RPC with expected revision and parent locking", async () => {
  const db = connection(sql => {
    if (sql.startsWith("SELECT owner_artist_id")) return [{ owner_artist_id: artistId }];
    if (sql.includes('public."artists"')) return [{ row: { id: artistId, status: "draft" } }];
    if (sql.includes('public."editorial_documents"')) return [{ row: { id: "fixture-biography" } }];
    return [];
  });
  await db.store.transaction(tx => tx.update("biographies", { id: "fixture-biography", owner_artist_id: artistId, locale: "en", revision: 4, status: "draft", document: { type: "doc", content: [] } }, { document: { type: "doc", content: [] } }));
  const rpc = db.calls.find(c => c.sql.includes("public.upsert_editorial_document"))!;
  assert.equal(rpc.values?.at(-1), 4);
  const parent = db.calls.findIndex(c => c.sql.includes('public."artists"'));
  const child = db.calls.findIndex(c => c.sql.includes('public."editorial_documents"'));
  assert.ok(parent < child);
});


test("working drafts reuse one decision identity and append complete hidden snapshots without schema changes", async () => {
  const db = connection();
  const proposal = { id: artistId, kind: "artists" as const, recordId: artistId, action: "working_draft" as const,
    before: { id: artistId, status: "published" }, patch: { version: 2, changes: [], legacyIds: [] }, dependencies: {}, reason: "Fixture working save", evidence: [], status: "requested" as const };
  await db.store.transaction(async tx => {
    await tx.saveWorkingDraft(proposal);
    await tx.audit("working-fixture", "fingerprint", { outcome: "saved", workingDraft: { id: proposal.id, revision: "a".repeat(64), version: 2, applied: false } }, null, "Fixture", [], undefined, proposal);
    await tx.workingForProfile(artistId);
    await tx.findBiography(artistId, "en");
  });
  const save = db.calls.find(c => c.sql.includes("ON CONFLICT(id)"))!;
  assert.equal(save.values?.[0], artistId);
  assert.equal(save.values?.[5], artistId);
  assert.match(save.sql, /action.*working_draft/s);
  assert.match(save.sql, /approved_by=NULL/);
  const audit = db.calls.find(c => c.sql.includes("INSERT INTO public.editorial_audit_events"))!;
  assert.deepEqual(JSON.parse(String(audit.values?.[6])).working_snapshot, proposal);
  assert.ok(db.calls.some(c => c.sql.includes("LIMIT 2 FOR UPDATE")));
  assert.ok(!db.calls.some(c => /CREATE TABLE|ALTER TABLE|GRANT |CREATE POLICY/.test(c.sql)));
});
