import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLockedLog, logDisplayStatus, pickPrimaryLog } from '../weekly-log-core';
import type { WeeklyLog } from '../types';

const log = (over: Partial<WeeklyLog> & { paid?: boolean } = {}) =>
  ({ id: 'l1', techId: 't1', weekOf: '12-01-2026', status: 'Draft', items: [], ...over } as WeeklyLog);

test('a paid log reads as Paid, not Approved', () => {
  // `paid` is a flag on top of status 'Approved', so anything grouping logs
  // by status alone counts paid money as approved — which is what put paid
  // payroll in the Approved card on the audit page.
  assert.equal(logDisplayStatus(log({ status: 'Approved', paid: true })), 'Paid');
  assert.equal(logDisplayStatus(log({ status: 'Approved' })), 'Approved');
  assert.equal(logDisplayStatus(log({ status: 'Approved', paid: false })), 'Approved');
});

test('the other statuses pass through unchanged', () => {
  assert.equal(logDisplayStatus(log({ status: 'Draft' })), 'Draft');
  assert.equal(logDisplayStatus(log({ status: 'Submitted' })), 'Submitted');
  assert.equal(logDisplayStatus(log({ status: 'Rejected' })), 'Rejected');
});

test('paid only matters once a log is approved', () => {
  // A paid flag on an unapproved log is a data error, not a Paid log; saying
  // "Paid" there would hide money that never cleared approval.
  assert.equal(logDisplayStatus(log({ status: 'Submitted', paid: true })), 'Submitted');
  assert.equal(logDisplayStatus(log({ status: 'Draft', paid: true })), 'Draft');
});

test('a missing log or status reads as empty, not as a status', () => {
  assert.equal(logDisplayStatus(null), '');
  assert.equal(logDisplayStatus(undefined), '');
  assert.equal(logDisplayStatus(log({ status: undefined as never })), '');
});

test('pending, approved and paid never count the same log twice', () => {
  // The audit page sums three cards off this; overlapping buckets would
  // report the same dollars in two of them.
  const logs = [
    log({ id: 'a', status: 'Submitted' }),
    log({ id: 'b', status: 'Approved' }),
    log({ id: 'c', status: 'Approved', paid: true }),
    log({ id: 'd', status: 'Draft' }),
    log({ id: 'e', status: 'Rejected' }),
  ];
  const bucket = (s: string) => logs.filter(l => logDisplayStatus(l) === s).map(l => l.id);
  assert.deepEqual(bucket('Submitted'), ['a']);
  assert.deepEqual(bucket('Approved'), ['b']);
  assert.deepEqual(bucket('Paid'), ['c']);
  // Every log lands in exactly one bucket.
  const all = ['Submitted', 'Approved', 'Paid', 'Draft', 'Rejected'].flatMap(bucket);
  assert.equal(new Set(all).size, logs.length);
});

test('an approved, paid or archived log is locked for editing', () => {
  assert.equal(isLockedLog(log({ status: 'Approved' })), true);
  assert.equal(isLockedLog(log({ status: 'Submitted', paid: true })), true);
  assert.equal(isLockedLog(log({ status: 'Draft', archived: true } as never)), true);
  assert.equal(isLockedLog(log({ status: 'Submitted' })), false);
  assert.equal(isLockedLog(log({ status: 'Draft' })), false);
});

test('the primary of a duplicate pair is the one furthest along', () => {
  const draft = log({ id: 'd', status: 'Draft', items: [{ workOrderId: 'w1' }] as never });
  const approved = log({ id: 'a', status: 'Approved' });
  assert.equal(pickPrimaryLog([draft, approved]).id, 'a');
  assert.equal(pickPrimaryLog([approved, draft]).id, 'a');
});

test('between two logs at the same stage, the fuller one wins', () => {
  // Keeping the emptier one would drop work the tech had already entered.
  const thin = log({ id: 'thin', status: 'Submitted', items: [{ workOrderId: 'w1' }] as never });
  const full = log({ id: 'full', status: 'Submitted', items: [{ workOrderId: 'w1' }, { workOrderId: 'w2' }] as never });
  assert.equal(pickPrimaryLog([thin, full]).id, 'full');
});
