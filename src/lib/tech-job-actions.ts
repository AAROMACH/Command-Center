import { buildDailyRoute } from './daily-route';
import { format } from 'date-fns';
import {
  arrayUnion, collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { fetchHelperJob, recentHelperJobs } from './tech-assignments';
import { db } from './firebase';
import type { AssignmentHistoryEntry, WorkOrder } from './types';
import { calculateDistance, getTacticalCoords, getTacticalLocation } from './utils';
import { parseCoordText, sitePresence, type SitePresence } from './site-presence';
import { canCheckIn, canCheckOut, canComplete, canConfirm, canPause, canResume, canStartTrip, reopenStatusFor } from './trip-flow';
import { externalWorkOrderId } from './work-order-identity';
import { removeJobFromDraftLogs, fileCompletedJob } from './weekly-log';
import { isLockedLog } from './weekly-log-core';
import { helperProgressOf, helperView, isHelperOn, type HelperProgress } from './helper-progress';
import { NotificationService } from './notification-service';

/**
 * The tech job workflow — Confirm → Start Trip → Check In → Check Out → Mark
 * Complete (and Re-open) — implemented ONCE for every tech screen: the
 * dashboard (active job card + schedule box), the calendar/schedule, the
 * assignments list and the assignment detail page.
 *
 * Each screen used to carry its own copy, and they had drifted: only the
 * detail page recorded trips (so time on site and mileage were missing for
 * jobs worked from the dashboard or calendar), confirm only set
 * isAcknowledged there, the calendar re-opened jobs to 'assigned', the
 * one-job-on-site rule was enforced on some screens only, and two screens
 * rewrote the whole history array (a double tap could drop an entry).
 *
 * Every action re-reads the job first and checks the trip-flow rule against
 * the CURRENT status, so a stale screen or a double tap can't move a job
 * backwards or skip a step.
 */

export type TechJobAction = 'confirm' | 'startTrip' | 'checkIn' | 'pause' | 'resume' | 'checkOut' | 'complete' | 'reopen';

export const TECH_ACTION_LABELS: Record<TechJobAction, string> = {
  confirm: 'Confirm',
  startTrip: 'Start Trip',
  checkIn: 'Check In',
  pause: 'Break',
  resume: 'Back from break',
  checkOut: 'Check Out',
  complete: 'Mark Complete',
  reopen: 'Re-open',
};

/** Status a screen asks for → the action that produces it. */
export const ACTION_FOR_STATUS: Partial<Record<WorkOrder['status'], TechJobAction>> = {
  'confirmed': 'confirm',
  'on-my-way': 'startTrip',
  'in-progress': 'checkIn',
  'checked-out': 'checkOut',
  'completed': 'complete',
};

type Job = WorkOrder & { _src?: 'assignment' | 'workOrder'; activeTripLogId?: string | null };

export type TechActionContext = {
  techId: string;
  techName: string;
  /** From useCompletionFiling — writes 'completed' and files the weekly log. */
  completeAndFile: (job: Job, writeStatus: () => Promise<unknown>) => Promise<'filed' | 'prompted' | 'not_owner'>;
};

export type TechActionResult = {
  title: string;
  description?: string;
  /** Set when the action completed the job (for completion toast text). */
  completion?: 'filed' | 'prompted' | 'not_owner';
};

export class TechActionError extends Error {}

/** Find the job's live doc (dispatched jobs are in assignments, pool jobs in workOrders). */
async function liveJob(job: Job): Promise<{ ref: ReturnType<typeof doc>; data: Job }> {
  const order = job._src === 'workOrder' ? ['workOrders', 'assignments'] : ['assignments', 'workOrders'];
  for (const c of order) {
    const ref = doc(db, c, job.id);
    // A helper can't read the lead's job doc (it holds the lead's pay):
    // the read is refused, so fall through to the server copy below.
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) return { ref, data: { ...(snap.data() as WorkOrder), id: snap.id } };
  }
  const helped = await fetchHelperJob(job.id);
  if (helped) return { ref: doc(db, 'assignments', job.id), data: helped };
  throw new TechActionError('This job no longer exists.');
}

/**
 * One history row.
 *
 * `date` is a full ISO instant. It used to be 'MM-dd-yyyy', which threw the
 * time away: every event rendered as 12:00 AM, and site-time location matching
 * (lib/assignment-events) compared an arrival event at local midnight against
 * a real `checkInAt`, missed its 10-minute window, and showed "Not recorded".
 *
 * `fix` carries the GPS reading and the on-site verdict so the record says
 * where the tech actually was, rather than leaving a coordinate pair buried in
 * the prose.
 */
const historyEntry = (
  details: string,
  user: string,
  type: 'status_change' | 'note' = 'status_change',
  fix?: ActionFix,
): AssignmentHistoryEntry => {
  const iso = new Date().toISOString();
  return {
    type,
    date: iso,
    details,
    user,
    // Kept for older readers, and it makes each entry unique so arrayUnion
    // never collapses two real events.
    at: iso,
    lat: fix?.coords?.lat ?? null,
    lng: fix?.coords?.lng ?? null,
    onSite: fix?.presence?.onSite ?? null,
    distanceMi: fix?.presence?.miles ?? null,
    place: fix?.place ?? null,
  };
};

/** Where the tech was when they acted, and how that compares to the job site. */
type ActionFix = {
  coords: { lat: number; lng: number } | null;
  presence: SitePresence | null;
  /** A place name, or null when only coordinates could be had. */
  place: string | null;
};

/**
 * Build the fix for an action: the GPS reading, a readable place name when the
 * text we got is not just a coordinate pair, and the on-site verdict against
 * the job's geocoded location.
 */
function buildFix(coords: { lat: number; lng: number } | null, locationText: string, job: Job): ActionFix {
  return {
    coords,
    // getTacticalLocation falls back to "lat, lng" when it cannot name the
    // place; that is data, not a name, so it is not stored as one.
    place: parseCoordText(locationText) ? null : (locationText || null),
    presence: coords ? sitePresence(coords, { lat: job.lat, lng: job.lng }) : null,
  };
}

/** Close the job's open trip: end time/location, and miles when start coords exist. */
async function finalizeOpenTrip(tripId: string | null | undefined, endLocation: string) {
  if (!tripId) return;
  try {
    const ref = doc(db, 'tripLogs', tripId);
    const trip = (await getDoc(ref)).data() as { startLat?: number; startLng?: number; endTime?: string } | undefined;
    if (!trip || trip.endTime) return;
    const coords = await getTacticalCoords();
    const patch: Record<string, any> = {
      endTime: format(new Date(), 'h:mm a'),
      endLocation,
      updatedAt: new Date().toISOString(),
    };
    if (coords) { patch.endLat = coords.lat; patch.endLng = coords.lng; }
    if (trip.startLat != null && trip.startLng != null && coords) {
      const miles = Math.round(calculateDistance(trip.startLat, trip.startLng, coords.lat, coords.lng) * 10) / 10;
      patch.calculatedMiles = miles;
      patch.miles = miles;
    }
    await updateDoc(ref, patch);
  } catch (e) {
    console.error('finalizeOpenTrip failed', e);
  }
}

async function createTrip(job: Job, ctx: TechActionContext, location: string, kind: 'start_trip' | 'check_in'): Promise<string | null> {
  try {
    // A check-in needs its fix too: without it there is nothing to compare
    // against the job's coordinates, so on-site/off-site cannot be answered.
    const coords = await getTacticalCoords();
    const now = new Date();
    // The id is made on the phone, so the job can point at the trip at once;
    // the trip write itself finishes in the background (it's a side record —
    // the check-in shouldn't wait on it over a weak signal).
    const ref = doc(collection(db, 'tripLogs'));
    setDoc(ref, {
      technicianId: ctx.techId,
      technicianName: ctx.techName,
      assignmentId: job.id,
      workOrderId: job.workOrderId || job.id,
      externalWorkOrderId: externalWorkOrderId(job) || '',
      jobTitle: job.title || job.description || '',
      date: format(now, 'yyyy-MM-dd'),
      startLocation: kind === 'start_trip' ? location : '',
      endLocation: '',
      // Only a real drive gets a start point; a check-in-only record would
      // otherwise look like a trip that began at the site.
      startLat: kind === 'start_trip' ? coords?.lat ?? null : null,
      startLng: kind === 'start_trip' ? coords?.lng ?? null : null,
      arrivalLat: kind === 'check_in' ? coords?.lat ?? null : null,
      arrivalLng: kind === 'check_in' ? coords?.lng ?? null : null,
      miles: 0,
      // A check-in-only record (Field Nation jobs skip Start Trip) tracks time
      // on site, not a drive, so it isn't reimbursable mileage.
      purpose: kind === 'start_trip' ? 'Drive to job site' : 'On site',
      reimbursable: kind === 'start_trip',
      status: 'pending',
      source: kind,
      ...(kind === 'start_trip' ? { startTime: format(now, 'h:mm a') } : { arrivedAt: format(now, 'h:mm a'), arrivalLocation: location }),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }).catch(e => console.error('trip record failed', e));
    return ref.id;
  } catch (e) {
    console.error('trip record failed', e);
    return null;
  }
}

/**
 * Re-opening is only for corrections before payroll signs off: once the job
 * sits on one of this tech's Approved / Paid / archived weekly logs, it's
 * locked. Changes after that go through payroll (reopen the log, or a
 * dispute), not through the job.
 */
async function assertNotOnLockedLog(techId: string, job: Job) {
  const keys = new Set([job.id, job.workOrderId].filter(Boolean) as string[]);
  const logs = await getDocs(query(collection(db, 'weeklyLogs'), where('techId', '==', techId)));
  const locked = logs.docs
    .map(d => d.data() as { status: string; weekOf?: string; items?: { workOrderId: string }[]; paid?: boolean; archived?: boolean })
    .find(l => isLockedLog(l as any) && (l.items || []).some(i => keys.has(i.workOrderId)));
  if (locked) {
    throw new TechActionError(`This job is on your ${locked.status === 'Approved' ? 'approved' : 'closed'} weekly log${locked.weekOf ? ` (week of ${locked.weekOf})` : ''} and can't be re-opened. Contact payroll if something needs to change.`);
  }
}

/** Another job this tech is on site at — as lead or as a helper. */
async function onSiteElsewhere(techId: string, jobId: string): Promise<string | null> {
  const [led, helped] = await Promise.all([
    getDocs(query(collection(db, 'assignments'), where('techId', '==', techId), where('status', '==', 'in-progress'))),
    recentHelperJobs(),
  ]);
  const lead = led.docs.find(d => d.id !== jobId);
  if (lead) return (lead.data().title as string) || lead.id.toUpperCase();
  const helper = helped.find(j => j.id !== jobId && helperProgressOf(j, techId).status === 'in-progress');
  return helper ? helper.title || helper.id.toUpperCase() : null;
}

/**
 * A helper's action: same steps and rules as the lead, applied to their own
 * helperProgress entry. The job's status and the lead's trip are untouched.
 */
async function performHelperAction(
  ref: ReturnType<typeof doc>, live: Job, action: TechJobAction, ctx: TechActionContext,
  started: { locationP: Promise<string>; coordsP: Promise<{ lat: number; lng: number } | null>; elsewhereP: Promise<string | null> },
): Promise<TechActionResult> {
  const me = ctx.techId;
  const view = helperView(live, me);
  const allowed: Record<TechJobAction, boolean> = {
    confirm: canConfirm(view),
    startTrip: canStartTrip(view),
    checkIn: canCheckIn(view),
    pause: canPause(view),
    resume: canResume(view),
    checkOut: canCheckOut(view),
    complete: canComplete(view),
    reopen: view.status === 'completed',
  };
  if (live.status === 'cancelled') throw new TechActionError('This job was cancelled.');
  if (!allowed[action]) {
    throw new TechActionError(`Can't ${TECH_ACTION_LABELS[action].toLowerCase()} — you're ${String(view.status).replace(/-/g, ' ')} on this job. The screen will refresh.`);
  }

  const now = format(new Date(), 'h:mm a');
  const iso = new Date().toISOString();
  const location = await started.locationP;
  const fix = buildFix(await started.coordsP.catch(() => null), location, live);
  const user = `${ctx.techName} (helper)`;
  const current = helperProgressOf(live, me);
  const tripId = current.activeTripLogId || null;
  // Only this helper's key changes — the rules reject anything else.
  const write = (patch: Partial<HelperProgress>, details: string, type: 'status_change' | 'note' = 'note') =>
    updateDoc(ref, {
      [`helperProgress.${me}`]: { ...current, ...patch, updatedAt: iso },
      history: arrayUnion(historyEntry(details, user, type, fix)),
    });

  switch (action) {
    case 'confirm':
      await write({ status: 'confirmed', confirmedAt: iso }, `Helper confirmed at ${now}. Location: [${location}].`, 'status_change');
      return { title: 'Assignment Confirmed' };

    case 'startTrip': {
      const newTrip = await createTrip(live, ctx, location, 'start_trip');
      await write({ status: 'on-my-way', activeTripLogId: newTrip }, `Helper trip started at ${now}. Location: [${location}].`, 'status_change');
      return { title: 'Trip Started', description: newTrip ? 'Status updated to En Route. Trip logged.' : 'Status updated, but the trip record could not be saved.' };
    }

    case 'checkIn': {
      const other = await started.elsewhereP;
      if (other) throw new TechActionError(`You're still checked in at ${other}. Check out or complete it first.`);
      let activeTrip = tripId;
      if (activeTrip) {
        updateDoc(doc(db, 'tripLogs', activeTrip), { arrivedAt: now, arrivalLocation: location, updatedAt: iso })
          .catch(e => console.error('check-in trip update failed', e));
      } else {
        activeTrip = await createTrip(live, ctx, location, 'check_in');
      }
      await write({ status: 'in-progress', activeTripLogId: activeTrip, checkInAt: iso }, `Helper arrived at ${now}. Status: ON SITE. Location: [${location}].`);
      // No admin alert per check-in: "On site now" in the alert band and the
      // dispatch board show it live.
      return { title: 'Checked In', description: 'You are on site. The lead tech\'s status is unchanged.' };
    }

    case 'pause':
      // A break leaves the job open. breakStartedAt is what tells a pause
      // apart from a real check-out, so the next step is Play, not Complete.
      await write(
        { status: 'checked-out', checkOutAt: iso, breakStartedAt: iso },
        `Helper started a break at ${now}. Status: ON BREAK. Location: [${location}].`,
      );
      return { title: 'On break', description: 'The break is not counted as time on site.' };

    case 'resume':
      await write(
        { status: 'in-progress', breakStartedAt: null },
        `Helper back from break at ${now}. Status: ON SITE. Location: [${location}].`,
      );
      return { title: 'Back on site', description: 'Your break was not counted as time on site.' };

    case 'checkOut':
      void finalizeOpenTrip(tripId, location); // background — doesn't hold up the helper's action
      await write({ status: 'checked-out', activeTripLogId: null, checkOutAt: iso, breakStartedAt: null }, `Helper checked out at ${now}. Location: [${location}].`);
      return {
        title: 'Checked Out',
        description: 'Time on site recorded. Check in again when you are back — the job stays open until you mark it complete.',
      };

    case 'complete': {
      void finalizeOpenTrip(tripId, location);
      // Re-completing must not stack a second helper entry in an open Draft.
      await removeJobFromDraftLogs(me, live.id).catch(() => {});
      await write({ status: 'completed', activeTripLogId: null, completedAt: iso }, `Helper finished at ${now}. Location: [${location}].`);
      let completion: TechActionResult['completion'] = 'filed';
      try {
        // $0 helper entry on the helper's own weekly log — payroll prices it.
        await fileCompletedJob({ techId: me, job: live, filedVia: 'completion' });
      } catch (e) {
        console.error('helper filing failed — the log sync will retry', e);
        completion = 'prompted';
      }
      // In-app only: the lead's "Job completed" is the alert that matters.
      NotificationService.notifyAdmins('Helper finished',
        `Helper ${ctx.techName} completed their part of ${live.id.toUpperCase()}.`, { id: live.id, type: 'assignment' }, { inAppOnly: true }).catch(() => {});
      return { title: 'Your Part Is Complete', description: 'Added to your weekly log as a helper entry.', completion };
    }

    case 'reopen':
      await assertNotOnLockedLog(me, live);
      await removeJobFromDraftLogs(me, live.id).catch(() => {});
      await write({ status: reopenStatusFor(live) as HelperProgress['status'] }, `Helper re-opened their part at ${now}.`);
      return { title: 'Re-opened', description: 'Removed from your Draft weekly log until you complete it again.' };
  }
}

/** Run one workflow action on a job. Throws TechActionError with a readable message. */
export async function performTechJobAction(job: Job, action: TechJobAction, ctx: TechActionContext): Promise<TechActionResult> {
  const result = await runTechJobAction(job, action, ctx);
  // Leaving a site: rebuild today's mileage route (home → stops → home) in the
  // background — the last check-out of the day leaves the whole day logged.
  if (action === 'checkOut' || action === 'complete') {
    buildDailyRoute(ctx.techId, ctx.techName, format(new Date(), 'yyyy-MM-dd')).catch(e => console.warn('[route] build failed', e));
  }
  return result;
}

async function runTechJobAction(job: Job, action: TechJobAction, ctx: TechActionContext): Promise<TechActionResult> {
  // Start the slow parts together instead of one after another: the GPS fix /
  // place name and (for check-in) the "on site elsewhere" check run while the
  // job is read.
  const locationP = getTacticalLocation();
  // The numeric fix, alongside the place name: without it there is nothing to
  // compare against the job's coordinates, so on-site/off-site is unknowable.
  const coordsP = getTacticalCoords();
  const elsewhereP = action === 'checkIn' ? onSiteElsewhere(ctx.techId, job.id) : Promise.resolve(null);
  locationP.catch(() => {}); coordsP.catch(() => {}); elsewhereP.catch(() => {});
  const { ref, data: live } = await liveJob(job);
  if (isHelperOn(live, ctx.techId)) return performHelperAction(ref, live, action, ctx, { locationP, coordsP, elsewhereP });
  const allowed: Record<TechJobAction, boolean> = {
    confirm: canConfirm(live),
    startTrip: canStartTrip(live),
    checkIn: canCheckIn(live),
    pause: canPause(live),
    resume: canResume(live),
    checkOut: canCheckOut(live),
    complete: canComplete(live),
    reopen: live.status === 'completed',
  };
  if (!allowed[action]) {
    throw new TechActionError(`Can't ${TECH_ACTION_LABELS[action].toLowerCase()} — this job is now ${String(live.status).replace(/-/g, ' ')}. The screen will refresh.`);
  }

  const now = format(new Date(), 'h:mm a');
  const location = await locationP;
  const fix = buildFix(await coordsP.catch(() => null), location, live);
  const user = ctx.techName;
  const tripId = (live as Job).activeTripLogId || null;

  switch (action) {
    case 'confirm':
      await updateDoc(ref, {
        status: 'confirmed', isAcknowledged: true,
        history: arrayUnion(historyEntry(`Assignment confirmed at ${now}. Location: [${location}].`, user, 'status_change', fix)),
      });
      return { title: 'Assignment Confirmed' };

    case 'startTrip': {
      const newTrip = await createTrip(live, ctx, location, 'start_trip');
      await updateDoc(ref, {
        status: 'on-my-way',
        ...(newTrip ? { activeTripLogId: newTrip } : {}),
        history: arrayUnion(historyEntry(`Trip initiated at ${now}. Status: EN ROUTE. Location: [${location}].`, user, 'status_change', fix)),
      });
      return newTrip
        ? { title: 'Trip Started', description: 'Status updated to En Route. Trip logged.' }
        : { title: 'Trip Started', description: 'Status updated, but the trip record could not be saved — mileage for this drive is missing.' };
    }

    case 'checkIn': {
      // One job on site at a time — helper jobs count too.
      const other = await elsewhereP;
      if (other) throw new TechActionError(`You're still checked in at ${other}. Check out or complete it first.`);
      let activeTrip = tripId;
      if (activeTrip) {
        updateDoc(doc(db, 'tripLogs', activeTrip), { arrivedAt: now, arrivalLocation: location, updatedAt: new Date().toISOString() })
          .catch(e => console.error('check-in trip update failed', e));
      } else {
        // No trip (Field Nation jobs skip Start Trip): still record arrival so
        // time on site is tracked.
        activeTrip = await createTrip(live, ctx, location, 'check_in');
      }
      await updateDoc(ref, {
        status: 'in-progress',
        ...(activeTrip ? { activeTripLogId: activeTrip } : {}),
        // First arrival — the client's request tracker shows "work started" at this time.
        ...(!(live as { checkInAt?: string }).checkInAt ? { checkInAt: new Date().toISOString() } : {}),
        history: arrayUnion(historyEntry(`Arrival verified at ${now}. Status: ON SITE. Location: [${location}].`, user, 'note', fix)),
      });
      // No admin alert per check-in (it emailed/texted every arrival): the
      // alert band's "On site now" and the dispatch board show it live.
      return { title: 'Checked In', description: 'Status updated to In Progress.' };
    }

    case 'pause':
      // The trip stays open: the tech has not left for the day, and closing
      // it here would end the drive record mid-job.
      await updateDoc(ref, {
        status: 'checked-out',
        checkOutAt: new Date().toISOString(),
        breakStartedAt: new Date().toISOString(),
        history: arrayUnion(historyEntry(`Break started at ${now}. Status: ON BREAK. Location: [${location}].`, user, 'note', fix)),
      });
      return { title: 'On break', description: 'The job stays open. The break is not counted as time on site.' };

    case 'resume':
      await updateDoc(ref, {
        status: 'in-progress',
        breakStartedAt: null,
        history: arrayUnion(historyEntry(`Back from break at ${now}. Status: ON SITE. Location: [${location}].`, user, 'note', fix)),
      });
      return { title: 'Back on site', description: 'Your break was not counted as time on site.' };

    case 'checkOut':
      // Closing the trip (end GPS, miles) finishes in the background.
      void finalizeOpenTrip(tripId, location);
      await updateDoc(ref, {
        status: 'checked-out',
        activeTripLogId: null,
        // Without this the job read as checked out while Site time still said
        // "On site now" with no duration: buildSiteTimes works from checkOutAt,
        // and only the helper path was writing it.
        checkOutAt: new Date().toISOString(),
        breakStartedAt: null,
        history: arrayUnion(historyEntry(`Session paused at ${now}. Status: CHECKED OUT. Location: [${location}].`, user, 'note', fix)),
      });
      return {
        title: 'Checked Out',
        description: 'Time on site recorded. Check in again when you are back — the job stays open until you mark it complete.',
      };

    case 'complete': {
      // Completing without an explicit check-out still closes the trip
      // (in the background — it doesn't hold up the completion).
      void finalizeOpenTrip(tripId, location);
      const completion = await ctx.completeAndFile(live, () => updateDoc(ref, {
        status: 'completed',
        activeTripLogId: null,
        completedAt: new Date().toISOString(),
        // ui-check-ignore: weekly-log-audit matches this stored text
        history: arrayUnion(historyEntry(`Mission finalized at ${now}. Status: CLOSED. Location: [${location}].`, user, 'note', fix)),
      }));
      NotificationService.notifyAdmins('Job completed',
        `Technician ${user} completed ${live.id.toUpperCase()} at ${location}.`, { id: live.id, type: 'assignment' }).catch(() => {});
      return { title: 'Job completed', completion };
    }

    case 'reopen':
      await assertNotOnLockedLog(ctx.techId, live);
      await removeJobFromDraftLogs(ctx.techId, live.id);
      await updateDoc(ref, {
        status: reopenStatusFor(live),
        // ui-check-ignore: stored history text, kept stable
        history: arrayUnion(historyEntry(`Mission re-opened at ${now} for correction. Location: [${location}].`, user, 'note', fix)),
      });
      return { title: 'Job reopened', description: 'Removed from your Draft weekly log until it is completed again.' };
  }
}
