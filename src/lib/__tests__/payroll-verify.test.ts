import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVerified, toggleVerified, unverifiedItems } from '../payroll-verify';
import type { WeeklyLogItem } from '../types';

const item = (over: Partial<WeeklyLogItem> = {}): WeeklyLogItem => ({
  id: 'i1', workOrderId: 'asmt-1', jobPay: 100, isComplete: true,
  isAdminReviewed: false, confirmationStatus: 'confirmed', ...over,
}) as WeeklyLogItem;

test('one click verifies a job the tech confirmed', () => {
  // It used to take two: the first click cleared the tech's confirmation and
  // left the job unverified, so nothing appeared to happen.
  const after = toggleVerified(item())!;
  assert.equal(isVerified(after), true);
  assert.equal(after.confirmationStatus, 'confirmed');
});

test('verifying never edits what the tech said', () => {
  const after = toggleVerified(item())!;
  assert.equal(after.confirmationStatus, item().confirmationStatus);
});

test('clicking again unverifies, and still leaves the tech alone', () => {
  const on = toggleVerified(item())!;
  const off = toggleVerified(on)!;
  assert.equal(isVerified(off), false);
  assert.equal(off.confirmationStatus, 'confirmed');
});

test('a line with no status is recorded as confirmed when verified', () => {
  const after = toggleVerified(item({ confirmationStatus: undefined }))!;
  assert.equal(after.confirmationStatus, 'confirmed');
  assert.equal(isVerified(after), true);
});

test('a disputed job cannot be verified by a tick', () => {
  assert.equal(toggleVerified(item({ confirmationStatus: 'disputed' })), null);
});

test('what still needs payroll before approval', () => {
  const items = [
    item({ id: 'done', isAdminReviewed: true }),
    item({ id: 'todo' }),
    item({ id: 'disputed', confirmationStatus: 'disputed' }),
    item({ id: 'held', payHold: { reason: 'awaiting customer' } as never }),
  ];
  assert.deepEqual(unverifiedItems(items).map(i => i.id), ['todo']);
  assert.deepEqual(unverifiedItems([]), []);
});
