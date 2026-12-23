import { doc, runTransaction } from 'firebase/firestore';
import { db } from './firebase';
import { createDocId } from './generateId';
import { docNumber } from './doc-number';
import { ID_PREFIXES } from './constants';
import { approvedQuoteTotal, clientTerms, depositCreditLine, dueDateFor, normalizeTerms, selectedAddOnLines } from './quote-deposit';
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
  await runTransaction(db, async tx => {
    const pRef = doc(db, 'projects', project.id);
    const qRef = doc(db, 'quotes', quote.id);
    const p = await tx.get(pRef);
    const q = await tx.get(qRef);
    if (!p.exists() || !q.exists()) throw new Error('Project or quote not found.');
    if (p.data().invoiceId || q.data().convertedToInvoiceId || (p.data().sourceQuoteId && p.data().sourceQuoteId !== quote.id) || (q.data().convertedToProjectId && q.data().convertedToProjectId !== project.id)) throw new Error('Existing billing lineage needs review before linking.');
    const parts = await tx.get(doc(db, 'projectBilling', project.id));
    if ((parts.data()?.addedParts || p.data().addedParts || []).length && !p.data().sourceQuoteId) throw new Error('Project already has parts; reconcile them before linking a quote.');
    const est = quoteEstimate({ ...q.data(), id: q.id } as Quote)!;
    tx.update(pRef, { sourceQuoteId: quote.id, ...(applyEstimates ? { projectBudget: est.total, estimatedHours: est.laborHours } : {}), updatedAt: new Date().toISOString() });
    tx.update(qRef, { convertedToProjectId: project.id, updatedAt: new Date().toISOString() });
  });
}

export async function unlinkQuote(project: Project): Promise<void> {
  await runTransaction(db, async tx => {
    const pRef = doc(db, 'projects', project.id);
    const p = await tx.get(pRef);
    if (!p.exists()) throw new Error('Project not found.');
    if (!p.data().sourceQuoteId) return;
    const qRef = doc(db, 'quotes', p.data().sourceQuoteId);
    const q = await tx.get(qRef);
    const parts = await tx.get(doc(db, 'projectBilling', project.id));
    if (p.data().invoiceId || q.data()?.convertedToInvoiceId || (parts.data()?.addedParts || p.data().addedParts || []).length) throw new Error('Reconcile parts and invoices before unlinking this quote.');
    tx.update(pRef, { sourceQuoteId: null, updatedAt: new Date().toISOString() });
    if (q.exists() && q.data().convertedToProjectId === p.id) tx.update(qRef, { convertedToProjectId: null, updatedAt: new Date().toISOString() });
  });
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
  await runTransaction(db, async tx => {
    const projectRef = doc(db, 'projects', project.id);
    const fresh = await tx.get(projectRef);
    if (!fresh.exists()) throw new Error('Project not found.');
    const current = fresh.data() as Project;
    if (current.invoiceId) throw new Error('Project already invoiced; review invoice before adding parts.');
    const partsRef = doc(db, 'projectBilling', project.id);
    const partsSnap = await tx.get(partsRef);
    const parts: ProjectPart[] = partsSnap.exists() ? partsSnap.data().addedParts || [] : current.addedParts || [];
    const patch: Record<string, unknown> = {};
    if (current.sourceQuoteId) {
      const snap = await tx.get(doc(db, 'quotes', current.sourceQuoteId));
      if (!snap.exists()) throw new Error('Linked quote not found.');
      if (snap.exists()) {
        const quote = { ...snap.data(), id: snap.id } as QuoteWithDiscount;
        if (quote.convertedToInvoiceId) throw new Error('Quote already invoiced.');
        const lineId = part.id;
        const lines: PriceLine[] = [...fromQuoteLines(quote.lineItems), {
          id: lineId, name: material.name, quantity: qty, unitPrice, section: 'material',
          taxable: part.taxable, itemRef: `mat:${material.id}`, required: true, sourceCategory: 'materials', unit,
        }];
        const totals = quoteTotalsPatch(quote, lines, pricing);
        tx.update(doc(db, 'quotes', quote.id), totals);
        part.quoteLineId = lineId;
        patch.projectBudget = approvedQuoteTotal({ ...quote, total: totals.total });
      }
    }
    // Parts (with our cost) are staff-only — lib/project-parts.
    tx.set(partsRef, { projectId: project.id, addedParts: [...parts, part], updatedAt: new Date().toISOString() }, { merge: true });
    tx.update(projectRef, { ...patch, updatedAt: new Date().toISOString() });
  });
}

/** Remove an added part — and its line from the linked quote. */
export async function removeProjectPart(project: Project, partId: string, pricing: PricingSettings): Promise<void> {
  await runTransaction(db, async tx => {
    const projectRef = doc(db, 'projects', project.id);
    const fresh = await tx.get(projectRef);
    if (!fresh.exists()) throw new Error('Project not found.');
    const current = fresh.data() as Project;
    if (current.invoiceId) throw new Error('Project already invoiced; review invoice before removing parts.');
    const partsRef = doc(db, 'projectBilling', project.id);
    const partsSnap = await tx.get(partsRef);
    const parts: ProjectPart[] = partsSnap.exists() ? partsSnap.data().addedParts || [] : current.addedParts || [];
    const part = parts.find(p => p.id === partId);
    if (!part) return;
    const patch: Record<string, unknown> = {};
    if (part.quoteLineId && !current.sourceQuoteId) throw new Error('Part quote lineage missing.');
    if (current.sourceQuoteId && part.quoteLineId) {
      const snap = await tx.get(doc(db, 'quotes', current.sourceQuoteId));
      if (!snap.exists()) throw new Error('Linked quote not found.');
      if (snap.exists()) {
        const quote = { ...snap.data(), id: snap.id } as QuoteWithDiscount;
        if (quote.convertedToInvoiceId) throw new Error('Quote already invoiced.');
        const lines = fromQuoteLines(quote.lineItems).filter(l => l.id !== part.quoteLineId);
        const totals = quoteTotalsPatch(quote, lines, pricing);
        tx.update(doc(db, 'quotes', quote.id), totals);
        patch.projectBudget = approvedQuoteTotal({ ...quote, total: totals.total });
      }
    }
    tx.set(partsRef, { projectId: project.id, addedParts: parts.filter(p => p.id !== partId), updatedAt: new Date().toISOString() }, { merge: true });
    tx.update(projectRef, { ...patch, updatedAt: new Date().toISOString() });
  });
}

/**
 * When a project is completed: a draft invoice from the linked quote (which
 * already holds any parts added on the project), or from the added parts
 * alone when there's no quote. Returns the existing one if already created.
 */
export async function createProjectInvoice(project: Project, pricing: PricingSettings): Promise<string | null> {
  const id = await createDocId(ID_PREFIXES.INVOICE);
  return runTransaction(db, async tx => {
    const projectRef = doc(db, 'projects', project.id);
    const fresh = await tx.get(projectRef);
    if (!fresh.exists()) throw new Error('Project not found.');
    project = { ...fresh.data(), id: fresh.id } as Project;
    if (project.invoiceId) return project.invoiceId;
    let quote: QuoteWithDiscount | null = null;
    if (project.sourceQuoteId) {
      const snap = await tx.get(doc(db, 'quotes', project.sourceQuoteId));
      if (!snap.exists()) throw new Error('Linked quote not found.');
      quote = { ...snap.data(), id: snap.id } as QuoteWithDiscount;
      if (!['approved', 'converted_to_project', 'converted_to_invoice'].includes(quote.status)) throw new Error('Linked quote is not approved for invoicing.');
      if (quote.convertedToInvoiceId) {
        const linked = await tx.get(doc(db, 'invoices', quote.convertedToInvoiceId));
        if (!linked.exists() || linked.data().quoteId !== quote.id || (linked.data().projectId && linked.data().projectId !== project.id)) throw new Error('Invoice lineage needs review.');
        tx.update(projectRef, { invoiceId: linked.id });
        if (!linked.data().projectId) tx.update(linked.ref, { projectId: project.id });
        return linked.id;
      }
    }
    const partsSnap = !quote ? await tx.get(doc(db, 'projectBilling', project.id)) : null;
    const parts: ProjectPart[] = partsSnap?.exists() ? partsSnap.data().addedParts || [] : project.addedParts || [];
    const lines: PriceLine[] = quote
      // Every quote line, as the quote's total counts them (parts added on the project included).
      ? [...fromQuoteLines(quote.lineItems), ...selectedAddOnLines(quote),
        // A deposit billed on approval comes off the final invoice.
        ...(quote.depositInvoiceId && Number(quote.depositAmount) > 0 ? [depositCreditLine(Number(quote.depositAmount), quote.depositInvoiceNumber)] : [])]
      : parts.map(p => ({ id: p.id, name: p.name, quantity: p.quantity, unitPrice: p.unitPrice, section: 'material' as const, taxable: p.taxable, ...(p.unit ? { unit: p.unit } : {}) }));
    if (!lines.length) return null;
    const discount = quote?.planDiscount || null;
    const t = priceTotals(lines, discount, pricing.salesTaxPct);
    const today = new Date();
    // The quote's terms if it has them, else the client's agreed terms.
    const clientId = quote?.clientId || (project as unknown as { clientId?: string }).clientId || '';
    let terms = normalizeTerms(quote?.paymentTerms);
    if (!terms && clientId) {
      const c = await tx.get(doc(db, 'users', clientId));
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
    tx.set(doc(db, 'invoices', id), JSON.parse(JSON.stringify(invoice)));
    tx.update(projectRef, { invoiceId: id, updatedAt: new Date().toISOString() });
    if (quote) tx.update(doc(db, 'quotes', quote.id), { status: 'converted_to_invoice', convertedToInvoiceId: id, updatedAt: new Date().toISOString() });
    return id;
  });
}

/**
 * An approved quote becomes its project (it used to stamp a made-up id and
 * create nothing). The project is linked to the quote — budget and hours come
 * from it, parts added later bill on it, and its invoice is drafted from it —
 * and, when the quote came from a client request, the request moves on to
 * "Project underway" in the client's tracker.
 */
export async function createProjectFromQuote(quote: Quote, by: string): Promise<string> {
  const id = await createDocId(ID_PREFIXES.PROJECT);
  return runTransaction(db, async tx => {
    const qRef = doc(db, 'quotes', quote.id);
    const qSnap = await tx.get(qRef);
    if (!qSnap.exists()) throw new Error('Quote not found.');
    quote = { ...qSnap.data(), id: qSnap.id } as Quote;
    const leadSnap = quote.leadId ? await tx.get(doc(db, 'leads', quote.leadId)) : null;
    const linkedId = quote.convertedToProjectId && !quote.convertedToProjectId.startsWith('project-') ? quote.convertedToProjectId : leadSnap?.data()?.projectId;
    if (linkedId) {
      const linked = await tx.get(doc(db, 'projects', linkedId));
      if (!linked.exists() || linked.data().sourceQuoteId && linked.data().sourceQuoteId !== quote.id) throw new Error('Existing project needs lineage review.');
      if (!quote.convertedToProjectId || quote.convertedToProjectId.startsWith('project-')) tx.update(qRef, { convertedToProjectId: linkedId });
      return linkedId;
    }
    if (quote.status !== 'approved') throw new Error('Quote must be approved before creating a project.');
    const now = new Date().toISOString();
    const requestId = (quote as Quote & { requestId?: string | null }).requestId || null;
    const req = requestId ? await tx.get(doc(db, 'clientRequests', requestId)) : null;
    const reqData = req?.exists() ? req.data() as { location?: string } : null;
    const est = quoteEstimate(quote);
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
      ...(quote.leadId ? { sourceLeadId: quote.leadId } : {}),
      ...(est ? { projectBudget: est.total, estimatedHours: est.laborHours } : {}),
      requestId,
      createdBy: by, createdAt: now, updatedAt: now,
    };
    tx.set(doc(db, 'projects', id), JSON.parse(JSON.stringify(project)));
    tx.update(qRef, { status: 'converted_to_project', convertedToProjectId: id, updatedAt: now });
    if (leadSnap?.exists()) tx.update(leadSnap.ref, { projectId: id, updatedAt: now });
    if (req?.exists()) tx.update(req.ref, { status: 'closed', convertedId: id, conversionType: 'project', closedAt: now });
    return id;
  });
}
