import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentUrl, previewKind, readPreviewBytes, MAX_PREVIEW_BYTES } from '../project-document-preview.ts';

const url = 'https://firebasestorage.googleapis.com/v0/b/demo/o/projectDocuments%2Fsite%2Fplan.pdf?alt=media&token=fixture';

test('recognizes encoded Firebase filenames and custom display names', () => {
  assert.equal(previewKind({ name: 'Ground floor plan', url }), 'pdf');
  assert.equal(previewKind({ name: 'Rack', originalName: 'rack.PNG' }), 'image');
  assert.equal(previewKind({ name: 'Notes', originalName: 'report.txt', type: 'doc' }), 'text');
  assert.equal(previewKind({ name: 'Scope', originalName: 'scope.docx' }), 'word');
  assert.equal(previewKind({ name: 'Equipment', originalName: 'equipment.xlsx' }), 'sheet');
  assert.equal(previewKind({ name: 'Legacy', originalName: 'old.ppt' }), 'unsupported');
});
test('accepts original HTTPS links unchanged, rejects unsafe or missing URLs', () => {
  assert.equal(documentUrl(url), url);
  assert.equal(documentUrl('http://127.0.0.1:9199/file.pdf'), 'http://127.0.0.1:9199/file.pdf');
  for (const bad of [undefined, '', 'javascript:alert(1)', 'data:text/html,X', 'file:///tmp/no', 'http://example.com/file', 'https://user:pass@example.com/file']) {
    assert.equal(documentUrl(bad), null);
  }
});
test('reads direct file bytes without credentials or referrer', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (input, opts) => {
      assert.equal(input, url);
      assert.equal(opts.credentials, 'omit');
      assert.equal(opts.referrerPolicy, 'no-referrer');
      return new Response('hello');
    };
    const result = await readPreviewBytes(url, new AbortController().signal);
    assert.equal(new TextDecoder().decode(result), 'hello');
  } finally { globalThis.fetch = original; }
});
test('rejects unavailable files and advertised/streamed oversized files', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('not found', { status: 404 });
    await assert.rejects(readPreviewBytes(url, new AbortController().signal));
    globalThis.fetch = async () => new Response('x', { headers: { 'content-length': String(MAX_PREVIEW_BYTES + 1) } });
    await assert.rejects(readPreviewBytes(url, new AbortController().signal), /large/);
    globalThis.fetch = async () => new Response(new Uint8Array(MAX_PREVIEW_BYTES + 1));
    await assert.rejects(readPreviewBytes(url, new AbortController().signal), /large/);
  } finally { globalThis.fetch = original; }
});
