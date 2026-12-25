import { canAccessPath, portalForPath } from './route-permissions';
import type { Technician } from './types';

/**
 * Sign-in return path: a signed-out person who opens a link (an email, a text,
 * a bookmark) lands on that page after signing in, not on their dashboard.
 * The path travels as /login?from=…, so it is untrusted input.
 */

/** The login URL that comes back to `path` (pathname plus query) afterwards. */
export function loginHref(path: string): string {
  const back = safeReturnPath(path);
  return back ? `/login?from=${encodeURIComponent(back)}` : '/login';
}

/** `raw` as a path inside one of the portals, or '' when it is anything else. */
export function safeReturnPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/')) return '';
  let url: URL;
  // Parsing against a placeholder origin catches //host, /\host and encoded tricks.
  try { url = new URL(raw, 'https://app.invalid'); } catch { return ''; }
  if (url.origin !== 'https://app.invalid') return '';
  const portal = portalForPath(url.pathname);
  if (!portal || !(url.pathname === `/${portal}` || url.pathname.startsWith(`/${portal}/`))) return '';
  return url.pathname + url.search;
}

/** The page to open after sign-in, or '' when there is none this user may see. */
export function returnPathFor(user: Technician, raw: string | null | undefined): string {
  const path = safeReturnPath(raw);
  return path && canAccessPath(user, path.split('?')[0]) ? path : '';
}
