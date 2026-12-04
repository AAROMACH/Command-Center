'use client';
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
import { deleteInvoice, invoiceToEditor, saveInvoiceFromEditor } from '@/lib/invoice-actions';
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
export function InvoicesPanel({ search = '', onResetSearch, hideNewButton = false }: {
    search?: string;
    onResetSearch?: () => void;
    /** Quotes & Invoices has its own New → Invoice button. */
    hideNewButton?: boolean;
}) {
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [invStatusFilter, setInvStatusFilter] = useState('all');
    const [invSort, setInvSort] = useState('date');
    const [invSortAsc, setInvSortAsc] = useState(false);
    const [isEditorOpen, setIsEditorOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [billJobsOpen, setBillJobsOpen] = useState(false);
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
        return onSalesDocumentSnapshot('invoices', salesOwner, snap => {
            setInvoices(snap.docs.map(d => ({ ...d.data(), id: d.id } as Invoice)));
        });
    }, [user?.id, salesOwner]);


    // Status options come from the invoices that exist, with counts.
    const invoiceStatusOptions = useMemo(() => {
        const counts = new Map<string, number>();
        invoices.forEach(inv => { const k = (inv.status || 'draft').toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); });
        return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
    }, [invoices]);
    const filteredInvoices = useMemo(() => {
        const rows = invoices
            .filter(inv => invStatusFilter === 'all' || (inv.status || 'draft').toLowerCase() === invStatusFilter)
            .filter(inv => invoiceMatchesSearch(inv, search, [(Number(inv.total) || 0).toFixed(2)]));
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
    }, [invoices, search, invStatusFilter, invSort, invSortAsc]);
    const invoicePager = usePaged(filteredInvoices, PAGE_SIZES_LARGE, 'financials-invoices', [search, invStatusFilter, invSort, invSortAsc]);
    const exportInvoicesCsv = () => downloadCsv('invoices',
        ['Invoice #', 'Title', 'Client', 'Issue date', 'Due date', 'Status', 'Subtotal', 'Tax', 'Total', 'Invoice ID'],
        filteredInvoices.map(inv => [inv.invoiceNumber, invoiceTitle(inv), inv.clientName, inv.issueDate, inv.dueDate, statusLabel(inv.status),
            (Number((inv as any).subtotal) || 0).toFixed(2), (Number((inv as any).taxAmount ?? (inv as any).tax) || 0).toFixed(2), (Number(inv.total) || 0).toFixed(2), inv.id]));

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
        if (!confirm(`Reopen invoice ${inv.invoiceNumber} as a draft?${inv.workOrderIds?.length ? ` Its ${inv.workOrderIds.length} job(s) count as invoiced again.` : ''}`)) return;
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
        if (!confirm(`Delete invoice ${inv.invoiceNumber}${inv.status === 'paid' ? ' (marked PAID)' : ''}? This can't be undone.${inv.projectId ? ' The project can be invoiced again.' : ''}${inv.quoteId ? ' Its quote goes back to Approved.' : ''}`)) return;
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

    return (
        <>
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
                    {invStatusFilter !== 'all' && (
                        <Button variant="ghost" size="sm" className="h-9 text-brand-red" onClick={() => setInvStatusFilter('all')}><X size={14} className="mr-1" />Reset</Button>
                    )}
                    <Button variant="outline" className="h-11 sm:h-9 ml-auto" onClick={exportInvoicesCsv} disabled={filteredInvoices.length === 0}>
                        <Download size={14} className="mr-1.5" />Export CSV ({filteredInvoices.length})
                    </Button>
                </div>
                <CardContent className="table-wrap p-0">
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-transparent border-border-sub">
                                <TableHead className="pl-6">Invoice #</TableHead>
                                <TableHead>Title / client</TableHead>
                                <TableHead>Due date</TableHead>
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
                                    <TableCell className="text-xs text-text-muted">{invoice.dueDate}</TableCell>
                                    <TableCell className="font-mono text-sm font-bold text-text-primary tabular-nums">
                                        ${(Number(invoice.total) || 0).toFixed(2)}
                                        {/* Part paid: the total alone would read as what's owed. */}
                                        {invoice.status === 'partial' && (
                                            <span className="block text-[11px] font-semibold text-accent-gold">
                                                ${invoiceBalance(invoice).toFixed(2)} left
                                            </span>
                                        )}
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <StatusBadge kind="invoice" value={invoice.status} className="h-6 px-2.5 text-[11px]" />
                                            {invoice.status === 'draft' && invoice.approval && invoice.approval.status !== 'approved' && (
                                                <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap', invoice.approval.status === 'pending' ? 'bg-accent-gold/15 text-accent-gold' : 'bg-brand-red/10 text-brand-red')}
                                                    title={invoice.approval.note || undefined}>{approvalLabel(invoice.approval)}</span>
                                            )}
                                        </div>
                                    </TableCell>
                                    <TableCell onClick={e => e.stopPropagation()}>
                                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                                            {/* A voided invoice is still the work that was
                                                billed. Reopening it beats rebuilding the
                                                whole thing line by line. */}
                                            {invoice.status === 'void' && (
                                                <Button size="sm" variant="outline"
                                                    className="h-7 px-2 text-[12px] border-text-green/30 text-text-green hover:bg-text-green/5"
                                                    onClick={() => restoreInvoice(invoice)}>
                                                    <RotateCcw size={13} className="mr-1.5" />Reopen
                                                </Button>
                                            )}
                                            <InvoicePreviewButton invoice={invoice} className="h-7 px-2 text-[12px]" />
                                            <RequestInvoiceReview invoice={invoice} className="h-7 px-2 text-[12px]" />
                                            {invoice.status !== 'paid' && <SendInvoiceButton invoice={invoice} className="h-7 px-2 text-[12px]" />}
                                            <InvoicePdfButton invoice={invoice} className="h-7 px-2 text-[12px]" />
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    {filteredInvoices.length === 0 && (
                        <div className="p-4">
                            {invoices.length === 0
                                ? <EmptyState compact icon={FileText} title="No invoices yet" description="Create an invoice to bill a client." />
                                : <EmptyState compact icon={FileText} title="No invoices match these filters"
                                    action={<Button size="sm" variant="outline" onClick={() => { onResetSearch?.(); setInvStatusFilter('all'); }}>Reset filters</Button>} />}
                        </div>
                    )}
                    <div className="px-4"><ListPager pager={invoicePager} noun="invoices" /></div>
                </CardContent>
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
            />
        </>
    );
}
