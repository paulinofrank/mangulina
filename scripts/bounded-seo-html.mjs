export const MAX_SEO_HTML_BYTES = 2 * 1024 * 1024;

export function boundedHtmlText(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_SEO_HTML_BYTES) {
    throw new Error('SEO HTML exceeds the response byte limit.');
  }
  return text;
}

/** Fetch bodies are decoded by fetch; count actual bytes, not just the header. */
export async function readSeoHtml(response) {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_SEO_HTML_BYTES)) {
    try { await response.body?.cancel(); } catch { /* Do not expose remote errors. */ }
    throw new Error('SEO HTML length header exceeds or violates the byte limit.');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SEO_HTML_BYTES) throw new Error('SEO HTML exceeds the response byte limit.');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    try { await reader.cancel(); } catch { /* Do not expose remote errors. */ }
    reader.releaseLock();
  }
}
