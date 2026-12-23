'use client';

import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, Download, ExternalLink, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { documentUrl, previewKind, readPreviewBytes, type ViewableDoc, type PreviewKind } from '@/lib/project-document-preview';

export { isImageDoc } from '@/lib/project-document-preview';
export type { ViewableDoc } from '@/lib/project-document-preview';

type SheetPreview = { name: string; rows: string[][]; limited: boolean };
type Preview = { kind: 'text' | 'word'; text: string } | { kind: 'pdf'; pdf: PDFDocumentProxy } | { kind: 'sheet'; sheets: SheetPreview[] };

const MAX_TEXT_CHARS = 250_000;
const MAX_SHEET_ROWS = 200;
const MAX_SHEET_COLS = 30;
const MAX_SHEETS = 15;

function PreviewNotice({ children }: { children: React.ReactNode }) {
  return <div role="status" className="flex min-h-32 items-center justify-center p-5 text-center text-sm text-text-muted">{children}</div>;
}

function PdfPreview({ pdf, name }: { pdf: PDFDocumentProxy; name: string }) {
  const [number, setNumber] = useState(1);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let render: { cancel: () => void; promise: Promise<void> } | undefined;
    setBusy(true);
    setError(false);
    (async () => {
      try {
        const page = await pdf.getPage(number);
        if (cancelled || !canvas.current) return;
        const original = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 1700 / Math.max(original.width, original.height));
        const viewport = page.getViewport({ scale });
        canvas.current.width = Math.ceil(viewport.width);
        canvas.current.height = Math.ceil(viewport.height);
        render = page.render({ canvas: canvas.current, viewport });
        await render.promise;
        if (!cancelled) setBusy(false);
      } catch {
        if (!cancelled) { setError(true); setBusy(false); }
      }
    })();
    return () => { cancelled = true; render?.cancel(); };
  }, [pdf, number]);

  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center justify-center gap-2">
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={number <= 1 || busy} onClick={() => setNumber(n => n - 1)}><ChevronLeft size={16} /></Button>
        <span aria-live="polite" className="text-sm tabular-nums">Page {number} of {pdf.numPages}</span>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={number >= pdf.numPages || busy} onClick={() => setNumber(n => n + 1)}><ChevronRight size={16} /></Button>
      </div>
      {busy && <PreviewNotice>Rendering page…</PreviewNotice>}
      {error && <PreviewNotice>This page could not be rendered. Try opening the original.</PreviewNotice>}
      <canvas ref={canvas} role="img" aria-label={`${name}, page ${number}`} className={`${busy || error ? 'hidden' : 'block'} mx-auto h-auto max-w-full rounded border border-border-sub bg-white`} />
    </div>
  );
}

function SpreadsheetPreview({ sheets }: { sheets: SheetPreview[] }) {
  const [index, setIndex] = useState(0);
  const sheet = sheets[index];
  if (!sheet) return <PreviewNotice>This spreadsheet has no readable sheets.</PreviewNotice>;
  return (
    <div className="space-y-3 p-3">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Sheet
        <select className="max-w-full rounded border border-border-sub bg-bg-secondary px-2 py-1" value={index} onChange={e => setIndex(Number(e.target.value))}>
          {sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
        </select>
      </label>
      <p className="text-xs text-text-muted">Read-only cell values (up to 15 sheets). Formatting, formulas and charts are not reproduced. {sheet.limited && `Showing up to ${MAX_SHEET_ROWS} rows and ${MAX_SHEET_COLS} columns.`}</p>
      {sheet.rows.length ? <div className="max-w-full overflow-x-auto rounded border border-border-sub">
        <table className="w-full text-xs">
          <tbody>{sheet.rows.map((row, i) => <tr key={i} className="border-b border-border-sub">
            <th scope="row" className="bg-bg-tertiary p-2 text-right font-normal text-text-muted">{i + 1}</th>
            {row.map((cell, j) => <td key={j} className="max-w-64 break-words border-l border-border-sub p-2 align-top">{cell}</td>)}
          </tr>)}</tbody>
        </table>
      </div> : <PreviewNotice>This sheet is empty.</PreviewNotice>}
    </div>
  );
}

/** The existing file URL is requested directly by the user's browser. The
 * result is never sent to a converter, never executed as HTML, and is discarded
 * when the selected document changes or the modal closes. */
function DocumentBody({ doc, url, kind }: { doc: ViewableDoc; url: string; kind: PreviewKind }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [imageReady, setImageReady] = useState(false);

  useEffect(() => {
    if (kind === 'image' || kind === 'unsupported') return;
    const controller = new AbortController();
    let pdfTask: { destroy: () => Promise<void> } | undefined;
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      controller.abort();
      if (!cancelled) setError('The preview took too long to load.');
    }, 30_000);
    (async () => {
      try {
        const bytes = await readPreviewBytes(url, controller.signal);
        if (cancelled || controller.signal.aborted) return;
        let next: Preview;
        if (kind === 'pdf') {
          const pdfjs = await import('pdfjs-dist');
          if (cancelled || controller.signal.aborted) return;
          pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
          const task = pdfjs.getDocument({ data: bytes });
          pdfTask = task;
          next = { kind, pdf: await task.promise };
        } else if (kind === 'sheet') {
          const { unzipSync } = await import('fflate');
          // Inspect ZIP directory sizes without expanding attachments. Reject
          // over-large workbooks before the workbook reader can allocate them.
          let expanded = 0;
          let entries = 0;
          unzipSync(bytes, { filter: file => {
            expanded += file.originalSize;
            entries++;
            if (expanded > 32 * 1024 * 1024 || entries > 1000) throw new Error('Workbook is too large to preview.');
            return false;
          } });
          const XLSX = await import('xlsx');
          const book = XLSX.read(bytes, { type: 'array', sheetRows: MAX_SHEET_ROWS + 1, cellHTML: false });
          next = { kind, sheets: book.SheetNames.slice(0, MAX_SHEETS).map(name => {
            const sheet = book.Sheets[name];
            if (!sheet || !sheet['!ref']) return { name, rows: [], limited: false };
            const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
            const limited = range.e.r > MAX_SHEET_ROWS - 1 || range.e.c > MAX_SHEET_COLS - 1;
            const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '', range: { s: { r: 0, c: 0 }, e: { r: Math.min(range.e.r, MAX_SHEET_ROWS - 1), c: Math.min(range.e.c, MAX_SHEET_COLS - 1) } } })
              .map(row => row.map(cell => String(cell ?? '').slice(0, 4000)));
            return { name, rows, limited };
          }) };
        } else if (kind === 'word') {
          // Only the document's main XML, not scripts, external links, images,
          // active content or HTML. A text excerpt is explicitly not a layout proof.
          const { unzipSync, strFromU8 } = await import('fflate');
          const files = unzipSync(bytes, { filter: file => file.name === 'word/document.xml' && file.originalSize <= 4 * 1024 * 1024 });
          const xml = files['word/document.xml'];
          if (!xml) throw new Error('No readable Word document text was found.');
          const parsed = new DOMParser().parseFromString(strFromU8(xml), 'application/xml');
          if (parsed.getElementsByTagName('parsererror').length) throw new Error('This Word document could not be read.');
          const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
          const text = Array.from(parsed.getElementsByTagNameNS(ns, 'p')).map(p => Array.from(p.getElementsByTagNameNS(ns, 't')).map(t => t.textContent || '').join('')).join('\n');
          next = { kind, text: text.slice(0, MAX_TEXT_CHARS) };
        } else {
          next = { kind: 'text', text: new TextDecoder().decode(bytes).slice(0, MAX_TEXT_CHARS) };
        }
        if (!cancelled && !controller.signal.aborted) setPreview(next);
      } catch {
        if (!cancelled && !controller.signal.aborted) setError('This file could not be previewed. It may be inaccessible, too large, damaged or password-protected.');
      } finally { window.clearTimeout(timeout); }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
      void pdfTask?.destroy().catch(() => undefined);
    };
  }, [kind, url]);

  if (error) return <PreviewNotice>{error} Use Open original or Download below.</PreviewNotice>;
  if (kind === 'unsupported') return <PreviewNotice>This file type cannot be previewed here. Use Open original or Download below.</PreviewNotice>;
  if (kind === 'image') return <div className="p-3">
    {!imageReady && <PreviewNotice>Loading image…</PreviewNotice>}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img decoding="async" referrerPolicy="no-referrer" src={url} alt={doc.name} onLoad={() => setImageReady(true)} onError={() => setError('This image could not be loaded.')} className={`${imageReady ? 'block' : 'hidden'} mx-auto h-auto max-w-full rounded-lg object-contain`} />
  </div>;
  if (!preview) return <PreviewNotice><Loader2 size={16} className="mr-2 animate-spin" /> Loading preview…</PreviewNotice>;
  if (preview.kind === 'pdf') return <PdfPreview pdf={preview.pdf} name={doc.name} />;
  if (preview.kind === 'sheet') return <SpreadsheetPreview sheets={preview.sheets} />;
  return <div className="space-y-2 p-3">
    <p className="text-xs text-text-muted">{preview.kind === 'word' ? 'Read-only Word text; original layout, images and formatting are not reproduced.' : 'Read-only text preview.'} {preview.text.length >= MAX_TEXT_CHARS && 'Preview is truncated.'}</p>
    <pre className="whitespace-pre-wrap break-words text-sm leading-relaxed">{preview.text || 'No readable text.'}</pre>
  </div>;
}

export function DocumentViewer({ doc, onOpenChange }: { doc: ViewableDoc | null; onOpenChange: (open: boolean) => void }) {
  const url = documentUrl(doc?.url);
  const returnFocus = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={!!doc} onOpenChange={onOpenChange}>
      <DialogContent onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }} onCloseAutoFocus={e => { if (returnFocus.current?.isConnected) { e.preventDefault(); returnFocus.current.focus(); } }} className="flex h-[min(90svh,56rem)] w-[calc(100vw-1.5rem)] max-w-5xl flex-col gap-0 overflow-hidden bg-bg-elevated p-0">
        <DialogHeader className="shrink-0 border-b border-border-sub p-4 pr-12 text-left">
          <DialogTitle className="break-words text-base">{doc?.name || 'Document preview'}</DialogTitle>
          <DialogDescription className="break-words">{doc?.originalName && doc.originalName !== doc.name ? doc.originalName : 'Read-only document preview'}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto bg-bg-primary" data-testid="project-document-preview">
          {doc && url ? <DocumentBody key={url + '|' + doc.name} doc={doc} url={url} kind={previewKind(doc)} /> : <PreviewNotice>No valid file link is available.</PreviewNotice>}
        </div>
        {url && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border-sub p-3">
            <Button asChild variant="outline" size="sm"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} className="mr-1.5" /> Open original</a></Button>
            <Button asChild variant="outline" size="sm"><a href={url} download={doc?.originalName || doc?.name} target="_blank" rel="noopener noreferrer"><Download size={14} className="mr-1.5" /> Download</a></Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
