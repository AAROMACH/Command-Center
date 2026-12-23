import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { projectDateKey, tomorrowProjectWindows } from '@/lib/project-schedule';
import type { Project } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function authorized(header: string | null, secret: string) {
  const actual = Buffer.from(header || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Schedule at 7 p.m. America/Detroit. Repeated calls cannot send the same
 * project/technician/window start reminder twice. No clients or payroll writes. */
export async function POST(req: NextRequest) {
  const secret = process.env.PROJECT_SCHEDULE_REMINDER_SECRET;
  if (!secret) return NextResponse.json({ error: 'Reminder scheduler is not configured' }, { status: 503 });
  if (!authorized(req.headers.get('authorization'), secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', hour: 'numeric', hourCycle: 'h23' }).format(now));
  if (hour < 18) return NextResponse.json({ status: 'skipped', reason: 'Reminders run in the local evening' });
  const today = projectDateKey(now);
  const [{ getFirestore }, { adminApp }, { deliverNotification, usersById }] = await Promise.all([
    import('firebase-admin/firestore'), import('@/lib/firebase-admin'), import('@/lib/server/notify-delivery'),
  ]);
  const fs = getFirestore(adminApp);
  const snap = await fs.collection('projects').where('status', '==', 'active').get();
  const projects = snap.docs.map(d => ({ ...d.data(), id: d.id } as Project));
  const candidates = tomorrowProjectWindows(projects, today);
  let delivered = 0, skipped = 0, failed = 0;
  for (const { techId, entry } of candidates) {
    const hash = createHash('sha256').update(JSON.stringify([entry.projectId, techId, entry.date])).digest('hex');
    const receipt = fs.collection('projectScheduleReminderReceipts').doc(hash);
    let ownClaim = false;
    try {
      const claimed = await fs.runTransaction(async tx => {
        const [prior, liveProject] = await Promise.all([tx.get(receipt), tx.get(fs.collection('projects').doc(entry.projectId))]);
        if (prior.exists || !liveProject.exists) return null;
        // Read the current roster, dates, and status before claiming. A
        // rescheduled or removed crew member must not receive an old alert.
        const project = { ...liveProject.data(), id: liveProject.id } as Project;
        const current = tomorrowProjectWindows([project], today).find(c => c.techId === techId && c.entry.date === entry.date);
        if (!current) return null;
        tx.create(receipt, { status: 'claimed', projectId: entry.projectId, techId, startDate: entry.date, claimedAt: now.toISOString() });
        return current.entry;
      });
      if (!claimed) { skipped++; continue; }
      ownClaim = true;
      const recipients = await usersById(fs, [techId]);
      const enabled = recipients.filter(r => r.data.accountStatus !== 'inactive' && r.data.approvalStatus !== 'pending' && r.data.approvalStatus !== 'denied');
      if (!enabled.length) {
        await receipt.update({ status: 'skipped', reason: 'No active recipient', finishedAt: new Date().toISOString() }); skipped++; continue;
      }
      await deliverNotification(fs, enabled, {
        title: 'Project starts tomorrow',
        body: `${claimed.name}: ${claimed.date}${claimed.endDate === claimed.date ? '' : ' through ' + claimed.endDate}${claimed.time ? ' · ' + claimed.time : ''}${claimed.location ? ' · ' + claimed.location : ''}. Open the project for details and check in when on site.`,
        entity: { id: claimed.projectId, type: 'project' }, sentBy: 'project-schedule-reminder', portal: 'tech', event: 'projects',
      });
      await receipt.update({ status: 'processed', finishedAt: new Date().toISOString() });
      delivered++;
    } catch (error) {
      // Fail closed: a transport may already have delivered. Do not retry an
      // ambiguous send automatically. A receipt is retained for investigation.
      console.error('[project reminder] failed', error);
      if (ownClaim) await receipt.update({ status: 'failed', finishedAt: new Date().toISOString() }).catch(() => {});
      failed++;
    }
  }
  return NextResponse.json({ status: failed ? 'partial_failure' : 'complete', candidates: candidates.length, delivered, skipped, failed }, { status: failed ? 500 : 200 });
}
