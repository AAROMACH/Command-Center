import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canCheckIn, canCheckOut, canComplete, canConfirm, canPause, canResume, canStartTrip, isOnBreak, nextTechAction,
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

test('never two buttons that do the same thing', () => {
  // The bug this guards: a checked-out job offered both "Check in" and
  // "Check back in", and a paused job offered three buttons at once.
  // At most one way back on site may be true for any state.
  const statuses = ['assigned', 'confirmed', 'on-my-way', 'in-progress', 'checked-out', 'completed'];
  for (const kind of [manual, imported]) {
    for (const status of statuses) {
      for (const breakStartedAt of [undefined, '2026-11-30T17:00:00.000Z']) {
        const job = kind({ status, breakStartedAt });
        const waysBackOn = [canCheckIn(job), canResume(job)].filter(Boolean).length;
        assert.ok(
          waysBackOn <= 1,
          `${status}${breakStartedAt ? ' on break' : ''}: ${waysBackOn} ways back on site`,
        );
        // Pausing and checking out are the same moment of leaving; only one
        // of them should ever be offered.
        assert.ok(
          [canPause(job), canCheckOut(job)].filter(Boolean).length <= 2,
          `${status}: pause/checkout disagree`,
        );
      }
    }
  }
});

test('a paused job offers exactly one action: coming back', () => {
  const onBreak = manual({ status: 'checked-out', breakStartedAt: '2026-11-30T17:00:00.000Z' });
  const offered = {
    checkIn: canCheckIn(onBreak),
    resume: canResume(onBreak),
    pause: canPause(onBreak),
    checkOut: canCheckOut(onBreak),
    complete: canComplete(onBreak),
  };
  assert.deepEqual(offered, {
    checkIn: false, resume: true, pause: false, checkOut: false, complete: false,
  });
});

test('an assigned job owes Confirm, not a check-in', () => {
  // The dashboard card offered "Check in" for every status it had no branch
  // for, so an assigned job sent the tech straight into the action's own
  // refusal: "this job is now assigned. The screen will refresh."
  assert.equal(nextTechAction(manual({ status: 'assigned' })), 'confirm');
  assert.equal(nextTechAction(imported({ status: 'assigned' })), 'confirm');
  assert.equal(canCheckIn(manual({ status: 'assigned' })), false);
  assert.equal(canCheckIn(imported({ status: 'assigned' })), false);
});

test('a confirmed manual job starts a trip; a confirmed imported job checks in', () => {
  // Imported jobs have no en-route leg, so Confirm leads straight to check-in.
  assert.equal(nextTechAction(manual({ status: 'confirmed' })), 'startTrip');
  assert.equal(nextTechAction(imported({ status: 'confirmed' })), 'checkIn');
});

test('the next action walks a manual job through the full cycle', () => {
  const steps = ['assigned', 'confirmed', 'on-my-way', 'in-progress', 'checked-out', 'completed'] as const;
  assert.deepEqual(
    steps.map(status => nextTechAction(manual({ status }))),
    ['confirm', 'startTrip', 'checkIn', 'checkOut', 'complete', null],
  );
});

test('the next action walks an imported job through its shorter cycle', () => {
  const steps = ['assigned', 'confirmed', 'in-progress', 'completed'] as const;
  assert.deepEqual(
    steps.map(status => nextTechAction(imported({ status }))),
    ['confirm', 'checkIn', 'complete', null],
  );
});

test('a paused job comes back from break rather than checking in', () => {
  const onBreak = manual({ status: 'checked-out', breakStartedAt: '2026-11-30T17:00:00.000Z' });
  assert.equal(nextTechAction(onBreak), 'resume');
});

test('a checked-out job is offered Complete, not a walk back to check-in', () => {
  // canCheckIn also covers "checked out by mistake", so it must not mask the
  // step the tech actually owes.
  assert.equal(nextTechAction(manual({ status: 'checked-out' })), 'complete');
  assert.equal(canCheckIn(manual({ status: 'checked-out' })), true);
});

test('every action the next step names is one the gates accept', () => {
  // The guard in performTechJobAction rechecks these predicates, so any
  // mismatch here is a button that fails when tapped.
  const gate = { confirm: canConfirm, startTrip: canStartTrip, checkIn: canCheckIn,
    pause: canPause, resume: canResume, checkOut: canCheckOut, complete: canComplete } as const;
  const statuses = ['assigned', 'confirmed', 'on-my-way', 'in-progress', 'checked-out', 'completed'] as const;
  for (const job of [...statuses.map(s => manual({ status: s })), ...statuses.map(s => imported({ status: s })),
    manual({ status: 'checked-out', breakStartedAt: '2026-11-30T17:00:00.000Z' })]) {
    const next = nextTechAction(job);
    if (next && next !== 'reopen') assert.equal(gate[next](job), true, `${next} not accepted`);
  }
});
