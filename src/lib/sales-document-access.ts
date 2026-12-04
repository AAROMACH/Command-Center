import { isAdmin, isSales, isSuperAdmin, type RoleLike } from './permissions';
import type { Technician } from './types';

export function salesOwnDocumentsOnly(user: RoleLike | null | undefined): boolean {
  return isSales(user) && !isSuperAdmin(user);
}

export function withinSalesDocumentScope(user: RoleLike, uid: string, createdBy: unknown, assignedTo?: unknown): boolean {
  return !salesOwnDocumentsOnly(user) || createdBy === uid || assignedTo === uid;
}

export function canReviewInvoices(user: (RoleLike & { accountStatus?: string; status?: string; approvalStatus?: string }) | null | undefined): boolean {
  return !!user && (isAdmin(user) || isSales(user))
    && user.accountStatus !== 'inactive' && user.status !== 'inactive'
    && user.approvalStatus !== 'pending' && user.approvalStatus !== 'denied';
}

export function canSendInvoiceReviewTo(sender: Technician | null, recipient: Technician | undefined, recipientId: string): boolean {
  if (!sender || !canReviewInvoices(recipient)) return false;
  if (isAdmin(sender)) return true;
  if (sender.messagingBlockedClientIds?.includes(recipientId)) return false;
  const allowed = sender.messagingAllowedRoles || 'all';
  return allowed === 'all' || (allowed === 'admins' && isAdmin(recipient));
}
