import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { createDocId } from './generateId';
import { docNumber, newInvoiceNumber } from './doc-number';
import { ID_PREFIXES } from './constants';
import type { Invoice } from './types';
import { toInvoiceLines } from './price-lines';
import type { PriceDocResult, PriceDocValues } from '@/components/price-doc-editor';
import { fromInvoiceLines } from './price-lines';
import { invoiceLineJobId, jobIdsFromLines, orderLinesByJob } from './job-invoicing';

/** Editor values for an existing invoice. */
export function invoiceToEditor(inv: Invoice): Partial<PriceDocValues> {
  return {
    customerType: inv.clientId ? 'in_app_client' : 'external_customer',
    clientId: inv.clientId || '',
    customerName: inv.clientId ? '' : inv.clientName,
    customerEmail: inv.customerEmail || '',
    invoiceNumber: inv.invoiceNumber,
    title: inv.title || '',
    issueDate: (inv.issueDate || '').slice(0, 10),
    dueDate: (inv.dueDate || '').slice(0, 10),
    ...(inv.paymentTerms ? { paymentTerms: inv.paymentTerms } : {}),
    relatedId: inv.projectId || inv.workOrderId || '',
    // Carried so editing a batch keeps its jobs and the titles the PDF needs.
    ...(inv.workOrderIds?.length ? { relatedIds: inv.workOrderIds } : {}),
    ...(inv.batch ? { batch: true } : {}),
    ...(inv.jobRefs?.length ? { jobRefs: inv.jobRefs } : {}),
    status: inv.status,
    terms: inv.notes || '',
    lines: fromInvoiceLines(inv.lineItems),
  };
}

/** Builds the invoice doc from the editor and saves it; returns its id. */
export async function saveInvoiceFromEditor(r: PriceDocResult, existing: Invoice | null, extra: Partial<Invoice> = {}, opts: { editorCanApprove?: boolean } = {}): Promise<string> {
  const id = existing?.id || await createDocId(ID_PREFIXES.INVOICE);
  // Project ids are 'prj-…' (older ones 'proj…'); anything else is a job.
  const isProject = /^pro?j/.test(r.relatedId);
  const clientName = r.customerType === 'in_app_client'
    ? (r.client?.clientCompany || r.client?.name || existing?.clientName || '')
    : (r.customerCompany || r.customerName);
  const invoice: Invoice = {
    ...(existing || {}),
    id,
    // Blank (or the old random default) = the date + running number.
    invoiceNumber: existing ? (r.invoiceNumber.trim() || existing.invoiceNumber || docNumber(id, r.issueDate || new Date())) : newInvoiceNumber(r.invoiceNumber, id, r.issueDate),
    title: r.title.trim() || undefined,
    clientId: r.customerType === 'in_app_client' ? r.clientId : '',
    clientName,
    createdBy: existing ? existing.createdBy : auth.currentUser?.uid,
    customerEmail: r.customerType === 'external_customer' ? (r.customerEmail || null) : null,
    projectId: r.relatedId && isProject ? r.relatedId : undefined,
    workOrderId: r.relatedId && !isProject ? r.relatedId : undefined,
    issueDate: r.issueDate,
    dueDate: r.dueDate,
    // Snapshot, not a live lookup: changing a client's terms later must never
    // move the due date on an invoice already sent. QuickBooks reads this
    // first and only falls back to issue → due arithmetic.
    paymentTerms: r.paymentTerms || existing?.paymentTerms || null,
    // Snapshot: a job retitled later must not change an invoice already sent.
    jobRefs: r.jobRefs,
    ...(r.batch || (r.relatedIds?.length || 0) > 1 ? { batch: true } : {}),
    status: r.status,
    // Save job links and keep each job's labor ahead of its materials.
    lineItems: toInvoiceLines(orderLinesByJob(
      r.lines.map(line => ({ ...line, jobId: invoiceLineJobId(line) })), r.relatedIds || [],
    )),
    notes: r.terms,
    subtotal: r.totals.subtotal,
    discountAmount: r.totals.discountAmount,
    planDiscount: r.discount,
    tax: r.totals.taxAmount,
    total: r.totals.total,
    // When it was marked paid (the request tracker's last step).
    ...(r.status === 'paid' && existing?.status !== 'paid' ? { paidAt: new Date().toISOString() } : {}),
    // A change by someone who can't approve undoes an approval that hasn't gone out yet.
    ...(opts.editorCanApprove === false && existing?.status === 'draft' && existing.approval?.status === 'approved' ? { approval: null } : {}),
    ...extra,
  };

  // The lines are the truth about which jobs this invoice bills. Removing a
  // job's line detaches that job: it reappears as uninvoiced and can be
  // billed again, which previously required editing the database by hand.
  const billed = jobIdsFromLines(r.lines);
  const hadJobLinks = !!(invoice.workOrderIds?.length || invoice.workOrderId || extra.workOrderIds?.length);
  if (hadJobLinks && (existing?.workOrderIds?.length || extra.workOrderIds?.length || billed.length)) {
    invoice.workOrderIds = billed;
    invoice.workOrderId = billed.length === 1 ? billed[0] : undefined;
    invoice.jobRefs = (invoice.jobRefs || []).filter(ref => billed.includes(ref.id));
  }

  // Firestore rejects undefined fields.
  await setDoc(doc(db, 'invoices', id), JSON.parse(JSON.stringify(invoice)));
  return id;
}

/**
 * Delete an invoice and undo what pointed at it: the project goes back to
 * "no invoice yet" and the quote it came from goes back to Approved, so
 * either can be invoiced again.
 */
export async function deleteInvoice(inv: Invoice): Promise<void> {
  const now = new Date().toISOString();
  await deleteDoc(doc(db, 'invoices', inv.id));
  if (inv.projectId) {
    const p = await getDoc(doc(db, 'projects', inv.projectId)).catch(() => null);
    if (p?.exists() && p.data().invoiceId === inv.id) await updateDoc(p.ref, { invoiceId: null, updatedAt: now });
  }
  if (inv.quoteId) {
    const q = await getDoc(doc(db, 'quotes', inv.quoteId)).catch(() => null);
    if (q?.exists() && q.data().convertedToInvoiceId === inv.id) {
      await updateDoc(q.ref, {
        convertedToInvoiceId: null,
        ...(q.data().status === 'converted_to_invoice' ? { status: 'approved' } : {}),
        updatedAt: now,
      });
    }
  }
}
