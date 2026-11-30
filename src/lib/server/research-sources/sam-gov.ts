import 'server-only';
import type { DiscoveryQuery, DiscoveryResult, DiscoverySource, SourceDocument } from './types';

/**
 * SAM.gov Contract Opportunities — federal solicitations.
 *
 * A public API built for programmatic access: one free api.data.gov key,
 * passed as `api_key`. This is the clean half of the agent's discovery, with
 * no scraping and no search-provider terms to work around.
 *
 *   GET https://api.sam.gov/opportunities/v2/search
 *       ?api_key=…&postedFrom=MM/DD/YYYY&postedTo=MM/DD/YYYY&limit=…&offset=…
 *
 * NAICS codes below cover the low-voltage / IT field work Aaromach sells.
 * Confirm the current code list and the `ptype` values against the official
 * parameter table before relying on the filters:
 *   https://open.gsa.gov/api/get-opportunities-public-api/
 */

const ENDPOINT = 'https://api.sam.gov/opportunities/v2/search';

/** NAICS codes matching the work we actually do. */
export const SAM_NAICS = [
  '238210', // Electrical Contractors and Other Wiring Installation Contractors
  '517311', // Wired Telecommunications Carriers
  '541512', // Computer Systems Design Services
  '561621', // Security Systems Services (except Locksmiths)
  '238290', // Other Building Equipment Contractors
];

/** Solicitation notice types worth bidding: presolicitation, combined, sources sought. */
const PTYPES = ['p', 'o', 'r'];

const MM_DD_YYYY = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`;
};

type SamNotice = {
  noticeId?: string;
  title?: string;
  solicitationNumber?: string;
  fullParentPathName?: string;
  postedDate?: string;
  type?: string;
  naicsCode?: string;
  classificationCode?: string;
  description?: string;
  organizationType?: string;
  uiLink?: string;
  responseDeadLine?: string;
  placeOfPerformance?: {
    city?: { name?: string };
    state?: { code?: string; name?: string };
    zip?: string;
  };
  pointOfContact?: { fullName?: string; title?: string; email?: string; phone?: string }[];
  officeAddress?: { city?: string; state?: string; zipcode?: string };
};

export class SamGovSource implements DiscoverySource {
  readonly id = 'sam_gov';
  readonly label = 'SAM.gov Contract Opportunities';

  private key(): string | undefined {
    return process.env.SAM_GOV_API_KEY;
  }

  isConfigured(): boolean {
    return !!this.key();
  }

  unconfiguredReason(): string {
    return 'SAM_GOV_API_KEY is not set — get a free key at https://sam.gov (api.data.gov)';
  }

  async discover(q: DiscoveryQuery): Promise<DiscoveryResult> {
    const key = this.key();
    if (!key) {
      return { documents: [], inaccessible: [{ source: this.id, reason: this.unconfiguredReason() }], requestCount: 0 };
    }

    const documents: SourceDocument[] = [];
    const inaccessible: { source: string; reason: string }[] = [];
    let requestCount = 0;

    // One request per NAICS code: the API takes a single code per call.
    for (const naics of SAM_NAICS) {
      if (documents.length >= q.limit) break;
      const params = new URLSearchParams({
        api_key: key,
        postedFrom: MM_DD_YYYY(q.postedSince),
        postedTo: MM_DD_YYYY(new Date()),
        limit: String(Math.min(100, q.limit)),
        offset: '0',
        ncode: naics,
        ptype: PTYPES.join(','),
      });

      let res: Response;
      try {
        requestCount++;
        res = await fetch(`${ENDPOINT}?${params}`, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        });
      } catch (e) {
        inaccessible.push({ source: `${this.id}:${naics}`, reason: `Request failed: ${(e as Error).message}` });
        continue;
      }

      if (!res.ok) {
        // A bad key or an exhausted quota must be visible, not look like "no results".
        inaccessible.push({
          source: `${this.id}:${naics}`,
          reason: `HTTP ${res.status}${res.status === 401 || res.status === 403 ? ' — check SAM_GOV_API_KEY' : ''}`,
        });
        continue;
      }

      let body: { opportunitiesData?: SamNotice[]; totalRecords?: number };
      try {
        body = await res.json();
      } catch {
        inaccessible.push({ source: `${this.id}:${naics}`, reason: 'Response was not JSON' });
        continue;
      }

      for (const n of body.opportunitiesData || []) {
        if (documents.length >= q.limit) break;
        const url = n.uiLink || (n.noticeId ? `https://sam.gov/opp/${n.noticeId}/view` : '');
        if (!url) continue;

        const pop = n.placeOfPerformance;
        const where = [pop?.city?.name, pop?.state?.code || pop?.state?.name, pop?.zip]
          .filter(Boolean).join(', ');
        const contacts = (n.pointOfContact || [])
          .map(c => [c.fullName, c.title, c.email, c.phone].filter(Boolean).join(' · '))
          .filter(Boolean);

        // The retrieved record, as text the extraction step may quote from.
        const text = [
          `Title: ${n.title || ''}`,
          n.solicitationNumber ? `Solicitation: ${n.solicitationNumber}` : '',
          n.fullParentPathName ? `Agency: ${n.fullParentPathName}` : '',
          n.type ? `Notice type: ${n.type}` : '',
          n.naicsCode ? `NAICS: ${n.naicsCode}` : '',
          where ? `Place of performance: ${where}` : '',
          n.responseDeadLine ? `Response deadline: ${n.responseDeadLine}` : '',
          contacts.length ? `Contacts: ${contacts.join(' | ')}` : '',
          '',
          (n.description || '').slice(0, 6000),
        ].filter(x => x !== '').join('\n');

        documents.push({
          url,
          title: n.title || n.solicitationNumber || 'SAM.gov notice',
          text,
          sourceType: 'gov_api',
          publishedAt: n.postedDate || null,
          externalId: n.noticeId || n.solicitationNumber || null,
          deadline: n.responseDeadLine || null,
          source: this.id,
        });
      }
    }

    return { documents, inaccessible, requestCount };
  }
}
