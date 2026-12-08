import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceActionSlot, quoteStatusDate, shortDate, showsExpiry } from '../doc-list-info';
import type { Invoice, Quote } from '../types';

const quote = (over: Partial<Quote>) => ({
  id: 'q1', status: 'draft', createdAt: '2026-11-01T15:00:00.000Z', ...over,
} as Quote);

const invoice = (over: Partial<Invoice>) => ({
  id: 'i1', status: 'draft', ...over,
} as Invoice);

test('a bare date is read in local time, not as a UTC instant', () => {
  // The whole point: '2026-12-07' must not come back as Dec 6 west of UTC.
  assert.equal(shortDate('2026-12-07'), 'Dec 7, 2026');
});

test('no date in, nothing out', () => {
  assert.equal(shortDate(''), '');
  assert.equal(shortDate(null), '');
  assert.equal(shortDate('not a date'), '');
});

test('each status shows its own date, not the created date', () => {
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'sent', sentAt: '2026-11-20T12:00:00.000Z' })),
    { label: 'Sent', text: 'Nov 20, 2026' });
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'approved', approvedAt: '2026-11-25T12:00:00.000Z' })),
    { label: 'Approved', text: 'Nov 25, 2026' });
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'rejected', rejectedAt: '2026-11-26T12:00:00.000Z' })),
    { label: 'Rejected', text: 'Nov 26, 2026' });
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'expired', expirationDate: '2026-12-01' })),
    { label: 'Expired', text: 'Dec 1, 2026' });
});

test('a draft is identifiable by its created date', () => {
  assert.deepEqual(quoteStatusDate(quote({})), { label: 'Created', text: 'Nov 1, 2026' });
});

test('an invoiced quote still reports when it was approved', () => {
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'converted_to_invoice', approvedAt: '2026-11-25T12:00:00.000Z' })),
    { label: 'Approved', text: 'Nov 25, 2026' });
});

test('a status date missing on an older quote falls back instead of blanking', () => {
  // Quotes marked sent before sentAt was written still have to say something.
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'sent', sentAt: null })),
    { label: 'Sent', text: 'Nov 1, 2026' });
  assert.equal(quoteStatusDate(quote({ status: 'draft', createdAt: '' })), null);
});

test('viewed prefers the view date and falls back to the send date', () => {
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'viewed', viewedAt: '2026-11-22T12:00:00.000Z', sentAt: '2026-11-20T12:00:00.000Z' })),
    { label: 'Viewed', text: 'Nov 22, 2026' });
  assert.deepEqual(
    quoteStatusDate(quote({ status: 'viewed', viewedAt: null, sentAt: '2026-11-20T12:00:00.000Z' })),
    { label: 'Sent', text: 'Nov 20, 2026' });
});

test('expiry is only worth showing while the quote can still expire', () => {
  assert.equal(showsExpiry(quote({ expirationDate: '2026-12-31' })), true);
  assert.equal(showsExpiry(quote({ status: 'sent', expirationDate: '2026-12-31' })), true);
  // Already expired — the status date says Expired; repeating it is noise.
  assert.equal(showsExpiry(quote({ status: 'expired', expirationDate: '2026-12-31' })), false);
  assert.equal(showsExpiry(quote({ status: 'approved', expirationDate: '2026-12-31' })), false);
  assert.equal(showsExpiry(quote({ status: 'draft', expirationDate: null })), false);
});

test('review and send are never the same invoice, so each gets its own column', () => {
  const draft = invoice({ status: 'draft' });
  assert.equal(invoiceActionSlot(draft, { approver: false }), 'review');
  // An approver can send a draft straight out — sending is their approval.
  assert.equal(invoiceActionSlot(draft, { approver: true }), 'send');
  const approved = invoice({ status: 'draft', approval: { status: 'approved' } as any });
  assert.equal(invoiceActionSlot(approved, { approver: false }), 'send');
  assert.equal(invoiceActionSlot(invoice({ status: 'sent' }), { approver: false }), 'send');
  assert.equal(invoiceActionSlot(invoice({ status: 'paid' }), { approver: true }), 'send');
});

test('a voided invoice has no action at all', () => {
  assert.equal(invoiceActionSlot(invoice({ status: 'void' }), { approver: true }), 'none');
});

test('sales sees a waiting note until the office approves', () => {
  const draft = invoice({ status: 'draft' });
  assert.equal(invoiceActionSlot(draft, { salesMode: true }), 'waiting');
  // Sales with Create invoices may submit their own draft for approval.
  assert.equal(invoiceActionSlot(draft, { salesMode: true, salesCanSubmit: true }), 'review');
  assert.equal(invoiceActionSlot(invoice({ status: 'sent' }), { salesMode: true }), 'send');
});
