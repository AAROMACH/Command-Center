import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkedItemDecision } from '../linked-item';
import { entityHref } from '../notification-links';

// The same function the hook calls, so these cannot drift apart.
const decide = (id: string | null, rows: string[], handled: string | null = null) =>
  linkedItemDecision({ id, hasRows: rows.length > 0, found: !!id && rows.includes(id), handled });

test('nothing in the address means nothing happens', () => {
  assert.equal(decide(null, ['a']), 'nothing');
});

test('it waits for the rows instead of giving up', () => {
  // The list subscribes to Firestore, so the first render has no rows at all.
  // Treating that as "not found" would clear the link before it could work.
  assert.equal(decide('a', []), 'wait');
  assert.equal(decide('a', ['a']), 'open');
});

test('an item that is not there is reported, not retried forever', () => {
  assert.equal(decide('gone', ['a', 'b']), 'missing');
});

test('the same item is not reopened once it has been handled', () => {
  // Otherwise every Firestore snapshot would reopen the dialog over whoever
  // had just closed it.
  assert.equal(decide('a', ['a'], 'a'), 'nothing');
});

test('a second notification opens the item it names', () => {
  // The bell pushes a new address while the page stays mounted. This was the
  // case that silently did nothing: alert about A, close it, alert about B.
  assert.equal(decide('b', ['a', 'b'], 'a'), 'open');
  // Including when the second one is not in the list.
  assert.equal(decide('gone', ['a', 'b'], 'a'), 'missing');
});

test('a waiting list is still waiting on a second notification', () => {
  // A new id must not be dismissed just because an earlier one was handled.
  assert.equal(decide('b', [], 'a'), 'wait');
});

test('an invoice alert names both the tab and the invoice', () => {
  // The invoices panel only exists while its tab is active, so the tab has to
  // come across too or the invoice never gets a chance to open.
  const url = new URL(entityHref('admin', 'invoice', 'inv9'), 'https://x');
  assert.equal(url.searchParams.get('tab'), 'invoices');
  assert.equal(url.searchParams.get('invoice'), 'inv9');
});
