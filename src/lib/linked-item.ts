/**
 * Whether a link's item can be opened yet.
 *
 * Kept out of the hook (hooks/use-linked-item) and free of React so the rule
 * itself can be tested: every case below is one that went wrong in practice.
 */

export type LinkedItemDecision =
  /** Rows have not loaded yet — ask again when they do. */
  | 'wait'
  /** Open it. */
  | 'open'
  /** In the address but not in the list: deleted, or not ours to see. */
  | 'missing'
  /** Nothing asked for, or this id has already been handled. */
  | 'nothing';

export function linkedItemDecision({ id, hasRows, found, handled }: {
  /** The id in the address, or null. */
  id: string | null;
  /** Whether the list has loaded any rows at all. */
  hasRows: boolean;
  /** Whether the id matches one of them. */
  found: boolean;
  /** The id already acted on, so a snapshot cannot reopen it. */
  handled: string | null;
}): LinkedItemDecision {
  if (!id) return 'nothing';
  // Only the SAME id is skipped. Keyed on a one-shot flag instead, a second
  // notification did nothing at all: the bell pushes a new address while the
  // page stays mounted, so alert about A, close it, alert about B, silence.
  if (handled === id) return 'nothing';
  // A list subscribed to Firestore has no rows on its first render. Calling
  // that "missing" would clear the link before it could ever work.
  if (!hasRows) return 'wait';
  return found ? 'open' : 'missing';
}
