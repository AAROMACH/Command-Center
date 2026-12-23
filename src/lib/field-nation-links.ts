import type { WorkOrder } from './types';
import { assignedTechOf } from './weekly-log-core';
import { isHelperOn } from './helper-progress';
import { externalWorkOrderId, isImported } from './work-order-identity';

/**
 * A technician may open only their own (or shared-helper) imported job, and
 * only when its external work-order number is valid. Never use an arbitrary
 * URL or a generated assignment ID as the external destination.
 */
export function techFieldNationHref(job: Partial<WorkOrder> | null | undefined, techId: string | null | undefined): string {
  if (!job || !techId || !isImported(job) || job.archived || job.status === 'archived' || job.status === 'cancelled') return '';
  if (assignedTechOf(job) !== techId && !isHelperOn(job, techId)) return '';
  const number = externalWorkOrderId(job).trim();
  // Conversion records the original source number; legacy imported records
  // may use the FN number as their id. Reject generated IDs, slugs, paths,
  // arbitrary hosts, and incomplete imports.
  if (!/^[1-9][0-9]*$/.test(number)) return '';
  return `https://app.fieldnation.com/workorders/${number}`;
}

/** Only a Tech Portal assignment alert linked to that exact current job. */
export function fieldNationNotificationHref(
  portal: string, entityType: unknown, entityId: unknown,
  jobLinks: ReadonlyMap<string, string>,
): string {
  if (portal !== 'tech' || entityType !== 'assignment' || typeof entityId !== 'string') return '';
  return jobLinks.get(entityId) || '';
}
