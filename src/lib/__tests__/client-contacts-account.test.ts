import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNT_CONTACT_ID, accountContact, isAccountContact, seedContactFor, withAccountContact,
} from '../client-contacts';
import type { ClientContact, Technician } from '../types';

const client = (over: Partial<Technician> = {}) => ({
  id: 'cli-1', name: 'Dana Reyes', email: 'dana@acme.com', phone: '(313) 555-0142',
  clientCompany: 'Acme Networks', ...over,
}) as Technician;

const stored = (over: Partial<ClientContact> = {}): ClientContact => ({
  id: 'c1', clientId: 'cli-1', name: 'Someone Else', contactType: 'site',
  email: 'other@acme.com', createdAt: '2026-01-01T00:00:00.000Z', ...over,
});

test('the account holder becomes a contact', () => {
  const c = accountContact(client())!;
  assert.equal(c.name, 'Dana Reyes');
  assert.equal(c.email, 'dana@acme.com');
  assert.equal(c.phone, '(313) 555-0142');
  assert.equal(c.isPrimary, true);
  assert.equal(c.contactType, 'main');
  assert.ok(isAccountContact(c));
});

test('a client with nothing to show produces no contact', () => {
  assert.equal(accountContact({ id: 'x' } as Technician), null);
  assert.equal(accountContact(null), null);
});

test('an account with only an email still shows, named by it', () => {
  const c = accountContact(client({ name: '' }))!;
  assert.equal(c.name, 'dana@acme.com');
});

test('the reported case: the contact entered at creation is listed', () => {
  // A client made with a name and an email, and no contact rows at all —
  // the Contacts tab used to be empty for exactly this client.
  const list = withAccountContact(client(), []);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Dana Reyes');
});

test('the account holder is not listed twice', () => {
  // Added by hand with the same address.
  const byEmail = withAccountContact(client(), [stored({ email: 'dana@acme.com', name: 'D. Reyes' })]);
  assert.equal(byEmail.length, 1);
  assert.ok(!isAccountContact(byEmail[0]));

  // Or the same name, case and spacing aside.
  const byName = withAccountContact(client(), [stored({ email: '', name: '  dana reyes ' })]);
  assert.equal(byName.length, 1);

  // A different person is left alone.
  const other = withAccountContact(client(), [stored()]);
  assert.equal(other.length, 2);
  assert.equal(other[0].id, ACCOUNT_CONTACT_ID);
});

test('site never decides who is in the list', () => {
  const list = withAccountContact(client(), [
    stored({ id: 'a', name: 'A', siteId: 'site-1' }),
    stored({ id: 'b', name: 'B', siteId: 'site-2' }),
    stored({ id: 'c', name: 'C' }),
  ]);
  // Account holder plus all three, whatever site they are pinned to.
  assert.equal(list.length, 4);
});

test('creation seeds a real contact, but only with an address to seed', () => {
  const seed = seedContactFor(client())!;
  assert.equal(seed.name, 'Dana Reyes');
  assert.equal(seed.email, 'dana@acme.com');
  assert.equal(seed.isPrimary, true);
  assert.ok(seed.createdAt);
  // Nothing to send to means nothing worth storing.
  assert.equal(seedContactFor(client({ email: '' })), null);
});
