import {
  PROSPECT_CATEGORIES, PROSPECT_RADII, PROSPECT_RESULT_LIMIT,
  type MapPoint, type Prospect, type ProspectCategory,
} from '@/lib/sales-prospects';

type Search = MapPoint & { category: ProspectCategory; radius: number };

const categories: Record<ProspectCategory, { filter: string; industry: string }> = {
  offices: { filter: '["office"]["office"!~"^(yes|government|diplomatic|political_party|religion)$"]', industry: 'Commercial Office' },
  healthcare: { filter: '["amenity"~"^(hospital|clinic|doctors|dentist|veterinary)$"]', industry: 'Healthcare' },
  industrial: { filter: '["industrial"~"^(warehouse|factory|logistics|distribution|manufacturing)$"]', industry: 'Manufacturing' },
  retail: { filter: '["shop"]["shop"!~"^(vacant|yes|closed|no)$"]', industry: 'Retail' },
  hospitality: { filter: '["amenity"~"^(restaurant|cafe|fast_food)$"]', industry: 'Hospitality' },
  education: { filter: '["amenity"~"^(school|college|university|kindergarten)$"]', industry: 'Education' },
};

const UPSTREAM_LIMIT = 800;
const METERS_PER_MILE = 1609.344;

export function parseProspectSearch(params: URLSearchParams): Search | null {
  if (['lat', 'lng', 'radius'].some(key => !params.get(key)?.trim())) return null;
  const lat = Number(params.get('lat'));
  const lng = Number(params.get('lng'));
  const radius = PROSPECT_RADII.find(value => value === Number(params.get('radius')));
  const category = Object.keys(PROSPECT_CATEGORIES).find(key => key === params.get('category')) as ProspectCategory | undefined;
  if (!Number.isFinite(lat) || Math.abs(lat) > 85 || !Number.isFinite(lng) || Math.abs(lng) > 180 || !radius || !category) return null;
  return { lat: Number(lat.toFixed(3)), lng: Number(lng.toFixed(3)), radius, category };
}

export function prospectQuery({ lat, lng, radius, category }: Search): string {
  const around = `(around:${Math.round(radius * METERS_PER_MILE)},${lat},${lng})`;
  const filters = [categories[category].filter];
  if (category === 'hospitality') filters.push('["tourism"~"^(hotel|motel|guest_house)$"]');
  if (category === 'industrial') filters.push('["building"="warehouse"]');
  const selectors = filters.map(filter => `nwr${around}["name"]${filter};`).join('');
  return `[out:json][timeout:12];(${selectors});out center ${UPSTREAM_LIMIT};`;
}

type OsmElement = {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, unknown>;
};

function distanceMiles(a: MapPoint, b: MapPoint): number {
  const radians = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * radians / 2) ** 2
    + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((b.lng - a.lng) * radians / 2) ** 2;
  return 3958.76 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function webUrl(raw: string): string {
  if (!raw) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.hostname.includes('.')) return url.href;
  } catch {
    // Some map entries only contain a partial address.
  }
  return '';
}

export function normalizeProspects(elements: OsmElement[], search: Search) {
  const results: Prospect[] = [];
  for (const element of elements) {
    if (!element || !['node', 'way', 'relation'].includes(element.type ?? '') || !Number.isSafeInteger(element.id) || element.id! <= 0) continue;
    const lat = element.lat ?? element.center?.lat;
    const lng = element.lon ?? element.center?.lon;
    if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 85
      || typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180) continue;
    const tag = (key: string) => {
      const value = element.tags?.[key];
      return typeof value === 'string' ? value.trim().slice(0, 300) : '';
    };
    const name = tag('name');
    if (!name) continue;
    const distance = distanceMiles(search, { lat, lng });
    if (distance > search.radius) continue;
    const street = [tag('addr:housenumber'), tag('addr:street') || tag('addr:place')].filter(Boolean).join(' ');
    const region = [tag('addr:state'), tag('addr:postcode')].filter(Boolean).join(' ');
    const address = tag('addr:full') || [street, tag('addr:city'), region].filter(Boolean).join(', ');
    const isWarehouse = tag('building') === 'warehouse' || /^(warehouse|logistics|distribution)$/.test(tag('industrial'));
    results.push({
      id: `${element.type}-${element.id}`, name, address, lat, lng, distance,
      industry: search.category === 'industrial' && isWarehouse ? 'Warehouse / Logistics' : categories[search.category].industry,
      phone: tag('contact:phone') || tag('phone'),
      website: webUrl(tag('contact:website') || tag('website')),
      sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    });
  }

  const unique: Prospect[] = [];
  for (const prospect of results.sort((a, b) => a.distance - b.distance)) {
    const duplicate = unique.findIndex(item => item.id === prospect.id
      || (item.name.toLowerCase() === prospect.name.toLowerCase() && distanceMiles(item, prospect) < 0.05));
    if (duplicate === -1) unique.push(prospect);
    else {
      const match = unique[duplicate];
      unique[duplicate] = {
        ...match,
        address: match.address || prospect.address,
        website: match.website || prospect.website,
        phone: match.phone || prospect.phone,
      };
    }
  }
  return {
    prospects: unique.slice(0, PROSPECT_RESULT_LIMIT),
    limited: elements.length >= UPSTREAM_LIMIT || unique.length > PROSPECT_RESULT_LIMIT,
  };
}
