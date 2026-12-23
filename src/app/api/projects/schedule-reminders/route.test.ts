import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST } from './route';

test('reminders fail closed without a configured secret or valid scheduler authorization', async () => {
  const old = process.env.PROJECT_SCHEDULE_REMINDER_SECRET;
  try {
    delete process.env.PROJECT_SCHEDULE_REMINDER_SECRET;
    const request = (token?: string) => new NextRequest('https://test.invalid/api/projects/schedule-reminders', {
      method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal((await POST(request())).status,503);
    process.env.PROJECT_SCHEDULE_REMINDER_SECRET='test-secret-not-for-production';
    assert.equal((await POST(request())).status,401);
    assert.equal((await POST(request('wrong-secret'))).status,401);
  } finally {
    if (old) process.env.PROJECT_SCHEDULE_REMINDER_SECRET=old;
    else delete process.env.PROJECT_SCHEDULE_REMINDER_SECRET;
  }
});
