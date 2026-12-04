import type { Invoice } from './types';

/** Older invoices can use the job recorded on the invoice or the first charge. */
export function invoiceTitle(invoice: Pick<Invoice, 'title' | 'jobRefs' | 'lineItems'>): string {
  const title = invoice.title?.trim();
  if (title) return title;

  const jobs = (invoice.jobRefs || []).map(job => job.title?.trim()).filter(Boolean);
  if (jobs.length > 1) return jobs[0] + ' + ' + (jobs.length - 1) + ' more';
  return jobs[0] || invoice.lineItems?.find(line => line.description?.trim())?.description.trim() || '';
}

export function invoiceMatchesSearch(invoice: Invoice, search: string, extra: string[] = []): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;

  const text = [
    invoiceTitle(invoice), invoice.invoiceNumber, invoice.clientName, invoice.id,
    invoice.projectId, invoice.workOrderId, ...(invoice.workOrderIds || []),
    ...(invoice.jobRefs || []).flatMap(job => [job.title, job.location]),
    ...(invoice.lineItems || []).map(line => line.description),
    ...extra,
  ].filter(Boolean).join(' ').toLowerCase();
  return words.every(word => text.includes(word));
}
