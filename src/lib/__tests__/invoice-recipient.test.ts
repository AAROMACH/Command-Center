import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRecipient } from '../client-contacts';
import type { ClientContact, Technician } from '../types';

const client = (over: Partial<Technician> = {}) =>
  ({ id: 'cli-1', name: 'Dana Reyes', email: 'dana@acme.com', clientCompany: 'Acme', ...over }) as Technician;

const contact = (over: Partial<ClientContact>): ClientContact => ({
  id: 'c1', clientId: 'cli-1', name: 'Someone', contactType: 'main',
  email: 'someone@acme.com', createdAt: '', ...over,
});

test('a billing address beats the primary contact on an invoice', () => {
  // The manager we deal with is not the person who pays the bills.
  const r = resolveRecipient('invoice', client({ billingEmail: 'ap@acme.com' }), [
    contact({ id: 'main', name: 'Dana Reyes', contactType: 'main', email: 'dana@acme.com', isPrimary: true }),
  ]);
  assert.equal(r.email, 'ap@acme.com');
  assert.equal(r.reason, 'Client billing email');
});

test('a person who handles billing beats a bare address', () => {
  const r = resolveRecipient('invoice', client({ billingEmail: 'ap@acme.com' }), [
    contact({ id: 'ap', name: 'Pat Books', contactType: 'accounts_payable', email: 'pat@acme.com' }),
  ]);
  assert.equal(r.email, 'pat@acme.com');
  assert.equal(r.contact?.id, 'ap');
});

test('the primary contact is the fallback when no billing address exists', () => {
  const r = resolveRecipient('invoice', client(), [
    contact({ id: 'main', name: 'Dana Reyes', contactType: 'main', email: 'dana@acme.com', isPrimary: true }),
  ]);
  assert.equal(r.email, 'dana@acme.com');
  assert.equal(r.contact?.id, 'main');
});

test('a contact chosen by hand for invoices still wins', () => {
  const r = resolveRecipient('invoice',
    client({ billingEmail: 'ap@acme.com', billingContactId: 'chosen' }),
    [contact({ id: 'chosen', name: 'Chris', contactType: 'main', email: 'chris@acme.com' })]);
  assert.equal(r.email, 'chris@acme.com');
});

test('a quote still goes to the person who asked for it', () => {
  // Billing email must not hijack quotes — only invoices.
  const r = resolveRecipient('quote', client({ billingEmail: 'ap@acme.com' }), [
    contact({ id: 'dm', name: 'Dana', contactType: 'decision_maker', email: 'dana@acme.com' }),
  ]);
  assert.equal(r.email, 'dana@acme.com');
});

test('with nothing on file it falls back to the sign-in email', () => {
  const r = resolveRecipient('invoice', client(), []);
  assert.equal(r.email, 'dana@acme.com');
  assert.match(r.reason, /sign-in email/);
});
