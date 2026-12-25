'use client';

import { useEffect } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** What every portal shows when a page crashes: plain words, a retry and a way out. */
export function ErrorScreen({ error, reset, area }: { error: Error & { digest?: string }; reset: () => void; area: string }) {
  useEffect(() => { console.error(`[${area} error]`, error); }, [area, error]);
  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-6 px-6 text-center">
      <div className="rounded-full border border-border-alert bg-brand-red-dim p-4">
        <AlertTriangle size={32} className="text-text-red" aria-hidden />
      </div>
      <div className="space-y-2">
        <h1 className="text-lg font-semibold text-text-primary">Something went wrong</h1>
        <p className="max-w-sm text-sm text-text-muted">This page didn't load. Check your connection and try again. If it keeps happening, tell the office what you were doing.</p>
        {error.digest && <p className="font-mono text-[11px] text-text-muted">Reference: {error.digest}</p>}
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Button onClick={reset}><RotateCcw size={14} className="mr-1" /> Try again</Button>
        {/* A full page load on purpose: it clears whatever state caused the crash. */}
        <Button variant="outline" onClick={() => { window.location.href = '/portal-select'; }}>Go to the start page</Button>
      </div>
    </div>
  );
}
