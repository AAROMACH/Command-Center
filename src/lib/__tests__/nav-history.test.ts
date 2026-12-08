import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backTarget, pageLabel } from '../nav-history';

const assignments = { fallbackHref: '/admin/assignments', fallbackLabel: 'Assignments' };

test('the reported bug: a job opened from a client goes back to that client', () => {
  const t = backTarget({ prev: '/admin/clients/abc123', current: '/admin/assignments/wo_1', ...assignments });
  assert.equal(t.mode, 'history');
  assert.equal(t.href, '/admin/clients/abc123');
  assert.equal(t.label, 'Clients');
});

test('arriving from the list keeps the page’s own wording', () => {
  const t = backTarget({ prev: '/admin/assignments', current: '/admin/assignments/wo_1', ...assignments });
  assert.equal(t.mode, 'history');
  assert.equal(t.label, 'Assignments');
});

test('a deep link or refresh falls back to the declared parent', () => {
  for (const prev of [null, undefined, '']) {
    const t = backTarget({ prev, current: '/admin/assignments/wo_1', ...assignments });
    assert.deepEqual(t, { mode: 'href', href: '/admin/assignments', label: 'Assignments' });
  }
});

test('the page you are already on is not somewhere to go back to', () => {
  const t = backTarget({ prev: '/admin/assignments/wo_1', current: '/admin/assignments/wo_1', ...assignments });
  assert.equal(t.mode, 'href');
  // Query strings don't make it a different page either.
  const t2 = backTarget({ prev: '/admin/assignments/wo_1?tab=pay', current: '/admin/assignments/wo_1', ...assignments });
  assert.equal(t2.mode, 'href');
});

test('an off-site or protocol-relative referrer is never followed', () => {
  for (const prev of ['https://evil.example/x', '//evil.example/x', 'javascript:alert(1)']) {
    assert.equal(backTarget({ prev, current: '/admin/assignments/wo_1', ...assignments }).mode, 'href');
  }
});

test('paths are named after their section, deepest first', () => {
  assert.equal(pageLabel('/admin/clients/abc'), 'Clients');
  assert.equal(pageLabel('/admin/clients/abc/sites/xyz'), 'Sites');
  assert.equal(pageLabel('/admin/payroll/audit'), 'Payroll audit');
  assert.equal(pageLabel('/tech/assignments/wo_1'), 'Assignments');
  assert.equal(pageLabel('/admin/quotes'), 'Quotes & Invoices');
  assert.equal(pageLabel('/admin/'), 'Back');
  assert.equal(pageLabel('/admin/something-unmapped'), 'Back');
  assert.equal(pageLabel(''), 'Back');
});
