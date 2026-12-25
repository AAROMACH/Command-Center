import test from 'node:test';
import assert from 'node:assert/strict';
import { entityHref, resolveRecordLink } from './notification-links';

test('weekly log alerts deep-link by document ID, not by date', () => {
  assert.equal(entityHref('tech', 'weeklyLog', 'log-2026-11-16'), '/tech/logs?log=log-2026-11-16');
  assert.equal(entityHref('admin', 'weeklyLog', 'log-other'), '/admin/payroll/audit?log=log-other');
  assert.equal(entityHref('tech', 'weeklyLog', 'a&b#c'), '/tech/logs?log=a%26b%23c');
});
test('record alerts retain portal-specific destinations and identifiers', () => {
  assert.equal(entityHref('admin', 'request', 'r1'), '/admin/requests?request=r1');
  assert.equal(entityHref('client', 'request', 'r1'), '/client/tickets?request=r1');
  assert.equal(entityHref('client', 'project', 'p2'), '/client/projects?project=p2');
  assert.equal(entityHref('tech', 'quote', 'q1'), '/tech/approvals?quote=q1');
  assert.equal(entityHref('sales', 'quote', 'q1'), '/sales/quotes?quote=q1');
  assert.equal(entityHref('admin', 'quote', 'q1'), '/admin/quotes?quote=q1');
  assert.equal(entityHref('admin', 'invoice', 'i1'), '/admin/quotes?tab=invoices&invoice=i1');
  assert.equal(entityHref('client', 'quote', 'q1'), '/client/quotes?quote=q1');
  assert.equal(entityHref('client', 'invoice', 'i1'), '/client/financials?invoice=i1');
  assert.equal(entityHref('sales', 'invoice', 'i1'), '/sales/quotes?tab=invoices&invoice=i1');
  assert.equal(entityHref('sales', 'lead', 'l1'), '/sales/pipeline?lead=l1');
  assert.equal(entityHref('admin', 'lead', 'l1'), '/admin/crm?lead=l1');
  assert.equal(entityHref('tech', 'assignment', 'a1'), '/tech/assignments/a1');
  assert.equal(entityHref('tech', 'project', 'p2'), '/tech/projects/p2');
  assert.equal(entityHref('tech', 'message', 'dm:u1'), '/tech/messaging?dm=u1');
  assert.equal(entityHref('client', 'weeklyLog', 'log-1'), '');
  assert.equal(entityHref('tech', 'weeklyLog'), '');
});
test('wait for scoped data, open the exact record despite duplicate week/status, reject missing records', () => {
  const records = [{id:'old', weekOf:'2026-11-16', status:'Approved'}, {id:'new', weekOf:'2026-11-16', status:'Draft'}];
  assert.deepEqual(resolveRecordLink('old', records, false), {status:'waiting'});
  assert.deepEqual(resolveRecordLink('old', records, true), {status:'found', record:records[0]});
  assert.deepEqual(resolveRecordLink('new', records, true), {status:'found', record:records[1]});
  assert.deepEqual(resolveRecordLink('other-tech', records, true), {status:'unavailable'});
  assert.deepEqual(resolveRecordLink('old', [], true), {status:'unavailable'});
});
