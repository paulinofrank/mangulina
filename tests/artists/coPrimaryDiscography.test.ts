import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

type Row = Record<string, unknown>;
function release(id: string, owner: string, year: number, extra: Row = {}): Row {
  return { id, release_artist_id: owner, title: id, slug: id, release_year: year,
    year, type: "single", status: "Official", release_group_id: null,
    country: null, date: `${year}-01-01`, created_at: null, has_cover_image: false,
    tracks: [{ count: 1 }], ...extra };
}

// Evaluate the real loader with fixture-only dependencies; no environment,
// Supabase client or network-capable dependency can be imported by these tests.
function fixture(releases: Row[], billing: Row[], groups: Row[] = [], failBilling = false) {
  const queries: string[] = [];
  const client = { from(table: string) {
    queries.push(table);
    let rows = table === "releases" ? releases : table === "release_artists" ? billing : groups;
    const query = {
      select: () => query,
      eq(column: string, value: unknown) { rows = rows.filter(r => r[column] === value); return query; },
      in(column: string, values: unknown[]) { rows = rows.filter(r => values.includes(r[column])); return query; },
      then(resolve: (value: unknown) => unknown) {
        const error = table === "release_artists" && failBilling ? { message: "fixture failure" } : null;
        const data = table === "release_artists"
          ? rows.map(r => ({ release: releases.find(x => x.id === r.release_id && x.visible !== false) ?? null }))
          : rows.filter(r => r.visible !== false);
        return Promise.resolve({ data, error }).then(resolve);
      },
    };
    return query;
  } };
  const dependencies: Record<string, unknown> = {
    react: { cache: (fn: unknown) => fn },
    "@/lib/supabase": { getSupabaseClient: () => client },
    "@/lib/artistProfileTimeout": {},
    "@/lib/releaseCover": { getPublicReleaseCoverUrl: (id: string) => `/covers/${id}` },
  };
  const compiled = ts.transpileModule(readFileSync("src/lib/artistApi.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(compiled, { exports, console: { error: () => {} }, require(name: string) {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return { queries, load: exports.getArtistDiscographySummaries as
    (id: string) => Promise<{ release_id: string; track_count: number; edition_count: number; release_year: number }[]> };
}

test("co-primary single appears for either artist, owner overlap is deduplicated, featured-only is excluded", async () => {
  const rows = [release("solo", "nina", 2021), release("te-molesta", "quimico", 2026),
    release("featured-only", "other", 2025)];
  const billing = [
    { release_id: "solo", artist_id: "nina", role: "primary" },
    { release_id: "te-molesta", artist_id: "nina", role: "primary" },
    { release_id: "te-molesta", artist_id: "quimico", role: "primary" },
    { release_id: "featured-only", artist_id: "nina", role: "featured" },
  ];
  const f = fixture(rows, billing);
  assert.equal((await f.load("nina")).map(r => r.release_id).join(","), "solo,te-molesta");
  assert.equal((await f.load("quimico")).map(r => r.release_id).join(","), "te-molesta");
  assert.equal(f.queries.length, 4); // two bounded reads per artist, no per-release query loop
});

test("visibility and null embedded releases are respected; editions retain grouping, ranking, count and year ordering", async () => {
  const rows = [release("late", "other", 2026), release("early", "nina", 2020),
    release("world", "nina", 2024, { release_group_id: "g", country: "XW" }),
    release("dominican", "other", 2024, { release_group_id: "g", country: "DO", tracks: [{ count: 10 }] }),
    release("hidden", "other", 2022, { visible: false })];
  const billing = ["late", "dominican", "hidden", "missing"].map(release_id =>
    ({ release_id, artist_id: "nina", role: "primary" }));
  const f = fixture(rows, billing, [{ id: "g", title: "Album", release_year: 2023, primary_type: "album" }]);
  const result = await f.load("nina");
  assert.equal(result.map(r => r.release_id).join(","), "early,dominican,late");
  assert.equal(result[1].edition_count, 2);
  assert.equal(result[1].track_count, 10);
  assert.equal(result[1].release_year, 2023);
});

test("billing lookup failures do not masquerade as a complete owner-only discography", async () => {
  const f = fixture([release("solo", "nina", 2021)], [], [], true);
  assert.equal((await f.load("nina")).length, 0);
});
