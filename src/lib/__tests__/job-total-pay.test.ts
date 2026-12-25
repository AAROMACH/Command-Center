import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldPaidOnRate, itemsNeedingTotal, needsTotalPay, suggestTotalPay } from '../job-total-pay';
import type { WeeklyLog, WorkOrder } from '../types';

const job = (over: Partial<WorkOrder> = {}): WorkOrder => ({ id: 'j1', source: 'Imported', payType: 'hourly', pay: 65, ...over } as WorkOrder);

test('only unsaved Field Nation hourly and blended jobs need a total', () => {
  assert.equal(needsTotalPay(job()), true);
  assert.equal(needsTotalPay(job({ payType: 'blended' })), true);
  assert.equal(needsTotalPay(job({ payType: 'fixed' })), false);
  assert.equal(needsTotalPay(job({ source: 'Manual' })), false);
  assert.equal(needsTotalPay(undefined), false);
  // Payroll already saved the calculator: never second-guess it, even at $0.
  assert.equal(needsTotalPay(job({ finalPay: 95.72 })), false);
  assert.equal(needsTotalPay(job({ finalPay: 0 })), false);
});

test('the Field Nation report wins, then the tech hours, then time on site', () => {
  assert.equal(suggestTotalPay(job({ pay: 50 }), { fnLabor: 100, techHours: 1.58, siteHours: 1.5 })?.amount, 100);
  const tech = suggestTotalPay(job(), { techHours: 3.5, siteHours: 3 });
  assert.equal(tech?.amount, 227.5);
  assert.match(tech!.note, /\$65\.00\/hr × 3\.50 h/);
  assert.equal(suggestTotalPay(job(), { techHours: null, siteHours: 3 })?.amount, 195);
});

test('blended totals add time past the included hours', () => {
  const blended = job({ payType: 'blended', pay: 55, blendedFixedPay: 55, blendedIncludedHours: 1, blendedHourlyRate: 40 });
  assert.equal(suggestTotalPay(blended, { techHours: 1.65 })?.amount, 81);
  assert.equal(suggestTotalPay(blended, { techHours: 0.5 })?.amount, 55);
});

test('no guess without hours or a rate, or once a total is saved', () => {
  assert.equal(suggestTotalPay(job(), {}), null);
  assert.equal(suggestTotalPay(job(), { techHours: 0, siteHours: 0 }), null);
  assert.equal(suggestTotalPay(job({ pay: 0 }), { techHours: 2 }), null);
  assert.equal(suggestTotalPay(job({ finalPay: 90 }), { fnLabor: 500 }), null);
});

test('only lines this log pays from the job block approval', () => {
  const item = (id: string, over = {}) => ({ id, workOrderId: 'j1', jobPay: 0, ...over });
  const log = { items: [
    item('pays'), item('helper', { isHelper: true }), item('held', { payHold: { status: 'held' } }),
    item('disputed', { confirmationStatus: 'disputed' }), item('unknown', { workOrderId: 'gone' }),
  ] } as unknown as WeeklyLog;
  const find = (id: string) => (id === 'j1' ? job() : undefined);
  assert.deepEqual(itemsNeedingTotal(log, find).map(i => i.id), ['pays']);
  assert.deepEqual(itemsNeedingTotal(log, () => job({ finalPay: 90 })), []);
});

test('a held job released at the bare rate is caught until its pay is corrected', () => {
  const total = { amount: 227.5, note: '' };
  assert.equal(heldPaidOnRate({ amount: 27.35 }, job(), total), true); // $65 less 15.85%, halved
  assert.equal(heldPaidOnRate({ amount: 95.72 }, job(), total), false);
  assert.equal(heldPaidOnRate({ amount: 27.35 }, job(), { amount: 65, note: '' }), false);
  assert.equal(heldPaidOnRate({ amount: 27.35 }, job(), null), false);
});
