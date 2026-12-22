import type { Project } from './types';

/** Scheduled attendance is separate from project start dates and actual timesheets. */
export type ProjectSchedule = {
  dates: string[];
  /** Missing key = inherit project dates; [] = explicitly not scheduled. */
  technicianDates: Record<string, string[]>;
};

export type ProjectScheduleEntry = {
  projectId: string;
  name: string;
  client: string;
  location: string;
  date: string;
  time?: string;
};

export function normalizeProjectDates(dates: unknown): string[] {
  if (!Array.isArray(dates)) return [];
  return [...new Set(dates.filter((date): date is string => {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  }))].sort();
}

export function projectCrewIds(project: Pick<Project, 'team' | 'assignedTechnicianIds' | 'projectLeadId'>): string[] {
  // The team is authoritative when populated; older records may only have IDs.
  const team = (project.team || []).map(member => member.techId).filter(Boolean);
  return [...new Set([...(team.length ? team : project.assignedTechnicianIds || []), ...(project.projectLeadId ? [project.projectLeadId] : [])])].sort();
}

export function readProjectSchedule(project: Pick<Project, 'projectSchedule'>): ProjectSchedule {
  const raw = project.projectSchedule;
  return {
    dates: normalizeProjectDates(raw?.dates),
    technicianDates: Object.fromEntries(Object.entries(raw?.technicianDates || {})
      .filter(([, dates]) => Array.isArray(dates))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, dates]) => [id, normalizeProjectDates(dates)])),
  };
}

export function datesForTechnician(schedule: ProjectSchedule, techId: string): string[] {
  return Object.hasOwn(schedule.technicianDates, techId)
    ? schedule.technicianDates[techId]
    : schedule.dates;
}

export function projectScheduleEntries(projects: Project[], techId: string | null): ProjectScheduleEntry[] {
  if (!techId) return [];
  return projects.flatMap(project => {
    if (project.status !== 'active' || !projectCrewIds(project).includes(techId)) return [];
    const dates = datesForTechnician(readProjectSchedule(project), techId);
    return dates.map(date => ({
      projectId: project.id, name: project.name || project.id, client: project.client,
      location: project.location, date, time: project.startTime,
    }));
  }).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name) || a.projectId.localeCompare(b.projectId));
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
