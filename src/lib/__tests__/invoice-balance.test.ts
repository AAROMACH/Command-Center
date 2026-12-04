import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  invoiceBalance, invoicePaid, isOpenInvoice, isIssuedInvoice, outstandingTotal, statusForBalance,
} from '../invoice-balance';
import type { Invoice } from '../types';

const inv = (over: Partial<Invoice> = {}) => ({
  id: 'inv-1', invoiceNumber: 'INV-1042', clientId: 'c1', clientName: 'ReliaSource',
  issueDate: '2026-11-03', dueDate: '2026-12-03', status: 'sent',
  lineItems: [], subtotal: 10000, tax: 0, total: 10000,
  ...over,
}) as Invoice;

// ── What counts as outstanding ───────────────────────────────────────────────

test('open invoices are sent, partial and overdue', () => {
  assert.equal(isOpenInvoice(inv({ status: 'sent' })), true);
  assert.equal(isOpenInvoice(inv({ status: 'partial' })), true);
  assert.equal(isOpenInvoice(inv({ status: 'overdue' })), true);
  assert.equal(isOpenInvoice(inv({ status: 'paid' })), false);
  assert.equal(isOpenInvoice(inv({ status: 'draft' })), false);
  assert.equal(isOpenInvoice(inv({ status: 'void' })), false);
});

test('a part-paid invoice counts as issued', () => {
  assert.equal(isIssuedInvoice(inv({ status: 'partial' })), true);
  assert.equal(isIssuedInvoice(inv({ status: 'draft' })), false);
});

// ── The A/R overstatement this change fixes ─────────────────────────────────

test('outstanding is the remaining balance, not the invoice total', () => {
  // $10,000 invoice, $7,000 collected: A/R is $3,000. Summing total gave $10,000.
  const partial = inv({ status: 'partial', amountPaid: 7000 });
  assert.equal(invoicePaid(partial), 7000);
  assert.equal(invoiceBalance(partial), 3000);
  assert.equal(outstandingTotal([partial]), 3000);
});

test('outstanding ignores drafts, paid and void', () => {
  const list = [
    inv({ id: 'a', status: 'sent' }),                            // 10000 owed
    inv({ id: 'b', status: 'partial', amountPaid: 7000 }),       //  3000 owed
    inv({ id: 'c', status: 'overdue', amountPaid: 2500 }),       //  7500 owed
    inv({ id: 'd', status: 'paid' }),                            //     0
    inv({ id: 'e', status: 'draft' }),                           //     0
    inv({ id: 'f', status: 'void' }),                            //     0
  ];
  assert.equal(outstandingTotal(list), 20500);
});

// ── Falling back when amountPaid was never written ──────────────────────────

test('balance comes from the QuickBooks balance when amountPaid is unset', () => {
  const fromQbo = inv({ status: 'partial', qbo: { id: '42', balance: 2500 } });
  assert.equal(invoicePaid(fromQbo), 7500);
  assert.equal(invoiceBalance(fromQbo), 2500);
});

test('amountPaid wins over the QuickBooks balance', () => {
  // A part payment taken outside QuickBooks, before the next sync.
  const both = inv({ status: 'partial', amountPaid: 6000, qbo: { id: '42', balance: 4000 } });
  assert.equal(invoiceBalance(both), 4000);
  const diverged = inv({ status: 'partial', amountPaid: 9000, qbo: { id: '42', balance: 4000 } });
  assert.equal(invoiceBalance(diverged), 1000);
});

test('invoices that predate part payments still read correctly', () => {
  // No amountPaid, no qbo link — every invoice marked paid before this shipped.
  assert.equal(invoicePaid(inv({ status: 'paid' })), 10000);
  assert.equal(invoiceBalance(inv({ status: 'paid' })), 0);
  assert.equal(invoicePaid(inv({ status: 'sent' })), 0);
  assert.equal(invoiceBalance(inv({ status: 'sent' })), 10000);
});

test('a paid invoice owes nothing even with a stale balance on it', () => {
  const stale = inv({ status: 'paid', amountPaid: 7000, qbo: { id: '42', balance: 3000 } });
  assert.equal(invoiceBalance(stale), 0);
  assert.equal(invoicePaid(stale), 10000);
});

test('void owes nothing and has paid nothing', () => {
  assert.equal(invoiceBalance(inv({ status: 'void', amountPaid: 4000 })), 0);
  assert.equal(invoicePaid(inv({ status: 'void', amountPaid: 4000 })), 0);
});

// ── Bad data can't produce a nonsense figure ────────────────────────────────

test('balance is never negative and never exceeds the total', () => {
  assert.equal(invoiceBalance(inv({ status: 'partial', amountPaid: 12000 })), 0);
  assert.equal(invoiceBalance(inv({ status: 'partial', amountPaid: -500 })), 10000);
  assert.equal(invoicePaid(inv({ status: 'partial', amountPaid: 12000 })), 10000);
  assert.equal(invoicePaid(inv({ status: 'partial', amountPaid: -500 })), 0);
});

test('a zero-total invoice owes nothing', () => {
  assert.equal(invoiceBalance(inv({ status: 'sent', total: 0 })), 0);
  assert.equal(outstandingTotal([inv({ status: 'sent', total: 0 })]), 0);
});

// ── How a QuickBooks balance becomes a status ───────────────────────────────

test('a zero balance means paid', () => {
  assert.equal(statusForBalance('sent', 0, 10000), 'paid');
  assert.equal(statusForBalance('partial', 0, 10000), 'paid');
  assert.equal(statusForBalance('overdue', 0, 10000), 'paid');
});

test('a balance below the total means partial', () => {
  assert.equal(statusForBalance('sent', 3000, 10000), 'partial');
  assert.equal(statusForBalance('overdue', 3000, 10000), 'partial');
});

test('nothing changes when the status already matches', () => {
  // A second part payment: the balance moved, the status didn't.
  assert.equal(statusForBalance('partial', 1500, 10000), null);
  assert.equal(statusForBalance('paid', 0, 10000), null);
});

test('a full balance leaves the status alone', () => {
  // Nothing has come in. Sent vs overdue is the due date's business.
  assert.equal(statusForBalance('sent', 10000, 10000), null);
  assert.equal(statusForBalance('overdue', 10000, 10000), null);
});

test('a zero-total QuickBooks invoice is never marked paid', () => {
  // Guards the old `TotalAmt > 0` check: an empty invoice isn't a payment.
  assert.equal(statusForBalance('sent', 0, 0), null);
});
