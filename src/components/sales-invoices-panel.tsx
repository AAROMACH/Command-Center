'use client';

import { salesOwnDocumentsOnly } from '@/lib/sales-document-access';
import { onSalesDocumentSnapshot } from '@/lib/sales-document-snapshot';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRecordLink } from '@/hooks/use-record-link';
import { FileText, Pencil, Plus, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import { BillJobsDialog } from '@/components/job-invoice';
import { PriceDocEditor, type PriceDocResult } from '@/components/price-doc-editor';
import { invoiceToEditor, saveInvoiceFromEditor } from '@/lib/invoice-actions';
import { newInvoiceNumber } from '@/lib/doc-number';
import { invoiceMatchesSearch, invoiceTitle } from '@/lib/invoice-title';
import { EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { InvoicePdfButton } from '@/components/invoice-pdf-button';
import { SendInvoiceButton } from '@/components/send-invoice-button';
import { RequestInvoiceReview } from '@/components/request-invoice-review';
import { numberSortKey } from '@/lib/doc-number';
import { shortDate } from '@/lib/doc-list-info';
import { InvoiceAgingBadge } from '@/components/invoice-aging-badge';
import { cn } from '@/lib/utils';
import type { ViewMode } from '@/components/view-toggle';
import type { Invoice } from '@/lib/types';

const money = (n: number) => `$${(Number(n) || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

/**
 * Sales portal → Invoices, for Sales people with the "Send invoices"
 * permission (admin.crm.send_invoice): send or resend invoices the office has
 * approved, and download the PDF. No editing, approving or payments.
 */
export function SalesInvoicesPanel({ search = '', canCreate = false, canSend = false, viewMode = 'list' }: {
  search?: string;
  /** Follows the host page's card/list toggle. */
  viewMode?: ViewMode;
  /** "Create invoices" (admin.crm.create_invoice): new invoice, bill completed jobs, edit/submit own drafts. */
  canCreate?: boolean;
  /** "Send invoices" (admin.crm.send_invoice): send approved invoices. */
  canSend?: boolean;
}) {
  const { user } = useAuth();
  const salesOwner = salesOwnDocumentsOnly(user) ? user?.id : undefined;
  const { toast } = useToast();
  const [editing, setEditing] = useState<Invoice | 'new' | null>(null);
  const [billOpen, setBillOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const mine = (i: Invoice) => !!user?.id && i.createdBy === user.id;
  const save = async (r: PriceDocResult) => {
    setSaving(true);
    try {
      const existing = editing && editing !== 'new' ? editing : null;
      const id = await saveInvoiceFromEditor(r, existing, existing ? {} : { createdBy: user?.id || '' }, { editorCanApprove: false });
      toast({ title: existing ? 'Invoice updated' : 'Invoice drafted', description: existing ? undefined : `${newInvoiceNumber(r.invoiceNumber, id, r.issueDate)} — submit it for approval when it's ready.` });
      setEditing(null);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not save invoice', description: e?.code === 'permission-denied' ? 'You can only change your own draft invoices.' : e.message });
    } finally { setSaving(false); }
  };
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!user?.id) return;
    setInvoices([]); setLoading(true); setError('');
    return onSalesDocumentSnapshot('invoices', salesOwner,
      snap => { setInvoices(snap.docs.map(d => ({ ...d.data(), id: d.id } as Invoice))); setLoading(false); },
      error => { setLoading(false); setError(error.code === 'permission-denied' ? 'Your account can’t read invoices.' : error.message); });
  }, [user?.id, salesOwner]);

  // An alert about one invoice: mark it and bring it into view.
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const openLinked = useCallback((i: Invoice) => {
    setLinkedId(i.id);
    setTimeout(() => document.getElementById(`invoice-${i.id}`)?.scrollIntoView({ block: 'center' }), 100);
  }, []);
  const linkUnavailable = useCallback(() => toast({ title: 'Invoice unavailable', description: 'This invoice is no longer available to your account.' }), [toast]);
  useRecordLink('invoice', invoices, !loading, openLinked, linkUnavailable);

  const rows = useMemo(() => {
    return invoices
      .filter(i => i.status !== 'void' && i.status !== 'paid')
      .filter(i => invoiceMatchesSearch(i, search))
      .sort((a, b) => numberSortKey(b.invoiceNumber, b.id) - numberSortKey(a.invoiceNumber, a.id));
  }, [invoices, search]);

  const toolbar = canCreate && (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" className="h-9" onClick={() => setEditing('new')}><Plus size={14} className="mr-1.5" /> New invoice</Button>
      <Button size="sm" variant="outline" className="h-9" onClick={() => setBillOpen(true)}><Receipt size={14} className="mr-1.5" /> Batch invoice</Button>
    </div>
  );
  const dialogs = canCreate && (
    <>
      <PriceDocEditor open={!!editing} onClose={() => setEditing(null)} kind="invoice" draftOnly
        initial={editing && editing !== 'new' ? invoiceToEditor(editing) : undefined}
        initialDiscount={editing && editing !== 'new' ? editing.planDiscount ?? null : undefined}
        title={editing && editing !== 'new' ? `Edit invoice ${editing.invoiceNumber}` : 'New invoice'}
        saveLabel="Save draft" saving={saving} onSave={save} />
      <BillJobsDialog open={billOpen} onClose={() => setBillOpen(false)} salesMode />
    </>
  );

  if (error) return <p className="rounded-lg border border-brand-red/30 bg-brand-red/5 px-3 py-2 text-[13px] text-brand-red">{error}</p>;
  if (loading) return <p className="text-[13px] text-text-muted">Loading…</p>;
  if (!rows.length) return (
    <div className="space-y-3">
      {toolbar}
      <EmptyState icon={FileText} title="No open invoices" description={canCreate ? 'Create a single invoice or a batch invoice.' : 'Invoices the office approves show up here to send.'} />
      {dialogs}
    </div>
  );
  return (
    <div className="space-y-2">
      {toolbar}
      <p className="text-[12px] text-text-muted">Open invoices.{canSend ? ' Send the approved ones to the client;' : ''} drafts go to a Super or Payroll Admin for approval{canCreate ? ' — submit yours when it’s ready' : ''}.</p>
      <div className={cn('grid gap-2', viewMode === 'grid' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1')}>
      {rows.map(i => {
        const mayAct = canSend || (canCreate && mine(i) && i.status === 'draft' && i.approval?.status !== 'approved');
        return (
        <div key={i.id} id={`invoice-${i.id}`} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border-sub border-l-4 border-l-text-green bg-bg-secondary px-4 py-2.5', i.id === linkedId && 'ring-2 ring-accent-gold')}>
          <div className="min-w-0 flex-1 basis-[200px]">
            <p className="text-[13px] font-semibold text-text-primary truncate">{invoiceTitle(i) || 'Untitled invoice'}</p>
            {/* Issued as well as due: "due the 15th" means nothing without
                knowing when the clock started. */}
            <p className="text-[12px] text-text-muted truncate">
              <span className="font-mono">{i.invoiceNumber}</span>
              {i.clientName ? ` · ${i.clientName}` : ''}
              {shortDate(i.issueDate) ? ` · issued ${shortDate(i.issueDate)}` : ''}
              {shortDate(i.dueDate) ? ` · due ${shortDate(i.dueDate)}` : ''}
            </p>
          </div>
          <span className="font-mono text-[13px] font-bold">{money(i.total)}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <StatusBadge kind="invoice" value={i.status} />
            <InvoiceAgingBadge invoice={i} />
          </div>
          {/* Fixed columns, so each action sits in the same place down the
              list however long its label happens to be. The columns are wider
              than a phone, so they scroll rather than squash — the alignment
              is the point. Approval-review and Send are never the same
              invoice, so one of those two is always blank. */}
          <div className="-mx-1 max-w-full overflow-x-auto px-1">
          <div className="grid w-fit grid-cols-[78px_34px_150px_94px_34px] items-center gap-1.5">
            <div>
              {canCreate && mine(i) && i.status === 'draft' && i.approval?.status !== 'approved' && (
                <Button size="sm" variant="outline" className="h-8 w-full px-2 text-[12px]" onClick={() => setEditing(i)}>
                  <Pencil size={13} className="mr-1 shrink-0" /> Edit
                </Button>
              )}
            </div>
            {/* Ask a colleague to look it over — not the approval step. */}
            <RequestInvoiceReview invoice={i} className="h-8 w-full" />
            <div>{mayAct && <SendInvoiceButton invoice={i} slot="review" salesMode salesCanSubmit={canCreate && mine(i)} className="h-8 w-full px-2 text-[12px]" />}</div>
            <div>{mayAct && <SendInvoiceButton invoice={i} slot="send" salesMode salesCanSubmit={canCreate && mine(i)} className="h-8 w-full px-2 text-[12px]" />}</div>
            <InvoicePdfButton invoice={i} label={null} className="h-8 w-full px-0" />
          </div>
          </div>
        </div>
        );
      })}
      </div>
      {dialogs}
    </div>
  );
}
