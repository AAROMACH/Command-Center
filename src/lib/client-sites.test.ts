import test from 'node:test';
import assert from 'node:assert/strict';
import { addressKey, buildClientSites, findClientSite, sameAddress } from './client-sites';
import type { Site } from './types';

const site = (id: string, location: string, extra: Partial<Site> = {}) =>
  ({ id, name: id, location, clientName: 'Acme', status: 'active', createdAt: '', ...extra }) as Site;

test('approved sites, older account sites and job addresses make one list', () => {
  const list = buildClientSites({
    sites: [site('SITE-1', '1200 Dublin Rd, Columbus, OH', { managerName: 'Sam' })],
    managedSites: [{ id: 'old-1', name: 'Annex', location: '9 Elm St, Dayton, OH' }],
    jobs: [{ id: 'WO-1', location: '1200 Dublin Rd., Columbus, OH, USA' }, { id: 'WO-2', location: '5 Oak Ave, Akron, OH' }, { id: 'WO-3', location: '5 Oak Ave, Akron, OH' }],
  });
  assert.deepEqual(list.map(s => s.id), ['SITE-1', 'old-1', 'at-5-oak-ave-akron-oh']);
  assert.equal(list[0].managerName, 'Sam');
  assert.equal(list[2].name, '5 Oak Ave');
});

test('every site on the list can be opened, and older job links still work', () => {
  const jobs = [{ id: 'WO-2', location: '5 Oak Ave, Akron, OH' }];
  const list = buildClientSites({ sites: [site('SITE-1', '1 A St')], jobs });
  for (const s of list) assert.equal(findClientSite(list, jobs, s.id), s);
  assert.equal(findClientSite(list, jobs, 'wo-WO-2')?.location, '5 Oak Ave, Akron, OH');
  assert.equal(findClientSite(list, jobs, 'SITE-of-someone-else'), null);
});

test('a retired site is hidden and records without an address never crash or match', () => {
  const jobs = [{ id: 'WO-1', location: '1 A St' }, { id: 'WO-2', location: undefined as unknown as string }];
  assert.deepEqual(buildClientSites({ sites: [site('SITE-1', '1 A St', { status: 'inactive' })], jobs }), []);
  assert.equal(addressKey(undefined), '');
  assert.equal(sameAddress('', ''), false);
});
