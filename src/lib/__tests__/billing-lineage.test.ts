import test from 'node:test';
import assert from 'node:assert/strict';
import { fromInvoiceLines, priceTotals, toInvoiceLines, type PriceLine } from '../price-lines';
import { approvedQuoteTotal, depositCreditLine, selectedAddOnLines } from '../quote-deposit';
import { buildProjectFromLead } from '../crm-handoff';
import { quoteEstimate } from '../project-economics';
import { statusForBalance } from '../invoice-balance';
import type { Lead, Quote } from '../types';

const labor: PriceLine = { id: 'labor', name: 'Labor', quantity: 1, unitPrice: 1000, section: 'labor', taxable: false };
const discount = { planId: 'demo', planName: 'Demo', laborPct: 10, materialsPct: 5 };
const q = { id: 'q-1', title: 'Install', quoteNumber: 'Q-1', status: 'approved', lineItems: [], total: 900,
  optionalChoices: [{ title: 'Upgrade', options: [{ id: 'yes', label: 'Install', selected: true, priceAdjustment: 150 }, { id: 'no', label: 'Not selected', selected: false, priceAdjustment: 400 }] }] } as unknown as Quote;
test('deposit credit is applied after discount and survives the invoice editor round trip', () => {
  const lines = [labor, depositCreditLine(300, 'D-1')];
  assert.equal(priceTotals(lines, discount, 0).total, 600);
  assert.equal(priceTotals(fromInvoiceLines(toInvoiceLines(lines)), discount, 0).total, 600);
  assert.equal(priceTotals(lines, discount, 0).discountAmount, 100);
});
test('approved add-ons retain the fixed price and project budget shown to the customer', () => {
  const lines = [labor, ...selectedAddOnLines(q), depositCreditLine(300)];
  assert.equal(priceTotals(fromInvoiceLines(toInvoiceLines(lines)), discount, 0).total, 750);
  assert.equal(approvedQuoteTotal(q), 1050);
  assert.equal(quoteEstimate(q)?.total, 1050);
  const lead = { id: 'lead-1', companyName: 'Demo', estimatedValue: 900 } as Lead;
  assert.equal(buildProjectFromLead(lead, { quote: q, createdBy: 'demo' }).projectBudget, 1050);
});
test('payment reversals reopen the invoice according to due date', () => {
  assert.equal(statusForBalance('paid', 250, 1000, '2027-01-01', '2026-12-23'), 'partial');
  assert.equal(statusForBalance('paid', 1000, 1000, '2027-01-01', '2026-12-23'), 'sent');
  assert.equal(statusForBalance('partial', 1000, 1000, '2026-12-01', '2026-12-23'), 'overdue');
  assert.equal(statusForBalance('void', 0, 1000), null);
  assert.equal(statusForBalance('sent', Number.NaN, 1000), null);
});
