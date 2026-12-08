/**
 * Where "back" should actually go.
 *
 * Every detail page declares its back link as a fixed href — the assignment
 * page says `/admin/assignments`, the site page says its client. That is right
 * when you got there from the list, and wrong the rest of the time: opening a
 * job from a client's Recent jobs and pressing back landed you on Assignments,
 * a page you had never been on, with the client you were reading gone.
 *
 * So the previous in-app path is recorded as you navigate, and back prefers it.
 * The declared href stays as the fallback for a deep link, a refresh or a new
 * tab, where there is no previous page to return to.
 */

export const NAV_PREV_KEY = 'cc:nav:prev';

/** A label for a path, for the back link to name where it goes. */
export function pageLabel(pathname: string): string {
  const p = (pathname || '').split('?')[0].replace(/\/+$/, '');
  if (!p) return 'Back';
  const seg = p.split('/').filter(Boolean);
  // A detail page (…/assignments/abc123) is named after its section, since the
  // record's own name isn't in the URL.
  const known: Record<string, string> = {
    assignments: 'Assignments', clients: 'Clients', projects: 'Projects', quotes: 'Quotes & Invoices',
    dispatch: 'Dispatch', financials: 'Financials', payroll: 'Payroll', directory: 'Directory',
    reports: 'Reports', analytics: 'Analytics', messaging: 'Messages', crm: 'CRM',
    requests: 'Requests', 'site-walks': 'Site walks', materials: 'Materials', assets: 'Assets',
    settings: 'Settings', dashboard: 'Dashboard', logs: 'Logs', invoices: 'Invoices',
    schedule: 'Schedule', jobs: 'Jobs', sites: 'Sites', audit: 'Payroll audit',
  };
  // Walk from the end so /admin/clients/abc/sites/xyz reads as "Sites".
  for (let i = seg.length - 1; i >= 0; i--) {
    const name = known[seg[i]];
    if (name) return name;
  }
  return 'Back';
}

export type BackTarget = {
  /** 'history' uses the router's own back, so scroll position comes back too. */
  mode: 'history' | 'href';
  href: string;
  label: string;
};

/**
 * Pick the back target: the page actually came from, else the declared one.
 *
 * `prev` is only trusted when it is a real, different in-app path. A refresh
 * records the same path twice, and an external referrer records nothing.
 */
export function backTarget({ prev, fallbackHref, fallbackLabel, current }: {
  prev?: string | null;
  fallbackHref: string;
  fallbackLabel: string;
  current?: string | null;
}): BackTarget {
  const p = String(prev || '').trim();
  const here = String(current || '').trim();
  const usable =
    p.startsWith('/') &&
    !p.startsWith('//') &&
    p !== here &&
    // Returning to the page you are on is not going back.
    p.split('?')[0] !== here.split('?')[0];
  if (!usable) return { mode: 'href', href: fallbackHref, label: fallbackLabel };
  // Coming from the list the page already points at: keep that page's own
  // wording rather than re-deriving it.
  const sameAsFallback = p.split('?')[0] === fallbackHref.split('?')[0];
  return { mode: 'history', href: p, label: sameAsFallback ? fallbackLabel : pageLabel(p) };
}
