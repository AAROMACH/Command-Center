import test from 'node:test';
import assert from 'node:assert/strict';
import { clientFromIntake, existingClientForIntake } from './intake-client';

const intake = { companyName: ' Oakridge Clinics ', primaryContactName: 'Jamie Fox', email: 'jamie@example.com', phoneNumber: '(555) 010-9911' };

test('an intake becomes a record the client list and pickers can read', () => {
  const c = clientFromIntake(intake, 'INT-1', '2026-01-02T00:00:00.000Z');
  assert.deepEqual(c.roles, ['client']);
  assert.equal(c.clientCompany, 'Oakridge Clinics');
  assert.equal(c.name, 'Jamie Fox');
  assert.equal(c.phone, '(555) 010-9911');
  assert.equal(c.billingDetails.email, 'jamie@example.com');
  assert.equal(c.sourceClientRequestId, 'INT-1');
  assert.ok(!Object.values(c).includes(undefined as never), 'Firestore refuses undefined values');
});

test('missing contact or company never leaves a blank name', () => {
  assert.equal(clientFromIntake({ companyName: 'Acme' }, 'r', 'n').name, 'Acme');
  assert.equal(clientFromIntake({ primaryContactName: 'Sam' }, 'r', 'n').clientCompany, 'Sam');
});

test('an existing client is linked, not duplicated', () => {
  const users = [
    { id: 't', roles: ['field_technician'], email: 'jamie@example.com' },
    { id: 'a', roles: ['client'], email: 'x@example.com', clientCompany: 'OAKRIDGE clinics' },
    { id: 'b', role: 'Client', email: 'JAMIE@example.com', clientCompany: 'Other' },
  ];
  assert.equal(existingClientForIntake(intake, users)?.id, 'b');
  assert.equal(existingClientForIntake({ companyName: 'Oakridge Clinics' }, users)?.id, 'a');
  assert.equal(existingClientForIntake({ companyName: 'New Co', email: 'n@example.com' }, users), null);
  assert.equal(existingClientForIntake({}, users), null);
});
