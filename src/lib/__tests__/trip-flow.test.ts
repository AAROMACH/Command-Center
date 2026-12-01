import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canCheckIn, canCheckOut, canComplete, canPause, canResume, isOnBreak,
} from '../trip-flow';

const manual = (over: Record<string, unknown> = {}) =>
  ({ status: 'in-progress', source: 'Manual', ...over }) as never;
// isImported keys off the Field Nation work order id / imported source.
const imported = (over: Record<string, unknown> = {}) =>
  ({ status: 'in-progress', source: 'Imported', isImported: true, externalWorkOrderId: 'FN-123', ...over }) as never;

test('a manual job can take a break while on site', () => {
  assert.equal(canPause(manual()), true);
  assert.equal(canPause(manual({ status: 'confirmed' })), false);
  assert.equal(canPause(manual({ status: 'checked-out' })), false);
});

test('Field Nation jobs never pause — their clock is tracked off-app', () => {
  assert.equal(canPause(imported()), false);
  assert.equal(canResume(imported({ status: 'checked-out', breakStartedAt: '2026-11-30T17:00:00.000Z' })), false);
});

test('a break is told apart from a real check-out', () => {
  const onBreak = manual({ status: 'checked-out', breakStartedAt: '2026-11-30T17:00:00.000Z' });
  const doneForNow = manual({ status: 'checked-out' });

  assert.equal(isOnBreak(onBreak), true);
  assert.equal(isOnBreak(doneForNow), false);

  // On a break the way back is Play, and Check In does not also appear.
  assert.equal(canResume(onBreak), true);
  assert.equal(canCheckIn(onBreak), false);

  // After a real check-out there is no break to come back from.
  assert.equal(canResume(doneForNow), false);
  // Check In stays available in case someone checked out by mistake.
  assert.equal(canCheckIn(doneForNow), true);
});

test('on a break the only way forward is coming back', () => {
  const onBreak = manual({ status: 'checked-out', breakStartedAt: '2026-11-30T17:00:00.000Z' });
  // Offering Complete beside Back from break asks the tech to choose between
  // resuming and finishing work they have not finished.
  assert.equal(canResume(onBreak), true);
  assert.equal(canComplete(onBreak), false);
  assert.equal(canCheckIn(onBreak), false);
  assert.equal(canCheckOut(onBreak), false);

  // Completing is available again once they are properly checked out.
  assert.equal(canComplete(manual({ status: 'checked-out' })), true);
});

test('the normal cycle still works', () => {
  assert.equal(canCheckIn(manual({ status: 'on-my-way' })), true);
  assert.equal(canCheckOut(manual({ status: 'in-progress' })), true);
  assert.equal(canCheckIn(imported({ status: 'confirmed' })), true);
  assert.equal(canCheckOut(imported({ status: 'in-progress' })), false);
});
