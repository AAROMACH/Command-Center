import type { AssignmentHistoryEntry, WorkOrder } from './types';
import { activeCorrection } from './site-time-corrections';
import type { Tone } from './status-styles';
import { helperProgressOf } from './helper-progress';
import { parseCoordText, storedPresence, type SitePresence } from './site-presence';

/**
 * One normalized timeline for an assignment.
 *
 * `history[]` is free prose written by several call sites over time, so the
 * stored `type` cannot be trusted on its own:
 *   - check-ins and check-outs are written as type `note`, with the place
 *     buried in the text ("Arrival verified at 3:14 PM. Status: ON SITE.
 *     Location: [Warren, MI].")
 *   - the page writes `tech_swapped` / `helper_added` / `helper_removed`,
 *     which are not in the declared union in types.ts
 *
 * Rather than migrate historical records, classification reads the stored type
 * first and falls back to the wording. Location and clock time are lifted out
 * of the prose into fields so a row can render to a fixed format.
 */

export type EventCategory =
  | 'arrival'    // checked in / on site
  | 'departure'  // checked out / completed
  | 'travel'     // trip started / en route
  | 'status'     // confirmed, other status changes
  | 'team'       // tech swapped, helper added or removed
  | 'note'       // manual notes, job edits
  | 'problem';   // revisit, missed, disputed

export type AssignmentEvent = {
  category: EventCategory;
  /** Short fixed label, e.g. "Checked in". */
  label: string;
  /** Who did it. */
  user: string;
  /** Parsed timestamp; null when the stored date could not be read. */
  at: Date | null;
  /** Raw stored date, kept so an unparseable value can still be shown. */
  rawDate: string;
  /**
   * What to show for "where": "On site", "Off site (1.2 mi away)", a place
   * name, or null. Never a bare coordinate pair — those are meaningless to a
   * reader, and before the tech side could resolve place names every check-in
   * wrote one into the prose.
   */
  location: string | null;
  /** On-site verdict, when the event carries a fix to judge it by. */
  presence: SitePresence | null;
  /** What is left of the prose once the label and location are removed. */
  detail: string | null;
  tone: Tone;
};

export const CATEGORY_LABEL: Record<EventCategory, string> = {
  arrival: 'Check-ins',
  departure: 'Check-outs',
  travel: 'Travel',
  status: 'Status changes',
  team: 'Team changes',
  note: 'Notes',
  problem: 'Problems',
};

const CATEGORY_TONE: Record<EventCategory, Tone> = {
  arrival: 'progress',
  departure: 'done',
  travel: 'info',
  status: 'info',
  team: 'scheduled',
  note: 'neutral',
  problem: 'problem',
};

/** "… Location: [Warren, MI]." → "Warren, MI" */
function extractLocation(details: string): string | null {
  const m = /Location:\s*\[([^\]]*)\]/i.exec(details);
  if (!m) return null;
  const v = m[1].trim();
  if (!v || /^(unknown|n\/?a|none)$/i.test(v)) return null;
  return v;
}

/**
 * What to show for "where".
 *
 * On-site or off-site is the fact that matters on a job record — it says
 * whether the person was at the customer's building — so it wins over a place
 * name. A bare coordinate pair is never shown: it tells a reader nothing, and
 * for a long time it was all the tech side could produce, because the Google
 * Maps SDK is only loaded by admin dialogs and `reverseGeocode` fell through
 * to its "lat, lng" fallback on every phone.
 */
function displayLocation(
  raw: string | null,
  place: string | null | undefined,
  presence: SitePresence | null,
): string | null {
  if (presence && presence.onSite !== null) return presence.label;
  if (place) return place;
  if (raw && !parseCoordText(raw)) return raw;
  // A coordinate pair with nothing to compare it to. Short, because it
  // repeats on every row of a job whose address never geocoded.
  if (raw && parseCoordText(raw)) return 'GPS recorded';
  return null;
}

/**
 * Classification. Stored type wins where it is unambiguous; otherwise the
 * wording decides, because arrivals and departures are both stored as `note`.
 */
function classify(type: string, details: string): { category: EventCategory; label: string } {
  const d = details.toLowerCase();
  const t = (type || '').toLowerCase();

  if (t === 'site_time_correction') return { category: 'note', label: 'Site time corrected' };

  // Breaks must be read before arrivals and departures: a break ends a
  // session and coming back starts one, so misreading either would put a
  // lunch hour into someone's paid time.
  if (/back from break|back on site/.test(d)) {
    return { category: 'arrival', label: 'Back from break' };
  }
  if (/break started|started a break|\bon break\b/.test(d)) {
    return { category: 'departure', label: 'Break' };
  }
  if (/\bon site\b|arrival verified|arrived at|checked in/.test(d)) {
    return { category: 'arrival', label: 'Checked in' };
  }
  if (/checked out|session paused/.test(d)) {
    return { category: 'departure', label: 'Checked out' };
  }
  if (/\bfinished\b|job completed|marked complete/.test(d)) {
    return { category: 'departure', label: 'Completed' };
  }
  if (/trip (started|initiated)|en route|on my way/.test(d)) {
    return { category: 'travel', label: 'Trip started' };
  }
  if (/confirmed/.test(d)) return { category: 'status', label: 'Confirmed' };

  if (t.startsWith('tech_swap')) return { category: 'team', label: 'Tech swapped' };
  if (t.startsWith('helper_add') || t === 'tech_add') {
    return { category: 'team', label: 'Helper added' };
  }
  if (t.startsWith('helper_remove') || t === 'tech_remove') {
    return { category: 'team', label: 'Helper removed' };
  }
  if (t === 'revisit' || /revisit/.test(d)) {
    return { category: 'problem', label: 'Revisit logged' };
  }
  if (t === 'status_change') return { category: 'status', label: 'Status changed' };
  if (/details edited|job details/.test(d)) return { category: 'note', label: 'Job edited' };
  return { category: 'note', label: 'Note' };
}

/** Strips the parts already shown in their own fields, so nothing repeats. */
function cleanDetail(details: string, label: string): string | null {
  let d = details
    .replace(/Location:\s*\[[^\]]*\]\.?/i, '')
    .replace(/\bStatus:\s*[A-Z][A-Z \-]*\.?/g, '')
    .replace(/\b(at|on)\s+\d{1,2}:\d{2}\s*(AM|PM)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .replace(/^[\s.,-]+|[\s.,-]+$/g, '')
    .trim();
  // Drop a leftover that just restates the label ("Helper arrived").
  if (!d || d.toLowerCase().replace(/[^a-z]/g, '') === label.toLowerCase().replace(/[^a-z]/g, '')) {
    return null;
  }
  return d.charAt(0).toUpperCase() + d.slice(1);
}

function parseWhen(raw: string): Date | null {
  if (!raw) return null;
  const iso = new Date(raw);
  if (!Number.isNaN(iso.getTime())) return iso;
  // Legacy rows store "MM-dd-yyyy".
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw.trim());
  if (m) {
    const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** True when a parsed time is local midnight — i.e. a date with no clock. */
function isDateOnly(raw: string): boolean {
  return /^\d{2}-\d{2}-\d{4}$/.test((raw || '').trim())
    || /^\d{4}-\d{2}-\d{2}$/.test((raw || '').trim());
}

/**
 * The event's true instant.
 *
 * `date` was written as 'MM-dd-yyyy' for a long time, which parses to local
 * midnight — why older events all rendered 12:00 AM. `at` has always held the
 * real ISO instant on rows the tech flow wrote, so it wins when `date` carries
 * no clock.
 */
function eventInstant(ev: Pick<AssignmentHistoryEntry, 'date' | 'at'>): Date | null {
  const fromAt = ev.at ? parseWhen(ev.at) : null;
  const fromDate = parseWhen(ev.date || '');
  if (fromAt && (!fromDate || isDateOnly(ev.date || ''))) return fromAt;
  return fromDate ?? fromAt;
}

/** Newest first. */
export function buildAssignmentEvents(job: Partial<WorkOrder> | null | undefined): AssignmentEvent[] {
  const rows = job?.history || [];
  const site = { lat: job?.lat, lng: job?.lng };
  const events: AssignmentEvent[] = rows.map(ev => {
    const details = ev.details || '';
    const { category, label } = classify(ev.type || '', details);
    const raw = extractLocation(details);

    // Prefer the stored fix; fall back to coordinates older events left in the
    // prose, which is the only record of where those check-ins happened.
    const fallback = parseCoordText(raw);
    const hasFix = typeof ev.lat === 'number' || !!fallback;
    const presence = hasFix
      ? storedPresence(
          {
            lat: ev.lat ?? fallback?.lat,
            lng: ev.lng ?? fallback?.lng,
            onSite: ev.onSite,
            distanceMi: ev.distanceMi,
          },
          site,
        )
      : null;

    return {
      category,
      label,
      user: ev.user || 'System',
      at: eventInstant(ev),
      rawDate: ev.date || '',
      location: displayLocation(raw, ev.place, presence),
      presence,
      detail: cleanDetail(details, label),
      tone: CATEGORY_TONE[category],
    };
  });

  return events.sort((a, b) => {
    if (!a.at && !b.at) return 0;
    if (!a.at) return 1;
    if (!b.at) return -1;
    return b.at.getTime() - a.at.getTime();
  });
}

/** One continuous stretch on site: arrive, then leave (or still there). */
export type SiteSession = { in: Date; out: Date | null; minutes: number | null };

export type SiteTime = {
  techId: string;
  role: 'lead' | 'helper';
  /** First arrival of the day. */
  checkInAt: Date | null;
  /** Last departure. Null while still on site. */
  checkOutAt: Date | null;
  /**
   * Minutes actually on site — the sum of the sessions, so a lunch break is
   * not paid for. Null while still on site or never checked in.
   */
  minutes: number | null;
  /** Every in/out pair, so a job worked around a break reads correctly. */
  sessions: SiteSession[];
  onSiteNow: boolean;
  correctedAt?: string;
  correctionRevision?: string;
  /** Arrival location from the matching history row, when one exists. */
  location: string | null;
  /** On-site verdict for that arrival, when it carried a GPS fix. */
  presence: SitePresence | null;
};

/**
 * Per-tech site time from the structured fields, not the prose: the lead's
 * `checkInAt` on the job, and each helper's own `helperProgress[uid]`.
 * Location is matched back from the arrival event because only the prose
 * records where the check-in happened.
 */
export function buildSiteTimes(
  job: Partial<WorkOrder> | null | undefined,
  leadTechId: string | null | undefined,
  helperIds: string[],
  events: AssignmentEvent[],
  /** techId → display name, so an event can be attributed to the right person. */
  names?: Record<string, string>,
): SiteTime[] {
  const arrivals = events.filter(e => e.category === 'arrival' && e.location);
  const nearestArrival = (at: Date | null): AssignmentEvent | null => {
    if (arrivals.length === 0) return null;
    if (!at) return arrivals[0] ?? null;

    let best: AssignmentEvent | null = null;
    let bestGap = Infinity;
    for (const a of arrivals) {
      if (!a.at) continue;
      const gap = Math.abs(a.at.getTime() - at.getTime());
      if (gap < bestGap) { bestGap = gap; best = a; }
    }
    if (!best) return null;

    // Within 10 minutes is certainly the same arrival.
    if (bestGap <= 10 * 60 * 1000) return best;

    // Older events stored only a date, so they parse to local midnight and sit
    // hours away from a real checkInAt. Rejecting them is what made this read
    // "Not recorded" for every check-in. Same calendar day and the only
    // arrival on it is still the same arrival.
    const sameDay = best.at
      && best.at.getFullYear() === at.getFullYear()
      && best.at.getMonth() === at.getMonth()
      && best.at.getDate() === at.getDate();
    if (sameDay && isDateOnly(best.rawDate)) return best;

    return null;
  };

  // Departures in the timeline, oldest first, for jobs whose check-out never
  // reached a field.
  const departures = events
    .filter(e => e.category === 'departure' && e.at)
    .sort((a, b) => a.at!.getTime() - b.at!.getTime());

  /**
   * The check-out a job really had.
   *
   * Only the helper path ever wrote `checkOutAt`; the lead's check-out set
   * `status` and nothing else, so a job could sit at "On site now" with no
   * duration while a "Checked out" event sat in its own history. The writer
   * records the field now, but every job checked out before that still has
   * only the event, so the event stands in for the missing field.
   *
   * Events are attributed by the name on them — a helper's rows read
   * "Name (helper)" — because one person's check-out must never close
   * someone else's session. With no name to match, the fallback is used only
   * when this is the single person on the job, where it cannot be ambiguous.
   */
  const departureAfter = (checkInAt: Date | null, name: string | undefined, soloJob: boolean): Date | null => {
    if (!checkInAt) return null;
    const mine = name
      ? departures.filter(e => e.user && e.user.toLowerCase().includes(name.toLowerCase()))
      : (soloJob ? departures : []);
    const next = mine.find(e => e.at!.getTime() >= checkInAt.getTime());
    return next?.at ?? null;
  };

  const soloJob = helperIds.length === 0;

  /** This person's arrivals and departures, oldest first. */
  const theirs = (list: AssignmentEvent[], name: string | undefined) =>
    (name
      ? list.filter(e => e.user && e.user.toLowerCase().includes(name.toLowerCase()))
      : (soloJob ? list : []))
      .filter(e => e.at)
      .sort((a, b) => a.at!.getTime() - b.at!.getTime());

  /**
   * Every stretch on site, not one in/out pair.
   *
   * Checking out is a pause: a tech can check out for lunch and back in
   * afterwards. Measuring first-arrival to last-departure would bill the
   * break, so each arrival is closed by the next departure after it.
   */
  const sessionsFor = (techId: string, firstIn: Date | null): SiteSession[] => {
    const name = names?.[techId];
    const ins = theirs(events.filter(e => e.category === 'arrival'), name);
    const outs = theirs(departures, name);

    // No usable events (an older job, or a crew job with no names to match):
    // fall back to the single pair the fields describe.
    if (ins.length === 0) return [];

    const out: SiteSession[] = [];
    for (let i = 0; i < ins.length; i++) {
      const start = ins[i].at!;
      // Ignore a repeat arrival inside a session already open.
      if (out.length && out[out.length - 1].out === null) break;
      const next = ins[i + 1]?.at ?? null;
      const end = outs.find(o => o.at! >= start && (!next || o.at! <= next))?.at ?? null;
      out.push({
        in: start,
        out: end,
        minutes: end ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)) : null,
      });
      if (!end) break; // still on site; nothing after this counts
    }
    // Keep the stored first check-in authoritative when it predates the
    // earliest event we could attribute.
    if (firstIn && out.length && firstIn < out[0].in) out[0] = { ...out[0], in: firstIn };
    return out;
  };

  const make = (techId: string, role: 'lead' | 'helper', inAt?: string, outAt?: string): SiteTime => {
    const storedIn = inAt ? parseWhen(inAt) : null;
    const storedOut = (outAt ? parseWhen(outAt) : null)
      ?? departureAfter(storedIn, names?.[techId], soloJob);

    const sessions = sessionsFor(techId, storedIn);
    const checkInAt = sessions[0]?.in ?? storedIn;
    const last = sessions[sessions.length - 1];
    const checkOutAt = sessions.length ? last.out : storedOut;

    const minutes = sessions.length
      // Null while a session is open: a running total would read as final.
      ? (sessions.some(x => x.out === null)
          ? null
          : sessions.reduce((n, x) => n + (x.minutes || 0), 0))
      : (storedIn && storedOut
          ? Math.max(0, Math.round((storedOut.getTime() - storedIn.getTime()) / 60000))
          : null);

    const arrival = nearestArrival(checkInAt);
    const correction = job && activeCorrection(job, techId);
    if (correction) {
      const corrected = correction.sessions.map(s => ({
        in: new Date(s.in), out: new Date(s.out),
        minutes: Math.round((Date.parse(s.out) - Date.parse(s.in)) / 60000),
      }));
      return {
        techId, role, checkInAt: corrected[0].in, checkOutAt: corrected[corrected.length - 1].out,
        minutes: corrected.reduce((total, s) => total + s.minutes, 0), sessions: corrected, onSiteNow: false,
        location: arrival?.location ?? null, presence: arrival?.presence ?? null,
        correctedAt: correction.correctedAt, correctionRevision: correction.revision,
      };
    }
    return {
      techId, role, checkInAt, checkOutAt, minutes, sessions,
      onSiteNow: !!checkInAt && !checkOutAt,
      location: arrival?.location ?? null,
      presence: arrival?.presence ?? null,
    };
  };

  const out: SiteTime[] = [];
  if (leadTechId) {
    const j = job as { checkInAt?: string; checkOutAt?: string; completedAt?: string } | null;
    out.push(make(leadTechId, 'lead', j?.checkInAt, j?.checkOutAt || j?.completedAt));
  }
  for (const hid of helperIds) {
    const hp = helperProgressOf(job, hid);
    out.push(make(hid, 'helper', hp.checkInAt, hp.checkOutAt || hp.completedAt));
  }
  return out.filter(s => s.checkInAt || s.checkOutAt);
}

export function formatDuration(minutes: number | null): string {
  if (minutes == null) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
