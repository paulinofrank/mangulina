import assert from "node:assert/strict";
import test from "node:test";
import { assertMuseReviewRequest, getMuseDatabaseUrl, getMusePoolConfig, hasMuseToken } from "../../src/lib/muse/config";
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";

const remote = { SUPABASE_URL: "https://fixtureproject.supabase.co", DATABASE_URL: "postgres://postgres.fixtureproject:fixture@aws-0-test.pooler.supabase.com:6543/postgres" };
test("Muse reuses Mangulina's existing database and verifies its Supabase project", () => {
  assert.equal(getMuseDatabaseUrl(remote), remote.DATABASE_URL);
  assert.equal(getMuseDatabaseUrl({ ...remote, DATABASE_URL: "postgres://postgres:fixture@db.fixtureproject.supabase.co:5432/postgres" }), "postgres://postgres:fixture@db.fixtureproject.supabase.co:5432/postgres");
  assert.throws(() => getMuseDatabaseUrl({ MANGULINA_MCP_DATABASE_URL: remote.DATABASE_URL }), /existing DATABASE_URL/);
  assert.throws(() => getMuseDatabaseUrl({ ...remote, SUPABASE_URL: "https://otherproject.supabase.co" }), /configured Supabase project/);
  for (const url of ["postgres://db.example/db", "https://127.0.0.1/db", `${remote.DATABASE_URL}?host=other.example`, `${remote.DATABASE_URL}?options=-c%20search_path=private`, `${remote.DATABASE_URL}?sslmode=disable`]) {
    assert.throws(() => getMuseDatabaseUrl({ ...remote, DATABASE_URL: url }));
  }
  assert.equal(getMuseDatabaseUrl({ DATABASE_URL: "postgres://127.0.0.1:54322/postgres", SUPABASE_URL: "http://127.0.0.1:54321" }), "postgres://127.0.0.1:54322/postgres");
  assert.throws(() => getMuseDatabaseUrl({ ...remote, DATABASE_URL: "postgres://127.0.0.1:54322/postgres" }), /configured Supabase project/);
});
test("Supabase TLS verifies the provider CA and cannot be disabled by URL parameters", () => {
  const config = getMusePoolConfig({ ...remote, DATABASE_URL: `${remote.DATABASE_URL}?sslmode=require` });
  assert.ok(config.ssl && typeof config.ssl === "object");
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.ok(!config.connectionString?.includes("sslmode"));
  const ca = new X509Certificate(String(config.ssl.ca));
  assert.ok(ca.ca);
  assert.equal(ca.fingerprint256.replaceAll(":", ""), "807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA");
  assert.ok(new Date(ca.validTo) > new Date());
});
test("local owner review accepts the existing remote Supabase login but requires same origin and a separate identity", () => {
  const request = (headers: Record<string, string>) => new Request("http://localhost:3000/api/admin/muse-review", { method: "POST", headers });
  assert.doesNotThrow(() => assertMuseReviewRequest(request({ Origin: "http://localhost:3000" })));
  assert.throws(() => assertMuseReviewRequest(request({})), /Same-origin/);
  assert.throws(() => assertMuseReviewRequest(request({ Origin: "https://attacker.example" })), /Same-origin/);
  assert.throws(() => assertMuseReviewRequest(request({ Origin: "http://localhost:3000", Authorization: "Bearer fixture" })), /Muse credentials/);
  assert.throws(() => assertMuseReviewRequest(new Request("https://untrusted.example/api/admin/muse-review")), /trusted origin/);
  assert.doesNotThrow(() => assertMuseReviewRequest(new Request("https://mangulina.do/api/admin/muse-review", { method: "POST", headers: { Origin: "https://mangulina.do" } })));
  assert.doesNotThrow(() => assertMuseReviewRequest(new Request("https://mangulina-release.vercel.app/api/admin/muse-review"), { VERCEL_URL: "mangulina-release.vercel.app", VERCEL_ENV: "production" }));
  assert.throws(() => assertMuseReviewRequest(new Request("http://localhost:3000/api/admin/muse-review"), { VERCEL_ENV: "production" }), /trusted origin/);
  const source = readFileSync("src/app/api/admin/muse-review/route.ts", "utf8");
  assert.match(source, /requireAdminApiRole\("owner"\)/);
  assert.match(source, /canReviewMuseChanges\(auth\.user, auth\.profile\)/);
});
test("MCP tokens are exact bearer credentials and are not Supabase keys", () => {
  const token = "fixture-only-not-a-real-credential-123456789";
  assert.ok(hasMuseToken(`Bearer ${token}`, token));
  assert.equal(hasMuseToken(undefined, token), false);
  assert.equal(hasMuseToken(`Bearer ${token}wrong`, token), false);
  assert.equal(hasMuseToken("Bearer short", "short"), false);
});
