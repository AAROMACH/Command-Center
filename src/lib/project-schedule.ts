import type { Project } from './types';

/** Date-only, inclusive work windows. null means the entire current crew. */
export type ProjectScheduleWindow = {
  id: string;
  startDate: string;
  endDate: string;
  technicianIds: string[] | null;
};

/** Attendance planning, never a work order, time entry or payroll entry.
 * dates/technicianDates remain a backward-compatible projection for older clients.
 */
export type ProjectSchedule = {
  dates: string[];
  technicianDates: Record<string, string[]>;
  windows?: ProjectScheduleWindow[];
};

export type ProjectScheduleEntry = {
  projectId: string;
  windowId: string;
  name: string;
  client: string;
  location: string;
  /** Start of the inclusive window. */
  date: string;
  endDate: string;
  time?: string;
};

const DAY = 86_400_000;
export const MAX_WINDOW_DAYS = 366;

function validDate(date: unknown): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const n = new Date(date + 'T00:00:00Z');
  return Number.isFinite(n.getTime()) && n.toISOString().slice(0, 10) === date;
}

export function normalizeProjectDates(dates: unknown): string[] {
  return Array.isArray(dates) ? [...new Set(dates.filter(validDate))].sort() : [];
}

export function dateDelta(from: string, to: string): number {
  return (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY;
}

export function shiftProjectDate(date: string, days: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
}

export function projectDateKey(now: Date = new Date(), timeZone = 'America/Detroit'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function validWindow(w: ProjectScheduleWindow) {
  return !!w.id && validDate(w.startDate) && validDate(w.endDate) && w.startDate <= w.endDate
    && dateDelta(w.startDate, w.endDate) < MAX_WINDOW_DAYS;
}

export function windowDates(w: Pick<ProjectScheduleWindow, 'startDate' | 'endDate'>): string[] {
  if (!validDate(w.startDate) || !validDate(w.endDate) || w.startDate > w.endDate) return [];
  const count = dateDelta(w.startDate, w.endDate) + 1;
  if (count > MAX_WINDOW_DAYS) return [];
  return Array.from({ length: count }, (_, i) => shiftProjectDate(w.startDate, i));
}

export function projectCrewIds(project: Pick<Project, 'team' | 'assignedTechnicianIds' | 'projectLeadId'>): string[] {
  const team = (project.team || []).map(member => member.techId).filter(Boolean);
  return [...new Set([...(team.length ? team : project.assignedTechnicianIds || []), ...(project.projectLeadId ? [project.projectLeadId] : [])])].sort();
}

export function windowCrew(w: ProjectScheduleWindow, crew: readonly string[]): string[] {
  const ids = w.technicianIds;
  return ids === null ? [...crew] : crew.filter(id => ids.includes(id));
}

export function readProjectSchedule(project: Pick<Project, 'projectSchedule'>): ProjectSchedule {
  const raw = project.projectSchedule;
  return {
    dates: normalizeProjectDates(raw?.dates),
    technicianDates: Object.fromEntries(Object.entries(raw?.technicianDates || {})
      .filter(([, dates]) => Array.isArray(dates))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, dates]) => [id, normalizeProjectDates(dates)])),
    ...(Array.isArray(raw?.windows) ? { windows: raw.windows.filter(w => w && validWindow(w) && (w.technicianIds === null || Array.isArray(w.technicianIds))).map(w => ({
      id: w.id, startDate: w.startDate, endDate: w.endDate,
      technicianIds: w.technicianIds === null ? null : [...new Set(w.technicianIds.filter(id => typeof id === 'string'))].sort(),
    })) } : {}),
  };
}

export function datesForTechnician(schedule: ProjectSchedule, techId: string): string[] {
  if (schedule.windows) return normalizeProjectDates(schedule.windows.filter(w => w.technicianIds === null || w.technicianIds.includes(techId)).flatMap(windowDates));
  return Object.hasOwn(schedule.technicianDates, techId) ? schedule.technicianDates[techId] : schedule.dates;
}

/** Legacy schedules are grouped only across actually adjacent days. Gaps and
 * differences in attendance are preserved, never filled by guessing. */
export function groupProjectDates(dates: string[]): { startDate: string; endDate: string }[] {
  const groups: { startDate: string; endDate: string }[] = [];
  for (const date of normalizeProjectDates(dates)) {
    const tail = groups.at(-1);
    if (tail && dateDelta(tail.endDate, date) === 1 && dateDelta(tail.startDate, date) < MAX_WINDOW_DAYS) tail.endDate = date;
    else groups.push({ startDate: date, endDate: date });
  }
  return groups;
}

/** Editable migration is derived from the exact existing attendance. It does
 * not write to Firestore until the user explicitly saves. */
export function editableProjectWindows(schedule: ProjectSchedule, crew: readonly string[]): ProjectScheduleWindow[] {
  if (schedule.windows) return schedule.windows;
  if (!crew.length) return groupProjectDates(schedule.dates).map(range => ({
    id: `legacy-${range.startDate}-${range.endDate}`, ...range, technicianIds: null,
  }));
  // Group each person's uninterrupted attendance first. A shorter overlapping
  // visit by another tech must not split the first technician's long window.
  const ranges = new Map<string, { startDate: string; endDate: string; roster: string[] }>();
  for (const id of crew) for (const range of groupProjectDates(datesForTechnician(schedule, id))) {
    const key = `${range.startDate}:${range.endDate}`;
    const item = ranges.get(key) || { ...range, roster: [] };
    item.roster.push(id); ranges.set(key, item);
  }
  const covered = new Set(crew.flatMap(id => datesForTechnician(schedule, id)));
  const empty = groupProjectDates(schedule.dates.filter(d => !covered.has(d))).map(range => ({
    ...range, roster: [] as string[],
  }));
  return [...ranges.values(), ...empty].map(({ roster, ...range }, i) => ({
    id: `legacy-${i}-${range.startDate}-${range.endDate}`, ...range,
    technicianIds: roster.length === crew.length && windowDates(range).every(date => schedule.dates.includes(date)) ? null : roster,
  })).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function validateProjectWindows(windows: ProjectScheduleWindow[], crew: readonly string[]): string | null {
  const ids = new Set<string>();
  if (windows.length > 100) return 'Use no more than 100 schedule windows per project.';
  for (const w of windows) {
    if (!validWindow(w)) return 'Each window needs valid start and end dates, in order (maximum 366 days).';
    if (ids.has(w.id)) return 'Duplicate schedule window.';
    ids.add(w.id);
    if (w.technicianIds?.some(id => !crew.includes(id))) return 'A scheduled technician is no longer on the crew.';
  }
  // Keep the backward-compatible daily projection within a safe document size.
  const cells = windows.reduce((sum, w) => sum + (dateDelta(w.startDate, w.endDate) + 1) * (1 + windowCrew(w, crew).length), 0);
  if (cells > 25_000) return 'This schedule is too large; split it into smaller projects or rounds.';
  for (let i = 0; i < windows.length; i++) for (let j = i + 1; j < windows.length; j++) {
    const a = windows[i], b = windows[j];
    if (a.startDate <= b.endDate && b.startDate <= a.endDate && ((a.technicianIds === null && b.technicianIds === null) || windowCrew(a, crew).some(id => windowCrew(b, crew).includes(id)))) {
      return 'One technician is scheduled in overlapping windows. Adjust the dates or crew.';
    }
  }
  return null;
}

/** New canonical windows plus exact legacy projections, including empty overrides. */
export function projectScheduleFromWindows(windows: ProjectScheduleWindow[], crew: readonly string[]): ProjectSchedule {
  const error = validateProjectWindows(windows, crew);
  if (error) throw new Error(error);
  const sorted = windows.map(w => ({ ...w, technicianIds: w.technicianIds === null ? null : [...new Set(w.technicianIds)].sort() }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.id.localeCompare(b.id));
  const dates = normalizeProjectDates(sorted.flatMap(windowDates));
  const technicianDates = Object.fromEntries(crew.map(id => [id, normalizeProjectDates(sorted.filter(w => windowCrew(w, crew).includes(id)).flatMap(windowDates))]));
  return { dates, technicianDates, windows: sorted };
}

export function projectScheduleEntries(projects: Project[], techId: string | null): ProjectScheduleEntry[] {
  if (!techId) return [];
  return projects.flatMap(project => {
    if (project.status !== 'active' || !projectCrewIds(project).includes(techId)) return [];
    const schedule = readProjectSchedule(project);
    const windows = schedule.windows
      ? schedule.windows.filter(w => windowCrew(w, projectCrewIds(project)).includes(techId))
      : groupProjectDates(datesForTechnician(schedule, techId)).map(w => ({ ...w, id: `legacy-${w.startDate}-${w.endDate}` }));
    return windows.map(w => ({
      projectId: project.id, windowId: w.id, name: project.name || project.id, client: project.client,
      location: project.location, date: w.startDate, endDate: w.endDate, time: project.startTime,
    }));
  }).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name) || a.projectId.localeCompare(b.projectId));
}

/** History is the ended plan, not proof of attendance. Completed/on-hold
 * projects may still appear here, but never publish their future windows. */
export function pastProjectScheduleEntries(projects: Project[], techId: string | null, today: string) {
  return projectScheduleEntries(projects.map(p => ({ ...p, status: 'active' })), techId).filter(e => e.endDate < today);
}

export function entryOverlaps(entry: ProjectScheduleEntry, from: string, to = from): boolean {
  return entry.date <= to && entry.endDate >= from;
}
export function projectWindowTiming(entry: Pick<ProjectScheduleEntry, 'date' | 'endDate'>, today: string) {
  if (entry.endDate < today) return { kind: 'ended' as const, label: 'Window ended' };
  if (entry.date > today) {
    const days = dateDelta(today, entry.date);
    return { kind: 'upcoming' as const, label: days === 1 ? 'Starts tomorrow' : `Starts in ${days} days` };
  }
  const days = dateDelta(today, entry.endDate) + 1;
  return { kind: 'active' as const, label: days === 1 ? 'Today · last scheduled day' : `${today === entry.date ? 'Starts today' : 'Active now'} · ${days} days left` };
}

export function scheduleSignature(project: Pick<Project, 'projectSchedule' | 'team' | 'assignedTechnicianIds' | 'projectLeadId' | 'status'>): string {
  return JSON.stringify([project.status, projectCrewIds(project), readProjectSchedule(project)]);
}
export function withScheduleOverride(schedule: ProjectSchedule, techId: string, dates: unknown): ProjectSchedule {
  return { ...schedule, technicianDates: { ...schedule.technicianDates, [techId]: normalizeProjectDates(dates) } };
}
export function inheritProjectDates(schedule: ProjectSchedule, techIds: string[]): ProjectSchedule {
  const technicianDates = { ...schedule.technicianDates };
  techIds.forEach(id => delete technicianDates[id]);
  return { ...schedule, technicianDates };
}

/** Compare real attendance, not window IDs, so converting legacy dates alone
 * never generates a spurious notification. */
export function changedProjectAttendance(before: Project, after: Project) {
  const crew = new Set([...projectCrewIds(before), ...projectCrewIds(after)]);
  return [...crew].flatMap(techId => {
    const oldDates = projectScheduleEntries([before], techId).flatMap(e => windowDates({ startDate: e.date, endDate: e.endDate }));
    const newDates = projectScheduleEntries([after], techId).flatMap(e => windowDates({ startDate: e.date, endDate: e.endDate }));
    const added = normalizeProjectDates(newDates.filter(d => !oldDates.includes(d)));
    const removed = normalizeProjectDates(oldDates.filter(d => !newDates.includes(d)));
    return added.length || removed.length ? [{ techId, added, removed }] : [];
  });
}

/** Only a window beginning tomorrow is a reminder, once per window/tech/date. */
export function tomorrowProjectWindows(projects: Project[], today: string) {
  const tomorrow = shiftProjectDate(today, 1);
  return projects.flatMap(project => projectCrewIds(project).flatMap(techId =>
    projectScheduleEntries([project], techId).filter(e => e.date === tomorrow).map(entry => ({ techId, entry }))));
}

/** Milestones are the project's real ordered phases; empty phases are not
 * treated as completed, and no work/time completion is inferred from dates. */
export function projectProgress(project: Pick<Project, 'phases'>) {
  const phases = [...(project.phases || [])].sort((a,b) => a.phaseNumber-b.phaseNumber);
  const tasks = phases.flatMap(p => p.tasks || []);
  const complete = (p: Project['phases'][number]) => !!p.tasks?.length && p.tasks.every(t => t.isCompleted);
  const completedTasks = tasks.filter(t => t.isCompleted).length;
  return { totalTasks: tasks.length, completedTasks, remainingTasks: tasks.length-completedTasks,
    totalPhases: phases.length, completedPhases: phases.filter(complete).length,
    currentPhase: phases.find(p => !complete(p)) || null,
    percent: tasks.length ? Math.round(completedTasks/tasks.length*100) : 0 };
}
