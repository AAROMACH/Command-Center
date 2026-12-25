import { DEFAULT_PAYMENT_TERMS } from './quote-deposit';

/**
 * Turning a client intake request into a client.
 *
 * Clients are `users` records with the client role: that is what the client
 * list, the pickers, quotes, invoices and the portal all read. Converting used
 * to write to a separate `clients` collection that nothing reads, so the
 * office was told it worked and the client never appeared anywhere.
 */
type Intake = Record<string, any>;
type ClientLike = { id: string; roles?: string[]; role?: string; email?: string; clientCompany?: string; name?: string };

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
const isClientRecord = (u: ClientLike) => (u.roles || []).includes('client') || norm(u.role) === 'client';

/** The client record for an intake: the same fields "New client" saves. */
export function clientFromIntake(raw: Intake, requestId: string, now: string) {
  const company = String(raw.companyName || '').trim();
  const contact = String(raw.primaryContactName || '').trim() || company;
  const email = String(raw.email || '').trim();
  return {
    name: contact,
    clientCompany: company || contact,
    email,
    phone: String(raw.phoneNumber || '').trim(),
    roles: ['client'],
    role: 'client',
    accountStatus: 'active' as const,
    billingDetails: { contactName: contact, email, terms: DEFAULT_PAYMENT_TERMS },
    skills: [] as string[],
    availability: {},
    workPreferences: { preferredRadius: 0, maxTravelDistance: 0, preferredJobTypes: [] as string[], availabilityOverride: false },
    currentWorkload: 0,
    currentLocation: '',
    avatarUrl: '',
    sourceClientRequestId: requestId,
    createdAt: now,
  };
}

/** The client this intake already is, by email first, then company name. */
export function existingClientForIntake<T extends ClientLike>(raw: Intake, users: readonly T[]): T | null {
  const clients = users.filter(isClientRecord);
  const email = norm(raw.email);
  const company = norm(raw.companyName);
  return (email && clients.find(c => norm(c.email) === email))
    || (company && clients.find(c => norm(c.clientCompany) === company))
    || null;
}
