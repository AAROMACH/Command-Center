import type { ClientContact } from './types';

/**
 * Picking the site contact for a job — who the tech asks for at the building.
 *
 * The numbers come from the client's own contact list (`users/{clientId}/
 * contacts`, Admin → Clients → [id] → Contacts), which already carries a
 * `contactType` of `site`, `emergency`, `store_manager` and so on, an
 * `isPrimary` flag, and an optional `siteId` pinning a person to one location.
 * Everything needed to offer the right person is therefore already stored; it
 * had simply never been read when creating a job.
 *
 * lib/client-contacts ranks the same records by EMAIL, for sending invoices
 * and quotes. This ranks them by PHONE, for someone standing at a door. The
 * orders differ on purpose: accounts payable is the right invoice recipient
 * and the wrong person to call from a loading dock.
 */

/** Digits only, last 10 — so (313) 555-0142 and 3135550142 compare equal. */
export function normalizePhone(phone?: string | null): string {
  return (phone || '').replace(/\D/g, '').slice(-10);
}

/** "(313) 555-0142" from 10 digits; anything else is returned unchanged. */
export function formatPhone(phone?: string | null): string {
  const d = normalizePhone(phone);
  if (d.length !== 10) return (phone || '').trim();
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export const CONTACT_TYPE_LABEL: Record<ClientContact['contactType'], string> = {
  main: 'Main',
  billing: 'Billing',
  site: 'Site',
  emergency: 'Emergency',
  decision_maker: 'Decision maker',
  accounts_payable: 'Accounts payable',
  store_manager: 'Store manager',
  regional_manager: 'Regional manager',
};

/** Who is most likely to be at the building and able to let a tech in. */
const PHONE_RANK: ClientContact['contactType'][] = [
  'site', 'store_manager', 'main', 'emergency',
  'regional_manager', 'decision_maker', 'billing', 'accounts_payable',
];

export type SiteContactChoice = {
  id: string;
  name: string;
  phone: string;
  /** Label shown beside the name so a dispatcher picks the right person. */
  role: string;
  isPrimary: boolean;
  /** True when this person is pinned to the site the job is at. */
  atThisSite: boolean;
};

const hasPhone = (c: ClientContact) => normalizePhone(c.phone).length === 10;

/**
 * The client's contacts worth offering for a job, best first.
 *
 * A contact with no usable phone is left out entirely rather than listed and
 * picked by mistake: a site contact who cannot be called is not a site
 * contact. Ordering puts anyone pinned to this job's site first, then by how
 * likely the role is to answer a door, then primaries, then by name.
 */
export function siteContactChoices(
  contacts: ClientContact[],
  opts: { siteId?: string | null } = {},
): SiteContactChoice[] {
  const site = String(opts.siteId || '');

  // 0 = pinned to this site, 1 = client-wide, 2 = pinned to a different site.
  const siteRank = (c: ClientContact) => {
    const own = String(c.siteId || '');
    if (!own || !site) return 1;
    return own === site ? 0 : 2;
  };

  return contacts
    .filter(hasPhone)
    .map(c => ({
      id: c.id,
      name: c.name || '',
      phone: formatPhone(c.phone),
      role: CONTACT_TYPE_LABEL[c.contactType] || 'Other',
      isPrimary: !!c.isPrimary,
      atThisSite: !!site && String(c.siteId || '') === site,
      _site: siteRank(c),
      _role: PHONE_RANK.indexOf(c.contactType) === -1 ? PHONE_RANK.length : PHONE_RANK.indexOf(c.contactType),
    }))
    .sort((a, b) =>
      a._site - b._site
      || a._role - b._role
      || Number(b.isPrimary) - Number(a.isPrimary)
      || a.name.localeCompare(b.name))
    .map(({ _site, _role, ...rest }) => rest);
}

/**
 * The stored contact matching what is already on the form — so a number that
 * came off an email screenshot is recognised as someone on record rather than
 * looking like a stranger. Phone wins over name: the digits are the identity.
 */
export function matchStoredContact(
  choices: SiteContactChoice[],
  current: { name?: string | null; phone?: string | null },
): SiteContactChoice | null {
  const phone = normalizePhone(current.phone);
  if (phone.length === 10) {
    const byPhone = choices.find(c => normalizePhone(c.phone) === phone);
    if (byPhone) return byPhone;
  }
  const name = (current.name || '').trim().toLowerCase();
  if (!name) return null;
  return choices.find(c => c.name.trim().toLowerCase() === name) ?? null;
}
