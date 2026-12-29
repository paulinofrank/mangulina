import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { load } from 'cheerio';
import { seoAutomationHeaders } from './seo-automation-access.mjs';
import { readSeoHtml } from './bounded-seo-html.mjs';

export const catalogTargets = Object.freeze([
  ['/releases/de-tu-lado-olga-nova', 'MusicAlbum'],
  ['/es/releases/de-tu-lado-olga-nova', 'MusicAlbum'],
  ['/songs/work-tonto-corazon-joe-veras', 'MusicComposition'],
  ['/es/songs/work-tonto-corazon-joe-veras', 'MusicComposition'],
  ['/songs/como-quisiera-alex-bueno', 'MusicRecording'],
  ['/es/songs/como-quisiera-alex-bueno', 'MusicRecording'],
].map(([path, type]) => Object.freeze({ path, type })));

function access(rawOrigin, env) {
  let url;
  try { url = new URL(rawOrigin); } catch { throw new Error('An explicit valid origin is required.'); }
  assert.ok(!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
    'Supply an origin without credentials, path, query or fragment.');
  const staged = /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(url.origin);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  assert.ok(staged || local || url.origin === 'https://mangulina.do', 'Origin is outside the approved scope.');
  const headers = seoAutomationHeaders(url.origin, env);
  assert.ok(!staged || Object.keys(headers).length, 'Existing staged credentials are required; none will be created.');
  return { origin: url.origin, staged, headers };
}

function schemaRoots(value) {
  if (Array.isArray(value)) return value.flatMap(schemaRoots);
  if (!value || typeof value !== 'object') return [];
  return [value, ...schemaRoots(value['@graph'])];
}

export function assertCatalogHtml(html, target, { staged = false, headerRobots = '' } = {}) {
  const $ = load(html);
  assert.ok($('h1').text().trim(), 'Missing server-rendered heading.');
  const canonical = `https://mangulina.do${target.path}`;
  const canonicals = $('link[rel="canonical"]');
  assert.equal(canonicals.length, 1, 'Expected one canonical.');
  assert.equal(canonicals.attr('href'), canonical, 'Incorrect canonical.');
  const basePath = target.path.replace(/^\/es\//, '/');
  for (const [locale, href] of Object.entries({ en: `https://mangulina.do${basePath}`,
    es: `https://mangulina.do/es${basePath}`, 'x-default': `https://mangulina.do${basePath}` })) {
    const links = $(`link[rel="alternate"][hreflang="${locale}"]`);
    assert.equal(links.length, 1, 'Missing or duplicate locale alternate.');
    assert.equal(links.attr('href'), href, 'Incorrect locale alternate.');
  }
  const htmlRobots = $('meta[name]').toArray().filter(e =>
    /^(robots|googlebot|bingbot)$/i.test($(e).attr('name') ?? '')).map(e => $(e).attr('content') ?? '').join(',');
  assert.doesNotMatch(htmlRobots, /\b(noindex|none)\b/i, 'Unexpected HTML indexing restriction.');
  if (!staged) assert.doesNotMatch(headerRobots, /\b(noindex|none)\b/i, 'Unexpected response indexing restriction.');
  const roots = $('script[type="application/ld+json"]').toArray().flatMap(e => {
    try { return schemaRoots(JSON.parse($(e).text())); }
    catch { throw new Error('Invalid JSON-LD.'); }
  });
  const schema = roots.find(item => [item['@type']].flat().includes(target.type) && item.url === canonical);
  assert.ok(schema && typeof schema.name === 'string' && schema.name.trim(), 'Missing matching named catalog schema.');
  const anchors = $('a[href]').toArray().filter(e => $(e).text().trim() &&
    !/\bnofollow\b/i.test($(e).attr('rel') ?? '')).map(e => $(e).attr('href'));
  assert.ok(anchors.some(href => /^\/(es\/)?(songs|releases|artists)\/[^/#?]+/.test(href)), 'Missing crawlable catalog anchor.');
  if (target.type !== 'MusicRecording') {
    const recordings = [target.type === 'MusicAlbum' ? schema.track : schema.recordedAs].flat().filter(Boolean);
    const prefix = target.path.startsWith('/es/') ? '/es' : '';
    assert.ok(recordings.some(item => typeof item.url === 'string' &&
      item.url.startsWith(`https://mangulina.do${prefix}/songs/`) &&
      anchors.includes(item.url.slice('https://mangulina.do'.length))), 'Missing crawlable recording anchor matching JSON-LD.');
  }
  return { path: target.path, canonical, schemaType: target.type, passed: true,
    ...(staged ? { hostnameNoindex: /\b(noindex|none)\b/i.test(headerRobots) } : {}) };
}

export async function runCatalogSeo({ origin, env = process.env, request = globalThis.fetch } = {}) {
  const results = [];
  let verified;
  let currentPath;
  let requests = 0;
  try {
    verified = access(origin, env);
    for (const target of catalogTargets) {
      currentPath = target.path;
      requests++;
      const response = await request(verified.origin + target.path, {
        method: 'GET', redirect: 'error', credentials: 'omit', headers: verified.headers,
        signal: AbortSignal.timeout(45000),
      });
      assert.equal(response.status, 200, 'Expected HTTP 200.');
      assert.ok(!response.redirected && (!response.url || response.url === verified.origin + target.path), 'Unexpected response destination.');
      results.push(assertCatalogHtml(await readSeoHtml(response), target, {
        staged: verified.staged, headerRobots: response.headers.get('x-robots-tag') ?? '',
      }));
    }
    return { origin: verified.origin, checkedAt: new Date().toISOString(), passed: true, requests, results };
  } catch {
    // Never serialize remote bodies/errors, credentials or unvalidated origins.
    return { ...(verified ? { origin: verified.origin } : {}), checkedAt: new Date().toISOString(),
      passed: false, requests, results, ...(currentPath ? { failedPath: currentPath } : {}),
      error: verified ? 'Catalog SEO check failed; stopped without retry.' : 'Origin or existing-credential validation failed; no requests made.' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const report = args.length === 2 && args[0] === '--origin'
    ? await runCatalogSeo({ origin: args[1] })
    : { passed: false, requests: 0, error: 'Usage: node scripts/check-catalog-prefetch-seo.mjs --origin ORIGIN' };
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}
