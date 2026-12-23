import type { Invoice } from './types';

/**
 * What an invoice still owes, and which invoices count as open.
 *
 * Before `partial`, an invoice was either fully unpaid or fully paid, so
 * "outstanding" could be summed from `invoice.total`. With part payments
 * recorded that overstates A/R by whatever has already come in — a $10,000
 * invoice with $7,000 collected is $3,000 outstanding, not $10,000. Every
 * outstanding figure goes through `invoiceBalance` so there's one answer.
 *
 * QuickBooks is the payment record (docs/billing-roadmap.md): the sync writes
 * `amountPaid` and `qbo.balance` from the QuickBooks invoice. `amountPaid` is
 * the app's own field so a balance can be shown without a QuickBooks link
 * (manual part payments, or before the first sync).
 */

/** Invoices that have gone to the client and aren't settled — i.e. A/R. */
export const OPEN_INVOICE_STATUSES: Invoice['status'][] = ['sent', 'partial', 'overdue'];

/** Invoices that exist in QuickBooks' books: sent to the client, in any state. */
export const ISSUED_INVOICE_STATUSES: Invoice['status'][] = ['sent', 'partial', 'overdue', 'paid'];

const money = (n: number | null | undefined) => Number(n) || 0;

/** Counted toward outstanding A/R. Drafts are listed but never counted; void isn't owed. */
export const isOpenInvoice = (inv: Pick<Invoice, 'status'>): boolean =>
  OPEN_INVOICE_STATUSES.includes(inv.status);

/** Sent to the client at some point — used for "was it invoiced?" checks. */
export const isIssuedInvoice = (inv: Pick<Invoice, 'status'>): boolean =>
  ISSUED_INVOICE_STATUSES.includes(inv.status);

/**
 * What's come in against this invoice. Prefers the app's `amountPaid`; falls
 * back to `total − qbo.balance` when only QuickBooks' balance is known. A
 * paid invoice is paid in full even if neither field was ever written (every
 * invoice marked paid before part payments existed).
 */
export function invoicePaid(inv: Pick<Invoice, 'status' | 'total' | 'amountPaid' | 'qbo'>): number {
  const total = money(inv.total);
  if (inv.status === 'paid') return total;
  if (inv.status === 'void' || inv.status === 'draft') return 0;
  if (inv.amountPaid != null) return Math.min(Math.max(money(inv.amountPaid), 0), total);
  const bal = inv.qbo?.balance;
  if (bal != null) return Math.min(Math.max(total - money(bal), 0), total);
  return 0;
}

/** What's still owed: never negative, never more than the invoice total. */
export function invoiceBalance(inv: Pick<Invoice, 'status' | 'total' | 'amountPaid' | 'qbo'>): number {
  if (inv.status === 'void' || inv.status === 'paid') return 0;
  return Math.max(money(inv.total) - invoicePaid(inv), 0);
}

/** Outstanding A/R across a list — balance owed, not invoice totals. */
export function outstandingTotal(invoices: Pick<Invoice, 'status' | 'total' | 'amountPaid' | 'qbo'>[]): number {
  return invoices.filter(isOpenInvoice).reduce((s, inv) => s + invoiceBalance(inv), 0);
}

/**
 * The status an invoice should have for a QuickBooks balance, or null to leave
 * it alone. Keeps one rule for how a balance becomes a status:
 *  - balance 0 on a real amount → paid;
 *  - balance below the total     → partial (something came in, not all of it);
 *  - balance equal to the total  → untouched (nothing has come in; whether
 *    it's 'sent' or 'overdue' is the due date's business, not the balance's).
 */
export function statusForBalance(
  current: Invoice['status'],
  balance: number,
  total: number,
  dueDate?: string,
  today = new Date().toISOString().slice(0, 10),
): 'paid' | 'partial' | 'sent' | 'overdue' | null {
  if (!isIssuedInvoice({ status: current }) || !(total > 0) || !Number.isFinite(balance) || balance < 0 || balance > total) return null;
  if (balance <= 0) return current === 'paid' ? null : 'paid';
  if (balance < total) return current === 'partial' ? null : 'partial';
  if (current === 'paid' || current === 'partial') return dueDate && dueDate.slice(0, 10) < today ? 'overdue' : 'sent';
  return null;
}
