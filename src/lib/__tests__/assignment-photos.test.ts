import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignmentPhotoAccess, photoJobKey, safeJobId, safePhotoId, photoFileName, photoUploadError, matchesPhotoSignature, MAX_ASSIGNMENT_PHOTO_BYTES } from '../assignment-photos';
import type { WorkOrder, Technician } from '../types';

const job: Partial<WorkOrder> = { id: 'AS-100', workOrderId: 'WO-100', source: 'Manual', status: 'in-progress',
  assignedTechnicianId: 'lead', techId: 'stale', additionalTechnicianIds: ['helper'] };
const tech: Partial<Technician> = { roles: ['field_technician'] };
const admin: Partial<Technician> = { roles: ['dispatch_admin'] };

test('manual gallery only allows current lead and helper to upload, office to review', () => {
  assert.deepEqual(assignmentPhotoAccess(tech, 'lead', job), { read: true, upload: true });
  assert.deepEqual(assignmentPhotoAccess(tech, 'helper', job), { read: true, upload: true });
  assert.deepEqual(assignmentPhotoAccess(tech, 'stale', job), { read: false, upload: false });
  assert.deepEqual(assignmentPhotoAccess(tech, 'other', job), { read: false, upload: false });
  assert.deepEqual(assignmentPhotoAccess(admin, 'office', job), { read: true, upload: false });
  assert.deepEqual(assignmentPhotoAccess({ roles: ['client'] }, 'lead', job), { read: false, upload: false });
  assert.deepEqual(assignmentPhotoAccess({ roles: ['sales'], permissionOverrides: { 'tech.assignments.view': true } }, 'lead', job), { read: false, upload: false });
});
test('revoked job, inactive account, and unsupported source are denied', () => {
  const denied = { read: false, upload: false };
  for (const source of ['Imported', 'Client', undefined] as const)
    assert.deepEqual(assignmentPhotoAccess(tech, 'lead', { ...job, source }), denied);
  assert.deepEqual(assignmentPhotoAccess(tech, 'lead', { ...job, isImported: true }), denied);
  assert.deepEqual(assignmentPhotoAccess({ ...tech, accountStatus: 'inactive' }, 'lead', job), denied);
  assert.deepEqual(assignmentPhotoAccess({ ...tech, approvalStatus: 'pending' }, 'lead', job), denied);
  assert.deepEqual(assignmentPhotoAccess({ ...tech, permissionOverrides: { 'tech.assignments.view': false } }, 'lead', job), denied);
  for (const status of ['cancelled', 'archived', 'unassigned'] as const)
    assert.deepEqual(assignmentPhotoAccess(tech, 'lead', { ...job, status }), denied);
  assert.deepEqual(assignmentPhotoAccess(tech, 'lead', { ...job, archived: true }), denied);
  assert.deepEqual(assignmentPhotoAccess(tech, 'lead', { ...job, status: 'completed' }), { read: true, upload: true });
  assert.deepEqual(assignmentPhotoAccess(admin, 'office', { ...job, status: 'archived' }), { read: true, upload: false });
});
test('photo keys survive dispatch/return/reassign and cannot contain path characters', () => {
  assert.equal(photoJobKey(job, 'AS-100'), 'WO-100');
  assert.equal(photoJobKey({ source: 'Manual' }, 'WO-100'), 'WO-100');
  assert.equal(photoJobKey({ ...job, id: 'AS-101' }, 'AS-101'), 'WO-100');
  assert.ok(safeJobId('WO-100'));
  for (const id of ['', '../secret', 'a/b', 'a%2Fb']) assert.equal(safeJobId(id), false);
  assert.ok(safePhotoId('a5f6d112-9dd4-4991-8523-69c3bb9ea0c5'));
  assert.equal(safePhotoId('../not-a-photo'), false);
  assert.equal(photoFileName('../site.jpg'), 'site.jpg');
  assert.equal(photoFileName('C:\\fakepath\\site.jpg'), 'site.jpg');
});
test('type, size and byte signature checks reject spoofed uploads', () => {
  assert.equal(photoUploadError({ type: 'image/jpeg', size: MAX_ASSIGNMENT_PHOTO_BYTES }), null);
  assert.ok(photoUploadError({ type: 'image/jpeg', size: MAX_ASSIGNMENT_PHOTO_BYTES + 1 }));
  assert.ok(photoUploadError({ type: 'image/jpeg', size: 0 }));
  assert.ok(photoUploadError({ type: 'image/svg+xml', size: 10 }));
  const png = Uint8Array.from([137,80,78,71,13,10,26,10,0]);
  assert.ok(matchesPhotoSignature(png, 'image/png'));
  assert.equal(matchesPhotoSignature(png, 'image/jpeg'), false);
  assert.equal(matchesPhotoSignature(new TextEncoder().encode('<html>'), 'image/png'), false);
  assert.ok(matchesPhotoSignature(new TextEncoder().encode('RIFFxxxxWEBP'), 'image/webp'));
});
