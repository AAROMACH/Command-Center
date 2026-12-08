import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canSplitJob, impliedTaxRatePct, linesForJob, splitJobFromInvoice, totalsFor,
} from '../invoice-split';
import type { Invoice, InvoiceLineItem } from '../types';

const line = (over: Partial<InvoiceLineItem> & { jobId?: string }) =>
  ({ id: 'l', description: 'Labor', quantity: 1, unitPrice: 100, taxable: false, ...over } as InvoiceLineItem);

const batch = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv1', invoiceNumber: 'INV-1', clientName: 'Acme', status: 'draft',
  workOrderIds: ['wo1', 'wo2'],
  jobRefs: [{ id: 'wo1', title: 'Store 12' }, { id: 'wo2', title: 'Store 40' }],
  lineItems: [
    line({ id: 'a', description: 'Store 12 labor', quantity: 6, unitPrice: 95, jobId: 'wo1' }),
    line({ id: 'b', description: 'Cat6 box', quantity: 2, unitPrice: 180, taxable: true, jobId: 'wo1' }),
    line({ id: 'c', description: 'Store 40 labor', quantity: 4, unitPrice: 95, jobId: 'wo2' }),
  ],
  subtotal: 1310, tax: 21.6, total: 1331.6,
  ...over,
} as Invoice);

test('a job’s lines move across intact, labor and its materials together', () => {
  const s = splitJobFromInvoice(batch(), 'wo1')!;
  assert.deepEqual(s.movedLines.map(l => l.id), ['a', 'b']);
  assert.deepEqual(s.keptLines.map(l => l.id), ['c']);
  // Nothing is re-priced on the way.
  assert.equal(s.movedLines[0].unitPrice, 95);
  assert.equal(s.movedLines[0].quantity, 6);
});

test('each side keeps only the job references it still bills', () => {
  const s = splitJobFromInvoice(batch(), 'wo1')!;
  assert.deepEqual(s.keptJobIds, ['wo2']);
  assert.deepEqual(s.keptJobRefs!.map(r => r.id), ['wo2']);
  assert.deepEqual(s.movedJobRefs!.map(r => r.id), ['wo1']);
});

test('an unassigned material stays on the batch', () => {
  // Moving it would bill the client on an invoice that may not cover it.
  const inv = batch({ lineItems: [...batch().lineItems, line({ id: 'd', description: 'Misc', jobId: undefined })] });
  const s = splitJobFromInvoice(inv, 'wo1')!;
  assert.ok(s.keptLines.some(l => l.id === 'd'));
  assert.ok(!s.movedLines.some(l => l.id === 'd'));
});

test('splitting the last job off is refused — that is a delete', () => {
  const single = batch({
    workOrderIds: ['wo1'],
    lineItems: [line({ id: 'a', jobId: 'wo1' })],
  });
  assert.equal(splitJobFromInvoice(single, 'wo1'), null);
});

test('a job not on the invoice splits to nothing', () => {
  assert.equal(splitJobFromInvoice(batch(), 'wo9'), null);
  assert.equal(splitJobFromInvoice(batch(), ''), null);
});

test('totals are recomputed per side, with tax only on taxable lines', () => {
  const s = splitJobFromInvoice(batch(), 'wo1')!;
  // Moved: 6×95 labor (untaxed) + 2×180 materials (taxed at 6%).
  assert.deepEqual(totalsFor(s.movedLines, 6), { subtotal: 930, tax: 21.6, total: 951.6 });
  // Kept: 4×95 labor, nothing taxable.
  assert.deepEqual(totalsFor(s.keptLines, 6), { subtotal: 380, tax: 0, total: 380 });
});

test('the two sides still add up to the original', () => {
  const inv = batch();
  const s = splitJobFromInvoice(inv, 'wo1')!;
  const rate = impliedTaxRatePct(inv);
  const a = totalsFor(s.movedLines, rate);
  const b = totalsFor(s.keptLines, rate);
  assert.equal(Math.round((a.total + b.total) * 100) / 100, inv.total);
});

test('the tax rate comes from the invoice, not today’s price book', () => {
  // An old invoice must not be re-taxed at a rate that changed since.
  assert.equal(impliedTaxRatePct(batch()), 6);
  assert.equal(impliedTaxRatePct(batch({ tax: 0 })), 0);
  assert.equal(impliedTaxRatePct(batch({ lineItems: [line({ id: 'a', jobId: 'wo1' })] })), 0);
});

test('lines are matched by job id only', () => {
  assert.deepEqual(linesForJob(batch().lineItems as InvoiceLineItem[], 'wo2').map(l => l.id), ['c']);
  assert.deepEqual(linesForJob(batch().lineItems as InvoiceLineItem[], ''), []);
});

test('a paid or void invoice cannot be split', () => {
  assert.deepEqual(canSplitJob(batch({ status: 'paid' }), 'wo1'), { ok: false, reason: 'This invoice is marked paid.' });
  assert.deepEqual(canSplitJob(batch({ status: 'void' }), 'wo1'), { ok: false, reason: 'This invoice is void.' });
});

test('a single-job invoice has nothing to split', () => {
  const r = canSplitJob(batch({ workOrderIds: ['wo1'] }), 'wo1');
  assert.equal(r.ok, false);
  assert.match(r.reason!, /Only one job/);
});

test('a splittable batch says so', () => {
  assert.deepEqual(canSplitJob(batch(), 'wo1'), { ok: true });
});
