import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcile, type FnRow } from '../fn-reconcile';
import type { WeeklyLog, WorkOrder } from '../types';

const row = (labor: number, hours: number, over: Partial<FnRow> = {}): FnRow => ({
  woId: '20500001', typeOfWork: 'Networking', paid: '', approved: '12/22/2026', totalPay: labor, netPay: labor,
  labor, hours, additionalCharges: 0, fnFees: 0, buyer: 'Buyer', provider: 'Tech', ...over,
});
const job = (over: Partial<WorkOrder>): WorkOrder => ({
  id: 'job1', externalWorkOrderId: '20500001', source: 'Imported', status: 'completed', scheduleDate: '2026-12-20',
  pay: 0, payType: 'fixed', ...over,
} as WorkOrder);
const log = (status: string, over: Record<string, unknown> = {}): WeeklyLog => ({
  id: 'log1', techId: 't1', weekOf: '12-20-2026', status, items: [{ id: 'i1', workOrderId: 'job1', jobPay: 0 }], ...over,
} as unknown as WeeklyLog);
const check = (r: FnRow, j: Partial<WorkOrder>, l: WeeklyLog = log('Submitted')) => reconcile([r], [job(j)], [l], []).matches[0];

test('hourly jobs compare rate × hours, not the bare rate', () => {
  for (const [labor, rate, hours] of [[209.2, 40, 5.23], [227.5, 65, 3.5], [1447.05, 165, 8.77], [891, 50, 17.82], [72, 60, 1.2]]) {
    const m = check(row(labor, hours), { payType: 'hourly', pay: rate });
    assert.equal(m.appLabor, labor);
    assert.equal(m.laborDiff, 0);
    assert.deepEqual(m.issues, ['log_not_approved']);
  }
});

test('blended jobs add the hourly part after the included hours', () => {
  const luxer = { payType: 'blended', pay: 55, blendedFixedPay: 55, blendedIncludedHours: 1, blendedHourlyRate: 40 } as const;
  assert.equal(check(row(59, 1.1), luxer).laborDiff, 0);
  assert.equal(check(row(81, 1.65), luxer).laborDiff, 0);
  const nova = { payType: 'blended', pay: 120, blendedFixedPay: 120, blendedIncludedHours: 2, blendedHourlyRate: 50 } as const;
  assert.equal(check(row(136.5, 2.33), nova).laborDiff, 0);
  // Inside the included hours only the base is owed.
  assert.equal(check(row(120, 1.5), nova).appLabor, 120);
});

test('additional charges never count toward the pay comparison', () => {
  const m = check(row(72, 1.2, { additionalCharges: 30, totalPay: 102 }), { payType: 'hourly', pay: 60 });
  assert.equal(m.laborDiff, 0);
});

test('a total payroll already typed over the rate is used as is', () => {
  const exact = check(row(227.5, 3.5), { payType: 'hourly', pay: 227.5 }, log('Approved'));
  assert.equal(exact.appLabor, 227.5);
  assert.deepEqual(exact.issues, []);
  const close = check(row(205.5, 4.11), { payType: 'hourly', pay: 200 });
  assert.equal(close.appLabor, 200);
  assert.equal(close.laborDiff, 5.5);
  assert.ok(close.issues.includes('labor'));
});

test('real differences are still flagged', () => {
  assert.ok(check(row(100, 1.58), { payType: 'hourly', pay: 50 }).issues.includes('labor'));
  assert.ok(check(row(150, 2), { payType: 'fixed', pay: 100 }).issues.includes('labor'));
  assert.ok(check(row(60, 0.1), { payType: 'hourly', pay: 0 }).issues.includes('labor'));
});

test('an approved or paid log still holding only the rate is called out', () => {
  const hourly = { payType: 'hourly', pay: 60 } as const;
  const r = row(523.2, 8.72);
  assert.deepEqual(check(r, hourly, log('Approved')).issues, ['rate_only']);
  assert.deepEqual(check(r, hourly, log('Approved', { paid: true })).issues, ['rate_only']);
  assert.ok(!check(r, hourly, log('Submitted')).issues.includes('rate_only'));
});

test('a pay correction on any log clears the rate-only flag', () => {
  const adj = { id: 'a1', techId: 't1', amount: 194.89, workOrderId: 'job1', laborAmount: 523.2 };
  const logs = [log('Approved', { paid: true }), log('Draft', { id: 'log2', items: [], payAdjustments: [adj] })];
  const m = reconcile([row(523.2, 8.72)], [job({ payType: 'hourly', pay: 60 })], logs, []).matches[0];
  assert.deepEqual(m.issues, []);
});

test('the matched total uses the worked-out pay', () => {
  assert.equal(reconcile([row(227.5, 3.5)], [job({ payType: 'hourly', pay: 65 })], [], []).totals.appLabor, 227.5);
});
