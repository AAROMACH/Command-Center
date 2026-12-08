import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  billableHours, formatLoggedTime, jobLaborLine, jobLineId, jobPrice, loggedTimeByJob,
} from '../job-invoicing';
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

test('a fixed job is marked fixed by its unit, not by its description', () => {
  const line = jobLaborLine(job(), 180, BOOK);
  assert.equal(line.unit, 'fixed');
  // The description is the job, nothing else — the unit box carries the rest.
  assert.equal(line.name, 'Thin client refresh (2026-12-01)');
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

// ── Hours live in one place ───────────────────────────────────────────────

test('the description carries no hour count', () => {
  // Two numbers on one line disagree the moment someone edits the Hours
  // field, which is what made the invoice look wrong.
  for (const j of [job(), job({ payType: 'hourly', pay: 110 }), job({ pay: 0, payType: 'hourly' })]) {
    const line = jobLaborLine(j, 185, BOOK);
    assert.doesNotMatch(line.name, /\d+(\.\d+)?\s*h\b/i, line.name);
    assert.doesNotMatch(line.name, /hour/i, line.name);
    assert.doesNotMatch(line.name, /no time recorded/i, line.name);
  }
});

test('the quantity stays editable, the unit says what it is', () => {
  // Fixed work is one unit at a flat price, but the number is still a normal
  // quantity — nothing is locked, so hours can be trimmed for a break.
  const fixed = jobLaborLine(job(), 180, BOOK);
  assert.equal(fixed.unit, 'fixed');
  assert.equal(typeof fixed.quantity, 'number');

  const hourly = jobLaborLine(job({ payType: 'hourly', pay: 110 }), 180, BOOK);
  assert.equal(hourly.unit, 'hr');
});

test('logged time is grouped per job and per tech', () => {
  const trips = [
    { id: 't1', assignmentId: 'asmt-1', technicianId: 'lead', date: '2026-12-01', arrivedAt: '9:00 AM', endTime: '12:00 PM' },
    { id: 't2', assignmentId: 'asmt-1', technicianId: 'helper', date: '2026-12-01', arrivedAt: '9:30 AM', endTime: '12:00 PM' },
    { id: 't3', assignmentId: 'asmt-2', technicianId: 'lead', date: '2026-12-01', arrivedAt: '1:00 PM', endTime: '2:30 PM' },
  ] as never;
  const logged = loggedTimeByJob(trips);

  const one = logged.get('asmt-1')!;
  assert.equal(one.totalMinutes, 180 + 150);      // both techs added up
  assert.equal(one.byTech.length, 2);
  assert.equal(one.byTech[0].minutes, 180);        // longest first
  assert.equal(logged.get('asmt-2')!.totalMinutes, 90);
});

test('logged time never reaches the invoice line', () => {
  // It is office-only: not in the name, not in a saved field. If it ever
  // lands on the line it lands on the PDF and the emailed invoice too.
  const line = jobLaborLine(job(), 267, BOOK);
  assert.doesNotMatch(line.name, /logged/i);
  assert.doesNotMatch(JSON.stringify(line), /logged/i);
  assert.equal('loggedBy' in line, false);
});

test('logged time is readable', () => {
  assert.equal(formatLoggedTime(267), '4h 27m');
  assert.equal(formatLoggedTime(45), '45m');
  assert.equal(formatLoggedTime(120), '2h 0m');
});

test('a line id matches the job it came from', () => {
  assert.equal(jobLineId('asmt-647'), jobLaborLine(job({ id: 'asmt-647' }), 0, BOOK).id);
});

// ── The client's own labor rate ───────────────────────────────────────────────

test('a job bills the client rate, not what the tech is paid', () => {
  // The whole point: pay and the invoice price were one field, so raising a
  // client's rate raised the tech's pay.
  const j = job({ payType: 'hourly', pay: 45, billRate: 95, billRateUnit: 'hour', billRateLabel: 'Standard' });
  const p = jobPrice(j)!;
  assert.equal(p.amount, 95);
  assert.equal(p.hours, 0);
  assert.match(p.basis, /Standard/);
});

test('a flat client rate bills once, whatever the clock said', () => {
  const p = jobPrice(job({ payType: 'hourly', pay: 45, billRate: 150, billRateUnit: 'flat', billRateLabel: 'Trip charge' }))!;
  assert.equal(p.amount, 150);
  assert.equal(p.hours, null);
});

test('a job with no bill rate keeps the old behaviour exactly', () => {
  assert.deepEqual(jobPrice(job({ payType: 'fixed', pay: 175 })),
    { amount: 175, hours: null, basis: 'fixed price' });
  assert.deepEqual(jobPrice(job({ payType: 'hourly', pay: 45 })),
    { amount: 45, hours: 0, basis: 'hourly rate' });
  // A zero or junk bill rate is not a bill rate.
  assert.equal(jobPrice(job({ payType: 'fixed', pay: 175, billRate: 0 }))!.amount, 175);
});

test('the client rate reaches the invoice line', () => {
  const line = jobLaborLine(
    job({ id: 'wo1', payType: 'hourly', pay: 45, billRate: 95, billRateUnit: 'hour' }),
    390, null);
  assert.equal(line.unitPrice, 95);
  assert.equal(line.unit, 'hr');
  assert.equal(line.quantity, 6.5);
});

test('a flat client rate bills one unit on the invoice', () => {
  const line = jobLaborLine(
    job({ id: 'wo1', payType: 'hourly', pay: 45, billRate: 150, billRateUnit: 'flat' }),
    390, null);
  assert.equal(line.unitPrice, 150);
  assert.equal(line.quantity, 1);
  assert.equal(line.unit, 'fixed');
});
