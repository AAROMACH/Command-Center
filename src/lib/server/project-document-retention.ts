import type { Firestore } from 'firebase-admin/firestore';
import type { Project, ProjectDailyLog, ProjectDocument, Technician } from '../types';
import { canManageDocumentArchive, documentArchiveBlock, isArchivedDocument } from '../project-document-retention';

export class ProjectDocumentError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

export async function setProjectDocumentArchive(
  db: Firestore, uid: string, projectId: string, documentId: string, action: 'archive' | 'restore',
) {
  if (!['archive', 'restore'].includes(action) || !documentId || documentId.includes('/') || !projectId || projectId.includes('/')) {
    throw new ProjectDocumentError('Invalid document action.', 400);
  }
  const projectRef = db.doc(`projects/${projectId}`);
  const documentRef = db.doc(`projectDocuments/${documentId}`);
  const eventRef = db.collection('projectDocumentRetentionEvents').doc();
  const when = new Date().toISOString();
  return db.runTransaction(async tx => {
    const [user, p, d] = await Promise.all([
      tx.get(db.doc(`users/${uid}`)), tx.get(projectRef), tx.get(documentRef)
    ]);
    if (!p.exists || !d.exists || d.data()?.projectId !== projectId) throw new ProjectDocumentError('Document not found on this project.', 404);
    const project = { ...p.data(), id: projectId } as Project;
    const document = { ...d.data(), id: documentId } as ProjectDocument;
    if (!canManageDocumentArchive(user.data() as Technician, uid, project)) throw new ProjectDocumentError('Project manager or lead authorization required.', 403);
    if ((action === 'archive') === isArchivedDocument(document)) return { ok: true, unchanged: true };
    if (action === 'archive') {
      const [logs, docs] = await Promise.all([
        tx.get(db.collection('projectDailyLogs').where('projectId', '==', projectId)),
        tx.get(db.collection('projectDocuments').where('projectId', '==', projectId)),
      ]);
      const blockage = documentArchiveBlock(document, project,
        logs.docs.map(l => ({ ...l.data(), id: l.id } as ProjectDailyLog)),
        docs.docs.map(f => ({ ...f.data(), id: f.id } as ProjectDocument)));
      if (blockage) throw new ProjectDocumentError(blockage);
    }
    // Update only archive markers. The original record, URL, bytes and all
    // historical evidence stay untouched. Each transition has its own event.
    tx.update(documentRef, action === 'archive'
      ? { archivedAt: when, archivedBy: uid }
      : { archivedAt: null, archivedBy: null, restoredAt: when, restoredBy: uid });
    tx.create(eventRef, { projectId, documentId, action, actorId: uid, at: when });
    return { ok: true, unchanged: false };
  });
}
