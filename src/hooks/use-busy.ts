'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * Runs one save at a time. A second click while the first is still going is
 * ignored: a double click on "Create" used to make two jobs. The lock is a
 * ref because two clicks can land before React re-renders the button.
 */
export function useBusy() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await task(); } finally { lock.current = false; setBusy(false); }
  }, []);
  return { busy, run };
}
