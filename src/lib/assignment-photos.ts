import { hasPermission, isAdmin, isTech } from './permissions';
import { isAccountEnabled } from './account-access';
import { assignedTechOf } from './weekly-log-core';
import type { Technician, WorkOrder } from './types';

export const MAX_ASSIGNMENT_PHOTO_BYTES = 10 * 1024 * 1024;
export const ASSIGNMENT_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export type AssignmentPhoto = { id: string; name: string; contentType: string; size: number; uploadedAt: string; uploadedBy: string };

export function isManualPhotoJob(job: Partial<WorkOrder> | null | undefined) {
  return job?.source === 'Manual' && !job.isImported;
}

export function assignmentPhotoAccess(user: Partial<Technician> | null | undefined, uid: string, job: Partial<WorkOrder> | null | undefined) {
  if (!user || !uid || !isManualPhotoJob(job) || !job || !isAccountEnabled(user)) return { read: false, upload: false };
  const assigned = assignedTechOf(job) === uid || (Array.isArray(job.additionalTechnicianIds) && job.additionalTechnicianIds.includes(uid));
  const activeJob = !job.archived && !['cancelled', 'archived', 'unassigned'].includes(job.status || '');
  const tech = isTech(user) && hasPermission(user, 'tech.assignments.view') && assigned && activeJob;
  const office = isAdmin(user) && hasPermission(user, 'admin.assignments.view');
  return { read: tech || office, upload: tech };
}

/** The original pool work order ID survives dispatch, return to pool and reassignment. */
export function photoJobKey(job: Partial<WorkOrder>, documentId: string): string {
  return job.workOrderId || documentId;
}

export function safeJobId(id: string) { return /^[A-Za-z0-9_-]{1,200}$/.test(id); }
export function safePhotoId(id: string) { return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id); }

export function photoUploadError(file: { type: string; size: number }): string | null {
  if (!(ASSIGNMENT_PHOTO_TYPES as readonly string[]).includes(file.type)) return 'Choose a JPG, PNG, WebP or GIF image.';
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_ASSIGNMENT_PHOTO_BYTES) return 'Images must be nonempty and no larger than 10 MB.';
  return null;
}

export function photoFileName(name: string): string {
  return (name.split(/[\\/]/).pop() || 'Photo').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 150) || 'Photo';
}

/** Reject a non-image claiming an image MIME type; never serve SVG or HTML. */
export function matchesPhotoSignature(bytes: Uint8Array, contentType: string): boolean {
  const starts = (...signature: number[]) => signature.every((v, i) => bytes[i] === v);
  const text = (i: number, n: number) => String.fromCharCode(...bytes.subarray(i, i + n));
  if (contentType === 'image/jpeg') return starts(255, 216, 255);
  if (contentType === 'image/png') return starts(137, 80, 78, 71, 13, 10, 26, 10);
  if (contentType === 'image/webp') return text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP';
  if (contentType === 'image/gif') return text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a';
  return false;
}
