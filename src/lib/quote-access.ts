import type { QuoteStatus } from './types';

/**
 * Every status a client may see. Drafts are still being priced and approved in
 * the office. The security rules carry the same list, so a client's query has
 * to ask for exactly these (quote-access.test.ts keeps the two in step).
 */
export const CLIENT_QUOTE_STATUSES: Exclude<QuoteStatus, 'draft'>[] = [
  'sent', 'viewed', 'changes_requested', 'approved', 'rejected', 'expired', 'superseded',
  'converted_to_work_order', 'converted_to_project', 'converted_to_invoice', 'archived',
];

/** The office's time zone: the customer and the server must agree on which day it is. */
const OFFICE_TIME_ZONE = 'America/Detroit';

/** "Valid until Oct 6" includes Oct 6: the quote lapses when that day ends at the office. */
export function quoteLapsed(expirationDate: string | null | undefined, now = new Date()): boolean {
  const last = /^\d{4}-\d{2}-\d{2}/.exec(String(expirationDate || '').trim())?.[0];
  if (!last) return false;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: OFFICE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  return today > last;
}

/** Can the customer still say yes? Marked expired by the office, or past its date. */
export const quoteExpired = (q: { status: string; expirationDate?: string | null }, now = new Date()) =>
  q.status === 'expired'
  || (['sent', 'viewed', 'changes_requested'].includes(q.status) && quoteLapsed(q.expirationDate, now));
