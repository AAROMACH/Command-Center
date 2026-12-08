'use client';

import { salesOwnDocumentsOnly } from '@/lib/sales-document-access';
import { onSalesDocumentSnapshot } from '@/lib/sales-document-snapshot';
import { pdfAttachmentFor } from '@/components/invoice-pdf-button';
import { QuotePdfButton } from '@/components/invoice-pdf-button';
import { QuotePreviewButton } from '@/components/doc-preview-button';
import { useSessionState } from '@/hooks/use-session-state';

import { useState, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { usePaged, ListPager, PAGE_SIZES_LARGE } from '@/components/list-pager';
import { db, auth } from '@/lib/firebase';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { collection, onSnapshot, doc, updateDoc, setDoc, addDoc, getDoc, getDocs, query, where, deleteField } from 'firebase/firestore';
import { surveySummary } from '@/lib/crm-survey';
import { useCrmPaths } from '@/lib/crm-paths';
import { createDocId } from '@/lib/generateId';
import { docNumber, newInvoiceNumber } from '@/lib/doc-number';
import { renumberQuotes } from '@/lib/doc-number-actions';
import { ID_PREFIXES } from '@/lib/constants';
import { syncLeadOnQuoteCreated } from '@/lib/crm-actions';
import type { Lead, SiteSurvey, Quote, QuoteStatus, QuoteDeposit } from '@/lib/types';
import { PriceDocEditor, type PriceDocResult, type PriceDocValues } from '@/components/price-doc-editor';
import { discountLineLabel, fromQuoteLines, toQuoteLines, type PlanDiscount } from '@/lib/price-lines';
import { saveInvoiceFromEditor } from '@/lib/invoice-actions';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { isClient } from '@/lib/permissions';
import { approveQuote, approvedNow, approvalLabel, canApproveInvoices, canApproveQuotes, isApproved, requestQuoteApproval, returnQuote } from '@/lib/approvals';
import { ApprovalPanel } from '@/components/approval-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RecipientsField, recipientsValid } from '@/components/recipients-field';
import type { RecipientOption } from '@/lib/client-contacts';
import { depositAmountFor, depositCreditLine, paymentTermsDays, paymentTermsText, selectedAddOnLines } from '@/lib/quote-deposit';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { DocKindHeader, DOC_BRAND } from '@/components/price-book-picker';
import { canEditQuote, quoteDiscount, quoteToEditor, saveQuoteEdits } from '@/lib/quote-actions';
import { createProjectFromQuote } from '@/lib/project-billing';
import { SiteWalkReview } from '@/components/site-walk/site-walk-review';
import { SiteWalkList, useSiteWalks } from '@/components/site-walk/site-walk-list';
import { deleteSiteWalk } from '@/lib/site-walk-actions';
import type { SiteWalk } from '@/lib/estimating';
import { useAuth } from '@/contexts/auth-context';
import { useDirectory } from '@/hooks/use-directory';
import { isTech } from '@/lib/permissions';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { ViewToggle, useViewMode } from '@/components/view-toggle';
import { PageHeader } from '@/components/page-header';
import { InvoicesPanel } from '@/app/admin/financials/components/invoices-panel';
import { SalesInvoicesPanel } from '@/components/sales-invoices-panel';
import { InvoiceReviewInbox, useIncomingInvoiceReviews } from '@/components/invoice-review-inbox';
import { EmptyState, LoadingState } from '@/components/empty-state';
import { SearchField } from '@/components/search-field';
import { SortControl } from '@/components/list-toolbar';
import { downloadCsv } from '@/app/admin/reports/components/history-tabs';
import { TONE_BADGE, statusLabel, type Tone } from '@/lib/status-styles';
import { parseLocalDate } from '@/lib/jobs';
import { useLinkedItem } from '@/hooks/use-linked-item';
import { OPEN_PARAM } from '@/lib/notification-links';
import { quoteStatusDate, shortDate, showsExpiry } from '@/lib/doc-list-info';
import { format, parseISO } from 'date-fns';
import {
  FileSearch, Plus, Send, Copy, Clock, CheckCircle2, XCircle,
  Archive, RotateCcw, Trash2, ExternalLink, ChevronRight,
  Building2, User, Mail, Phone, DollarSign, FileText, Loader2,
  Edit3, ArrowRight, Settings, Download, ClipboardCheck,
} from 'lucide-react';

// ── Helpers ───────────────────────────────────────────────────────────────────

function genToken() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return 'qtk_' + Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Quote status → shared status tone (lib/status-styles.ts).
const QUOTE_TONE: Record<string, Tone> = {
  draft: 'scheduled', sent: 'progress', viewed: 'info', changes_requested: 'progress', approved: 'done',
  converted_to_work_order: 'done', converted_to_project: 'done', converted_to_invoice: 'done',
  rejected: 'problem', expired: 'problem', archived: 'neutral', superseded: 'neutral',
};
const QUOTE_LABEL: Record<string, string> = {
  converted_to_work_order: 'Converted to job', converted_to_project: 'Converted to project', converted_to_invoice: 'Invoiced',
};

function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  return (
    <Badge variant={TONE_BADGE[QUOTE_TONE[status] || 'neutral']} className="shrink-0 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wide">
      {QUOTE_LABEL[status] || statusLabel(status)}
    </Badge>
  );
}

const QUOTE_SORTS = [
  { value: 'date', label: 'Created' },
  { value: 'total', label: 'Total' },
  { value: 'customer', label: 'Customer' },
  { value: 'expires', label: 'Expiring' },
];

function fmtMoney(n: number) {
  return `$${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

// ── New Quote (shared quote/invoice editor) ───────────────────────────────────

function NewQuoteDialog({
  open,
  onClose,
  onSaved,
  prefillLead,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** Start the quote from a CRM lead — customer details and scope carry over. */
  prefillLead?: Lead | null;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const salesOwner = salesOwnDocumentsOnly(user) ? user?.id : undefined;
  const [saving, setSaving] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  useEffect(() => onAuthStateChanged(auth, u => setFirebaseUser(u)), []);
  // The Sales Portal can't read client accounts, so it quotes external customers.
  const inSalesPortal = useCrmPaths().inSalesPortal;
  const [initial, setInitial] = useState<Partial<PriceDocValues> | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    if (!prefillLead) { setInitial(undefined); return; }
    const base: Partial<PriceDocValues> = {
      customerType: 'external_customer',
      customerName: prefillLead.contactName || prefillLead.companyName,
      customerCompany: prefillLead.companyName,
      customerEmail: prefillLead.contactEmail || '',
      customerPhone: prefillLead.contactPhone || '',
      title: [prefillLead.companyName, (prefillLead.serviceLines || []).join(' / ')].filter(Boolean).join(' — '),
      scopeSummary: [prefillLead.address, prefillLead.nextStep].filter(Boolean).join('\n'),
    };
    setInitial(base);
    // Pull the site survey takeoff into the scope so pricing starts from real counts.
    getDocs(query(collection(db, 'siteSurveys'), where('leadId', '==', prefillLead.id),
      ...(salesOwner ? [where('createdBy', '==', salesOwner)] : [])))
      .then(snap => {
        const text = snap.docs.map(d => surveySummary({ ...d.data(), id: d.id } as SiteSurvey)).join('\n\n');
        if (text) setInitial({ ...base, scopeSummary: [base.scopeSummary, text].filter(Boolean).join('\n\n') });
      })
      .catch(() => {});
  }, [open, prefillLead?.id, salesOwner]);

  const handleSave = async (r: PriceDocResult) => {
    if (!firebaseUser) { toast({ variant: 'destructive', title: 'Authentication required', description: 'Please refresh and try again.' }); return; }
    if (!r.title) { toast({ variant: 'destructive', title: 'Title required' }); return; }
    if (r.customerType === 'external_customer' && !r.customerEmail) { toast({ variant: 'destructive', title: 'Customer email required' }); return; }

    setSaving(true);
    try {
      const quoteId = await createDocId(ID_PREFIXES.QUOTE);
      const c = r.client;
      const inApp = r.customerType === 'in_app_client';
      const now = new Date().toISOString();
      const quote: Omit<Quote, 'id'> & { planDiscount: PlanDiscount | null } = {
        quoteNumber: docNumber(quoteId),
        customerType: r.customerType,
        clientId: inApp ? r.clientId : null,
        customerName: inApp ? (c?.clientCompany || c?.name || '') : r.customerName,
        customerCompany: inApp ? (c?.clientCompany || null) : (r.customerCompany || null),
        customerEmail: inApp ? (c?.email || '') : r.customerEmail,
        customerPhone: inApp ? (c?.phone || null) : (r.customerPhone || null),
        title: r.title,
        description: r.description,
        scopeSummary: r.scopeSummary,
        lineItems: toQuoteLines(r.lines),
        optionalChoices: r.optionalGroups,
        subtotal: r.totals.subtotal,
        taxAmount: r.totals.taxAmount,
        discountAmount: r.totals.discountAmount,
        planDiscount: r.discount,
        total: r.totals.total,
        terms: r.terms,
        expirationDate: r.expirationDate || null,
        publicToken: null,
        status: 'draft',
        sentAt: null,
        viewedAt: null,
        approvedAt: null,
        rejectedAt: null,
        approvedByName: null,
        approvedByEmail: null,
        approvalNote: null,
        rejectionReason: null,
        createdBy: firebaseUser.uid,
        createdAt: now,
        updatedAt: now,
        originalQuoteId: null,
        revisionNumber: 1,
        supersededByQuoteId: null,
        convertedToWorkOrderId: null,
        convertedToProjectId: null,
        convertedToInvoiceId: null,
        leadId: prefillLead?.id ?? null,
      };
      await setDoc(doc(db, 'quotes', quoteId), { id: quoteId, ...quote });
      if (prefillLead) {
        try {
          await syncLeadOnQuoteCreated(prefillLead, quoteId, r.totals.total, firebaseUser.uid);
        } catch {
          toast({ variant: 'destructive', title: 'Quote saved, but the CRM lead was not updated' });
        }
      }
      toast({ title: 'Quote created', description: `${quoteId} saved as draft.` });
      onSaved();
      onClose();
    } catch (e: any) {
      const desc = e?.code === 'permission-denied'
        ? 'Your account does not have permission to create quotes. Contact a super admin.'
        : e.message;
      toast({ variant: 'destructive', title: 'Failed', description: desc });
    } finally {
      setSaving(false);
    }
  };

  return (
    <PriceDocEditor open={open} onClose={onClose} kind="quote" initial={initial} externalOnly={inSalesPortal}
      title="New quote" saveLabel="Save as draft" saving={saving} onSave={handleSave} />
  );
}

/** Draft quotes waiting on (or sent back from) internal approval. */
function ApprovalBadge({ quote }: { quote: Quote }) {
  const a = quote.internalApproval;
  if (quote.status !== 'draft' || !a || a.status === 'approved') return null;
  return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide', a.status === 'pending' ? 'bg-accent-gold/15 text-accent-gold' : 'bg-brand-red/10 text-brand-red')}>{approvalLabel(a)}</span>;
}

// ── Quote Card ────────────────────────────────────────────────────────────────

function QuoteCard({ quote, onClick }: { quote: Quote; onClick: () => void }) {
  const statusDate = quoteStatusDate(quote);
  return (
    <button type="button" onClick={onClick}
      className="w-full rounded-xl border border-border-sub border-l-4 border-l-brand-blue bg-bg-secondary p-4 space-y-3 text-left hover:border-border-main hover:border-l-brand-blue transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-bold text-text-primary truncate">{quote.title}</p>
          <p className="text-[12px] text-text-muted">{quote.customerName || quote.customerCompany}</p>
        </div>
        <div className="flex flex-col items-end gap-1"><QuoteStatusBadge status={quote.status} /><ApprovalBadge quote={quote} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-muted">
        <span className="font-mono">{quote.quoteNumber}</span>
        <span className="font-bold text-text-primary">{fmtMoney(quote.total)}</span>
        {/* The date that explains the badge. Every tab showed the same three
            facts before, so Sent and Draft read identically — when it actually
            went out was only in the detail dialog. */}
        {statusDate && <span className="whitespace-nowrap">{statusDate.label} {statusDate.text}</span>}
        {showsExpiry(quote) && (
          <span className="flex items-center gap-1 whitespace-nowrap"><Clock size={12} />Expires {shortDate(quote.expirationDate)}</span>
        )}
      </div>
      {quote.lineItems.length > 0 && (
        <p className="text-[11px] text-text-muted">{quote.lineItems.length} line item{quote.lineItems.length !== 1 ? 's' : ''}</p>
      )}
    </button>
  );
}

function QuoteRow({ quote, onClick }: { quote: Quote; onClick: () => void }) {
  const statusDate = quoteStatusDate(quote);
  return (
    <button type="button" onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg border border-border-sub border-l-4 border-l-brand-blue bg-bg-secondary hover:border-border-main hover:border-l-brand-blue transition-colors text-left">
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-bold text-text-primary truncate">{quote.title}</p>
        <p className="text-[12px] text-text-muted truncate">
          <span className="font-mono">{quote.quoteNumber}</span> · {quote.customerName || quote.customerCompany}
        </p>
      </div>
      {statusDate && (
        <span className="hidden shrink-0 whitespace-nowrap text-[12px] text-text-muted sm:block">{statusDate.label} {statusDate.text}</span>
      )}
      {showsExpiry(quote) && (
        <span className="hidden md:flex items-center gap-1 text-[12px] text-text-muted shrink-0 whitespace-nowrap"><Clock size={12} />Expires {shortDate(quote.expirationDate)}</span>
      )}
      <span className="text-[12px] font-bold text-text-primary shrink-0">{fmtMoney(quote.total)}</span>
      <ApprovalBadge quote={quote} />
      <QuoteStatusBadge status={quote.status} />
    </button>
  );
}

// ── Quote Detail (pop-up, same as invoices) ───────────────────────────────────

function QuoteDetailDialog({
  quote,
  onClose,
  onUpdated,
  onCreateInvoice,
  onEdit,
}: {
  quote: Quote | null;
  onClose: () => void;
  onUpdated: () => void;
  /** Admin only — opens the invoice editor filled in from this quote. */
  onCreateInvoice?: (q: Quote) => void;
  onEdit: (q: Quote) => void;
}) {
  const { toast } = useToast();
  const paths = useCrmPaths();
  const { user } = useAuth();
  const [acting, setActing] = useState(false);
  // "Client approved" — approval taken by phone, email, signed PDF or in person.
  const [approving, setApproving] = useState(false);
  const [approveHow, setApproveHow] = useState('Phone');
  const [approveName, setApproveName] = useState('');
  const [approveNote, setApproveNote] = useState('');
  // Send step: pick who gets it (customer + anyone else), then send.
  const [sendTo, setSendTo] = useState<string[] | null>(null);
  // The client's contacts for this quote, and why the default was picked.
  const [sendOptions, setSendOptions] = useState<RecipientOption[]>([]);
  const [sendWhy, setSendWhy] = useState('');
  const [replyToMe, setReplyToMe] = useState(false);
  useEffect(() => { setApproving(false); setApproveNote(''); setApproveHow('Phone'); setApproveName(quote?.customerName || ''); }, [quote?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!quote) return null;

  // Internal approval (lib/approvals): approvers may send; anyone else once it's approved.
  const me = { id: user?.id || auth.currentUser?.uid || '', name: user?.name || auth.currentUser?.displayName || 'Office' };
  const approver = canApproveQuotes(user);
  const mayRelease = approver || isApproved(quote.internalApproval);
  const approvalAct = (fn: () => Promise<void>, done: string) => async () => {
    try { await fn(); toast({ title: done }); onUpdated(); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Could not update approval', description: e?.code === 'permission-denied' ? 'You don’t have permission for that.' : e.message }); throw e; }
  };

  const publicUrl = quote.publicToken
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/public/quote/${quote.publicToken}`
    : null;

  const act = async (updates: Partial<Quote> & Record<string, any>) => {
    setActing(true);
    try {
      await updateDoc(doc(db, 'quotes', quote.id), { ...updates, updatedAt: new Date().toISOString() });
      toast({ title: 'Quote updated' });
      onUpdated();
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setActing(false);
    }
  };

  const openSend = async () => {
    // Show something straight away, then let the server say who it goes to:
    // a quote goes to the buyer who asked for it, not accounts payable.
    setSendTo([quote.customerEmail || '']);
    setSendOptions([]); setSendWhy('');
    try {
      const t = await auth.currentUser?.getIdToken();
      const r = await fetch(`/api/quotes/send?quoteId=${encodeURIComponent(quote.id)}`, { headers: { Authorization: `Bearer ${t}` } });
      if (!r.ok) return;
      const d = await r.json();
      if (d.to) setSendTo([d.to]);
      setSendOptions(Array.isArray(d.options) ? d.options : []);
      setSendWhy(typeof d.why === 'string' ? d.why : '');
    } catch { /* keep the quote's own address */ }
  };
  // Deposit and payment terms come from the quote's terms section (edit the quote to change them).
  const depositSetting: QuoteDeposit | null = quote.deposit || null;
  const depositDue = depositAmountFor(Number(quote.total) || 0, depositSetting);
  const handleSend = async (recipients: string[] = []) => {
    const token = quote.customerType === 'external_customer' && !quote.publicToken ? genToken() : quote.publicToken;
    if (quote.status === 'draft' && !mayRelease) { toast({ variant: 'destructive', title: 'Needs approval first' }); return; }
    await act({
      status: 'sent', sentAt: new Date().toISOString(), publicToken: token,
      deposit: depositSetting, depositAmount: depositDue || null,
      // An approver sending their own (or an unapproved) quote approves it.
      ...(isApproved(quote.internalApproval) ? {} : { internalApproval: approvedNow(me, quote.internalApproval) }),
    });
    // Email it to the customer (billing email with your banner).
    try {
      const t = await auth.currentUser?.getIdToken();
      const r = await fetch('/api/quotes/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ quoteId: quote.id, to: recipients, replyToMe, pdf: await pdfAttachmentFor({ quote: { ...quote, deposit: depositSetting, depositAmount: depositDue || null } as Quote }) }) });
      const d = await r.json().catch(() => ({}));
      if (d.emailed) toast({ title: 'Quote sent', description: `Emailed to ${d.to}.` });
      else toast({ variant: r.ok ? undefined : 'destructive', title: 'Quote marked as sent', description: d.error || d.reason || 'It wasn’t emailed.' });
    } catch {
      toast({ variant: 'destructive', title: 'Quote marked as sent', description: 'Couldn’t email it — copy the link and send it by hand.' });
    }
  };

  const handleCopyLink = () => {
    if (publicUrl) {
      navigator.clipboard.writeText(publicUrl);
      toast({ title: 'Link copied', description: publicUrl });
    }
  };

  // Approved quote → its project (quotes are for projects; jobs go straight
  // from a request to dispatch). Creates the project for real.
  const handleConvertToProject = async () => {
    setActing(true);
    try {
      const projectId = await createProjectFromQuote(quote, auth.currentUser?.uid || '');
      toast({ title: 'Project created', description: `${projectId} — budget and hours from this quote. Staff it on the project page.` });
      onUpdated();
      window.location.href = paths.project(projectId) || `/admin/projects/${projectId}`;
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not create the project', description: e.message });
    } finally { setActing(false); }
  };

  return (
    <>
    <Dialog open={!!quote} onOpenChange={v => !v && onClose()}>
      <DialogContent className={cn('bg-bg-elevated border-2 sm:max-w-2xl max-h-[92vh] overflow-y-auto pt-7', DOC_BRAND.quote.frame)}>
        <DialogHeader className="pb-4 border-b border-border-sub text-left space-y-2">
          <DocKindHeader kind="quote">
            <span className="text-[11px] font-mono text-text-muted">{quote.quoteNumber}</span>
            <QuoteStatusBadge status={quote.status} />
          </DocKindHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <DialogTitle className="text-base font-semibold">{quote.title}</DialogTitle>
            <span className="text-base font-mono font-bold text-text-primary shrink-0">{fmtMoney(quote.total)}</span>
          </div>
          {canEditQuote(quote) ? (
            <Button size="sm" variant="outline" className="h-8 w-fit border-brand-blue/40 text-brand-blue hover:bg-brand-blue/5" onClick={() => onEdit(quote)}>
              <Edit3 size={13} className="mr-1.5" />Edit quote
            </Button>
          ) : quote.status === 'converted_to_invoice' ? (
            <p className="text-[11px] text-text-muted">Already invoiced — change the invoice instead.</p>
          ) : null}
        </DialogHeader>

        <div className="py-4 space-y-5">
          {/* Customer */}
          <div className="space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Customer</p>
            <p className="text-[13px] font-bold text-text-primary">{quote.customerName}</p>
            {quote.leadId && (
              <a href={paths.pipeline + `?lead=${quote.leadId}`} className="text-[12px] font-medium text-brand-red hover:underline">Open CRM lead →</a>
            )}
            {quote.customerCompany && <p className="text-[12px] text-text-secondary">{quote.customerCompany}</p>}
            {quote.customerEmail && (
              <p className="text-[11px] text-text-muted flex items-center gap-1"><Mail size={10} />{quote.customerEmail}</p>
            )}
            {quote.customerPhone && (
              <p className="text-[11px] text-text-muted flex items-center gap-1"><Phone size={10} />{quote.customerPhone}</p>
            )}
          </div>

          {/* Scope */}
          {quote.scopeSummary && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Scope</p>
              <p className="text-[12px] text-text-secondary leading-relaxed">{quote.scopeSummary}</p>
            </div>
          )}

          {/* Line items */}
          <div className="space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Line Items</p>
            <div className="rounded-lg border border-border-sub overflow-hidden">
              {quote.lineItems.map(item => (
                <div key={item.id} className="flex items-center justify-between px-3 py-2 border-b border-border-sub last:border-0">
                  <div className="min-w-0">
                    <p className="text-[12px] font-bold text-text-primary truncate">{item.name}</p>
                    <p className="text-[11px] text-text-muted">{item.quantity} × {fmtMoney(item.unitPrice)} · {item.category}</p>
                  </div>
                  <span className="text-[12px] font-bold text-text-primary shrink-0 ml-3">{fmtMoney(item.total)}</span>
                </div>
              ))}
              <div className="px-3 py-2 bg-bg-tertiary space-y-0.5">
                <div className="flex justify-between text-[11px] text-text-muted">
                  <span>Subtotal</span><span>{fmtMoney(quote.subtotal)}</span>
                </div>
                {(quote.discountAmount ?? 0) > 0 && (
                  <div className="flex justify-between text-[11px] text-text-green">
                    <span>{discountLineLabel((quote as Quote & { planDiscount?: PlanDiscount | null }).planDiscount)}</span>
                    <span>−{fmtMoney(quote.discountAmount ?? 0)}</span>
                  </div>
                )}
                {quote.taxAmount > 0 && (
                  <div className="flex justify-between text-[11px] text-text-muted">
                    <span>Tax</span><span>{fmtMoney(quote.taxAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-[12px] font-bold text-text-primary border-t border-border-sub pt-1 mt-1">
                  <span>Total</span><span>{fmtMoney(quote.total)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Optional choices */}
          {quote.optionalChoices.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Optional Add-Ons</p>
              {quote.optionalChoices.map(g => (
                <div key={g.id} className="rounded-lg border border-border-sub p-3 space-y-1.5">
                  <p className="text-[12px] font-bold text-text-primary">{g.title}</p>
                  {g.options.map(o => (
                    <div key={o.id} className="flex items-center justify-between text-[10px]">
                      <span className={cn(o.selected ? 'text-text-green font-bold' : 'text-text-muted')}>{o.label}</span>
                      <span className="text-text-primary">+{fmtMoney(o.priceAdjustment)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Approval info */}
          {quote.approvedAt && (
            <div className="rounded-lg bg-text-green/5 border border-text-green/20 p-3 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-text-green">Approved</p>
              <p className="text-[12px] text-text-primary">{quote.approvedByName} — {quote.approvedByEmail}</p>
              <p className="text-[10px] text-text-muted">{format(parseISO(quote.approvedAt), 'MMM d, yyyy h:mm a')}</p>
              {quote.approvalNote && <p className="text-[12px] text-text-secondary">"{quote.approvalNote}"</p>}
            </div>
          )}
          {quote.rejectionReason && (
            <div className="rounded-lg bg-brand-red/5 border border-brand-red/20 p-3 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-brand-red">Rejected</p>
              <p className="text-[12px] text-text-secondary">"{quote.rejectionReason}"</p>
            </div>
          )}

          {/* Public link */}
          {publicUrl && (
            <div className="rounded-lg border border-border-sub p-3 space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Approval Link</p>
              <p className="text-[11px] text-text-muted font-mono break-all">{publicUrl}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold flex-1" onClick={handleCopyLink}>
                  <Copy size={10} className="mr-1" /> Copy Link
                </Button>
                <a href={publicUrl} target="_blank" rel="noreferrer">
                  <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold">
                    <ExternalLink size={10} />
                  </Button>
                </a>
              </div>
            </div>
          )}

          {/* In-app client delivery note */}
          {quote.customerType === 'in_app_client' && quote.status !== 'draft' && (
            <div className="rounded-lg border border-border-sub p-3 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Client Delivery</p>
              <p className="text-[11px] text-text-muted leading-relaxed">
                This quote is visible to the client in their portal. No external link is required.
              </p>
            </div>
          )}

          {/* Actions */}
          <div className="border-t border-border-sub pt-4 space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Actions</p>
            {/* Email isn't set up on the server, so "Send" only marks it sent and
                makes the approval link — the PDF / link go out by hand. */}
            <p className="text-[11px] text-text-muted leading-relaxed">Email the PDF (or the approval link) to the customer yourself. If they approve by phone, email or a signed PDF, record it with <b>Client approved</b>.</p>
            {quote.status === 'draft' && (
              <ApprovalPanel kind="quote" approval={quote.internalApproval} canApprove={approver}
                approverLabel="a Super Admin, Payroll Admin or Project Manager"
                onRequest={approvalAct(() => requestQuoteApproval(quote, me), 'Sent for approval')}
                onApprove={approvalAct(() => approveQuote(quote, me), 'Quote approved')}
                onReturn={note => approvalAct(() => returnQuote(quote, me, note), 'Quote sent back')()} />
            )}
            {/* See it before it goes, without downloading a file each time. */}
            <QuotePreviewButton quote={quote} className="h-8 w-full" />
            {(mayRelease || quote.status !== 'draft') && <QuotePdfButton quote={quote} />}
            <div className="grid grid-cols-2 gap-2">
              {quote.status === 'draft' && (
                <>
                  {mayRelease && (
                    <Button size="sm" className="h-8 bg-brand-red hover:bg-brand-red/90 text-white col-span-2"
                      onClick={openSend} disabled={acting}>
                      <Send size={14} className="mr-1.5" />Send quote
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="h-8 border-brand-red/30 text-brand-red hover:bg-brand-red/5"
                    onClick={() => act({ status: 'archived' })} disabled={acting}>
                    <Archive size={14} className="mr-1.5" />Archive
                  </Button>
                </>
              )}
              {(quote.status === 'sent' || quote.status === 'viewed' || quote.status === 'changes_requested') && (
                <>
                  {!paths.inSalesPortal && (
                    <Button size="sm" className="h-8 col-span-2 bg-text-green hover:bg-text-green/90 text-white" onClick={() => setApproving(true)} disabled={acting}>
                      <CheckCircle2 size={14} className="mr-1.5" />Client approved
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="h-8 col-span-2"
                    onClick={openSend} disabled={acting}>
                    <RotateCcw size={14} className="mr-1.5" />Resend
                  </Button>
                  {publicUrl && (
                    <Button size="sm" variant="outline" className="h-8"
                      onClick={handleCopyLink} disabled={acting}>
                      <Copy size={14} className="mr-1.5" />Copy link
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="h-8 border-brand-red/30 text-brand-red hover:bg-brand-red/5"
                    onClick={() => act({ status: 'expired' })} disabled={acting}>
                    <Clock size={14} className="mr-1.5" />Mark expired
                  </Button>
                </>
              )}
              {/* A rejected or expired quote is still the work that was
                  priced. Reopening it beats retyping the whole thing, and
                  keeps the quote's own history rather than starting a
                  stranger beside it. */}
              {(quote.status === 'rejected' || quote.status === 'expired' || quote.status === 'archived') && mayRelease && (
                <Button size="sm" variant="outline" className="h-8 col-span-2 border-text-green/30 text-text-green hover:bg-text-green/5"
                  onClick={() => act({ status: 'draft' })} disabled={acting}>
                  <RotateCcw size={14} className="mr-1.5" />Reopen as draft
                </Button>
              )}
              {approving && (
                <div className="col-span-2 rounded-lg border border-text-green/40 bg-text-green/5 p-3 space-y-2">
                  <p className="text-[12px] font-semibold text-text-primary">Record the client's approval</p>
                  <div className="flex flex-wrap gap-1.5">
                    {['Phone', 'Email', 'Signed PDF', 'In person'].map(h => (
                      <button key={h} type="button" onClick={() => setApproveHow(h)}
                        className={cn('h-8 px-3 rounded-full border text-[12px]', approveHow === h ? 'border-text-green bg-text-green/10 text-text-green' : 'border-border-sub text-text-muted')}>{h}</button>
                    ))}
                  </div>
                  <Input value={approveName} onChange={e => setApproveName(e.target.value)} placeholder="Who approved (name)" className="h-8 text-[12px]" />
                  <Input value={approveNote} onChange={e => setApproveNote(e.target.value)} placeholder="Note (optional)" className="h-8 text-[12px]" />
                  <div className="flex gap-2 justify-end">
                    <Button size="sm" variant="outline" className="h-8" onClick={() => setApproving(false)}>Cancel</Button>
                    <Button size="sm" className="h-8 bg-text-green hover:bg-text-green/90 text-white" disabled={acting || !approveName.trim()} onClick={async () => {
                      const by = auth.currentUser?.displayName || 'Office';
                      await act({ status: 'approved', approvedAt: new Date().toISOString(), approvedByName: approveName.trim(), approvedByEmail: null,
                        approvalNote: `Approved by ${approveHow.toLowerCase()}${approveNote.trim() ? ` — ${approveNote.trim()}` : ''} (recorded by ${by})` });
                      if (Number(quote.depositAmount) > 0 && !quote.depositInvoiceId) {
                        try {
                          const t = await auth.currentUser?.getIdToken();
                          const r = await fetch('/api/quotes/deposit', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ quoteId: quote.id }) });
                          const d = await r.json().catch(() => ({}));
                          toast(r.ok ? { title: 'Deposit invoice sent', description: d.payLink ? 'Emailed with the QuickBooks pay link.' : 'Emailed (no QuickBooks pay link — check Integrations).' }
                            : { variant: 'destructive', title: 'Deposit invoice not made', description: d.error || 'Try again from the quote.' });
                        } catch { toast({ variant: 'destructive', title: 'Deposit invoice not made' }); }
                      }
                    }}>Save approval</Button>
                  </div>
                </div>
              )}
              {quote.status === 'approved' && (
                <>
{!paths.inSalesPortal && (
                  <Button size="sm" className="h-8 col-span-2 bg-brand-blue hover:bg-brand-blue/90 text-white"
                    onClick={handleConvertToProject} disabled={acting || (!!quote.convertedToProjectId && !quote.convertedToProjectId.startsWith('project-'))}>
                    <ArrowRight size={14} className="mr-1.5" />Convert to project
                  </Button>
                  )}
                  {onCreateInvoice && <Button size="sm" className="h-8 bg-brand-red hover:bg-brand-red/90 text-white col-span-2"
                    onClick={() => onCreateInvoice(quote)} disabled={acting || !!quote.convertedToInvoiceId}>
                    <ArrowRight size={14} className="mr-1.5" />Create invoice
                  </Button>}
                  <Button size="sm" variant="outline" className="h-8 col-span-2"
                    onClick={() => act({ status: 'archived' })} disabled={acting}>
                    <Archive size={14} className="mr-1.5" />Archive
                  </Button>
                </>
              )}
              {(quote.status === 'rejected' || quote.status === 'expired') && (
                <Button size="sm" variant="outline" className="h-8 col-span-2"
                  onClick={() => act({ status: 'archived' })} disabled={acting}>
                  <Archive size={14} className="mr-1.5" />Archive
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
      <Dialog open={!!sendTo} onOpenChange={v => !v && setSendTo(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="text-left"><DialogTitle>Send quote {quote.quoteNumber}</DialogTitle></DialogHeader>
          <p className="text-[12px] text-text-muted">Everyone below gets the quote email with the link to review and approve it.</p>
          <RecipientsField value={sendTo || ['']} onChange={setSendTo} disabled={acting} options={sendOptions} why={sendWhy} />
          <label className="flex items-start gap-2 text-[12px] text-text-secondary cursor-pointer">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--brand-red)]" checked={replyToMe} onChange={e => setReplyToMe(e.target.checked)} disabled={acting} />
            <span>Use my email{auth.currentUser?.email ? ` (${auth.currentUser.email})` : ''} as the reply-to, so the customer’s replies come to me</span>
          </label>
          <div className="rounded-lg border border-border-sub bg-bg-secondary p-3 text-[12px] text-text-secondary">
            <span className="font-semibold text-text-primary">Payment terms: </span>
            {paymentTermsText(quote.paymentTerms, depositSetting?.kind === 'percent' ? depositSetting.value : 0, depositDue, fmtMoney)}
            <span className="block mt-1 text-[11px] text-text-muted">Change these in the quote’s terms (Edit).</span>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendTo(null)} disabled={acting}>Cancel</Button>
            <Button onClick={async () => { const list = (sendTo || []).filter(x => x.trim()); setSendTo(null); await handleSend(list); }} disabled={acting || !recipientsValid(sendTo || [])}>
              <Send size={14} className="mr-1.5" /> Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Which tab a quote is listed under, mirroring how the lists below are
 * partitioned. Read from a status rather than by searching the tab lists,
 * because search and sales-owner filters can leave a quote out of all of them
 * while it still needs opening.
 */
const QUOTE_STATUS_TAB: Record<string, string> = {
  draft: 'draft',
  sent: 'sent',
  approved: 'approved',
  rejected: 'rejected', expired: 'rejected', archived: 'rejected', superseded: 'rejected',
};

// ── Main Quotes Page ──────────────────────────────────────────────────────────

export default function AdminQuotesPage() {
  const { toast } = useToast();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  // By id, so the open quote follows live edits.
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);
  const selectedQuote = quotes.find(q => q.id === selectedQuoteId) || null;
  const setSelectedQuote = (q: Quote | null) => setSelectedQuoteId(q?.id ?? null);
  // Editing an existing quote.
  const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
  const [savingQuote, setSavingQuote] = useState(false);
  const saveQuote = async (r: PriceDocResult) => {
    const q = editingQuote;
    if (!q) return;
    if (!r.title) { toast({ variant: 'destructive', title: 'Title required' }); return; }
    if (r.customerType === 'external_customer' && !r.customerEmail) { toast({ variant: 'destructive', title: 'Customer email required' }); return; }
    setSavingQuote(true);
    try {
      await saveQuoteEdits(q, r, undefined, { editorCanApprove: canApproveQuotes(authUser) });
      toast({ title: 'Quote updated', description: q.status === 'draft' ? `${q.quoteNumber} saved.` : `${q.quoteNumber} saved — the client sees the new version next time they open it.` });
      setEditingQuote(null);
    } catch (e: any) {
      const desc = e?.code === 'permission-denied' ? 'Your account can’t edit this quote (approved quotes are admin-only).' : e.message;
      toast({ variant: 'destructive', title: 'Could not save quote', description: desc });
    } finally {
      setSavingQuote(false);
    }
  };
  const [isNewOpen, setIsNewOpen] = useState(false);
  const inSalesPortal = useCrmPaths().inSalesPortal;
  // New → Invoice, or an approved quote being invoiced.
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceFromQuote, setInvoiceFromQuote] = useState<Quote | null>(null);
  const [savingInvoice, setSavingInvoice] = useState(false);
  const openInvoiceFromQuote = (q: Quote) => { setSelectedQuote(null); setInvoiceFromQuote(q); setInvoiceOpen(true); };
  const saveInvoice = async (r: PriceDocResult) => {
    setSavingInvoice(true);
    try {
      const q = invoiceFromQuote;
      const id = await saveInvoiceFromEditor(r, null, q ? { quoteId: q.id, paymentTerms: q.paymentTerms || null, ...(q.createdBy ? { createdBy: q.createdBy } : {}) } : {});
      if (q) await updateDoc(doc(db, 'quotes', q.id), { status: 'converted_to_invoice', convertedToInvoiceId: id, updatedAt: new Date().toISOString() });
      toast({ title: 'Invoice created', description: `Invoice ${newInvoiceNumber(r.invoiceNumber, id, r.issueDate)} saved${q ? ` from ${q.quoteNumber}` : ''}.` });
      setInvoiceOpen(false);
      setInvoiceFromQuote(null);
      setTab('invoices');
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not save invoice', description: e.message });
    } finally {
      setSavingInvoice(false);
    }
  };
  const [loading, setLoading] = useState(true);
  // ── Site walks: the walkthrough → admin approval → draft quote ──
  const { user: authUser, hasPermission } = useAuth();
  const salesOwner = salesOwnDocumentsOnly(authUser) ? authUser?.id : undefined;
  const canSendInvoices = hasPermission("admin.crm.send_invoice");
  const canCreateInvoices = hasPermission("admin.crm.create_invoice");
  const router = useRouter();
  const directory = useDirectory();
  const walkTechs = useMemo(() => directory.filter(isTech).sort((a, b) => (a.name || '').localeCompare(b.name || '')), [directory]);
  const { walks, loading: walksLoading } = useSiteWalks(!authUser ? { techId: null } : salesOwner ? { techId: salesOwner } : { all: true });
  const [walkReviewId, setWalkReviewId] = useState<string | null>(null);
  const walkReview = walks.find(w => w.id === walkReviewId) || null;
  // Walks open as their own page (they save as you go); submitted ones open for review here.
  const walkBase = inSalesPortal ? '/sales/site-walks' : '/admin/site-walks';
  const openWalk = (w: SiteWalk) => (['submitted', 'approved', 'archived'].includes(w.status) ? setWalkReviewId(w.id) : router.push(`${walkBase}/${w.id}`));
  const startWalk = () => router.push(`${walkBase}/new`);
  const walksWaiting = walks.filter(w => w.status === 'submitted').length;
  const [viewMode, setViewMode] = useViewMode('quotes');
  const [prefillLead, setPrefillLead] = useState<Lead | null>(null);
  const [tab, setTab] = useSessionState('admin/quotes:tab', 'draft');
  const [requestedReviewId, setRequestedReviewId] = useState<string | null>(null);
  const incomingReviews = useIncomingInvoiceReviews();
  const [search, setSearch] = useSessionState('admin/quotes:search', '');
  const [sortBy, setSortBy] = useSessionState('admin/quotes:sortBy', 'date');
  const [sortAsc, setSortAsc] = useSessionState('admin/quotes:sortAsc', false);

  /**
   * Follow ?tab= and ?review= from a link.
   *
   * Read through useSearchParams rather than window.location so this re-runs
   * when the bell pushes a new address while we are already on this page.
   * It matters most for an invoice alert (?tab=invoices&invoice=…): the
   * invoices panel only exists while that tab is active, so without the
   * switch the invoice it names never gets the chance to open.
   */
  const urlParams = useSearchParams();
  useEffect(() => {
    const reviewId = urlParams?.get('review');
    const wanted = urlParams?.get('tab');
    if (reviewId) setRequestedReviewId(reviewId);
    if (reviewId || wanted === 'reviews') setTab('reviews');
    else if (wanted === 'invoices') setTab('invoices');
    // An invoice alert names the invoice even if the tab was left off.
    else if (urlParams?.get(OPEN_PARAM.invoice)) setTab('invoices');
  }, [urlParams, setTab]);

  /**
   * ?quote=<id> opens that quote, from a notification about it.
   *
   * Also moves to the tab holding it: the dialog opens over whichever tab was
   * last used, so closing it would otherwise leave you on a list the quote
   * isn't in, looking like it had vanished.
   */
  useLinkedItem({
    param: OPEN_PARAM.quote,
    items: quotes,
    onOpen: quote => {
      setTab(QUOTE_STATUS_TAB[String(quote.status || '').toLowerCase()] || 'draft');
      setSelectedQuoteId(quote.id);
    },
    onMissing: () => toast({ variant: 'destructive', title: 'Quote not found', description: 'It may have been deleted.' }),
  });

  // /admin/quotes?leadId=… (from the CRM drawer) opens New Quote prefilled.
  useEffect(() => {
    const leadId = new URLSearchParams(window.location.search).get('leadId');
    if (!leadId) return;
    getDoc(doc(db, 'leads', leadId)).then(snap => {
      if (!snap.exists()) return;
      setPrefillLead({ ...snap.data(), id: snap.id } as Lead);
      setIsNewOpen(true);
    }).catch(() => {});
  }, []);

  // One-time cleanup: early site-walk quotes saved the internal margin on the
  // quote itself, which the client can read. Remove it wherever it's left.
  useEffect(() => {
    if (inSalesPortal) return;
    quotes.filter(q => (q as Quote & { estimate?: unknown }).estimate).forEach(q => {
      updateDoc(doc(db, 'quotes', q.id), { estimate: deleteField() }).catch(() => {});
    });
  }, [quotes, inSalesPortal]);

  // One-time: older quotes get the date + running number (11/05/26-007).
  useEffect(() => { if (!inSalesPortal && quotes.length) renumberQuotes(quotes); }, [quotes, inSalesPortal]);

  useEffect(() => {
    if (!authUser?.id) return;
    setQuotes([]);
    setLoading(true);
    const u1 = onSalesDocumentSnapshot('quotes', salesOwner, snap => {
      setQuotes(snap.docs.map(d => ({ ...d.data(), id: d.id } as Quote)));
      setLoading(false);
    }, () => setLoading(false));

    return () => { u1(); };
  }, [authUser?.id, salesOwner]);

  // Search + sort apply to every tab; tab counts follow the search.
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = q ? quotes.filter(x => [x.title, x.quoteNumber, x.customerName, x.customerCompany, x.customerEmail]
      .some(v => (v || '').toLowerCase().includes(q))) : quotes;
    const when = (x: Quote) => new Date(x.createdAt || 0).getTime() || 0;
    const exp = (x: Quote) => (x.expirationDate ? parseLocalDate(x.expirationDate)?.getTime() : undefined) ?? Number.MAX_SAFE_INTEGER;
    const who = (x: Quote) => (x.customerCompany || x.customerName || '').toLowerCase();
    return [...rows].sort((a, b) => {
      switch (sortBy) {
        case 'total': return (b.total || 0) - (a.total || 0);
        case 'customer': return who(a).localeCompare(who(b)) || when(b) - when(a);
        case 'expires': return exp(a) - exp(b);
        default: return sortAsc ? when(a) - when(b) : when(b) - when(a);
      }
    });
  }, [quotes, search, sortBy, sortAsc]);

  // Waiting on approval first, so approvers see them at the top of Draft.
  const draft     = shown.filter(q => q.status === 'draft').sort((a, b) => Number(b.internalApproval?.status === 'pending') - Number(a.internalApproval?.status === 'pending'));
  const awaitingApproval = quotes.filter(q => q.status === 'draft' && q.internalApproval?.status === 'pending');
  const sent      = shown.filter(q => q.status === 'sent' || q.status === 'viewed' || q.status === 'changes_requested');
  const approved  = shown.filter(q => q.status === 'approved' || q.status === 'converted_to_work_order' || q.status === 'converted_to_project' || q.status === 'converted_to_invoice');
  const rejected  = shown.filter(q => q.status === 'rejected' || q.status === 'expired' || q.status === 'archived' || q.status === 'superseded');

  function TabCount({ n }: { n: number }) {
    if (!n) return null;
    return (
      <span className="tab-badge">
        {n}
      </span>
    );
  }

  const grid = (items: Quote[], key: string) => (
    loading ? <LoadingState label="Loading quotes…" /> :
    <QuoteList items={items} viewMode={viewMode} onSelect={setSelectedQuote} storageKey={`quotes-${key}`}
      resetKeys={[search, sortBy, sortAsc]} searching={!!search.trim()} onClearSearch={() => setSearch('')} />
  );

  const tabRows: Record<string, Quote[]> = { draft, sent, approved, rejected };
  const exportCsv = () => {
    const rows = tabRows[tab] || [];
    downloadCsv(`quotes_${tab}`, ['Quote #', 'Title', 'Customer', 'Company', 'Email', 'Status', 'Subtotal', 'Tax', 'Total', 'Created', 'Sent', 'Expires', 'Quote ID'],
      rows.map(q => [q.quoteNumber, q.title, q.customerName, q.customerCompany, q.customerEmail, QUOTE_LABEL[q.status] || statusLabel(q.status),
        q.subtotal?.toFixed(2), q.taxAmount?.toFixed(2), q.total?.toFixed(2),
        q.createdAt ? format(new Date(q.createdAt), 'MM/dd/yyyy') : '', q.sentAt ? format(new Date(q.sentAt), 'MM/dd/yyyy') : '', q.expirationDate || '', q.id]));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sales"
        icon={FileSearch}
        title={inSalesPortal ? 'Quotes' : 'Quotes & Invoices'}
        subtitle={inSalesPortal ? 'Create, send and track quotes until the client approves them.' : 'Create, send and track quotes, then bill clients with invoices.'}
        actions={<>
          <ViewToggle value={viewMode} onChange={setViewMode} />
          {inSalesPortal ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button className="bg-brand-red hover:bg-brand-red/90 text-white h-9"><Plus size={14} className="mr-1.5" />New</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setTimeout(() => startWalk(), 0)}><ClipboardCheck size={13} className="mr-2" />Site walk</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTimeout(() => setIsNewOpen(true), 0)}><FileSearch size={13} className="mr-2" />Quote</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button className="bg-brand-red hover:bg-brand-red/90 text-white h-9"><Plus size={14} className="mr-1.5" />New</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setTimeout(() => startWalk(), 0)}><ClipboardCheck size={13} className="mr-2" />Site walk</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTimeout(() => setIsNewOpen(true), 0)}><FileSearch size={13} className="mr-2" />Quote</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTimeout(() => { setInvoiceFromQuote(null); setInvoiceOpen(true); }, 0)}><FileText size={13} className="mr-2" />Invoice</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>}
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchField className="flex-1 min-w-[220px]" value={search} onChange={setSearch}
          placeholder={tab === 'reviews' ? 'Search shared invoices…' : tab === 'invoices' ? 'Search invoice title, job, #, or client…' : 'Search title, quote #, customer, email…'} />
        <SortControl value={sortBy} onChange={setSortBy} options={QUOTE_SORTS} dateAsc={sortAsc} onToggleDirection={() => setSortAsc(v => !v)} />
        <Button variant="outline" className="h-11 sm:h-9" onClick={exportCsv} disabled={!(tabRows[tab] || []).length}>
          <Download size={14} className="mr-1.5" /> Export CSV
        </Button>
      </div>

      {canApproveQuotes(authUser) && awaitingApproval.length > 0 && (
        <button type="button" onClick={() => { setTab('draft'); setSearch(''); }}
          className="mb-3 w-full flex items-center gap-2 rounded-lg border border-accent-gold/40 bg-accent-gold/5 px-3 py-2.5 text-left text-[13px] hover:bg-accent-gold/10">
          <Clock size={14} className="text-accent-gold shrink-0" />
          <span className="flex-1"><b>{awaitingApproval.length}</b> quote{awaitingApproval.length === 1 ? '' : 's'} awaiting your approval: {awaitingApproval.slice(0, 3).map(q => q.quoteNumber).join(', ')}{awaitingApproval.length > 3 ? '…' : ''}</span>
          <span className="text-accent-gold font-semibold">Review in Draft →</span>
        </button>
      )}

      <Tabs value={tab} onValueChange={setTab} className="w-full">
        <TabsList className="tabs flex-wrap h-auto gap-1 p-1 mb-4">
          <TabsTrigger value="walks" className="tab">Site walks<TabCount n={walksWaiting} /></TabsTrigger>
          <TabsTrigger value="draft" className="tab">Draft<TabCount n={draft.length} /></TabsTrigger>
          <TabsTrigger value="sent" className="tab">Sent<TabCount n={sent.length} /></TabsTrigger>
          <TabsTrigger value="approved" className="tab">Approved<TabCount n={approved.length} /></TabsTrigger>
          <TabsTrigger value="rejected" className="tab">Rejected / expired<TabCount n={rejected.length} /></TabsTrigger>
          {(!inSalesPortal || canSendInvoices || canCreateInvoices) && <TabsTrigger value="invoices" className="tab">Invoices</TabsTrigger>}
          <TabsTrigger value="reviews" className="tab">Shared for review<TabCount n={incomingReviews.items.length} /></TabsTrigger>
        </TabsList>

        <TabsContent value="walks" className="mt-0">
          <SiteWalkList walks={walks} loading={walksLoading} onOpen={openWalk} techs={salesOwner ? undefined : walkTechs} search={search} viewMode={viewMode}
            canDelete={w => !salesOwner || (w.createdBy === salesOwner && w.status === 'draft')}
            onDelete={async w => {
              if (!confirm(`Delete the site walk${w.customerCompany ? ` for ${w.customerCompany}` : ''}? This can't be undone.`)) return;
              try { await deleteSiteWalk(w.id); toast({ title: 'Site walk deleted' }); }
              catch (e: any) { toast({ variant: 'destructive', title: 'Could not delete', description: e.message }); }
            }} />
        </TabsContent>
        <TabsContent value="draft" className="mt-0">{grid(draft, '0')}</TabsContent>
        <TabsContent value="sent" className="mt-0">{grid(sent, '1')}</TabsContent>
        <TabsContent value="approved" className="mt-0">{grid(approved, '2')}</TabsContent>
        <TabsContent value="rejected" className="mt-0">{grid(rejected, '3')}</TabsContent>
        <TabsContent value="invoices" className="mt-0">{inSalesPortal
          ? ((canSendInvoices || canCreateInvoices) && <SalesInvoicesPanel search={search} canSend={canSendInvoices} canCreate={canCreateInvoices} viewMode={viewMode} />)
          : <InvoicesPanel search={search} onResetSearch={() => setSearch('')} hideNewButton viewMode={viewMode} />}</TabsContent>
        <TabsContent value="reviews" className="mt-0">
          <InvoiceReviewInbox search={search} incoming={incomingReviews} requestedId={requestedReviewId} onCloseRequest={() => {
            setRequestedReviewId(null);
            const url = new URL(window.location.href);
            url.searchParams.delete('review');
            window.history.replaceState(null, '', url);
          }} />
        </TabsContent>
      </Tabs>

      <NewQuoteDialog
        open={isNewOpen}
        onClose={() => {
          setIsNewOpen(false);
          if (prefillLead) { setPrefillLead(null); window.history.replaceState(null, '', window.location.pathname); }
        }}
        onSaved={() => {}}
        prefillLead={prefillLead}
      />

      <SiteWalkReview walk={walkReview} onClose={() => setWalkReviewId(null)}
        onQuoteCreated={id => { setTab('draft'); setSelectedQuoteId(id); }} />

      <QuoteDetailDialog
        quote={selectedQuote}
        onClose={() => setSelectedQuote(null)}
        onUpdated={() => setSelectedQuote(null)}
        onCreateInvoice={inSalesPortal ? undefined : openInvoiceFromQuote}
        onEdit={setEditingQuote}
      />

      <PriceDocEditor
        open={!!editingQuote}
        onClose={() => setEditingQuote(null)}
        kind="quote"
        initial={editingQuote ? quoteToEditor(editingQuote) : undefined}
        initialDiscount={editingQuote ? quoteDiscount(editingQuote) : undefined}
        externalOnly={inSalesPortal}
        title={editingQuote ? `Edit quote ${editingQuote.quoteNumber}` : 'Edit quote'}
        headerExtra={editingQuote ? <QuoteStatusBadge status={editingQuote.status} /> : undefined}
        saveLabel="Save changes"
        saving={savingQuote}
        onSave={saveQuote}
      />

      <PriceDocEditor
        open={invoiceOpen}
        onClose={() => { setInvoiceOpen(false); setInvoiceFromQuote(null); }}
        kind="invoice"
        draftOnly={!canApproveInvoices(authUser)}
        initial={invoiceFromQuote ? {
          title: invoiceFromQuote.title,
          customerType: invoiceFromQuote.customerType,
          clientId: invoiceFromQuote.clientId || '',
          customerName: invoiceFromQuote.customerName,
          customerCompany: invoiceFromQuote.customerCompany || '',
          customerEmail: invoiceFromQuote.customerEmail,
          customerPhone: invoiceFromQuote.customerPhone || '',
          terms: invoiceFromQuote.terms,
          dueDate: new Date(Date.now() + paymentTermsDays(invoiceFromQuote.paymentTerms) * 86400000).toISOString().slice(0, 10),
          // A deposit billed on approval comes off the final invoice.
          lines: [...fromQuoteLines(invoiceFromQuote.lineItems), ...selectedAddOnLines(invoiceFromQuote),
            ...(invoiceFromQuote.depositInvoiceId && Number(invoiceFromQuote.depositAmount) > 0 ? [depositCreditLine(Number(invoiceFromQuote.depositAmount), invoiceFromQuote.depositInvoiceNumber)] : [])],
        } : undefined}
        initialDiscount={invoiceFromQuote ? ((invoiceFromQuote as Quote & { planDiscount?: PlanDiscount | null }).planDiscount ?? null) : undefined}
        title={invoiceFromQuote ? `Invoice from ${invoiceFromQuote.quoteNumber}` : 'New invoice'}
        saveLabel="Save invoice"
        saving={savingInvoice}
        onSave={saveInvoice}
      />
    </div>
  );
}

/** One section of quotes, paged (25/50/100) so a busy pipeline doesn't render every quote. */
function QuoteList({ items, viewMode, onSelect, storageKey, resetKeys, searching, onClearSearch }: {
  items: Quote[];
  viewMode: string;
  onSelect: (q: Quote) => void;
  storageKey: string;
  resetKeys: unknown[];
  searching: boolean;
  onClearSearch: () => void;
}) {
  const pager = usePaged(items, PAGE_SIZES_LARGE, storageKey, resetKeys);
  if (items.length === 0) {
    return searching ? (
      <EmptyState icon={FileSearch} title="No quotes match this search"
        action={<Button size="sm" variant="outline" onClick={onClearSearch}>Clear search</Button>} />
    ) : (
      <EmptyState icon={FileSearch} title="No quotes here yet" description="Quotes move between these tabs as you send them and clients respond." />
    );
  }
  return (
    <>
      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {pager.items.map(q => <QuoteCard key={q.id} quote={q} onClick={() => onSelect(q)} />)}
        </div>
      ) : (
        <div className="space-y-1">
          {pager.items.map(q => <QuoteRow key={q.id} quote={q} onClick={() => onSelect(q)} />)}
        </div>
      )}
      <ListPager pager={pager} noun="quotes" />
    </>
  );
}
