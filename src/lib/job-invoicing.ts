import { onSiteSessions } from './time-on-site';
import type { LaborRate, PricingSettings } from './billing';
import type { PriceLine } from './price-lines';
import type { Invoice, Technician, TripLog, WorkOrder } from './types';
import type { PriceDocValues } from '@/components/price-doc-editor';

/**
 * Billing manual jobs (assignments from client requests — not Field Nation
 * imports, which Field Nation bills). Per job by default; a client with many
 * jobs can be billed for a period on one invoice, one line per job.
 *
 * A job only stores what the TECH is paid, so the client's price is drafted
 * from time on site (every tech's arrival → check-out on the job's trip logs)
 * × the standard labor rate. The office reviews the draft — and adds any
 * materials — before saving; the client's service-plan discount applies in
 * the editor as usual.
 */

/** Billable hours: total on-site time, rounded up to the quarter hour, 1-hour minimum. */
export function billableHours(minutes: number): number {
  if (!minutes || minutes <= 0) return 0;
  return Math.max(1, Math.ceil(minutes / 15) / 4);
}

/** Minutes on site per job id, from trip logs (all techs, finished visits only). */
export function minutesOnSiteByJob(trips: TripLog[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of onSiteSessions(trips)) {
    if (!s.workOrderId || !s.minutesWorked) continue;
    m.set(s.workOrderId, (m.get(s.workOrderId) || 0) + s.minutesWorked);
  }
  return m;
}

/** The hourly rate a job draft uses: the first hourly labor rate in Labor rates & markups. */
export const standardHourlyRate = (pricing: PricingSettings): LaborRate | null =>
  pricing.laborRates.find(r => r.unit === 'hour') || null;

export const isBillableJob = (j: WorkOrder) => j.source !== 'Imported' && !(j as { isImported?: boolean }).isImported;

/** Job ids already on a (non-void) invoice — single-job or roll-up. */
export function invoicedJobIds(invoices: Invoice[]): Set<string> {
  const ids = new Set<string>();
  invoices.filter(i => i.status !== 'void').forEach(i => {
    if (i.workOrderId) ids.add(i.workOrderId);
    ((i as { workOrderIds?: string[] }).workOrderIds || []).forEach(id => ids.add(id));
  });
  return ids;
}

const jobName = (j: WorkOrder) => j.title || j.description || j.id.toUpperCase();

/**
 * The price agreed for a job, from the job itself.
 *
 * A fixed job is billed at its own figure, not at hours × the price book's
 * standard rate: a job set up at $175 should invoice $175, whatever the clock
 * said. Hourly jobs keep their own rate and bill the hours actually logged.
 *
 * Note this is the job's `pay` field, which is also what the tech is paid on
 * that job. On fixed-price work the two are the same number by design; if that
 * ever stops being true, a separate client price belongs on the job.
 *
 * Returns null when the job carries no usable figure, so the caller can fall
 * back to the price book rather than invoice zero.
 */
export function jobPrice(j: WorkOrder): { amount: number; hours: number | null; basis: string } | null {
  if (j.payType === 'fixed' && (j.pay || 0) > 0) {
    // hours null = a flat price; there is no rate per hour to show.
    return { amount: j.pay, hours: null, basis: 'fixed price' };
  }
  if (j.payType === 'blended' && (j.blendedFixedPay || 0) > 0) {
    return { amount: j.blendedFixedPay!, hours: null, basis: 'blended base' };
  }
  if (j.payType === 'hourly' && (j.pay || 0) > 0) {
    return { amount: j.pay, hours: 0, basis: 'hourly rate' };
  }
  return null;
}

/**
 * One labor line for a job, priced from the job.
 *
 * Fixed work bills one unit at the job's price, and the Hours column shows
 * "Fixed" rather than a 1 that invites someone to multiply by it. Hourly work
 * bills the time on site at the job's own rate. A job with no price at all
 * falls back to the price book's standard rate, as before, so nothing that
 * relied on that stops working.
 */
export function jobLaborLine(j: WorkOrder, minutes: number, rate: LaborRate | null): PriceLine {
  const when = j.scheduleDate ? ` (${j.scheduleDate})` : '';
  const price = jobPrice(j);
  const id = `job-${j.id}`.replace(/[^a-z0-9-]/gi, '');
  const hrs = billableHours(minutes);

  // Flat-priced work: one unit at the agreed figure.
  if (price && price.hours === null) {
    const extra = j.payType === 'blended' && j.blendedHourlyRate && j.blendedIncludedHours !== undefined
      ? Math.max(0, hrs - j.blendedIncludedHours) * j.blendedHourlyRate
      : 0;
    return {
      id,
      name: `${jobName(j)}${when} — ${price.basis}${hrs ? `, ${hrs} h on site` : ''}`,
      quantity: 1,
      unitPrice: price.amount + extra,
      section: 'labor', taxable: false, required: true,
      // The editor shows "Fixed" for this unit instead of a quantity box.
      unit: 'fixed',
    };
  }

  // Hourly work: the job's own rate when it has one, else the price book.
  const unitPrice = price?.amount || rate?.rate || 0;
  const usingJobRate = !!price;
  return {
    id,
    name: `${jobName(j)}${when} — ${hrs ? `${hrs} h on site` : 'no time recorded, enter hours'}`,
    quantity: hrs, unitPrice, section: 'labor', taxable: false, required: true, unit: 'hr',
    ...(!usingJobRate && rate ? { itemRef: `rate:${rate.id}` } : {}),
  };
}

/** Editor values for an invoice covering these jobs (one client). */
export function jobsInvoiceDraft(jobs: WorkOrder[], minutes: Map<string, number>, pricing: PricingSettings, clients: Technician[]): Partial<PriceDocValues> {
  const first = jobs[0];
  const clientId = (first as { clientId?: string | null }).clientId
    || clients.find(c => (c.clientCompany || c.name || '').trim().toLowerCase() === (first.clientName || '').trim().toLowerCase())?.id || '';
  const rate = standardHourlyRate(pricing);
  return {
    customerType: clientId ? 'in_app_client' : 'external_customer',
    clientId,
    customerName: clientId ? '' : first.clientName || '',
    customerCompany: clientId ? '' : first.clientName || '',
    relatedId: jobs.length === 1 ? first.id : '',
    // The jobs this invoice covers. With more than one, the editor lists them
    // instead of offering a single-select that cannot express a batch.
    relatedIds: jobs.map(j => j.id),
    status: 'draft',
    terms: jobs.length === 1
      ? `Service: ${jobName(first)}${first.location ? ` at ${first.location}` : ''}.`
      : `Service for ${jobs.length} jobs: ${jobs.map(j => j.id.toUpperCase()).join(', ')}.`,
    lines: jobs.map(j => jobLaborLine(j, minutes.get(j.id) || 0, rate)),
  };
}
