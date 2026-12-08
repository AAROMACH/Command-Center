'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { Pager } from '@/components/list-pager';
import { linkedItemDecision } from '@/lib/linked-item';

/**
 * Open the item a link pointed at.
 *
 * A notification about one invoice used to land on the invoice list, and a
 * message about one request on the request list — the thing you were told
 * about was somewhere on the page, and finding it was your problem. The id
 * was known when the link was built (lib/notification-links) and thrown away
 * in the address.
 *
 * Lists load their rows from a Firestore subscription, so the item is not
 * there on the first render. This waits for the rows, opens the match once,
 * and then leaves the page alone: a list that re-opened the item on every
 * snapshot would fight whoever had just closed it.
 */

/** Put the open item in the address, or take it out, without a navigation. */
export function setLinkParam(param: string, id: string | null): void {
    try {
        const url = new URL(window.location.href);
        if (id) url.searchParams.set(param, id); else url.searchParams.delete(param);
        // replaceState, not push: closing a dialog should not need a second
        // Back press, and the page itself has not changed.
        window.history.replaceState(window.history.state, '', url.toString());
    } catch { /* a read-only address is not worth failing a render over */ }
}

export function useLinkedItem<T>({ param, items, find, onOpen, onMissing }: {
    /** Query parameter holding the id, e.g. 'invoice' for ?invoice=abc. */
    param: string;
    /** The loaded rows. Nothing happens while this is empty. */
    items: T[];
    /** Defaults to matching `item.id`. */
    find?: (items: T[], id: string) => T | undefined;
    onOpen: (item: T) => void;
    /** Called when the id is in the address but no row matches it. */
    onMissing?: (id: string) => void;
}): void {
    /**
     * Read through useSearchParams, not window.location, so a second
     * notification works. The bell navigates with router.push, so clicking an
     * alert about another invoice while already on the invoice list changes
     * only the query — a one-shot effect would have fired on the first one and
     * ignored every alert after it.
     */
    const id = useSearchParams()?.get(param) ?? null;
    const handled = useRef<string | null>(null);
    // Held in a ref so a new inline callback each render can't re-trigger the
    // effect — only a new id or the arrival of rows should.
    const handlers = useRef({ find, onOpen, onMissing });
    handlers.current = { find, onOpen, onMissing };

    useEffect(() => {
        const { find: f, onOpen: open, onMissing: missing } = handlers.current;
        const item = id
            ? (f ? f(items, id) : items.find(i => (i as { id?: string })?.id === id))
            : undefined;
        const decision = linkedItemDecision({
            id, hasRows: items.length > 0, found: !!item, handled: handled.current,
        });
        if (decision === 'nothing' || decision === 'wait') return;
        handled.current = id;
        if (decision === 'open') { open(item as T); return; }
        // Deleted, or not visible to this user. Drop it from the address so a
        // refresh doesn't keep trying, and let the page say so if it wants to.
        setLinkParam(param, null);
        missing?.(id!);
    }, [id, items, param]);
}

/**
 * Bring a row into view in a list that has no dialog to open.
 *
 * Some lists show everything inline — the client's tickets and projects —
 * so "open the item" means put it on screen and say which one it is. The row
 * may be on another page of the list, so the pager is moved first.
 *
 * Returns the id to mark as highlighted. It clears itself, because a row that
 * stayed highlighted would still be shouting an hour later.
 */
export function useRevealRow<T>({ id, rows, pager, idOf = (r: T) => (r as { id?: string })?.id }: {
    /** The row to reveal, or null for none. */
    id: string | null;
    /** Every row in this list, in display order — not just the current page. */
    rows: T[];
    /** Omit for a list that shows every row at once. */
    pager?: Pager<T>;
    idOf?: (row: T) => string | undefined;
}): string | null {
    const [highlighted, setHighlighted] = useState<string | null>(null);
    const handled = useRef<string | null>(null);
    const rowsRef = useRef({ rows, idOf, pager });
    rowsRef.current = { rows, idOf, pager };

    useEffect(() => {
        if (!id || handled.current === id) return;
        const { rows: list, idOf: key, pager: p } = rowsRef.current;
        const index = list.findIndex(r => key(r) === id);
        if (index < 0) return; // not in this list — another tab's list may hold it
        handled.current = id;
        if (p) p.setPage(Math.floor(index / p.size));
        setHighlighted(id);
        // After the page change has rendered. Two frames, because the first
        // only commits the new page's rows.
        const raf = requestAnimationFrame(() => requestAnimationFrame(() => {
            document.querySelector(`[data-reveal="${CSS.escape(id)}"]`)
                ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }));
        const done = setTimeout(() => setHighlighted(null), 2600);
        return () => { cancelAnimationFrame(raf); clearTimeout(done); };
    }, [id, rows.length]);

    return highlighted;
}
