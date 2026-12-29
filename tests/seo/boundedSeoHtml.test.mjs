import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_SEO_HTML_BYTES, boundedHtmlText, readSeoHtml } from '../../scripts/bounded-seo-html.mjs';
import { runCatalogSeo } from '../../scripts/check-catalog-prefetch-seo.mjs';

test('below-limit and exact-limit bodies are accepted; limits count UTF-8 bytes', async () => {
  assert.equal(await readSeoHtml(new Response('á')), 'á');
  const exact = 'a'.repeat(MAX_SEO_HTML_BYTES);
  assert.equal((await readSeoHtml(new Response(exact))).length, MAX_SEO_HTML_BYTES);
  assert.equal(boundedHtmlText(exact), exact);
  assert.throws(() => boundedHtmlText('á'.repeat(MAX_SEO_HTML_BYTES / 2 + 1)));
  assert.throws(() => boundedHtmlText(undefined));
  assert.equal(await readSeoHtml(new Response(null)), '');
});

test('oversized or invalid Content-Length cancels before any reader is acquired', async () => {
  for (const length of [String(MAX_SEO_HTML_BYTES + 1), '99999999999999999999999', '-1', 'NaN', '1, 2']) {
    let cancelled = 0;
    const response = { headers: new Headers({ 'content-length': length }), body: {
      cancel: async () => { cancelled++; }, getReader: () => { throw Error('Must reject before reading.'); },
    } };
    await assert.rejects(readSeoHtml(response), /length header/);
    assert.equal(cancelled, 1);
  }
});

function oversized(lengthHeader) {
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { cancelled = true; },
  });
  return { response: new Response(body, { headers: lengthHeader === undefined ? {} : { 'content-length': lengthHeader } }),
    cancelled: () => cancelled };
}

test('chunked overflow cancels the reader even when Content-Length is absent or falsely small', async () => {
  for (const header of [undefined, '0', '1']) {
    const fixture = oversized(header);
    await assert.rejects(readSeoHtml(fixture.response), /byte limit/);
    assert.equal(fixture.cancelled(), true);
    assert.equal(fixture.response.body.locked, false);
  }
});

test('catalog overflow stops after one request without retry or leaking the response', async () => {
  for (const mode of ['header', 'chunked']) {
    let requests = 0;
    const fixture = oversized(mode === 'header' ? String(MAX_SEO_HTML_BYTES + 1) : '1');
    const result = await runCatalogSeo({ origin: 'http://localhost:3000', env: {}, request: async () => {
      requests++; return fixture.response;
    } });
    assert.equal(result.passed, false);
    assert.equal(result.requests, 1);
    assert.equal(requests, 1);
    assert.equal(fixture.cancelled(), true);
    assert.equal(result.results.length, 0);
  }
});

function indexingFixture(mode) {
  const script = fileURLToPath(new URL('../../scripts/check-public-indexing.mjs', import.meta.url));
  const denyNetwork = fileURLToPath(new URL('../automation/denyNetwork.cjs', import.meta.url));
  const code = `
    let calls=0,cancelled=0;
    const mode=${JSON.stringify(mode)};
    globalThis.fetch=async(input,init)=>{
      calls++;if(init.redirect!=='error')throw Error('Redirects prohibited');
      if(mode!=='valid')return new Response(new ReadableStream({
        pull(c){c.enqueue(new Uint8Array(65536))},cancel(){cancelled++}
      }),{headers:{'content-length':mode==='header'?String(2*1024*1024+1):'1'}});
      const url=new URL(input),path=url.pathname+url.search;
      const search=url.searchParams.has('q'),canonical=search?'/songs':path;
      const locale=path.startsWith('/es/')?'/es':'';
      const archive=path.includes('/archive/'),count=archive?50:48;
      const songs=Array.from({length:count},(_,i)=>'<a href="'+locale+'/songs/'+calls+'-'+i+'">Song</a>').join('');
      const nav=archive?'<a href="'+locale+'/archive/1997/page/2">Next</a><a href="'+locale+'/archive/1997">Previous</a>':
        '<a href="'+locale+'/songs?page=1">Previous</a><a href="'+locale+'/songs?page=3">Next</a>';
      return new Response('<h1>Fixture</h1><link rel="canonical" href="https://mangulina.do'+canonical+'">'+
        (search?'<meta name="robots" content="noindex">':'')+songs+'<nav>'+nav+'</nav>');
    };
    process.on('exit',()=>console.error('FIXTURE_AUDIT:'+JSON.stringify({calls,cancelled})));
    process.argv=[process.execPath,${JSON.stringify(script)},'--origin','http://localhost:3000'];
    await import(${JSON.stringify(new URL('../../scripts/check-public-indexing.mjs', import.meta.url).href)});
  `;
  const cleanEnv = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const result = spawnSync(process.execPath, ['--require', denyNetwork, '--input-type=module', '-e', code],
    { env: cleanEnv, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
  const match = result.stderr.match(/FIXTURE_AUDIT:(\{[^\n]+\})/);
  assert.ok(match, 'Subprocess fixture audit missing.');
  return { ...result, audit: JSON.parse(match[1]) };
}

test('actual indexing runner passes seven bounded below-limit HTML fixtures', () => {
  const result = indexingFixture('valid');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).passed, true);
  assert.equal(result.audit.calls, 7);
});

test('actual indexing runner stops and cancels on a large header or dishonest chunked body', () => {
  for (const mode of ['header', 'chunked']) {
    const result = indexingFixture(mode);
    assert.equal(result.status, 1);
    assert.equal(result.audit.calls, 1);
    assert.equal(result.audit.cancelled, 1);
  }
});
