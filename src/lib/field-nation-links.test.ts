import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkOrder } from './types';
import { techFieldNationHref, fieldNationNotificationHref } from './field-nation-links';
import { entityHref } from './notification-links';

const job: Partial<WorkOrder> = { id: 'ASMT-010', workOrderId: '100002', externalWorkOrderId: '12345678', source: 'Imported', assignedTechnicianId: 'lead', techId: 'lead', additionalTechnicianIds: ['helper'], status: 'assigned' };
const expected = 'https://app.fieldnation.com/workorders/12345678';

test('lead and authorized helper open the original external work order, not an assignment id', () => {
  assert.equal(techFieldNationHref(job, 'lead'), expected);
  assert.equal(techFieldNationHref(job, 'helper'), expected);
  assert.equal(techFieldNationHref(job, 'unassigned'), '');
  assert.equal(techFieldNationHref(job, null), '');
  assert.equal(techFieldNationHref({ ...job, externalWorkOrderId: 'WO-12345678' }, 'lead'), expected);
});

test('legacy imported records can use their original numeric workOrderId or numeric id, never a generated assignment id', () => {
  assert.equal(techFieldNationHref({ ...job, externalWorkOrderId: undefined }, 'lead'), 'https://app.fieldnation.com/workorders/100002');
  assert.equal(techFieldNationHref({ ...job, externalWorkOrderId: undefined, workOrderId: undefined, id: '12345678' }, 'lead'), expected);
  assert.equal(techFieldNationHref({ ...job, externalWorkOrderId: undefined, workOrderId: undefined }, 'lead'), '');
});

test('manual or client records, unusable ids, and unassigned/removed records show no external link', () => {
  for (const source of ['Manual', 'Client', undefined] as const) {
    assert.equal(techFieldNationHref({ ...job, source }, 'lead'), '');
  }
  for (const externalWorkOrderId of ['bad', '0', '01', '123/../../', '//example.com', 'https://example.com/12', '123?x=y', '123#z', '123 456']) {
    assert.equal(techFieldNationHref({ ...job, externalWorkOrderId }, 'lead'), '');
  }
  assert.equal(techFieldNationHref({ ...job, archived: true }, 'lead'), '');
  assert.equal(techFieldNationHref({ ...job, status: 'cancelled' }, 'lead'), '');
  assert.equal(techFieldNationHref({ ...job, assignedTechnicianId: 'replacement' }, 'lead'), '');
  assert.equal(techFieldNationHref({ ...job, additionalTechnicianIds: [] }, 'helper'), '');
});

test('bell external action requires exact related assignment in currently scoped links; primary link stays internal', () => {
  const links = new Map([[job.id!, techFieldNationHref(job, 'lead')]]);
  assert.equal(fieldNationNotificationHref('tech', 'assignment', job.id, links), expected);
  assert.equal(entityHref('tech', 'assignment', job.id), '/tech/assignments/ASMT-010');
  assert.equal(fieldNationNotificationHref('tech', 'project', job.id, links), '');
  assert.equal(fieldNationNotificationHref('admin', 'assignment', job.id, links), '');
  assert.equal(fieldNationNotificationHref('tech', 'assignment', job.externalWorkOrderId, links), '');
  assert.equal(fieldNationNotificationHref('tech', 'assignment', job.id, new Map()), '');
  assert.equal(fieldNationNotificationHref('tech', 'assignment', undefined, links), '');
});
