'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { Loader2, ScanText, Check, HelpCircle, X, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { auth } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import {
  EXTRACT_FIELDS, FIELD_LABEL, FIELD_GROUPS, MAX_IMAGES, anyExtracted,
  type ExtractResult, type ExtractFieldName,
} from '@/lib/intake-extract';

/**
 * "Read from an email screenshot" for the new assignment / project dialogs.
 *
 * Paste, drop or choose up to four images. Each extracted value is shown beside
 * the words it came from so the reviewer checks rather than trusts, and applies
 * per field. Nothing is saved here — applied values are ordinary unsaved edits
 * on the parent form.
 */

/** Downscales in the browser so a phone screenshot does not hit the size cap. */
async function prepare(file: File): Promise<{ mimeType: string; data: string; preview: string }> {
  if (file.type === 'application/pdf') {
    const data = await toBase64(file);
    return { mimeType: file.type, data, preview: '' };
  }
  const bitmap = await createImageBitmap(file);
  const MAX_EDGE = 2000;
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read that image.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { mimeType: 'image/jpeg', data: dataUrl.split(',')[1] || '', preview: dataUrl };
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error('Could not read that file.'));
    r.onloadend = () => resolve(String(r.result).split(',')[1] || '');
    r.readAsDataURL(file);
  });
}

type Shot = { mimeType: string; data: string; preview: string; name: string };

export function IntakeExtract({ kind, onApplyAll, className }: {
  kind: 'assignment' | 'project';
  /**
   * Receives the whole extraction. Routing to form fields lives in
   * lib/intake-extract (routeToAssignment / routeToProject) so it is testable
   * and the two dialogs cannot drift apart.
   */
  onApplyAll: (result: ExtractResult) => void;
  className?: string;
}) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ExtractResult | null>(null);
  const [applied, setApplied] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const addFiles = useCallback(async (files: File[]) => {
    setError('');
    const usable = files.filter(f => f.type.startsWith('image/') || f.type === 'application/pdf');
    if (usable.length === 0) {
      setError('Use a screenshot, photo or PDF.');
      return;
    }
    try {
      const prepared = await Promise.all(usable.map(async f => ({
        ...(await prepare(f)), name: f.name || 'pasted image',
      })));
      setShots(prev => [...prev, ...prepared].slice(0, MAX_IMAGES));
      setResult(null);
      setApplied(new Set());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  }, []);

  // Paste is the normal path: screenshot the email, click here, Ctrl+V.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files || []);
      if (files.length) { e.preventDefault(); void addFiles(files); }
    };
    el.addEventListener('paste', onPaste);
    return () => el.removeEventListener('paste', onPaste);
  }, [addFiles]);

  const run = async () => {
    if (shots.length === 0) return;
    setBusy(true); setError(''); setApplied(new Set());
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/extract-intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          kind,
          images: shots.map(s => ({ mimeType: s.mimeType, data: s.data })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not read that image right now.');
      setResult(data as ExtractResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that image right now.');
    } finally {
      setBusy(false);
    }
  };

  const applyAll = () => {
    if (!result) return;
    onApplyAll(result);
    setApplied(new Set(EXTRACT_FIELDS.filter(f => result[f].value)));
  };

  const found = result ? EXTRACT_FIELDS.filter(f => result[f].value) : [];
  const missing = result ? EXTRACT_FIELDS.filter(f => !result[f].value) : [];
  const destination = kind === 'project'
    ? 'Contacts go to the site contact fields; breaks, quiet hours and entry rules go to site access instructions.'
    : 'Contacts, end time and access restrictions are added to the scope — an assignment has no separate fields for them.';

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={cn('space-y-2 outline-none', className)}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => {
        e.preventDefault(); setDragging(false);
        void addFiles(Array.from(e.dataTransfer.files || []));
      }}
    >
      <div
        className={cn(
          'rounded-lg border border-dashed p-3 text-center transition-colors',
          dragging ? 'border-brand-red bg-bg-elevated' : 'border-border-main bg-bg-primary',
        )}
      >
        <p className="text-[12px] text-text-secondary">
          Paste a screenshot of the email, drop it here, or{' '}
          <button
            type="button"
            className="font-semibold text-brand-blue underline"
            onClick={() => inputRef.current?.click()}
          >
            choose a file
          </button>
        </p>
        <p className="mt-0.5 text-[11px] text-text-muted">
          Up to {MAX_IMAGES} images or a PDF. Click this box first, then Ctrl+V.
        </p>
        <input
          ref={inputRef} type="file" multiple accept="image/*,application/pdf"
          className="hidden"
          onChange={e => { void addFiles(Array.from(e.target.files || [])); e.target.value = ''; }}
        />
      </div>

      {shots.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {shots.map((s, i) => (
            <div key={i} className="relative">
              {s.preview
                ? <img src={s.preview} alt={s.name}
                    className="h-16 w-16 rounded border border-border-sub object-cover" />
                : <div className="flex h-16 w-16 items-center justify-center rounded border border-border-sub text-[10px] text-text-muted">
                    PDF
                  </div>}
              <button
                type="button"
                aria-label={`Remove ${s.name}`}
                className="absolute -right-1.5 -top-1.5 rounded-full border border-border-main bg-bg-elevated p-0.5 text-text-muted hover:text-text-red"
                onClick={() => { setShots(p => p.filter((_, j) => j !== i)); setResult(null); }}
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button" variant="outline" size="sm"
          onClick={run} disabled={busy || shots.length === 0}
          className="h-8 text-[12px]"
        >
          {busy
            ? <Loader2 size={13} className="mr-1.5 animate-spin" />
            : <ScanText size={13} className="mr-1.5" />}
          {result ? 'Read again' : 'Read the email'}
        </Button>
        {result && found.length > 0 && (
          <Button type="button" size="sm" onClick={applyAll} className="h-8 text-[12px]">
            <Upload size={13} className="mr-1.5" />
            {applied.size > 0 ? 'Fill the form again' : `Fill the form (${found.length})`}
          </Button>
        )}
      </div>

      {error && <p className="text-[12px] text-text-red">{error}</p>}

      {result && !anyExtracted(result) && (
        <p className="text-[12px] text-text-muted">
          Nothing could be read from that. Check it is the right screenshot and
          that the text is legible.
        </p>
      )}

      {result && found.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] text-text-muted">{destination}</p>
          {FIELD_GROUPS.map(group => {
            const fields = group.fields.filter(f => result[f].value);
            if (fields.length === 0) return null;
            return (
              <div key={group.label} className="rounded-lg border border-border-sub bg-bg-primary p-2.5">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                  {group.label}
                </p>
                <div className="space-y-2">
                  {fields.map(f => {
                    const field = result[f];
                    return (
                      <div key={f}>
                        <p className="text-[11px] text-text-muted">{FIELD_LABEL[f]}</p>
                        <p className="whitespace-pre-wrap break-words text-[12.5px] leading-snug text-text-primary">
                          {field.value}
                        </p>
                        {field.evidence && (
                          <p className="mt-0.5 break-words border-l-2 border-border-main pl-2 text-[11px] italic leading-snug text-text-muted">
                            “{field.evidence}”
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {result && missing.length > 0 && (
        <p className="text-[11px] text-text-muted">
          Not found: {missing.map(f => FIELD_LABEL[f]).join(', ')}.
        </p>
      )}

      {result && result.questions.length > 0 && (
        <div className="rounded-lg border border-accent-gold bg-bg-primary p-3">
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-accent-gold">
            <HelpCircle size={12} /> Confirm before dispatching
          </p>
          <ul className="space-y-0.5">
            {result.questions.map((q, i) => (
              <li key={i} className="text-[12px] leading-snug text-text-secondary">· {q}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
