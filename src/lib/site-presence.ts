import { calculateDistance } from './utils';

/**
 * Was the tech actually at the job site when they checked in?
 *
 * The answer is a comparison between two things: the GPS fix taken on the
 * tech's phone at the moment of the action, and the job's own geocoded
 * coordinates (WorkOrder.lat/lng, resolved from the site address).
 *
 * This replaces a demo stub in the check-in dialog that set the distance with
 * `Math.random()`, so "Too far from site" was a coin flip rather than a
 * measurement.
 *
 * Deliberately three-valued. "We don't know" is not "off site": a tech with
 * location services off, or a job whose address never geocoded, must not be
 * recorded as having checked in somewhere they weren't.
 */

/**
 * How close counts as on site.
 *
 * Phone GPS is good to roughly 30–50 ft outdoors and considerably worse inside
 * a building with a metal roof, which is where this work happens. A quarter
 * mile absorbs that drift while still being tight enough that a neighbouring
 * property does not pass.
 *
 * Raise it for large campuses and industrial parks, where the geocoded address
 * often lands at a complex entrance rather than the building worked in.
 */
export const DEFAULT_ON_SITE_RADIUS_MI = 0.25;

export type SitePresence = {
  /** true on site, false off site, null when it could not be determined. */
  onSite: boolean | null;
  /** Distance from the site in miles, when both fixes exist. */
  miles: number | null;
  /** Short label for the UI: "On site", "Off site", or why not. */
  label: string;
  /** Why onSite is null, for the one case a person needs to act on. */
  reason?: 'no_tech_fix' | 'no_site_coords';
};

export type Coords = { lat?: number | null; lng?: number | null };

const hasFix = (c?: Coords | null): c is { lat: number; lng: number } =>
  !!c && typeof c.lat === 'number' && typeof c.lng === 'number'
  && Number.isFinite(c.lat) && Number.isFinite(c.lng)
  // 0,0 is in the Atlantic: it is a missing value, not a location.
  && !(c.lat === 0 && c.lng === 0);

/** One decimal for anything under 10 miles, whole miles above that. */
export function formatMiles(miles: number): string {
  return miles < 10 ? `${miles.toFixed(1)} mi` : `${Math.round(miles)} mi`;
}

/**
 * Compare where the tech was against where the job is.
 *
 * `tech` is the fix taken at check-in; `site` is the job's geocoded location.
 */
export function sitePresence(
  tech?: Coords | null,
  site?: Coords | null,
  radiusMi: number = DEFAULT_ON_SITE_RADIUS_MI,
): SitePresence {
  if (!hasFix(tech)) {
    return { onSite: null, miles: null, label: 'Location not recorded', reason: 'no_tech_fix' };
  }
  if (!hasFix(site)) {
    // The tech's fix is fine; the job address just never resolved to a point.
    return { onSite: null, miles: null, label: 'No site coordinates to compare', reason: 'no_site_coords' };
  }
  const miles = Math.round(calculateDistance(tech.lat, tech.lng, site.lat, site.lng) * 10) / 10;
  const onSite = miles <= radiusMi;
  return {
    onSite,
    miles,
    // Inside the radius the exact distance is noise — GPS drift, not travel.
    label: onSite ? 'On site' : `Off site (${formatMiles(miles)} away)`,
  };
}

/**
 * Presence straight from a stored history event or trip record, which carry
 * the fix that was taken at the time rather than a live one.
 */
export function storedPresence(
  event: { lat?: number | null; lng?: number | null; onSite?: boolean | null; distanceMi?: number | null },
  site?: Coords | null,
  radiusMi: number = DEFAULT_ON_SITE_RADIUS_MI,
): SitePresence {
  // Events written after this feature shipped already hold the verdict; trust
  // it, because the job's address may have been edited since.
  if (typeof event.onSite === 'boolean') {
    const miles = typeof event.distanceMi === 'number' ? event.distanceMi : null;
    return {
      onSite: event.onSite,
      miles,
      label: event.onSite ? 'On site' : `Off site${miles !== null ? ` (${formatMiles(miles)} away)` : ''}`,
    };
  }
  return sitePresence(event, site, radiusMi);
}

// ── Reading coordinates back out of older records ──────────────────────────

/**
 * Coordinates that older events only have as text.
 *
 * Before this change the tech side never loaded the Google Maps JS SDK, so
 * `reverseGeocode` always fell through to its "lat, lng" fallback and the
 * event detail was written as `Location: [42.2814, -83.3863]`. Those strings
 * are the only record of where those check-ins happened, so they are parsed
 * rather than discarded.
 */
const COORD_TEXT = /^\s*(-?\d{1,3}\.\d{2,})\s*,\s*(-?\d{1,3}\.\d{2,})\s*$/;

export function parseCoordText(text?: string | null): { lat: number; lng: number } | null {
  const m = (text || '').match(COORD_TEXT);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** The `Location: [...]` payload of a history detail string, if it has one. */
export function locationTextOf(details?: string | null): string | null {
  const m = (details || '').match(/Location:\s*\[([^\]]*)\]/);
  return m ? m[1].trim() : null;
}

/**
 * A history event's detail line with its raw `Location: [...]` replaced by
 * something a person can read — "On site", "Off site (1.2 mi away)", or a
 * place name. Events whose location is already a place name keep it.
 */
export function readableDetails(
  details: string | undefined | null,
  presence: SitePresence | null,
  place?: string | null,
): string {
  const text = details || '';
  const raw = locationTextOf(text);
  if (raw === null) return text;

  const replacement = (() => {
    if (presence && presence.onSite !== null) {
      // The useful fact is on-site or not; the place name adds nothing.
      return presence.label;
    }
    if (place) return place;
    // A bare coordinate pair tells a reader nothing, so say what it means.
    if (parseCoordText(raw)) return presence?.label || 'Location recorded, not verified';
    return raw || 'No location';
  })();

  return text.replace(/Location:\s*\[[^\]]*\]/, `Location: ${replacement}`);
}
