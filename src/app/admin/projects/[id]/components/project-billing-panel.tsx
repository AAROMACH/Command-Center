'use client';

import { useProjectParts } from '@/lib/project-parts';
import { InvoicePdfButton } from '@/components/invoice-pdf-button';
import { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { ChevronDown, ChevronRight, Edit3, FileText, Link2, Loader2, Package, Plus, Receipt, Trash2, Unlink } from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { usePricingSettings } from '@/hooks/use-billing';
import { materialPrice } from '@/lib/price-lines';
import { savePriceToBook } from '@/lib/price-book-actions';
import { canApproveInvoices, canApproveQuotes } from '@/lib/approvals';
import { addProjectPart, createProjectInvoice, linkQuoteToProject, removeProjectPart, unlinkQuote } from '@/lib/project-billing';
import { canEditQuote, quoteDiscount, quoteToEditor, saveQuoteEdits } from '@/lib/quote-actions';
import { deleteInvoice, invoiceToEditor, saveInvoiceFromEditor } from '@/lib/invoice-actions';
import { PriceDocEditor, type PriceDocResult } from '@/components/price-doc-editor';
import { DOC_BRAND } from '@/components/price-book-picker';
import { StatusBadge } from '@/components/status-badge';
import { useAuth } from '@/contexts/auth-context';
import { isSuperAdmin } from '@/lib/permissions';
import { statusLabel } from '@/lib/status-styles';
import { quoteEstimate } from '@/lib/project-economics';
import type { Invoice, Material, Project, Quote } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SendInvoiceButton } from '@/components/send-invoice-button';
import { RequestInvoiceReview } from '@/components/request-invoice-review';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { askConfirm } from '@/lib/ask';

const fmt = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);

/**
 * Admin: the project's quote, the parts added on site, and its invoice.
 * Linking a quote sets the estimate; parts added here are billed on that quote;
 * completing the project drafts the invoice to send.
 */
export function ProjectBillingPanel({ project }: { project: Project }) {
    const { toast } = useToast();
    const { settings: pricing } = usePricingSettings();
    const [quotes, setQuotes] = useState<Quote[]>([]);
    const [materials, setMaterials] = useState<Material[]>([]);
    const [invoice, setInvoice] = useState<Invoice | null>(null);
    useEffect(() => onSharedSnapshot('quotes', s => setQuotes(s.docs.map(d => ({ ...d.data(), id: d.id } as Quote)))), []);
    useEffect(() => onSharedSnapshot('materials', s => setMaterials(s.docs.map(d => ({ ...d.data(), id: d.id } as Material)))), []);
    useEffect(() => {
        if (!project.invoiceId) { setInvoice(null); return; }
        return onSnapshot(doc(db, 'invoices', project.invoiceId), s => setInvoice(s.exists() ? ({ ...s.data(), id: s.id } as Invoice) : null), () => setInvoice(null));
    }, [project.invoiceId]);

    const quote = quotes.find(q => q.id === project.sourceQuoteId) || null;
    // Parts carry our cost — kept in the staff-only project billing record.
    const parts = useProjectParts(project);
    const est = quoteEstimate(quote);
    const by = auth.currentUser?.displayName || 'Admin';
    const { user } = useAuth();

    // ── Edit the linked quote (same quote as on Quotes & Invoices) ──
    const [quoteEditOpen, setQuoteEditOpen] = useState(false);
    const [showLines, setShowLines] = useState(false);
    const [savingQuote, setSavingQuote] = useState(false);
    const doSaveQuote = async (r: PriceDocResult) => {
        if (!quote) return;
        if (!r.title) { toast({ variant: 'destructive', title: 'Title required' }); return; }
        setSavingQuote(true);
        try {
            await saveQuoteEdits(quote, r, project, { editorCanApprove: canApproveQuotes(user) });
            toast({ title: `Quote ${quote.quoteNumber} updated`, description: 'The project budget follows the new quote total.' });
            setQuoteEditOpen(false);
        } catch (e: any) { toast({ variant: 'destructive', title: 'Could not save quote', description: e.message }); }
        finally { setSavingQuote(false); }
    };

    // ── Edit / delete the invoice ──
    const [invoiceEditOpen, setInvoiceEditOpen] = useState(false);
    const [savingInvoice, setSavingInvoice] = useState(false);
    const [deletingInvoice, setDeletingInvoice] = useState(false);
    const doSaveInvoice = async (r: PriceDocResult) => {
        if (!invoice) return;
        setSavingInvoice(true);
        try {
            await saveInvoiceFromEditor(r, invoice);
            toast({ title: 'Invoice updated', description: `Invoice ${r.invoiceNumber} was saved.` });
            setInvoiceEditOpen(false);
        } catch (e: any) { toast({ variant: 'destructive', title: 'Save failed', description: e.message }); }
        finally { setSavingInvoice(false); }
    };
    const doDeleteInvoice = async () => {
        if (!invoice || !(await askConfirm(`Delete invoice ${invoice.invoiceNumber}? This can't be undone. The project can be invoiced again.`))) return;
        setDeletingInvoice(true);
        try {
            await deleteInvoice(invoice);
            toast({ title: 'Invoice deleted' });
            setInvoiceEditOpen(false);
        } catch (e: any) { toast({ variant: 'destructive', title: 'Delete failed', description: e?.code === 'permission-denied' ? 'Only a super admin can delete invoices.' : e.message }); }
        finally { setDeletingInvoice(false); }
    };

    // ── Link a quote ──
    const [linkOpen, setLinkOpen] = useState(false);
    const [linkSearch, setLinkSearch] = useState('');
    const [applyEstimates, setApplyEstimates] = useState(true);
    const [busy, setBusy] = useState(false);
    const quoteChoices = useMemo(() => {
        const q = linkSearch.trim().toLowerCase();
        const client = (project.client || '').toLowerCase();
        return quotes
            .filter(x => !['archived', 'superseded', 'rejected'].includes(x.status))
            .filter(x => !q || [x.quoteNumber, x.title, x.customerName, x.customerCompany].some(v => (v || '').toLowerCase().includes(q)))
            // This client's quotes first.
            .sort((a, b) => Number(((b.customerCompany || b.customerName || '').toLowerCase() === client)) - Number(((a.customerCompany || a.customerName || '').toLowerCase() === client))
                || (b.createdAt || '').localeCompare(a.createdAt || ''))
            .slice(0, 30);
    }, [quotes, linkSearch, project.client]);
    const doLink = async (q: Quote) => {
        setBusy(true);
        try {
            await linkQuoteToProject(project, q, applyEstimates);
            toast({ title: `Linked quote ${q.quoteNumber}`, description: applyEstimates ? 'Budget and estimated hours now come from this quote.' : undefined });
            setLinkOpen(false);
        } catch (e: any) { toast({ variant: 'destructive', title: 'Could not link', description: e.message }); }
        finally { setBusy(false); }
    };

    // ── Add materials & parts ──
    const [partOpen, setPartOpen] = useState(false);
    const [partSearch, setPartSearch] = useState('');
    const [partCategory, setPartCategory] = useState('all');
    const [partId, setPartId] = useState('');
    const [qty, setQty] = useState('1');
    const [price, setPrice] = useState('');
    const [savePrice, setSavePrice] = useState(false);
    const partChoices = useMemo(() => {
        const words = partSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return materials.filter(m => m.status !== 'inactive'
                && (partCategory === 'all' || (m.category || 'Other') === partCategory)
                && words.every(w => `${m.name} ${m.category} ${m.sku || ''}`.toLowerCase().includes(w)))
            .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100);
    }, [materials, partSearch, partCategory]);
    const partCategories = useMemo(() => [...new Set(materials.filter(m => m.status !== 'inactive').map(m => m.category || 'Other'))].sort(), [materials]);
    const chosen = materials.find(m => m.id === partId);
    const bookPrice = chosen ? materialPrice(chosen, pricing) : 0;
    const unitPrice = price.trim() === '' ? bookPrice : Number(price) || 0;
    const priceChanged = !!chosen && Math.abs(unitPrice - bookPrice) >= 0.005;
    const pickPart = (id: string) => { setPartId(id); setPrice(''); setSavePrice(false); };
    const doAddPart = async () => {
        if (!chosen) return;
        setBusy(true);
        try {
            await addProjectPart(project, chosen, Number(qty), by, pricing, priceChanged ? unitPrice : undefined);
            let booked = false;
            if (priceChanged && savePrice && isSuperAdmin(user)) {
                try { await savePriceToBook(`mat:${chosen.id}`, unitPrice, pricing); booked = true; }
                catch (e: any) { toast({ variant: 'destructive', title: 'Part added, but the price book wasn’t updated', description: e.message }); }
            }
            toast({ title: 'Part added', description: `${quote ? `Added to quote ${quote.quoteNumber} and billed on the invoice.` : 'Added to project costs. Link a quote to bill it.'}${booked ? ` Price book now ${fmt(unitPrice)}/${chosen.unitType}.` : ''}` });
            setPartId(''); setQty('1'); setPartSearch(''); setPrice(''); setSavePrice(false);
        } catch (e: any) { toast({ variant: 'destructive', title: 'Could not add part', description: e.message }); }
        finally { setBusy(false); }
    };
    const doRemovePart = async (id: string, name: string) => {
        if (!(await askConfirm(`Remove "${name}" from this project${quote ? ' and its quote' : ''}?`))) return;
        try { await removeProjectPart(project, id, pricing); } catch (e: any) { toast({ variant: 'destructive', title: 'Could not remove', description: e.message }); }
    };

    const doCreateInvoice = async () => {
        setBusy(true);
        try {
            const id = await createProjectInvoice(project, pricing);
            toast(id ? { title: 'Invoice drafted', description: 'Review it, then send it to the client.' } : { variant: 'destructive', title: 'Nothing to invoice', description: 'Link a quote or add parts first.' });
        } catch (e: any) { toast({ variant: 'destructive', title: 'Could not create invoice', description: e.message }); }
        finally { setBusy(false); }
    };

    return (
        <div className="field-group space-y-4">
            <h3 className="field-group-title !mb-0 font-bold"><Receipt className="text-brand-red h-4 w-4" /> Quote, parts & invoice</h3>

            {/* Quote */}
            <div className="rounded-lg border border-border-sub border-l-4 border-l-brand-blue bg-bg-primary p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className={cn('text-[12px] font-semibold flex items-center gap-1.5', DOC_BRAND.quote.text)}>
                        <FileText size={13} /> Quote
                        {quote && <Badge variant="info" className="h-4 px-1.5 text-[10px] uppercase">{statusLabel(quote.status)}</Badge>}
                    </p>
                    <div className="flex gap-1.5">
                        {quote && (
                            <Button size="sm" variant="outline" className="h-8 border-brand-blue/40 text-brand-blue hover:bg-brand-blue/5" onClick={() => setQuoteEditOpen(true)}
                                disabled={!canEditQuote(quote)} title={canEditQuote(quote) ? 'Edit the quote — lines, prices, scope' : 'Already invoiced — edit the invoice instead'}>
                                <Edit3 size={13} className="mr-1" /> Edit quote
                            </Button>
                        )}
                        <Button size="sm" variant="outline" className="h-8" onClick={() => setLinkOpen(true)}><Link2 size={13} className="mr-1" /> {quote ? 'Change' : 'Link a quote'}</Button>
                        {quote && <Button size="sm" variant="ghost" className="h-8 text-text-muted" aria-label="Unlink quote" onClick={async () => { if (await askConfirm('Unlink this quote? The budget stays as it is.')) unlinkQuote(project); }}><Unlink size={13} /></Button>}
                    </div>
                </div>
                {quote && est ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                        <div><p className="text-text-muted">Quote</p><p className="font-mono font-semibold">{quote.quoteNumber}</p></div>
                        <div><p className="text-text-muted">Labor</p><p className="font-mono font-semibold">{est.laborHours}h · {fmt(est.laborAmount)}</p></div>
                        <div><p className="text-text-muted">Materials</p><p className="font-mono font-semibold">{fmt(est.materialsAmount)}</p></div>
                        <div><p className="text-text-muted">Total</p><p className="font-mono font-semibold text-text-green">{fmt(est.total)}</p></div>
                    </div>
                ) : <p className="text-[12px] text-text-muted">No quote linked. Link one to set the budget, estimated hours and materials.</p>}
                {quote && (
                    <div>
                        <button type="button" onClick={() => setShowLines(v => !v)} className="text-[12px] text-text-muted hover:text-text-primary flex items-center gap-1">
                            {showLines ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {quote.title || 'Untitled'} · {quote.lineItems.length} line{quote.lineItems.length === 1 ? '' : 's'}
                        </button>
                        {showLines && (
                            <div className="mt-1.5 rounded-md border border-border-sub divide-y divide-border-sub">
                                {quote.lineItems.map(l => {
                                    const fromProject = parts.some(p => p.quoteLineId === l.id);
                                    return (
                                        <div key={l.id} className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-[12px]">
                                            <span className="min-w-0 break-words">
                                                {l.quantity} × {l.name}
                                                {fromProject && <Badge variant="outline" className="ml-1.5 h-4 px-1 text-[10px]">added on job</Badge>}
                                            </span>
                                            <span className="font-mono shrink-0">{fmt(l.total)}</span>
                                        </div>
                                    );
                                })}
                                {!quote.lineItems.length && <p className="px-2.5 py-2 text-[12px] text-text-muted">No lines yet.</p>}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Parts added on the project */}
            <div className="rounded-lg border border-border-sub bg-bg-primary p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] font-semibold text-text-primary flex items-center gap-1.5"><Package size={13} /> Materials & parts added</p>
                    <Button size="sm" className="h-8" onClick={() => setPartOpen(true)} disabled={project.status === 'completed' && !!project.invoiceId}>
                        <Plus size={13} className="mr-1" /> Add materials & parts
                    </Button>
                </div>
                {parts.length ? (
                    <div className="space-y-1">
                        {parts.map(p => (
                            <div key={p.id} className="flex items-center justify-between gap-3 text-[12px]">
                                <span className="min-w-0 break-words">{p.quantity}{p.unit ? ` ${p.unit}` : ''} × {p.name}</span>
                                <span className="flex items-center gap-2 shrink-0 font-mono">
                                    <span className="text-text-muted">cost {fmt(p.quantity * p.unitCost)}</span>
                                    <span>bill {fmt(p.quantity * p.unitPrice)}</span>
                                    <button type="button" aria-label={`Remove ${p.name}`} onClick={() => doRemovePart(p.id, p.name)} className="text-text-muted hover:text-text-red"><Trash2 size={13} /></button>
                                </span>
                            </div>
                        ))}
                    </div>
                ) : <p className="text-[12px] text-text-muted">None yet.</p>}
            </div>

            {/* Invoice */}
            <div className="rounded-lg border border-border-sub border-l-4 border-l-text-green bg-bg-primary p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[12px]">
                    <p className={cn('font-semibold flex items-center gap-1.5', DOC_BRAND.invoice.text)}><Receipt size={13} /> Invoice</p>
                    {invoice ? (
                        <p className="text-text-muted mt-0.5 flex items-center gap-1.5 flex-wrap">{invoice.invoiceNumber} · <span className="font-mono">{fmt(invoice.total)}</span> · <StatusBadge kind="invoice" value={invoice.status} /></p>
                    ) : <p className="text-text-muted mt-0.5">{project.status === 'completed' ? 'Not created yet.' : 'Drafted automatically when the project is completed.'}</p>}
                </div>
                {invoice ? (
                    <div className="flex gap-1.5">
                        <Button size="sm" variant="outline" className="h-8" onClick={() => setInvoiceEditOpen(true)}><Edit3 size={13} className="mr-1" /> Edit</Button>
                        <InvoicePdfButton invoice={invoice} />
                        <RequestInvoiceReview invoice={invoice} />
                        <SendInvoiceButton invoice={invoice} />
                    </div>
                ) : (
                    <Button size="sm" variant="outline" className="h-8" onClick={doCreateInvoice} disabled={busy}>
                        {busy && <Loader2 size={13} className="mr-1 animate-spin" />} Create invoice now
                    </Button>
                )}
            </div>

            {/* Link dialog */}
            <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader className="text-left">
                        <DialogTitle>Link a quote</DialogTitle>
                        <DialogDescription>{project.client ? `${project.client}'s quotes are listed first.` : 'Pick the quote this project was sold on.'}</DialogDescription>
                    </DialogHeader>
                    <Input value={linkSearch} onChange={e => setLinkSearch(e.target.value)} placeholder="Search quote #, title or customer" />
                    <label className="flex items-center gap-2 text-[12px]">
                        <Checkbox checked={applyEstimates} onCheckedChange={v => setApplyEstimates(v === true)} />
                        Set the budget and estimated hours from the quote
                    </label>
                    <div className="max-h-[50svh] overflow-y-auto space-y-1.5">
                        {quoteChoices.map(q => (
                            <button key={q.id} type="button" disabled={busy} onClick={() => doLink(q)}
                                className={cn('w-full text-left rounded-lg border p-2.5 hover:bg-bg-tertiary', q.id === project.sourceQuoteId ? 'border-brand-red' : 'border-border-sub')}>
                                <div className="flex justify-between gap-2 text-[13px]">
                                    <span className="font-semibold truncate">{q.quoteNumber} · {q.title || 'Untitled'}</span>
                                    <span className="font-mono shrink-0">{fmt(q.total)}</span>
                                </div>
                                <p className="text-[11px] text-text-muted">{q.customerCompany || q.customerName} · {q.status.replace(/_/g, ' ')}</p>
                            </button>
                        ))}
                        {!quoteChoices.length && <p className="text-[12px] text-text-muted py-4 text-center">No quotes match.</p>}
                    </div>
                </DialogContent>
            </Dialog>

            {/* Add part dialog */}
            <Dialog open={partOpen} onOpenChange={setPartOpen}>
                <DialogContent keepInput className="sm:max-w-lg">
                    <DialogHeader className="text-left">
                        <DialogTitle>Add materials & parts</DialogTitle>
                        <DialogDescription>{quote ? `Added to quote ${quote.quoteNumber} at its price-book sell price, so it's billed on the invoice. Its cost counts in project costs.` : 'No quote linked — it counts in project costs only. Link a quote to bill it.'}</DialogDescription>
                    </DialogHeader>
                    <Input value={partSearch} onChange={e => setPartSearch(e.target.value)} placeholder="Search the price book" />
                    {partCategories.length > 1 && (
                        <div className="flex gap-1.5 overflow-x-auto pb-1">
                            {['all', ...partCategories].map(c => (
                                <button key={c} type="button" onClick={() => setPartCategory(c)}
                                    className={cn('shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap',
                                        partCategory === c ? 'border-brand-red bg-brand-red/10 text-brand-red' : 'border-border-sub text-text-muted hover:text-text-primary')}>
                                    {c === 'all' ? 'All' : c}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="max-h-[40svh] overflow-y-auto space-y-1">
                        {partChoices.map(m => (
                            <button key={m.id} type="button" onClick={() => pickPart(m.id)}
                                className={cn('w-full text-left rounded-md border px-2.5 py-2 text-[12px] flex justify-between gap-2', partId === m.id ? 'border-brand-red bg-brand-red/5' : 'border-border-sub hover:bg-bg-tertiary')}>
                                <span className="min-w-0"><span className="font-semibold">{m.name}</span> <span className="text-text-muted">· {m.category}</span></span>
                                <span className="font-mono shrink-0">{fmt(materialPrice(m, pricing))}/{m.unitType}</span>
                            </button>
                        ))}
                        {!partChoices.length && <p className="text-[12px] text-text-muted py-4 text-center">No materials match. Add them in Assets & Materials.</p>}
                    </div>
                    {chosen && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border-sub bg-bg-tertiary/40 px-2.5 py-2 text-[12px]">
                            <label className="flex items-center gap-2">Price / {chosen.unitType}
                                <Input type="number" inputMode="decimal" min={0} step="0.01" value={price} placeholder={bookPrice.toFixed(2)} onChange={e => setPrice(e.target.value)} className="h-8 w-28 font-mono" />
                            </label>
                            {priceChanged && <span className="text-text-muted">Price book: {fmt(bookPrice)}</span>}
                            {priceChanged && isSuperAdmin(user) && (
                                <label className="flex items-center gap-1.5 cursor-pointer text-accent-gold">
                                    <input type="checkbox" className="accent-brand-red" checked={savePrice} onChange={e => setSavePrice(e.target.checked)} />
                                    Also make {fmt(unitPrice)} the price book price
                                </label>
                            )}
                        </div>
                    )}
                    <DialogFooter className="flex-row items-center gap-2 sm:justify-between">
                        <label className="flex items-center gap-2 text-[12px]">Qty
                            <Input type="number" inputMode="decimal" min={0} value={qty} onChange={e => setQty(e.target.value)} className="h-9 w-24" />
                        </label>
                        <div className="flex gap-2">
                            <Button variant="outline" onClick={() => setPartOpen(false)}>Done</Button>
                            <Button onClick={doAddPart} disabled={!chosen || busy}>
                                {busy && <Loader2 size={13} className="mr-1 animate-spin" />} Add{chosen ? ` · ${fmt(unitPrice * (Number(qty) || 0))}` : ''}
                            </Button>
                        </div>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <PriceDocEditor
                open={quoteEditOpen && !!quote}
                onClose={() => setQuoteEditOpen(false)}
                kind="quote"
                initial={quote ? quoteToEditor(quote) : undefined}
                initialDiscount={quote ? quoteDiscount(quote) : undefined}
                title={quote ? `Edit quote ${quote.quoteNumber} · ${project.name}` : 'Edit quote'}
                headerExtra={quote ? <Badge variant="info" className="text-[10px] uppercase">{statusLabel(quote.status)}</Badge> : undefined}
                saveLabel="Save quote"
                saving={savingQuote}
                onSave={doSaveQuote}
            />

            <PriceDocEditor
                open={invoiceEditOpen && !!invoice}
                onClose={() => setInvoiceEditOpen(false)}
                kind="invoice"
                initial={invoice ? invoiceToEditor(invoice) : undefined}
                initialDiscount={invoice ? (invoice.planDiscount ?? null) : undefined}
                title={invoice ? `Edit invoice ${invoice.invoiceNumber}` : 'Edit invoice'}
                headerExtra={invoice ? <StatusBadge kind="invoice" value={invoice.status} /> : undefined}
                saveLabel="Save invoice"
                saving={savingInvoice}
                onSave={doSaveInvoice}
                onDelete={invoice && isSuperAdmin(user) ? doDeleteInvoice : undefined}
                deleting={deletingInvoice}
            />
        </div>
    );
}
