import { db } from './firebase';
import { collection, doc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { makeLeadId } from './doc-ids';
import { logLeadActivity } from './crm-actions';
import { intentLabel, intentNextAction, TRACK_LABELS } from './sales-research';
import type { CandidateStatus, Lead, SalesLeadCandidate } from './types';

/**
 * Reviewer actions on research candidates.
 *
 * Approving is the only path from research into the pipeline, and it is always
 * a person's decision. The agent never writes to `leads`.
 */

/**
 * Turns an approved candidate into a real Lead.
 *
 * The evidence travels with it: the lead's timeline gets one note carrying
 * every quote and source URL, so whoever picks up the call can see what the
 * claim rests on without going back to the queue. Returns the new lead id, or
 * the existing one if this candidate was already approved.
 */
export async function approveCandidate(
  candidate: SalesLeadCandidate,
  userId: string,
  opts: { assignTo?: string; assignToName?: string } = {},
): Promise<string> {
  if (candidate.leadId) return candidate.leadId;

  const now = new Date().toISOString();
  const leadId = await makeLeadId();
  const contact = (candidate.publicContacts || [])[0];

  // Only what the agent actually verified. Blank beats a guess — sales fills
  // the rest in on the first call.
  const lead: Lead = {
    id: leadId,
    companyName: candidate.companyName,
    contactName: contact?.name || '',
    contactEmail: contact?.email || '',
    contactPhone: contact?.phone || '',
    contactTitle: contact?.title || '',
    source: 'research_agent',
    stage: 'new',
    estimatedValue: 0,
    assignedTo: opts.assignTo || userId,
    assignedToName: opts.assignToName || '',
    notes: [
      candidate.title,
      candidate.description || '',
      '',
      `Found by the research agent — ${TRACK_LABELS[candidate.track]} track.`,
      `Intent: ${candidate.intentLevel} (${intentLabel(candidate.intentLevel)}).`,
      candidate.territoryNote ? `Territory: ${candidate.territoryNote}` : '',
      candidate.deadline ? `Deadline: ${candidate.deadline}` : '',
      candidate.applicationUrl ? `Apply: ${candidate.applicationUrl}` : '',
      candidate.eligibilityFlags?.length
        ? `Check before bidding: ${candidate.eligibilityFlags.join('; ')}`
        : '',
    ].filter(Boolean).join('\n'),
    tags: ['research-agent', TRACK_LABELS[candidate.track]],
    website: candidate.website || '',
    address: candidate.address || candidate.workLocation || '',
    serviceLines: candidate.requestedServices || [],
    nextStep: candidate.nextAction || intentNextAction(candidate.intentLevel),
    createdAt: now,
    updatedAt: now,
    stageChangedAt: now,
  };

  await setDoc(doc(db, 'leads', leadId), lead);

  // Provenance, in the lead's own timeline.
  await logLeadActivity(leadId, {
    type: 'note',
    description: [
      `Evidence from research run ${candidate.runId} (confidence ${candidate.confidence}%):`,
      ...candidate.evidence.map(e => [
        `• "${e.quote}"`,
        `  ${e.sourceUrl}`,
        `  ${e.sourceType}${e.publishedAt ? `, published ${String(e.publishedAt).slice(0, 10)}` : ', no date stated'}, ${e.status}`,
      ].join('\n')),
    ].join('\n'),
    createdBy: userId,
  }, false);

  await updateDoc(doc(db, 'salesLeadCandidates', candidate.id), {
    status: opts.assignTo ? 'assigned' : 'approved',
    leadId,
    assignedTo: opts.assignTo || null,
    assignedToName: opts.assignToName || null,
    reviewedBy: userId,
    reviewedAt: now,
    updatedAt: now,
  });

  return leadId;
}

/** Moves a candidate through the research statuses. Never touches the lead. */
export async function setCandidateStatus(
  candidateId: string,
  status: CandidateStatus,
  userId: string,
  reason?: string,
): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'salesLeadCandidates', candidateId), {
    status,
    statusReason: reason || null,
    reviewedBy: userId,
    reviewedAt: now,
    updatedAt: now,
  });
}

/** Claims a candidate for a rep without approving it yet. */
export async function claimCandidate(
  candidateId: string,
  userId: string,
  userName: string,
): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'salesLeadCandidates', candidateId), {
    assignedTo: userId,
    assignedToName: userName,
    status: 'under_review',
    reviewedBy: userId,
    reviewedAt: now,
    updatedAt: now,
  });
}

/**
 * Candidates whose deadline has passed but which are still sitting open.
 * Called when the queue loads so a reviewer is never shown a dead bid as live
 * (spec §10: recheck deadlines before recommending action).
 */
export async function expirePastDeadline(now = new Date()): Promise<number> {
  const open: CandidateStatus[] = ['new', 'under_review'];
  const snap = await getDocs(query(collection(db, 'salesLeadCandidates'), where('status', 'in', open)));
  let n = 0;
  for (const d of snap.docs) {
    const c = d.data() as SalesLeadCandidate;
    if (!c.deadline) continue;
    const t = new Date(c.deadline).getTime();
    if (Number.isNaN(t) || t >= now.getTime()) continue;
    await updateDoc(d.ref, {
      status: 'expired',
      statusReason: `Deadline ${String(c.deadline).slice(0, 10)} passed`,
      updatedAt: now.toISOString(),
    });
    n++;
  }
  return n;
}
