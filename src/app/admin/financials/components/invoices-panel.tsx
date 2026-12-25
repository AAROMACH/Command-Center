'use client';
import { Suspense } from 'react';
import { useRecordLink } from '@/hooks/use-record-link';
import { InvoicePdfButton } from '@/components/invoice-pdf-button';
import { InvoicePreviewButton } from '@/components/doc-preview-button';
import { numberSortKey } from '@/lib/doc-number';
import { renumberDraftInvoices } from '@/lib/doc-number-actions';
import { SendInvoiceButton } from '@/components/send-invoice-button';
import { onSalesDocumentSnapshot } from '@/lib/sales-document-snapshot';
import { salesOwnDocumentsOnly } from '@/lib/sales-document-access';
import { RequestInvoiceReview } from '@/components/request-invoice-review';

import { useState, useMemo, useEffect } from 'react';
import { usePaged, ListPager, PAGE_SIZES_LARGE } from '@/components/list-pager';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Download, FileText, Plus, RotateCcw, X } from "lucide-react";
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from '@/hooks/use-toast';
import type { Invoice } from '@/lib/types';
import { PriceDocEditor, type PriceDocResult } from '@/components/price-doc-editor';
import { deleteInvoice, invoiceToEditor, saveInvoiceFromEditor, splitJobToOwnInvoice } from '@/lib/invoice-actions';
import { useAuth } from '@/contexts/auth-context';
import { cn } from '@/lib/utils';
import { approvalLabel, canApproveInvoices, isApproved } from '@/lib/approvals';
import { isSuperAdmin } from '@/lib/permissions';
import { BillJobsDialog } from '@/components/job-invoice';
import { parseLocalDate } from '@/lib/jobs';
import { EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { SortControl } from '@/components/list-toolbar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { downloadCsv } from '@/app/admin/reports/components/history-tabs';
import { invoiceBalance } from '@/lib/invoice-balance';
import { invoiceMatchesSearch, invoiceTitle } from '@/lib/invoice-title';
import { statusLabel, statusTone, TONE_BORDER, TONE_TEXT } from '@/lib/status-styles';
import { shortDate } from '@/lib/doc-list-info';
import {
    AGING_LABEL, AGING_SHORT, AGING_TONE, agingSummary, invoiceAging, presentBuckets,
    type AgingBucket, type AgingSummary,
} from '@/lib/invoice-aging';
import { InvoiceAgingBadge } from '@/components/invoice-aging-badge';
import type { ViewMode } from '@/components/view-toggle';
import { askConfirm } from '@/lib/ask';
import { cents } from '@/lib/display-money';

/**
 * Preview · Download · Review · Send, in four fixed columns so they sit in the
 * same four places on every row and card. Laid out by flex before, the column
 * shifted from row to row because "Resend" is shorter than "Send invoice", and
 * the eye had to find each button again. An empty slot stays empty rather than
 * closing up — review and send are never the same invoice, so one of those two
 * columns is always blank.
 */
function InvoiceActions({ invoice, onRestore }: { invoice: Invoice; onRestore: (i: Invoice) => void }) {
    return (
        <div className="grid w-fit grid-cols-[32px_32px_32px_150px_94px] items-center gap-1.5">
            <InvoicePreviewButton invoice={invoice} className="h-7 w-full" />
            {/* Ask a colleague to look it over — not the approval step. */}
            <RequestInvoiceReview invoice={invoice} className="h-7 w-full" />
            <InvoicePdfButton invoice={invoice} label={null} className="h-7 w-full px-0" />
            <SendInvoiceButton invoice={invoice} slot="review" className="h-7 w-full px-2 text-[12px]" />
            <div>
                {/* A voided invoice has no send or review step. Reopening it beats
                    rebuilding the whole thing line by line, so it takes that slot. */}
                {invoice.status === 'void' ? (
                    <Button size="sm" variant="outline"
                        className="h-7 w-full px-2 text-[12px] border-text-green/30 text-text-green hover:bg-text-green/5"
                        onClick={() => onRestore(invoice)}>
                        <RotateCcw size={13} className="mr-1.5 shrink-0" />Reopen
                    </Button>
                ) : invoice.status !== 'paid' ? (
                    <SendInvoiceButton invoice={invoice} slot="send" className="h-7 w-full px-2 text-[12px]" />
                ) : null}
            </div>
        </div>
    );
}

/** The draft-approval chip that rides alongside the status badge. */
function ApprovalChip({ invoice }: { invoice: Invoice }) {
    if (invoice.status !== 'draft' || !invoice.approval || invoice.approval.status === 'approved') return null;
    return (
        <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap',
            invoice.approval.status === 'pending' ? 'bg-accent-gold/15 text-accent-gold' : 'bg-brand-red/10 text-brand-red')}
            title={invoice.approval.note || undefined}>{approvalLabel(invoice.approval)}</span>
    );
}

/** Card view — the same facts the table row carries, including both dates. */
function InvoiceCard({ invoice, onOpen, onRestore }: {
    invoice: Invoice; onOpen: () => void; onRestore: (i: Invoice) => void;
}) {
    const tone = statusTone('invoice', invoice.status);
    return (
        <div className={cn('rounded-xl border border-border-sub border-l-4 bg-bg-secondary hover:border-border-main transition-colors', TONE_BORDER[tone])}>
            <button type="button" onClick={onOpen} className="w-full space-y-2 p-4 text-left">
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-text-primary">{invoiceTitle(invoice) || 'Untitled invoice'}</p>
                        <p className="truncate text-[12px] text-text-muted">{invoice.clientName}</p>
                        <p className={cn('font-mono text-[12px] font-bold', TONE_TEXT[tone])}>{invoice.invoiceNumber}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusBadge kind="invoice" value={invoice.status} className="h-6 px-2.5 text-[11px]" />
                        <InvoiceAgingBadge invoice={invoice} />
                        <ApprovalChip invoice={invoice} />
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-muted">
                    <span className="font-mono text-[13px] font-bold text-text-primary tabular-nums">
                        ${cents(Number(invoice.total) || 0)}
                        {invoice.status === 'partial' && (
                            <span className="ml-1.5 font-semibold text-accent-gold">${cents(invoiceBalance(invoice))} left</span>
                        )}
                    </span>
                    {shortDate(invoice.issueDate) && <span>Issued {shortDate(invoice.issueDate)}</span>}
                    {shortDate(invoice.dueDate) && <span>Due {shortDate(invoice.dueDate)}</span>}
                </div>
            </button>
            <div className="overflow-x-auto px-4 pb-3" onClick={e => e.stopPropagation()}>
                <InvoiceActions invoice={invoice} onRestore={onRestore} />
            </div>
        </div>
    );
}

/**
 * What is outstanding, split by how late it is — the first thing anyone
 * chasing money needs, and a filter for the list below it.
 *
 * Only bands that have invoices in them are shown: six chips of mostly zeroes
 * read as a form to fill in rather than a picture of the debt.
 */
function AgingStrip({ summary, active, onPick }: {
    summary: AgingSummary;
    active: AgingBucket | null;
    onPick: (b: AgingBucket | null) => void;
}) {
    const present = presentBuckets(summary);
    if (!present.length && !summary.undated) return null;
    const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return (
        <div className="space-y-2 rounded-xl border border-border-sub bg-bg-secondary p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">Outstanding by age</p>
                <p className="text-[12px] text-text-muted">
                    <span className="font-mono font-bold tabular-nums text-text-primary">{usd(summary.totalOpen)}</span> open
                    {summary.totalLate > 0 && <>
                        {' · '}
                        <span className={cn('font-mono font-bold tabular-nums', TONE_TEXT.problem)}>{usd(summary.totalLate)}</span> late
                    </>}
                    {summary.undated > 0 && <span className="text-text-muted"> · {summary.undated} with no due date</span>}
                </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
                {present.map(b => {
                    const { count, amount } = summary.byBucket[b];
                    const on = active === b;
                    return (
                        <button
                            key={b}
                            type="button"
                            // Clicking the active band clears it, so the strip
                            // is its own way back to the full list.
                            onClick={() => onPick(on ? null : b)}
                            aria-pressed={on}
                            className={cn('rounded-lg border px-2.5 py-1.5 text-left transition-colors',
                                on ? 'border-brand-red bg-brand-red/10' : 'border-border-sub bg-bg-primary hover:border-border-main')}
                        >
                            <span className={cn('block text-[10px] font-bold uppercase tracking-wide', TONE_TEXT[AGING_TONE[b]])}>
                                {AGING_SHORT[b]}
                            </span>
                            <span className="block font-mono text-[13px] font-bold tabular-nums text-text-primary">{usd(amount)}</span>
                            <span className="block text-[10px] text-text-muted">{count} invoice{count === 1 ? '' : 's'}</span>
                        </button>
                    );
                })}
                {active && (
                    <button type="button" onClick={() => onPick(null)}
                        className="self-stretch rounded-lg border border-border-sub px-2.5 text-[11px] text-text-muted hover:border-border-main hover:text-text-primary">
                        Show all
                    </button>
                )}
            </div>
        </div>
    );
}

const INVOICE_SORTS = [
    { value: 'date', label: 'Due date' },
    { value: 'issued', label: 'Issue date' },
    { value: 'total', label: 'Total' },
    { value: 'client', label: 'Client' },
    { value: 'number', label: 'Invoice #' },
];

/**
 * The client invoice list + editor. Shown on Financials → Invoices and on
 * Quotes & Invoices, so both places create and edit invoices the same way.
 * `search` comes from the host page's search box.
 */
export function InvoicesPanel({ search = '', onResetSearch, hideNewButton = false, viewMode = 'list' }: {
    search?: string;
    onResetSearch?: () => void;
    /** Quotes & Invoices has its own New → Invoice button. */
    hideNewButton?: boolean;
    /**
     * Follows the host page's card/list toggle. Financials has no toggle and
     * stays on the table; on Quotes & Invoices the Invoices tab used to ignore
     * the toggle entirely, so switching to cards changed every tab but that one.
     */
    viewMode?: ViewMode;
}) {
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [invoicesReady, setInvoicesReady] = useState(false);
    const [invStatusFilter, setInvStatusFilter] = useState('all');
    const [agingFilter, setAgingFilter] = useState<AgingBucket | null>(null);
    const [invSort, setInvSort] = useState('date');
    const [invSortAsc, setInvSortAsc] = useState(false);
    const [isEditorOpen, setIsEditorOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [billJobsOpen, setBillJobsOpen] = useState(false);
    const [splittingJobId, setSplittingJobId] = useState<string | null>(null);
    const { toast } = useToast();
    // Firestore rules: only a super admin can delete an invoice.
    const { user } = useAuth();
    const salesOwner = salesOwnDocumentsOnly(user) ? user?.id : undefined;
    const canDelete = isSuperAdmin(user);

    // One-time: older draft invoices get the date + running number.
    useEffect(() => { if (invoices.length) renumberDraftInvoices(invoices); }, [invoices]);

    useEffect(() => {
        if (!user?.id) return;
        setInvoices([]);
        setInvoicesReady(false);
        return onSalesDocumentSnapshot('invoices', salesOwner, snap => {
            setInvoices(snap.docs.map(d => ({ ...d.data(), id: d.id } as Invoice)));
            setInvoicesReady(true);
        }, () => setInvoicesReady(true));
    }, [user?.id, salesOwner]);


    const openLinkedInvoice = (invoice: Invoice) => { setSelectedInvoice(invoice); setIsEditorOpen(true); };
    const unavailableLinkedInvoice = () => {
        setSelectedInvoice(null); setIsEditorOpen(false);
        toast({ title: 'Invoice unavailable', description: 'This invoice is no longer available to your account.' });
    };
    // Status options come from the invoices that exist, with counts.
    const invoiceStatusOptions = useMemo(() => {
        const counts = new Map<string, number>();
        invoices.forEach(inv => { const k = (inv.status || 'draft').toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); });
        return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
    }, [invoices]);
    /**
     * What is owed in each aging band, across everything that passes the
     * search and status filters but NOT the aging filter — otherwise picking
     * a band would empty the strip that offers the other bands.
     */
    const agingRows = useMemo(() => invoices
        .filter(inv => invStatusFilter === 'all' || (inv.status || 'draft').toLowerCase() === invStatusFilter)
        .filter(inv => invoiceMatchesSearch(inv, search, [(Number(inv.total) || 0).toFixed(2)])),
        [invoices, search, invStatusFilter]);
    const aging = useMemo(() => agingSummary(agingRows), [agingRows]);

    const filteredInvoices = useMemo(() => {
        const rows = agingRows
            .filter(inv => !agingFilter || invoiceAging(inv)?.bucket === agingFilter);
        const day = (v?: string | null) => (v ? parseLocalDate(v)?.getTime() ?? (new Date(v).getTime() || 0) : 0);
        return [...rows].sort((a, b) => {
            switch (invSort) {
                case 'issued': return day(b.issueDate) - day(a.issueDate);
                case 'total': return (Number(b.total) || 0) - (Number(a.total) || 0);
                case 'client': return (a.clientName || '').localeCompare(b.clientName || '');
                case 'number': return numberSortKey(b.invoiceNumber, b.id) - numberSortKey(a.invoiceNumber, a.id) || (b.invoiceNumber || '').localeCompare(a.invoiceNumber || '', undefined, { numeric: true });
                default: return invSortAsc ? day(a.dueDate) - day(b.dueDate) : day(b.dueDate) - day(a.dueDate);
            }
        });
    }, [agingRows, agingFilter, invSort, invSortAsc]);
    const invoicePager = usePaged(filteredInvoices, PAGE_SIZES_LARGE, 'financials-invoices', [search, invStatusFilter, agingFilter, invSort, invSortAsc]);
    // Days late and balance go in the export: an aging report is the one
    // thing people take out of here to work a collections list from.
    const exportInvoicesCsv = () => downloadCsv('invoices',
        ['Invoice #', 'Title', 'Client', 'Issue date', 'Due date', 'Status', 'Days late', 'Aging', 'Subtotal', 'Tax', 'Total', 'Balance', 'Invoice ID'],
        filteredInvoices.map(inv => {
            const age = invoiceAging(inv);
            return [inv.invoiceNumber, invoiceTitle(inv), inv.clientName, inv.issueDate, inv.dueDate, statusLabel(inv.status),
                age && age.days > 0 ? String(age.days) : '', age ? AGING_LABEL[age.bucket] : '',
                (Number((inv as any).subtotal) || 0).toFixed(2), (Number((inv as any).taxAmount ?? (inv as any).tax) || 0).toFixed(2),
                (Number(inv.total) || 0).toFixed(2), invoiceBalance(inv).toFixed(2), inv.id];
        }));

    /**
     * Move one job off this batch invoice onto an invoice of its own, with
     * its lines exactly as billed. The batch keeps its number; the new one is
     * a draft, so it goes through approval and sending like any other.
     */
    const handleSplitJob = async (jobId: string) => {
        const inv = selectedInvoice;
        if (!inv) return;
        const title = inv.jobRefs?.find(r => r.id === jobId)?.title || jobId.toUpperCase();
        if (!(await askConfirm(`Move ${title} onto its own invoice? Its lines come off ${inv.invoiceNumber} and both are re-totalled.`))) return;
        setSplittingJobId(jobId);
        try {
            const newId = await splitJobToOwnInvoice(inv, jobId);
            toast({ title: 'Split onto its own invoice', description: `${title} is now a draft invoice of its own. ${inv.invoiceNumber} was re-totalled.` });
            setIsEditorOpen(false);
            // Open the new one so it can be checked and sent straight away.
            setTimeout(() => {
                const next = invoices.find(i => i.id === newId);
                if (next) { setSelectedInvoice(next); setIsEditorOpen(true); }
            }, 400);
        } catch (e) {
            toast({ variant: 'destructive', title: 'Could not split it off', description: (e as Error).message });
        } finally {
            setSplittingJobId(null);
        }
    };

    const handleSaveInvoice = async (r: PriceDocResult) => {
        setSaving(true);
        try {
            await saveInvoiceFromEditor(r, selectedInvoice, {}, { editorCanApprove: canApproveInvoices(user) });
            toast({ title: selectedInvoice ? 'Invoice updated' : 'Invoice created', description: `Invoice ${r.invoiceNumber} was saved.` });
            setIsEditorOpen(false);
        } catch (e: any) {
            toast({ variant: "destructive", title: "Save failed", description: e.message });
        } finally {
            setSaving(false);
        }
    };

    /**
     * Put a voided invoice back to draft so it can be corrected and sent
     * again. Its jobs become billed again with it, which is the point: the
     * work was done and still has to be paid for.
     */
    const restoreInvoice = async (inv: Invoice) => {
        if (!(await askConfirm(`Reopen invoice ${inv.invoiceNumber} as a draft?${inv.workOrderIds?.length ? ` Its ${inv.workOrderIds.length} job(s) count as invoiced again.` : ''}`))) return;
        try {
            await updateDoc(doc(db, 'invoices', inv.id), { status: 'draft' });
            toast({ title: 'Invoice reopened', description: `${inv.invoiceNumber} is a draft again.` });
        } catch (e) {
            toast({ variant: 'destructive', title: 'Could not reopen it', description: (e as Error).message });
        }
    };

    const handleDeleteInvoice = async () => {
        const inv = selectedInvoice;
        if (!inv) return;
        if (!(await askConfirm(`Delete invoice ${inv.invoiceNumber}${inv.status === 'paid' ? ' (marked PAID)' : ''}? This can't be undone.${inv.projectId ? ' The project can be invoiced again.' : ''}${inv.quoteId ? ' Its quote goes back to Approved.' : ''}`))) return;
        setDeleting(true);
        try {
            await deleteInvoice(inv);
            toast({ title: 'Invoice deleted', description: `Invoice ${inv.invoiceNumber} was deleted.` });
            setIsEditorOpen(false);
            setSelectedInvoice(null);
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Delete failed', description: e?.code === 'permission-denied' ? 'Only a super admin can delete invoices.' : e.message });
        } finally {
            setDeleting(false);
        }
    };

    const emptyState = (
        <div className="p-4">
            {invoices.length === 0
                ? <EmptyState compact icon={FileText} title="No invoices yet" description="Create an invoice to bill a client." />
                : <EmptyState compact icon={FileText} title="No invoices match these filters"
                    action={<Button size="sm" variant="outline" onClick={() => { onResetSearch?.(); setInvStatusFilter('all'); }}>Reset filters</Button>} />}
        </div>
    );

    return (
        <>
            <Suspense fallback={null}><LinkedInvoice invoices={invoices} ready={invoicesReady} onOpen={openLinkedInvoice} onUnavailable={unavailableLinkedInvoice} /></Suspense>
            <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                    <div className="text-left">
                        <CardTitle className="text-base">Client invoices</CardTitle>
                        <CardDescription>Create and track every client invoice.</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" className="h-9 px-4" onClick={() => setBillJobsOpen(true)} title="One invoice for a client's completed jobs in a week or month">Batch invoice</Button>
                        {!hideNewButton && <Button onClick={() => { setSelectedInvoice(null); setIsEditorOpen(true); }} className="h-9 px-4"><Plus size={14} className="mr-2"/>New invoice</Button>}
                    </div>
                </CardHeader>
                <div className="flex flex-wrap items-center gap-2 px-6 pb-4">
                    <Select value={invStatusFilter} onValueChange={setInvStatusFilter}>
                        <SelectTrigger className="h-11 sm:h-9 w-[170px] bg-bg-secondary border-border-main" aria-label="Status">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All statuses ({invoices.length})</SelectItem>
                            {invoiceStatusOptions.map(([k, n]) => <SelectItem key={k} value={k}>{statusLabel(k)} ({n})</SelectItem>)}
                        </SelectContent>
                    </Select>
                    <SortControl value={invSort} onChange={setInvSort} options={INVOICE_SORTS} dateAsc={invSortAsc} onToggleDirection={() => setInvSortAsc(v => !v)} />
                    {(invStatusFilter !== 'all' || agingFilter) && (
                        <Button variant="ghost" size="sm" className="h-9 text-brand-red" onClick={() => { setInvStatusFilter('all'); setAgingFilter(null); }}><X size={14} className="mr-1" />Reset</Button>
                    )}
                    <Button variant="outline" className="h-11 sm:h-9 ml-auto" onClick={exportInvoicesCsv} disabled={filteredInvoices.length === 0}>
                        <Download size={14} className="mr-1.5" />Export CSV ({filteredInvoices.length})
                    </Button>
                </div>
                {/* Above both views: the aging picture, and the filter for it. */}
                <div className="px-4 pb-3">
                    <AgingStrip summary={aging} active={agingFilter} onPick={setAgingFilter} />
                </div>
                {viewMode === 'grid' ? (
                    <CardContent className="p-4 pt-0">
                        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                            {invoicePager.items.map(invoice => (
                                <InvoiceCard key={invoice.id} invoice={invoice} onRestore={restoreInvoice}
                                    onOpen={() => { setSelectedInvoice(invoice); setIsEditorOpen(true); }} />
                            ))}
                        </div>
                        {filteredInvoices.length === 0 && emptyState}
                        <ListPager pager={invoicePager} noun="invoices" />
                    </CardContent>
                ) : (
                <CardContent className="table-wrap p-0">
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-transparent border-border-sub">
                                <TableHead className="pl-6">Invoice #</TableHead>
                                <TableHead>Title / client</TableHead>
                                {/* Issued beside due: "due the 15th" means nothing
                                    without knowing when the clock started. */}
                                <TableHead className="whitespace-nowrap">Issued</TableHead>
                                <TableHead className="whitespace-nowrap">Due date</TableHead>
                                {/* How late, not just when it was due: "sent"
                                    looks the same on a September invoice. */}
                                <TableHead className="whitespace-nowrap">Age</TableHead>
                                <TableHead>Total</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {invoicePager.items.map((invoice) => (
                                <TableRow key={invoice.id} onClick={() => { setSelectedInvoice(invoice); setIsEditorOpen(true); }} className="cursor-pointer border-border-sub hover:bg-bg-tertiary transition-colors text-left">
                                    {/* The number carries the status: every invoice used to be
                                        green, so the list said nothing about where anything was. */}
                                    <TableCell className={cn('font-mono font-bold text-xs pl-6 border-l-4',
                                        TONE_TEXT[statusTone('invoice', invoice.status)],
                                        TONE_BORDER[statusTone('invoice', invoice.status)])}>
                                        {invoice.invoiceNumber}
                                    </TableCell>
                                    <TableCell className="whitespace-normal">
                                        <p className="text-sm font-semibold text-text-primary">{invoiceTitle(invoice) || 'Untitled invoice'}</p>
                                        <p className="text-xs text-text-muted">{invoice.clientName}</p>
                                    </TableCell>
                                    <TableCell className="text-xs text-text-muted whitespace-nowrap">{shortDate(invoice.issueDate) || '—'}</TableCell>
                                    <TableCell className="text-xs text-text-muted whitespace-nowrap">{shortDate(invoice.dueDate) || '—'}</TableCell>
                                    <TableCell className="whitespace-nowrap text-xs text-text-muted">
                                        {/* Drafts, paid and void invoices don't age — an
                                            em-dash is honest where "Current" would not be. */}
                                        {invoiceAging(invoice) ? <InvoiceAgingBadge invoice={invoice} /> : '—'}
                                    </TableCell>
                                    <TableCell className="font-mono text-sm font-bold text-text-primary tabular-nums">
                                        ${cents(Number(invoice.total) || 0)}
                                        {/* Part paid: the total alone would read as what's owed. */}
                                        {invoice.status === 'partial' && (
                                            <span className="block text-[11px] font-semibold text-accent-gold">
                                                ${cents(invoiceBalance(invoice))} left
                                            </span>
                                        )}
                                    </TableCell>
                                    {/* Status on its own, and big enough to read down the
                                        column; the buttons sat beside it before, so neither
                                        read as what it was. */}
                                    <TableCell>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <StatusBadge kind="invoice" value={invoice.status} className="h-6 px-2.5 text-[11px]" />
                                            <ApprovalChip invoice={invoice} />
                                        </div>
                                    </TableCell>
                                    <TableCell onClick={e => e.stopPropagation()} className="w-px">
                                        <div className="ml-auto w-fit"><InvoiceActions invoice={invoice} onRestore={restoreInvoice} /></div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    {filteredInvoices.length === 0 && emptyState}
                    <div className="px-4"><ListPager pager={invoicePager} noun="invoices" /></div>
                </CardContent>
                )}
            </Card>
            <BillJobsDialog open={billJobsOpen} onClose={() => setBillJobsOpen(false)} />
            <PriceDocEditor
                draftOnly={!canApproveInvoices(user) && !isApproved(selectedInvoice?.approval)}
                open={isEditorOpen}
                onClose={() => setIsEditorOpen(false)}
                kind="invoice"
                initial={selectedInvoice ? invoiceToEditor(selectedInvoice) : undefined}
                initialDiscount={selectedInvoice ? (selectedInvoice.planDiscount ?? null) : undefined}
                title={selectedInvoice ? `Edit invoice ${selectedInvoice.invoiceNumber}` : 'New invoice'}
                headerExtra={selectedInvoice ? <StatusBadge kind="invoice" value={selectedInvoice.status} /> : undefined}
                saveLabel="Save invoice"
                saving={saving}
                onSave={handleSaveInvoice}
                onDelete={selectedInvoice && canDelete ? handleDeleteInvoice : undefined}
                deleting={deleting}
                onSplitJob={selectedInvoice && (selectedInvoice.workOrderIds?.length || 0) > 1 && selectedInvoice.status !== 'paid' && selectedInvoice.status !== 'void' ? handleSplitJob : undefined}
                splittingJobId={splittingJobId}
            />
        </>
    );
}


function LinkedInvoice({ invoices, ready, onOpen, onUnavailable }: {
    invoices: Invoice[]; ready: boolean; onOpen: (invoice: Invoice) => void; onUnavailable: () => void;
}) {
    useRecordLink('invoice', invoices, ready, onOpen, onUnavailable);
    return null;
}
