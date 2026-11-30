'use client';

import { useState } from 'react';
import { Loader2, Sparkles, Check, HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { auth } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import type { PolishKind, PolishResult, PolishContext } from '@/lib/writing-style';

/**
 * "Clean up wording" for an assignment or project.
 *
 * Suggestions only, like the site-walk gap check: the rewrite is shown beside
 * the current text and the user applies each field. Nothing is saved here —
 * the parent's existing save path handles that, so an applied suggestion is
 * just a normal unsaved edit the user can still change or abandon.
 */
export function PolishWriting({
  kind, title, scope, context, onApply, scopeLabel = 'Scope', className,
}: {
  kind: PolishKind;
  title: string;
  scope: string;
  context?: PolishContext;
  onApply: (patch: { title?: string; scope?: string }) => void;
  /** "Scope" on projects, "Description" on assignments. */
  scopeLabel?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PolishResult | null>(null);
  const [applied, setApplied] = useState<{ title?: boolean; scope?: boolean }>({});

  const nothingToDo = !title.trim() && !scope.trim();

  const run = async () => {
    setBusy(true); setError(''); setApplied({});
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/polish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind, title, scope, context }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not rewrite this right now.');
      setResult(data as PolishResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rewrite this right now.');
    } finally {
      setBusy(false);
    }
  };

  const Row = ({ field, label, before, after }: {
    field: 'title' | 'scope'; label: string; before: string; after: string;
  }) => (
    <div className="rounded-lg border border-border-sub bg-bg-primary p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
        {applied[field] ? (
          <span className="flex items-center gap-1 text-[11px] font-medium text-text-green">
            <Check size={12} /> Applied
          </span>
        ) : (
          <Button
            type="button" size="sm" variant="outline"
            className="h-7 text-[11px]"
            onClick={() => {
              onApply({ [field]: after });
              setApplied(a => ({ ...a, [field]: true }));
            }}
          >
            Use this
          </Button>
        )}
      </div>
      <div className="space-y-2">
        <div>
          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-text-muted">Now</p>
          <p className="whitespace-pre-wrap break-words text-[12px] leading-snug text-text-muted line-through decoration-text-muted/40">
            {before || '(empty)'}
          </p>
        </div>
        <div>
          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-text-muted">Suggested</p>
          <p className="whitespace-pre-wrap break-words text-[12px] leading-snug text-text-primary">
            {after}
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className={cn('space-y-2', className)}>
      <Button
        type="button" variant="outline" size="sm"
        onClick={run} disabled={busy || nothingToDo}
        className="h-8 text-[12px]"
        title={nothingToDo ? 'Write something first.' : undefined}
      >
        {busy
          ? <Loader2 size={13} className="mr-1.5 animate-spin" />
          : <Sparkles size={13} className="mr-1.5" />}
        {result ? 'Rewrite again' : 'Clean up wording'}
      </Button>

      {error && <p className="text-[12px] text-text-red">{error}</p>}

      {result && (
        <div className="space-y-2">
          {!result.title && !result.scope && (
            <p className="text-[12px] text-text-muted">
              Already reads the way it should — no changes suggested.
            </p>
          )}

          {result.title && (
            <Row field="title" label="Title" before={title} after={result.title} />
          )}
          {result.scope && (
            <Row field="scope" label={scopeLabel} before={scope} after={result.scope} />
          )}

          {result.changes.length > 0 && (
            <ul className="space-y-0.5 pl-1">
              {result.changes.map((c, i) => (
                <li key={i} className="text-[11px] text-text-muted">· {c}</li>
              ))}
            </ul>
          )}

          {result.questions.length > 0 && (
            <div className="rounded-lg border border-accent-gold bg-bg-primary p-3">
              <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-accent-gold">
                <HelpCircle size={12} /> Needs an answer before this goes out
              </p>
              <ul className="space-y-0.5">
                {result.questions.map((q, i) => (
                  <li key={i} className="text-[12px] leading-snug text-text-secondary">· {q}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
