'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { resolveRecordLink } from '@/lib/notification-links';

/** Remove only the handled deep link, leaving filters and unrelated params intact. */
export function clearRecordLink(param: string) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(param)) return;
  url.searchParams.delete(param);
  window.history.replaceState(window.history.state, '', url);
}

/**
 * Resolve only against records the page is already authorized to read. Wait
 * for its first snapshot, and react to navigation even when the route stays
 * mounted. Never substitute a different record with the same date or title.
 * Call inside a Suspense boundary (Next requires it for useSearchParams).
 */
export function useRecordLink<T extends { id: string }>(
  param: string, records: readonly T[], ready: boolean,
  onOpen: (record: T) => void, onUnavailable: () => void,
  { consume = true }: { consume?: boolean } = {},
) {
  const id = useSearchParams().get(param);
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!id) { handled.current = null; return; }
    if (handled.current === id) return;
    const result = resolveRecordLink(id, records, ready);
    if (result.status === 'waiting') return;
    handled.current = id;
    if (result.status === 'found') onOpen(result.record);
    else onUnavailable();
    if (consume || result.status === 'unavailable') clearRecordLink(param);
  }, [id, records, ready, onOpen, onUnavailable, param, consume]);
}
