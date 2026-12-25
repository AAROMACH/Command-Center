/**
 * Where a notification opens, by portal and related entity. Used by the bell
 * and by phone push notifications (lib/server/push.ts), so a tap lands on the
 * same page either way.
 */
export type LinkPortal = 'admin' | 'tech' | 'client' | 'sales';

export function entityHref(portal: LinkPortal, type?: string, id?: string): string {
  if (!type || !id) return '';
  const target = encodeURIComponent(id);
  if (type === 'project') return portal === 'tech' ? `/tech/projects/${target}` : portal === 'client' ? `/client/projects?project=${target}` : portal === 'admin' ? `/admin/projects/${target}` : '';
  if (type === 'assignment') return portal === 'tech' ? `/tech/assignments/${target}` : portal === 'admin' ? `/admin/assignments/${target}` : '';
  if (type === 'request') return portal === 'admin' ? `/admin/requests?request=${target}` : portal === 'client' ? `/client/tickets?request=${target}` : '';
  if (type === 'lead') return portal === 'sales' ? `/sales/pipeline?lead=${target}` : portal === 'admin' ? `/admin/crm?lead=${target}` : '';
  if (type === 'weeklyLog') return portal === 'tech' ? `/tech/logs?log=${target}` : portal === 'admin' ? `/admin/payroll/audit?log=${target}` : '';
  // id is "dm:<sender uid>" or "project:<project id>" — opens that conversation.
  if (type === 'message') {
    if (portal === 'sales') return '';
    const [kind, ref] = id.split(':');
    // Older alerts saved the bare message id: ?msg= makes the page look it up.
    const q = ref && (kind === 'dm' || kind === 'project') ? `?${kind}=${encodeURIComponent(ref)}`
      : !ref && kind ? `?msg=${encodeURIComponent(kind)}` : '';
    return `/${portal}/messaging${q}`;
  }
  if (type === 'quote') return portal === 'tech' ? `/tech/approvals?quote=${target}` : portal === 'sales' ? `/sales/quotes?quote=${target}` : portal === 'admin' ? `/admin/quotes?quote=${target}` : `/client/quotes?quote=${target}`;
  if (type === 'invoice') return portal === 'admin' ? `/admin/quotes?tab=invoices&invoice=${target}` : portal === 'client' ? `/client/financials?invoice=${target}` : portal === 'sales' ? `/sales/quotes?tab=invoices&invoice=${target}` : '';
  if (type === 'user') return portal === 'admin' ? `/admin/directory/${target}` : '';
  return '';
}

/** A deep link may resolve only to an exact ID in the page's scoped records. */
export function resolveRecordLink<T extends { id: string }>(id: string, records: readonly T[], ready: boolean):
  { status: 'waiting' | 'unavailable' } | { status: 'found'; record: T } {
  if (!ready) return { status: 'waiting' };
  const record = records.find(r => r.id === id);
  return record ? { status: 'found', record } : { status: 'unavailable' };
}
