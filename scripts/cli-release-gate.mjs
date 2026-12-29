import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runCatalogSeo } from './check-catalog-prefetch-seo.mjs';

export const approvalUrl = new URL('../.github/release-approvals/catalog-prefetch-20261228.json', import.meta.url);
export const approvalDigest = '98c85ecee54d88131527feaa284181958d1bcba12f92df1c40c71f6f0febdd6e';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const expectedContext = 'Mangulina staged SEO (production)';
export function loadApproval(bytes) {
  assert.equal(sha256(bytes), approvalDigest, 'Approval differs from the reviewed bytes.');
  return JSON.parse(bytes);
}

export function workflowIdentity(env) {
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch', 'Manual trusted workflow required.');
  assert.equal(env.GITHUB_REPOSITORY, 'paulinofrank/mangulina', 'Wrong workflow repository.');
  assert.equal(env.GITHUB_REF, 'refs/heads/main', 'Default branch workflow required.');
  assert.equal(env.GITHUB_WORKFLOW_REF, 'paulinofrank/mangulina/.github/workflows/seo-cli-release-gate.yml@refs/heads/main',
    'Wrong workflow identity.');
  assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.equal(env.GITHUB_WORKFLOW_SHA, env.GITHUB_SHA, 'Workflow/source revision mismatch.');
  assert.match(env.GITHUB_RUN_ID ?? '', /^\d+$/);
  return `https://github.com/paulinofrank/mangulina/actions/runs/${env.GITHUB_RUN_ID}`;
}

export function gateReportMode(args, mode) {
  assert.equal(args.length, 1, 'One explicit gate mode is required.');
  if (args[0] === '--workflow-mode') {
    const selected = mode === undefined ? 'verify' : mode;
    assert.ok(['verify', 'report'].includes(selected), 'Invalid workflow gate mode.');
    return selected === 'report';
  }
  assert.ok(['--verify', '--report'].includes(args[0]), 'Invalid explicit gate mode.');
  return args[0] === '--report';
}

function deploymentIdentity(d, a) {
  assert.equal(d.id, a.deploymentId);
  assert.equal(d.projectId, a.projectId);
  assert.equal(d.ownerId ?? d.teamId, a.teamId);
  assert.equal(d.target, 'production');
  assert.equal(d.readyState, 'READY');
  assert.equal(d.readySubstate, 'STAGED');
  assert.equal(d.autoAssignCustomDomains, false, 'Automatic custom-domain assignment must be explicitly disabled.');
  assert.equal(d.source, 'cli');
  assert.ok(d.gitSource == null, 'CLI exception must not relax the GitHub verifier.');
  assert.equal(`https://${d.url}`, a.origin);
}

function checkIdentity(run, a) {
  for (const key of ['deploymentId', 'projectId', 'checkId']) assert.equal(run[key], a[key]);
  assert.equal(run.id, a.checkRunId);
  assert.equal(run.ownerId, a.teamId);
  assert.equal(run.name, expectedContext);
  assert.equal(run.blocks, 'deployment-alias');
  assert.deepEqual(run.targets, ['production']);
  assert.deepEqual(run.source, { kind: 'git-provider', provider: 'github', externalCheckName: expectedContext });
  assert.equal(run.status, 'running', 'Completed/expired checks must not be resurrected.');
  assert.ok(run.conclusion == null);
}

export function sourceFiles(tree) {
  assert.ok(Array.isArray(tree), 'Expected complete raw file tree.');
  const files = new Map();
  const names = new Set();
  let nodes = 0;
  function visit(entries, parent = '', depth = 0) {
    assert.ok(depth < 30 && Array.isArray(entries));
    for (const item of entries) {
      assert.ok(++nodes <= 1500, 'Tree node budget exceeded.');
      assert.ok(typeof item.name === 'string' && item.name.length &&
        !/[\\/\x00-\x1f%]/.test(item.name) && !['.', '..'].includes(item.name), 'Unsafe tree name.');
      const name = parent + item.name;
      assert.ok(!names.has(name), 'Duplicate tree path.');
      names.add(name);
      assert.ok(Number.isInteger(item.mode), 'Missing file mode.');
      if (item.type === 'directory') {
        assert.ok((item.mode & 0o170000) === 0 || (item.mode & 0o170000) === 0o040000, 'Unsafe directory mode.');
        visit(item.children, name + '/', depth + 1);
      } else {
        assert.equal(item.type, 'file', 'Symlinks/partial/unknown tree entries are forbidden.');
        assert.ok((item.mode & 0o170000) === 0 || (item.mode & 0o170000) === 0o100000, 'Unsafe file mode.');
        assert.ok(!item.children?.length);
        assert.match(item.uid ?? '', /^[A-Za-z0-9_-]{1,128}$/);
        assert.ok(!files.has(name), 'Duplicate source path.');
        files.set(name, item.uid);
      }
    }
  }
  visit(tree);
  return files;
}

export async function verifySources(a, tree, getContents) {
  const actual = sourceFiles(tree);
  assert.deepEqual([...actual.keys()].sort(), a.files.map(f => f.path).sort(), 'Uploaded source path set mismatch.');
  let bytes = 0;
  for (const file of a.files) {
    const response = await getContents(actual.get(file.path));
    assert.equal(typeof response.data, 'string', 'Expected base64 file response.');
    assert.ok(response.data.length <= Math.ceil(file.size / 3) * 4, 'File response exceeds approved length.');
    const content = Buffer.from(response.data, 'base64');
    assert.equal(content.toString('base64'), response.data, 'Noncanonical base64.');
    assert.equal(content.length, file.size, 'Uploaded source size mismatch.');
    bytes += content.length;
    assert.ok(bytes <= 5 * 1024 * 1024, 'Source byte budget exceeded.');
    assert.equal(sha256(content), file.sha256, 'Uploaded source SHA-256 mismatch.');
  }
  return { files: actual.size, bytes };
}

function publicAlias(d, a) {
  assert.equal(d.deploymentId ?? d.deployment?.id, a.baselineDeployment, 'Production advanced; re-review required.');
}

export async function gate({ approvalBytes, env, api, indexing, request, report = false, now = Date.now, sourceVerifier = verifySources }) {
  const a = loadApproval(approvalBytes);
  const runUrl = workflowIdentity(env);
  assert.ok(now() < Date.parse(a.notAfter), 'Approval expired.');
  deploymentIdentity(await api('GET', `/v13/deployments/${a.deploymentId}`), a);
  publicAlias(await api('GET', '/v4/aliases/mangulina.do'), a);
  const runPath = `/v2/deployments/${a.deploymentId}/check-runs/${a.checkRunId}`;
  checkIdentity(await api('GET', runPath), a);
  const configured = await api('GET', `/v2/projects/${a.projectId}/checks/${a.checkId}`);
  assert.equal(configured.id, a.checkId);
  assert.equal(configured.name, a.checkName);
  assert.equal(configured.blocks, 'deployment-alias');
  assert.deepEqual(configured.source, { kind: 'git-provider', provider: 'github', externalCheckName: expectedContext });
  const sources = await sourceVerifier(a, await api('GET', `/v6/deployments/${a.deploymentId}/files`),
    uid => api('GET', `/v8/deployments/${a.deploymentId}/files/${uid}`));
  assert.equal(sources.files, a.files.length);
  assert.equal(sources.bytes, a.files.reduce((total, file) => total + file.size, 0));
  const p = await api('GET', `/v9/projects/${a.projectId}`);
  assert.equal(p.id, a.projectId);
  const tokens = Object.entries(p.protectionBypass ?? {}).filter(([, value]) => value.scope === 'automation-bypass');
  assert.equal(tokens.length, 1, 'Exactly one existing bypass credential required; no token creation is supported.');
  const seoEnv = { SEO_VERIFIED_ORIGIN: a.origin, SEO_REQUIRE_AUTOMATION_BYPASS: '1', SEO_AUTOMATION_BYPASS_SECRET: tokens[0][0] };
  const indexResult = await indexing(a.origin, seoEnv);
  assert.equal(indexResult.passed, true, 'Indexing suite failed.');
  assert.equal(indexResult.requests, 7, 'Indexing request count mismatch.');
  const catalogResult = await runCatalogSeo({ origin: a.origin, env: seoEnv, request });
  assert.equal(catalogResult.passed, true, 'Catalog suite failed.');
  assert.equal(catalogResult.requests, 6);
  // Re-read identity and gate state immediately before the only possible write.
  assert.ok(now() < Date.parse(a.notAfter), 'Approval expired during validation.');
  deploymentIdentity(await api('GET', `/v13/deployments/${a.deploymentId}`), a);
  publicAlias(await api('GET', '/v4/aliases/mangulina.do'), a);
  checkIdentity(await api('GET', runPath), a);
  const receipt = { deploymentId: a.deploymentId, approvalSha256: approvalDigest, sources,
    explicitSiteRequests: 13, passed: true, reported: false, runUrl };
  if (report) {
    const updated = await api('PATCH', runPath, { status: 'completed', conclusion: 'succeeded',
      completedAt: now(), externalUrl: runUrl,
      output: { summary: `Verified ${sources.files} source SHA-256 hashes and 13 bounded SEO checks for ${a.deploymentId}; approval ${approvalDigest}.` } });
    assert.equal(updated.id, a.checkRunId);
    assert.equal(updated.deploymentId, a.deploymentId);
    assert.equal(updated.checkId, a.checkId);
    assert.equal(updated.ownerId, a.teamId);
    assert.equal(updated.status, 'completed');
    assert.equal(updated.conclusion, 'succeeded');
    const confirmed = await api('GET', runPath);
    assert.equal(confirmed.id, a.checkRunId);
    assert.equal(confirmed.deploymentId, a.deploymentId);
    assert.equal(confirmed.projectId, a.projectId);
    assert.equal(confirmed.ownerId, a.teamId);
    assert.equal(confirmed.checkId, a.checkId);
    assert.equal(confirmed.status, 'completed');
    assert.equal(confirmed.conclusion, 'succeeded');
    publicAlias(await api('GET', '/v4/aliases/mangulina.do'), a);
    receipt.reported = true;
  }
  return receipt;
}

export function indexingChild(origin, seoEnv, spawn = spawnSync) {
  const script = fileURLToPath(new URL('./check-public-indexing.mjs', import.meta.url));
  const paths = ['/archive/1997', '/archive/1997/page/2', '/songs?page=2', '/es/archive/1997',
    '/es/archive/1997/page/2', '/es/songs?page=2', '/songs?q=amor'];
  const code = `const fetchOriginal=globalThis.fetch;let count=0;const paths=${JSON.stringify(paths)};
    globalThis.fetch=async(url,init)=>{if(String(url)!==${JSON.stringify(origin)}+paths[count]||init?.redirect!=='error'||(init?.method??'GET')!=='GET')throw Error('Outside fixed request budget');count++;return fetchOriginal(url,init)};
    process.on('exit',()=>console.error('REQUEST_AUDIT:'+count));
    process.argv=[process.execPath,${JSON.stringify(script)},'--origin',${JSON.stringify(origin)}];
    await import(${JSON.stringify(pathToFileURL(script).href)});`;
  const cleanEnv = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const child = spawn(process.execPath, ['--input-type=module', '-e', code],
    { env: { ...cleanEnv, ...seoEnv }, encoding: 'utf8', timeout: 340000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, 'Bounded indexing child failed; raw output suppressed.');
  const result = JSON.parse(child.stdout);
  return { passed: result.passed, requests: Number(child.stderr.match(/REQUEST_AUDIT:(\d+)/)?.[1]) };
}

export function vercelApi(token, request = globalThis.fetch) {
  assert.ok(token, 'Existing VERCEL_TOKEN required.');
  let calls = 0;
  return async (method, path, body) => {
    assert.ok(++calls <= 470, 'Management request budget exceeded.');
    assert.ok(['GET', 'PATCH'].includes(method) && /^\/v\d+\/[A-Za-z0-9_./-]+$/.test(path));
    if (method === 'PATCH') assert.equal(path, '/v2/deployments/dpl_7joBMRrAjgHPPNnxHx7CjpJZemjT/check-runs/ckr_ca399177-5090-47f2-a9f7-9ebe1af59d95',
      'Only the exact reviewed check run may be updated.');
    const response = await request(`https://api.vercel.com${path}?teamId=team_F1zAZJuK32zFWVzIjMD2x4OF`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    assert.ok(response.ok && !response.redirected, 'Vercel API request failed; no fallback or retry.');
    const reader = response.body.getReader();
    const chunks = []; let size = 0;
    try {
      for (;;) { const next = await reader.read(); if (next.done) break;
        size += next.value.length; assert.ok(size <= 2 * 1024 * 1024, 'Management response size cap exceeded.'); chunks.push(next.value); }
    } finally { await reader.cancel(); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = gateReportMode(process.argv.slice(2), process.env.GATE_MODE);
    const receipt = await gate({ approvalBytes: readFileSync(approvalUrl), env: process.env,
      api: vercelApi(process.env.VERCEL_TOKEN), indexing: indexingChild, request: globalThis.fetch,
      report });
    console.log(JSON.stringify(receipt, null, 2));
  } catch {
    console.error('CLI release gate failed closed. No success receipt; no automatic retry, override, promotion or credential creation.');
    process.exitCode = 1;
  }
}
