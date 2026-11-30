import 'server-only';
import type { EvidenceSourceType } from '@/lib/types';
import type { DiscoveryQuery, DiscoveryResult, DiscoverySource, InaccessibleSource, SourceDocument } from './types';

/**
 * General web discovery, in two deliberately separate steps:
 *
 *   1. A search provider is asked for candidate URLs. Its result rows —
 *      titles, snippets, ranking — are used to pick which pages to open and
 *      are then DISCARDED. Nothing from the result set is stored.
 *   2. Each chosen page is fetched from the publisher directly, and evidence
 *      quotes come from that page's own text.
 *
 * The split matters. Most search APIs' terms restrict caching or storing
 * their result data; they do not purport to govern the publisher's page, which
 * we retrieve ourselves under that site's terms and robots rules. Storing a
 * quote we read on the publisher's page is a different act from storing a
 * provider's SERP row, and only the former happens here.
 *
 * Robots rules are honored and authentication is never bypassed: a page that
 * is disallowed, paywalled or login-gated is reported as inaccessible so a
 * thin run is explainable rather than silently empty (spec §5, §7, §10).
 *
 * Provider is chosen with RESEARCH_SEARCH_PROVIDER; its key goes in
 * RESEARCH_SEARCH_API_KEY. Confirm the provider's current terms permit this
 * use before switching one on.
 */

type ProviderId = 'brave' | 'serper' | 'tavily';

const PROVIDERS: Record<ProviderId, {
  label: string;
  /** Returns candidate URLs only. Snippets are not retained. */
  search: (key: string, query: string, limit: number) => Promise<{ urls: string[]; requests: number }>;
}> = {
  brave: {
    label: 'Brave Search API',
    async search(key, query, limit) {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${Math.min(20, limit)}`;
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'X-Subscription-Token': key },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
      const body = await res.json() as { web?: { results?: { url?: string }[] } };
      return { urls: (body.web?.results || []).map(r => r.url || '').filter(Boolean), requests: 1 };
    },
  },
  serper: {
    label: 'Serper',
    async search(key, query, limit) {
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
        body: JSON.stringify({ q: query, num: Math.min(20, limit) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);
      const body = await res.json() as { organic?: { link?: string }[] };
      return { urls: (body.organic || []).map(r => r.link || '').filter(Boolean), requests: 1 };
    },
  },
  tavily: {
    label: 'Tavily',
    async search(key, query, limit) {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query, max_results: Math.min(20, limit) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
      const body = await res.json() as { results?: { url?: string }[] };
      return { urls: (body.results || []).map(r => r.url || '').filter(Boolean), requests: 1 };
    },
  },
};

/** Identifies the agent honestly, with no personal details. */
const UA = 'AaromachResearchAgent/1.0 (+https://aaromach.com; contact: via website)';

const FETCH_TIMEOUT_MS = 20_000;
const MAX_PAGE_BYTES = 1_500_000;
/** Enough page text for a quote and a date; not the whole document. */
const MAX_TEXT_CHARS = 12_000;

/** Hosts whose pages are gated — recorded as inaccessible, never scraped around. */
const GATED_HOSTS = [
  'linkedin.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com',
  'bidnetdirect.com', 'mitn.info', 'planhub.com', 'buildingconnected.com',
  'constructconnect.com', 'dodgeconstruction.com',
];

/** Sorts a URL into an evidence source type from its host and path. */
export function classifySourceType(url: string): EvidenceSourceType {
  let host = '';
  let path = '';
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase().replace(/^www\./, '');
    path = u.pathname.toLowerCase();
  } catch {
    return 'other';
  }
  if (/(^|\.)sam\.gov$/.test(host) || host.endsWith('.gov')) {
    return /plan|zoning|permit/.test(path) ? 'planning_record' : 'gov_api';
  }
  if (/partner|reseller|vendor|supplier|subcontract/.test(path)) return 'partner_page';
  if (/procure|purchasing|bids?|rfp|solicitation/.test(path)) return 'procurement_page';
  if (/career|job|hiring|employment|recruit/.test(path)) return 'careers_page';
  if (/bid|tender/.test(host)) return 'bid_portal';
  if (/news|press|blog|article/.test(path) || /news/.test(host)) return 'news';
  if (/grant|award/.test(path)) return 'grant_award';
  if (/directory|listing|yellowpages|yelp/.test(host)) return 'directory';
  if (GATED_HOSTS.some(h => host === h || host.endsWith(`.${h}`))) return 'job_board';
  return 'company_site';
}

/** Strips a fetched HTML document to readable text. */
export function htmlToText(html: string): string {
  let s = html;
  s = s.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
       .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  s = s.replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  return s.trim();
}

/** A date the page states, if one is plainly present. Never inferred. */
export function extractPublishedAt(html: string): string | null {
  const patterns = [
    /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)/i,
    /<meta[^>]+name=["'](?:date|pubdate|publish-date|DC\.date)["'][^>]+content=["']([^"']+)/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time[^>]+datetime=["']([^"']+)/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) {
      const t = new Date(m[1]);
      if (!Number.isNaN(t.getTime())) return t.toISOString();
    }
  }
  return null;
}

/** Minimal robots.txt check for our user-agent. Cached per host per run. */
async function robotsAllows(url: string, cache: Map<string, string | null>): Promise<boolean> {
  let origin = '';
  let path = '/';
  try {
    const u = new URL(url);
    origin = u.origin;
    path = u.pathname || '/';
  } catch {
    return false;
  }

  if (!cache.has(origin)) {
    try {
      const res = await fetch(`${origin}/robots.txt`, {
        headers: { 'user-agent': UA },
        signal: AbortSignal.timeout(10_000),
      });
      cache.set(origin, res.ok ? (await res.text()).slice(0, 100_000) : null);
    } catch {
      cache.set(origin, null);
    }
  }
  const txt = cache.get(origin);
  // No robots.txt, or unreachable: nothing disallows us.
  if (!txt) return true;

  // Collect Disallow rules from the groups that apply to us (* and our UA).
  const lines = txt.split('\n').map(l => l.replace(/#.*$/, '').trim()).filter(Boolean);
  let applies = false;
  const disallow: string[] = [];
  for (const line of lines) {
    const m = line.match(/^(user-agent|disallow|allow)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, rawField, rawValue] = m;
    const field = rawField.toLowerCase();
    const value = rawValue.trim();
    if (field === 'user-agent') {
      const ua = value.toLowerCase();
      applies = ua === '*' || UA.toLowerCase().startsWith(ua.split('/')[0]);
    } else if (applies && field === 'disallow' && value) {
      disallow.push(value);
    } else if (applies && field === 'allow' && value && path.startsWith(value)) {
      // An explicit Allow for this path wins over a broader Disallow.
      return true;
    }
  }
  return !disallow.some(d => d !== '/' ? path.startsWith(d) : path === '/' || path.startsWith('/'));
}

export class WebSearchSource implements DiscoverySource {
  readonly id = 'web_search';

  get label(): string {
    const p = this.provider();
    return p ? `Web search (${PROVIDERS[p].label})` : 'Web search';
  }

  private provider(): ProviderId | null {
    const raw = (process.env.RESEARCH_SEARCH_PROVIDER || '').toLowerCase().trim();
    return (raw in PROVIDERS ? raw : null) as ProviderId | null;
  }

  private key(): string | undefined {
    return process.env.RESEARCH_SEARCH_API_KEY;
  }

  isConfigured(): boolean {
    return !!this.provider() && !!this.key();
  }

  unconfiguredReason(): string {
    if (!this.provider()) {
      return `RESEARCH_SEARCH_PROVIDER is not set to one of: ${Object.keys(PROVIDERS).join(', ')}`;
    }
    return 'RESEARCH_SEARCH_API_KEY is not set';
  }

  async discover(q: DiscoveryQuery): Promise<DiscoveryResult> {
    const provider = this.provider();
    const key = this.key();
    if (!provider || !key) {
      return { documents: [], inaccessible: [{ source: this.id, reason: this.unconfiguredReason() }], requestCount: 0 };
    }

    const inaccessible: InaccessibleSource[] = [];
    let requestCount = 0;

    // Step 1 — candidate URLs. Provider rows are not retained past this loop.
    const seen = new Set<string>();
    const candidates: string[] = [];
    for (const query of q.queries) {
      if (candidates.length >= q.limit * 3) break;
      try {
        const { urls, requests } = await PROVIDERS[provider].search(key, query, 20);
        requestCount += requests;
        for (const u of urls) {
          const norm = u.split('#')[0];
          if (!seen.has(norm)) { seen.add(norm); candidates.push(norm); }
        }
      } catch (e) {
        inaccessible.push({ source: `${this.id}:${provider}`, reason: `"${query}" failed: ${(e as Error).message}` });
      }
    }

    // Step 2 — fetch the publisher pages themselves.
    const documents: SourceDocument[] = [];
    const robotsCache = new Map<string, string | null>();
    for (const url of candidates) {
      if (documents.length >= q.limit) break;

      let host = '';
      try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { continue; }

      if (GATED_HOSTS.some(h => host === h || host.endsWith(`.${h}`))) {
        inaccessible.push({ source: host, reason: 'Listing is behind a login or anti-bot gate — not retrieved' });
        continue;
      }
      if (!(await robotsAllows(url, robotsCache))) {
        inaccessible.push({ source: host, reason: 'Disallowed by robots.txt — not retrieved' });
        continue;
      }

      try {
        const res = await fetch(url, {
          headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
          redirect: 'follow',
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (res.status === 401 || res.status === 403) {
          inaccessible.push({ source: host, reason: `HTTP ${res.status} — authentication required, not bypassed` });
          continue;
        }
        if (!res.ok) {
          inaccessible.push({ source: host, reason: `HTTP ${res.status}` });
          continue;
        }
        const ctype = res.headers.get('content-type') || '';
        if (!/text\/html|application\/xhtml|text\/plain/.test(ctype)) {
          inaccessible.push({ source: host, reason: `Unsupported content type ${ctype.split(';')[0] || 'unknown'}` });
          continue;
        }

        const raw = (await res.text()).slice(0, MAX_PAGE_BYTES);
        const text = htmlToText(raw);
        if (text.length < 200) {
          inaccessible.push({ source: host, reason: 'Page carried no readable text (likely script-rendered)' });
          continue;
        }

        // The final URL after redirects is the publisher URL we cite.
        const finalUrl = res.url || url;
        const titleMatch = raw.match(/<title[^>]*>([^<]{1,300})<\/title>/i);
        documents.push({
          url: finalUrl,
          title: (titleMatch?.[1] || host).trim(),
          text: text.slice(0, MAX_TEXT_CHARS),
          sourceType: classifySourceType(finalUrl),
          publishedAt: extractPublishedAt(raw),
          externalId: null,
          deadline: null,
          source: this.id,
        });
      } catch (e) {
        const msg = (e as Error).name === 'TimeoutError' ? 'Timed out' : (e as Error).message;
        inaccessible.push({ source: host, reason: msg });
      }
    }

    return { documents, inaccessible, requestCount };
  }
}
