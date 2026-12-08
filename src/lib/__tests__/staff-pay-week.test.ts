import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryId, staffBankPaidByLog, staffPayDueForWeek, staffPayWeekTotals, summarizePlan, type StaffPayEntry, type StaffPayPlan } from '../staff-pay';
import { pickPrimaryLog, pickStaffBankLog, staffBankLogForWeek } from '../weekly-log-core';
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

test('paused weeks remain in history, are not due, and resume on the selected week', () => {
  const resumed = '12-07-2026';
  const paused = plan({ active: false, pauses: [{ from: '11-23-2026', to: null }] });
  assert.deepEqual(staffPayDueForWeek([paused], [], 'me', WEEK), []);
  assert.equal(staffPayDueForWeek([paused], [], 'me', '11-16-2026')[0].scheduled, 1500);
  assert.deepEqual(summarizePlan(paused, [], WEEK).thisWeek, { weekOf: WEEK, paused: true, scheduled: 0, entry: null });
  assert.ok(!summarizePlan(paused, [], WEEK).unrecorded.some(w => w.paused));

  const active = plan({ pauses: [{ from: '11-23-2026', to: resumed }] });
  assert.deepEqual(staffPayDueForWeek([active], [], 'me', WEEK), []);
  assert.equal(staffPayDueForWeek([active], [], 'me', resumed)[0].scheduled, 1500);
});

test('a paused week can be backfilled without accruing scheduled pay', () => {
  const resumed = '12-07-2026';
  const staffPlan = plan({ pauses: [{ from: '11-23-2026', to: resumed }] });
  const backfill = entry({ scheduled: 300, paid: 300 });
  const history = summarizePlan(staffPlan, [backfill], resumed);
  assert.equal(history.weeks.find(w => w.weekOf === WEEK)?.paused, true);
  assert.equal(history.banked, 0);
  assert.equal(staffPayWeekTotals(staffPayDueForWeek([staffPlan], [backfill], 'me', WEEK)).paid, 300);
  assert.deepEqual(staffPayDueForWeek([staffPlan], [backfill], 'me', '11-23-2026'), []);
  assert.equal(staffPayDueForWeek([staffPlan], [backfill], 'me', resumed)[0].scheduled, 1500);

  const cleared = { ...backfill, status: 'skipped' as const, paid: 0 };
  assert.equal(summarizePlan(staffPlan, [cleared], resumed).banked, 0);
  assert.deepEqual(staffPayDueForWeek([staffPlan], [cleared], 'me', WEEK), []);
});

test('an inactive plan drops off, but a week already recorded still shows', () => {
  assert.deepEqual(staffPayDueForWeek([plan({ active: false })], [], 'me', WEEK), []);
  const recorded = staffPayDueForWeek([plan({ active: false })], [entry({})], 'me', WEEK);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].entry?.paid, 1500);
});

test('a recurring plan and an open balance each appear once, and a balance has no weekly amount', () => {
  const app = plan({ id: 'app', kind: 'balance', label: 'App build', total: 2000, weeklyAmount: 0 });
  const plans = [plan({}), app];
  const due = staffPayDueForWeek(plans, [], 'me', WEEK);
  assert.deepEqual(due.map(d => d.plan.label), ['COO weekly pay', 'App build']);
  assert.equal(due[1].remainingBalance, 2000);
  assert.equal(due[1].scheduled, 0);
  assert.equal(staffPayWeekTotals(due).openCount, 1);
});

test('balance payments from the log and Staff bank share a row and stop appearing in later weeks once settled', () => {
  const app = plan({ id: 'app', kind: 'balance', label: 'App build', total: 2000, weeklyAmount: 0 });
  const plans = [plan({}), app];
  const panelPayment = entry({ id: 'bank-1', planId: 'app', kind: 'bank_payout', scheduled: 0, paid: 450 });
  const logPayment = entry({ id: 'log-1', planId: 'app', scheduled: 0, paid: 350 });
  const due = staffPayDueForWeek(plans, [panelPayment, logPayment], 'me', WEEK);
  assert.equal(due.length, 2);
  assert.equal(due[1].paidFromBank, 450);
  assert.equal(due[1].remainingBalance, 1200);
  assert.equal(staffPayWeekTotals(due).paid, 800);
  assert.equal(staffPayWeekTotals(due).outstanding, 1500);

  const final = { ...logPayment, paid: 1550 };
  const settled = staffPayDueForWeek(plans, [panelPayment, final], 'me', WEEK);
  assert.equal(settled[1].remainingBalance, 0);
  assert.equal(staffPayWeekTotals(settled).paid, 2000);
  assert.deepEqual(staffPayDueForWeek(plans, [panelPayment, final], 'me', '12-07-2026').map(d => d.plan.id), ['p1']);
  assert.equal(summarizePlan(app, [panelPayment, final], WEEK).done, true);
});

test('skipping an unscheduled balance does not bank a weekly amount or increase total pay', () => {
  const app = plan({ id: 'app', kind: 'balance', total: 2000, weeklyAmount: 0 });
  const skipped = entry({ planId: 'app', scheduled: 0, paid: 0, status: 'skipped' });
  const [due] = staffPayDueForWeek([app], [skipped], 'me', WEEK);
  assert.equal(due.entry?.status, 'skipped');
  assert.equal(due.remainingBalance, 2000);
  assert.deepEqual(staffPayWeekTotals([due]), { scheduled: 0, paid: 0, outstanding: 0, openCount: 0 });
  assert.equal(summarizePlan(app, [skipped], WEEK).banked, 0);
});

test('a repayment received is not included in the staff member’s Total pay', () => {
  const balance = plan({ kind: 'balance', total: 2000, weeklyAmount: 0, direction: 'they_owe' });
  const due = staffPayDueForWeek([balance], [entry({ scheduled: 0, paid: 500 })], 'me', WEEK);
  assert.equal(due[0].remainingBalance, 1500);
  assert.equal(staffPayWeekTotals(due).paid, 0);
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
  const oldPayment = entry({ weekOf: '2026-12-02', at: '2026-11-30T12:00:00Z' });
  const skipped = entry({ id: entryId(staffPlan.id, WEEK), status: 'skipped', paid: 0 });
  for (const entries of [[skipped, oldPayment], [oldPayment, skipped]]) {
    const due = staffPayDueForWeek([staffPlan], entries, 'me', '2026-12-02');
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


test('legacy log dates share one Staff bank card per person and payroll week', () => {
  const monday = { id: 'monday', techId: 'me', weekOf: WEEK, status: 'Submitted' } as WeeklyLog;
  const extra = { ...monday, id: 'extra', weekOf: '2026-12-02', status: 'Draft' as const };
  const next = { ...monday, id: 'next', weekOf: '12-07-2026', status: 'Approved' as const, paid: true };
  const other = { ...next, id: 'other', techId: 'someone', weekOf: WEEK };
  const logs = [extra, next, other, monday];
  assert.equal(staffBankLogForWeek(logs, extra), monday);
  assert.equal(staffBankLogForWeek(logs, monday), monday);
  assert.equal(staffBankLogForWeek(logs, next), next);
  assert.equal(staffBankLogForWeek(logs, other), other);
});


test('weekly log totals count a recorded Staff bank payment once and drop it when skipped', () => {
  const log = { id: 'main', techId: 'me', status: 'Submitted', weekOf: WEEK } as WeeklyLog;
  const extra = { ...log, id: 'extra', status: 'Draft' as const, weekOf: '2026-12-02' };
  const coo = plan({ label: 'COO Pay', weeklyAmount: 250 });
  const decision = entry({ id: entryId(coo.id, WEEK), paid: 250 });
  assert.equal(staffBankPaidByLog([extra, log], [coo], []).size, 0);
  assert.deepEqual([...staffBankPaidByLog([extra, log], [coo], [decision])], [[log.id, 250]]);
  const skipped = { ...decision, status: 'skipped' as const, paid: 0 };
  assert.equal(staffBankPaidByLog([extra, log], [coo], [skipped]).size, 0);
});


test('installment goals stay available for catch-up and preserve the final recorded payment', () => {
  const installment = plan({ kind: 'installment', weeklyAmount: 100, total: 100 });
  const later = '12-07-2026';
  const skipped = entry({ id: entryId(installment.id, WEEK), status: 'skipped', scheduled: 100, paid: 0 });
  const [catchUp] = staffPayDueForWeek([installment], [skipped], 'me', later);
  assert.equal(catchUp.remainingBalance, 100);
  assert.equal(catchUp.scheduled, 0);
  const final = entry({ id: entryId(installment.id, later), weekOf: later, scheduled: 0, paid: 100 });
  const due = staffPayDueForWeek([installment], [skipped, final], 'me', later);
  assert.equal(due[0].remainingBalance, 0);
  assert.equal(staffPayWeekTotals(due).paid, 100);
  assert.deepEqual(staffPayDueForWeek([installment], [skipped, final], 'me', '12-14-2026'), []);
});
