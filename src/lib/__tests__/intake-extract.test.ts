import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampExtract, routeToAssignment, routeToProject, to12Hour,
  EXTRACT_FIELDS, type ExtractResult,
} from '../intake-extract';

/** Builds a clamped result from plain values, with evidence auto-supplied. */
function make(values: Partial<Record<string, string>>): ExtractResult {
  const raw: Record<string, unknown> = {};
  for (const f of EXTRACT_FIELDS) {
    raw[f] = values[f] !== undefined
      ? { value: values[f], evidence: `quoted: ${values[f]}` }
      : { value: null, evidence: null };
  }
  raw.questions = [];
  return clampExtract(raw);
}

// ---- guards ---------------------------------------------------------------

test('a value with no evidence is dropped, because it cannot be checked', () => {
  const r = clampExtract({ siteContactPhone: { value: '(313) 555-0142', evidence: null } });
  assert.equal(r.siteContactPhone.value, null);
});

test('title is exempt from the evidence rule, since the model composes it', () => {
  const r = clampExtract({ title: { value: 'Camera installation', evidence: null } });
  assert.equal(r.title.value, 'Camera installation');
});

test('a malformed date is dropped rather than scheduling the wrong day', () => {
  assert.equal(clampExtract({ date: { value: '11/28/2026', evidence: 'x' } }).date.value, null);
  assert.equal(clampExtract({ date: { value: '2026-11-28', evidence: 'x' } }).date.value, '2026-11-28');
});

test('times must be 24-hour HH:mm or they are dropped', () => {
  assert.equal(clampExtract({ startTime: { value: '8am', evidence: 'x' } }).startTime.value, null);
  assert.equal(clampExtract({ endTime: { value: '25:00', evidence: 'x' } }).endTime.value, null);
  assert.equal(clampExtract({ startTime: { value: '08:00', evidence: 'x' } }).startTime.value, '08:00');
});

test('a malformed email is dropped', () => {
  assert.equal(
    clampExtract({ siteContactEmail: { value: 'not-an-email', evidence: 'x' } }).siteContactEmail.value,
    null,
  );
});

// ---- the address / unit split --------------------------------------------

test('a suite is inserted after the street, not appended to the end', () => {
  const r = make({ address: '123 Main St, Warren, MI 48089', unit: 'Suite 400' });
  assert.equal(routeToProject(r).location, '123 Main St, Suite 400, Warren, MI 48089');
});

test('a unit with no street address still carries through', () => {
  assert.equal(routeToProject(make({ unit: 'Apt 3B' })).location, 'Apt 3B');
});

test('a single-part address appends the unit', () => {
  assert.equal(routeToAssignment(make({ address: '500 Woodward', unit: 'Dock 4' })).location,
    '500 Woodward, Dock 4');
});

// ---- routing: projects ----------------------------------------------------

test('on a project, access notes go to site access instructions, not the scope', () => {
  const r = make({
    scope: 'Install 12 cameras in the warehouse.',
    accessNotes: 'No work 12-1 for lunch.\nNo drilling while the store is open.',
  });
  const p = routeToProject(r);
  assert.equal(p.scope, 'Install 12 cameras in the warehouse.');
  assert.match(p.siteAccessInstructions!, /No work 12-1 for lunch/);
  assert.match(p.siteAccessInstructions!, /No drilling while the store is open/);
  assert.ok(!/lunch/i.test(p.scope!), 'lunch note leaked into the scope');
});

test('on a project, the site contact gets its own fields and support does not', () => {
  const r = make({
    siteContactName: 'Dana Reyes', siteContactPhone: '(313) 555-0142',
    supportContactName: 'Acme NOC', supportContactPhone: '(800) 555-0199',
  });
  const p = routeToProject(r);
  assert.equal(p.onsiteContactName, 'Dana Reyes');
  assert.equal(p.onsiteContactPhone, '(313) 555-0142');
  assert.match(p.siteAccessInstructions!, /Tech support: Acme NOC · \(800\) 555-0199/);
  assert.ok(!/800/.test(p.onsiteContactPhone!), 'support line landed in the site contact');
});

test('on a project, the end time is recorded in access instructions', () => {
  const p = routeToProject(make({ startTime: '08:00', endTime: '16:00' }));
  assert.equal(p.startTime, '08:00 AM');
  assert.match(p.siteAccessInstructions!, /Expected end: 04:00 PM/);
});

// ---- routing: assignments -------------------------------------------------

test('on an assignment, access notes and contacts are appended to the scope under headings', () => {
  const r = make({
    scope: 'Replace the failed switch in IDF 2.',
    accessNotes: 'Badge in at the front desk.',
    siteContactName: 'Dana Reyes', siteContactPhone: '(313) 555-0142',
    supportContactPhone: '(800) 555-0199',
    endTime: '16:00', reference: 'PO-4471',
  });
  const a = routeToAssignment(r);
  assert.match(a.description!, /^Replace the failed switch in IDF 2\./);
  assert.match(a.description!, /Site contact: Dana Reyes · \(313\) 555-0142/);
  assert.match(a.description!, /Tech support: \(800\) 555-0199/);
  assert.match(a.description!, /Expected end: 04:00 PM/);
  assert.match(a.description!, /Reference: PO-4471/);
  assert.match(a.description!, /Site access and restrictions:\nBadge in at the front desk\./);
});

test('an assignment keeps the typed description when the image has no scope', () => {
  const a = routeToAssignment(make({ siteContactName: 'Dana Reyes' }), 'Already typed this.');
  assert.match(a.description!, /^Already typed this\./);
  assert.match(a.description!, /Site contact: Dana Reyes/);
});

test('start time becomes the 12-hour format the schedule field expects', () => {
  assert.equal(routeToAssignment(make({ startTime: '13:30' })).scheduleTime, '01:30 PM');
  assert.equal(to12Hour('00:15'), '12:15 AM');
  assert.equal(to12Hour('12:00'), '12:00 PM');
});

test('an empty extraction produces an empty patch rather than blank fields', () => {
  assert.deepEqual(routeToAssignment(make({})), {});
  assert.deepEqual(routeToProject(make({})), {});
});
