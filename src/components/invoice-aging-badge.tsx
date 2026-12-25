'use client';

import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TONE_TEXT } from '@/lib/status-styles';
import { invoiceAging, type AgingBucket } from '@/lib/invoice-aging';
import type { Invoice } from '@/lib/types';

/**
 * How late an invoice is, next to its status.
 *
 * The status badge says "sent", which is true of an invoice posted yesterday
 * and one posted in September — so the list could not tell anyone which money
 * to go and chase.
 */

const BUCKET_CHIP: Record<AgingBucket, string> = {
    current: 'border-border-sub text-text-muted',
    d1_15: 'border-brand-blue/40 text-brand-blue bg-brand-blue/5',
    d16_30: 'border-accent-gold/40 text-accent-gold bg-accent-gold/5',
    // Past 30 days the chip fills in: by then it is the row's real headline,
    // not a footnote to the status beside it.
    d31_45: 'border-brand-red/40 text-text-red bg-brand-red/5',
    d46_60: 'border-brand-red/60 text-text-red bg-brand-red/10 font-bold',
    d60_plus: 'border-brand-red bg-brand-red text-white font-bold',
};

export function InvoiceAgingBadge({ invoice, className, now }: {
    invoice: Invoice;
    className?: string;
    /** Fixed "today", for tests and for a list that must not drift mid-render. */
    now?: Date;
}) {
    const aging = invoiceAging(invoice, now);
    // Nothing to say for a draft, a paid or void invoice, or one with no due
    // date — an empty cell is honest; "Current" would not be.
    if (!aging) return null;
    const late = aging.bucket !== 'current';
    return (
        <span
            title={late
                ? `${aging.days} day${aging.days === 1 ? '' : 's'} past due (${aging.label})`
                : `Due in ${Math.abs(aging.days)} day${Math.abs(aging.days) === 1 ? '' : 's'}`}
            className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] uppercase tracking-wide',
                BUCKET_CHIP[aging.bucket], className)}
        >
            {aging.bucket === 'd60_plus' && <AlertTriangle size={10} className="shrink-0" />}
            {late ? aging.short : 'Current'}
        </span>
    );
}

/** The days-late figure on its own, for a column that already has a heading. */
export function InvoiceAgingDays({ invoice, now }: { invoice: Invoice; now?: Date }) {
    const aging = invoiceAging(invoice, now);
    if (!aging) return <span className="text-text-muted">—</span>;
    if (aging.bucket === 'current') {
        return <span className={cn('tabular-nums', TONE_TEXT.done)}>Current</span>;
    }
    return (
        <span className={cn('font-semibold tabular-nums', TONE_TEXT.problem)}>
            {aging.days}d late
        </span>
    );
}
