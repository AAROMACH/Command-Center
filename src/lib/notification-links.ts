/**
 * Where a notification opens, by portal and related entity. Used by the bell
 * and by phone push notifications (lib/server/push.ts), so a tap lands on the
 * same page either way.
 */
export type LinkPortal = 'admin' | 'tech' | 'client' | 'sales';

/**
 * The query parameter each list page opens an item from, so a link and the
 * page that receives it cannot disagree about the name. Pages read these
 * through hooks/use-linked-item.
 */
export const OPEN_PARAM = {
  request: 'request',
  lead: 'lead',
  weeklyLog: 'log',
  quote: 'quote',
  invoice: 'invoice',
  project: 'project',
} as const;

const q = (param: string, id: string) => `?${param}=${encodeURIComponent(id)}`;

export function entityHref(portal: LinkPortal, type?: string, id?: string): string {
  if (!type || !id) return '';
  // Where a page shows one entity it gets its own route; where it shows a
  // list, the id rides along so the page can open that row. A link that
  // dropped the id left you to find the thing you were notified about.
  if (type === 'project') return portal === 'tech' ? `/tech/projects/${id}` : portal === 'client' ? `/client/projects${q(OPEN_PARAM.project, id)}` : portal === 'admin' ? `/admin/projects/${id}` : '';
  if (type === 'assignment') return portal === 'tech' ? `/tech/assignments/${id}` : portal === 'admin' ? `/admin/assignments/${id}` : '';
  if (type === 'request') return portal === 'admin' ? `/admin/requests${q(OPEN_PARAM.request, id)}` : portal === 'client' ? `/client/tickets${q(OPEN_PARAM.request, id)}` : '';
  if (type === 'lead') return portal === 'sales' ? `/sales/pipeline${q(OPEN_PARAM.lead, id)}` : portal === 'admin' ? `/admin/crm${q(OPEN_PARAM.lead, id)}` : '';
  if (type === 'weeklyLog') return portal === 'tech' ? `/tech/logs${q(OPEN_PARAM.weeklyLog, id)}` : portal === 'admin' ? `/admin/payroll/audit${q(OPEN_PARAM.weeklyLog, id)}` : '';
  // id is "dm:<sender uid>" or "project:<project id>" — opens that conversation.
  if (type === 'message') {
    if (portal === 'sales') return '';
    const [kind, ref] = id.split(':');
    // Older alerts saved the bare message id: ?msg= makes the page look it up.
    const q = ref && (kind === 'dm' || kind === 'project') ? `?${kind}=${encodeURIComponent(ref)}`
      : !ref && kind ? `?msg=${encodeURIComponent(kind)}` : '';
    return `/${portal}/messaging${q}`;
  }
  if (type === 'quote') return portal === 'tech' ? `/tech/approvals${q(OPEN_PARAM.quote, id)}` : portal === 'sales' ? `/sales/quotes${q(OPEN_PARAM.quote, id)}` : portal === 'admin' ? `/admin/quotes${q(OPEN_PARAM.quote, id)}` : '';
  // The invoice tab, and the invoice on it.
  if (type === 'invoice') return portal === 'admin' ? `/admin/quotes?tab=invoices&${OPEN_PARAM.invoice}=${encodeURIComponent(id)}` : '';
  if (type === 'user') return portal === 'admin' ? `/admin/directory/${id}` : '';
  return '';
}
