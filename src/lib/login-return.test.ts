import test from 'node:test';
import assert from 'node:assert/strict';
import { loginHref, returnPathFor, safeReturnPath } from './login-return';
import type { Technician } from './types';

const user = (role: string) => ({ id: 'u', roles: [role], approvalStatus: 'approved', accountStatus: 'active' }) as unknown as Technician;

test('a portal page keeps its query through sign-in', () => {
  assert.equal(safeReturnPath('/admin/requests?request=REQ-1'), '/admin/requests?request=REQ-1');
  const href = loginHref('/admin/requests?request=REQ-1');
  assert.equal(new URLSearchParams(href.split('?')[1]).get('from'), '/admin/requests?request=REQ-1');
});

test('anything outside the portals is dropped', () => {
  for (const bad of ['', null, undefined, 'https://evil.test/admin', '//evil.test/admin', '/\\evil.test/admin', '/\t/evil.test/admin',
    '/login', '/portal-select', '/public/quote/1', 'admin/dashboard', '/administrator', '/admin/../login', 'javascript:alert(1)'])
    assert.equal(safeReturnPath(bad), '', String(bad));
  assert.equal(loginHref('/portal-select'), '/login');
});

test('only a page the signed-in account may open is used', () => {
  assert.equal(returnPathFor(user('super_admin'), '/admin/assignments/WO-1'), '/admin/assignments/WO-1');
  assert.equal(returnPathFor(user('field_technician'), '/admin/assignments/WO-1'), '');
  assert.equal(returnPathFor(user('field_technician'), '/tech/assignments/WO-1?tab=notes'), '/tech/assignments/WO-1?tab=notes');
});
