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
  // Genuinely still on site: checked in, and nothing in the history says they
  // left. Clearing the fields alone is not enough — this fixture's timeline
  // contains a check-out, which now correctly closes the session even when
  // the field is missing (see the regression below).
  const open = {
    checkInAt: '2026-11-28T15:14:00.000Z',
    history: [
      { type: 'note', date: '2026-11-28T15:14:00.000Z',
        details: 'Arrival verified at 10:14 AM. Status: ON SITE. Location: [Sterling Heights, MI].',
        user: 'Marcus T.' },
    ],
  } as never;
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

// ── Regressions from the reported bugs ────────────────────────────────────
// All three came from one habit: `historyEntry` wrote `date` as 'MM-dd-yyyy',
// throwing the clock away, while the true instant sat unread in `at`.

test('a date-only row falls back to its `at` instant instead of midnight', () => {
  const events = buildAssignmentEvents({
    history: [{
      type: 'note',
      date: '11-30-2026',                     // what the writer actually stored
      at: '2026-11-30T16:42:00.000Z',         // the real instant, unread before
      details: 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [Wayne, MI].',
      user: 'Nicholas Simmons',
    }],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].at?.toISOString(), '2026-11-30T16:42:00.000Z');
  // The symptom: anything parsed from the date alone lands on local midnight.
  assert.notEqual(events[0].at?.getHours(), 0);
});

test('a date-only row with no `at` still renders, just without a clock', () => {
  const events = buildAssignmentEvents({
    history: [{ type: 'status_change', date: '11-30-2026', details: 'Job assigned.', user: 'Admin' }],
  });
  assert.ok(events[0].at instanceof Date);
  assert.equal(events[0].at?.getHours(), 0);
});

test('site time finds the arrival location despite a date-only arrival row', () => {
  // Exactly the reported case: checkInAt is a true instant, the arrival event
  // carries only a date, so the 10-minute match failed and the card read
  // "Not recorded".
  const job = {
    checkInAt: '2026-11-30T16:42:00.000Z',
    history: [{
      type: 'note',
      date: '11-30-2026',
      details: 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [Wayne, MI].',
      user: 'Nicholas Simmons',
    }],
  };
  const events = buildAssignmentEvents(job);
  const [site] = buildSiteTimes(job, 'tech-1', [], events);
  assert.equal(site.location, 'Wayne, MI');
});

test('a check-out ends the session instead of reading "on site now"', () => {
  // The lead's checkOut wrote `status` but never `checkOutAt`, so site time
  // saw a check-in with no end.
  const job = {
    checkInAt: '2026-11-30T16:42:00.000Z',
    checkOutAt: '2026-11-30T19:12:00.000Z',
    history: [],
  };
  const [site] = buildSiteTimes(job, 'tech-1', [], buildAssignmentEvents(job));
  assert.equal(site.onSiteNow, false);
  assert.equal(site.minutes, 150);
  assert.equal(formatDuration(site.minutes), '2h 30m');
});

test('a check-in shows on-site rather than the coordinates it recorded', () => {
  const job = {
    lat: 42.2814,
    lng: -83.3863,
    checkInAt: '2026-11-30T16:42:00.000Z',
    history: [{
      type: 'note',
      date: '2026-11-30T16:42:00.000Z',
      at: '2026-11-30T16:42:00.000Z',
      lat: 42.2820,
      lng: -83.3870,
      onSite: true,
      distanceMi: 0.1,
      details: 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [42.2814, -83.3863].',
      user: 'Nicholas Simmons',
    }],
  };
  const events = buildAssignmentEvents(job);
  assert.equal(events[0].location, 'On site');
  assert.equal(events[0].presence?.onSite, true);

  const [site] = buildSiteTimes(job, 'tech-1', [], events);
  assert.equal(site.location, 'On site');
  assert.equal(site.presence?.onSite, true);
});

test('an off-site check-in says so, with the distance', () => {
  const job = {
    lat: 42.2814,
    lng: -83.3863,
    checkInAt: '2026-11-30T16:42:00.000Z',
    history: [{
      type: 'note',
      date: '2026-11-30T16:42:00.000Z',
      at: '2026-11-30T16:42:00.000Z',
      lat: 42.3914, lng: -83.3527,
      details: 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [42.3914, -83.3527].',
      user: 'Nicholas Simmons',
    }],
  };
  const events = buildAssignmentEvents(job);
  assert.equal(events[0].presence?.onSite, false);
  assert.match(events[0].location || '', /^Off site \(/);
});

test('a bare coordinate pair is never shown to a reader', () => {
  // An older check-in, no stored fix, and a job that never geocoded.
  const job = {
    history: [{
      type: 'note',
      date: '11-29-2026',
      details: 'Arrival verified at 9:02 AM. Status: ON SITE. Location: [42.2814, -83.3863].',
      user: 'Nicholas Simmons',
    }],
  };
  const events = buildAssignmentEvents(job);
  assert.doesNotMatch(events[0].location || '', /\d+\.\d+/);
});

test('a recorded check-out ends the session even with no checkOutAt field', () => {
  // The reported case: the lead's check-out wrote status and nothing else, so
  // the field is missing while a "Checked out" event sits in the history.
  const job = {
    checkInAt: '2026-11-30T16:42:00.000Z',
    history: [
      { type: 'note', date: '2026-11-30T16:42:00.000Z',
        details: 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [Wayne, MI].',
        user: 'Nicholas Simmons' },
      { type: 'note', date: '2026-11-30T21:09:00.000Z',
        details: 'Session paused at 4:09 PM. Status: CHECKED OUT. Location: [Wayne, MI].',
        user: 'Nicholas Simmons' },
    ],
  };
  const events = buildAssignmentEvents(job);
  const [site] = buildSiteTimes(job, 'tech-1', [], events, { 'tech-1': 'Nicholas Simmons' });

  assert.equal(site.onSiteNow, false);
  assert.equal(site.minutes, 267);
  assert.equal(formatDuration(site.minutes), '4h 27m');
});

test('one person\'s check-out never closes another\'s session', () => {
  const job = {
    checkInAt: '2026-11-30T16:00:00.000Z',
    helperProgress: { 'helper-1': { status: 'in-progress' as const, checkInAt: '2026-11-30T16:05:00.000Z' } },
    history: [
      { type: 'note', date: '2026-11-30T16:00:00.000Z',
        details: 'Arrival verified at 11:00 AM. Status: ON SITE. Location: [Wayne, MI].',
        user: 'Nicholas Simmons' },
      { type: 'note', date: '2026-11-30T18:00:00.000Z',
        details: 'Helper checked out at 1:00 PM. Location: [Wayne, MI].',
        user: 'Daniel Aaron (helper)' },
    ],
  };
  const events = buildAssignmentEvents(job as never);
  const times = buildSiteTimes(job as never, 'tech-1', ['helper-1'], events,
    { 'tech-1': 'Nicholas Simmons', 'helper-1': 'Daniel Aaron' });

  const lead = times.find(t => t.role === 'lead')!;
  const helper = times.find(t => t.role === 'helper')!;
  // The helper left; the lead is still on site.
  assert.equal(helper.onSiteNow, false);
  assert.equal(lead.onSiteNow, true);
});

test('with no names to match, the fallback only applies to a solo job', () => {
  const history = [
    { type: 'note', date: '2026-11-30T16:00:00.000Z',
      details: 'Arrival verified at 11:00 AM. Status: ON SITE. Location: [Wayne, MI].', user: 'Someone' },
    { type: 'note', date: '2026-11-30T18:00:00.000Z',
      details: 'Session paused at 1:00 PM. Status: CHECKED OUT. Location: [Wayne, MI].', user: 'Someone' },
  ];
  const solo = { checkInAt: '2026-11-30T16:00:00.000Z', history };
  assert.equal(buildSiteTimes(solo, 'tech-1', [], buildAssignmentEvents(solo))[0].onSiteNow, false);

  // With a helper on the job and no names, attribution is a guess — so it
  // stays open rather than crediting the wrong person's departure.
  const crew = {
    checkInAt: '2026-11-30T16:00:00.000Z',
    helperProgress: { 'helper-1': { status: 'in-progress' as const, checkInAt: '2026-11-30T16:05:00.000Z' } },
    history,
  };
  const lead = buildSiteTimes(crew as never, 'tech-1', ['helper-1'], buildAssignmentEvents(crew as never))
    .find(t => t.role === 'lead')!;
  assert.equal(lead.onSiteNow, true);
});

test('a lunch break is not paid for', () => {
  // Checked out at noon, back on at 1, finished at 4. Measuring first arrival
  // to last departure would bill 7 hours for 6 worked.
  const job = {
    checkInAt: '2026-11-30T14:00:00.000Z',
    history: [
      { type: 'note', date: '2026-11-30T14:00:00.000Z',
        details: 'Arrival verified at 9:00 AM. Status: ON SITE. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T17:00:00.000Z',
        details: 'Session paused at 12:00 PM. Status: CHECKED OUT. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T18:00:00.000Z',
        details: 'Arrival verified at 1:00 PM. Status: ON SITE. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T21:00:00.000Z',
        details: 'Session paused at 4:00 PM. Status: CHECKED OUT. Location: [Wayne, MI].', user: 'Nick' },
    ],
  } as never;
  const [site] = buildSiteTimes(job, 'tech-1', [], buildAssignmentEvents(job), { 'tech-1': 'Nick' });

  assert.equal(site.sessions.length, 2);
  assert.equal(site.minutes, 360);            // 3h + 3h, not 7h
  assert.equal(formatDuration(site.minutes), '6h 0m');
  assert.equal(site.onSiteNow, false);
});

test('a tech back from lunch reads as on site, with no total yet', () => {
  const job = {
    checkInAt: '2026-11-30T14:00:00.000Z',
    history: [
      { type: 'note', date: '2026-11-30T14:00:00.000Z',
        details: 'Arrival verified at 9:00 AM. Status: ON SITE. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T17:00:00.000Z',
        details: 'Session paused at 12:00 PM. Status: CHECKED OUT. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T18:00:00.000Z',
        details: 'Arrival verified at 1:00 PM. Status: ON SITE. Location: [Wayne, MI].', user: 'Nick' },
    ],
  } as never;
  const [site] = buildSiteTimes(job, 'tech-1', [], buildAssignmentEvents(job), { 'tech-1': 'Nick' });

  assert.equal(site.onSiteNow, true);
  // A running total would be read as the final figure.
  assert.equal(site.minutes, null);
  assert.equal(site.sessions.length, 2);
  assert.equal(site.sessions[0].minutes, 180);
  assert.equal(site.sessions[1].out, null);
});

test('a break closes a session and coming back opens a new one', () => {
  // The wording the pause and resume actions actually write.
  const job = {
    checkInAt: '2026-11-30T14:00:00.000Z',
    history: [
      { type: 'note', date: '2026-11-30T14:00:00.000Z',
        details: 'Arrival verified at 9:00 AM. Status: ON SITE. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T17:00:00.000Z',
        details: 'Break started at 12:00 PM. Status: ON BREAK. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T18:00:00.000Z',
        details: 'Back from break at 1:00 PM. Status: ON SITE. Location: [Wayne, MI].', user: 'Nick' },
      { type: 'note', date: '2026-11-30T21:00:00.000Z',
        details: 'Session paused at 4:00 PM. Status: CHECKED OUT. Location: [Wayne, MI].', user: 'Nick' },
    ],
  } as never;
  const events = buildAssignmentEvents(job);

  // A break must read as leaving, not as a note, or the hour gets paid.
  assert.equal(events.find(e => e.label === 'Break')?.category, 'departure');
  assert.equal(events.find(e => e.label === 'Back from break')?.category, 'arrival');

  const [site] = buildSiteTimes(job, 'tech-1', [], events, { 'tech-1': 'Nick' });
  assert.equal(site.sessions.length, 2);
  assert.equal(site.minutes, 360);
  assert.equal(site.onSiteNow, false);
});
