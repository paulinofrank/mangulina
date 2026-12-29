import assert from 'node:assert/strict';
import test from 'node:test';
import { assertCatalogHtml, catalogTargets, runCatalogSeo } from '../../scripts/check-catalog-prefetch-seo.mjs';

const stagedOrigin = 'https://fixture-stage.vercel.app';
const env = { SEO_VERIFIED_ORIGIN: stagedOrigin, SEO_REQUIRE_AUTOMATION_BYPASS: '1',
  SEO_AUTOMATION_BYPASS_SECRET: 'fixture-private-bypass', VERCEL_TRUSTED_OIDC_TOKEN: 'fixture-private-oidc' };
function html(target) {
  const path = target.path.replace(/^\/es\//, '/');
  const prefix = target.path.startsWith('/es/') ? '/es' : '';
  const recordingUrl = `https://mangulina.do${prefix}/songs/fixture-recording`;
  const schema = { '@type': target.type, name: 'Fixture title', url: `https://mangulina.do${target.path}`,
    ...(target.type === 'MusicAlbum' ? { track: [{ url: recordingUrl }] } : {}),
    ...(target.type === 'MusicComposition' ? { recordedAs: [{ url: recordingUrl }] } : {}) };
  return `<html><head><link rel="canonical" href="https://mangulina.do${target.path}">
    <link rel="alternate" hreflang="en" href="https://mangulina.do${path}">
    <link rel="alternate" hreflang="es" href="https://mangulina.do/es${path}">
    <link rel="alternate" hreflang="x-default" href="https://mangulina.do${path}">
    <script type="application/ld+json">${JSON.stringify([schema])}</script></head>
    <body><h1>Fixture title</h1><a href="${prefix}/songs/fixture-recording">Recording</a></body></html>`;
}

test('six fixed public GETs preserve EN/ES SEO, use no credentials, follow no redirects and never retry', async () => {
  const calls = [];
  const report = await runCatalogSeo({ origin: 'https://mangulina.do', env: {}, request: async (url, init) => {
    const target = catalogTargets[calls.length];
    calls.push(url);
    assert.equal(url, `https://mangulina.do${target.path}`);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(init.headers, {});
    assert.ok(init.signal instanceof AbortSignal);
    return new Response(html(target));
  } });
  assert.equal(report.passed, true);
  assert.equal(report.requests, 6);
  assert.equal(report.results.length, 6);
  assert.equal(calls.length, 6);
});

test('existing staged credentials are sent only to the verified host; hostname noindex is recorded', async () => {
  let calls = 0;
  const report = await runCatalogSeo({ origin: stagedOrigin, env, request: async (url, init) => {
    assert.equal(new URL(url).origin, stagedOrigin);
    assert.deepEqual(init.headers, { 'x-vercel-protection-bypass': env.SEO_AUTOMATION_BYPASS_SECRET,
      'x-vercel-trusted-oidc-idp-token': env.VERCEL_TRUSTED_OIDC_TOKEN });
    return new Response(html(catalogTargets[calls++]), { headers: { 'x-robots-tag': 'noindex' } });
  } });
  assert.equal(report.passed, true);
  assert.equal(calls, 6);
  assert.ok(report.results.every(item => item.hostnameNoindex));
  assert.doesNotMatch(JSON.stringify(report), /fixture-private|protection-bypass|trusted-oidc/);
});

test('invalid origins, absent staged access and credential forwarding to public/loopback fail before requests', async () => {
  let calls = 0;
  const request = async () => { calls++; throw new Error('Must not request.'); };
  const cases = [
    [undefined, {}], ['https://evil.example', env], ['https://fixture-stage.vercel.app.evil.example', env],
    ['https://other.vercel.app', env], ['https://user:secret@fixture-stage.vercel.app', env],
    [stagedOrigin + '/path', env], [stagedOrigin + '?key=secret', env], [stagedOrigin + '#x', env],
    [stagedOrigin, {}], [stagedOrigin, { ...env, SEO_AUTOMATION_BYPASS_SECRET: undefined }],
    ['https://mangulina.do', env], ['http://localhost:3000', env],
  ];
  for (const [origin, config] of cases) {
    const report = await runCatalogSeo({ origin, env: config, request });
    assert.equal(report.passed, false);
    assert.equal(report.requests, 0);
    assert.doesNotMatch(JSON.stringify(report), /secret|fixture-private/);
  }
  assert.equal(calls, 0);
});

test('challenge, missing page, redirect and timeout stop on the first request without leaking responses/errors', async () => {
  for (const status of [301, 308, 401, 403, 404, 429, 500, 'timeout']) {
    let calls = 0;
    const report = await runCatalogSeo({ origin: stagedOrigin, env, request: async () => {
      calls++;
      if (status === 'timeout') throw new Error(env.SEO_AUTOMATION_BYPASS_SECRET);
      return new Response(env.SEO_AUTOMATION_BYPASS_SECRET, { status });
    } });
    assert.equal(calls, 1);
    assert.equal(report.passed, false);
    assert.equal(report.requests, 1);
    assert.equal(report.failedPath, catalogTargets[0].path);
    assert.doesNotMatch(JSON.stringify(report), /fixture-private/);
  }
});

test('SEO corruption stops at the failed page rather than consuming the remaining budget', async () => {
  let calls = 0;
  const report = await runCatalogSeo({ origin: 'http://localhost:3000', env: {}, request: async () => {
    const target = catalogTargets[calls++];
    return new Response(calls === 3 ? html(target).replace('<h1>Fixture title</h1>', '') : html(target));
  } });
  assert.equal(report.passed, false);
  assert.equal(calls, 3);
  assert.equal(report.results.length, 2);
  assert.equal(report.failedPath, catalogTargets[2].path);
});

for (const target of catalogTargets) {
  test(`${target.path}: canonical, alternates, indexing, named schema and crawlable recording links are required`, () => {
    const valid = html(target);
    assert.equal(assertCatalogHtml(valid, target).passed, true);
    const corruptions = [
      valid.replace('<h1>Fixture title</h1>', ''),
      valid.replace('rel="canonical"', 'rel="wrong"'),
      valid.replace(`href="https://mangulina.do${target.path}"`, 'href="https://evil.example"'),
      valid.replace('hreflang="es"', 'hreflang="xx"'),
      valid.replace('</head>', '<meta name="robots" content="noindex"></head>'),
      valid.replace('</head>', '<meta name="googlebot" content="none"></head>'),
      valid.replace('"name":"Fixture title"', '"name":""'),
      valid.replace(`"@type":"${target.type}"`, '"@type":"WrongType"'),
      valid.replace('application/ld+json">[', 'application/ld+json">broken['),
      valid.replace(/<a .*?<\/a>/, ''),
      valid.replace('<a href=', '<a rel="nofollow" href='),
    ];
    for (const broken of corruptions) assert.throws(() => assertCatalogHtml(broken, target));
    assert.throws(() => assertCatalogHtml(valid, target, { headerRobots: 'googlebot: noindex' }));
    assert.equal(assertCatalogHtml(valid, target, { staged: true, headerRobots: 'noindex' }).passed, true);
    assert.throws(() => assertCatalogHtml(valid.replace('</head>', '<meta name="robots" content="noindex"></head>'), target,
      { staged: true, headerRobots: 'noindex' }));
    const graph = valid.replace('>[{', '>{"@graph":[{').replace('}]</script>', '}]}</script>');
    assert.equal(assertCatalogHtml(graph, target).passed, true);
  });
}
