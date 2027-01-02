import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { documentReferences } from '../../scripts/muse-document-links.mjs';

const root = new URL('../../', import.meta.url);
test('local Markdown references resolve sibling, root and parent paths without fetching external links', () => {
  const paths = new Set(['AGENTS.md', 'docs/discography.md', 'docs/architecture/MUSIC_ONTOLOGY.md']);
  const references = documentReferences('docs/discography.md', '../AGENTS.md; architecture/MUSIC_ONTOLOGY.md; docs/discography.md; [external](https://example.invalid/private.md)', root, paths);
  assert.deepEqual(references.map(ref => ref.path), ['AGENTS.md', 'docs/architecture/MUSIC_ONTOLOGY.md', 'docs/discography.md']);
  assert.ok(references.every(ref => ref.available));
});

test('only reviewed relocations resolve old archive paths; unknown lookalike paths stay unavailable', () => {
  const relocations = JSON.parse(readFileSync(new URL('../../scripts/muse-document-relocations.json', import.meta.url), 'utf8'));
  const paths = new Set(JSON.parse(readFileSync(new URL('../../scripts/muse-document-paths.json', import.meta.url), 'utf8')));
  for (const [oldPath, target] of Object.entries(relocations)) {
    const [reference] = documentReferences('AGENTS.md', oldPath, root, paths, relocations);
    assert.equal(reference.path, target);
    assert.equal(reference.relocatedFrom, oldPath);
    assert.equal(reference.reference, oldPath);
    assert.equal(reference.available, true);
  }
  const [unknown] = documentReferences('AGENTS.md', 'docs/unknown/PHASE-1.5-REPORT.md', root, paths, relocations);
  assert.equal(unknown.available, false);
  assert.ok(!unknown.relocatedFrom);
});

test('missing and excluded references stay unavailable and preserve a usable source path', () => {
  const references = documentReferences('docs/I18N_QUICK_FIX_CHECKLIST.md', 'docs/I18N_FORENSIC_AUDIT.md; ../CLAUDE.md', root, new Set());
  assert.equal(references[0].path, 'docs/I18N_FORENSIC_AUDIT.md');
  assert.match(references[0].reason, /Missing/);
  assert.equal(references[1].path, 'CLAUDE.md');
  assert.match(references[1].reason, /Outside/);
  assert.ok(references.every(ref => !ref.available));
});

test('only the reviewed shared-knowledge reference is external; the same name elsewhere is still missing', () => {
  const external = JSON.parse(readFileSync(new URL('../../scripts/muse-document-external.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.entries(external).map(([source, entries]) => [source, Object.keys(entries)]), [['AGENTS.md', ['CURRENT_MEMORY.md']]]);
  const paths = new Set(['AGENTS.md']);
  const [shared] = documentReferences('AGENTS.md', 'CURRENT_MEMORY.md', root, paths, {}, external);
  assert.equal(shared.reference, 'CURRENT_MEMORY.md');
  assert.equal(shared.external, true);
  assert.equal(shared.available, false);
  assert.match(shared.reason, /Google Drive/);
  const missing = [
    ...documentReferences('docs/discography.md', 'CURRENT_MEMORY.md', root, paths, {}, external),
    ...documentReferences('AGENTS.md', 'docs/CURRENT_MEMORY.md; ../CURRENT_MEMORY.md; OPEN_QUESTIONS.md; ../../private/notes.md', root, paths, {}, external),
  ];
  assert.equal(missing.length, 5);
  for (const reference of missing) {
    assert.equal(reference.available, false);
    assert.ok(!reference.external);
    assert.match(reference.reason, /Missing/);
  }
});
