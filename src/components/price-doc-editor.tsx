'use client';

import { salesOwnDocumentsOnly } from '@/lib/sales-document-access';
import { onSalesDocumentSnapshot } from '@/lib/sales-document-snapshot';

import { DEFAULT_PAYMENT_TERMS, DEPOSIT_PERCENTS, PAYMENT_TERMS, clientTerms, depositAmountFor, dueDateFor, paymentTermsLabel } from '@/lib/quote-deposit';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DOC_BRAND, DocKindHeader, PriceBookPicker } from '@/components/price-book-picker';
import { ClientPicker } from '@/components/client-picker';
import { Switch } from '@/components/ui/switch';
import { Hammer, Package, Plus, Trash2, Loader2, BadgePercent, Undo2, BookmarkCheck, Scissors } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import { savePriceToBook } from '@/lib/price-book-actions';
import { cn } from '@/lib/utils';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { auth, db } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { docNumber } from '@/lib/doc-number';
import { isClient, isSuperAdmin } from '@/lib/permissions';
import { useAllSubscriptions, usePricingSettings, useServicePlans } from '@/hooks/use-billing';
import { describeFactor, formatMoney, isLiveSubscription } from '@/lib/billing';
import {
  describeDiscount, discountLineLabel, lineAmount, materialPrice, planDiscountFor, priceTotals, unitLabel,
  type PlanDiscount, type PriceBookItem, type PriceLine, type PriceSection, type PriceTotals,
} from '@/lib/price-lines';
import type { Invoice, Material, Project, Quote, QuoteOptionalGroup, QuoteOptionItem, Technician, WorkOrder } from '@/lib/types';
import { invoiceLineJobId, invoicedJobIds, isBillableJob } from '@/lib/job-invoicing';
import { invoiceTitle } from '@/lib/invoice-title';
import { askConfirm } from '@/lib/ask';
import { displayDate } from '@/lib/display-date';
import { formatClock } from '@/lib/time-on-site';

/**
 * The one editor for quotes and invoices: centered dialog, customer, Labor
 * and Materials sections priced from the price book (Assets & Materials), the
 * client's service-plan discount, tax and totals. Quote-only fields (expiry,
 * optional add-ons, outside customers) and invoice-only fields (number, dates,
 * related job, status) switch on `kind`. The caller turns the result into a
 * Quote or Invoice doc and saves it.
 */

export type PriceDocKind = 'quote' | 'invoice';
export type InvoiceStatus = 'draft' | 'sent' | 'partial' | 'paid' | 'overdue' | 'void';

export type PriceDocValues = {
  customerType: 'in_app_client' | 'external_customer';
  clientId: string;
  customerName: string;
  customerCompany: string;
  customerEmail: string;
  customerPhone: string;
  title: string;
  description: string;
  scopeSummary: string;
  /** Quote terms / invoice notes. */
  terms: string;
  // quote
  expirationDate: string;
  optionalGroups: QuoteOptionalGroup[];
  /** Quote payment terms (PAYMENT_TERMS value) and deposit % (0 = none). */
  paymentTerms: string;
  depositPct: number;
  // invoice
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  relatedId: string;
  /**
   * Every job this invoice covers. A batch cannot be expressed by relatedId,
   * which holds one id, so the editor lists these instead of offering a
   * single-select that would show nothing useful.
   */
  relatedIds?: string[];
  batch?: boolean;
  /** Customer-facing job details saved with the invoice. */
  jobRefs?: Invoice['jobRefs'];
  status: InvoiceStatus;
  lines: PriceLine[];
};

export type PriceDocResult = PriceDocValues & {
  discount: PlanDiscount | null;
  totals: PriceTotals;
  /** The chosen in-app client, for names/emails on the saved doc. */
  client?: Technician;
};

const genId = () => Math.random().toString(36).slice(2, 10);
const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export function emptyPriceDoc(kind: PriceDocKind): PriceDocValues {
  return {
    customerType: 'in_app_client', clientId: '', customerName: '', customerCompany: '', customerEmail: '', customerPhone: '',
    title: '', description: '', scopeSummary: '',
    terms: '',
    expirationDate: '', optionalGroups: [], paymentTerms: DEFAULT_PAYMENT_TERMS, depositPct: 0,
    invoiceNumber: '',
    issueDate: today(), dueDate: plusDays(30), relatedId: '', status: 'draft',
    lines: [],
  };
}

/** "4h 27m", or "27m" under an hour. */
function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const labelCls = 'text-[12px] font-medium text-text-secondary';
const inputCls = 'h-9 text-[12px] bg-bg-secondary border-border-main';
const areaCls = 'w-full text-[12px] bg-bg-secondary border border-border-main rounded-md p-2 text-text-primary placeholder:text-text-muted resize-none focus:outline-none focus:ring-1 focus:ring-brand-red/40';

export function PriceDocEditor({
  open, onClose, kind, initial, initialDiscount, title, saveLabel, saving, onSave, externalOnly = false,
  onDelete, deleting = false, deleteLabel, headerExtra, draftOnly = false, loggedTime,
  onSplitJob, splittingJobId,
}: {
  open: boolean;
  onClose: () => void;
  kind: PriceDocKind;
  /** Values to start from (editing, a CRM lead, or a quote being invoiced). */
  initial?: Partial<PriceDocValues>;
  /** A discount already on the doc. undefined = use the client's plan;
   *  null = the doc was saved without one. */
  initialDiscount?: PlanDiscount | null;
  title: string;
  saveLabel: string;
  saving: boolean;
  onSave: (result: PriceDocResult) => void;
  /** Sales Portal: can't read client accounts or plans — outside customers only. */
  externalOnly?: boolean;
  /** Editing an existing doc: shows a Delete button (the caller confirms and deletes). */
  onDelete?: () => void;
  deleting?: boolean;
  /** Batch invoices: move one job's lines onto an invoice of its own. */
  onSplitJob?: (jobId: string) => void;
  /** The job currently being split, so its button can show progress. */
  splittingJobId?: string | null;
  deleteLabel?: string;
  /**
   * Time the techs actually logged, per labor line id.
   *
   * Office-only: it is passed in, never stored on a line and never saved, so
   * it cannot reach the PDF or the emailed invoice. The client is billed the
   * Hours on the line; this only helps decide what that number should be.
   */
  loggedTime?: Record<string, { totalMinutes: number; byTech: { name: string; minutes: number }[] }>;
  /** Extra chips beside the QUOTE / INVOICE label (status, linked project…). */
  headerExtra?: ReactNode;
  /** Invoices: a draft that isn't approved can't be marked Sent / Paid here (lib/approvals). */
  draftOnly?: boolean;
}) {
  const [v, setV] = useState<PriceDocValues>(() => ({ ...emptyPriceDoc(kind), ...initial }));
  // 'auto' = the client's plan discount; 'removed' = taken off for this doc;
  // a PlanDiscount = the one saved on the doc being edited.
  const [discountMode, setDiscountMode] = useState<'auto' | 'removed' | PlanDiscount>('auto');

  useEffect(() => {
    if (!open) return;
    setV({ ...emptyPriceDoc(kind), ...(externalOnly ? { customerType: 'external_customer' } : {}), ...initial });
    setDiscountMode(initialDiscount === undefined ? 'auto' : initialDiscount === null ? 'removed' : initialDiscount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = <K extends keyof PriceDocValues>(k: K, val: PriceDocValues[K]) => setV(p => ({ ...p, [k]: val }));

  // New invoice: preview the number it will get (next counter + issue date),
  // greyed out; double-click to type a different one. Left untouched, the
  // real number is assigned on save (so two people can't take the same one).
  const isNewInvoice = kind === 'invoice' && !initial?.invoiceNumber;
  const [nextInvoiceSeq, setNextInvoiceSeq] = useState<number | null>(null);
  const [numberUnlocked, setNumberUnlocked] = useState(false);
  useEffect(() => {
    if (!open || !isNewInvoice) return;
    setNumberUnlocked(false);
    getDoc(doc(db, 'systemConfig', 'idCounters'))
      .then(snap => setNextInvoiceSeq(Number(snap.data()?.inv ?? 0)))
      .catch(() => setNextInvoiceSeq(null));
  }, [open, isNewInvoice]);
  const previewNumber = nextInvoiceSeq == null ? '' : docNumber(`inv-${String(nextInvoiceSeq).padStart(3, '0')}`, v.issueDate || new Date());

  const { user } = useAuth();
  const salesOwner = salesOwnDocumentsOnly(user) ? user?.id : undefined;
  // ── Data: clients, plans, price book, jobs ──
  const { settings } = usePricingSettings();
  const { plans } = useServicePlans();
  const { subscriptions } = useAllSubscriptions(!externalOnly);
  const [clients, setClients] = useState<Technician[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [jobs, setJobs] = useState<WorkOrder[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  useEffect(() => {
    if (!open) return;
    const subs = [
      onSharedSnapshot('materials', snap => setMaterials(snap.docs.map(d => ({ ...d.data(), id: d.id } as Material))), () => setMaterials([])),
    ];
    if (!externalOnly) subs.push(onSharedSnapshot('users', snap => setClients(snap.docs.map(d => ({ ...d.data(), id: d.id } as Technician)).filter(isClient)
      .sort((a, b) => (a.clientCompany || a.name || '').localeCompare(b.clientCompany || b.name || ''))), () => {
        // Sales can't read users: the client-only list from the server instead.
        auth.currentUser?.getIdToken()
          .then(t => fetch('/api/site-walk/clients', { headers: { Authorization: `Bearer ${t}` } }))
          .then(r => (r.ok ? r.json() : { clients: [] }))
          .then((d: { clients?: { id: string; company: string; name: string; email: string; phone: string }[] }) =>
            setClients((d.clients || []).map(c => ({ id: c.id, name: c.name, clientCompany: c.company, email: c.email, phone: c.phone, roles: ['client'] } as unknown as Technician))))
          .catch(() => setClients([]));
      }));
    if (kind === 'invoice' && !externalOnly) {
      subs.push(onSharedSnapshot('projects', snap => setProjects(snap.docs.map(d => ({ ...d.data(), id: d.id } as Project))), () => setProjects([])));
      subs.push(onSharedSnapshot('assignments', snap => setJobs(snap.docs.map(d => ({ ...d.data(), id: d.id } as WorkOrder))), () => setJobs([])));
      subs.push(onSalesDocumentSnapshot('invoices', salesOwner, snap => setInvoices(snap.docs.map(d => ({ ...d.data(), id: d.id } as Invoice))), () => setInvoices([])));
      subs.push(onSalesDocumentSnapshot('quotes', salesOwner, snap => setQuotes(snap.docs.map(d => ({ ...d.data(), id: d.id } as Quote))), () => setQuotes([])));
    }
    return () => subs.forEach(u => u());
  }, [open, kind, externalOnly, salesOwner]);

  const priceBook = useMemo<PriceBookItem[]>(() => [
    ...settings.laborRates.map(r => ({
      id: `rate:${r.id}`, name: r.unit === 'hour' ? `${r.label} ($${r.rate}/hr)` : r.label, unitPrice: r.rate,
      section: 'labor' as const, taxable: false, group: 'Labor rates', unit: r.unit === 'hour' ? 'hr' : 'job',
    })),
    ...materials.filter(m => m.status !== 'inactive').map(m => ({
      id: `mat:${m.id}`, name: m.name, unitPrice: materialPrice(m, settings), section: 'material' as const,
      taxable: m.taxable !== false, group: m.category || 'Other', unit: unitLabel(m.unitType),
    })),
  ], [settings, materials]);
  const bookById = useMemo(() => new Map(priceBook.map(i => [i.id, i])), [priceBook]);

  /** Jobs already billed, so the same work cannot be invoiced twice. */
  const billedJobIds = useMemo(() => invoicedJobIds(invoices), [invoices]);
  /** Jobs with a live quote — worth flagging before invoicing them. */
  const quotedJobIds = useMemo(() => new Set(
    quotes.filter(q => q.status !== 'rejected' && q.status !== 'expired')
      .map(q => (q as { workOrderId?: string }).workOrderId)
      .filter(Boolean) as string[],
  ), [quotes]);

  /**
   * What may be linked as the related job.
   *
   * Imported (Field Nation) jobs are left out: Field Nation bills those, so
   * offering one here can only produce an invoice we must not send. Jobs
   * already on an invoice are left out too — the whole reason the same work
   * got billed twice. The job this doc already points at always stays, so
   * editing an old invoice never silently drops its link.
   */
  const selectableJobs = useMemo(() => jobs
    .filter(j => j.id === v.relatedId || (isBillableJob(j) && !billedJobIds.has(j.id)))
    .filter(j => !v.clientId || (j as { clientId?: string }).clientId === v.clientId || j.id === v.relatedId)
    .sort((a, b) => (b.scheduleDate || '').localeCompare(a.scheduleDate || ''))
    .slice(0, 200),
  [jobs, billedJobIds, v.relatedId, v.clientId]);

  // Super admins can make a price changed here the price-book price.

  const { toast } = useToast();
  const canSetBookPrice = isSuperAdmin(user);
  const [bookSaving, setBookSaving] = useState<string | null>(null);
  const bookDiff = (l: PriceLine) => {
    const it = l.itemRef ? bookById.get(l.itemRef) : undefined;
    return it && Math.abs((Number(l.unitPrice) || 0) - it.unitPrice) >= 0.005 ? it : null;
  };
  const saveToBook = async (l: PriceLine) => {
    const it = bookDiff(l);
    if (!it || !l.itemRef) return;
    const name = it.name.replace(/\s*\(\$[^)]*\)$/, '');
    if (!(await askConfirm(`Change the price book price of "${name}" from ${formatMoney(it.unitPrice)} to ${formatMoney(l.unitPrice)}${it.unit ? `/${it.unit}` : ''}?\n\nNew quotes and invoices use it from now on; ones already made keep their prices.${l.itemRef.startsWith('mat:') ? ' This material gets a fixed price (it stops following its category markup).' : ''}`))) return;
    setBookSaving(l.id);
    try {
      await savePriceToBook(l.itemRef, l.unitPrice, settings);
      toast({ title: 'Price book updated', description: `${name}: ${formatMoney(l.unitPrice)}${it.unit ? `/${it.unit}` : ''}` });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not update the price book', description: e?.code === 'permission-denied' ? 'Only super admins can change price book prices.' : e.message });
    } finally { setBookSaving(null); }
  };

  // ── Discount ──
  const client = clients.find(c => c.id === v.clientId);
  const planDiscount = v.customerType === 'in_app_client' ? planDiscountFor(v.clientId, subscriptions, plans) : null;
  // A live plan with 0% discounts changes no prices — say so instead of nothing.
  const liveSub = v.customerType === 'in_app_client' && v.clientId ? subscriptions.find(x => x.clientId === v.clientId && isLiveSubscription(x)) : undefined;
  const livePlanName = liveSub ? plans.find(p => p.id === liveSub.planId)?.name : undefined;
  const discount: PlanDiscount | null = discountMode === 'auto' ? planDiscount : discountMode === 'removed' ? null : discountMode;
  // Quotes carry no sales tax (no per-line Taxable switch, no tax row); it's
  // settled on the invoice.
  const taxPct = kind === 'quote' ? 0 : settings.salesTaxPct;
  const totals = useMemo(() => priceTotals(v.lines, discount, taxPct), [v.lines, discount, taxPct]);

  const pickClient = (id: string) => {
    setDiscountMode('auto');
    // A client's agreed payment terms set the due date, instead of every
    // invoice starting at Net 30 and being corrected by hand. Only on a new
    // invoice, and only when the client has terms on file — an existing
    // invoice keeps the dates it was saved with.
    const terms = isNewInvoice ? clientTerms(clients.find(c => c.id === id)) : null;
    setV(prev => ({
      ...prev,
      clientId: id,
      ...(terms ? { paymentTerms: terms, dueDate: dueDateFor(prev.issueDate, terms) } : {}),
    }));
  };

  // ── Lines ──
  const batchJobIds = kind === 'invoice' && (v.batch || (v.relatedIds?.length || 0) > 1) ? v.relatedIds || [] : [];
  const isBatch = batchJobIds.length > 0;
  const invoiceJobRef = (id: string) => {
    const saved = v.jobRefs?.find(ref => ref.id === id);
    const job = jobs.find(item => item.id === id);
    return { id, title: job?.title || job?.description || id.toUpperCase(), location: job?.location, date: job?.scheduleDate, ...saved };
  };
  const addLine = (section: PriceSection, from?: PriceBookItem, jobId?: string) => setV(p => ({
    ...p, lines: [...p.lines, {
      id: genId(), name: from?.name || '', quantity: 1, unitPrice: from?.unitPrice || 0, section,
      taxable: section === 'material' ? (from ? from.taxable : true) : false, required: true,
      ...(from ? { itemRef: from.id } : {}),
      ...(from?.unit ? { unit: from.unit } : {}),
      ...(jobId ? { jobId } : {}),
    }],
  }));
  const setLine = (id: string, patch: Partial<PriceLine>) => setV(p => ({ ...p, lines: p.lines.map(l => l.id === id ? { ...l, ...patch } : l) }));
  // Labor multiplier picker: 'std', a price-book multiplier id, or 'saved'
  // (one on an older doc that's no longer in the price book).
  const multiplierKey = (l: PriceLine) => {
    if (l.multiplier == null && !l.emergency) return 'std';
    const m = settings.multipliers.find(x => x.factor === l.multiplier && x.label === l.multiplierLabel);
    return m ? m.id : 'saved';
  };
  const multiplierPatch = (key: string): Partial<PriceLine> => {
    if (key === 'saved') return {};
    const m = settings.multipliers.find(x => x.id === key);
    return m ? { multiplier: m.factor, multiplierLabel: m.label, emergency: false } : { multiplier: undefined, multiplierLabel: undefined, emergency: false };
  };
  const removeLine = (id: string) => setV(p => ({ ...p, lines: p.lines.filter(l => l.id !== id) }));

  // ── Optional add-ons (quotes) ──
  const groups = v.optionalGroups;
  const setGroups = (g: QuoteOptionalGroup[]) => set('optionalGroups', g);
  const updateGroup = (gi: number, patch: Partial<QuoteOptionalGroup>) => setGroups(groups.map((g, i) => i === gi ? { ...g, ...patch } : g));
  const updateOption = (gi: number, oi: number, patch: Partial<QuoteOptionItem>) =>
    updateGroup(gi, { options: groups[gi].options.map((o, i) => i === oi ? { ...o, ...patch } : o) });

  const section = (s: PriceSection, jobId?: string) => {
    const rows = v.lines.filter(line => {
      const assignedJob = invoiceLineJobId(line);
      return line.section === s && (!isBatch || (jobId ? assignedJob === jobId : !assignedJob || !batchJobIds.includes(assignedJob)));
    });
    const items = priceBook.filter(i => i.section === s);
    const isLabor = s === 'labor';
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-text-primary flex items-center gap-2">
            {isLabor ? <Hammer size={14} className="text-brand-red" /> : <Package size={14} className="text-accent-gold" />}
            {isLabor ? (kind === 'quote' || !settings.salesTaxPct ? 'Labor' : 'Labor (not taxed)') : kind === 'quote' || !settings.salesTaxPct ? 'Materials' : `Materials (${settings.salesTaxPct}% tax on taxable items)`}
          </h3>
          <div className="flex items-center gap-2">
            <PriceBookPicker items={items} section={s} onPick={it => addLine(s, it, jobId)} />
            <Button size="sm" variant="outline" className="h-8 text-[11px]" onClick={() => addLine(s, undefined, jobId)}>
              <Plus size={12} className="mr-1" /> Custom
            </Button>
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="text-[11px] text-text-muted px-1">No {isLabor ? 'labor' : 'materials'} yet.</p>
        ) : (
          <div className="space-y-1.5">
            <div className="hidden sm:grid grid-cols-[1fr,64px,96px,112px,80px,28px] gap-2 px-2 text-[10px] font-bold uppercase tracking-wider text-text-muted">
              <span>{isLabor ? 'Description' : 'Item'}</span>
              <span className="text-center">{isLabor ? 'Hours / unit' : 'Qty'}</span>
              <span className="text-center">{isLabor ? 'Rate' : 'Unit price'}</span>
              <span className="text-center">
                {isLabor ? 'Multiplier' : kind === 'quote' ? '' : 'Taxable'}
              </span>
              <span className="text-right">Amount</span>
              <span />
            </div>
            {rows.map(l => (
              <div key={l.id} className="grid grid-cols-[1fr,28px] sm:grid-cols-[1fr,124px,96px,112px,80px,28px] gap-2 items-center p-2 rounded-lg border border-border-sub bg-bg-secondary">
                <div className="col-span-1 min-w-0 space-y-1">
                  <Input className="h-8 text-[12px] bg-bg-primary border-border-sub" value={l.name}
                    onChange={e => setLine(l.id, { name: e.target.value })} placeholder={isLabor ? 'Installation labor' : 'CAT6 plenum cable'} />
                  {/* Office only — see the loggedTime prop. Never saved, so it
                      cannot reach the PDF or the emailed invoice. */}
                  {isLabor && loggedTime?.[l.id] && (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button type="button" className="text-[10px] font-medium text-text-muted underline decoration-dotted underline-offset-2 hover:text-text-primary">
                          Logged {formatMinutes(loggedTime[l.id].totalMinutes)}
                          {loggedTime[l.id].byTech.length > 1 ? ` · ${loggedTime[l.id].byTech.length} techs` : ''}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-64 bg-bg-elevated border-border-main p-3">
                        <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-text-muted">
                          Time logged on this job
                        </p>
                        <ul className="space-y-1">
                          {loggedTime[l.id].byTech.map(t => (
                            <li key={t.name} className="flex items-baseline justify-between gap-3 text-[12px]">
                              <span className="truncate text-text-primary">{t.name}</span>
                              <span className="shrink-0 font-mono text-text-secondary">{formatMinutes(t.minutes)}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2 border-t border-border-sub pt-1.5 text-[10px] text-text-muted">
                          Not shown on the invoice. The client is billed the Hours on the line.
                        </p>
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                <button type="button" onClick={() => removeLine(l.id)} aria-label="Remove line" className="sm:hidden text-text-muted hover:text-brand-red justify-self-center"><Trash2 size={13} /></button>
                <div className="col-span-2 sm:col-span-1 grid grid-cols-[124px,1fr,auto] sm:contents gap-2 items-center">
                  {/* One editable number for the quantity, always. The unit
                      beside it says what that number is — hours, or a flat
                      price — so hours can still be trimmed for a lunch break
                      without a second figure appearing on the line. */}
                  <div className="flex items-center gap-1">
                    <Input type="number" className="h-8 flex-1 min-w-0 text-[12px] bg-bg-primary border-border-sub text-center" value={l.quantity}
                      onChange={e => setLine(l.id, { quantity: parseFloat(e.target.value) || 0 })} />
                    {isLabor && (
                      <Select value={l.unit === 'fixed' ? 'fixed' : 'hr'} onValueChange={u => setLine(l.id, { unit: u })}>
                        <SelectTrigger aria-label="Unit" className="h-8 w-[58px] shrink-0 px-1.5 text-[10px] bg-bg-primary border-border-sub" title="Billed by the hour, or at a flat price">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-bg-elevated border-border-main">
                          <SelectItem value="hr" className="text-[12px]">hr</SelectItem>
                          <SelectItem value="fixed" className="text-[12px]">fixed</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <Input type="number" className="h-8 text-[12px] bg-bg-primary border-border-sub text-center font-mono" value={l.unitPrice}
                    onChange={e => setLine(l.id, { unitPrice: parseFloat(e.target.value) || 0 })} />
                  {isLabor ? (
                    <Select value={multiplierKey(l)} onValueChange={k => setLine(l.id, multiplierPatch(k))}>
                      <SelectTrigger aria-label="Rate multiplier" className="h-8 text-[11px] bg-bg-primary border-border-sub" title="Rate multiplier"><SelectValue /></SelectTrigger>
                      <SelectContent className="bg-bg-elevated border-border-main">
                        <SelectItem value="std" className="text-[12px]">Standard ×1</SelectItem>
                        {settings.multipliers.map(m => <SelectItem key={m.id} value={m.id} className="text-[12px]">{m.label} {describeFactor(m.factor)}</SelectItem>)}
                        {multiplierKey(l) === 'saved' && <SelectItem value="saved" className="text-[12px]">{l.multiplierLabel || (l.emergency ? 'Emergency' : 'Saved')} ×{l.multiplier ?? 1.5}</SelectItem>}
                      </SelectContent>
                    </Select>
                  ) : kind === 'quote' ? <span /> : (
                    <div className="flex items-center justify-center gap-1.5" title="Charge sales tax on this item">
                      <span className="sm:hidden text-[10px] text-text-muted">Tax</span>
                      <Switch className="scale-75" checked={l.taxable} onCheckedChange={val => setLine(l.id, { taxable: val })} />
                    </div>
                  )}
                </div>
                <span className="hidden sm:block text-right text-[12px] font-mono font-bold text-text-primary">{formatMoney(lineAmount(l))}</span>
                <button type="button" onClick={() => removeLine(l.id)} aria-label="Remove line" className="hidden sm:block text-text-muted hover:text-brand-red justify-self-center"><Trash2 size={13} /></button>
                <span className="sm:hidden col-span-2 text-right text-[12px] font-mono font-bold text-text-primary">{formatMoney(lineAmount(l))}</span>
                <div className="col-span-2 sm:col-span-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] text-text-muted">
                  <label className="flex items-center gap-1.5">
                    Unit
                    <Input className="h-6 w-20 px-1.5 text-[11px] bg-bg-primary border-border-sub" value={l.unit || ''} placeholder={isLabor ? 'hr' : 'ea'}
                      onChange={e => setLine(l.id, { unit: e.target.value })} />
                  </label>
                  {isBatch && !isLabor && (
                    <label className="flex items-center gap-1.5">
                      Job
                      <Select value={jobId || 'none'} onValueChange={id => setLine(l.id, { jobId: id === 'none' ? undefined : id })}>
                        <SelectTrigger aria-label="Job for material" className="h-6 w-44 bg-bg-primary border-border-sub text-[11px]"><SelectValue /></SelectTrigger>
                        <SelectContent className="bg-bg-elevated border-border-main">
                          <SelectItem value="none">Invoice-wide</SelectItem>
                          {batchJobIds.map(id => <SelectItem key={id} value={id}>{invoiceJobRef(id).title}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </label>
                  )}
                  {kind === 'quote' && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" className="accent-brand-red" checked={l.required !== false} onChange={e => setLine(l.id, { required: e.target.checked })} />
                      Required
                    </label>
                  )}
                  {canSetBookPrice && (() => {
                    const it = bookDiff(l);
                    return it ? (
                      <button type="button" onClick={() => saveToBook(l)} disabled={bookSaving === l.id}
                        className="ml-auto flex items-center gap-1 text-accent-gold hover:underline disabled:opacity-60"
                        title="Make this the price-book price for new quotes and invoices">
                        {bookSaving === l.id ? <Loader2 size={11} className="animate-spin" /> : <BookmarkCheck size={11} />}
                        Price book: {formatMoney(it.unitPrice)} — save {formatMoney(l.unitPrice)} to price book
                      </button>
                    ) : null;
                  })()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const canSave = v.customerType === 'in_app_client' ? !!v.clientId : !!(v.customerName || v.customerCompany);

  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent keepInput className={cn('bg-bg-elevated border-2 max-w-3xl max-h-[92vh] overflow-y-auto pt-7', DOC_BRAND[kind].frame)}>
        <DialogHeader className="text-left space-y-2">
          <DocKindHeader kind={kind}>{headerExtra}</DocKindHeader>
          <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-[12px] text-text-muted">
            Prices come from Assets &amp; Materials. A client on a service plan gets its discount automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-1">
          {/* Customer */}
          {!externalOnly && (
            <div className="flex gap-2">
              {(['in_app_client', 'external_customer'] as const).map(t => (
                <button key={t} type="button" onClick={() => { set('customerType', t); setDiscountMode('auto'); }}
                  className={cn('flex-1 py-2 text-[12px] font-medium rounded-md border transition-colors',
                    v.customerType === t ? 'bg-brand-red/10 text-brand-red border-brand-red/30' : 'border-border-sub text-text-muted hover:border-border-main')}>
                  {t === 'in_app_client' ? 'App client' : 'Outside customer'}
                </button>
              ))}
            </div>
          )}
          {v.customerType === 'in_app_client' ? (
            <div className="space-y-1.5">
              <Label className={labelCls}>Client *</Label>
              <ClientPicker clients={clients} value={v.clientId} onChange={pickClient} subscriptions={subscriptions} plans={plans} />
              {planDiscount ? (
                <p className="text-[11px] text-text-green flex items-center gap-1.5"><BadgePercent size={12} /> On the {planDiscount.planName} plan — {describeDiscount(planDiscount)}, applied below</p>
              ) : livePlanName ? (
                <p className="text-[11px] text-text-muted flex items-center gap-1.5"><BadgePercent size={12} /> On the {livePlanName} plan, which has no labor or materials discount set (Service Plans).</p>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label className={labelCls}>Name</Label>
                <Input className={inputCls} value={v.customerName} onChange={e => set('customerName', e.target.value)} placeholder="Jane Smith" /></div>
              <div className="space-y-1.5"><Label className={labelCls}>Company</Label>
                <Input className={inputCls} value={v.customerCompany} onChange={e => set('customerCompany', e.target.value)} placeholder="Acme Corp" /></div>
              <div className="space-y-1.5"><Label className={labelCls}>Email{kind === 'quote' ? ' *' : ''}</Label>
                <Input type="email" className={inputCls} value={v.customerEmail} onChange={e => set('customerEmail', e.target.value)} placeholder="jane@acme.com" /></div>
              <div className="space-y-1.5"><Label className={labelCls}>Phone</Label>
                <Input className={inputCls} value={v.customerPhone} onChange={e => set('customerPhone', e.target.value)} placeholder="555-000-0000" /></div>
            </div>
          )}

          {/* Details */}
          <div className="space-y-3 border-t border-border-sub pt-4">
            {kind === 'quote' ? (
              <>
                <div className="space-y-1.5"><Label className={labelCls}>Title *</Label>
                  <Input className={inputCls} value={v.title} onChange={e => set('title', e.target.value)} placeholder="Security camera installation — 4 units" /></div>
                <div className="space-y-1.5"><Label className={labelCls}>Description</Label>
                  <textarea rows={2} className={areaCls} value={v.description} onChange={e => set('description', e.target.value)} placeholder="Brief overview of the project…" /></div>
                <div className="space-y-1.5"><Label className={labelCls}>Scope summary</Label>
                  <textarea rows={2} className={areaCls} value={v.scopeSummary} onChange={e => set('scopeSummary', e.target.value)} placeholder="What's included in this quote…" /></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5"><Label className={labelCls}>Expires</Label>
                    <Input type="date" className={inputCls} value={v.expirationDate} onChange={e => set('expirationDate', e.target.value)} /></div>
                </div>
              </>
            ) : (
              <>
                <label className="block space-y-1.5">
                  <span className={labelCls}>Invoice title</span>
                  <Input className={inputCls} value={v.title} onChange={e => set('title', e.target.value)}
                    placeholder={invoiceTitle({ jobRefs: v.jobRefs, lineItems: [] }) || 'Warehouse network upgrade'} />
                </label>
                <label className="block space-y-1.5">
                  <span className={labelCls}>Notes</span>
                  <textarea rows={3} className={areaCls} value={v.terms} onChange={e => set('terms', e.target.value)}
                    placeholder="Scope notes or payment instructions…" />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5"><Label className={labelCls}>Invoice #</Label>
                    {isNewInvoice && !numberUnlocked ? (
                      <Input readOnly className={`${inputCls} font-mono text-text-muted bg-bg-tertiary cursor-pointer`} value={previewNumber}
                        placeholder="Assigned on save" title="Double-click to use a different number"
                        onDoubleClick={() => { setNumberUnlocked(true); set('invoiceNumber', previewNumber); }} />
                    ) : (
                      <Input className={`${inputCls} font-mono`} value={v.invoiceNumber} placeholder="Assigned on save" autoFocus={isNewInvoice}
                        onChange={e => set('invoiceNumber', e.target.value)} />
                    )}
                    {isNewInvoice && <p className="text-[10px] text-text-muted">{numberUnlocked ? 'Leave blank to use the next number.' : 'Double-click to change.'}</p>}</div>
                  <div className="space-y-1.5"><Label className={labelCls}>Issue date</Label>
                    <Input type="date" className={inputCls} value={v.issueDate} onChange={e => set('issueDate', e.target.value)} /></div>
                  <div className="space-y-1.5"><Label className={labelCls}>Due date</Label>
                    <Input type="date" className={inputCls} value={v.dueDate} onChange={e => set('dueDate', e.target.value)} /></div>
                </div>
                {(!externalOnly || isBatch) && (
                  <div className="space-y-1.5"><Label className={labelCls}>
                    {isBatch ? 'Jobs on this invoice' : 'Related project or job'}
                  </Label>
                  {isBatch ? (
                    // The jobs were already chosen before this editor opened;
                    // a single-select could only have shown one of them.
                    <div className="rounded-md border border-border-sub bg-bg-secondary p-2">
                      <p className="text-[11px] font-semibold text-text-primary">
                        {batchJobIds.length} {batchJobIds.length === 1 ? 'job' : 'jobs'} selected
                      </p>
                      <ul aria-label="Jobs on this invoice" tabIndex={batchJobIds.length > 3 ? 0 : undefined}
                        className="mt-1 max-h-[7rem] overflow-y-auto">
                        {batchJobIds.map(id => {
                          const { title, location } = invoiceJobRef(id);
                          return (
                            <li key={id} title={[title, location].filter(Boolean).join(' · ')}
                              className="flex items-center gap-2 px-1 py-0.5">
                              <span className="min-w-0 flex-1 truncate text-[11px] leading-6 text-text-muted">
                                {title}{location ? ` · ${location}` : ''}
                              </span>
                              {/* One job has to go out on its own — a different
                                  PO, a landlord paying for one site, a job the
                                  client disputes that the rest shouldn't wait
                                  on. Rebuilding both halves by hand was the
                                  only way before. */}
                              {onSplitJob && (
                                <Button type="button" size="sm" variant="outline"
                                  className="h-6 shrink-0 px-1.5 text-[10px]"
                                  disabled={!!splittingJobId}
                                  onClick={() => onSplitJob(id)}
                                  title="Move this job's lines onto an invoice of its own">
                                  {splittingJobId === id
                                    ? <Loader2 size={11} className="mr-1 animate-spin" />
                                    : <Scissors size={11} className="mr-1" />}
                                  Own invoice
                                </Button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : (
                    <Select value={v.relatedId || 'none'} onValueChange={id => set('relatedId', id === 'none' ? '' : id)}>
                      <SelectTrigger aria-label="Linked record" className={inputCls}><SelectValue placeholder="Link a project or job…" /></SelectTrigger>
                      <SelectContent className="bg-bg-elevated border-border-main max-h-[320px]">
                        <SelectItem value="none">None</SelectItem>
                        <SelectGroup>
                          <SelectLabel className="text-[10px] font-bold uppercase tracking-wider text-text-muted px-2 py-1">Projects</SelectLabel>
                          {projects.map(p => <SelectItem key={p.id} value={p.id} className="text-[12px]">{p.name}</SelectItem>)}
                        </SelectGroup>
                        <SelectGroup>
                          <SelectLabel className="text-[10px] font-bold uppercase tracking-wider text-text-muted px-2 py-1">Jobs</SelectLabel>
                          {selectableJobs.map(j => (
                            <SelectItem key={j.id} value={j.id} className="text-[12px]">
                              <span className="flex flex-col items-start gap-0.5 py-0.5">
                                <span className="font-semibold">
                                  {j.id.toUpperCase()} — {j.title || j.description}
                                  {quotedJobIds.has(j.id) && <span className="ml-1.5 text-[10px] font-normal text-accent-gold">has a quote</span>}
                                </span>
                                <span className="text-[10px] text-text-muted">
                                  {[j.location, j.scheduleDate && displayDate(j.scheduleDate), j.scheduleTime && formatClock(j.scheduleTime)].filter(Boolean).join(' · ')}
                                </span>
                              </span>
                            </SelectItem>
                          ))}
                          {selectableJobs.length === 0 && (
                            <p className="px-3 py-2 text-[11px] text-text-muted">
                              No uninvoiced client jobs{v.clientId ? ' for this client' : ''}.
                            </p>
                          )}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Lines */}
          <div className="space-y-5 border-t border-border-sub pt-4">
            {isBatch ? (
              <>
                {batchJobIds.map(id => {
                  const job = invoiceJobRef(id);
                  const headingDetails = [job.location?.trim(), job.date].filter(Boolean).join(' · ');
                  return (
                    <section key={id} className="space-y-4 rounded-lg border-2 border-border-main p-4">
                      <div className="flex items-baseline gap-3 border-b border-border-sub pb-3">
                        <h3 className="min-w-0 flex-1 break-words text-sm font-semibold text-text-primary">{job.title}</h3>
                        {headingDetails && (
                          <p className="min-w-0 max-w-[45%] break-words text-right text-xs text-text-muted">{headingDetails}</p>
                        )}
                      </div>
                      <label className="block space-y-1">
                        <span className={labelCls}>Customer notes</span>
                        <textarea rows={2} className={areaCls} value={job.notes || ''} onChange={event => {
                          const notes = event.target.value;
                          setV(previous => ({
                            ...previous,
                            jobRefs: [...(previous.jobRefs || []).filter(ref => ref.id !== id), { ...job, notes }],
                          }));
                        }} />
                      </label>
                      {section('labor', id)}
                      {section('material', id)}
                    </section>
                  );
                })}
                <section className="space-y-4">
                  <h3 className="text-sm font-semibold text-text-primary">Invoice-wide charges</h3>
                  {section('labor')}
                  {section('material')}
                </section>
              </>
            ) : (
              <>
                {section('labor')}
                {section('material')}
              </>
            )}
          </div>

          {/* Optional add-ons (quotes) */}
          {kind === 'quote' && (
            <div className="space-y-2 border-t border-border-sub pt-4">
              <div className="flex items-center justify-between">
                <p className={labelCls}>Optional add-ons</p>
                <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setGroups([...groups, {
                  id: genId(), title: '', description: '', requiredSelection: false,
                  options: [{ id: genId(), label: '', priceAdjustment: 0, selected: false }],
                }])}><Plus size={10} className="mr-1" /> Add group</Button>
              </div>
              {groups.map((g, gi) => (
                <div key={g.id} className="rounded-lg border border-border-sub bg-bg-secondary p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <Input className="h-8 text-[12px] bg-bg-primary border-border-sub flex-1" value={g.title} onChange={e => updateGroup(gi, { title: e.target.value })} placeholder="Group title (e.g. Camera upgrade)" />
                    <button type="button" onClick={() => setGroups(groups.filter((_, i) => i !== gi))} aria-label="Remove group" className="text-text-muted hover:text-brand-red"><Trash2 size={13} /></button>
                  </div>
                  {g.options.map((o, oi) => (
                    <div key={o.id} className="flex items-center gap-2">
                      <Input className="h-8 text-[12px] bg-bg-primary border-border-sub flex-1" value={o.label} onChange={e => updateOption(gi, oi, { label: e.target.value })} placeholder="Option" />
                      <Input type="number" className="h-8 text-[12px] bg-bg-primary border-border-sub w-24" value={o.priceAdjustment}
                        onChange={e => updateOption(gi, oi, { priceAdjustment: parseFloat(e.target.value) || 0 })} placeholder="+$" />
                      <button type="button" onClick={() => updateGroup(gi, { options: g.options.filter((_, i) => i !== oi) })} aria-label="Remove option" className="text-text-muted hover:text-brand-red"><Trash2 size={12} /></button>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" className="h-6 text-[11px] text-text-muted"
                    onClick={() => updateGroup(gi, { options: [...g.options, { id: genId(), label: '', priceAdjustment: 0, selected: false }] })}>
                    <Plus size={9} className="mr-1" /> Add option
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Terms + totals */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-border-sub pt-4">
            <div className="space-y-1.5">
              {kind === 'quote' && (
                <div className="space-y-2 pb-2">
                  <Label className={labelCls}>Payment terms</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <select className={cn(inputCls, 'rounded-md border px-2 text-text-primary')} value={v.paymentTerms} onChange={e => set('paymentTerms', e.target.value)} aria-label="Payment terms">
                      {PAYMENT_TERMS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                    <select className={cn(inputCls, 'rounded-md border px-2 text-text-primary')} value={String(v.depositPct || 0)} onChange={e => set('depositPct', Number(e.target.value))} aria-label="Deposit">
                      {DEPOSIT_PERCENTS.map(p => <option key={p} value={p}>{p ? `${p}% deposit` : 'No deposit'}</option>)}
                    </select>
                  </div>
                  <p className="text-[11px] text-text-secondary">
                    {v.depositPct > 0
                      ? <>Deposit due on approval: <span className="font-mono font-semibold text-text-primary">{formatMoney(depositAmountFor(totals.total, { kind: 'percent', value: v.depositPct }))}</span> ({v.depositPct}% of {formatMoney(totals.total)}). The customer gets a deposit invoice with a pay link; it’s taken off the final invoice.</>
                      : <>No deposit — the full amount is invoiced, {paymentTermsLabel(v.paymentTerms).toLowerCase()}.</>}
                  </p>
                </div>
              )}
              {kind === 'invoice' && (
                <div className="space-y-1.5 pb-2">
                  <Label className={labelCls}>Payment terms</Label>
                  {/* The PDF prints these words under PAYMENT. Without a field
                      here the invoice always went out on the default, whatever
                      had actually been agreed. Changing it moves the due date. */}
                  <select
                    className={cn(inputCls, 'w-full rounded-md border px-2 text-text-primary')}
                    value={v.paymentTerms}
                    onChange={e => {
                      const t = e.target.value;
                      set('paymentTerms', t);
                      set('dueDate', dueDateFor(v.issueDate, t));
                    }}
                    aria-label="Payment terms"
                  >
                    {PAYMENT_TERMS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                  <p className="text-[11px] text-text-muted">
                    Shown on the invoice and its PDF. Due {v.dueDate ? displayDate(v.dueDate) : 'on the issue date'}.
                  </p>
                </div>
              )}
              {kind === 'quote' && (
                <label className="block space-y-1.5">
                  <span className={labelCls}>Terms</span>
                  <textarea rows={5} className={areaCls} value={v.terms} onChange={e => set('terms', e.target.value)}
                    placeholder="Terms…" />
                </label>
              )}
            </div>
            <div className="rounded-lg bg-bg-secondary border border-border-sub p-4 space-y-2 text-[12px]">
              <div className="flex justify-between"><span className="text-text-muted">Labor</span><span className="font-mono">{formatMoney(totals.laborSubtotal)}</span></div>
              <div className="flex justify-between"><span className="text-text-muted">Materials</span><span className="font-mono">{formatMoney(totals.materialsSubtotal)}</span></div>
              <div className="flex justify-between border-t border-border-sub pt-2"><span className="font-semibold text-text-primary">Subtotal</span><span className="font-mono">{formatMoney(totals.subtotal)}</span></div>
              {discount ? (
                <div className="flex justify-between items-start gap-2 text-text-green">
                  <span className="flex flex-col">
                    <span className="flex items-center gap-1.5"><BadgePercent size={12} /> {discountLineLabel(discount)}</span>
                    <span className="text-[10px] text-text-muted">Shown as its own line on the {kind} ·{' '}
                      <button type="button" className="underline hover:text-brand-red" onClick={() => setDiscountMode('removed')}>remove</button></span>
                  </span>
                  <span className="font-mono">−{formatMoney(totals.discountAmount)}</span>
                </div>
              ) : planDiscount && discountMode === 'removed' ? (
                <button type="button" className="text-[11px] text-text-muted hover:text-text-primary flex items-center gap-1" onClick={() => setDiscountMode('auto')}>
                  <Undo2 size={11} /> Apply {planDiscount.planName} plan discount
                </button>
              ) : null}
              {kind === 'invoice' && settings.salesTaxPct > 0 && <div className="flex justify-between text-accent-gold"><span>Sales tax ({settings.salesTaxPct}%, materials)</span><span className="font-mono">{formatMoney(totals.taxAmount)}</span></div>}
              <div className="flex justify-between items-center border-t border-dashed border-border-sub pt-2">
                <span className="font-bold text-text-primary">Total</span>
                <span className="text-xl font-mono font-bold text-text-green">{formatMoney(totals.total)}</span>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 pt-2 flex-wrap sm:justify-between">
          {kind === 'invoice' ? (
            <Select value={v.status} onValueChange={s => set('status', s as InvoiceStatus)} disabled={draftOnly && v.status === 'draft'}>
              <SelectTrigger aria-label="Status" className="h-9 w-[150px] text-[12px] bg-bg-secondary border-border-main" title={draftOnly && v.status === 'draft' ? 'A Super Admin or Payroll Admin has to approve it before it’s sent' : undefined}><SelectValue /></SelectTrigger>
              <SelectContent className="bg-bg-elevated border-border-main">
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="sent">Sent</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="void">Void</SelectItem>
              </SelectContent>
            </Select>
          ) : <span />}
          <div className="flex flex-wrap gap-2">
            {onDelete && (
              <Button variant="outline" size="sm" disabled={saving || deleting} onClick={onDelete}
                className="border-brand-red/30 text-brand-red hover:bg-brand-red/5 sm:mr-auto">
                {deleting ? <Loader2 size={12} className="animate-spin mr-1.5" /> : <Trash2 size={12} className="mr-1.5" />}{deleteLabel || `Delete ${kind}`}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={saving || !canSave} className="bg-brand-red hover:bg-brand-red/90 text-white"
              onClick={() => {
                const linkedJob = kind === 'invoice' &&
                  (jobs.some(job => job.id === v.relatedId) || v.jobRefs?.some(job => job.id === v.relatedId));
                const jobRefs = isBatch ? batchJobIds.map(invoiceJobRef) : linkedJob ? [invoiceJobRef(v.relatedId)] : undefined;
                const projectTitle = kind === 'invoice' ? projects.find(project => project.id === v.relatedId)?.name : undefined;
                onSave({
                  ...v,
                  ...(kind === 'invoice' ? { jobRefs, title: v.title.trim() || projectTitle || '' }
                    : { lines: v.lines.map(line => ({ ...line, taxable: false })) }),
                  discount, totals, client,
                });
              }}>
              {saving && <Loader2 size={12} className="animate-spin mr-1.5" />}{saveLabel}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
