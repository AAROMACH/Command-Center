import type { Site, Technician, WorkOrder } from './types';

/**
 * A client's sites, one list for every client screen (Sites, a site's page and
 * the request form's saved-site picker). Three sources, best first:
 *  - `sites`: approved sites, where every new site is saved;
 *  - the account's own `managedSites`: older accounts only, never written now;
 *  - addresses we've already sent someone to, with no saved site.
 * One entry per address, however many jobs were done there.
 */
export type ClientSite = {
  id: string;
  name: string;
  location: string;
  managerName?: string;
  managerPhone?: string;
};

type JobAt = Pick<WorkOrder, 'id' | 'location'>;

/** "1200 Dublin Rd., Columbus, OH, USA" and "1200 dublin rd columbus oh" are one place. */
export function addressKey(address: string | null | undefined): string {
  return (address || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (usa|united states)$/, '');
}

const jobSiteId = (address: string) => `at-${addressKey(address).replace(/ /g, '-')}`;

export function buildClientSites({ sites = [], managedSites = [], jobs = [] }: {
  sites?: Site[];
  managedSites?: Technician['managedSites'];
  jobs?: JobAt[];
}): ClientSite[] {
  const out: ClientSite[] = [];
  const seen = new Set<string>();
  const add = (site: ClientSite, hidden = false) => {
    const key = addressKey(site.location) || site.id;
    if (seen.has(key)) return;
    seen.add(key);
    if (!hidden) out.push(site);
  };
  for (const s of sites) {
    // A retired site stays off the list, and its old jobs don't bring it back.
    add({ id: s.id, name: s.name || s.location || 'Site', location: s.location || '', managerName: s.managerName, managerPhone: s.managerPhone }, s.status === 'inactive');
  }
  for (const s of managedSites || []) add({ id: s.id, name: s.name || s.location || 'Site', location: s.location || '' });
  for (const j of jobs) {
    if (addressKey(j.location)) add({ id: jobSiteId(j.location), name: j.location.split(',')[0].trim(), location: j.location });
  }
  return out;
}

/** The site a /client/sites/[id] link means. Older links used the job's id. */
export function findClientSite(list: ClientSite[], jobs: JobAt[], id: string): ClientSite | null {
  const direct = list.find(s => s.id === id);
  if (direct) return direct;
  const job = id.startsWith('wo-') ? jobs.find(j => `wo-${j.id}` === id) : undefined;
  return job ? list.find(s => sameAddress(s.location, job.location)) || null : null;
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = addressKey(a);
  return !!key && key === addressKey(b);
}
