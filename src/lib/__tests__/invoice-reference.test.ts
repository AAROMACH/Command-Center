import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInvoicePdf, invoicePdfData } from '../invoice-pdf';
import { invoiceMatchesSearch, invoiceTitle } from '../invoice-title';
import {
  invoiceForJob, invoicedJobIds, isBillableJob, jobIdsFromLines, jobsAwaitingInvoice, orderLinesByJob,
} from '../job-invoicing';
import type { Invoice, WorkOrder } from '../types';

const inv = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv-1', invoiceNumber: 'INV-1001', clientName: 'Gabriel Protects',
  issueDate: '2026-12-01', dueDate: '2026-12-31', status: 'draft',
  lineItems: [], subtotal: 350, tax: 0, total: 350, ...over,
}) as Invoice;

test('invoice search combines titles, client names, invoice numbers and job keywords', () => {
  const invoice = inv({
    title: '  November network refresh  ',
    workOrderIds: ['job-1', 'job-2'],
    jobRefs: [
      { id: 'job-1', title: 'Warehouse cabling', location: 'Detroit' },
      { id: 'job-2', title: 'Router replacement', location: 'Taylor' },
    ],
    lineItems: [{ id: 'part', description: 'Patch panel', category: 'material', quantity: 1, unitPrice: 50 }],
  });
  assert.equal(invoiceTitle(invoice), 'November network refresh');
  assert.equal(invoiceMatchesSearch(invoice, '  TAYLOR  nova '), false);
  assert.equal(invoiceMatchesSearch(invoice, '  TAYLOR  november '), true);
  assert.equal(invoiceMatchesSearch(invoice, '1001 gabriel patch'), true);
  assert.equal(invoiceMatchesSearch(invoice, 'job-2 warehouse'), true);
  assert.equal(invoiceMatchesSearch(invoice, '350.00', ['350.00']), true);
  assert.equal(invoiceTitle({ ...invoice, title: undefined }), 'Warehouse cabling + 1 more');
  assert.equal(invoiceTitle({ ...invoice, title: undefined, jobRefs: [] }), 'Patch panel');
  assert.equal(invoiceTitle(inv()), '');
});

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

test('the PDF puts each job’s notes, labor and materials together', async () => {
  const pdf = await buildInvoicePdf(invoicePdfData(inv({
    title: 'December service',
    notes: 'Shared invoice notes.',
    workOrderIds: ['a', 'b'],
    jobRefs: [
      { id: 'a', title: 'North site refresh', location: 'North location', date: '2026-11-19', notes: 'Replaced wiring at the north site.' },
      { id: 'b', title: 'South site refresh', location: 'South location', notes: 'Tested devices at the south site.' },
    ],
    lineItems: [
      { id: 'cable', jobId: 'a', category: 'material', description: 'North cable', quantity: 1, unitPrice: 5 },
      { id: 'job-b', category: 'labor', description: 'South work', quantity: 1, unitPrice: 100 },
      { id: 'job-a', category: 'labor', description: 'North work', quantity: 1, unitPrice: 100 },
      { id: 'travel', category: 'labor', description: 'Shared travel', quantity: 1, unitPrice: 25 },
      { id: 'devices', jobId: 'b', category: 'material', description: 'South devices', quantity: 2, unitPrice: 60 },
    ],
  })));
  const content = pdf.output();
  const readingOrder = [
    'December service', 'Shared invoice notes.',
    'North site refresh', 'North location · November 19, 2026', 'Replaced wiring at the north site.', 'LABOR', 'North work', 'MATERIALS', 'North cable',
    'South site refresh', 'South location', 'Tested devices at the south site.', 'South work', 'South devices',
    'Invoice-wide charges', 'Shared travel',
  ];
  let position = 0;
  for (const text of readingOrder) {
    const next = content.indexOf('(' + text + ')', position);
    assert.ok(next >= position, text);
    position = next + text.length + 2;
  }
});

test('a single-job invoice follows the quote layout with payment terms and no signature', async () => {
  const input = inv({
    workOrderId: 'a',
    title: 'November cabling',
    jobRefs: [{ id: 'a', title: 'Temple site installation' }],
    notes: 'Ran and tested new cabling.',
    paymentTerms: 'net_30',
    lineItems: [{ id: 'labor', category: 'labor', description: 'Installation labor', quantity: 2, unitPrice: 100 }],
  });
  const content = (await buildInvoicePdf(invoicePdfData(input))).output();
  const title = content.indexOf('(Temple site installation)');
  const invoiceHeading = content.indexOf('(November cabling)');
  const notes = content.indexOf('(Ran and tested new cabling.)');
  const labor = content.indexOf('(Installation labor)');
  const terms = content.indexOf('(PAYMENT TERMS)');
  assert.ok(invoiceHeading >= 0 && invoiceHeading < notes && notes < title && title < labor && labor < terms);
  assert.match(content, /Net 30/);
  assert.match(content, /invoice email for the online payment link/);
  assert.doesNotMatch(content, /Signature|ACCEPTANCE|Invoice-wide charges/);
  const settled = (await buildInvoicePdf(invoicePdfData({ ...input, status: 'paid' }))).output();
  assert.doesNotMatch(settled, /online payment link/);
});

test('a shared invoice and job title appears once, with both notes underneath', async () => {
  const content = (await buildInvoicePdf(invoicePdfData(inv({
    workOrderId: 'a',
    jobRefs: [{ id: 'a', title: 'Cabling', notes: 'Job detail.' }],
    notes: 'Invoice detail.',
    lineItems: [{ id: 'labor', category: 'labor', description: 'Installation labor', quantity: 1, unitPrice: 100 }],
  })))).output();
  const title = content.indexOf('(Cabling)');
  const invoiceNotes = content.indexOf('(Invoice detail.)');
  const jobNotes = content.indexOf('(Job detail.)');
  assert.ok(title >= 0 && title < invoiceNotes && invoiceNotes < jobNotes && jobNotes < content.indexOf('(Installation labor)'));
  assert.equal(content.lastIndexOf('(Cabling)'), title);
  assert.equal(content.lastIndexOf('(Invoice detail.)'), invoiceNotes);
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

// ── Detaching a job from a batch ──────────────────────────────────────────

test('the lines decide which jobs an invoice bills', () => {
  // Removing a job's line detaches it. Before, workOrderIds was written once
  // at draft and never revisited, so the job stayed attached for ever.
  assert.deepEqual(
    jobIdsFromLines([{ id: 'job-asmt-1' }, { id: 'job-asmt-2' }, { id: 'ab12cd34' }]),
    ['asmt-1', 'asmt-2'],
  );
  // The hand-added material line is not a job.
  assert.deepEqual(jobIdsFromLines([{ id: 'ab12cd34' }]), []);
  assert.deepEqual(jobIdsFromLines([{ id: 'material', jobId: 'asmt-1' }]), ['asmt-1']);
  // A job listed twice is one job.
  assert.deepEqual(jobIdsFromLines([{ id: 'job-asmt-1' }, { id: 'job-asmt-1' }]), ['asmt-1']);
  assert.deepEqual(jobIdsFromLines([]), []);
});

test('a detached job becomes billable again', () => {
  const before = invoicedJobIds([inv({ id: 'i1', workOrderIds: ['asmt-1', 'asmt-2'] })]);
  assert.ok(before.has('asmt-2'));
  // After saving with asmt-2's line removed, the invoice lists one job.
  const after = invoicedJobIds([inv({ id: 'i1', workOrderIds: jobIdsFromLines([{ id: 'job-asmt-1' }]) })]);
  assert.ok(after.has('asmt-1'));
  assert.ok(!after.has('asmt-2'));
});

// ── Materials stay with the job they were used on ─────────────────────────

test('a batch reads job by job, labor then its materials', () => {
  const lines = [
    { id: 'm2', section: 'material', jobId: 'b', name: 'Patch panel' },
    { id: 'job-a', section: 'labor', jobId: 'a', name: 'Camera swap' },
    { id: 'm1', section: 'material', jobId: 'a', name: 'Cat6' },
    { id: 'job-b', section: 'labor', jobId: 'b', name: 'Rack cleanup' },
  ];
  const ordered = orderLinesByJob(lines, ['a', 'b']).map(l => l.id);
  assert.deepEqual(ordered, ['job-a', 'm1', 'job-b', 'm2']);
});

test('lines tied to no job sit at the end, in the order they were added', () => {
  const lines = [
    { id: 'trip', section: 'material', name: 'Trip charge' },
    { id: 'job-a', section: 'labor', jobId: 'a', name: 'Camera swap' },
    { id: 'disc', section: 'labor', name: 'Goodwill credit' },
  ];
  assert.deepEqual(orderLinesByJob(lines, ['a']).map(l => l.id), ['job-a', 'trip', 'disc']);
});

test('a job not in the batch order still keeps labor before its materials', () => {
  const lines = [
    { id: 'm', section: 'material', jobId: 'z' },
    { id: 'job-z', section: 'labor', jobId: 'z' },
  ];
  assert.deepEqual(orderLinesByJob(lines, []).map(l => l.id), ['job-z', 'm']);
});

// ── Work waiting to be billed ─────────────────────────────────────────────

const wo = (over: Partial<WorkOrder> = {}) =>
  ({ id: 'j1', status: 'completed', source: 'Manual', ...over }) as WorkOrder;

test('only finished, billable, unbilled work is waiting', () => {
  const jobs = [
    wo({ id: 'done' }),
    wo({ id: 'open', status: 'in-progress' }),
    wo({ id: 'fieldnation', source: 'Imported', isImported: true }),
    wo({ id: 'billed' }),
  ];
  const waiting = jobsAwaitingInvoice(jobs, [inv({ workOrderId: 'billed' })]).map(j => j.id);
  assert.deepEqual(waiting, ['done']);
});

test('voiding an invoice puts its jobs back in the queue', () => {
  const jobs = [wo({ id: 'a' })];
  assert.equal(jobsAwaitingInvoice(jobs, [inv({ workOrderId: 'a' })]).length, 0);
  assert.equal(jobsAwaitingInvoice(jobs, [inv({ workOrderId: 'a', status: 'void' })]).length, 1);
});

test('a job can say which invoice it is on', () => {
  const invoices = [inv({ id: 'i1', workOrderIds: ['a', 'b'] }), inv({ id: 'i2', workOrderId: 'c' })];
  assert.equal(invoiceForJob('b', invoices)?.id, 'i1');
  assert.equal(invoiceForJob('c', invoices)?.id, 'i2');
  assert.equal(invoiceForJob('zz', invoices), null);
  // A voided invoice no longer claims it.
  assert.equal(invoiceForJob('a', [inv({ id: 'i1', workOrderIds: ['a'], status: 'void' })]), null);
});
