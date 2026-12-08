import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyClientLaborRate, blankClientLaborRate, defaultClientLaborRate, describeLaborRate,
  jobBillRateFromClient, normalizeClientLaborRates, validateClientLaborRates,
  type ClientLaborRate,
} from '../client-labor-rates';

const rate = (over: Partial<ClientLaborRate> = {}): ClientLaborRate =>
  ({ id: 'r1', label: 'Standard', rate: 95, unit: 'hour', ...over });

test('a rate card reads back in order, the first being the default', () => {
  const card = [rate(), rate({ id: 'r2', label: 'After hours', rate: 142.5 })];
  assert.deepEqual(normalizeClientLaborRates(card), card);
  assert.deepEqual(defaultClientLaborRate(card), card[0]);
});

test('a row with no usable rate is dropped, never billed as zero', () => {
  // $0 on an invoice reads as "free", not as "nobody filled this in".
  const card = normalizeClientLaborRates([
    { id: 'a', label: 'Blank', rate: 0, unit: 'hour' },
    { id: 'b', label: 'Bad', rate: 'abc', unit: 'hour' },
    { id: 'c', label: 'Negative', rate: -40, unit: 'hour' },
    rate({ id: 'd' }),
  ]);
  assert.deepEqual(card.map(r => r.id), ['d']);
});

test('junk in place of a card gives an empty card, not a throw', () => {
  for (const v of [null, undefined, 'nope', 42, {}, [null, 'x', 7]]) {
    assert.deepEqual(normalizeClientLaborRates(v), []);
    assert.equal(defaultClientLaborRate(v), null);
  }
});

test('strings and odd units from hand-entered records are coerced', () => {
  const [r] = normalizeClientLaborRates([{ id: 'x', label: ' Standard ', rate: '95.456', unit: 'weird' }]);
  assert.equal(r.rate, 95.46);
  assert.equal(r.label, 'Standard');
  // Anything that isn't 'flat' bills by the hour.
  assert.equal(r.unit, 'hour');
});

test('rows missing a label or id still get usable ones', () => {
  const [r] = normalizeClientLaborRates([{ rate: 95 }]);
  assert.equal(r.label, 'Rate 1');
  assert.ok(r.id);
});

test('a duplicate id is dropped rather than shadowing the first', () => {
  const card = normalizeClientLaborRates([rate({ id: 'dup', rate: 95 }), rate({ id: 'dup', rate: 200 })]);
  assert.equal(card.length, 1);
  assert.equal(card[0].rate, 95);
});

test('a new job for the client starts on their default rate', () => {
  assert.deepEqual(
    jobBillRateFromClient([rate(), rate({ id: 'r2', rate: 142.5 })]),
    { billRate: 95, billRateUnit: 'hour', billRateLabel: 'Standard' });
});

test('no rate card means no bill rate, so the job keeps the old behaviour', () => {
  // Null, not zero: a job billed at $0 is worse than a job billed from pay.
  assert.equal(jobBillRateFromClient([]), null);
  assert.equal(jobBillRateFromClient(null), null);
});

test('a flat rate carries its unit through to the job', () => {
  assert.deepEqual(
    applyClientLaborRate(rate({ label: 'Trip charge', rate: 150, unit: 'flat' })),
    { billRate: 150, billRateUnit: 'flat', billRateLabel: 'Trip charge' });
});

test('rates read the way they are quoted', () => {
  assert.equal(describeLaborRate({ rate: 95, unit: 'hour' }), '$95.00/hr');
  assert.equal(describeLaborRate({ rate: 150, unit: 'flat' }), '$150.00 flat');
});

test('the editor drops untouched rows and reports half-filled ones', () => {
  const blank = blankClientLaborRate();
  assert.deepEqual(validateClientLaborRates([rate(), blank]), { rates: [rate()], error: null });

  const noAmount = validateClientLaborRates([rate({ label: 'After hours', rate: 0 })]);
  assert.equal(noAmount.rates.length, 0);
  assert.match(noAmount.error!, /After hours/);

  const noName = validateClientLaborRates([rate({ label: '  ', rate: 95 })]);
  assert.equal(noName.rates.length, 0);
  assert.match(noName.error!, /\$95\.00\/hr/);
});

test('an all-blank form saves an empty card without complaining', () => {
  assert.deepEqual(validateClientLaborRates([blankClientLaborRate(), blankClientLaborRate()]),
    { rates: [], error: null });
});

test('blank rows are distinct, so editing one does not edit the other', () => {
  assert.notEqual(blankClientLaborRate().id, blankClientLaborRate().id);
});
