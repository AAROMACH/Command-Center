/** Only existing, browser-safe file links may be opened. No URL is relayed to a
 * third-party document converter (Firebase download URLs can carry tokens). */
export type ViewableDoc = { name: string; url?: string; type?: string; originalName?: string };
export type PreviewKind = 'image' | 'pdf' | 'text' | 'sheet' | 'word' | 'unsupported';

export function documentUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      ? url.href : null;
  } catch { return null; }
}

function getExtension(value?: string): string {
  if (!value) return '';
  // URL paths may contain the original filename escaped by Firebase Storage.
  let name = value.split(/[?#]/)[0];
  try { name = decodeURIComponent(name); } catch { /* malformed data */ }
  return name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() || '';
}

export function previewKind(doc: ViewableDoc): PreviewKind {
  const extension = getExtension(doc.originalName) || getExtension(doc.url) || getExtension(doc.name);
  if (doc.type === 'pdf' || extension === 'pdf') return 'pdf';
  if (doc.type === 'img' || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif', 'avif'].includes(extension)) return 'image';
  if (doc.type === 'csv' || ['txt', 'csv', 'log', 'md', 'json'].includes(extension)) return 'text';
  if (extension === 'xlsx') return 'sheet';
  if (extension === 'docx') return 'word';
  return 'unsupported';
}

export const isImageDoc = (doc: ViewableDoc) => previewKind(doc) === 'image';

// Match the current admin project's upload ceiling. Legacy/large files can
// still use the existing original link; do not allocate unbounded memory.
export const MAX_PREVIEW_BYTES = 10 * 1024 * 1024;

export async function readPreviewBytes(url: string, signal: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('The file could not be accessed.');
  const size = Number(response.headers.get('content-length'));
  if (size > MAX_PREVIEW_BYTES) throw new Error('This file is too large for an in-app preview.');
  if (!response.body) throw new Error('No file data was returned.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_PREVIEW_BYTES) {
        await reader.cancel();
        throw new Error('This file is too large for an in-app preview.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
