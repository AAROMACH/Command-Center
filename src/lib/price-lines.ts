/**
 * Line items + totals shared by quotes and invoices (components/price-doc-editor).
 *
 * Both documents split lines into Labor (never taxed) and Materials (taxed
 * per line, at the company sales tax rate from Assets & Materials → Labor &
 * pricing). A client on an active service plan gets that plan's labor and
 * materials discounts, taken before tax.
 *
 * Quotes and invoices keep their own stored shapes (QuoteLineItem /
 * InvoiceLineItem); the editor converts to and from PriceLine.
 */
import type { Invoice, InvoiceLineItem, QuoteLineItem } from './types';
import { markupFor, roundCents, type PricingSettings, type ServicePlan, type Subscription, isLiveSubscription } from './billing';

export type PriceSection = 'labor' | 'material';

export type PriceLine = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  section: PriceSection;
  /** Materials only — labor is never taxed. */
  taxable: boolean;
  /** Labor only: rate multiplier from the price book (After hours ×2 …). */
  multiplier?: number;
  multiplierLabel?: string;
  /** Older docs: emergency rate, = ×1.5. */
  emergency?: boolean;
  /** Price-book source ('rate:<id>' | 'mat:<id>'), so lines map to QuickBooks items. */
  itemRef?: string;
  /** What a quantity of 1 is: hr, ft, ea, drop… (shown on the PDF). */
  unit?: string;
  /** Quotes: false = the client may leave it out. */
  required?: boolean;
  /**
   * The job this line is for, on an invoice covering several. Labor lines get
   * it when the batch is drafted; a material is assigned in the editor. The
   * invoice then reads job by job — labor, then the materials used on it —
   * rather than every material pooled at the end where nobody can tell which
   * job they belonged to.
   */
  jobId?: string;
  /** The quote category it came from, kept so a round trip doesn't change it. */
  sourceCategory?: QuoteLineItem['category'];
  /** Fixed approved adjustment, applied after the plan discount. */
  adjustment?: 'deposit-credit' | 'approved-addon';
};

/** A plan discount as applied to one document (snapshot — the plan can change later). */
export type PlanDiscount = { planId: string; planName: string; laborPct: number; materialsPct: number };

export const EMERGENCY_MULTIPLIER = 1.5;

export const lineFactor = (l: PriceLine) =>
  l.section !== 'labor' ? 1 : l.multiplier != null ? Number(l.multiplier) || 0 : l.emergency ? EMERGENCY_MULTIPLIER : 1;

export const lineAmount = (l: PriceLine) =>
  roundCents((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * lineFactor(l));

/** Extra fields stored on quote/invoice lines (Firestore keeps unknown keys). */
const lineExtras = (l: PriceLine) => ({
  ...(l.section === 'labor' && l.multiplier != null && l.multiplier !== 1 ? { multiplier: l.multiplier, multiplierLabel: l.multiplierLabel || '' } : {}),
  ...(l.section === 'labor' && l.multiplier == null && l.emergency ? { emergency: true } : {}),
  ...(l.itemRef ? { itemRef: l.itemRef } : {}),
  ...(l.unit?.trim() ? { unit: l.unit.trim() } : {}),
  // Which job this line belongs to on a batch invoice, so materials stay with
  // the job they were used on instead of pooling at the bottom.
  ...(l.jobId ? { jobId: l.jobId } : {}),
  ...(l.adjustment ? { adjustment: l.adjustment } : {}),
});
const readExtras = (i: Record<string, any>) => ({
  ...(typeof i.multiplier === 'number' ? { multiplier: i.multiplier, multiplierLabel: i.multiplierLabel || '' } : {}),
  ...(typeof i.itemRef === 'string' ? { itemRef: i.itemRef } : {}),
  ...(typeof i.unit === 'string' && i.unit ? { unit: i.unit } : {}),
  ...(typeof i.jobId === 'string' && i.jobId ? { jobId: i.jobId } : {}),
  ...(i.adjustment === 'deposit-credit' || i.adjustment === 'approved-addon' ? { adjustment: i.adjustment as PriceLine['adjustment'] } : {}),
});

export type PriceTotals = {
  laborSubtotal: number;
  materialsSubtotal: number;
  /** Before discount. */
  subtotal: number;
  laborDiscount: number;
  materialsDiscount: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
};

export function priceTotals(lines: PriceLine[], discount: PlanDiscount | null, salesTaxPct: number): PriceTotals {
  const sum = (rows: PriceLine[]) => roundCents(rows.reduce((s, l) => s + lineAmount(l), 0));
  const labor = lines.filter(l => l.section === 'labor');
  const materials = lines.filter(l => l.section === 'material');
  const laborSubtotal = sum(labor);
  const materialsSubtotal = sum(materials);
  const lp = (discount?.laborPct || 0) / 100;
  const mp = (discount?.materialsPct || 0) / 100;
  const laborDiscount = roundCents(sum(labor.filter(l => !l.adjustment)) * lp);
  const materialsDiscount = roundCents(sum(materials.filter(l => !l.adjustment)) * mp);
  // Tax on what the client actually pays for taxable materials.
  const taxAmount = roundCents(sum(materials.filter(l => l.taxable)) * (1 - mp) * (salesTaxPct || 0) / 100);
  const subtotal = roundCents(laborSubtotal + materialsSubtotal);
  const discountAmount = roundCents(laborDiscount + materialsDiscount);
  return { laborSubtotal, materialsSubtotal, subtotal, laborDiscount, materialsDiscount, discountAmount, taxAmount, total: roundCents(subtotal - discountAmount + taxAmount) };
}

/** The discount a client's active service plan gives, or null. */
export function planDiscountFor(clientId: string | null | undefined, subscriptions: Subscription[], plans: ServicePlan[]): PlanDiscount | null {
  if (!clientId) return null;
  const sub = subscriptions.find(s => s.clientId === clientId && isLiveSubscription(s));
  const plan = sub && plans.find(p => p.id === sub.planId);
  if (!plan) return null;
  const laborPct = plan.benefits?.laborDiscountPct || 0;
  const materialsPct = plan.benefits?.materialsDiscountPct || 0;
  if (!laborPct && !materialsPct) return null;
  return { planId: plan.id, planName: plan.name, laborPct, materialsPct };
}

/** The discount's own line on a quote / invoice: "Gold plan discount (10% off labor)". */
export function discountLineLabel(d: Partial<PlanDiscount> | null | undefined): string {
  if (!d?.planName) return 'Discount';
  const what = describeDiscount({ planId: '', planName: d.planName, laborPct: d.laborPct || 0, materialsPct: d.materialsPct || 0 });
  return `${d.planName} plan discount${what ? ` (${what})` : ''}`;
}

export function describeDiscount(d: PlanDiscount): string {
  return [d.laborPct ? `${d.laborPct}% off labor` : '', d.materialsPct ? `${d.materialsPct}% off materials` : ''].filter(Boolean).join(', ');
}

// ── Price book ────────────────────────────────────────────────────────────────

export type PriceBookItem = { id: string; name: string; unitPrice: number; section: PriceSection; taxable: boolean; group: string; unit?: string };

const UNIT_ABBR: Record<string, string> = { each: 'ea', foot: 'ft', feet: 'ft', hour: 'hr', hours: 'hr', 'tech-hour': 'hr' };
/** Short unit for a line: material unit types and catalog units (each → ea, foot → ft, hour → hr). */
export const unitLabel = (u?: string | null) => { const k = (u || '').trim(); return UNIT_ABBR[k.toLowerCase()] || k; };

/** A line's unit, with a best guess for older lines saved without one. */
export function lineUnit(l: { unit?: string; section?: string; category?: string; name?: string; description?: string; itemRef?: string; unitPrice?: number }): string {
  if (l.unit) return unitLabel(l.unit);
  const name = l.name || l.description || '';
  // Site walk service lines have their own units (drop, device…), filled from the catalog.
  if (l.itemRef?.startsWith('svc:')) return '';
  const labor = l.section === 'labor' || ['labor', 'service', 'travel'].includes(l.category || '');
  // Labor is billed in hours — except credits and discount/adjustment lines.
  if (labor) return (Number(l.unitPrice) || 0) < 0 || /discount|adjust|credit/i.test(name) ? '' : 'hr';
  // Bulk cable and wire are priced per foot; boxes, reels and patch cords aren't.
  if (/\bbox\b/i.test(name)) return 'box';
  if (/\breel\b/i.test(name)) return 'reel';
  if (/\b(cable|wire)\b/i.test(name) && !/patch|\d+\s*(ft|m)\b|\bper\b/i.test(name)) return 'ft';
  return 'ea';
}

/** 1500 → "1,500"; 2.5 → "2.5". */
export const formatQty = (n: number) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Sell price for a material: its billable price, or cost + category markup. */
export function materialPrice(m: { billablePrice?: number; standardCost?: number; category?: string; priceOverride?: boolean }, settings: PricingSettings): number {
  const fixed = m.priceOverride === true || (m.priceOverride === undefined && (m.billablePrice || 0) > 0);
  if (fixed || !(m.standardCost || 0)) return roundCents(m.billablePrice || 0);
  return roundCents((m.standardCost || 0) * (1 + markupFor(m.category, settings) / 100));
}

// ── Stored shapes ↔ PriceLine ─────────────────────────────────────────────────

const LABOR_CATEGORIES: QuoteLineItem['category'][] = ['labor', 'service', 'travel'];

export function fromQuoteLines(items: QuoteLineItem[] = []): PriceLine[] {
  return items.map(i => {
    const section: PriceSection = LABOR_CATEGORIES.includes(i.category) ? 'labor' : 'material';
    return {
      id: i.id, name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, section,
      taxable: section === 'material' && !!i.taxable, emergency: !!(i as any).emergency,
      required: i.required !== false, sourceCategory: i.category, ...readExtras(i as any),
    };
  });
}

export function toQuoteLines(lines: PriceLine[]): QuoteLineItem[] {
  return lines.map(l => {
    const keep = l.sourceCategory && (LABOR_CATEGORIES.includes(l.sourceCategory) === (l.section === 'labor'));
    return {
      id: l.id, name: l.name, description: '', quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0,
      total: lineAmount(l), taxable: l.section === 'material' && l.taxable,
      category: keep ? l.sourceCategory! : (l.section === 'labor' ? 'labor' : 'materials'),
      required: l.required !== false,
      ...lineExtras(l),
    } as QuoteLineItem;
  });
}

export function fromInvoiceLines(items: InvoiceLineItem[] = []): PriceLine[] {
  return items.map(i => ({
    id: i.id, name: i.description, quantity: i.quantity, unitPrice: i.unitPrice, section: i.category,
    // Older invoices taxed every material line.
    taxable: i.category === 'material' && i.taxable !== false, emergency: !!i.isEmergencyProtocol, ...readExtras(i as any),
  }));
}

export function toInvoiceLines(lines: PriceLine[]): InvoiceLineItem[] {
  return lines.map(l => ({
    id: l.id, description: l.name, quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0, category: l.section,
    isEmergencyProtocol: l.section === 'labor' && l.multiplier == null && !!l.emergency, taxable: l.section === 'material' && l.taxable,
    ...lineExtras(l),
  }));
}

/** An invoice's revenue: subtotal less any plan discount (tax isn't revenue). */
export const invoiceNet = (inv: Pick<Invoice, 'subtotal' | 'total' | 'discountAmount'>) =>
  roundCents((Number(inv.subtotal ?? inv.total) || 0) - (Number(inv.discountAmount) || 0));
