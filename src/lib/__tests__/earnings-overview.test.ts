import assert from 'node:assert/strict';
import { test } from 'node:test';
import { earningsLogGroups, waitingAdjustmentDetails } from '../earnings-overview';
import type { PayAdjustment, WeeklyLog } from '../types';

const log = (id: string, status: WeeklyLog['status'], paid = false): WeeklyLog => ({
  id, status, paid, techId: 'tech', weekOf: '11-30-2026', items: [], reimbursements: [],
});

test('submitted, approved, and paid weeks appear in separate Earnings cards', () => {
  const waiting = log('waiting', 'Submitted');
  const approved = log('approved', 'Approved');
  const paid = log('paid', 'Approved', true);
  const legacyPaid = { ...log('legacy', 'Approved'), status: 'Paid' } as unknown as WeeklyLog;
  const groups = earningsLogGroups([log('draft', 'Draft'), waiting, paid, approved, legacyPaid, log('returned', 'Rejected')]);
  assert.deepEqual(groups, { waiting: [waiting], approved: [approved], paid: [paid, legacyPaid] });
});

test('waiting adjustments show queued and assigned items with only technician-facing details', () => {
  const queued: PayAdjustment = {
    id: 'adjustment', techId: 'tech', amount: 42, reason: 'Correction', status: 'queued',
    at: '2026-11-30T13:00:00Z', by: 'Payroll', techNote: 'Private source note', correctAmount: 150,
  };
  const waiting = waitingAdjustmentDetails(queued);
  assert.equal(waiting?.amount, 42);
  assert.equal(waiting?.reason, 'Correction');
  assert.ok(waiting && !('by' in waiting) && !('techNote' in waiting) && !('correctAmount' in waiting));
  assert.equal(waitingAdjustmentDetails({ ...queued, status: 'applied', appliedWeekOf: '11-30-2026' })?.appliedWeekOf, '11-30-2026');
  assert.equal(waitingAdjustmentDetails({ ...queued, paidOutAt: '2026-12-01T13:00:00Z' }), null);
});
