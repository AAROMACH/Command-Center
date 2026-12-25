import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeCorrection, applySiteCorrections, canCorrectSiteTime, canCorrectTechTime, correctedSiteMinutes, siteClockKey, validSiteSessions } from '../site-time-corrections';
import { buildAssignmentEvents, buildSiteTimes } from '../assignment-events';
import { billableHours, loggedTimeByJob, minutesOnSiteByJob } from '../job-invoicing';
import type { WorkOrder, TripLog, AssignmentTimeLog } from '../types';

const iso = (h: number, m = 0) => new Date(Date.UTC(2025, 11, 23, h, m)).toISOString();
const sessions = [{ in: iso(14), out: iso(15) }, { in: iso(16), out: iso(17, 15) }];
const raw = { id: 'job', status: 'completed', assignedTechnicianId: 'lead', additionalTechnicianIds: ['helper'], checkInAt: iso(14, 30), checkOutAt: iso(17), helperProgress: {helper: {status: 'completed', checkInAt: iso(15), checkOutAt: iso(16)}} } as Partial<WorkOrder>;
const correction = { sessions, revision: 'r1', correctedAt: iso(18), sourceClock: siteClockKey(raw, 'lead') };
const job = {...raw, siteTimeCorrections: {lead: correction}};

test('only authorized active admin personnel can correct site time', () => {
  assert.equal(canCorrectSiteTime({roles: ['super_admin']}), true);
  assert.equal(canCorrectSiteTime({roles: ['dispatch_admin']}), true);
  assert.equal(canCorrectSiteTime({roles: ['payroll_admin']}), true);
  assert.equal(canCorrectSiteTime({roles: ['field_technician'], permissionOverrides: {'admin.assignments.manage': true}}), false);
  assert.equal(canCorrectSiteTime({roles: ['super_admin'], accountStatus: 'inactive'}), false);
  assert.equal(canCorrectSiteTime({roles: ['super_admin'], approvalStatus: 'pending'}), false);
  assert.equal(canCorrectSiteTime({roles: ['dispatch_admin'], permissionOverrides: {'admin.assignments.manage': false}}), false);
});

test('completed member only; an active helper or reassigned lead cannot be corrected', () => {
  assert.equal(canCorrectTechTime(job, 'lead'), true);
  assert.equal(canCorrectTechTime(job, 'helper'), true);
  assert.equal(canCorrectTechTime(job, 'stranger'), false);
  assert.equal(canCorrectTechTime({...job, status: 'in-progress'}, 'lead'), false);
  assert.equal(canCorrectTechTime({...job, helperProgress:{helper:{status:'in-progress'}}}, 'helper'), false);
  assert.equal(activeCorrection({...job, assignedTechnicianId: 'new'}, 'lead'), undefined);
});

test('sessions preserve breaks, reject impossible times and overlapping visits', () => {
  assert.equal(validSiteSessions(sessions), true);
  assert.equal(correctedSiteMinutes(sessions), 135);
  assert.equal(validSiteSessions([{in:iso(16),out:iso(15)}]), false);
  assert.equal(validSiteSessions([{in:iso(14),out:iso(16)}, {in:iso(15),out:iso(17)}]), false);
  assert.equal(validSiteSessions([{in:iso(14),out:iso(14)}]), false);
  assert.equal(validSiteSessions([{in:iso(14),out:'bad'}]), false);
  assert.equal(validSiteSessions([{in:iso(14),out:iso(15)}], Date.parse(iso(14,30))), false);
  assert.equal(validSiteSessions([{in:iso(23),out:new Date(Date.UTC(2025,11,24,1)).toISOString()}]), true);
});

test('timeline shows corrected duration and raw GPS event is retained', () => {
  const withHistory = {...job, history:[{type:'note',date:iso(14,30),details:'Arrival verified. Location: [Detroit, MI].',user:'Lead'}, {type:'note',date:iso(17),details:'Checked out.',user:'Lead'}, {type:'site_time_correction',date:iso(18),details:'Site time corrected for Lead.',user:'Admin'}]};
  const events = buildAssignmentEvents(withHistory);
  assert.equal(events[0].label, 'Site time corrected');
  assert.equal(events[2].at?.toISOString(), iso(14,30));
  const st = buildSiteTimes(withHistory, 'lead', ['helper'], events, {lead:'Lead',helper:'Helper'});
  assert.equal(st[0].minutes,135);
  assert.equal(st[0].checkInAt?.toISOString(),iso(14));
  assert.equal(st[0].checkOutAt?.toISOString(),iso(17,15));
  assert.equal(st[0].location,'Detroit, MI');
  assert.equal(st[1].minutes,60);
  assert.equal(withHistory.checkInAt,iso(14,30));
});

test('new arrival/departure after reopen invalidates old correction', () => {
  assert.equal(activeCorrection({...job, status:'in-progress'}, 'lead'), undefined);
  assert.equal(activeCorrection({...job, checkOutAt:iso(19)}, 'lead'), undefined);
  assert.equal(activeCorrection({...job, status:'archived',previousStatus:'completed'}, 'lead')?.revision,'r1');
});

test('invoice and tech-only time use same corrected intervals without double counting', () => {
  const trip = (id: string, tech: string, start: string, end: string): TripLog => ({id, technicianId:tech, assignmentId:'job', date:'2025-12-23', arrivedAt:start, endTime:end} as TripLog);
  const trips = [trip('a','lead','9:30 AM','12:00 PM'), trip('b','helper','10:00 AM','11:00 AM')];
  assert.equal(minutesOnSiteByJob(trips,[job]).get('job'),195);
  assert.equal(minutesOnSiteByJob(trips,[job],'lead').get('job'),135);
  assert.equal(minutesOnSiteByJob(trips,[job],'helper').get('job'),60);
  assert.equal(loggedTimeByJob(trips,[job]).get('job')?.totalMinutes,195);
  assert.equal(billableHours(195),3.25);
  assert.equal(minutesOnSiteByJob([], [job]).get('job'),135);
  const untouched = {id:'other',workOrderId:'unrelated',techId:'lead',checkInTime:iso(14),checkOutTime:iso(15),minutesWorked:60,location:'original'} as AssignmentTimeLog;
  assert.ok(applySiteCorrections([untouched],[job]).includes(untouched));
});
