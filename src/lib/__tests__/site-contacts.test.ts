import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPhone, matchStoredContact, normalizePhone, siteContactChoices,
} from '../site-contacts';
import type { ClientContact } from '../types';

const contact = (over: Partial<ClientContact>): ClientContact => ({
  id: 'c1', clientId: 'client-1', name: 'Someone', contactType: 'main',
  phone: '3135550000', createdAt: '2026-01-01T00:00:00.000Z', ...over,
});

test('phone formatting and comparison', () => {
  assert.equal(formatPhone('3135550142'), '(313) 555-0142');
  assert.equal(formatPhone('+1 313 555 0142'), '(313) 555-0142');
  // Not ten digits: left exactly as typed rather than mangled.
  assert.equal(formatPhone('x4821'), 'x4821');
  assert.equal(formatPhone(''), '');
  // The digits are the identity, however they were written.
  assert.equal(normalizePhone('(313) 555-0142'), normalizePhone('+1-313-555-0142'));
});

test('a contact with no usable phone is not offered', () => {
  const choices = siteContactChoices([
    contact({ id: 'a', name: 'No Number', phone: '' }),
    contact({ id: 'b', name: 'Ext Only', phone: 'x4821' }),
    contact({ id: 'c', name: 'Reachable', phone: '3135550142' }),
  ]);
  assert.deepEqual(choices.map(c => c.id), ['c']);
});

test('site people outrank billing people', () => {
  const choices = siteContactChoices([
    contact({ id: 'ap', name: 'Accounts', contactType: 'accounts_payable', phone: '3135550001' }),
    contact({ id: 'site', name: 'Door Person', contactType: 'site', phone: '3135550002' }),
    contact({ id: 'main', name: 'Front Desk', contactType: 'main', phone: '3135550003' }),
  ]);
  // Whoever can actually open the door comes first; AP comes last.
  assert.equal(choices[0].id, 'site');
  assert.equal(choices[choices.length - 1].id, 'ap');
});

test('someone pinned to this job\'s site comes first', () => {
  const choices = siteContactChoices([
    contact({ id: 'site-wide', name: 'Regional', contactType: 'site', phone: '3135550001' }),
    contact({ id: 'here', name: 'This Building', contactType: 'main', siteId: 'site-7', phone: '3135550002' }),
    contact({ id: 'elsewhere', name: 'Other Building', contactType: 'site', siteId: 'site-9', phone: '3135550003' }),
  ], { siteId: 'site-7' });

  assert.equal(choices[0].id, 'here');
  assert.equal(choices[0].atThisSite, true);
  // Pinned to a different building is worse than not pinned at all.
  assert.equal(choices[choices.length - 1].id, 'elsewhere');
});

test('with no site in hand, a pinned contact is no worse than an unpinned one', () => {
  const choices = siteContactChoices([
    contact({ id: 'pinned', name: 'Pinned', contactType: 'site', siteId: 'site-9', phone: '3135550001' }),
    contact({ id: 'billing', name: 'Billing', contactType: 'billing', phone: '3135550002' }),
  ]);
  assert.equal(choices[0].id, 'pinned');
});

test('a primary breaks a tie within the same role', () => {
  const choices = siteContactChoices([
    contact({ id: 'b', name: 'Bob', contactType: 'site', phone: '3135550001' }),
    contact({ id: 'a', name: 'Alice', contactType: 'site', phone: '3135550002', isPrimary: true }),
  ]);
  assert.equal(choices[0].id, 'a');
});

test('a number already on the form is recognised as someone on record', () => {
  const choices = siteContactChoices([
    contact({ id: 'x', name: 'Dave Kowalski', contactType: 'site', phone: '3135550142' }),
  ]);
  // However the extraction wrote it.
  assert.equal(matchStoredContact(choices, { phone: '+1 (313) 555-0142' })?.id, 'x');
  // By name when there is no number yet.
  assert.equal(matchStoredContact(choices, { name: 'dave kowalski' })?.id, 'x');
  // A stranger is a stranger.
  assert.equal(matchStoredContact(choices, { phone: '3135559999', name: 'Nobody' }), null);
  assert.equal(matchStoredContact(choices, {}), null);
});

test('the phone wins over the name when they disagree', () => {
  const choices = siteContactChoices([
    contact({ id: 'x', name: 'Dave Kowalski', contactType: 'site', phone: '3135550142' }),
    contact({ id: 'y', name: 'Jan Reed', contactType: 'site', phone: '3135550199' }),
  ]);
  // Someone retyped the wrong name against Jan's number; the digits decide.
  assert.equal(matchStoredContact(choices, { name: 'Dave Kowalski', phone: '3135550199' })?.id, 'y');
});
