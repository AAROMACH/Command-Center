'use client';

import { useState } from 'react';
import {
    Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line,
    ReferenceLine, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ChartContainer, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { DetailTabBar } from '@/components/detail-card';
import { TONE_HEX } from '@/lib/status-styles';
import {
    AGING_BUCKETS, AGING_LABEL, AGING_TONE, type AgingSummary,
} from '@/lib/invoice-aging';

/**
 * The same six months of money, four ways.
 *
 * One grouped bar chart of revenue beside costs answers "are we taking more
 * than we spend", and nothing else: it cannot show whether the gap is growing,
 * what the spend consists of, or how much of the revenue is still only
 * invoiced. Each view below answers one of those, off the same monthly
 * figures, so no two can disagree.
 */

export type CashFlowMonth = {
    month: string;
    revenue: number;
    expenses: number;
    techPay: number;
    fnFees: number;
    overhead: number;
    profit: number;
    netProfit: number;
    /** Null in a month with no revenue to take a percentage of. */
    margin: number | null;
};

type View = 'compare' | 'trend' | 'costs' | 'aging';

const VIEWS: readonly (readonly [View, string])[] = [
    ['compare', 'Revenue vs costs'],
    ['trend', 'Profit trend'],
    ['costs', 'Where it went'],
    ['aging', 'A/R aging'],
];

const BLURB: Record<View, string> = {
    compare: 'What came in beside everything that went out, by month.',
    trend: 'What was left after field costs and company expenses. Below the line is a loss.',
    costs: 'The same spend split into tech pay, Field Nation fees and company expenses.',
    aging: 'Invoices sent and not yet settled, by how late they are. Balance owed, not invoice totals.',
};

const config = {
    revenue: { label: 'Revenue', color: 'var(--text-green)' },
    expenses: { label: 'Costs', color: 'var(--brand-red)' },
    netProfit: { label: 'Net profit', color: 'var(--brand-blue)' },
    margin: { label: 'Margin %', color: 'var(--accent-gold)' },
    techPay: { label: 'Tech pay', color: 'var(--brand-blue)' },
    fnFees: { label: 'Field Nation fees', color: 'var(--accent-gold)' },
    overhead: { label: 'Company expenses', color: 'var(--brand-red)' },
    amount: { label: 'Outstanding', color: 'var(--brand-red)' },
} satisfies ChartConfig;

const usd0 = (n: number) => `$${Math.round(n).toLocaleString()}`;
/** Axis ticks: $12k reads at a glance where $12,000 crowds the axis. One
 *  decimal, or $2,500 steps would be labelled $3k, $5k, $8k. */
const axisMoney = (v: number) =>
    Math.abs(v) >= 1000 ? `$${Math.round(v / 100) / 10}k` : `$${Math.round(v)}`;

const AXIS = { tickLine: false, axisLine: false, className: 'text-[10px]' } as const;
const GRID = { vertical: false, strokeDasharray: '3 3', opacity: 0.1 } as const;

export function CashFlowCharts({ data, aging }: {
    data: CashFlowMonth[];
    /** Aging comes from the invoice list, so both read the same bands. */
    aging: AgingSummary;
}) {
    const [view, setView] = useState<View>('compare');

    const agingData = [
        ...AGING_BUCKETS.map(b => ({ name: AGING_LABEL[b].replace(' days late', 'd'), amount: aging.byBucket[b].amount, tone: AGING_TONE[b] })),
        // Still owed, so it can't be left out of what's outstanding.
        { name: 'No due date', amount: aging.undatedAmount, tone: 'neutral' as const },
    ].filter(d => d.amount > 0);

    const hasMoney = data.some(d => d.revenue || d.expenses);
    const empty = (
        <div className="flex h-[300px] w-full items-center justify-center text-[13px] text-text-muted">
            Not enough data to chart yet
        </div>
    );

    return (
        <div className="space-y-3">
            <DetailTabBar value={view} onChange={setView} tabs={VIEWS} />
            <p className="text-[12px] text-text-muted">{BLURB[view]}</p>

            {view === 'aging' ? (
                agingData.length === 0 ? (
                    <div className="flex h-[300px] w-full items-center justify-center text-[13px] text-text-muted">
                        Nothing outstanding
                    </div>
                ) : (
                    <ChartContainer config={config} className="h-[320px] w-full">
                        <BarChart data={agingData} layout="vertical" margin={{ top: 8, right: 24, left: 8, bottom: 4 }}>
                            <CartesianGrid horizontal={false} strokeDasharray="3 3" opacity={0.1} />
                            <XAxis type="number" {...AXIS} tickFormatter={axisMoney} />
                            {/* Band names along the side: six of them will not
                                fit across the bottom without turning sideways. */}
                            <YAxis type="category" dataKey="name" {...AXIS} width={76} />
                            <Tooltip content={<ChartTooltipContent />} formatter={(v) => usd0(Number(v))} />
                            <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
                                {/* Each band in its own severity colour, so the
                                    chart reads the same as the badges in the list. */}
                                {agingData.map(d => <Cell key={d.name} fill={TONE_HEX[d.tone]} />)}
                            </Bar>
                        </BarChart>
                    </ChartContainer>
                )
            ) : !hasMoney ? empty : view === 'compare' ? (
                <ChartContainer config={config} className="h-[320px] w-full">
                    <BarChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="month" {...AXIS} />
                        <YAxis {...AXIS} tickFormatter={axisMoney} />
                        <Tooltip content={<ChartTooltipContent />} formatter={(v) => usd0(Number(v))} />
                        <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="expenses" fill="var(--color-expenses)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                </ChartContainer>
            ) : view === 'trend' ? (
                <ChartContainer config={config} className="h-[320px] w-full">
                    <ComposedChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="month" {...AXIS} />
                        <YAxis yAxisId="money" {...AXIS} tickFormatter={axisMoney} />
                        <YAxis yAxisId="pct" orientation="right" {...AXIS} tickFormatter={(v) => `${Math.round(v)}%`} />
                        <Tooltip content={<ChartTooltipContent />}
                            formatter={(v, name) => (name === 'margin' ? `${Number(v).toFixed(1)}%` : usd0(Number(v)))} />
                        {/* Zero drawn explicitly: without it a column below the
                            axis looks like a small gain rather than a loss. */}
                        <ReferenceLine yAxisId="money" y={0} stroke="var(--border-main)" />
                        <Bar yAxisId="money" dataKey="netProfit" radius={[4, 4, 0, 0]}>
                            {data.map(d => (
                                <Cell key={d.month} fill={d.netProfit >= 0 ? TONE_HEX.done : TONE_HEX.problem} />
                            ))}
                        </Bar>
                        {/* Margin on its own axis: a percentage and a dollar
                            figure share no scale, and plotting both against one
                            flattens whichever is smaller into the floor. */}
                        <Line yAxisId="pct" type="monotone" dataKey="margin" stroke="var(--color-margin)"
                            strokeWidth={2} dot={{ r: 3 }} connectNulls={false} />
                    </ComposedChart>
                </ChartContainer>
            ) : (
                <ChartContainer config={config} className="h-[320px] w-full">
                    <AreaChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
                        <CartesianGrid {...GRID} />
                        <XAxis dataKey="month" {...AXIS} />
                        <YAxis {...AXIS} tickFormatter={axisMoney} />
                        <Tooltip content={<ChartTooltipContent />} formatter={(v) => usd0(Number(v))} />
                        {/* Stacked, because the question is what the total spend
                            is made of — the bands add up to the Costs bar in the
                            first view. */}
                        <Area type="monotone" dataKey="techPay" stackId="1" stroke="var(--color-techPay)" fill="var(--color-techPay)" fillOpacity={0.5} />
                        <Area type="monotone" dataKey="fnFees" stackId="1" stroke="var(--color-fnFees)" fill="var(--color-fnFees)" fillOpacity={0.5} />
                        <Area type="monotone" dataKey="overhead" stackId="1" stroke="var(--color-overhead)" fill="var(--color-overhead)" fillOpacity={0.5} />
                    </AreaChart>
                </ChartContainer>
            )}

            <Legend view={view} />
        </div>
    );
}

/**
 * Which series are on screen, in the colours the chart actually used.
 *
 * The profit bars are coloured per month by sign, so this names profit and
 * loss separately rather than quoting the series' own colour — a blue key
 * beside green and red bars would describe nothing on screen.
 */
function Legend({ view }: { view: View }) {
    const items: Record<View, { label: string; color: string }[]> = {
        compare: [key('revenue'), key('expenses')],
        trend: [
            { label: 'Net profit', color: TONE_HEX.done },
            { label: 'Loss', color: TONE_HEX.problem },
            key('margin'),
        ],
        costs: [key('techPay'), key('fnFees'), key('overhead')],
        aging: [],
    };
    const row = items[view];
    if (!row.length) return null;
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {row.map(i => (
                <span key={i.label} className="flex items-center gap-1.5 text-[11px] text-text-muted">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: i.color }} />
                    {i.label}
                </span>
            ))}
        </div>
    );
}

const key = (k: keyof typeof config) => ({ label: String(config[k].label), color: config[k].color });
