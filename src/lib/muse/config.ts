import { timingSafeEqual } from "node:crypto";
import type { PoolConfig } from "pg";
import { SUPABASE_DATABASE_CA } from "./supabaseCa";
export type MuseEnvironment = Record<string, string | undefined>;

export function assertLoopbackUrl(value: string, protocols: string[]) {
  const url = new URL(value);
  if (!protocols.includes(url.protocol) || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) {
    throw new Error("The Muse review endpoint is local-only and requires a loopback HTTP URL.");
  }
  if (url.search) throw new Error("Query options are not accepted on the local Muse review endpoint.");
  return url;
}

export function getMuseDatabaseUrl(env: MuseEnvironment = process.env) {
  if (!env.DATABASE_URL) throw new Error("Mangulina's existing DATABASE_URL is required for the Muse backend.");
  const backendUrl = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
  if (!backendUrl) throw new Error("Mangulina's existing Supabase URL is required.");
  let database: URL;
  let backend: URL;
  try { database = new URL(env.DATABASE_URL); backend = new URL(backendUrl); }
  catch { throw new Error("Mangulina's database or Supabase URL is invalid."); }
  if (!["postgres:", "postgresql:"].includes(database.protocol)) throw new Error("DATABASE_URL must use PostgreSQL.");
  for (const key of database.searchParams.keys()) {
    if (key !== "sslmode") throw new Error("Unsupported database URL option. Host overrides and arbitrary connection options are not allowed.");
  }
  const local = (url: URL) => ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (local(database) && local(backend) && ["http:", "https:"].includes(backend.protocol)) return env.DATABASE_URL;
  const project = /^([a-z0-9]+)\.supabase\.co$/.exec(backend.hostname)?.[1];
  const direct = project && database.hostname === `db.${project}.supabase.co`;
  const pooler = project && database.hostname.endsWith(".pooler.supabase.com") && decodeURIComponent(database.username).endsWith(`.${project}`);
  if (backend.protocol !== "https:" || !project || !(direct || pooler) || database.pathname !== "/postgres") {
    throw new Error("The database connection must belong to Mangulina's configured Supabase project.");
  }
  const mode = database.searchParams.get("sslmode");
  if (mode && !["require", "verify-ca", "verify-full"].includes(mode)) throw new Error("The Supabase database connection requires verified TLS.");
  return env.DATABASE_URL;
}

export function getMusePoolConfig(env: MuseEnvironment = process.env): PoolConfig {
  const url = new URL(getMuseDatabaseUrl(env));
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  // pg connection-string SSL parameters overwrite its ssl object. Remove the
  // validated sslmode in memory and always verify certificates for Supabase.
  url.search = "";
  return {
    connectionString: url.toString(), max: 3, connectionTimeoutMillis: 5000,
    options: "-c statement_timeout=5000 -c lock_timeout=2000",
    ssl: local ? false : { rejectUnauthorized: true, ca: SUPABASE_DATABASE_CA },
  };
}

export function isTrustedMuseHost(url: URL, env: MuseEnvironment = process.env) {
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (local && url.protocol === "http:" && !env.VERCEL_ENV) return true;
  const origins = new Set(["https://mangulina.do"]);
  if (env.VERCEL_URL && /^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL)) origins.add(`https://${env.VERCEL_URL}`);
  return origins.has(url.origin);
}

export function assertMuseReviewRequest(request: Request, env: MuseEnvironment = process.env) {
  const url = new URL(request.url);
  if (!isTrustedMuseHost(url, env)) throw new Error("Muse review requires Mangulina's own trusted origin.");
  const origin = request.headers.get("origin");
  if (request.method !== "GET" && origin !== url.origin) throw new Error("Same-origin owner review is required.");
  if (request.headers.has("authorization")) throw new Error("Muse credentials cannot access owner review.");
}

export function hasMuseToken(header: string | undefined, token: string) {
  if (token.length < 32 || !header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
