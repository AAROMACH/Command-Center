import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_QUOTE_STATUSES, quoteExpired, quoteLapsed } from '../quote-access';

test('a quote is good through the end of its last day at the office', () => {
  // 03:59 UTC on Oct 7 is still 11:59 PM on Oct 6 in Detroit.
  assert.equal(quoteLapsed('2026-10-06', new Date('2026-10-07T03:59:00Z')), false);
  assert.equal(quoteLapsed('2026-10-06', new Date('2026-10-07T04:01:00Z')), true);
});

test('no date, or one that cannot be read, never expires a quote', () => {
  const now = new Date('2026-10-07T12:00:00Z');
  for (const v of [null, undefined, '', 'soon']) assert.equal(quoteLapsed(v, now), false);
});

test('only a quote still waiting for an answer can run out', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const q = (status: string) => ({ status, expirationDate: '2026-10-06' });
  assert.equal(quoteExpired(q('sent'), now), true);
  assert.equal(quoteExpired(q('viewed'), now), true);
  assert.equal(quoteExpired(q('approved'), now), false);
  assert.equal(quoteExpired({ status: 'expired', expirationDate: null }, now), true);
});

test('the security rules let clients read exactly the statuses the client page asks for', () => {
  const rules = readFileSync('firestore.rules', 'utf8');
  const list = /function clientVisibleQuote\(\) \{\s*return resource\.data\.status in \[([^\]]+)\]/.exec(rules)?.[1] || '';
  assert.deepEqual([...list.matchAll(/'(\w+)'/g)].map(m => m[1]).sort(), [...CLIENT_QUOTE_STATUSES].sort());
  assert.ok(!(CLIENT_QUOTE_STATUSES as string[]).includes('draft'));
});
