import { createDepositInvoice } from '@/lib/server/quote-deposit';
import { publicOrigin } from '@/lib/server/public-origin';
import { NextRequest, NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { adminApp } from '@/lib/firebase-admin';
import { quoteExpired } from '@/lib/quote-access';
import { approvedQuoteTotal } from '@/lib/quote-deposit';
import { buildProjectFromLead } from '@/lib/crm-handoff';
import { deliverNotification, opsAdmins, usersById } from '@/lib/server/notify-delivery';

// The public quote-approval page (src/app/public/quote/[token]) talks to
// Firestore through this route instead of the client SDK directly. A
// Firestore security rule can't tie a `list`/query read to the SPECIFIC
// token value a caller supplied (it can only see whether a doc's own
// publicToken field is non-null) — so a rule shaped like
// `resource.data.publicToken != null` ends up granting anonymous read of
// EVERY sent quote, not just the one matching the caller's token. Doing the
// token-equality check here, server-side with the Admin SDK (which bypasses
// rules), closes that gap without needing to restructure how quotes are
// stored.

// A customer can only answer a quote that was actually sent to them — not a
// draft that still carries a token from an earlier send, and not one that's
// been superseded or converted since.
const ANSWERABLE = new Set(['sent', 'viewed', 'changes_requested']);
const VISIBLE = new Set(['sent', 'viewed', 'changes_requested', 'approved', 'rejected', 'expired']);

/**
 * The customer only picks options — they never get to rewrite them. Take the
 * stored groups and copy across just the `selected` flag for option ids the
 * caller sent, so prices/labels can't be edited from the browser.
 */
function sanitizeChoices(stored: any[], submitted: unknown): any[] {
  const picked = new Map<string, boolean>();
  if (Array.isArray(submitted)) {
    for (const g of submitted) {
      for (const o of (g && Array.isArray(g.options) ? g.options : [])) {
        if (o && typeof o.id === 'string') picked.set(`${g.id}::${o.id}`, o.selected === true);
      }
    }
  }
  return (stored || []).map(g => ({
    ...g,
    options: (g.options || []).map((o: any) => ({ ...o, selected: picked.get(`${g.id}::${o.id}`) ?? o.selected ?? false })),
  }));
}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function findByToken(token: string) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 128) return null;
  const snap = await getFirestore(adminApp)
    .collection('quotes')
    .where('publicToken', '==', token)
    .limit(1)
    .get();
  return snap.empty ? null : snap.docs[0];
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token');
  if (!token) return NextResponse.json({ error: 'Missing token' }, { status: 400 });

  const doc = await findByToken(token);
  if (!doc) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const data = await getFirestore(adminApp).runTransaction(async tx => {
    const current = (await tx.get(doc.ref)).data();
    if (!current || !VISIBLE.has(current.status)) return null;
    if (current.status === 'sent') {
      tx.update(doc.ref, { status: 'viewed', viewedAt: new Date().toISOString() });
      current.status = 'viewed';
    }
    return current;
  });
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ quote: { ...clientSafe(data), id: doc.id } });
}

/** Internal fields that never go to the customer's browser (cost and margin,
 *  who made it, and links to internal records). */
const INTERNAL_FIELDS = ['estimate', 'createdBy', 'leadId', 'siteWalkId', 'requestId',
  'convertedToWorkOrderId', 'convertedToProjectId', 'convertedToInvoiceId', 'originalQuoteId', 'supersededByQuoteId',
  // Reviewers' notes from the office sign-off.
  'internalApproval'];
function clientSafe(data: FirebaseFirestore.DocumentData) {
  const out = { ...data };
  INTERNAL_FIELDS.forEach(k => { delete out[k]; });
  return out;
}

type RespondPayload = {
  token: string;
  action: 'approve' | 'reject';
  approverName?: string;
  approverEmail?: string;
  approvalNote?: string;
  rejectReason?: string;
  optionalChoices?: unknown;
};

export async function POST(req: NextRequest) {
  let payload: RespondPayload & { quoteId?: string };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { token, quoteId, action } = payload;
  if ((!token && !quoteId) || (action !== 'approve' && action !== 'reject')) {
    return NextResponse.json({ error: 'Missing token or invalid action' }, { status: 400 });
  }

  // Two ways in: the emailed link's token (external customers), or a signed-in
  // client portal user answering a quote addressed to their own account.
  let doc;
  if (token) {
    doc = await findByToken(token);
  } else {
    const authHeader = req.headers.get('authorization') || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    let uid: string;
    try {
      uid = (await getAuth(adminApp).verifyIdToken(idToken)).uid;
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const snap = typeof quoteId === 'string' ? await getFirestore(adminApp).collection('quotes').doc(quoteId).get() : null;
    doc = snap?.exists && snap.data()?.clientId === uid ? snap : null;
  }
  if (!doc) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const now = new Date().toISOString();
  const approverName = str(payload.approverName, 120);
  const approverEmail = str(payload.approverEmail, 200);
  const rejectReason = str(payload.rejectReason, 2000);
  if (action === 'approve' && (!approverName || !approverEmail)) return NextResponse.json({ error: 'Name and email are required' }, { status: 400 });
  if (action === 'reject' && !rejectReason) return NextResponse.json({ error: 'A reason is required' }, { status: 400 });
  const data = await getFirestore(adminApp).runTransaction(async tx => {
    const current = (await tx.get(doc.ref)).data();
    if (action === 'approve' && current?.status === 'expired' && (token ? current.publicToken === token : true)) return 'expired' as const;
    if (!current || !ANSWERABLE.has(current.status)) return null;
    // Verify ownership/token on the exact record being changed.
    if (token ? current.publicToken !== token : current.clientId !== doc.data()!.clientId) return null;
    // Prices are only held until the expiry date. Declining is always fine.
    if (action === 'approve' && quoteExpired(current as { status: string; expirationDate?: string | null })) return 'expired' as const;
    const patch = action === 'approve' ? {
      status: 'approved', approvedAt: now, approvedByName: approverName,
      approvedByEmail: approverEmail, approvalNote: str(payload.approvalNote, 2000) || null,
      optionalChoices: sanitizeChoices(current.optionalChoices, payload.optionalChoices),
      updatedAt: now,
    } : { status: 'rejected', rejectedAt: now, rejectionReason: rejectReason, updatedAt: now };
    tx.update(doc.ref, patch);
    return { ...current, ...patch } as FirebaseFirestore.DocumentData;
  });
  if (data === 'expired') return NextResponse.json({ error: 'This quote has expired. Contact Aaromach for an updated quote.', expired: true }, { status: 409 });
  if (!data) return NextResponse.json({ error: 'This quote can no longer be answered' }, { status: 409 });

  if (typeof data.leadId === 'string' && data.leadId) {
    // Best effort — the customer's answer is already saved; a CRM sync
    // failure must not turn their approval into an error.
    try {
      await syncLeadWithQuoteAnswer(data.leadId, doc.id, action === 'approve', approvedQuoteTotal(data as Parameters<typeof approvedQuoteTotal>[0]), now, data);
    } catch (e) {
      console.error('public-quote: lead sync failed', e);
    }
  }

  // Approved with a deposit → deposit invoice + QuickBooks pay link (shown on the page right away).
  let depositPayLink: string | null = null;
  if (action === 'approve' && Number(data.depositAmount) > 0) {
    try { depositPayLink = (await createDepositInvoice(doc.id, await publicOrigin(req)))?.payLink || null; }
    catch (e) { console.error('public-quote: deposit invoice failed', e); }
  }

  return NextResponse.json({ status: 'ok', depositPayLink });
}

/** Approved quote → lead Won at the quoted total. Rejected → timeline note only; sales decides what's next. */
async function syncLeadWithQuoteAnswer(leadId: string, quoteId: string, approved: boolean, total: number, now: string, quote: any) {
  const fs = getFirestore(adminApp);
  const leadRef = fs.collection('leads').doc(leadId);
  const lead = await leadRef.get();
  if (!lead.exists) return;
  const ld = lead.data()!;
  const activities = fs.collection('leadActivities');
  const note = (description: string, type = 'note') => {
    const ref = activities.doc();
    return ref.set({ id: ref.id, leadId, type, description, createdBy: 'system', createdAt: now });
  };
  if (approved) {
    if (ld.stage !== 'won') {
      await leadRef.update({
        stage: 'won', probability: 100, closedAt: now, stageChangedAt: now, updatedAt: now, lastActivityAt: now,
        ...(total > 0 ? { estimatedValue: total } : {}),
      });
      await note(`Quote ${quoteId} approved by customer — deal marked Won`);
    } else {
      await note(`Quote ${quoteId} approved by customer`);
    }
    const projectId = await nextProjectId(fs);
    const quoteRef = fs.collection('quotes').doc(quoteId);
    const surveys = (await fs.collection('siteSurveys').where('leadId', '==', leadId).get()).docs.map(d => ({ ...d.data(), id: d.id } as any));
    const created = await fs.runTransaction(async tx => {
      const latestLead = (await tx.get(leadRef)).data();
      const latestQuote = (await tx.get(quoteRef)).data();
      if (!latestLead || !latestQuote) throw new Error('Quote or lead not found.');
      const linkedId = latestLead.projectId || latestQuote.convertedToProjectId;
      if (linkedId && !linkedId.startsWith('project-')) {
        const linked = (await tx.get(fs.collection('projects').doc(linkedId))).data();
        if (!linked || (linked.sourceQuoteId && linked.sourceQuoteId !== quoteId)) throw new Error('Existing project requires lineage review.');
        tx.update(leadRef, { projectId: linkedId, estimatedValue: total });
        tx.update(quoteRef, { convertedToProjectId: linkedId });
        return false;
      }
      const lead = { ...latestLead, id: leadId, estimatedValue: total } as any;
      tx.set(fs.collection('projects').doc(projectId), {
        ...buildProjectFromLead(lead, {
          quote: { id: quoteId, title: latestQuote.title, scopeSummary: latestQuote.scopeSummary, description: latestQuote.description, total: latestQuote.total, optionalChoices: latestQuote.optionalChoices },
          surveys, createdBy: 'system', now,
        }),
        id: projectId,
      });
      tx.update(leadRef, { projectId, estimatedValue: total });
      tx.update(quoteRef, { convertedToProjectId: projectId });
      return true;
    });
    if (created) {
      await note(`Handed off to ops — project ${projectId} created (on hold)`);
      await deliverNotification(fs, await opsAdmins(fs), {
        title: 'New project from sales',
        body: `${ld.companyName} approved quote ${quoteId} ($${Math.round(total).toLocaleString()}).\nProject ${projectId} is on hold — assign a crew and set dates.`,
        entity: { id: projectId, type: 'project' }, sentBy: 'system', portal: 'admin',
      }).catch(e => console.error('public-quote: ops alert failed', e));
    }
    if (ld.assignedTo) {
      await deliverNotification(fs, await usersById(fs, [ld.assignedTo]), {
        title: 'Quote approved',
        body: `${ld.companyName} approved quote ${quoteId} — $${Math.round(total).toLocaleString()}. The deal is marked Won.`,
        entity: { id: leadId, type: 'lead' }, sentBy: 'system',
      }).catch(e => console.error('public-quote: owner alert failed', e));
    }
  } else {
    await leadRef.update({ updatedAt: now, lastActivityAt: now, followUpDate: now.slice(0, 10) });
    await note(`Quote ${quoteId} rejected by customer — follow up`);
    if (ld.assignedTo) {
      await deliverNotification(fs, await usersById(fs, [ld.assignedTo]), {
        title: 'Quote rejected',
        body: `${ld.companyName} rejected quote ${quoteId}. Their reason is on the quote; a follow-up is set for today.`,
        entity: { id: leadId, type: 'lead' }, sentBy: 'system',
      }).catch(e => console.error('public-quote: owner alert failed', e));
    }
  }
}

/** Same counter scheme as lib/generateId (systemConfig/idCounters), via the Admin SDK. */
async function nextProjectId(fs: FirebaseFirestore.Firestore): Promise<string> {
  const ref = fs.collection('systemConfig').doc('idCounters');
  try {
    const n = await fs.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const current = (snap.exists ? snap.data()?.prj : 0) ?? 0;
      tx.set(ref, { prj: current + 1 }, { merge: true });
      return current;
    });
    return `prj-${String(n).padStart(3, '0')}`;
  } catch {
    return `prj-${Date.now().toString(36)}`;
  }
}
