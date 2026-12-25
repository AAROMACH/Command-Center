import type { RefObject } from "react"

/**
 * With two dialogs open, pressing a button in the top one also closed the one
 * behind it: Radix decides what was "outside" only after the click finishes, and
 * by then the top dialog is gone. A click that landed in another dialog, or on
 * another dialog's backdrop, is never meant for this one.
 */
export function landedOnAnotherDialog(e: { detail?: { originalEvent?: Event }; target: EventTarget | null }, ownBackdrop: RefObject<HTMLElement | null>): boolean {
  const target = e.detail?.originalEvent?.target ?? e.target
  if (!(target instanceof Element) || target === ownBackdrop.current) return false
  return !!target.closest("[role=dialog], [role=alertdialog], [data-dialog-backdrop]")
}
