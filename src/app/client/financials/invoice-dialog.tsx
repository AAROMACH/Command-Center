'use client';

import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { InvoicePdfButton } from '@/components/invoice-pdf-button';
import { StatusBadge } from '@/components/status-badge';
import { formatMoney } from '@/lib/billing';
import { displayDate } from '@/lib/display-date';
import { invoiceBalance, invoicePaid } from '@/lib/invoice-balance';
import { invoiceTitle } from '@/lib/invoice-title';
import { discountLineLabel } from '@/lib/price-lines';
import type { Invoice } from '@/lib/types';

const amount = (n: unknown) => formatMoney(Number(n) || 0);

/** One invoice as the client reads it: what it's for, the lines, what's owed, PDF and pay link. */
export function InvoiceDialog({ open, invoice, number, onClose }: {
    open: boolean;
    /** Null while loading, or when it isn't on this account. */
    invoice: Invoice | null;
    number: string;
    onClose: () => void;
}) {
    const paid = invoice ? invoicePaid(invoice) : 0;
    const balance = invoice ? invoiceBalance(invoice) : 0;
    const jobs = invoice?.jobRefs || [];
    return (
        <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader className="text-left">
                    <DialogTitle>{invoice ? invoiceTitle(invoice) || number : 'Invoice'}</DialogTitle>
                    <DialogDescription>{invoice ? number : 'Loading invoice, or it is no longer available to your account.'}</DialogDescription>
                </DialogHeader>
                {invoice && (
                    <div className="min-w-0 space-y-4 text-left">
                        <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-sub bg-bg-primary p-4 sm:grid-cols-4">
                            <Fact label="Status"><StatusBadge kind="invoice" value={invoice.status} label={invoice.status === 'partial' ? 'Part paid' : undefined} /></Fact>
                            <Fact label="Issued">{displayDate(invoice.issueDate)}</Fact>
                            <Fact label="Due">{displayDate(invoice.dueDate)}</Fact>
                            <Fact label="Balance due"><span className="font-semibold tabular-nums">{amount(balance)}</span></Fact>
                        </div>

                        {jobs.length > 0 && (
                            <div>
                                <p className="mb-1 text-[12px] font-semibold text-text-muted">Work done</p>
                                <ul className="space-y-1">
                                    {jobs.map(job => (
                                        <li key={job.id} className="text-[13px] text-text-primary">
                                            {job.title}
                                            <span className="text-text-muted">{job.date ? ` · ${displayDate(job.date)}` : ''}{job.location ? ` · ${job.location}` : ''}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        <ul className="divide-y divide-border-sub rounded-lg border border-border-sub">
                            {(invoice.lineItems || []).map((line, i) => (
                                <li key={line.id || i} className="flex items-start justify-between gap-4 px-4 py-2.5">
                                    <span className="min-w-0">
                                        <span className="block text-[13px] text-text-primary">{line.description}</span>
                                        <span className="block text-[12px] tabular-nums text-text-muted">{line.quantity} × {amount(line.unitPrice)}</span>
                                    </span>
                                    <span className="shrink-0 text-[13px] font-medium tabular-nums text-text-primary">{amount((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0))}</span>
                                </li>
                            ))}
                        </ul>

                        <dl className="ml-auto w-full max-w-xs space-y-1 text-[13px]">
                            <Sum label="Subtotal" value={amount(invoice.subtotal ?? invoice.total)} />
                            {(invoice.discountAmount ?? 0) > 0 && <Sum label={discountLineLabel(invoice.planDiscount)} value={`−${amount(invoice.discountAmount)}`} />}
                            {(invoice.tax ?? 0) > 0 && <Sum label="Tax" value={amount(invoice.tax)} />}
                            <Sum label="Total" value={amount(invoice.total)} strong />
                            {paid > 0 && <Sum label="Paid so far" value={`−${amount(paid)}`} />}
                            {paid > 0 && <Sum label="Balance due" value={amount(balance)} strong />}
                        </dl>

                        {invoice.notes && <p className="whitespace-pre-wrap text-[12px] text-text-muted">{invoice.notes}</p>}

                        <div className="flex flex-col-reverse gap-2 border-t border-border-sub pt-4 sm:flex-row sm:justify-end">
                            <InvoicePdfButton invoice={invoice} label="Download PDF" size="default" />
                            {invoice.qbo?.link && balance > 0 && (
                                <Button asChild>
                                    <a href={invoice.qbo.link} target="_blank" rel="noreferrer">Pay online <ExternalLink size={14} className="ml-1.5" /></a>
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0 space-y-1">
            <p className="text-[12px] text-text-muted">{label}</p>
            <div className="text-[13px] text-text-primary">{children}</div>
        </div>
    );
}

function Sum({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
    return (
        <div className={strong ? 'flex justify-between gap-4 font-semibold text-text-primary' : 'flex justify-between gap-4 text-text-secondary'}>
            <dt>{label}</dt><dd className="tabular-nums">{value}</dd>
        </div>
    );
}
