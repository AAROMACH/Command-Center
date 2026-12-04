// Sales lead research — pure logic, shared by the server route and the review UI.
//
// No Firebase, no Gemini, no DOM: every rule here is a plain function so the
// intent ladder, territory test, scoring and dedupe can be reasoned about and
// tested without a network call.
//
// Two ideas the rest of the agent depends on:
//   1. Intent, fit and confidence are three separate numbers. A perfect service
//      match with no evidence of demand is high fit and low intent, not a lead.
//   2. Missing evidence lowers confidence. It is never filled in with a guess,
//      and a thin run is reported as thin rather than padded.

import type {
  CandidateStatus, IntentLevel, ResearchEvidence, ResearchTrack, SalesLeadCandidate,
} from './types';
import { SERVICE_LINES } from './crm';

export type ResearchSourceStatus = { ai: boolean; samGov: boolean; webSearch: boolean };

// ── Tracks ─────────────────────────────────────────────────────────────────

export const TRACKS: {
  key: ResearchTrack;
  label: string;
  /** How often this track is meant to run. */
  cadence: 'daily' | 'weekly';
  about: string;
}[] = [
  {
    key: 'active_opportunity',
    label: 'Active Opportunities',
    cadence: 'daily',
    about: 'Open RFPs, quote requests, subcontractor recruitment, 1099 field tech listings and explicit requests for installation or on-site support.',
  },
  {
    key: 'msp_partnership',
    label: 'MSP Partnerships',
    cadence: 'weekly',
    about: 'MSPs, IT integrators and field service providers seeking local install partners, smart hands or overflow techs. Headquarters may be anywhere; the work must overlap our territory.',
  },
  {
    key: 'local_business',
    label: 'Local Businesses',
    cadence: 'weekly',
    about: 'Independently owned commercial businesses opening, expanding or renovating inside the service radius. Franchises and chains are excluded from this track only.',
  },
];

export const TRACK_LABELS = Object.fromEntries(TRACKS.map(t => [t.key, t.label])) as Record<ResearchTrack, string>;

/**
 * Starting query sets per track (spec §5). Editable from the agent's settings;
 * these are the defaults a fresh install runs with. They lean on the phrases
 * that signal a company wants an outside crew, rather than generic service
 * keywords that mostly return competitors.
 */
export const DEFAULT_TRACK_QUERIES: Record<ResearchTrack, string[]> = {
  active_opportunity: [
    '"seeking subcontractors" "low voltage" Michigan',
    '"structured cabling" RFP Michigan',
    '"1099 field technician" Detroit',
    '"become a subcontractor" networking Michigan',
    '"request for quote" "network cabling" Michigan',
    '"cabling installer needed" Michigan',
  ],
  msp_partnership: [
    '"field service partners" Michigan',
    '"join our technician network"',
    '"vendor registration" IT services',
    '"smart hands" subcontractor Michigan',
    '"installation partners" nationwide IT',
    '"become a partner" "field services" low voltage',
  ],
  local_business: [
    'new commercial building opening Wayne County Michigan',
    'business expansion Metro Detroit renovation',
    'Motor City Match awardees',
    'new restaurant opening Livonia Canton Westland',
    'commercial tenant build-out Detroit announced',
  ],
};

// ── Intent ladder (spec §6) ────────────────────────────────────────────────

export const INTENT_LEVELS: {
  level: IntentLevel;
  label: string;
  evidence: string;
  nextAction: string;
}[] = [
  { level: 5, label: 'Active', evidence: 'Current explicit service request, open bid or subcontractor recruitment', nextAction: 'Apply / bid promptly' },
  { level: 4, label: 'Vendor recruitment', evidence: 'Published partner application or vendor enrollment; no specific job required', nextAction: 'Apply / qualify' },
  { level: 3, label: 'Demonstrated demand', evidence: 'Hiring, expansion or new project; outsourcing not confirmed', nextAction: 'Targeted outreach' },
  { level: 2, label: 'Potential fit', evidence: 'Relevant company, no explicit demand', nextAction: 'Cold outreach' },
  { level: 1, label: 'Unqualified', evidence: 'Insufficient evidence or territory mismatch', nextAction: 'Hold / reject' },
];

export const intentLabel = (l: IntentLevel) => INTENT_LEVELS.find(x => x.level === l)?.label ?? String(l);
export const intentNextAction = (l: IntentLevel) => INTENT_LEVELS.find(x => x.level === l)?.nextAction ?? '';

/** Below this, a candidate is not worth a person's attention. */
export const MIN_INTENT_TO_REVIEW: IntentLevel = 2;

// ── Review statuses (spec §9) ──────────────────────────────────────────────

export const CANDIDATE_STATUSES: { key: CandidateStatus; label: string; open: boolean }[] = [
  { key: 'new', label: 'New', open: true },
  { key: 'under_review', label: 'Under review', open: true },
  { key: 'approved', label: 'Approved', open: false },
  { key: 'assigned', label: 'Assigned', open: false },
  { key: 'rejected', label: 'Rejected', open: false },
  { key: 'duplicate', label: 'Duplicate', open: false },
  { key: 'expired', label: 'Expired', open: false },
  { key: 'quarantined', label: 'Quarantined', open: false },
];

export const CANDIDATE_STATUS_LABELS = Object.fromEntries(
  CANDIDATE_STATUSES.map(s => [s.key, s.label]),
) as Record<CandidateStatus, string>;

export const isCandidateOpen = (c: Pick<SalesLeadCandidate, 'status'>) =>
  CANDIDATE_STATUSES.find(s => s.key === c.status)?.open ?? false;

/**
 * Which statuses a reviewer may move a candidate to. Approving is handled
 * separately because it creates a Lead; everything else is a plain update.
 */
export function allowedTransitions(from: CandidateStatus): CandidateStatus[] {
  switch (from) {
    case 'new': return ['under_review', 'approved', 'rejected', 'duplicate', 'expired'];
    case 'under_review': return ['approved', 'rejected', 'duplicate', 'expired'];
    case 'approved': return ['assigned', 'rejected'];
    case 'assigned': return ['rejected'];
    // Terminal, except that a quarantined record can be released for review
    // once a person has looked at why it was held.
    case 'quarantined': return ['under_review', 'rejected'];
    default: return [];
  }
}

// ── Territory ──────────────────────────────────────────────────────────────

export type TerritoryConfig = {
  /** Centre of the service radius. */
  originCity: string;
  originState: string;
  originLat: number;
  originLon: number;
  radiusMiles: number;
  /** Counties and metro names that count as in-territory by name alone. */
  namedAreas: string[];
};

/** Wayne, Michigan — the shop. Overridable from adminConfig/salesResearch. */
export const DEFAULT_TERRITORY: TerritoryConfig = {
  originCity: 'Wayne',
  originState: 'MI',
  originLat: 42.2814,
  originLon: -83.3863,
  radiusMiles: 30,
  namedAreas: [
    'Wayne County', 'Oakland County', 'Macomb County', 'Washtenaw County',
    'Metro Detroit', 'Detroit', 'Dearborn', 'Livonia', 'Canton', 'Westland',
    'Taylor', 'Southgate', 'Romulus', 'Ann Arbor', 'Novi', 'Southfield',
  ],
};

const R_MILES = 3958.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in miles. */
export function milesBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_MILES * Math.asin(Math.sqrt(a));
}

export type TerritoryVerdict = {
  inTerritory: boolean;
  /** 0–100. Full marks inside the radius, tapering to 0 at twice the radius. */
  score: number;
  /** Why — shown to the reviewer rather than kept as a bare boolean. */
  reason: string;
};

/**
 * Does this work overlap the service area? A coordinate decides it when we
 * have one; otherwise a named county/metro match does. Statewide or national
 * postings count — an MSP headquartered elsewhere is eligible if the work is
 * here (spec §12) — but they score lower than a local address.
 */
export function assessTerritory(
  loc: { text?: string | null; lat?: number | null; lon?: number | null },
  cfg: TerritoryConfig = DEFAULT_TERRITORY,
): TerritoryVerdict {
  if (typeof loc.lat === 'number' && typeof loc.lon === 'number') {
    const d = milesBetween(cfg.originLat, cfg.originLon, loc.lat, loc.lon);
    const miles = Math.round(d);
    if (d <= cfg.radiusMiles) {
      return { inTerritory: true, score: 100, reason: `${miles} mi from ${cfg.originCity} — inside the ${cfg.radiusMiles} mi radius` };
    }
    const taper = 1 - (d - cfg.radiusMiles) / cfg.radiusMiles;
    if (taper > 0) {
      return { inTerritory: true, score: Math.round(taper * 70), reason: `${miles} mi from ${cfg.originCity} — just outside the radius` };
    }
    return { inTerritory: false, score: 0, reason: `${miles} mi from ${cfg.originCity} — outside the service area` };
  }

  const text = (loc.text || '').toLowerCase();
  if (!text) return { inTerritory: false, score: 0, reason: 'No work location given' };

  const named = cfg.namedAreas.find(a => text.includes(a.toLowerCase()));
  if (named) return { inTerritory: true, score: 90, reason: `Work location names ${named}` };

  // Statewide / national postings: the work can land here, but it is not
  // confirmed to, so this is a weak match a person should check.
  if (/\bmichigan\b|\bmi\b/.test(text)) {
    return { inTerritory: true, score: 55, reason: 'Michigan-wide — overlap likely but not confirmed' };
  }
  if (/\bnationwide\b|\bnational\b|\bmulti-?state\b|\bremote\b|\ball 50\b/.test(text)) {
    return { inTerritory: true, score: 40, reason: 'Nationwide posting — territory overlap needs confirming' };
  }
  return { inTerritory: false, score: 0, reason: `Work location "${loc.text}" does not appear to reach our area` };
}

// ── Service fit ────────────────────────────────────────────────────────────

/**
 * Keywords per service line. Deliberately generous on the way in: a match
 * raises fit, and a person confirms scope before anyone bids. Nothing here
 * asserts a credential — licensing and certification go to eligibilityFlags
 * for human review (spec §3).
 */
const SERVICE_KEYWORDS: Record<string, string[]> = {
  'Structured Cabling': ['structured cabling', 'cat5', 'cat6', 'cat 6', 'cabling', 'low voltage', 'low-voltage', 'cable pull', 'drops', 'patch panel', 'cable testing', 'certification testing'],
  'Fiber': ['fiber', 'fibre', 'single mode', 'multimode', 'fusion splic', 'otdr'],
  'Cameras / CCTV': ['camera', 'cctv', 'surveillance', 'nvr', 'video security'],
  'Access Control': ['access control', 'card reader', 'badge reader', 'door controller', 'maglock', 'turnstile'],
  'AV': ['audio visual', 'audio-visual', ' av ', 'av install', 'digital signage', 'display install', 'projector', 'conference room', 'sound system'],
  'Network Racks': ['rack', 'cabinet', 'patch panel', 'idf', 'mdf', 'network closet', 'equipment refresh', 'decommission'],
  'Wireless / Wi-Fi': ['wifi', 'wi-fi', 'wireless', 'access point', 'wap', 'heat map', 'site survey'],
  'VoIP': ['voip', 'phone system', 'pbx', 'sip'],
  'Industrial Automation': ['plc', 'automation', 'scada', 'control panel', 'hmi', 'industrial network'],
  'Service Contract': ['smart hands', 'field service', 'on-site support', 'onsite support', 'dispatch', 'break fix', 'break-fix', 'managed service', 'subcontractor', 'service contract'],
};

export type ServiceFit = {
  /** Service lines the text implies, as named in SERVICE_LINES. */
  services: string[];
  /** 0–100 by how many distinct lines matched. */
  score: number;
  matchedTerms: string[];
};

/** Which of our service lines does this text imply? */
export function assessServiceFit(text: string): ServiceFit {
  const hay = ` ${(text || '').toLowerCase()} `;
  const services: string[] = [];
  const matchedTerms: string[] = [];
  for (const line of SERVICE_LINES) {
    const terms = SERVICE_KEYWORDS[line] || [];
    const hit = terms.filter(t => hay.includes(t));
    if (hit.length) {
      services.push(line);
      matchedTerms.push(...hit);
    }
  }
  // One clear line is a real match; three or more is a strong one.
  const score = services.length === 0 ? 0 : Math.min(100, 40 + services.length * 20);
  return { services, score, matchedTerms };
}

// ── Freshness ──────────────────────────────────────────────────────────────

/** Postings older than this are stale enough to need a person's judgement. */
export const STALE_POSTING_DAYS = 45;

export function daysOld(iso?: string | null): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
}

/** 0–100. Unknown dates score mid, not high — absence is not freshness. */
export function freshnessScore(postedAt?: string | null): number {
  const d = daysOld(postedAt);
  if (d === null) return 50;
  if (d <= 3) return 100;
  if (d <= 7) return 90;
  if (d <= 14) return 75;
  if (d <= 30) return 55;
  if (d <= STALE_POSTING_DAYS) return 35;
  return 10;
}

/** Has the deadline passed? Null when there is no deadline to judge. */
export function isExpired(deadline?: string | null, now = new Date()): boolean | null {
  if (!deadline) return null;
  const t = new Date(deadline).getTime();
  if (Number.isNaN(t)) return null;
  return t < now.getTime();
}

// ── Confidence ─────────────────────────────────────────────────────────────

/**
 * How much the evidence actually supports this. Starts from the best single
 * piece of evidence and is reduced by everything we could not confirm — a
 * missing date, an unreachable page, an aggregator instead of the source.
 * Nothing here can raise confidence above what the evidence carries.
 */
export function confidenceFrom(evidence: ResearchEvidence[]): number {
  if (!evidence.length) return 0;

  const PRIMARY: ResearchEvidence['sourceType'][] = [
    'company_site', 'partner_page', 'procurement_page', 'careers_page', 'gov_api', 'bid_portal',
  ];
  const best = evidence.reduce((acc, e) => {
    let s = PRIMARY.includes(e.sourceType) ? 80 : 55;
    if (e.status === 'verified') s += 15;
    if (e.status === 'unverified') s -= 15;
    if (e.status === 'inaccessible') s -= 35;
    if (e.status === 'expired') s -= 45;
    if (!e.publishedAt) s -= 10;
    if (!e.quote || e.quote.trim().length < 15) s -= 20;
    return Math.max(acc, s);
  }, 0);

  // Corroboration helps a little; it cannot rescue weak evidence.
  const corroboration = Math.min(10, (evidence.length - 1) * 5);
  return Math.max(0, Math.min(100, Math.round(best + corroboration)));
}

// ── Ranking ────────────────────────────────────────────────────────────────

export type ScoreWeights = {
  intent: number;
  territory: number;
  service: number;
  freshness: number;
  deadline: number;
};

/** Intent leads, then whether we can actually serve it. Configurable (spec §4). */
export const DEFAULT_WEIGHTS: ScoreWeights = {
  intent: 0.40,
  territory: 0.20,
  service: 0.20,
  freshness: 0.15,
  deadline: 0.05,
};

/** A near deadline is urgent; a passed one is worthless. */
function deadlineScore(deadline?: string | null): number {
  const expired = isExpired(deadline);
  if (expired === true) return 0;
  if (expired === null) return 50;
  const days = -(daysOld(deadline) ?? 0);
  if (days <= 3) return 100;
  if (days <= 7) return 90;
  if (days <= 21) return 70;
  return 50;
}

/**
 * Overall rank, 0–100. Confidence scales the result rather than being another
 * weighted term: a strong-looking opportunity we cannot substantiate should
 * rank low, not average out to the middle.
 */
export function rankCandidate(
  c: Pick<SalesLeadCandidate, 'intentLevel' | 'fitScore' | 'confidence' | 'postedAt' | 'deadline'>,
  territoryScore: number,
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): number {
  const parts =
    weights.intent * ((c.intentLevel - 1) / 4) * 100
    + weights.territory * territoryScore
    + weights.service * c.fitScore
    + weights.freshness * freshnessScore(c.postedAt)
    + weights.deadline * deadlineScore(c.deadline);
  const total = weights.intent + weights.territory + weights.service + weights.freshness + weights.deadline;
  const base = parts / (total || 1);
  return Math.round(base * (c.confidence / 100));
}

// ── Normalization and dedupe ───────────────────────────────────────────────

const STRIP_SUFFIXES = [
  'inc', 'llc', 'l l c', 'ltd', 'corp', 'corporation', 'co', 'company',
  'incorporated', 'plc', 'lp', 'llp', 'pllc', 'group', 'holdings',
];

/** Company names for comparison: case, punctuation and legal suffixes dropped. */
export function normalizeCompanyName(name?: string | null): string {
  let s = (name || '').toLowerCase().replace(/&/g, ' and ');
  s = s.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const suf of STRIP_SUFFIXES) {
      if (s.endsWith(` ${suf}`)) {
        s = s.slice(0, -(suf.length + 1)).trim();
        changed = true;
      }
    }
  }
  return s;
}

/** Registrable host, lowercased, `www.` and any path dropped. */
export function normalizeDomain(input?: string | null): string {
  let s = (input || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.split('/')[0].split('?')[0].split('#')[0];
  s = s.replace(/:\d+$/, '').replace(/^www\./, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : '';
}

/** A URL stripped of tracking params and trailing slash, for comparison. */
export function normalizeUrl(input?: string | null): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) {
      if (/^utm_|^gclid$|^fbclid$|^mc_cid$|^mc_eid$|^ref$|^source$/i.test(k)) u.searchParams.delete(k);
    }
    const qs = u.searchParams.toString();
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${path}${qs ? `?${qs}` : ''}`;
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
}

/**
 * The key that makes a repeat run update instead of duplicating (spec §12).
 *
 * An external id or application URL identifies one posting exactly, so it
 * wins. Falling back to company+title would merge two genuinely different
 * jobs at the same company, so that fallback stays narrow: company, track and
 * a normalized title.
 */
export function buildDedupeKey(input: {
  track: ResearchTrack;
  externalId?: string | null;
  applicationUrl?: string | null;
  companyName?: string | null;
  domain?: string | null;
  title?: string | null;
}): string {
  const t = input.track;
  if (input.externalId) return `${t}|ext:${input.externalId.trim().toLowerCase()}`;

  const url = normalizeUrl(input.applicationUrl);
  if (url) return `${t}|url:${url}`;

  const company = normalizeDomain(input.domain) || normalizeCompanyName(input.companyName);
  const title = (input.title || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `${t}|co:${company}|ti:${title}`;
}

/**
 * Candidates that look like an existing lead, so a reviewer sees the clash
 * before approving. Mirrors findDuplicates in lib/crm but works from a
 * candidate's fields.
 */
export function matchesExistingLead(
  candidate: Pick<SalesLeadCandidate, 'companyName' | 'domain' | 'website'>,
  leads: { id: string; companyName?: string; website?: string; contactEmail?: string }[],
): string[] {
  const name = normalizeCompanyName(candidate.companyName);
  const dom = normalizeDomain(candidate.domain || candidate.website);
  if (!name && !dom) return [];
  return leads
    .filter(l => {
      if (dom) {
        const ld = normalizeDomain(l.website) || normalizeDomain((l.contactEmail || '').split('@')[1]);
        if (ld && ld === dom) return true;
      }
      return !!name && normalizeCompanyName(l.companyName) === name;
    })
    .map(l => l.id);
}

// ── Validation ─────────────────────────────────────────────────────────────

export type ValidationResult =
  | { ok: true; candidate: ValidatedCandidate }
  | { ok: false; reason: string };

export type ValidatedCandidate = {
  track: ResearchTrack;
  companyName: string;
  title: string;
  intentLevel: IntentLevel;
  evidence: ResearchEvidence[];
  dedupeKey: string;
  fitScore: number;
  confidence: number;
  requestedServices: string[];
  territoryNote: string;
  status: CandidateStatus;
  statusReason: string | null;
  domain: string | null;
  website: string | null;
  address: string | null;
  workLocation: string | null;
  description: string | null;
  postedAt: string | null;
  deadline: string | null;
  applicationUrl: string | null;
  ownershipType: SalesLeadCandidate['ownershipType'];
  eligibilityFlags: string[];
  nextAction: string;
  rank: number;
};

/**
 * Turns one extracted record into a candidate, or rejects it with a reason.
 *
 * The URL allowlist is the important part: `allowedUrls` holds the URLs the
 * discovery step actually retrieved. A citation outside that set was invented
 * by the model, so the record is quarantined rather than stored — the same
 * guard the site-walk gap check uses for invented catalog codes.
 */
export function validateCandidate(
  raw: {
    track?: string;
    companyName?: string | null;
    title?: string | null;
    description?: string | null;
    intentLevel?: number | null;
    evidence?: Partial<ResearchEvidence>[] | null;
    domain?: string | null;
    website?: string | null;
    address?: string | null;
    workLocation?: string | null;
    postedAt?: string | null;
    deadline?: string | null;
    applicationUrl?: string | null;
    externalId?: string | null;
    ownershipType?: string | null;
    eligibilityFlags?: string[] | null;
    requestedServices?: string[] | null;
  },
  opts: {
    track: ResearchTrack;
    allowedUrls: Set<string>;
    territory?: TerritoryConfig;
    weights?: ScoreWeights;
    now?: Date;
  },
): ValidationResult {
  const now = opts.now ?? new Date();
  const companyName = (raw.companyName || '').trim();
  const title = (raw.title || '').trim();
  if (!companyName) return { ok: false, reason: 'No company name' };
  if (!title) return { ok: false, reason: 'No opportunity title' };

  // Evidence must exist, carry a real quote, and cite a URL we actually fetched.
  const incoming = Array.isArray(raw.evidence) ? raw.evidence : [];
  const evidence: ResearchEvidence[] = [];
  let invented = 0;
  for (const e of incoming) {
    const url = (e?.sourceUrl || '').trim();
    const quote = (e?.quote || '').trim();
    if (!url || !quote) continue;
    if (!opts.allowedUrls.has(normalizeUrl(url))) { invented++; continue; }
    evidence.push({
      quote: quote.slice(0, 500),
      sourceUrl: url,
      sourceType: (e!.sourceType as ResearchEvidence['sourceType']) || 'other',
      publishedAt: e!.publishedAt ?? null,
      checkedAt: e!.checkedAt || now.toISOString(),
      status: (e!.status as ResearchEvidence['status']) || 'unverified',
    });
  }
  if (!evidence.length) {
    return {
      ok: false,
      reason: invented
        ? `All ${invented} citation(s) pointed at pages this run never retrieved`
        : 'No usable evidence (needs a quote and a source URL)',
    };
  }

  const lvl = Number(raw.intentLevel);
  const intentLevel = ([1, 2, 3, 4, 5].includes(lvl) ? lvl : 1) as IntentLevel;

  const text = [title, raw.description, ...evidence.map(e => e.quote)].filter(Boolean).join(' ');
  const fit = assessServiceFit(text);
  const territory = assessTerritory({ text: raw.workLocation || raw.address }, opts.territory);
  const confidence = confidenceFrom(evidence);

  // Franchises are out of the local-business track only (spec §2).
  const ownershipType = (['independent', 'franchise', 'chain', 'unknown'].includes(String(raw.ownershipType))
    ? raw.ownershipType
    : 'unknown') as SalesLeadCandidate['ownershipType'];
  if (opts.track === 'local_business' && (ownershipType === 'franchise' || ownershipType === 'chain')) {
    return { ok: false, reason: `Excluded from the local-business track: ${ownershipType}` };
  }

  const expired = isExpired(raw.deadline, now);
  let status: CandidateStatus = 'new';
  let statusReason: string | null = null;
  if (expired === true) {
    status = 'expired';
    statusReason = `Deadline ${raw.deadline} has passed`;
  } else if (!territory.inTerritory) {
    status = 'rejected';
    statusReason = territory.reason;
  } else if (intentLevel < MIN_INTENT_TO_REVIEW) {
    status = 'rejected';
    statusReason = 'Intent level 1 — insufficient evidence of demand';
  } else if (invented) {
    // Some citations were real and some were not: keep it, but make a person
    // look before it reaches the pipeline.
    status = 'quarantined';
    statusReason = `${invented} citation(s) pointed at pages this run never retrieved`;
  }

  const services = (Array.isArray(raw.requestedServices) ? raw.requestedServices : [])
    .filter(s => SERVICE_LINES.includes(s));
  const requestedServices = services.length ? services : fit.services;

  const dedupeKey = buildDedupeKey({
    track: opts.track,
    externalId: raw.externalId,
    applicationUrl: raw.applicationUrl,
    companyName,
    domain: raw.domain,
    title,
  });

  const candidate: ValidatedCandidate = {
    track: opts.track,
    companyName,
    title,
    intentLevel,
    evidence,
    dedupeKey,
    fitScore: fit.score,
    confidence,
    requestedServices,
    territoryNote: territory.reason,
    status,
    statusReason,
    domain: normalizeDomain(raw.domain || raw.website) || null,
    website: (raw.website || '').trim() || null,
    address: (raw.address || '').trim() || null,
    workLocation: (raw.workLocation || '').trim() || null,
    description: (raw.description || '').trim().slice(0, 2000) || null,
    postedAt: raw.postedAt ?? null,
    deadline: raw.deadline ?? null,
    applicationUrl: (raw.applicationUrl || '').trim() || null,
    ownershipType,
    eligibilityFlags: (Array.isArray(raw.eligibilityFlags) ? raw.eligibilityFlags : [])
      .map(f => String(f).slice(0, 200)).slice(0, 10),
    nextAction: intentNextAction(intentLevel),
    rank: 0,
  };
  candidate.rank = rankCandidate(candidate, territory.score, opts.weights);
  return { ok: true, candidate };
}

/** Highest-ranked first, with a stable tie-break so ordering doesn't jitter. */
export function sortByRank<T extends { rank?: number; intentLevel: IntentLevel; dedupeKey: string }>(xs: T[]): T[] {
  return [...xs].sort((a, b) =>
    (b.rank ?? 0) - (a.rank ?? 0)
    || b.intentLevel - a.intentLevel
    || a.dedupeKey.localeCompare(b.dedupeKey));
}
