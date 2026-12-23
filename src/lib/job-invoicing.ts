import { onSiteSessions } from './time-on-site';
import { applySiteCorrections } from './site-time-corrections';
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
export function minutesOnSiteByJob(trips: TripLog[], jobs: Partial<WorkOrder>[] = [], onlyTechId?: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of applySiteCorrections(onSiteSessions(trips), jobs, onlyTechId)) {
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
 * `billRate` wins when the job has one: what the client is charged, taken
 * from their rate card when the job was created (lib/client-labor-rates).
 * Without it this falls back to the job's `pay`, which is also what the tech
 * is paid — the two were one field, so billing the client more meant paying
 * the tech more. Older jobs have no bill rate and keep the old behaviour.
 *
 * Returns null when the job carries no usable figure, so the caller can fall
 * back to the price book rather than invoice zero.
 */
export function jobPrice(j: WorkOrder): { amount: number; hours: number | null; basis: string } | null {
  const bill = Number(j.billRate) || 0;
  if (bill > 0) {
    const label = String(j.billRateLabel || '').trim();
    const flat = j.billRateUnit === 'flat';
    return {
      amount: bill,
      hours: flat ? null : 0,
      basis: label ? `${label} (client rate)` : flat ? 'client flat rate' : 'client hourly rate',
    };
  }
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
      // No hour count in the description: it does not follow the Hours
      // field when someone edits it, and two numbers that disagree on one
      // line is worse than one number.
      name: `${jobName(j)}${when}`,
      quantity: 1,
      unitPrice: price.amount + extra,
      section: 'labor', taxable: false, required: true,
      // The editor shows "Fixed" for this unit instead of a quantity box.
      unit: 'fixed',
      jobId: j.id,
    };
  }

  // Hourly work: the job's own rate when it has one, else the price book.
  const unitPrice = price?.amount || rate?.rate || 0;
  const usingJobRate = !!price;
  return {
    id,
    name: `${jobName(j)}${when}`,
    quantity: hrs, unitPrice, section: 'labor', taxable: false, required: true, unit: 'hr',
    jobId: j.id,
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
    // Titles and dates for the PDF: the customer cannot read an assignment id.
    jobRefs: jobs.map(j => ({ id: j.id, title: jobName(j), date: j.scheduleDate || '', location: j.location || '' })),
    status: 'draft',
    terms: jobs.length === 1
      ? `Service: ${jobName(first)}${first.location ? ` at ${first.location}` : ''}.`
      : '',
    lines: jobs.map(j => jobLaborLine(j, minutes.get(j.id) || 0, rate)),
  };
}


// ── Time logged on a job, for the office only ─────────────────────────────

export type LoggedTime = {
  /** Everyone's time on the job added up. */
  totalMinutes: number;
  /** Per tech, so a total that looks wrong can be traced to a person. */
  byTech: { techId: string; minutes: number }[];
};

/**
 * What the trip logs say each tech spent on a job.
 *
 * Shown beside a labor line in the editor so the office can sanity-check the
 * Hours they are billing, and deliberately NOT part of the line: it is not in
 * the description, not in a saved field, and so never reaches the PDF or the
 * emailed invoice. The client is billed the Hours on the line; this is only
 * how the office decides what that number should be.
 */
export function loggedTimeByJob(trips: TripLog[], jobs: Partial<WorkOrder>[] = []): Map<string, LoggedTime> {
  const perJob = new Map<string, Map<string, number>>();
  for (const s of applySiteCorrections(onSiteSessions(trips), jobs)) {
    if (!s.workOrderId || !s.minutesWorked) continue;
    const techs = perJob.get(s.workOrderId) || new Map<string, number>();
    techs.set(s.techId, (techs.get(s.techId) || 0) + s.minutesWorked);
    perJob.set(s.workOrderId, techs);
  }

  const out = new Map<string, LoggedTime>();
  for (const [jobId, techs] of perJob) {
    const byTech = [...techs.entries()]
      .map(([techId, minutes]) => ({ techId, minutes }))
      .sort((a, b) => b.minutes - a.minutes);
    out.set(jobId, {
      totalMinutes: byTech.reduce((n, t) => n + t.minutes, 0),
      byTech,
    });
  }
  return out;
}

/** "4h 27m", or "27m" under an hour. */
export function formatLoggedTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** The labor line id this job's time belongs to (see jobLaborLine). */
export const jobLineId = (jobId: string) => `job-${jobId}`.replace(/[^a-z0-9-]/gi, '');

/** Older labor lines encoded the job in the line ID. */
export function invoiceLineJobId(line: { id?: string; jobId?: string }): string | undefined {
  return line.jobId || (line.id?.startsWith('job-') ? line.id.slice(4) : undefined);
}

/**
 * The jobs an invoice still bills, read back from its lines.
 *
 * `workOrderIds` used to be written once when the invoice was drafted and
 * never revisited, so deleting a job's line left the job attached: it stayed
 * out of every "uninvoiced" list and its assignment refused to start a new
 * invoice, with nothing in the app explaining why. The lines are what the
 * customer is actually billed for, so they decide.
 */
export function jobIdsFromLines(lines: { id: string; jobId?: string }[]): string[] {
  const ids = lines.map(invoiceLineJobId).filter((id): id is string => !!id);
  return [...new Set(ids)];
}

/**
 * Lines in the order a customer can follow: each job's labor, then the
 * materials used on that job, then the next job.
 *
 * Pooling every material at the bottom of a batch invoice meant nobody
 * reading it could tell which job a part was for — including the customer
 * questioning a charge. Lines not tied to a job (a trip charge, a discount a
 * person added) keep their order and sit at the end.
 */
export function orderLinesByJob<T extends { section: string; jobId?: string }>(
  lines: T[],
  jobOrder: string[],
): T[] {
  const rank = new Map(jobOrder.map((id, i) => [id, i]));
  const keyed = lines.map((l, i) => ({ l, i }));

  return keyed
    .sort((a, b) => {
      const ja = a.l.jobId ? rank.get(a.l.jobId) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      const jb = b.l.jobId ? rank.get(b.l.jobId) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      if (ja !== jb) return ja - jb;
      // Within a job: labor first, then what it took to do it. Lines tied to
      // no job are left exactly as the user arranged them — reordering a trip
      // charge against a credit would be meddling, not grouping.
      if (a.l.jobId && b.l.jobId) {
        const sa = a.l.section === 'labor' ? 0 : 1;
        const sb = b.l.section === 'labor' ? 0 : 1;
        if (sa !== sb) return sa - sb;
      }
      return a.i - b.i;
    })
    .map(x => x.l);
}

/**
 * Completed work that nobody has billed yet.
 *
 * The same question is asked on the dashboard, on a client's page and when
 * drafting a batch, and three different answers would be three different
 * numbers. Imported jobs are never included — Field Nation bills those.
 */
export function jobsAwaitingInvoice(jobs: WorkOrder[], invoices: Invoice[]): WorkOrder[] {
  const billed = invoicedJobIds(invoices);
  return jobs.filter(j =>
    isBillableJob(j)
    && j.status === 'completed'
    && !billed.has(j.id));
}

/** The invoice a job is on, if any. */
export function invoiceForJob(jobId: string, invoices: Invoice[]): Invoice | null {
  return invoices.find(i =>
    i.status !== 'void'
    && (i.workOrderId === jobId || (i.workOrderIds || []).includes(jobId))) || null;
}
