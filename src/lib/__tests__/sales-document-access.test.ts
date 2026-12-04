import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSendInvoiceReviewTo, withinSalesDocumentScope } from '../sales-document-access';
import type { Technician } from '../types';

const alice = { id: 'alice', roles: ['sales'] } as Technician;
const bob = { id: 'bob', roles: ['sales'] } as Technician;
const payroll = { id: 'payroll', roles: ['payroll_admin'] } as Technician;

test('Sales can access owned documents and assigned walks, with a Super Admin exception', () => {
  assert.equal(withinSalesDocumentScope(alice, alice.id, alice.id), true);
  assert.equal(withinSalesDocumentScope(alice, alice.id, bob.id, alice.id), true);
  assert.equal(withinSalesDocumentScope(alice, alice.id, bob.id), false);
  assert.equal(withinSalesDocumentScope(alice, alice.id, undefined), false);
  assert.equal(withinSalesDocumentScope({ roles: ['sales', 'dispatch_admin'] }, alice.id, bob.id), false);
  assert.equal(withinSalesDocumentScope({ roles: ['sales', 'super_admin'] }, alice.id, bob.id), true);
});

test('invoice reviews can be sent to active coworkers within messaging settings', () => {
  assert.equal(canSendInvoiceReviewTo(alice, bob, bob.id), true);
  assert.equal(canSendInvoiceReviewTo(alice, { ...bob, accountStatus: 'inactive' }, bob.id), false);
  assert.equal(canSendInvoiceReviewTo(alice, { ...bob, roles: ['client'] }, bob.id), false);
  assert.equal(canSendInvoiceReviewTo({ ...alice, messagingBlockedClientIds: [bob.id] }, bob, bob.id), false);
  assert.equal(canSendInvoiceReviewTo({ ...alice, messagingAllowedRoles: 'admins' }, bob, bob.id), false);
  assert.equal(canSendInvoiceReviewTo({ ...alice, messagingAllowedRoles: 'admins' }, payroll, payroll.id), true);
});
