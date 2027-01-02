import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { documentReferences } from './muse-document-links.mjs';

// Deliberate allowlist: never crawl the repository or accept user-supplied paths.
const root = new URL('../', import.meta.url);
const paths = JSON.parse(readFileSync(new URL('scripts/muse-document-paths.json', root), 'utf8'));
const relocations = JSON.parse(readFileSync(new URL('scripts/muse-document-relocations.json', root), 'utf8'));
const external = JSON.parse(readFileSync(new URL('scripts/muse-document-external.json', root), 'utf8'));
if (new Set(paths).size !== paths.length || paths.some(path => path !== 'AGENTS.md' && !/^docs\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.md$/.test(path))) throw new Error('Invalid or duplicate document allowlist entry.');
for (const [oldPath, target] of Object.entries(relocations)) {
  if (!/^docs\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.md$/.test(oldPath) || paths.includes(oldPath) || !paths.includes(target)) throw new Error('Invalid document relocation.');
}
// An external entry names one file mentioned by one bundled document. It may not
// hide a repository file, and an entry nobody uses must be removed.
for (const [source, entries] of Object.entries(external)) for (const [reference, entry] of Object.entries(entries)) {
  if (!paths.includes(source) || !/^[A-Za-z0-9_-]+\.md$/.test(reference) || paths.includes(reference) || existsSync(new URL(reference, root)) || existsSync(new URL(`docs/${reference}`, root)) || !/^external:[A-Za-z0-9_*./-]+$/.test(entry.path) || entry.path.includes('..') || !entry.reason) throw new Error('Invalid external document reference.');
}
const documents = paths.map(path => {
  const text = readFileSync(new URL(path, root), 'utf8');
  const title = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? path;
  const historical = path.includes('/reports/') || /JLG_|_IMPLEMENTATION\.md$/.test(path);
  return { path, title, uri: `mangulina://project/${path}`, sha256: createHash('sha256').update(text).digest('hex'),
    context: historical ? 'Historical implementation or task evidence; not current authorization to repeat actions.' : 'Project reference; apply current governance and the user-authorized task scope.',
    references: documentReferences(path, text, root, new Set(paths), relocations, external), text };
});
for (const [source, entries] of Object.entries(external)) for (const reference of Object.keys(entries)) {
  if (!documents.find(document => document.path === source).references.some(item => item.reference === reference && item.external)) throw new Error('Unused external document reference.');
}
const output = fileURLToPath(new URL('src/lib/muse/projectDocuments.generated.json', root));
const serialized = JSON.stringify(documents, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== serialized) throw new Error('MCP document bundle is stale. Run node scripts/build-muse-documents.mjs.');
} else {
  writeFileSync(output, serialized);
}
console.log(JSON.stringify({ documents: documents.length, checked: process.argv.includes('--check') }));
