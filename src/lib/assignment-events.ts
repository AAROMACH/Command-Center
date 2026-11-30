import type { WorkOrder } from './types';
import type { Tone } from './status-styles';
import { helperProgressOf } from './helper-progress';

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
  /** Place lifted out of the prose, e.g. "Warren, MI". */
  location: string | null;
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
 * Classification. Stored type wins where it is unambiguous; otherwise the
 * wording decides, because arrivals and departures are both stored as `note`.
 */
function classify(type: string, details: string): { category: EventCategory; label: string } {
  const d = details.toLowerCase();
  const t = (type || '').toLowerCase();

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

/** Newest first. */
export function buildAssignmentEvents(job: Partial<WorkOrder> | null | undefined): AssignmentEvent[] {
  const rows = job?.history || [];
  const events: AssignmentEvent[] = rows.map(ev => {
    const details = ev.details || '';
    const { category, label } = classify(ev.type || '', details);
    return {
      category,
      label,
      user: ev.user || 'System',
      at: parseWhen(ev.date || ''),
      rawDate: ev.date || '',
      location: extractLocation(details),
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

export type SiteTime = {
  techId: string;
  role: 'lead' | 'helper';
  checkInAt: Date | null;
  checkOutAt: Date | null;
  /** Minutes on site; null when still on site or never checked in. */
  minutes: number | null;
  onSiteNow: boolean;
  /** Arrival location from the matching history row, when one exists. */
  location: string | null;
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
): SiteTime[] {
  const arrivals = events.filter(e => e.category === 'arrival' && e.location);
  const nearestLocation = (at: Date | null): string | null => {
    if (!at || arrivals.length === 0) return arrivals[0]?.location ?? null;
    let best: AssignmentEvent | null = null;
    let bestGap = Infinity;
    for (const a of arrivals) {
      if (!a.at) continue;
      const gap = Math.abs(a.at.getTime() - at.getTime());
      if (gap < bestGap) { bestGap = gap; best = a; }
    }
    // Within 10 minutes counts as the same arrival.
    return bestGap <= 10 * 60 * 1000 ? best?.location ?? null : null;
  };

  const make = (techId: string, role: 'lead' | 'helper', inAt?: string, outAt?: string): SiteTime => {
    const checkInAt = inAt ? parseWhen(inAt) : null;
    const checkOutAt = outAt ? parseWhen(outAt) : null;
    const minutes = checkInAt && checkOutAt
      ? Math.max(0, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60000))
      : null;
    return {
      techId, role, checkInAt, checkOutAt, minutes,
      onSiteNow: !!checkInAt && !checkOutAt,
      location: nearestLocation(checkInAt),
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
