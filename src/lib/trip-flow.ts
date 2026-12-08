import type { WorkOrder } from './types';
import { isImported } from './work-order-identity';

// ── Tech job workflow ───────────────────────────────────────────────────────
//
// Manual jobs run the full trip cycle:
//   Confirm → Start Trip → Check In → Check Out → Mark Complete
//
// Imported (Field Nation) jobs do their check-in / check-out OFF-app, so the
// on-app workflow skips the "Start Trip" (en route) and "Check Out" steps:
//   Confirm → Check In → Mark Complete
//
// These predicates are the single source of truth for which action a tech can
// take next, so every surface (assignment list, detail page, dashboard,
// calendar) stays consistent.

type Job = Partial<WorkOrder> | null | undefined;

/** Manual jobs use the full 5-step cycle; imported jobs use the 3-step cycle. */
export const usesFullTripCycle = (job: Job): boolean => !isImported(job);

export const canConfirm = (job: Job): boolean => job?.status === 'assigned';

/** Only manual jobs have the "en route" leg. */
export const canStartTrip = (job: Job): boolean =>
  usesFullTripCycle(job) && job?.status === 'confirmed';

/** On a break right now — paused rather than finished for the day. */
export const isOnBreak = (job: Job): boolean =>
  usesFullTripCycle(job) && job?.status === 'checked-out' && !!job?.breakStartedAt;

/**
 * Manual: from 'on-my-way', or back from a plain 'checked-out' if someone
 * checked out by mistake. Imported: straight from 'confirmed'.
 *
 * A break has its own action — see canResume — so the two never both offer a
 * way back in and leave the tech choosing between identical buttons.
 */
export const canCheckIn = (job: Job): boolean =>
  job?.status === 'on-my-way'
  || (usesFullTripCycle(job) && job?.status === 'checked-out' && !isOnBreak(job))
  || (!usesFullTripCycle(job) && job?.status === 'confirmed');

/**
 * Pause for a break. Manual jobs only: an imported (Field Nation) job has its
 * check-in and check-out tracked off-app, so a pause here would record time
 * against a clock we do not own.
 */
export const canPause = (job: Job): boolean =>
  usesFullTripCycle(job) && job?.status === 'in-progress';

/** Back from the break. The gap is not counted as time on site. */
export const canResume = (job: Job): boolean => isOnBreak(job);

/** True when checking in would resume after a break rather than first arrival. */
export const isResumingAfterBreak = (job: Job): boolean => isOnBreak(job);

/** Only manual jobs check out (imported check-out happens off-app). */
export const canCheckOut = (job: Job): boolean =>
  usesFullTripCycle(job) && job?.status === 'in-progress';

/**
 * Manual: from 'checked-out'. Imported: straight from 'in-progress'.
 *
 * Never while on a break. A paused job is one the tech is still in the middle
 * of, and offering Complete beside Back from break asks them to choose
 * between resuming and finishing work they have not finished — the break is
 * a pause on the timer, not a step towards closing the job.
 */
export const canComplete = (job: Job): boolean =>
  (job?.status === 'checked-out' && !isOnBreak(job))
  || (!usesFullTripCycle(job) && job?.status === 'in-progress');

/**
 * The one action a tech can take on this job right now, or null when there is
 * none (completed, or a status no step leads out of).
 *
 * A screen that decides this for itself gets it wrong: a card offering
 * "Check in" on an `assigned` job sends the tech into a refusal ("this job is
 * now assigned") when the step they actually owe is Confirm, and the same for
 * a manual job sitting at `confirmed`, which needs Start Trip first. The
 * predicates above already know; this exposes them as a single answer so a
 * button cannot drift from what the action will accept.
 *
 * Order matters where a status offers two steps, and the step that moves the
 * job forward wins: a paused job resumes rather than checks in, and an
 * in-progress manual job checks out rather than pausing. Check-in is tried
 * last because it doubles as the way back from a mistaken check-out — on a
 * manual `checked-out` job the step owed is Mark Complete, and offering
 * "Check in" there would walk the tech back a step instead. A surface with
 * room for two buttons (Break beside Check out) can still use the predicates
 * directly.
 */
export const nextTechAction = (job: Job): TechAction | null => {
  if (canConfirm(job)) return 'confirm';
  if (canStartTrip(job)) return 'startTrip';
  if (canResume(job)) return 'resume';
  if (canCheckOut(job)) return 'checkOut';
  if (canComplete(job)) return 'complete';
  if (canCheckIn(job)) return 'checkIn';
  return null;
};

/**
 * Mirrors TechJobAction in lib/tech-job-actions, which imports this module —
 * naming it here keeps the dependency one-way.
 */
type TechAction = 'confirm' | 'startTrip' | 'checkIn' | 'pause' | 'resume' | 'checkOut' | 'complete' | 'reopen';

/**
 * When re-opening a completed job, return it to the state that shows "Mark
 * Complete" again for that job's workflow: 'checked-out' for manual jobs,
 * 'in-progress' for imported jobs (which have no checked-out state).
 */
export const reopenStatusFor = (job: Job): WorkOrder['status'] =>
  usesFullTripCycle(job) ? 'checked-out' : 'in-progress';
