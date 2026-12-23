import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeProjectDates, projectCrewIds, datesForTechnician, readProjectSchedule, projectScheduleEntries,
  withScheduleOverride, inheritProjectDates, scheduleSignature,
} from '../project-schedule.ts';

const dates = ['2026-12-23', '2026-12-25', '2026-12-28'];
const makeProject = (overrides = {}) => ({
  id: 'fixture-1', name: 'Test project', client: 'Fixture', location: 'Detroit',
  status: 'active', startDate: '2026-12-01', startTime: '8:00 AM',
  team: [{ techId: 'a', role: 'Project Lead' }, { techId: 'b', role: 'Assist Tech' }],
  projectLeadId: 'a', assignedTechnicianIds: ['a', 'b'], projectSchedule: { dates, technicianDates: {} },
  ...overrides,
});

test('normalization drops invalid dates and duplicates and sorts without timezone shifting', () => {
  assert.deepEqual(normalizeProjectDates(['2026-12-28', '2026-12-23', '2026-12-23', '2026-02-30', 'not a date', 1]), ['2026-12-23', '2026-12-28']);
  assert.deepEqual(normalizeProjectDates(['2024-02-29','2026-02-29']), ['2024-02-29']);
});
test('default dates appear for both assigned crew members, not other technicians', () => {
  const p = makeProject();
  assert.deepEqual(projectScheduleEntries([p], 'a').map(x => x.date), dates);
  assert.deepEqual(projectScheduleEntries([p], 'b').map(x => x.date), dates);
  assert.deepEqual(projectScheduleEntries([p], 'c'), []);
  assert.deepEqual(projectScheduleEntries([p], null), []);
  assert.equal(projectScheduleEntries([p], 'a')[0].time, '8:00 AM');
  assert.equal('pay' in projectScheduleEntries([p], 'a')[0], false);
});
test('individual overrides do not change anyone else; explicit empty is not inherit', () => {
  const p = makeProject({ projectSchedule: withScheduleOverride(readProjectSchedule(makeProject()), 'b', ['2026-12-25']) });
  assert.deepEqual(projectScheduleEntries([p], 'a').map(x => x.date), dates);
  assert.deepEqual(projectScheduleEntries([p], 'b').map(x => x.date), ['2026-12-25']);
  const empty = withScheduleOverride(p.projectSchedule, 'b', []);
  assert.deepEqual(datesForTechnician(empty, 'b'), []);
  const reset = inheritProjectDates(empty, ['a', 'b']);
  assert.deepEqual(datesForTechnician(reset, 'b'), dates);
});
test('unscheduled, on-hold and completed projects never generate schedule cards', () => {
  assert.deepEqual(projectScheduleEntries([makeProject({projectSchedule: undefined})], 'a'), []);
  assert.deepEqual(projectScheduleEntries([makeProject({status: 'on-hold'})], 'a'), []);
  assert.deepEqual(projectScheduleEntries([makeProject({status: 'completed'})], 'a'), []);
});
test('removing a tech suppresses stale overrides; legacy crew IDs still work', () => {
  const p = makeProject({team: [{techId:'a',role:'Project Lead'}], assignedTechnicianIds:['a','b'], projectSchedule:{dates,technicianDates:{b:['2026-12-25']}}});
  assert.deepEqual(projectScheduleEntries([p],'b'), []);
  const legacy = makeProject({team:[],projectLeadId:null});
  assert.deepEqual(projectCrewIds(legacy), ['a','b']);
  assert.equal(projectScheduleEntries([legacy], 'b').length, 3);
});
test('two projects on the same day remain separate; schedule signatures detect relevant concurrent edits', () => {
  const first = makeProject(), second = makeProject({id:'fixture-2'});
  assert.equal(projectScheduleEntries([first, second], 'a').length, 6);
  assert.equal(scheduleSignature(first), scheduleSignature({...first, name:'Renamed'}));
  assert.notEqual(scheduleSignature(first), scheduleSignature({...first,status:'completed'}));
  assert.notEqual(scheduleSignature(first), scheduleSignature({...first,projectSchedule:{dates:['2026-12-25'], technicianDates:{}}}));
  assert.notEqual(scheduleSignature(first), scheduleSignature({...first,team:[first.team[0]], assignedTechnicianIds:['a']}));
});

import {
  projectScheduleFromWindows, editableProjectWindows, entryOverlaps, projectWindowTiming,
  validateProjectWindows, changedProjectAttendance, tomorrowProjectWindows, projectDateKey,
  projectProgress, groupProjectDates,
} from '../project-schedule.ts';
const crew = ['a','b'];
const round1 = { id:'round-1', startDate:'2026-12-30', endDate:'2027-01-01', technicianIds:null };
const round2 = { id:'round-2', startDate:'2027-01-04', endDate:'2027-01-08', technicianIds:['a'] };
const windows = [round1, round2];
test('two dates windows across year-end generate two cards, not eight daily assignments', () => {
  const p = makeProject({projectSchedule:projectScheduleFromWindows(windows, crew)});
  const a = projectScheduleEntries([p], 'a'), b = projectScheduleEntries([p], 'b');
  assert.equal(a.length,2); assert.equal(b.length,1);
  assert.deepEqual(a.map(e => [e.windowId,e.date,e.endDate]), [['round-1','2026-12-30','2027-01-01'],['round-2','2027-01-04','2027-01-08']]);
  assert.deepEqual(datesForTechnician(p.projectSchedule,'a'), ['2026-12-30','2026-12-31','2027-01-01','2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08']);
  assert.deepEqual(datesForTechnician(p.projectSchedule,'b'), ['2026-12-30','2026-12-31','2027-01-01']);
  assert.equal('pay' in a[0],false);
  assert.equal(entryOverlaps(a[0],'2026-12-31'),true);
  assert.equal(entryOverlaps(a[0],'2027-01-01'),true);
  assert.equal(entryOverlaps(a[0],'2027-01-02'),false);
  assert.equal(entryOverlaps(a[0],'2026-12-29','2027-01-06'),true);
});
test('date labels are inclusive and distinguish planned ending from actual completion', () => {
  const e = {date:round1.startDate,endDate:round1.endDate};
  assert.equal(projectWindowTiming(e,'2026-12-29').label,'Starts tomorrow');
  assert.equal(projectWindowTiming(e,'2026-12-30').label,'Starts today · 3 days left');
  assert.equal(projectWindowTiming(e,'2026-12-31').label,'Active now · 2 days left');
  assert.equal(projectWindowTiming(e,'2027-01-01').label,'Today · last scheduled day');
  assert.equal(projectWindowTiming(e,'2027-01-02').kind,'ended');
});
test('legacy migration preserves gaps and every existing technician date including explicit exclusions', () => {
  const p = makeProject({projectSchedule:{dates:['2026-12-23','2026-12-24','2026-12-26'],technicianDates:{b:['2026-12-25']}}});
  const prev = readProjectSchedule(p);
  const migrated=projectScheduleFromWindows(editableProjectWindows(prev,crew),crew);
  for(const id of crew) assert.deepEqual(datesForTechnician(migrated,id),datesForTechnician(prev,id));
  assert.deepEqual(changedProjectAttendance(p,{...p,projectSchedule:migrated}),[]);
  assert.deepEqual(groupProjectDates(['2026-12-30','2026-12-31','2027-01-01','2027-01-04']),[{startDate:'2026-12-30',endDate:'2027-01-01'},{startDate:'2027-01-04',endDate:'2027-01-04'}]);
});
test('invalid ranges, overlapping crew, stale technician, and duplicate IDs are blocked', () => {
  assert.equal(validateProjectWindows(windows,crew),null);
  assert.ok(validateProjectWindows([{...round1,endDate:'2026-12-29'}],crew));
  assert.ok(validateProjectWindows([{...round1,endDate:'2027-02-30'}],crew));
  assert.ok(validateProjectWindows([round1,{...round2,startDate:'2027-01-01'}],crew));
  assert.ok(validateProjectWindows([round1,{...round2,technicianIds:['stranger']}],crew));
  assert.ok(validateProjectWindows([round1,{...round2,id:round1.id}],crew));
  assert.equal(validateProjectWindows([{...round1,technicianIds:['b']},{...round2,startDate:'2027-01-01'}],crew),null);
});
test('night-before reminders target the actual next round and crew only, using Detroit calendar dates', () => {
  const p=makeProject({projectSchedule:projectScheduleFromWindows(windows,crew)});
  assert.equal(projectDateKey(new Date('2027-01-04T00:00:00Z')),'2027-01-03');
  assert.deepEqual(tomorrowProjectWindows([p],'2026-12-29').map(x=>x.techId),crew);
  assert.deepEqual(tomorrowProjectWindows([p],'2026-12-30'),[]);
  assert.deepEqual(tomorrowProjectWindows([p],'2027-01-03').map(x=>x.techId),['a']);
  assert.deepEqual(tomorrowProjectWindows([{...p,status:'on-hold'}],'2027-01-03'),[]);
  assert.deepEqual(tomorrowProjectWindows([{...p,team:[p.team[1]],projectLeadId:null,assignedTechnicianIds:['b']}],'2027-01-03'),[]);
});
test('only changed attendance is announced; selecting a different crew does not affect others', () => {
  const p=makeProject({projectSchedule:projectScheduleFromWindows(windows,crew)});
  const q={...p,projectSchedule:projectScheduleFromWindows([round1,{...round2,technicianIds:['b']}],crew)};
  assert.deepEqual(changedProjectAttendance(p,q),[
    {techId:'a',added:[],removed:['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08']},
    {techId:'b',added:['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08'],removed:[]},
  ]);
});
test('dashboard derives real task and milestone progress, no completion inferred from empty phases', () => {
  const p={phases:[{id:'b',phaseNumber:2,name:'Install',tasks:[{isCompleted:false},{isCompleted:true}]},{id:'a',phaseNumber:1,name:'Survey',tasks:[{isCompleted:true}]},{id:'c',phaseNumber:3,name:'Closeout',tasks:[]}]};
  const result=projectProgress(p);
  assert.equal(result.currentPhase.name,'Install'); assert.equal(result.completedPhases,1);
  assert.equal(result.totalPhases,3); assert.equal(result.completedTasks,2); assert.equal(result.remainingTasks,1); assert.equal(result.percent,67);
  assert.equal(projectProgress({phases:[]}).percent,0);
});
test('legacy crew with a shorter visit does not split a longer continuous visit', () => {
  const p = makeProject({projectSchedule:{dates:['2026-12-30','2026-12-31','2027-01-01'],technicianDates:{b:['2026-12-31']}}});
  const migrated=projectScheduleFromWindows(editableProjectWindows(readProjectSchedule(p),crew),crew);
  assert.equal(projectScheduleEntries([{...p,projectSchedule:migrated}],'a').length,1);
  assert.equal(projectScheduleEntries([{...p,projectSchedule:migrated}],'b').length,1);
  assert.deepEqual(changedProjectAttendance(p,{...p,projectSchedule:migrated}),[]);
});
import { pastProjectScheduleEntries } from '../project-schedule.ts';
test('ended windows remain in history for completed projects without exposing future ones', () => {
  const p = makeProject({status:'completed',projectSchedule:projectScheduleFromWindows(windows,crew)});
  assert.deepEqual(projectScheduleEntries([p],'a'),[]);
  assert.deepEqual(pastProjectScheduleEntries([p],'a','2027-01-02').map(e=>e.windowId),['round-1']);
  assert.deepEqual(pastProjectScheduleEntries([p],'stranger','2027-01-09'),[]);
});
