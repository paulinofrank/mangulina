import { existsSync } from 'node:fs';
import { posix } from 'node:path';

// Extract local Markdown references, including plain filenames in the rules.
// This discovers metadata only: it never reads a linked file or follows a URL.
// External references are reviewed one by one in muse-document-external.json, by
// source document and exact filename. Anything else that is missing stays an error.
export function documentReferences(path, text, root, allowlist, relocations = {}, external = {}) {
  const localText = text.replace(/https?:\/\/[^\s)>]+/g, '');
  const references = [...new Set([...localText.matchAll(/(?:\.\.\/|docs\/)?(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.md\b/g)].map(match => match[0]))];
  return references.map(reference => {
    const candidates = [...new Set([posix.normalize(posix.join(posix.dirname(path), reference)), posix.normalize(reference), posix.join('docs', reference)])];
    const safe = candidates.filter(candidate => !candidate.startsWith('../') && !posix.isAbsolute(candidate));
    const direct = safe.find(candidate => allowlist.has(candidate));
    const relocatedFrom = !direct ? safe.find(candidate => Object.hasOwn(relocations, candidate) && allowlist.has(relocations[candidate])) : undefined;
    const outside = !direct && Object.hasOwn(external, path) && Object.hasOwn(external[path], reference) ? external[path][reference] : undefined;
    if (outside) return { reference, path: outside.path, available: false, external: true, reason: outside.reason };
    const target = direct ?? (relocatedFrom ? relocations[relocatedFrom] : undefined) ?? safe.find(candidate => existsSync(new URL(candidate, root)));
    return { reference, path: target ?? (reference.startsWith('docs/') ? posix.normalize(reference) : candidates[0]), available: Boolean(target && allowlist.has(target)),
      ...(relocatedFrom ? { relocatedFrom } : {}),
      ...(!target ? { reason: 'Missing local Markdown reference; ask the editor.' } : !allowlist.has(target) ? { reason: 'Outside the reviewed document bundle; ask the editor if required.' } : {}) };
  });
}
