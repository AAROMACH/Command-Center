import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryId, staffPayDueForWeek, staffPayWeekTotals, summarizePlan, type StaffPayEntry, type StaffPayPlan } from '../staff-pay';
import { pickPrimaryLog, pickStaffBankLog } from '../weekly-log-core';
import type { WeeklyLog } from '../types';

const WEEK = '11-30-2026';

const plan = (over: Partial<StaffPayPlan>): StaffPayPlan => ({
  id: 'p1', personId: 'me', personName: 'Corey', kind: 'recurring',
  label: 'COO weekly pay', weeklyAmount: 1500, startWeek: '11-02-2026',
  active: true, createdAt: '', createdBy: '', ...over,
});

const entry = (over: Partial<StaffPayEntry>): StaffPayEntry => ({
  id: 'e1', planId: 'p1', personId: 'me', weekOf: WEEK,
  scheduled: 1500, paid: 1500, status: 'paid', by: 'Payroll', at: '', ...over,
});

test('a weekly log shows what this person is owed outside their jobs', () => {
  const due = staffPayDueForWeek([plan({})], [], 'me', WEEK);
  assert.equal(due.length, 1);
  assert.equal(due[0].scheduled, 1500);
  assert.equal(due[0].entry, null);
});

test('another person\'s plans never appear on this log', () => {
  assert.deepEqual(staffPayDueForWeek([plan({ personId: 'someone' })], [], 'me', WEEK), []);
});

test('an installment is capped at what is left to pay', () => {
  const app = plan({ id: 'app', kind: 'installment', label: 'App build', weeklyAmount: 500, total: 1200, startWeek: '11-16-2026' });
  // Weeks: 11-16 (500), 11-23 (500), 11-30 (200 left).
  assert.equal(staffPayDueForWeek([app], [], 'me', WEEK)[0].scheduled, 200);
});

test('a paused week owes nothing', () => {
  const paused = plan({ pauses: [{ from: '11-23-2026', to: '12-07-2026' }] });
  assert.deepEqual(staffPayDueForWeek([paused], [], 'me', WEEK), []);
});

test('an inactive plan drops off, but a week already recorded still shows', () => {
  assert.deepEqual(staffPayDueForWeek([plan({ active: false })], [], 'me', WEEK), []);
  const recorded = staffPayDueForWeek([plan({ active: false })], [entry({})], 'me', WEEK);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].entry?.paid, 1500);
});

test('a balance plan is not due in any particular week', () => {
  // It is paid from the panel against the balance, not ticked off a log.
  assert.deepEqual(staffPayDueForWeek([plan({ kind: 'balance', total: 2000 })], [], 'me', WEEK), []);
});

test('totals say what payroll still has to act on', () => {
  const plans = [plan({}), plan({ id: 'app', kind: 'installment', label: 'App build', weeklyAmount: 500, total: 2000, startWeek: '11-30-2026' })];

  const nothingDone = staffPayWeekTotals(staffPayDueForWeek(plans, [], 'me', WEEK));
  assert.deepEqual(nothingDone, { scheduled: 2000, paid: 0, outstanding: 2000, openCount: 2 });

  // The draw paid in full, the app build paid down by 200.
  const part = staffPayWeekTotals(staffPayDueForWeek(plans, [
    entry({}),
    entry({ id: 'e2', planId: 'app', scheduled: 500, paid: 200 }),
  ], 'me', WEEK));
  assert.deepEqual(part, { scheduled: 2000, paid: 1700, outstanding: 300, openCount: 0 });
});

test('a skipped week counts as settled, not outstanding work for payroll', () => {
  const skipped = entry({ paid: 1500, status: 'skipped' });
  const t = staffPayWeekTotals(staffPayDueForWeek([plan({})], [skipped], 'me', WEEK));
  assert.equal(t.openCount, 0);
  assert.equal(t.paid, 0);
  assert.equal(summarizePlan(plan({}), [skipped], WEEK).paidTotal, 0);
});

test('the current weekly decision wins over a duplicate legacy entry regardless of date format', () => {
  const staffPlan = plan({});
  const oldPayment = entry({ weekOf: '2026-11-30', at: '2026-11-30T12:00:00Z' });
  const skipped = entry({ id: entryId(staffPlan.id, WEEK), status: 'skipped', paid: 0 });
  for (const entries of [[skipped, oldPayment], [oldPayment, skipped]]) {
    const due = staffPayDueForWeek([staffPlan], entries, 'me', '2026-11-30');
    assert.equal(due.length, 1);
    assert.equal(due[0].entry, skipped);
    assert.equal(staffPayWeekTotals(due).paid, 0);
    const summary = summarizePlan(staffPlan, entries, WEEK);
    assert.equal(summary.paidTotal, 0);
    assert.equal(summary.banked, 1500);
  }
});

test('Staff bank belongs to one log when the person has other logs for the same week', () => {
  const submitted = { id: 'submitted', techId: 'me', weekOf: WEEK, status: 'Submitted' } as WeeklyLog;
  const extra = { ...submitted, id: 'extra', status: 'Draft' as const };
  const paid = { ...submitted, id: 'paid', status: 'Approved' as const, paid: true };
  assert.equal(pickStaffBankLog([extra, submitted]), pickPrimaryLog([extra, submitted]));
  assert.equal(pickStaffBankLog([extra, submitted]), submitted);
  assert.equal(pickStaffBankLog([extra, submitted, paid]), paid);
});
