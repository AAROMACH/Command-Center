import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { adminApp } from '@/lib/firebase-admin';
import { buildAssignmentEvents, buildSiteTimes } from '@/lib/assignment-events';
import { canCorrectSiteTime, canCorrectTechTime, siteClockKey, validSiteSessions, type SiteTimeCorrection } from '@/lib/site-time-corrections';
import { assignedTechOf } from '@/lib/weekly-log-core';
import type { Technician, WorkOrder } from '@/lib/types';

export const runtime = 'nodejs';
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[/\\\u0000-\u001f]/.test(id) && !['__proto__', 'constructor', 'prototype', '.', '..'].includes(id);
class CorrectionError extends Error { constructor(message: string, public status: number) { super(message); } }

export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const actor = token ? await getAuth(adminApp).verifyIdToken(token, true).catch(() => null) : null;
  if (!actor) return json({ error: 'Sign in to correct site time.' }, 401);
  const body = await req.json().catch(() => null);
  if (!body || !validId(body.assignmentId) || !validId(body.techId) ||
    !validSiteSessions(body.sessions) || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 500 ||
    typeof body.expected !== 'string' || body.expected.length > 12000)
    return json({ error: 'Enter valid, past, non-overlapping sessions and a correction reason.' }, 400);

  const db = getFirestore(adminApp);
  try {
    const result = await db.runTransaction(async tx => {
      const profile = await tx.get(db.doc('users/' + actor.uid));
      const me = profile.data() as Technician | undefined;
      if (!canCorrectSiteTime(me)) throw new CorrectionError('You do not have permission to edit site time.', 403);
      let snapshot = await tx.get(db.doc('assignments/' + body.assignmentId));
      if (!snapshot.exists) snapshot = await tx.get(db.doc('workOrders/' + body.assignmentId));
      if (!snapshot.exists) throw new CorrectionError('Assignment no longer exists.', 404);
      const job = { ...snapshot.data(), id: snapshot.id } as WorkOrder;
      if (!canCorrectTechTime(job, body.techId)) throw new CorrectionError('Only a completed assignment for this technician can be corrected.', 409);
      const member = await tx.get(db.doc('users/' + body.techId));
      const name = String(member.data()?.name || '');
      const site = buildSiteTimes(job, assignedTechOf(job), job.additionalTechnicianIds || [], buildAssignmentEvents(job), { [body.techId]: name }).find(s => s.techId === body.techId);
      const before = site?.sessions.length ? site.sessions.map(s => ({ in: s.in.toISOString(), out: s.out?.toISOString() || null }))
        : site?.checkInAt ? [{ in: site.checkInAt.toISOString(), out: site.checkOutAt?.toISOString() || null }] : [];
      // Stale forms cannot overwrite another administrator's correction or a
      // new check-in/out. Exact prior sessions and revision are both pinned.
      const baseline = JSON.stringify([site?.correctionRevision || '', before]);
      if (baseline !== body.expected) throw new CorrectionError('Site time changed. Refresh and reopen the editor.', 409);
      if (before.length && body.sessions.length !== before.length) throw new CorrectionError('Preserve existing visit and break count.', 400);
      if (!before.length && body.sessions.length !== 1) throw new CorrectionError('Enter one missing visit first.', 400);
      if (JSON.stringify(before) === JSON.stringify(body.sessions)) throw new CorrectionError('Change at least one time.', 400);
      const at = new Date().toISOString();
      const revision = randomUUID();
      const correction: SiteTimeCorrection = { sessions: body.sessions.map((s: {in: string; out: string}) => ({ in: s.in, out: s.out })), correctedAt: at, revision, sourceClock: siteClockKey(job, body.techId) };
      const history = { type: 'site_time_correction', date: at, at, user: me?.name || 'Admin',
        details: `Site time corrected for ${name || 'technician'} (original GPS history retained).` };
      const corrections = { ...(job.siteTimeCorrections || {}), [body.techId]: correction };
      tx.update(snapshot.ref, { siteTimeCorrections: corrections, history: FieldValue.arrayUnion(history) });
      tx.create(db.doc(`auditLog/${job.id}/events/${revision}`), {
        changedAt: at, changedBy: actor.uid, changedByName: me?.name || 'Admin', field: 'siteTimeCorrection',
        techId: body.techId, oldValue: before.map(s => s.in + ' → ' + (s.out || 'missing')).join('; ') || 'Not recorded',
        newValue: correction.sessions.map(s => s.in + ' → ' + s.out).join('; '),
        beforeSessions: before, afterSessions: correction.sessions, reason: body.reason.trim(),
        details: body.reason.trim(), revision,
      });
      return { correction, history, techId: body.techId };
    });
    return json(result);
  } catch (e) {
    if (e instanceof CorrectionError) return json({ error: e.message }, e.status);
    console.error('[assignment-site-time]', e instanceof Error ? e.name : 'unknown');
    return json({ error: 'Could not save site time. Refresh to verify before retrying.' }, 503);
  }
}
