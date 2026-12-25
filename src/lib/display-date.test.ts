import test from 'node:test';
import assert from 'node:assert/strict';
import { displayDate } from './display-date';

test('one date format whichever way it was saved', () => {
  assert.equal(displayDate('2026-10-06'), 'Oct 6, 2026');
  assert.equal(displayDate('10-06-2026'), 'Oct 6, 2026');
  assert.equal(displayDate('10/06/2026'), 'Oct 6, 2026');
  assert.equal(displayDate(''), '—');
  assert.equal(displayDate(null, 'TBD'), 'TBD');
  assert.equal(displayDate('next week'), 'next week');
});
