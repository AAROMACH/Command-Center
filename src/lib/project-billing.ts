import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { readProjectParts, writeProjectParts } from './project-parts';
import { db } from './firebase';
import { createDocId } from './generateId';
import { docNumber } from './doc-number';
import { ID_PREFIXES } from './constants';
import { clientTerms, depositCreditLine, dueDateFor, normalizeTerms, selectedAddOnLines } from './quote-deposit';
import { fromQuoteLines, materialPrice, priceTotals, toInvoiceLines, toQuoteLines, unitLabel, type PlanDiscount, type PriceLine } from './price-lines';
import { quoteEstimate } from './project-economics';
import { roundCents, type PricingSettings } from './billing';
import type { Invoice, Material, Project, ProjectPart, Quote } from './types';

/**
 * Billing for a project, tied to its quote (Project.sourceQuoteId):
 *  - linking a quote makes its labor hours / total the project's estimate;
 *  - parts added on the project become billed lines on that quote;
 *  - completing the project turns the quote (with those parts) into a draft
 *    invoice, ready to send.
 */

type QuoteWithDiscount = Quote & { planDiscount?: PlanDiscount | null };
const genLineId = () => Math.random().toString(36).slice(2, 10);

/** Link a quote: budget and estimated hours come from it (when asked). */
export async function linkQuoteToProject(project: Project, quote: Quote, applyEstimates: boolean): Promise<void> {
  const est = quoteEstimate(quote)!;
  await updateDoc(doc(db, 'projects', project.id), {
    sourceQuoteId: quote.id,
    ...(applyEstimates ? { projectBudget: est.total, estimatedHours: est.laborHours } : {}),
    updatedAt: new Date().toISOString(),
  });
  if (!quote.convertedToProjectId) {
    await updateDoc(doc(db, 'quotes', quote.id), { convertedToProjectId: project.id, updatedAt: new Date().toISOString() });
  }
}

export async function unlinkQuote(project: Project): Promise<void> {
  await updateDoc(doc(db, 'projects', project.id), { sourceQuoteId: null, updatedAt: new Date().toISOString() });
}

/** New quote lines → recomputed totals, the same way the quote editor does. */
function quoteTotalsPatch(quote: QuoteWithDiscount, lines: PriceLine[], pricing: PricingSettings) {
  // Quotes carry no sales tax; it's settled on the invoice.
  const t = priceTotals(lines.map(l => ({ ...l, taxable: false })), quote.planDiscount || null, 0);
  return {
    lineItems: toQuoteLines(lines), subtotal: t.subtotal, taxAmount: t.taxAmount,
    discountAmount: t.discountAmount, total: t.total, updatedAt: new Date().toISOString(),
  };
}

/**
 * Add a material / part from the price book. It's recorded on the project
 * (its cost counts in project costs) and, when a quote is linked, added to the
 * quote as a billed line — the budget follows the new quote total.
 */
export async function addProjectPart(project: Project, material: Material, quantity: number, by: string, pricing: PricingSettings, priceOverride?: number): Promise<void> {
  const qty = Math.max(0, Number(quantity) || 0);
  if (!qty) throw new Error('Enter a quantity.');
  const unitPrice = priceOverride != null && Number.isFinite(priceOverride) ? roundCents(priceOverride) : materialPrice(material, pricing);
  const unit = unitLabel(material.unitType);
  const part: ProjectPart = {
    id: genLineId(), materialId: material.id, name: material.name, quantity: qty,
    unitCost: Number(material.standardCost) || 0, unitPrice, taxable: material.taxable !== false, unit,
    quoteLineId: null, addedBy: by, addedAt: new Date().toISOString(),
  };
  const patch: Record<string, unknown> = {};
  if (project.sourceQuoteId) {
    const snap = await getDoc(doc(db, 'quotes', project.sourceQuoteId));
    if (snap.exists()) {
      const quote = { ...snap.data(), id: snap.id } as QuoteWithDiscount;
      const lineId = genLineId();
      const lines: PriceLine[] = [...fromQuoteLines(quote.lineItems), {
        id: lineId, name: material.name, quantity: qty, unitPrice, section: 'material',
        taxable: part.taxable, itemRef: `mat:${material.id}`, required: true, sourceCategory: 'materials', unit,
      }];
      const totals = quoteTotalsPatch(quote, lines, pricing);
      await updateDoc(doc(db, 'quotes', quote.id), totals);
      part.quoteLineId = lineId;
      patch.projectBudget = totals.total;
    }
  }
  // Parts (with our cost) are staff-only — lib/project-parts.
  await writeProjectParts(project.id, [...(await readProjectParts(project)), part]);
  await updateDoc(doc(db, 'projects', project.id), { ...patch, updatedAt: new Date().toISOString() });
}

/** Remove an added part — and its line from the linked quote. */
export async function removeProjectPart(project: Project, partId: string, pricing: PricingSettings): Promise<void> {
  const parts = await readProjectParts(project);
  const part = parts.find(p => p.id === partId);
  if (!part) return;
  const patch: Record<string, unknown> = {};
  if (project.sourceQuoteId && part.quoteLineId) {
    const snap = await getDoc(doc(db, 'quotes', project.sourceQuoteId));
    if (snap.exists()) {
      const quote = { ...snap.data(), id: snap.id } as QuoteWithDiscount;
      const lines = fromQuoteLines(quote.lineItems).filter(l => l.id !== part.quoteLineId);
      const totals = quoteTotalsPatch(quote, lines, pricing);
      await updateDoc(doc(db, 'quotes', quote.id), totals);
      patch.projectBudget = totals.total;
    }
  }
  await writeProjectParts(project.id, parts.filter(p => p.id !== partId));
  await updateDoc(doc(db, 'projects', project.id), { ...patch, updatedAt: new Date().toISOString() });
}

/**
 * When a project is completed: a draft invoice from the linked quote (which
 * already holds any parts added on the project), or from the added parts
 * alone when there's no quote. Returns the existing one if already created.
 */
export async function createProjectInvoice(project: Project, pricing: PricingSettings): Promise<string | null> {
  if (project.invoiceId) return project.invoiceId;
  let quote: QuoteWithDiscount | null = null;
  if (project.sourceQuoteId) {
    const snap = await getDoc(doc(db, 'quotes', project.sourceQuoteId));
    if (snap.exists()) quote = { ...snap.data(), id: snap.id } as QuoteWithDiscount;
  }
  const lines: PriceLine[] = quote
    // Every quote line, as the quote's total counts them (parts added on the project included).
    ? [...fromQuoteLines(quote.lineItems), ...selectedAddOnLines(quote),
      // A deposit billed on approval comes off the final invoice.
      ...(quote.depositInvoiceId && Number(quote.depositAmount) > 0 ? [depositCreditLine(Number(quote.depositAmount), quote.depositInvoiceNumber)] : [])]
    : (await readProjectParts(project)).map(p => ({ id: p.id, name: p.name, quantity: p.quantity, unitPrice: p.unitPrice, section: 'material' as const, taxable: p.taxable, ...(p.unit ? { unit: p.unit } : {}) }));
  if (!lines.length) return null;
  const discount = quote?.planDiscount || null;
  const t = priceTotals(lines, discount, pricing.salesTaxPct);
  const id = await createDocId(ID_PREFIXES.INVOICE);
  const today = new Date();
  // The quote's terms if it has them, else the client's agreed terms.
  const clientId = quote?.clientId || (project as unknown as { clientId?: string }).clientId || '';
  let terms = normalizeTerms(quote?.paymentTerms);
  if (!terms && clientId) {
    const c = await getDoc(doc(db, 'users', clientId));
    if (c.exists()) terms = clientTerms(c.data() as { billingDetails?: { terms?: string | null } });
  }
  const invoice: Invoice = {
    id,
    invoiceNumber: docNumber(id, today),
    ...(quote?.createdBy ? { createdBy: quote.createdBy } : {}),
    title: quote?.title?.trim() || project.name,
    clientId: quote?.clientId || (project as any).clientId || '',
    clientName: quote?.customerCompany || quote?.customerName || project.client || '',
    customerEmail: quote?.customerType === 'external_customer' ? (quote.customerEmail || null) : null,
    projectId: project.id,
    issueDate: today.toISOString().slice(0, 10),
    dueDate: dueDateFor(today.toISOString().slice(0, 10), terms),
    status: 'draft',
    lineItems: toInvoiceLines(lines),
    notes: quote?.terms || `Project: ${project.name}`,
    subtotal: t.subtotal, discountAmount: t.discountAmount, planDiscount: discount, tax: t.taxAmount, total: t.total,
    quoteId: quote?.id || null,
    paymentTerms: terms,
  };
  await setDoc(doc(db, 'invoices', id), JSON.parse(JSON.stringify(invoice)));
  await updateDoc(doc(db, 'projects', project.id), { invoiceId: id, updatedAt: new Date().toISOString() });
  if (quote) await updateDoc(doc(db, 'quotes', quote.id), { status: 'converted_to_invoice', convertedToInvoiceId: id, updatedAt: new Date().toISOString() });
  return id;
}

/**
 * An approved quote becomes its project (it used to stamp a made-up id and
 * create nothing). The project is linked to the quote — budget and hours come
 * from it, parts added later bill on it, and its invoice is drafted from it —
 * and, when the quote came from a client request, the request moves on to
 * "Project underway" in the client's tracker.
 */
export async function createProjectFromQuote(quote: Quote, by: string): Promise<string> {
  if (quote.convertedToProjectId && !quote.convertedToProjectId.startsWith('project-')) return quote.convertedToProjectId;
  const now = new Date().toISOString();
  const requestId = (quote as Quote & { requestId?: string | null }).requestId || null;
  const req = requestId ? await getDoc(doc(db, 'clientRequests', requestId)).catch(() => null) : null;
  const reqData = req?.exists() ? req.data() as { location?: string } : null;
  const est = quoteEstimate(quote);
  const id = await createDocId(ID_PREFIXES.PROJECT);
  const project = {
    id,
    name: quote.title || `${quote.customerCompany || quote.customerName} project`,
    client: quote.customerCompany || quote.customerName || '',
    clientId: quote.clientId || null,
    location: reqData?.location || '',
    status: 'active',
    startDate: now.slice(0, 10),
    estimatedDuration: '',
    scope: quote.scopeSummary || quote.description || '',
    assignedTechnicianIds: [], team: [],
    phases: [{ id: 'ph-1', phaseNumber: 1, name: 'Site prep', tasks: [] }],
    siteHazardNotes: [], actualBudget: 0, actualHours: 0,
    sourceQuoteId: quote.id,
    ...(est ? { projectBudget: est.total, estimatedHours: est.laborHours } : {}),
    requestId,
    createdBy: by, createdAt: now, updatedAt: now,
  };
  await setDoc(doc(db, 'projects', id), JSON.parse(JSON.stringify(project)));
  await updateDoc(doc(db, 'quotes', quote.id), { status: 'converted_to_project', convertedToProjectId: id, updatedAt: now });
  if (requestId) {
    await updateDoc(doc(db, 'clientRequests', requestId), { status: 'closed', convertedId: id, conversionType: 'project', closedAt: now }).catch(() => {});
  }
  return id;
}
