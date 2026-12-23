/** Explicit inactive/pending/denied blocks. Missing status is a legacy account,
 * not an implicit deactivation; role/permission checks still apply separately. */
export function isAccountEnabled(user: { accountStatus?: string; approvalStatus?: string } | null | undefined): boolean {
  return !!user && user.accountStatus !== 'inactive' &&
    user.approvalStatus !== 'pending' && user.approvalStatus !== 'denied';
}
