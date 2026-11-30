import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { adminApp } from '@/lib/firebase-admin';

/**
 * Reverse geocoding for signed-in clients that cannot do it themselves.
 *
 * `reverseGeocode` in lib/utils needs `window.google.maps`, and the Maps JS
 * SDK is only injected by a handful of admin dialogs. The technician app never
 * loads it, so every check-in fell through to the "lat, lng" fallback and the
 * job's event history recorded a coordinate pair instead of a place name.
 *
 * This calls the Geocoding REST API server-side, where the key is not exposed
 * and no SDK has to be loaded on a phone.
 *
 *   GET /api/geocode/reverse?lat=42.2814&lng=-83.3863
 *   Authorization: Bearer <firebase id token>
 *   → { "place": "Wayne, MI" }
 */

export const revalidate = 0;

/** "1234 Main St, Wayne, MI 48184, USA" → "Wayne, MI". */
function cityState(formatted: string): string {
  const parts = formatted.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) return formatted;
  const state = parts[parts.length - 2]?.replace(/\s+\d{5}(-\d{4})?$/, '').trim();
  const city = parts[parts.length - 3];
  return city && state ? `${city}, ${state}` : formatted;
}

type GeocodeResponse = {
  status?: string;
  error_message?: string;
  results?: {
    formatted_address?: string;
    address_components?: { long_name?: string; short_name?: string; types?: string[] }[];
  }[];
};

export async function GET(req: NextRequest) {
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await getAuth(adminApp).verifyIdToken(token);
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const lat = Number(req.nextUrl.searchParams.get('lat'));
  const lng = Number(req.nextUrl.searchParams.get('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return NextResponse.json({ error: 'lat and lng are required' }, { status: 400 });
  }

  const key = process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!key) return NextResponse.json({ error: 'Geocoding is not configured.' }, { status: 503 });

  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('latlng', `${lat},${lng}`);
  url.searchParams.set('key', key);
  // Locality resolves to a town rather than a street address.
  url.searchParams.set('result_type', 'locality|administrative_area_level_3|postal_town');

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return NextResponse.json({ error: `Geocoder HTTP ${res.status}` }, { status: 502 });
    const body = await res.json() as GeocodeResponse;

    if (body.status === 'ZERO_RESULTS') return NextResponse.json({ place: null });
    if (body.status !== 'OK') {
      console.error('[geocode] ', body.status, body.error_message);
      return NextResponse.json({ error: 'Geocoder refused the request.' }, { status: 502 });
    }

    const first = body.results?.[0];
    if (!first) return NextResponse.json({ place: null });

    // Prefer structured components; the formatted address is the fallback.
    const comp = (type: string) =>
      first.address_components?.find(c => c.types?.includes(type));
    const city = comp('locality')?.long_name
      || comp('postal_town')?.long_name
      || comp('administrative_area_level_3')?.long_name;
    const state = comp('administrative_area_level_1')?.short_name;

    const place = city && state ? `${city}, ${state}`
      : city || (first.formatted_address ? cityState(first.formatted_address) : null);

    return NextResponse.json({ place: place || null });
  } catch (e) {
    console.error('[geocode] failed', e);
    return NextResponse.json({ error: 'Could not reach the geocoder.' }, { status: 502 });
  }
}
