import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAssignmentEvents, buildSiteTimes, formatDuration } from '../assignment-events';

/** Strings copied from the real write sites in tech-job-actions.ts. */
const job = {
  checkInAt: '2026-11-28T15:14:00.000Z',
  completedAt: '2026-11-28T17:55:00.000Z',
  history: [
    { type: 'status_change', date: '2026-11-28T13:02:00.000Z',
      details: 'Helper confirmed at 8:02 AM. Location: [Warren, MI].', user: 'Marcus T.' },
    { type: 'status_change', date: '2026-11-28T14:30:00.000Z',
      details: 'Trip initiated at 9:30 AM. Status: EN ROUTE. Location: [Warren, MI].', user: 'Marcus T.' },
    { type: 'note', date: '2026-11-28T15:14:00.000Z',
      details: 'Arrival verified at 10:14 AM. Status: ON SITE. Location: [Sterling Heights, MI].', user: 'Marcus T.' },
    { type: 'note', date: '2026-11-28T17:55:00.000Z',
      details: 'Session paused at 12:55 PM. Status: CHECKED OUT. Location: [Sterling Heights, MI].', user: 'Marcus T.' },
    // Types the page writes that are NOT in the declared union in types.ts.
    { type: 'helper_added', date: '2026-11-27T12:00:00.000Z',
      details: 'Helper added to job.', user: 'Admin' },
    { type: 'tech_swapped', date: '2026-11-26T12:00:00.000Z',
      details: 'Tech swapped.', user: 'Admin' },
    { type: 'note', date: '11-25-2026', details: 'Job details edited.', user: 'Admin' },
  ],
} as never;

test('check-ins are classified as arrivals even though they are stored as notes', () => {
  const ev = buildAssignmentEvents(job);
  const arrival = ev.find(e => e.label === 'Checked in');
  assert.ok(arrival, 'arrival event not found');
  assert.equal(arrival.category, 'arrival');
  assert.equal(arrival.location, 'Sterling Heights, MI');
});

test('check-outs are separated from notes', () => {
  const ev = buildAssignmentEvents(job);
  const out = ev.find(e => e.label === 'Checked out');
  assert.ok(out);
  assert.equal(out.category, 'departure');
  assert.equal(out.location, 'Sterling Heights, MI');
});

test('team types the page actually writes are classified, not dropped to Note', () => {
  const ev = buildAssignmentEvents(job);
  assert.equal(ev.find(e => e.label === 'Helper added')?.category, 'team');
  assert.equal(ev.find(e => e.label === 'Tech swapped')?.category, 'team');
});

test('location and restated status are stripped from the detail line', () => {
  const ev = buildAssignmentEvents(job);
  const arrival = ev.find(e => e.label === 'Checked in')!;
  assert.ok(!/Location:/.test(arrival.detail ?? ''), `detail still has location: ${arrival.detail}`);
  assert.ok(!/ON SITE/.test(arrival.detail ?? ''), `detail still has status: ${arrival.detail}`);
});

test('legacy MM-dd-yyyy dates still parse', () => {
  const ev = buildAssignmentEvents(job);
  const edited = ev.find(e => e.label === 'Job edited');
  assert.ok(edited, 'job edit event missing');
  assert.ok(edited.at instanceof Date, 'legacy date did not parse');
});

test('events come back newest first', () => {
  const ev = buildAssignmentEvents(job);
  const times = ev.filter(e => e.at).map(e => e.at!.getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
});

test('site time is computed from structured fields and matched to a location', () => {
  const ev = buildAssignmentEvents(job);
  const st = buildSiteTimes(job, 'tech-1', [], ev);
  assert.equal(st.length, 1);
  assert.equal(st[0].minutes, 161);            // 15:14 → 17:55
  assert.equal(st[0].onSiteNow, false);
  assert.equal(st[0].location, 'Sterling Heights, MI');
});

test('a tech still on site is reported as on site, with no duration', () => {
  const open = { ...(job as object), completedAt: undefined, checkOutAt: undefined } as never;
  const st = buildSiteTimes(open, 'tech-1', [], buildAssignmentEvents(open));
  assert.equal(st[0].onSiteNow, true);
  assert.equal(st[0].minutes, null);
});

test('a job with no history produces no events and no site time', () => {
  assert.deepEqual(buildAssignmentEvents({ history: [] } as never), []);
  assert.deepEqual(buildSiteTimes({} as never, null, [], []), []);
});

test('duration formatting', () => {
  assert.equal(formatDuration(161), '2h 41m');
  assert.equal(formatDuration(45), '45m');
  assert.equal(formatDuration(null), '—');
});
