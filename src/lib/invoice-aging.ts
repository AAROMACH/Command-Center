import { parseLocalDate } from './jobs';
import { invoiceBalance, isOpenInvoice } from './invoice-balance';
import type { Invoice } from './types';
import type { Tone } from './status-styles';

/**
 * How late an invoice is, and how much is at risk in each band.
 *
 * The list could say an invoice was "sent" and what it was due, and leave the
 * arithmetic to whoever was reading — so a client 50 days late looked exactly
 * like one due next week. Chasing money meant exporting the CSV and sorting
 * it by hand.
 *
 * Only open invoices age (lib/invoice-balance OPEN_INVOICE_STATUSES): a draft
 * has not been issued so nothing is owed, void is cancelled, paid is settled.
 * And the figure that ages is the BALANCE, not the total — a $10,000 invoice
 * with $7,000 collected is $3,000 of late money, not $10,000.
 */

export type AgingBucket = 'current' | 'd1_15' | 'd16_30' | 'd31_45' | 'd46_60' | 'd60_plus';

/** In order, oldest debt last — the order a report reads in. */
export const AGING_BUCKETS: AgingBucket[] = ['current', 'd1_15', 'd16_30', 'd31_45', 'd46_60', 'd60_plus'];

export const AGING_LABEL: Record<AgingBucket, string> = {
  current: 'Current',
  d1_15: '1–15 days late',
  d16_30: '16–30 days late',
  d31_45: '31–45 days late',
  d46_60: '46–60 days late',
  d60_plus: 'Over 60 days late',
};

/** Short form for a badge in a list, where the column is narrow. */
export const AGING_SHORT: Record<AgingBucket, string> = {
  current: 'Current',
  d1_15: '1–15d',
  d16_30: '16–30d',
  d31_45: '31–45d',
  d46_60: '46–60d',
  d60_plus: '60d+',
};

/**
 * Severity, through the shared tone system (lib/status-styles) so aging reads
 * the same as every other status in the app rather than inventing colours.
 */
export const AGING_TONE: Record<AgingBucket, Tone> = {
  current: 'done',
  d1_15: 'info',
  d16_30: 'progress',
  d31_45: 'problem',
  d46_60: 'problem',
  d60_plus: 'problem',
};

const DAY_MS = 86400000;

/** Midnight local, so "days late" counts calendar days and not part-days. */
function startOfLocalDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Whole days past the due date, or null when it cannot be known.
 *
 * Negative means not due yet. The due date is parsed in local time: read as a
 * UTC instant, a bare `2026-12-07` lands on the previous evening everywhere
 * west of UTC and every invoice would read a day later than it is.
 */
export function daysLate(dueDate: string | null | undefined, now: Date = new Date()): number | null {
  const due = parseLocalDate(dueDate);
  if (!due || Number.isNaN(due.getTime())) return null;
  return Math.round((startOfLocalDay(now) - startOfLocalDay(due)) / DAY_MS);
}

/** Which band a given lateness falls in. Boundaries do not overlap. */
export function bucketForDays(days: number): AgingBucket {
  if (days <= 0) return 'current';
  if (days <= 15) return 'd1_15';
  if (days <= 30) return 'd16_30';
  if (days <= 45) return 'd31_45';
  if (days <= 60) return 'd46_60';
  // Past 60 gets its own band rather than being lumped into 46–60, which
  // would hide the worst debt inside the band above it.
  return 'd60_plus';
}

export type Aging = {
  bucket: AgingBucket;
  /** Whole days past due; negative when it is not due yet. */
  days: number;
  /** What is still owed on it. */
  balance: number;
  label: string;
  short: string;
  tone: Tone;
};

/**
 * An invoice's aging, or null when it does not age — not open, or no due date
 * to measure from. Null means "show nothing here", never "current": claiming
 * an invoice with no due date is current would be an answer we do not have.
 */
export function invoiceAging(inv: Invoice, now: Date = new Date()): Aging | null {
  if (!isOpenInvoice(inv)) return null;
  const days = daysLate(inv.dueDate, now);
  if (days == null) return null;
  const bucket = bucketForDays(days);
  return {
    bucket, days,
    balance: invoiceBalance(inv),
    label: AGING_LABEL[bucket],
    short: AGING_SHORT[bucket],
    tone: AGING_TONE[bucket],
  };
}

/** True once an invoice is actually late, whatever its stored status says. */
export function isLate(inv: Invoice, now: Date = new Date()): boolean {
  const a = invoiceAging(inv, now);
  return !!a && a.bucket !== 'current';
}

export type AgingSummary = {
  /** Per bucket: how many invoices and how much is owed. */
  byBucket: Record<AgingBucket, { count: number; amount: number }>;
  /** Everything open, current included. */
  totalOpen: number;
  /** Only the late money — what someone has to go and collect. */
  totalLate: number;
  /** Open invoices with no due date, so they are not silently ignored. */
  undated: number;
  /** What those undated invoices still owe. */
  undatedAmount: number;
};

/** Totals per band across a list, for the strip above the invoice list. */
export function agingSummary(invoices: Invoice[], now: Date = new Date()): AgingSummary {
  const byBucket = Object.fromEntries(
    AGING_BUCKETS.map(b => [b, { count: 0, amount: 0 }]),
  ) as AgingSummary['byBucket'];
  let totalOpen = 0, totalLate = 0, undated = 0, undatedAmount = 0;
  for (const inv of invoices) {
    if (!isOpenInvoice(inv)) continue;
    const a = invoiceAging(inv, now);
    if (!a) { undated++; undatedAmount += invoiceBalance(inv); totalOpen += invoiceBalance(inv); continue; }
    byBucket[a.bucket].count++;
    byBucket[a.bucket].amount = round2(byBucket[a.bucket].amount + a.balance);
    totalOpen = round2(totalOpen + a.balance);
    if (a.bucket !== 'current') totalLate = round2(totalLate + a.balance);
  }
  return { byBucket, totalOpen: round2(totalOpen), totalLate: round2(totalLate), undated, undatedAmount: round2(undatedAmount) };
}

/** The bands actually present, so a summary never shows six empty chips. */
export function presentBuckets(s: AgingSummary): AgingBucket[] {
  return AGING_BUCKETS.filter(b => s.byBucket[b].count > 0);
}

function round2(n: number): number {
  return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
}
