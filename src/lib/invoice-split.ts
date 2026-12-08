import { invoiceLineJobId } from './job-invoicing';
import type { Invoice, InvoiceLineItem } from './types';

/**
 * Take one job off a batch invoice and give it an invoice of its own.
 *
 * A batch invoice is the normal way to bill a client's week, until one job on
 * it has to go out separately — a different PO, a landlord paying for one
 * site, a job the client disputes and the rest shouldn't wait on. The only
 * way to do that was to delete the batch and rebuild both halves by hand.
 *
 * The job's lines move across intact, so the new invoice bills exactly what
 * the batch billed for that job: same descriptions, same rates, same hours,
 * same materials. Nothing is re-priced on the way.
 */

export type SplitResult = {
  /** Lines staying on the batch invoice. */
  keptLines: InvoiceLineItem[];
  /** Lines moving to the new invoice. */
  movedLines: InvoiceLineItem[];
  /** Job ids remaining on the batch. */
  keptJobIds: string[];
  /** jobRefs for each side, so neither PDF names a job it no longer bills. */
  keptJobRefs: Invoice['jobRefs'];
  movedJobRefs: Invoice['jobRefs'];
};

/**
 * Which job a line is for. Via invoiceLineJobId, which also reads the
 * `job-<id>` line-id convention jobLaborLine writes — matching on the `jobId`
 * field alone missed labor lines saved before that field existed.
 */
const lineJobId = (l: InvoiceLineItem): string =>
  String(invoiceLineJobId(l as { id?: string; jobId?: string }) || '').trim();

/**
 * Which lines belong to a job.
 *
 * Labor lines carry `jobId`; so do materials once they have been assigned to
 * a job in the editor. A material line left unassigned on a batch stays on
 * the batch — moving it would bill the client for something on an invoice
 * that may not cover it.
 */
export function linesForJob(lines: InvoiceLineItem[], jobId: string): InvoiceLineItem[] {
  const want = String(jobId || '').trim();
  if (!want) return [];
  return lines.filter(l => lineJobId(l) === want);
}

/** Split an invoice's lines and job references around one job. */
export function splitJobFromInvoice(inv: Invoice, jobId: string): SplitResult | null {
  const want = String(jobId || '').trim();
  if (!want) return null;
  const lines = (inv.lineItems || []) as InvoiceLineItem[];
  const movedLines = linesForJob(lines, want);
  // Nothing to move means nothing to split: a job with no lines is not on
  // this invoice in any billable sense.
  if (!movedLines.length) return null;
  const keptLines = lines.filter(l => lineJobId(l) !== want);
  // Refuse to empty the invoice: that is a delete, and it has its own button
  // with its own confirmation and its own undo of what pointed at it.
  if (!keptLines.length) return null;

  const keptJobIds = (inv.workOrderIds || []).filter(id => id !== want);
  const refs = inv.jobRefs || [];
  return {
    keptLines,
    movedLines,
    keptJobIds,
    keptJobRefs: refs.filter(r => r.id !== want),
    movedJobRefs: refs.filter(r => r.id === want),
  };
}

/** Add up a set of lines the way the invoice does. */
export function totalsFor(lines: InvoiceLineItem[], taxRatePct: number): { subtotal: number; tax: number; total: number } {
  const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const subtotal = round(lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0));
  const taxable = round(lines.reduce(
    (s, l) => s + ((l as { taxable?: boolean }).taxable ? (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) : 0), 0));
  const tax = round(taxable * ((Number(taxRatePct) || 0) / 100));
  return { subtotal, tax, total: round(subtotal + tax) };
}

/**
 * The tax rate this invoice was built at, recovered from its own figures.
 *
 * Reading the live price book would re-tax an old invoice at today's rate.
 * Zero taxable lines means there is no rate to recover, and zero is right.
 */
export function impliedTaxRatePct(inv: Invoice): number {
  const lines = (inv.lineItems || []) as InvoiceLineItem[];
  const taxable = lines.reduce(
    (s, l) => s + ((l as { taxable?: boolean }).taxable ? (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) : 0), 0);
  const tax = Number(inv.tax) || 0;
  if (taxable <= 0 || tax <= 0) return 0;
  return Math.round((tax / taxable) * 10000) / 100;
}

/** Whether this invoice can have a job split off it, and why not if it can't. */
export function canSplitJob(inv: Invoice, jobId: string): { ok: boolean; reason?: string } {
  if (inv.status === 'paid') return { ok: false, reason: 'This invoice is marked paid.' };
  if (inv.status === 'void') return { ok: false, reason: 'This invoice is void.' };
  if ((inv.workOrderIds?.length || 0) < 2) return { ok: false, reason: 'Only one job is on this invoice.' };
  const split = splitJobFromInvoice(inv, jobId);
  if (!split) return { ok: false, reason: 'That job has no lines of its own on this invoice.' };
  return { ok: true };
}
