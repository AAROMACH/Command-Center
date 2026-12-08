import { format } from 'date-fns';
import { parseLocalDate } from '@/lib/jobs';
import { isApproved } from '@/lib/approvals';
import type { Invoice, Quote } from '@/lib/types';

/**
 * What a quote or invoice row should say, and which action belongs to it.
 *
 * Both lists used to show the same three facts in every tab, so Sent looked
 * identical to Draft except for the badge — the one date that actually
 * mattered (when did this go out? when was it approved?) was only in the
 * detail dialog. And the action buttons were laid out by whatever happened to
 * be rendered, so "Send" and "Resend" landed in different places down the
 * column because one word is two letters longer than the other.
 *
 * Both answers live here rather than in the components, because the quote
 * page, the financials panel and the sales portal all need them and were each
 * deciding for themselves.
 */

/** A date-only value ('2026-12-07') parsed in local time; anything else as an instant. */
function asDate(value?: string | null): Date | null {
  const s = String(value || '').trim();
  if (!s) return null;
  // A bare yyyy-MM-dd read as an instant lands on the previous evening in
  // every timezone west of UTC, which is how due dates used to show a day early.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return parseLocalDate(s) ?? null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 'Dec 7, 2026', or '' when there is nothing to show. */
export function shortDate(value?: string | null): string {
  const d = asDate(value);
  return d ? format(d, 'MMM d, yyyy') : '';
}

export type StatusDate = { label: string; text: string };

/**
 * The date that explains a quote's current status — when it was sent, when it
 * was approved, when it expired — not merely when it was created.
 *
 * Falls back down the chain rather than showing nothing: a quote marked sent
 * by an older version of the app has no `sentAt`, and "Created" is still a
 * more useful answer than a blank cell.
 */
export function quoteStatusDate(q: Quote): StatusDate | null {
  const pick = (label: string, ...values: (string | null | undefined)[]): StatusDate | null => {
    for (const v of values) {
      const text = shortDate(v);
      if (text) return { label, text };
    }
    return null;
  };
  switch (q.status) {
    case 'draft':
      return pick('Created', q.createdAt);
    case 'sent':
      return pick('Sent', q.sentAt, q.createdAt);
    case 'viewed':
      return pick('Viewed', q.viewedAt) || pick('Sent', q.sentAt, q.createdAt);
    case 'changes_requested':
      return pick('Changes asked', q.updatedAt, q.sentAt);
    case 'approved':
    case 'converted_to_work_order':
    case 'converted_to_project':
    case 'converted_to_invoice':
      return pick('Approved', q.approvedAt, q.updatedAt);
    case 'rejected':
      return pick('Rejected', q.rejectedAt, q.updatedAt);
    case 'expired':
      return pick('Expired', q.expirationDate, q.updatedAt);
    case 'archived':
      return pick('Archived', q.updatedAt);
    case 'superseded':
      return pick('Superseded', q.updatedAt);
    default:
      return pick('Created', q.createdAt);
  }
}

/** True when this quote's expiry is worth showing beside the status date. */
export function showsExpiry(q: Quote): boolean {
  return !!q.expirationDate && ['draft', 'sent', 'viewed', 'changes_requested'].includes(q.status);
}

export type ActionSlot =
  /** Submit / resubmit for internal approval, or open the pending review. */
  | 'review'
  /** Send or resend it to the client. */
  | 'send'
  /** Someone else has to approve it first — a note, not a button. */
  | 'waiting'
  /** Nothing to do (voided). */
  | 'none';

/**
 * Which of the two action columns this invoice fills.
 *
 * Review and Send are mutually exclusive for any one invoice, so they get a
 * column each and every row leaves one of them empty. That is what keeps
 * Preview, Download, Review and Send in the same four places all the way down
 * the list regardless of which buttons a given row happens to need.
 */
export function invoiceActionSlot(invoice: Invoice, opts: {
  /** The viewer may approve invoices (Super / Payroll Admin). */
  approver?: boolean;
  /** Sales portal: send approved invoices only. */
  salesMode?: boolean;
  /** Sales with "Create invoices", looking at their own draft. */
  salesCanSubmit?: boolean;
} = {}): ActionSlot {
  if (invoice.status === 'void') return 'none';
  const needsApproval = invoice.status === 'draft' && !isApproved(invoice.approval);
  if (!needsApproval) return 'send';
  if (opts.salesMode && !opts.salesCanSubmit) return 'waiting';
  if (!opts.approver) return 'review';
  return 'send';
}
