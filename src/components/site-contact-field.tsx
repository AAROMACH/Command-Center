'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { ChevronDown, Check, UserRound } from 'lucide-react';
import { db } from '@/lib/firebase';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  formatPhone, matchStoredContact, siteContactChoices, type SiteContactChoice,
} from '@/lib/site-contacts';
import type { ClientContact } from '@/lib/types';

/**
 * Site contact on a job: who the tech asks for at the building.
 *
 * For a client who exists in the app, the number is chosen from the contacts
 * already stored on their account rather than retyped from an email every
 * time. Typed entry stays available — the field is optional, and plenty of
 * jobs are for a customer not in the app at all (an imported Field Nation
 * job's end customer, for instance).
 *
 * Contacts load on demand per client, not as a live listener: this is a form
 * that is open for a minute, and the list is small.
 */
export function SiteContactField({
  clientId, siteId, name, phone, onChange, className,
}: {
  clientId?: string | null;
  /** The site the job is at, so anyone pinned to it is offered first. */
  siteId?: string | null;
  name: string;
  phone: string;
  onChange: (next: { name: string; phone: string }) => void;
  className?: string;
}) {
  const [contacts, setContacts] = useState<ClientContact[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!clientId) { setContacts([]); return; }
    let alive = true;
    getDocs(collection(db, 'users', clientId, 'contacts'))
      .then(snap => {
        if (alive) setContacts(snap.docs.map(d => ({ ...d.data(), id: d.id } as ClientContact)));
      })
      // No access or no contacts: the field still works, just without the list.
      .catch(() => { if (alive) setContacts([]); });
    return () => { alive = false; };
  }, [clientId]);

  const choices = useMemo(() => siteContactChoices(contacts, { siteId }), [contacts, siteId]);
  const matched = useMemo(() => matchStoredContact(choices, { name, phone }), [choices, name, phone]);

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Input
          placeholder="Contact name (optional)"
          value={name}
          onChange={e => onChange({ name: e.target.value, phone })}
          className="bg-bg-primary border-border-sub h-10 text-xs"
        />
        <div className="relative">
          <Input
            placeholder="Phone (optional)"
            value={phone}
            inputMode="tel"
            onChange={e => onChange({ name, phone: e.target.value })}
            onBlur={e => {
              const tidy = formatPhone(e.target.value);
              if (tidy !== phone) onChange({ name, phone: tidy });
            }}
            className={cn('bg-bg-primary border-border-sub h-10 text-xs', choices.length > 0 && 'pr-9')}
          />
          {choices.length > 0 && (
            <button
              type="button"
              aria-label="Choose a stored contact"
              onClick={() => setOpen(o => !o)}
              className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded text-text-muted hover:text-text-primary"
            >
              <ChevronDown size={14} className={cn('transition-transform', open && 'rotate-180')} />
            </button>
          )}
        </div>
      </div>

      {choices.length > 0 && !open && (
        <p className="text-[11px] text-text-muted">
          {matched
            ? <span className="text-text-green">On record: {matched.name} · {matched.role}</span>
            : <>
                {choices.length} stored contact{choices.length === 1 ? '' : 's'} on this account.{' '}
                <button type="button" className="font-semibold text-brand-blue underline" onClick={() => setOpen(true)}>
                  Choose one
                </button>
              </>}
        </p>
      )}

      {choices.length > 0 && open && (
        <div className="max-h-48 overflow-y-auto rounded-lg border border-border-sub bg-bg-elevated">
          {choices.map(c => {
            const isCurrent = matched?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => { onChange({ name: c.name, phone: c.phone }); setOpen(false); }}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-bg-tertiary/50',
                  isCurrent && 'bg-bg-tertiary/40',
                )}
              >
                {isCurrent
                  ? <Check size={13} className="shrink-0 text-text-green" />
                  : <UserRound size={13} className="shrink-0 text-text-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-semibold text-text-primary">
                    {c.name || 'Unnamed contact'}
                    {c.atThisSite && <span className="ml-1.5 text-[10px] font-normal text-text-green">this site</span>}
                    {c.isPrimary && !c.atThisSite && <span className="ml-1.5 text-[10px] font-normal text-accent-gold">primary</span>}
                  </span>
                  <span className="block truncate text-[11px] text-text-muted">{c.role} · {c.phone}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
