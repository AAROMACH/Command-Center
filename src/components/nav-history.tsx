'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { NAV_PREV_KEY, backTarget } from '@/lib/nav-history';
import { cn } from '@/lib/utils';

/**
 * Records the page you were on before this one, in sessionStorage so it is
 * per-tab and gone when the tab is. Mounted once in the app layout.
 */
export function NavHistoryTracker() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    try {
      const last = sessionStorage.getItem('cc:nav:current');
      // Only the path, so a tab or filter change on the same page is not a
      // new page to come back to.
      if (last && last !== pathname) sessionStorage.setItem(NAV_PREV_KEY, last);
      sessionStorage.setItem('cc:nav:current', pathname);
    } catch { /* private mode: back falls back to the declared href */ }
  }, [pathname]);
  return null;
}

/**
 * The back link in a page header. Goes to the page you came from when there
 * is one, and to the page's declared parent otherwise.
 */
export function BackLink({ href, label, className }: { href: string; label: string; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  // Resolved after mount: sessionStorage isn't readable while rendering on the
  // server, and the declared href is the correct first paint either way.
  const [target, setTarget] = useState(() => backTarget({ fallbackHref: href, fallbackLabel: label }));
  useEffect(() => {
    let prev: string | null = null;
    try { prev = sessionStorage.getItem(NAV_PREV_KEY); } catch { /* ignore */ }
    setTarget(backTarget({ prev, fallbackHref: href, fallbackLabel: label, current: pathname }));
  }, [href, label, pathname]);

  const cls = cn('mb-2 inline-flex items-center gap-1 text-[12px] font-medium text-text-muted hover:text-text-primary', className);
  if (target.mode === 'history') {
    return (
      <button type="button" className={cls} onClick={() => router.back()}>
        <ChevronLeft size={14} /> {target.label}
      </button>
    );
  }
  return (
    <Link href={target.href} className={cls}>
      <ChevronLeft size={14} /> {target.label}
    </Link>
  );
}
