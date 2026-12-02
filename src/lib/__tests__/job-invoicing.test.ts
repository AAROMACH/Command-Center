import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billableHours, jobLaborLine, jobPrice } from '../job-invoicing';
import type { LaborRate } from '../billing';
import type { WorkOrder } from '../types';

const BOOK: LaborRate = { id: 'r1', label: 'Standard', rate: 95, unit: 'hour' } as LaborRate;

const job = (over: Partial<WorkOrder> = {}) => ({
  id: 'asmt-647', title: 'Thin client refresh', clientName: 'ReliaSource',
  scheduleDate: '2026-12-01', pay: 175, payType: 'fixed', status: 'completed',
  ...over,
}) as WorkOrder;

test('a fixed job bills its own price, not hours times the price book', () => {
  // Three hours on site must not turn a $175 job into 3 x $95.
  const line = jobLaborLine(job(), 180, BOOK);
  assert.equal(line.unitPrice, 175);
  assert.equal(line.quantity, 1);
  assert.equal(line.quantity * line.unitPrice, 175);
  // Nothing links it to a price-book rate, because it did not come from one.
  assert.equal(line.itemRef, undefined);
});

test('a fixed job shows Fixed instead of an hour count', () => {
  const line = jobLaborLine(job(), 180, BOOK);
  assert.equal(line.unit, 'fixed');
  assert.match(line.name, /fixed price/);
});

test('the price holds even with no time recorded at all', () => {
  const line = jobLaborLine(job(), 0, BOOK);
  assert.equal(line.unitPrice, 175);
  assert.equal(line.quantity, 1);
});

test('three fixed jobs at $175 invoice $525', () => {
  const lines = [job({ id: 'a' }), job({ id: 'b' }), job({ id: 'c' })]
    .map(j => jobLaborLine(j, 120, BOOK));
  const total = lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0);
  assert.equal(total, 525);
});

test('an hourly job bills the logged time at the job rate', () => {
  const line = jobLaborLine(job({ payType: 'hourly', pay: 110 }), 150, BOOK);
  assert.equal(line.unit, 'hr');
  assert.equal(line.unitPrice, 110);          // the job's rate, not the book's 95
  assert.equal(line.quantity, billableHours(150));
  assert.equal(line.quantity, 2.5);
});

test('a job with no price falls back to the price book', () => {
  const line = jobLaborLine(job({ payType: 'hourly', pay: 0 }), 120, BOOK);
  assert.equal(line.unitPrice, 95);
  assert.equal(line.unit, 'hr');
  assert.equal(line.itemRef, 'rate:r1');
});

test('a blended job bills its base, plus only the hours beyond what it includes', () => {
  const j = job({ payType: 'blended', pay: 0, blendedFixedPay: 200, blendedIncludedHours: 2, blendedHourlyRate: 75 });
  // Two hours: inside the included time, so just the base.
  assert.equal(jobLaborLine(j, 120, BOOK).unitPrice, 200);
  // Four hours: base plus two extra at 75.
  assert.equal(jobLaborLine(j, 240, BOOK).unitPrice, 350);
});

test('jobPrice reports what it used, and nothing when there is nothing', () => {
  assert.deepEqual(jobPrice(job()), { amount: 175, hours: null, basis: 'fixed price' });
  assert.equal(jobPrice(job({ pay: 0 })), null);
});

test('billable hours round up to the quarter hour, with a one hour minimum', () => {
  assert.equal(billableHours(10), 1);
  assert.equal(billableHours(100), 1.75);
  assert.equal(billableHours(0), 0);
});
