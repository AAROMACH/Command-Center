import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoicePdfData } from '../invoice-pdf';
import { invoicedJobIds, isBillableJob } from '../job-invoicing';
import type { Invoice, WorkOrder } from '../types';

const inv = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv-1', invoiceNumber: 'INV-1001', clientName: 'Gabriel Protects',
  issueDate: '2026-12-01', dueDate: '2026-12-31', status: 'draft',
  lineItems: [], subtotal: 350, tax: 0, total: 350, ...over,
}) as Invoice;

test('the customer sees the job title, not our assignment number', () => {
  const d = invoicePdfData(inv({
    workOrderId: 'asmt-655',
    jobRefs: [{ id: 'asmt-655', title: 'Shield maintenance', date: '2026-11-28' }],
  }));
  assert.match(d.reference!, /Shield maintenance/);
  assert.match(d.reference!, /2026-11-28/);
  // The id means nothing to someone who does not use this app.
  assert.doesNotMatch(d.reference!, /ASMT-655/i);
});

test('a batch names every job it bills', () => {
  const d = invoicePdfData(inv({
    workOrderIds: ['a', 'b', 'c'],
    jobRefs: [
      { id: 'a', title: 'Camera swap', date: '2026-11-20' },
      { id: 'b', title: 'Rack cleanup', date: '2026-11-21' },
      { id: 'c', title: 'Thin client refresh', date: '2026-11-22' },
    ],
  }));
  assert.match(d.reference!, /^For 3 jobs:/);
  for (const t of ['Camera swap', 'Rack cleanup', 'Thin client refresh']) {
    assert.match(d.reference!, new RegExp(t));
  }
});

test('invoices saved before titles existed still read sensibly', () => {
  assert.match(invoicePdfData(inv({ workOrderId: 'asmt-655' })).reference!, /Job ASMT-655/);
  assert.match(invoicePdfData(inv({ workOrderIds: ['a', 'b'] })).reference!, /^2 jobs:/);
  assert.equal(invoicePdfData(inv()).reference, null);
});

test('a project invoice still says project', () => {
  assert.match(invoicePdfData(inv({ projectId: 'prj-9' })).reference!, /Project PRJ-9/);
});

test('the PDF prints the terms that were agreed', () => {
  assert.equal(invoicePdfData(inv({ paymentTerms: 'net_15' })).paymentTerms, 'Net 15');
  assert.equal(invoicePdfData(inv({ paymentTerms: 'upon_completion' })).paymentTerms, 'Upon completion');
  // Nothing saved: the PDF falls back to the shop default, as before.
  assert.equal(invoicePdfData(inv()).paymentTerms, undefined);
});

// ── What may be linked as the related job ────────────────────────────────

const job = (over: Partial<WorkOrder> = {}) => ({ id: 'j1', status: 'completed', ...over }) as WorkOrder;

test('Field Nation jobs are not ours to invoice', () => {
  assert.equal(isBillableJob(job({ source: 'Imported' })), false);
  assert.equal(isBillableJob(job({ source: 'Manual' })), true);
  assert.equal(isBillableJob(job({ source: 'Client' })), true);
});

test('a job already on an invoice cannot be billed again', () => {
  const invoices = [
    inv({ id: 'i1', workOrderId: 'asmt-1' }),
    inv({ id: 'i2', workOrderIds: ['asmt-2', 'asmt-3'] }),
    // A voided invoice releases its jobs.
    inv({ id: 'i3', workOrderId: 'asmt-4', status: 'void' }),
  ];
  const billed = invoicedJobIds(invoices);
  assert.ok(billed.has('asmt-1'));
  assert.ok(billed.has('asmt-2'));
  assert.ok(billed.has('asmt-3'));
  assert.ok(!billed.has('asmt-4'));
});
