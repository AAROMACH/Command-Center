/**
 * What a payment IS, as a colour.
 *
 * A weekly log mixes four different kinds of money and they all looked the
 * same: job pay, reimbursements, corrections carried from another week, and
 * standing staff pay. Reading a total meant opening it to find out what was
 * in it. Status already has its own colours (lib/status-styles) and those
 * answer a different question — how far along is this? — so pay kind gets its
 * own set and the two never compete for the same spot.
 *
 * Green stays job pay: it is the bulk of every log and the one people already
 * read as "the pay".
 */
export type PayKind = 'job' | 'reimbursement' | 'adjustment' | 'staff';

export const PAY_KIND_LABEL: Record<PayKind, string> = {
  job: 'Job pay',
  reimbursement: 'Reimbursement',
  adjustment: 'Adjustment / hold',
  staff: 'Staff bank',
};

/** One line each, for a legend or a tooltip. */
export const PAY_KIND_HINT: Record<PayKind, string> = {
  job: 'Work done on this week’s jobs',
  reimbursement: 'Money the tech spent and is owed back',
  adjustment: 'A correction or held job paid on this week',
  staff: 'A weekly draw or installment, outside job pay',
};

export const PAY_KIND_TEXT: Record<PayKind, string> = {
  job: 'text-text-green',
  reimbursement: 'text-accent-gold',
  adjustment: 'text-brand-blue',
  staff: 'text-brand-purple',
};

export const PAY_KIND_BORDER: Record<PayKind, string> = {
  job: 'border-l-[color:var(--text-green)]',
  reimbursement: 'border-l-[color:var(--accent-gold)]',
  adjustment: 'border-l-[color:var(--brand-blue)]',
  staff: 'border-l-[color:var(--brand-purple)]',
};

export const PAY_KIND_DOT: Record<PayKind, string> = {
  job: 'bg-text-green',
  reimbursement: 'bg-accent-gold',
  adjustment: 'bg-brand-blue',
  staff: 'bg-brand-purple',
};

/** Soft background for a block of one kind. */
export const PAY_KIND_SOFT: Record<PayKind, string> = {
  job: 'bg-text-green/5 border-text-green/20',
  reimbursement: 'bg-accent-gold/5 border-accent-gold/20',
  adjustment: 'bg-brand-blue/5 border-brand-blue/20',
  staff: 'bg-brand-purple/5 border-brand-purple/20',
};

export const PAY_KINDS: PayKind[] = ['job', 'reimbursement', 'adjustment', 'staff'];

/**
 * A log's money split by kind, so a total can be explained without opening it.
 * Amounts are taken as given; this says what they are, not what they should be.
 */
export type PayBreakdown = Record<PayKind, number>;

export function emptyBreakdown(): PayBreakdown {
  return { job: 0, reimbursement: 0, adjustment: 0, staff: 0 };
}

export function breakdownTotal(b: PayBreakdown): number {
  return round2(PAY_KINDS.reduce((n, k) => n + (b[k] || 0), 0));
}

/** The kinds actually present, so a legend never lists what is not there. */
export function presentKinds(b: PayBreakdown): PayKind[] {
  return PAY_KINDS.filter(k => Math.abs(b[k] || 0) > 0.005);
}

function round2(n: number): number {
  return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
}
