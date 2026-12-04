import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationActivity, isInactiveContact, messageContactKind, orderConversations } from '../conversation-list';

test('conversation ordering follows last activity, with unused contacts at the end', () => {
  const { contacts } = conversationActivity([
    { senderId: 'me', receiverId: 'staff', timestamp: '2026-12-01T09:00:00Z' },
    { senderId: 'client', receiverId: 'me', timestamp: '2026-12-02T09:00:00Z', readBy: ['me'] },
    { senderId: 'tech', receiverId: 'me', timestamp: '2026-12-01T15:00:00Z' },
    { senderId: 'staff', receiverId: 'me', createdAt: '2026-12-01T10:00:00Z', read: true },
    { senderId: 'other', receiverId: 'tech', timestamp: '2026-12-03T09:00:00Z' },
  ], 'me');
  const order = (sort: 'latest' | 'oldest' | 'unread') =>
    orderConversations(['new', 'client', 'tech', 'staff'], contacts, sort, id => id, id => id);
  assert.deepEqual(order('latest'), ['client', 'tech', 'staff', 'new']);
  assert.deepEqual(order('oldest'), ['staff', 'tech', 'client', 'new']);
  assert.deepEqual(order('unread'), ['tech']);
  assert.equal(contacts.size, 3);
  assert.equal(contacts.get('staff')?.latest.createdAt, '2026-12-01T10:00:00Z');
});

test('a project thread is unread until this viewer reads it', () => {
  const { projects } = conversationActivity([
    { projectId: 'project', senderId: 'me', readBy: ['me'] },
    { projectId: 'project', senderId: 'staff', read: true, readBy: ['another-person'] },
    { projectId: 'project', senderId: 'client', readBy: ['me'] },
  ], 'me');
  assert.equal(projects.get('project')?.unread, 1);
});

test('message indicators distinguish staff, technicians, clients, and inactive accounts', () => {
  assert.equal(messageContactKind({ roles: ['payroll_admin'] }), 'staff');
  assert.equal(messageContactKind({ roles: ['field_technician'] }), 'technician');
  assert.equal(messageContactKind({ role: 'client' }), 'client');
  assert.equal(messageContactKind(), 'contact');
  assert.equal(isInactiveContact({ accountStatus: 'inactive' }), true);
  assert.equal(isInactiveContact({ status: 'inactive' }), true);
  assert.equal(isInactiveContact({ accountStatus: 'active' }), false);
});
