'use client';
import { useSessionState } from '@/hooks/use-session-state';

import { useAuth } from '@/contexts/auth-context';
import { useRouter, useSearchParams } from 'next/navigation';
import { ClientPlanCard, useClientPlan } from '@/components/client-plan-card';
import { Suspense, useState, useEffect, useMemo } from 'react';
import { clearRecordLink } from '@/hooks/use-record-link';
import { InvoiceDialog } from './invoice-dialog';
import { usePaged, ListPager, PAGE_SIZES_LARGE, PAGE_SIZES_SMALL } from '@/components/list-pager';
import { db } from "@/lib/firebase";
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { useClientInvoices } from '@/hooks/use-client-invoices';
import type { Invoice, Technician } from '@/lib/types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    FileText,
    Download,
    Search,
    Coins,
    ArrowUpRight,
    CheckCircle2,
    Banknote,
    Activity,
    Briefcase,
    Wrench,
    ChevronRight,
    Mail,
    Clock,
} from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { format } from 'date-fns';
import { formatMoney } from '@/lib/billing';
import { displayDate } from '@/lib/display-date';
import { invoiceBalance, invoicePaid, outstandingTotal } from '@/lib/invoice-balance';
import { InvoicePdfButton } from '@/components/invoice-pdf-button';
import { PageHeader } from '@/components/page-header';
import { SearchField } from '@/components/search-field';
import { invoiceMatchesSearch, invoiceTitle } from '@/lib/invoice-title';
import { FiltersPopover, FilterSection, CheckboxFilter } from '@/components/list-toolbar';
import { StatCard } from '@/components/stat-card';
import { StatusBadge } from '@/components/status-badge';
import { statusLabel } from '@/lib/status-styles';
import { jobDateTimeValue } from '@/lib/jobs';
import { clientBillingEmail } from '@/lib/recipients';
import { paymentTermsLabel, normalizeTerms } from '@/lib/quote-deposit';

/** Invoice numbers are stored with or without the INV- prefix. */
const invLabel = (n?: string) => (n || '').toUpperCase().startsWith('INV') ? (n || '') : `INV-${n || ''}`;

export default function ClientFinancialsPage() {
    return <Suspense fallback={null}><ClientFinancialsContent /></Suspense>;
}

function ClientFinancialsContent() {
    // Signed-in client from Firebase Auth (sessionStorage is per-tab, so a
    // new tab showed nothing).
    const { user: currentUser } = useAuth();
    const [mounted, setMounted] = useState(false);
    const [searchQuery, setSearchQuery] = useSessionState('client/financials:searchQuery', "");
    const [statusFilter, setStatusFilter] = useSessionState<string[]>('client/financials:statusFilter', []);
    const { toast } = useToast();
    const router = useRouter();
    const { plan: currentPlan, current: currentSub } = useClientPlan(currentUser);

    useEffect(() => { setMounted(true); }, []);
    const myInvoices = useClientInvoices(currentUser);
    // ?invoice= opens one invoice: from a row here, or an alert or email.
    const openId = useSearchParams().get('invoice');
    const openInvoice = myInvoices.find(inv => inv.id === openId) || null;
    const showInvoice = (id: string) => router.push(`/client/financials?invoice=${encodeURIComponent(id)}`, { scroll: false });

    const statusOptions = useMemo(() => {
        const counts = new Map<string, number>();
        myInvoices.forEach(inv => { const st = (inv.status || '').toLowerCase(); if (st) counts.set(st, (counts.get(st) || 0) + 1); });
        return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
            .map(([value, n]) => ({ value, label: `${value === 'partial' ? 'Part paid' : statusLabel(value)} (${n})` }));
    }, [myInvoices]);

    const filteredInvoices = useMemo(() => {
        return myInvoices
            .filter(inv =>
                (!statusFilter.length || statusFilter.includes((inv.status || '').toLowerCase())) &&
                invoiceMatchesSearch(inv, searchQuery)
            )
            .sort((a, b) => jobDateTimeValue(b.issueDate) - jobDateTimeValue(a.issueDate));
    }, [myInvoices, searchQuery, statusFilter]);
    const invoicePager = usePaged(filteredInvoices, PAGE_SIZES_LARGE, 'client-financials-invoices', [searchQuery, statusFilter]);
    const filtered = !!searchQuery || statusFilter.length > 0;
    const resetFilters = () => { setSearchQuery(''); setStatusFilter([]); };

    // Totals cover every invoice on the account, not just the filtered rows.
    const metrics = useMemo(() => {
        // Owed and received, at what's actually been collected: a part-paid
        // invoice owes its balance and has paid the rest (lib/invoice-balance).
        const outstanding = outstandingTotal(myInvoices);
        const paid = myInvoices.reduce((acc, inv) => acc + invoicePaid(inv), 0);
        
        return { outstanding, paid };
    }, [myInvoices]);

    const getInvoiceSource = (invoice: Invoice) => {
        if (invoice.projectId) return { label: 'Project', id: invoice.projectId, icon: Briefcase };
        if (invoice.batch || (invoice.workOrderIds?.length || 0) > 1) return { label: 'Batch', id: '', icon: Wrench };
        if (invoice.workOrderId) return { label: 'Job', id: invoice.workOrderId, icon: Wrench };
        return { label: 'General', id: '', icon: FileText };
    };

    const handleExportInvoices = () => {
        const rows = [
            ['Invoice #', 'Title', 'Date', 'Source', 'Source ID', 'Status', 'Total']
        ];
        
        filteredInvoices.forEach(inv => {
            const source = getInvoiceSource(inv);
            rows.push([
                invLabel(inv.invoiceNumber),
                invoiceTitle(inv),
                inv.issueDate || '',
                source.label,
                inv.projectId || inv.workOrderId || '',
                statusLabel(inv.status),
                String(inv.total ?? 0)
            ]);
        });

        const csvContent = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `Invoices_Export_${format(new Date(), 'yyyy-MM-dd')}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        toast({ title: "Download started", description: `${filteredInvoices.length} invoices exported to CSV.`});
    };


    if (!mounted) return null;

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Client portal"
                icon={Banknote}
                title="Billing"
                subtitle="Your balance, invoices, service plan and billing details."
            />

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <StatCard label="Balance due" icon={ArrowUpRight} tone={metrics.outstanding > 0 ? 'progress' : 'done'} value={formatMoney(metrics.outstanding)} sub="Still owed on open invoices" />
                <StatCard label="Paid" icon={CheckCircle2} tone="done" value={formatMoney(metrics.paid)} sub="Received to date, part payments included" />
                <StatCard
                    label="Service plan"
                    icon={Coins}
                    onClick={() => document.getElementById('plan')?.scrollIntoView({ behavior: 'smooth' })}
                    value={currentSub ? <span className="capitalize">{currentPlan?.name || 'Service plan'}</span> : 'No plan'}
                    sub={<span className="flex items-center gap-1">{currentPlan ? `${currentPlan.benefits.responseHours}-hour response` : `${paymentTermsLabel(normalizeTerms(currentUser?.billingDetails?.terms))} terms`}<ChevronRight size={12} /></span>}
                />
            </div>

            <Card className="rounded-xl border-border-main bg-bg-secondary shadow-sm">
                <CardHeader className="flex flex-col gap-4 pb-4 border-b border-border-sub lg:flex-row lg:items-center lg:justify-between space-y-0">
                    <div className="text-left">
                        <CardTitle className="text-base font-semibold">Invoices</CardTitle>
                        <CardDescription>Every invoice for your projects and jobs.</CardDescription>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <SearchField value={searchQuery} onChange={setSearchQuery} placeholder="Search invoice title, #, project or job" className="sm:w-[280px]" />
                        <div className="flex gap-2">
                            <FiltersPopover activeCount={statusFilter.length} onReset={() => setStatusFilter([])}>
                                <FilterSection title="Status">
                                    <CheckboxFilter idPrefix="fin-status" options={statusOptions} selected={statusFilter} onChange={setStatusFilter} columns={1} />
                                </FilterSection>
                            </FiltersPopover>
                            <Button variant="outline" onClick={handleExportInvoices} disabled={filteredInvoices.length === 0}>
                                <Download size={14} className="mr-2" /> Export CSV
                            </Button>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="overflow-x-auto">
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-transparent border-border-sub">
                                <TableHead className="pl-6">Invoice #</TableHead>
                                <TableHead>For</TableHead>
                                <TableHead className="hidden sm:table-cell">Issued</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Total</TableHead>
                                <TableHead className="text-right pr-6"><span className="sr-only">Open</span></TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {invoicePager.items.map(invoice => {
                                const source = getInvoiceSource(invoice);
                                const SourceIcon = source.icon;
                                return (
                                    <TableRow key={invoice.id} onClick={() => showInvoice(invoice.id)} className="cursor-pointer border-border-sub hover:bg-bg-tertiary transition-colors group">
                                        <TableCell className="pl-6 text-left">
                                            <p className="font-mono text-xs font-semibold text-text-primary">{invLabel(invoice.invoiceNumber)}</p>
                                        </TableCell>
                                        <TableCell className="text-left">
                                            <p className="mb-1 whitespace-normal text-[13px] font-semibold text-text-primary">{invoiceTitle(invoice) || 'Untitled invoice'}</p>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Badge variant="outline" className="text-[11px] bg-bg-primary border-border-sub flex items-center gap-1.5">
                                                    <SourceIcon size={12}/>
                                                    {source.label}
                                                </Badge>
                                                {source.id && <span className="font-mono text-[11px] text-text-muted">{source.id.toUpperCase()}</span>}
                                            </div>
                                        </TableCell>
                                        <TableCell className="hidden text-left sm:table-cell">
                                            <p className="text-[13px] text-text-secondary">{displayDate(invoice.issueDate)}</p>
                                            {invoiceBalance(invoice) > 0 && invoice.dueDate && <p className="text-[12px] text-text-muted">Due {displayDate(invoice.dueDate)}</p>}
                                        </TableCell>
                                        <TableCell className="text-left">
                                            <StatusBadge kind="invoice" value={invoice.status} label={invoice.status === 'partial' ? 'Part paid' : undefined} />
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <p className="text-[13px] font-mono font-semibold text-text-primary">{formatMoney(Number(invoice.total) || 0)}</p>
                                            {invoice.status === 'partial' && <p className="text-[12px] text-text-muted">{formatMoney(invoiceBalance(invoice))} left</p>}
                                        </TableCell>
                                        <TableCell className="text-right pr-6">
                                            <div className="flex justify-end gap-2">
                                                <InvoicePdfButton invoice={invoice} label={null} variant="ghost" className="h-9 w-9 p-0 text-text-muted" />
                                                <Button variant="ghost" size="icon" aria-label={`Open ${invLabel(invoice.invoiceNumber)}`} className="h-9 w-9 text-text-muted group-hover:text-text-primary transition-colors" onClick={e => { e.stopPropagation(); showInvoice(invoice.id); }}>
                                                    <ChevronRight className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                            {filteredInvoices.length === 0 && (
                                <TableRow className="hover:bg-transparent">
                                    <TableCell colSpan={6} className="h-32 text-center">
                                        {filtered && myInvoices.length > 0 ? (
                                            <div className="space-y-2">
                                                <p className="text-[13px] text-text-muted">No invoices match these filters.</p>
                                                <Button variant="outline" size="sm" onClick={resetFilters}>Reset</Button>
                                            </div>
                                        ) : (
                                            <p className="text-[13px] text-text-muted">No invoices yet.</p>
                                        )}
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                    </div>
                    <div className="px-4"><ListPager pager={invoicePager} noun="invoices" /></div>
                </CardContent>
            </Card>

            <InvoiceDialog open={!!openId} invoice={openInvoice} number={invLabel(openInvoice?.invoiceNumber)} onClose={() => clearRecordLink('invoice')} />

            {/* Service plan + billing details (was a separate Billing page). */}
            <div id="plan" className="grid grid-cols-1 gap-6 lg:grid-cols-2 scroll-mt-4">
                <ClientPlanCard client={currentUser} />
                <Card className="rounded-xl border-border-main bg-bg-secondary shadow-sm">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-base font-semibold">
                            <FileText size={16} className="text-text-muted" />
                            Billing details
                        </CardTitle>
                        <CardDescription>Who receives invoices and how.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-5">
                        <div className="p-4 rounded-lg bg-bg-primary border border-border-sub space-y-4">
                            <div className="space-y-1">
                                <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">Billing contact</p>
                                <p className="text-[13px] font-semibold text-text-primary">{currentUser?.billingDetails?.contactName || 'Not set'}</p>
                                <div className="flex items-center gap-2 text-[12px] text-text-muted">
                                    <Mail size={12} />
                                    <span>{clientBillingEmail(currentUser) || 'No email on file'}</span>
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-border-sub/50">
                                <div className="space-y-1">
                                    <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">Payment terms</p>
                                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-text-primary">
                                        <Clock size={12} className="text-text-muted" />
                                        {paymentTermsLabel(normalizeTerms(currentUser?.billingDetails?.terms))}
                                    </div>
                                </div>
                            </div>
                        </div>
                        <Button variant="outline" className="w-full" onClick={() => router.push('/client/profile')}>
                            Edit billing details
                        </Button>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
