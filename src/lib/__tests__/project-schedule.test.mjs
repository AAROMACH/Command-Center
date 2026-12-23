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
