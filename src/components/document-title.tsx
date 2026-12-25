'use client';

import { useEffect } from 'react';

const APP_TITLE = 'Aaromach Command Center';

/** Names the browser tab after the page, so several open tabs can be told apart. */
export function DocumentTitle({ title }: { title: string }) {
  useEffect(() => {
    document.title = `${title} · Aaromach`;
    return () => { document.title = APP_TITLE; };
  }, [title]);
  return null;
}
