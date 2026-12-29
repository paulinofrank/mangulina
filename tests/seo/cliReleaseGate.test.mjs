import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { approvalUrl, approvalDigest, loadApproval, workflowIdentity, sourceFiles, verifySources,
  gate, vercelApi, indexingChild, gateReportMode } from '../../scripts/cli-release-gate.mjs';
import { verifyDeployment } from '../../scripts/verify-seo-deployment.mjs';
import { catalogTargets } from '../../scripts/check-catalog-prefetch-seo.mjs';

const bytes = readFileSync(approvalUrl);
const approved = loadApproval(bytes);
const workflow = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'paulinofrank/mangulina',
  GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: 'paulinofrank/mangulina/.github/workflows/seo-cli-release-gate.yml@refs/heads/main',
  GITHUB_SHA: 'a'.repeat(40), GITHUB_WORKFLOW_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '1234' };
const now = () => Date.parse('2026-12-29T15:00:00Z');
const hash = value => createHash('sha256').update(value).digest('hex');
function html(target) {
  const base = target.path.replace(/^\/es\//, '/');
  const prefix = target.path.startsWith('/es/') ? '/es' : '';
  const track = { url: `https://mangulina.do${prefix}/songs/fixture` };
  const schema = { '@type': target.type, name: 'Fixture', url: `https://mangulina.do${target.path}`,
    track: [track], recordedAs: [track] };
  return `<h1>Fixture</h1><link rel="canonical" href="${schema.url}">
    <link rel="alternate" hreflang="en" href="https://mangulina.do${base}">
    <link rel="alternate" hreflang="es" href="https://mangulina.do/es${base}">
    <link rel="alternate" hreflang="x-default" href="https://mangulina.do${base}">
    <script type="application/ld+json">${JSON.stringify(schema)}</script>
    <a href="${prefix}/songs/fixture">Recording</a>`;
}
function fixture() {
  const a = approved;
  const calls = { api: [], indexing: 0, catalog: 0, sources: 0, patches: [] };
  const deployment = { id: a.deploymentId, projectId: a.projectId, ownerId: a.teamId, target: 'production',
    readyState: 'READY', readySubstate: 'STAGED', autoAssignCustomDomains: false,
    source: 'cli', gitSource: null, url: new URL(a.origin).host };
  const run = { id: a.checkRunId, deploymentId: a.deploymentId, projectId: a.projectId, ownerId: a.teamId,
    checkId: a.checkId, name: a.checkName, blocks: 'deployment-alias', targets: ['production'], status: 'running',
    source: { kind: 'git-provider', provider: 'github', externalCheckName: a.checkName } };
  let alias = a.baselineDeployment;
  const api = async (method, path, body) => {
    calls.api.push({ method, path });
    if (method === 'PATCH') {
      calls.patches.push({ path, body });
      assert.equal(path, `/v2/deployments/${a.deploymentId}/check-runs/${a.checkRunId}`);
      run.status = 'completed'; run.conclusion = 'succeeded';
      return { ...run };
    }
    if (path.startsWith('/v13/deployments/')) return deployment;
    if (path === '/v4/aliases/mangulina.do') return { deploymentId: alias };
    if (path.includes('/check-runs/')) return run;
    if (path.includes('/checks/')) return { id: a.checkId, name: run.name, blocks: run.blocks, source: run.source };
    if (path.startsWith('/v6/')) return [];
    if (path === `/v9/projects/${a.projectId}`) return { id: a.projectId,
      protectionBypass: { 'fixture-private-bypass': { scope: 'automation-bypass' } } };
    throw Error('Unapproved fixture API route.');
  };
  const options = { approvalBytes: bytes, env: workflow, now, api,
    // Hashing is independently exercised below with synthetic byte fixtures.
    // This boundary stub keeps orchestration tests portable without snapshots.
    sourceVerifier: async a => { calls.sources++; return { files: a.files.length, bytes: a.files.reduce((n, f) => n + f.size, 0) }; },
    indexing: async (origin, env) => {
      calls.indexing++;
      assert.equal(origin, a.origin);
      assert.equal(env.SEO_VERIFIED_ORIGIN, a.origin);
      assert.equal(env.SEO_AUTOMATION_BYPASS_SECRET, 'fixture-private-bypass');
      assert.equal(env.VERCEL_TOKEN, undefined);
      return { passed: true, requests: 7 };
    },
    request: async (url, init) => {
      const target = catalogTargets[calls.catalog++];
      assert.equal(url, a.origin + target.path);
      assert.equal(init.headers['x-vercel-protection-bypass'], 'fixture-private-bypass');
      assert.equal(init.redirect, 'error');
      return new Response(html(target), { headers: { 'x-robots-tag': 'noindex' } });
    } };
  return { options, calls, deployment, run, setAlias: value => { alias = value; } };
}

test('reviewed approval pins exact deployment, 457 source files, size budget and manifest digest', () => {
  assert.equal(approved.deploymentId, 'dpl_7joBMRrAjgHPPNnxHx7CjpJZemjT');
  assert.equal(approved.files.length, 457);
  assert.equal(approved.files.reduce((n, f) => n + f.size, 0), 4250704);
  assert.equal(hash(bytes), approvalDigest);
  assert.throws(() => loadApproval(Buffer.from(bytes.toString().replace('prefetch', 'tampered'))));
  assert.throws(() => loadApproval(Buffer.concat([bytes, Buffer.from('\n')])));
});

test('only the exact manual main workflow identity is eligible', () => {
  assert.equal(workflowIdentity(workflow), 'https://github.com/paulinofrank/mangulina/actions/runs/1234');
  for (const [key, value] of Object.entries({ GITHUB_EVENT_NAME: 'pull_request_target', GITHUB_REPOSITORY: 'evil/mangulina',
    GITHUB_REF: 'refs/heads/feature', GITHUB_WORKFLOW_REF: 'wrong', GITHUB_SHA: 'bad', GITHUB_WORKFLOW_SHA: 'b'.repeat(40), GITHUB_RUN_ID: 'x\nsecret' })) {
    assert.throws(() => workflowIdentity({ ...workflow, [key]: value }));
  }
});

test('verify mode validates source boundary and all 13 SEO requests without a write', async () => {
  const f = fixture();
  const result = await gate(f.options);
  assert.equal(result.passed, true);
  assert.equal(result.reported, false);
  assert.equal(f.calls.sources, 1);
  assert.equal(f.calls.indexing, 1);
  assert.equal(f.calls.catalog, 6);
  assert.equal(f.calls.patches.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /fixture-private|Bearer/);
});

test('report mode writes only the exact check run after source, SEO and final identity checks', async () => {
  const f = fixture();
  const result = await gate({ ...f.options, report: true });
  assert.equal(result.reported, true);
  assert.equal(f.calls.patches.length, 1);
  assert.deepEqual(f.calls.api.slice(-3).map(call => call.method), ['PATCH', 'GET', 'GET']);
  assert.equal(f.calls.api.at(-1).path, '/v4/aliases/mangulina.do');
  const { body } = f.calls.patches[0];
  assert.equal(body.conclusion, 'succeeded');
  assert.equal(body.externalUrl, result.runUrl);
  assert.match(body.output.summary, new RegExp(approvalDigest));
  assert.doesNotMatch(JSON.stringify(f.calls.patches), /fixture-private|gitCommitSha/);
});

test('wrong deployment/team/project/source/state and completed checks block before source reads or SEO', async () => {
  for (const [kind, key, value] of [
    ['deployment', 'id', 'dpl_other'], ['deployment', 'ownerId', 'team_other'], ['deployment', 'projectId', 'prj_other'],
    ['deployment', 'url', 'evil.example'], ['deployment', 'target', 'preview'], ['deployment', 'source', 'git'],
    ['deployment', 'gitSource', { type: 'github' }], ['deployment', 'readyState', 'ERROR'],
    ['deployment', 'readySubstate', 'PROMOTED'], ['run', 'checkId', 'chk_other'], ['run', 'id', 'ckr_other'],
    ['deployment', 'autoAssignCustomDomains', true], ['deployment', 'autoAssignCustomDomains', undefined],
    ['run', 'status', 'completed'], ['run', 'conclusion', 'timeout'], ['run', 'blocks', 'none'],
    ['run', 'source', { kind: 'webhook' }],
  ]) {
    const f = fixture(); f[kind][key] = value;
    await assert.rejects(gate({ ...f.options, report: true }));
    assert.equal(f.calls.sources, 0);
    assert.equal(f.calls.catalog, 0);
    assert.equal(f.calls.patches.length, 0);
  }
});

test('expired approval, missing workflow identity and changed production fail without reporting', async () => {
  for (const mode of ['expired', 'identity', 'alias']) {
    const f = fixture();
    if (mode === 'alias') f.setAlias('dpl_newer');
    await assert.rejects(gate({ ...f.options, report: true,
      ...(mode === 'expired' ? { now: () => Date.parse(approved.notAfter) } : {}),
      ...(mode === 'identity' ? { env: {} } : {}) }));
    assert.equal(f.calls.catalog, 0);
    assert.equal(f.calls.patches.length, 0);
  }
});

test('source failures and indexing failures cannot trigger catalog reads or a success write', async () => {
  for (const mode of ['source', 'indexing', 'index-count']) {
    const f = fixture();
    await assert.rejects(gate({ ...f.options, report: true,
      ...(mode === 'source' ? { sourceVerifier: async () => { throw Error('Tampered file.'); } } :
        { indexing: async () => ({ passed: mode === 'index-count', requests: 3 }) }) }));
    assert.equal(f.calls.catalog, 0);
    assert.equal(f.calls.patches.length, 0);
  }
});

test('bad catalog HTML stops immediately and never updates the check', async () => {
  const f = fixture(); let requests = 0;
  await assert.rejects(gate({ ...f.options, report: true, request: async () => { requests++; return new Response('challenge'); } }));
  assert.equal(requests, 1);
  assert.equal(f.calls.patches.length, 0);
});

test('oversized catalog HTML cancels after one request and cannot report success', async () => {
  const f = fixture(); let requests = 0; let cancelled = 0;
  await assert.rejects(gate({ ...f.options, report: true, request: async () => {
    requests++;
    return new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(65536)); },
      cancel() { cancelled++; },
    }), { headers: { 'content-length': '1' } });
  } }));
  assert.equal(requests, 1);
  assert.equal(cancelled, 1);
  assert.equal(f.calls.patches.length, 0);
});

test('a production change during SEO is detected immediately before reporting', async () => {
  const f = fixture(); const original = f.options.request;
  await assert.rejects(gate({ ...f.options, report: true, request: async (...args) => {
    f.setAlias('dpl_newer'); return original(...args);
  } }));
  assert.equal(f.calls.catalog, 6);
  assert.equal(f.calls.patches.length, 0);
});

test('a report API rejection is not retried or replaced with a GitHub status or alternate check', async () => {
  const f = fixture(); const original = f.options.api; let writes = 0;
  await assert.rejects(gate({ ...f.options, report: true, api: async (method, ...args) => {
    if (method === 'PATCH') { writes++; throw Error('Permission denied.'); }
    return original(method, ...args);
  } }));
  assert.equal(writes, 1);
  assert.equal(f.calls.catalog, 6);
});

test('uploaded bytes are verified using SHA-256, complete path set and exact sizes', async () => {
  const contents = { first: Buffer.from('source'), second: Buffer.from([0, 1, 255]) };
  const a = { files: [{ path: 'src/a.ts', size: 6, sha256: hash(contents.first) },
    { path: 'image.png', size: 3, sha256: hash(contents.second) }] };
  const tree = [{ name: 'src', type: 'directory', mode: 0o040755, children: [
    { name: 'a.ts', type: 'file', mode: 0o100644, uid: 'first' }] },
  { name: 'image.png', type: 'file', mode: 0o100644, uid: 'second' }];
  const fetchContents = async uid => ({ data: contents[uid].toString('base64') });
  assert.deepEqual(await verifySources(a, tree, fetchContents), { files: 2, bytes: 9 });
  await assert.rejects(verifySources(a, tree, async () => ({ data: Buffer.from('tamper').toString('base64') })));
  await assert.rejects(verifySources(a, tree, async () => ({ data: '====' })));
  await assert.rejects(verifySources(a, [...tree, { name: 'extra', type: 'file', mode: 0o100644, uid: 'x' }], fetchContents));
  await assert.rejects(verifySources(a, tree.slice(1), fetchContents));
});

test('partial trees, duplicate names, path injection, symlinks and unsafe modes fail closed', () => {
  for (const tree of [
    { files: [], omittedFiles: 1 }, [{ name: 'src', type: 'directory', mode: 493 }],
    [{ name: '../file', type: 'file', uid: 'a', mode: 420 }], [{ name: '%2e%2e', type: 'file', uid: 'a', mode: 420 }],
    [{ name: 'x', type: 'symlink', uid: 'a', mode: 0o120777 }], [{ name: 'x', type: 'file', uid: 'a', mode: 0o120777 }],
    [{ name: 'x', type: 'file', uid: '../bad', mode: 420 }],
    [{ name: 'x', type: 'file', uid: 'a', mode: 420 }, { name: 'x', type: 'file', uid: 'b', mode: 420 }],
  ]) assert.throws(() => sourceFiles(tree));
});

test('API credentials stay on fixed Vercel host and mutations are restricted to the approved check run', async () => {
  let calls = 0;
  const api = vercelApi('fixture-private-management', async (url, init) => {
    calls++;
    assert.equal(new URL(url).origin, 'https://api.vercel.com');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer fixture-private-management');
    return Response.json({ ok: true });
  });
  assert.deepEqual(await api('GET', '/v13/deployments/dpl_fixture'), { ok: true });
  for (const [method, path] of [['POST', '/v1/promote'], ['GET', 'https://evil.example'],
    ['PATCH', '/v2/deployments/dpl_other/check-runs/ckr_other']]) await assert.rejects(api(method, path));
  assert.equal(calls, 1);
  const rejected = vercelApi('fixture', async () => new Response('private', { status: 403 }));
  await assert.rejects(rejected('GET', '/v13/deployments/dpl_fixture'));
});

test('indexing subprocess receives only the scoped bypass, never management credentials or secret arguments', () => {
  const seoEnv = { SEO_VERIFIED_ORIGIN: approved.origin, SEO_REQUIRE_AUTOMATION_BYPASS: '1',
    SEO_AUTOMATION_BYPASS_SECRET: 'fixture-private-bypass' };
  const result = indexingChild(approved.origin, seoEnv, (_exe, args, options) => {
    assert.doesNotMatch(JSON.stringify(args), /fixture-private|Bearer/);
    assert.equal(options.env.SEO_AUTOMATION_BYPASS_SECRET, 'fixture-private-bypass');
    assert.equal(options.env.VERCEL_TOKEN, undefined);
    assert.equal(options.env.GITHUB_TOKEN, undefined);
    assert.equal(options.env.NODE_OPTIONS, undefined);
    assert.match(args.at(-1), /paths\[count\]/);
    return { status: 0, stdout: '{"passed":true}', stderr: 'REQUEST_AUDIT:7\n' };
  });
  assert.deepEqual(result, { passed: true, requests: 7 });
  assert.throws(() => indexingChild(approved.origin, seoEnv,
    () => ({ status: 1, stdout: '', stderr: 'fixture-private-bypass' })), /raw output suppressed/);
});

test('original GitHub verifier continues to reject CLI sources and wrong branch/repository', () => {
  const payload = { project: { id: approved.projectId }, environment: 'production', git: { sha: 'a'.repeat(40) }, url: approved.origin };
  const d = { id: approved.deploymentId, projectId: approved.projectId, ownerId: approved.teamId, target: 'production',
    readyState: 'READY', url: new URL(approved.origin).host, gitSource: { type: 'github', sha: payload.git.sha, ref: 'main', repoId: '1222592281' } };
  assert.equal(verifyDeployment(d, payload).sha, payload.git.sha);
  assert.throws(() => verifyDeployment({ ...d, gitSource: null }, payload));
  assert.throws(() => verifyDeployment({ ...d, gitSource: { ...d.gitSource, ref: 'feature' } }, payload));
  assert.throws(() => verifyDeployment({ ...d, gitSource: { ...d.gitSource, repoId: 'wrong' } }, payload));
});

test('workflow defaults to verify and permits only explicit enum report mode', () => {
  assert.equal(gateReportMode(['--workflow-mode']), false);
  assert.equal(gateReportMode(['--workflow-mode'], 'verify'), false);
  assert.equal(gateReportMode(['--workflow-mode'], 'report'), true);
  assert.equal(gateReportMode(['--verify']), false);
  assert.equal(gateReportMode(['--report']), true);
  for (const mode of ['', 'REPORT', '--report', 'report\n', 'verify;report']) {
    assert.throws(() => gateReportMode(['--workflow-mode'], mode));
  }
  for (const args of [[], ['--other'], ['--verify', '--report']]) assert.throws(() => gateReportMode(args));
});

test('manual workflow has only a default-verify mode input and retains protected environment', () => {
  const yml = readFileSync(new URL('../../.github/workflows/seo-cli-release-gate.yml', import.meta.url), 'utf8');
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /environment: seo-release/);
  assert.match(yml, /node scripts\/cli-release-gate.mjs --workflow-mode/);
  assert.match(yml, /default: verify\s+type: choice\s+options:\s+- verify\s+- report/);
  assert.match(yml, /GATE_MODE: \$\{\{ inputs.mode \}\}/);
  assert.doesNotMatch(yml, /statuses: write|pull_request|repository_dispatch|inputs\.(url|deployment|manifest)/);
});

test('automatic assignment changed during validation blocks the final report', async () => {
  const f = fixture(); const request = f.options.request;
  await assert.rejects(gate({ ...f.options, report: true, request: async (...args) => {
    f.deployment.autoAssignCustomDomains = true;
    return request(...args);
  } }));
  assert.equal(f.calls.catalog, 6);
  assert.equal(f.calls.patches.length, 0);
});

test('post-report check and public-alias readbacks must confirm the expected result', async () => {
  for (const failure of ['check', 'alias']) {
    const f = fixture(); const api = f.options.api;
    await assert.rejects(gate({ ...f.options, report: true, api: async (...args) => {
      const result = await api(...args);
      if (f.calls.patches.length && args[0] === 'GET') {
        if (failure === 'check' && args[1].includes('/check-runs/')) return { ...result, conclusion: 'failed' };
        if (failure === 'alias' && args[1] === '/v4/aliases/mangulina.do') return { deploymentId: 'dpl_other' };
      }
      return result;
    } }));
    assert.equal(f.calls.patches.length, 1);
  }
});
