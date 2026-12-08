/**
 * What we CHARGE a client for labor, as opposed to what we PAY the tech.
 *
 * A job's `pay` field has been doing both jobs: payroll reads it to pay the
 * lead (lib/payroll effectiveJobPay) and the invoice builder reads it to bill
 * the client (lib/job-invoicing jobPrice). So the number that goes on the
 * client's invoice is the number the tech gets, which is only ever right by
 * accident — and raising a client's rate would have raised the tech's pay.
 *
 * So a job now carries a bill rate of its own, and a client carries the rate
 * card it is pre-filled from. `pay` keeps its one meaning: the tech's.
 *
 * The first rate on a client's card is the default — the one a new job for
 * them starts with. The rest are there to be picked per line (after hours,
 * weekends, a trip charge).
 */

export type ClientLaborRate = {
  id: string;
  /** 'Standard', 'After hours', 'Trip charge'. */
  label: string;
  rate: number;
  /** 'hour' bills the time on site; 'flat' bills once per job. */
  unit: 'hour' | 'flat';
};

/** What a job carries once a rate has been applied to it. */
export type JobBillRate = {
  billRate: number;
  billRateUnit: 'hour' | 'flat';
  billRateLabel: string | null;
};

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

/**
 * Read a client's rate card from whatever is on the doc.
 *
 * Hand-entered and older records hold strings, blanks and part-filled rows.
 * A row with no usable rate is dropped rather than billed as $0, since a
 * zero on an invoice reads as "free" and not as "nobody filled this in".
 */
export function normalizeClientLaborRates(raw: unknown): ClientLaborRate[] {
  if (!Array.isArray(raw)) return [];
  const out: ClientLaborRate[] = [];
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const row = r as Record<string, unknown>;
    const rate = num(row.rate);
    if (!rate) return;
    const label = String(row.label ?? '').trim() || `Rate ${i + 1}`;
    const id = String(row.id ?? '').trim() || `clr-${i}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, label, rate, unit: row.unit === 'flat' ? 'flat' : 'hour' });
  });
  return out;
}

/** The rate a new job for this client starts on: the first usable one. */
export function defaultClientLaborRate(raw: unknown): ClientLaborRate | null {
  return normalizeClientLaborRates(raw)[0] ?? null;
}

/**
 * The bill-rate fields for a new job, from the client's card.
 *
 * Null when the client has no card, so a job stays on the old behaviour
 * (jobPrice falls back to `pay`) rather than being billed at $0.
 */
export function jobBillRateFromClient(raw: unknown): JobBillRate | null {
  const rate = defaultClientLaborRate(raw);
  if (!rate) return null;
  return { billRate: rate.rate, billRateUnit: rate.unit, billRateLabel: rate.label };
}

/** Apply a specific rate off the card, e.g. switching a job to after hours. */
export function applyClientLaborRate(rate: ClientLaborRate): JobBillRate {
  return { billRate: rate.rate, billRateUnit: rate.unit, billRateLabel: rate.label };
}

/** '$95.00/hr' or '$150.00 flat', for a card or a line's basis note. */
export function describeLaborRate(r: Pick<ClientLaborRate, 'rate' | 'unit'>): string {
  const money = `$${(Number(r.rate) || 0).toFixed(2)}`;
  return r.unit === 'flat' ? `${money} flat` : `${money}/hr`;
}

/** A blank row for the editor. */
export function blankClientLaborRate(): ClientLaborRate {
  return {
    id: `clr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    label: '', rate: 0, unit: 'hour',
  };
}

/**
 * What to write back from the editor. Rows the user left blank are dropped;
 * a row with a label but no rate is an error worth reporting rather than
 * silently discarding, since it looks saved on screen.
 */
export function validateClientLaborRates(rows: ClientLaborRate[]): { rates: ClientLaborRate[]; error: string | null } {
  const filled = rows.filter(r => String(r.label || '').trim() || num(r.rate));
  const broken = filled.find(r => !num(r.rate));
  if (broken) return { rates: [], error: `“${String(broken.label).trim() || 'A rate'}” has no amount.` };
  const unlabeled = filled.find(r => !String(r.label || '').trim());
  if (unlabeled) return { rates: [], error: `A rate of ${describeLaborRate(unlabeled)} has no name.` };
  return { rates: normalizeClientLaborRates(filled), error: null };
}
