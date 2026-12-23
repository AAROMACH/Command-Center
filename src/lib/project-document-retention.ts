import type { Project, ProjectDailyLog, ProjectDocument } from './types';
import { getSubroles, isAdmin, isProjectManager, type RoleLike } from './permissions';
import { isNamedLead } from './project-access';
import { isAccountEnabled } from './account-access';

type User = RoleLike & { accountStatus?: string; approvalStatus?: string };
export function canManageDocumentArchive(user: User | null | undefined, uid: string | undefined, project: Project): boolean {
  return !!uid && isAccountEnabled(user) && (
    isAdmin(user) || isProjectManager(user) ||
    (getSubroles(user).includes('project_lead') && isNamedLead(project, uid))
  );
}

export const isArchivedDocument = (document: ProjectDocument): boolean => !!document.archivedAt;

/** Firebase download tokens can change; the file identity is its bucket/object
 * pair, not a previously issued download URL. Alternate URL forms are only
 * normalized for known Firebase/Google Storage hosts. */
function storageIdentity(value: string): string | undefined {
  try {
    const u = new URL(value);
    if (u.protocol === 'gs:') return `${u.host}/${decodeURIComponent(u.pathname.slice(1))}`;
    if (u.hostname === 'firebasestorage.googleapis.com' || u.hostname === 'storage.googleapis.com') {
      const api = u.pathname.match(/^\/(?:v0|download\/storage\/v1)\/b\/([^/]+)\/o\/(.+)$/);
      if (api) return `${decodeURIComponent(api[1])}/${decodeURIComponent(api[2])}`;
      if (u.hostname === 'storage.googleapis.com') return decodeURIComponent(u.pathname.slice(1));
    }
  } catch { /* malformed/external values use exact match only */ }
  return undefined;
}
function sameReference(value: string, document: ProjectDocument) {
  if (value === document.id || (!!document.url && value === document.url)) return true;
  if (!document.url) return false;
  const object = storageIdentity(document.url);
  return !!object && storageIdentity(value) === object;
}
function containsReference(value: unknown, document: ProjectDocument): boolean {
  if (typeof value === 'string') return sameReference(value, document);
  if (Array.isArray(value)) return value.some(v => containsReference(v, document));
  if (value && typeof value === 'object') return Object.values(value).some(v => containsReference(v, document));
  return false;
}

/** Conservative: protect all phase/task-linked assets, even when the phase was
 * removed or the task never reached completion; protect referenced general docs. */
export function documentArchiveBlock(
  document: ProjectDocument,
  project: Project,
  logs: ProjectDailyLog[] = [],
  otherDocs: ProjectDocument[] = [],
): string | null {
  if (document.phaseId || document.taskId || /evidence|signature|verification/i.test(document.label || '')) {
    return 'Phase and task evidence is retained in the active project.';
  }
  if (containsReference(project, document) || logs.some(log => containsReference(log, document))) {
    return 'This document is referenced by the project or a work session.';
  }
  if (document.url && otherDocs.some(d => d.id !== document.id && d.url && sameReference(d.url, document) &&
      (d.phaseId || d.taskId || /evidence|signature|verification/i.test(d.label || '')))) {
    return 'Another project record uses this file as evidence.';
  }
  return null;
}
