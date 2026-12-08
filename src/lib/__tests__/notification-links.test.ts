import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPEN_PARAM, entityHref } from '../notification-links';

test('a notification about one item carries that item in the link', () => {
  // These all used to land on a bare list, leaving you to find the thing you
  // had just been told about.
  assert.equal(entityHref('admin', 'request', 'r1'), '/admin/requests?request=r1');
  assert.equal(entityHref('client', 'request', 'r1'), '/client/tickets?request=r1');
  assert.equal(entityHref('admin', 'lead', 'l1'), '/admin/crm?lead=l1');
  assert.equal(entityHref('sales', 'lead', 'l1'), '/sales/pipeline?lead=l1');
  assert.equal(entityHref('admin', 'weeklyLog', 'w1'), '/admin/payroll/audit?log=w1');
  assert.equal(entityHref('tech', 'weeklyLog', 'w1'), '/tech/logs?log=w1');
  assert.equal(entityHref('admin', 'quote', 'q1'), '/admin/quotes?quote=q1');
  assert.equal(entityHref('sales', 'quote', 'q1'), '/sales/quotes?quote=q1');
  assert.equal(entityHref('tech', 'quote', 'q1'), '/tech/approvals?quote=q1');
  assert.equal(entityHref('client', 'project', 'p1'), '/client/projects?project=p1');
});

test('an invoice opens on the invoices tab, not just the page it lives on', () => {
  assert.equal(entityHref('admin', 'invoice', 'i1'), '/admin/quotes?tab=invoices&invoice=i1');
});

test('an entity with a page of its own still goes straight to it', () => {
  assert.equal(entityHref('admin', 'assignment', 'a1'), '/admin/assignments/a1');
  assert.equal(entityHref('tech', 'assignment', 'a1'), '/tech/assignments/a1');
  assert.equal(entityHref('admin', 'project', 'p1'), '/admin/projects/p1');
  assert.equal(entityHref('tech', 'project', 'p1'), '/tech/projects/p1');
  assert.equal(entityHref('admin', 'user', 'u1'), '/admin/directory/u1');
});

test('ids are escaped, so one cannot smuggle extra parameters in', () => {
  const href = entityHref('admin', 'request', 'a&tab=admin b');
  assert.equal(href, '/admin/requests?request=a%26tab%3Dadmin%20b');
  // Parsed back, the whole thing is still one id.
  assert.equal(new URL(href, 'https://x').searchParams.get('request'), 'a&tab=admin b');
  assert.equal(new URL(href, 'https://x').searchParams.get('tab'), null);
});

test('message links open the conversation they are about', () => {
  assert.equal(entityHref('admin', 'message', 'dm:u9'), '/admin/messaging?dm=u9');
  assert.equal(entityHref('tech', 'message', 'project:p9'), '/tech/messaging?project=p9');
  // Older alerts saved a bare message id; the page looks that one up.
  assert.equal(entityHref('admin', 'message', 'm9'), '/admin/messaging?msg=m9');
});

test('a portal with nowhere to show the entity gets no link', () => {
  // An empty href means the alert is not clickable, which is better than
  // sending someone to a page that cannot show them what they were told.
  assert.equal(entityHref('client', 'lead', 'l1'), '');
  assert.equal(entityHref('tech', 'invoice', 'i1'), '');
  assert.equal(entityHref('sales', 'message', 'dm:u9'), '');
  assert.equal(entityHref('client', 'weeklyLog', 'w1'), '');
});

test('nothing to point at gives no link', () => {
  assert.equal(entityHref('admin', 'request', ''), '');
  assert.equal(entityHref('admin', undefined, 'r1'), '');
  assert.equal(entityHref('admin', 'nonsense', 'x1'), '');
});

test('the page and the link agree on the parameter name', () => {
  // The pages read these same constants, so a rename cannot leave a link
  // pointing at a parameter nobody listens for.
  for (const [entity, param] of Object.entries(OPEN_PARAM)) {
    assert.ok(param, entity);
    assert.match(param, /^[a-z]+$/);
  }
  assert.equal(OPEN_PARAM.weeklyLog, 'log');
});
