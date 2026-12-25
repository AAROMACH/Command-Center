import test from 'node:test';
import assert from 'node:assert/strict';
import { requestStanding } from './requests';
import type { ServiceRequest } from '@/lib/types';

const req = (status: string, extra: Partial<ServiceRequest> = {}) => ({ id: 'REQ-1', status, ...extra }) as unknown as ServiceRequest;
const asJob = (status = 'closed') => req(status, { convertedId: 'WO-1', conversionType: 'assignment' });

test('a request made into a job stays open for the client until the job is done', () => {
  const stage = (jobs: { id: string; status: string; workOrderId?: string }[]) => requestStanding(asJob(), jobs, []);
  assert.deepEqual(stage([{ id: 'WO-1', status: 'unassigned' }]), { stage: 'active', value: 'approved', label: 'Being scheduled' });
  assert.equal(stage([{ id: 'AS-9', workOrderId: 'WO-1', status: 'confirmed' }]).label, 'Scheduled');
  assert.equal(stage([{ id: 'AS-9', workOrderId: 'WO-1', status: 'in-progress' }]).stage, 'active');
  assert.deepEqual(stage([{ id: 'AS-9', workOrderId: 'WO-1', status: 'completed' }]), { stage: 'done', value: 'converted', label: 'Complete' });
  assert.equal(stage([{ id: 'AS-9', workOrderId: 'WO-1', status: 'cancelled' }]).label, 'Cancelled');
});

test('a request made into a project follows the project', () => {
  const r = req('closed', { convertedId: 'PRJ-1', conversionType: 'project' });
  assert.equal(requestStanding(r, [], [{ id: 'PRJ-1', status: 'active' }]).stage, 'active');
  assert.equal(requestStanding(r, [], [{ id: 'PRJ-1', status: 'on-hold' }]).label, 'On hold');
  assert.equal(requestStanding(r, [], [{ id: 'PRJ-1', status: 'completed' }]).stage, 'done');
});

test('every status the app has ever stored lands in exactly one stage', () => {
  const stages = Object.fromEntries(['new', 'pending', 'pending_review', 'reviewed', 'contacted', 'needs_more_info', 'approved', 'rejected', 'denied',
    'closed', 'archived', 'converted', 'converted_to_work_order'].map(s => [s, requestStanding(req(s), [], []).stage]));
  assert.deepEqual(stages, {
    new: 'review', pending: 'review', pending_review: 'review', reviewed: 'review', contacted: 'review', needs_more_info: 'review',
    approved: 'active', rejected: 'done', denied: 'done', closed: 'done', archived: 'done', converted: 'done', converted_to_work_order: 'done',
  });
});
