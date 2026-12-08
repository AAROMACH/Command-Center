import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  breakdownTotal, emptyBreakdown, PAY_KINDS, PAY_KIND_LABEL, PAY_KIND_TEXT, presentKinds,
} from '../pay-kinds';

test('every kind has a label and a colour', () => {
  for (const k of PAY_KINDS) {
    assert.ok(PAY_KIND_LABEL[k], k);
    assert.ok(PAY_KIND_TEXT[k], k);
  }
});

test('each kind is a different colour, or the coding says nothing', () => {
  const colours = PAY_KINDS.map(k => PAY_KIND_TEXT[k]);
  assert.equal(new Set(colours).size, colours.length);
});

test('audit amounts use the payroll category colours', () => {
  assert.equal(PAY_KIND_TEXT.job, 'text-text-green');
  assert.equal(PAY_KIND_TEXT.reimbursement, 'text-accent-gold');
  assert.equal(PAY_KIND_TEXT.adjustment, 'text-brand-blue');
});

test('a legend lists only what is actually there', () => {
  const b = { ...emptyBreakdown(), job: 1200, adjustment: 75 };
  assert.deepEqual(presentKinds(b), ['job', 'adjustment']);
  assert.deepEqual(presentKinds(emptyBreakdown()), []);
});

test('a negative correction still counts as present', () => {
  // An overpayment clawed back is money on the log, and must be explained.
  assert.deepEqual(presentKinds({ ...emptyBreakdown(), adjustment: -50 }), ['adjustment']);
});

test('rounding noise is not a kind', () => {
  assert.deepEqual(presentKinds({ ...emptyBreakdown(), staff: 0.001 }), []);
});

test('the total is the sum of the parts', () => {
  assert.equal(breakdownTotal({ job: 1000, reimbursement: 42.5, adjustment: -50, staff: 1500 }), 2492.5);
  assert.equal(breakdownTotal(emptyBreakdown()), 0);
});
