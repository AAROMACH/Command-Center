import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AGING_BUCKETS, AGING_LABEL, AGING_SHORT, AGING_TONE,
  agingSummary, bucketForDays, daysLate, invoiceAging, isLate, presentBuckets,
} from '../invoice-aging';
import type { Invoice } from '../types';

const NOW = new Date(2026, 11, 8); // 8 Dec 2026, local

const inv = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'i1', invoiceNumber: 'INV-1', clientName: 'Acme',
  status: 'sent', dueDate: '2026-12-01', total: 1000,
  ...over,
} as Invoice);

test('days late counts whole calendar days past the due date', () => {
  assert.equal(daysLate('2026-12-01', NOW), 7);
  assert.equal(daysLate('2026-12-08', NOW), 0);
  // Not due yet reads negative, so callers can tell "due today" from "due later".
  assert.equal(daysLate('2026-12-20', NOW), -12);
});

test('the due date is read in local time, not as a UTC instant', () => {
  // Read as an instant, a bare yyyy-MM-dd lands the previous evening west of
  // UTC and every invoice would read a day later than it is.
  assert.equal(daysLate('2026-12-07', NOW), 1);
  // Mid-afternoon "now" must not round the count up to the next day.
  assert.equal(daysLate('2026-12-07', new Date(2026, 11, 8, 15, 30)), 1);
});

test('a missing or unparseable due date gives no answer', () => {
  assert.equal(daysLate(null, NOW), null);
  assert.equal(daysLate('', NOW), null);
  assert.equal(daysLate('   ', NOW), null);
  assert.equal(daysLate('not a date', NOW), null);
});

test('buckets do not overlap at their boundaries', () => {
  // Corey's ranges shared endpoints (1-15, 15-30, ...); a day can only be in
  // one band or the totals double-count.
  assert.equal(bucketForDays(0), 'current');
  assert.equal(bucketForDays(1), 'd1_15');
  assert.equal(bucketForDays(15), 'd1_15');
  assert.equal(bucketForDays(16), 'd16_30');
  assert.equal(bucketForDays(30), 'd16_30');
  assert.equal(bucketForDays(31), 'd31_45');
  assert.equal(bucketForDays(45), 'd31_45');
  assert.equal(bucketForDays(46), 'd46_60');
  assert.equal(bucketForDays(60), 'd46_60');
  assert.equal(bucketForDays(61), 'd60_plus');
  assert.equal(bucketForDays(400), 'd60_plus');
});

test('not-yet-due invoices are current, not late', () => {
  assert.equal(bucketForDays(-30), 'current');
  assert.equal(isLate(inv({ dueDate: '2026-12-20' }), NOW), false);
  assert.equal(isLate(inv({ dueDate: '2026-12-01' }), NOW), true);
});

test('only open invoices age', () => {
  // A draft is not owed, void is cancelled, paid is settled — none of them
  // belong in a list of money to chase.
  for (const status of ['draft', 'void', 'paid'] as const) {
    assert.equal(invoiceAging(inv({ status }), NOW), null, status);
  }
  for (const status of ['sent', 'partial', 'overdue'] as const) {
    assert.ok(invoiceAging(inv({ status }), NOW), status);
  }
});

test('an open invoice with no due date ages to nothing, not to "current"', () => {
  // Calling it current would be an answer we do not have.
  assert.equal(invoiceAging(inv({ dueDate: undefined }), NOW), null);
});

test('aging reports the balance, not the total', () => {
  // $7,000 collected on a $10,000 invoice is $3,000 of late money.
  const a = invoiceAging(inv({ status: 'partial', total: 10000, amountPaid: 7000 }), NOW)!;
  assert.equal(a.balance, 3000);
  assert.equal(a.bucket, 'd1_15');
  assert.equal(a.days, 7);
});

test('aging carries its own label and tone', () => {
  const a = invoiceAging(inv({ dueDate: '2026-10-01' }), NOW)!;
  assert.equal(a.bucket, 'd60_plus');
  assert.equal(a.label, 'Over 60 days late');
  assert.equal(a.short, '60d+');
  assert.equal(a.tone, 'problem');
});

test('every bucket has a label, short form and tone', () => {
  for (const b of AGING_BUCKETS) {
    assert.ok(AGING_LABEL[b], b);
    assert.ok(AGING_SHORT[b], b);
    assert.ok(AGING_TONE[b], b);
  }
});

test('the summary totals the balance owed in each band', () => {
  const s = agingSummary([
    inv({ id: 'a', dueDate: '2026-12-20', total: 100 }),               // current
    inv({ id: 'b', dueDate: '2026-12-01', total: 200 }),               // 7 days
    inv({ id: 'c', dueDate: '2026-11-20', total: 300 }),               // 18 days
    inv({ id: 'd', dueDate: '2026-11-01', total: 400 }),               // 37 days
    inv({ id: 'e', dueDate: '2026-09-01', total: 500 }),               // 98 days
    inv({ id: 'f', status: 'draft', dueDate: '2026-09-01', total: 900 }),  // not open
    inv({ id: 'g', status: 'paid', dueDate: '2026-09-01', total: 900 }),   // settled
  ], NOW);
  assert.deepEqual(s.byBucket.current, { count: 1, amount: 100 });
  assert.deepEqual(s.byBucket.d1_15, { count: 1, amount: 200 });
  assert.deepEqual(s.byBucket.d16_30, { count: 1, amount: 300 });
  assert.deepEqual(s.byBucket.d31_45, { count: 1, amount: 400 });
  assert.deepEqual(s.byBucket.d46_60, { count: 0, amount: 0 });
  assert.deepEqual(s.byBucket.d60_plus, { count: 1, amount: 500 });
  assert.equal(s.totalOpen, 1500);
  // Late money excludes the current band — it is what someone has to collect.
  assert.equal(s.totalLate, 1400);
  assert.equal(s.undated, 0);
});

test('a part-paid invoice contributes only its balance to the summary', () => {
  const s = agingSummary([inv({ status: 'partial', total: 1000, amountPaid: 250, dueDate: '2026-11-01' })], NOW);
  assert.equal(s.byBucket.d31_45.amount, 750);
  assert.equal(s.totalLate, 750);
});

test('open invoices with no due date are counted, not dropped', () => {
  // Silently ignoring them would understate what is outstanding.
  const s = agingSummary([inv({ dueDate: undefined, total: 640 })], NOW);
  assert.equal(s.undated, 1);
  // The bands plus the undated money are everything that's open.
  assert.ok(s.undatedAmount > 0);
  assert.equal(Object.values(s.byBucket).reduce((t, b) => t + b.amount, 0) + s.undatedAmount, s.totalOpen);
  assert.equal(s.totalOpen, 640);
  assert.equal(s.totalLate, 0);
});

test('an empty list summarises to zeroes, not NaN', () => {
  const s = agingSummary([], NOW);
  assert.equal(s.totalOpen, 0);
  assert.equal(s.totalLate, 0);
  assert.equal(s.undated, 0);
  for (const b of AGING_BUCKETS) assert.deepEqual(s.byBucket[b], { count: 0, amount: 0 });
  assert.deepEqual(presentBuckets(s), []);
});

test('only bands with invoices in them are present', () => {
  const s = agingSummary([
    inv({ id: 'a', dueDate: '2026-12-01' }),
    inv({ id: 'b', dueDate: '2026-09-01' }),
  ], NOW);
  assert.deepEqual(presentBuckets(s), ['d1_15', 'd60_plus']);
});

test('money adds up without floating-point dust', () => {
  const s = agingSummary([
    inv({ id: 'a', dueDate: '2026-12-01', total: 0.1 }),
    inv({ id: 'b', dueDate: '2026-12-01', total: 0.2 }),
  ], NOW);
  assert.equal(s.byBucket.d1_15.amount, 0.3);
  assert.equal(s.totalLate, 0.3);
});
