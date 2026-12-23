import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScheduledProjectCard, ScheduledProjectRow } from './scheduled-project-card';
import { ProjectWindowEditor } from './project-window-editor';
import { projectScheduleFromWindows, projectScheduleEntries, type ProjectScheduleWindow } from '@/lib/project-schedule';
import type { Project } from '@/lib/types';

// The standalone tsx test runner uses classic JSX; Next itself supplies the automatic runtime.
(globalThis as typeof globalThis & { React: typeof React }).React = React;
const windows: ProjectScheduleWindow[] = [
  {id:'1',startDate:'2026-12-30',endDate:'2027-01-01',technicianIds:null},
  {id:'2',startDate:'2027-01-04',endDate:'2027-01-08',technicianIds:['a']},
];

test('the actual project card/row and date editor render the two-round example', () => {
  const project = {
    id:'P-demo',name:'Test project',client:'Fixture',location:'Detroit',status:'active',startTime:'8 AM',
    team:[{techId:'a'},{techId:'b'}],assignedTechnicianIds:['a','b'],
    projectSchedule:projectScheduleFromWindows(windows,['a','b']),
  } as Project;
  const entries=projectScheduleEntries([project],'a');
  const cards=renderToStaticMarkup(<>{entries.map(entry=><ScheduledProjectCard key={entry.windowId} entry={entry} today="2026-12-31"/>)}</>);
  const rows=renderToStaticMarkup(<table><tbody>{entries.map(entry=><ScheduledProjectRow key={entry.windowId} entry={entry} today="2026-12-31"/>)}</tbody></table>);
  const editor=renderToStaticMarkup(<ProjectWindowEditor windows={windows} crew={['a','b']} nameOf={id=>id} onChange={()=>{}}/>);
  assert.equal((cards.match(/<article/g)||[]).length,2);
  assert.equal((rows.match(/<tr/g)||[]).length,2);
  assert.match(cards,/Active now · 2 days left/);
  assert.match(cards,/Starts in 4 days/);
  assert.match(cards,/\/tech\/projects\/P-demo\?tab=timesheets/);
  assert.match(rows,/Project/);
  assert.match(editor,/Round 1/);
  assert.match(editor,/Round 2/);
  assert.match(editor,/Through \(inclusive\)/);
  assert.match(editor,/Add date window/);
});
