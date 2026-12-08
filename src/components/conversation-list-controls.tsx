'use client';

import { Building2, CircleMinus, HardHat, ShieldCheck, UserRound } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isInactiveContact, messageContactKind, type ConversationSort, type MessagingContact } from '@/lib/conversation-list';
import { cn } from '@/lib/utils';

export function ConversationSortSelect({ value, onChange }: { value: ConversationSort; onChange: (sort: ConversationSort) => void }) {
  return (
    <Select value={value} onValueChange={next => onChange(next as ConversationSort)}>
      <SelectTrigger className="h-9 bg-bg-tertiary border-border-sub" aria-label="Order conversations">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="latest">Latest</SelectItem>
        <SelectItem value="oldest">Oldest</SelectItem>
        <SelectItem value="unread">Unread</SelectItem>
      </SelectContent>
    </Select>
  );
}

const CONTACT_ICONS = {
  staff: { icon: ShieldCheck, label: 'Staff', tone: 'text-brand-purple' },
  technician: { icon: HardHat, label: 'Technician', tone: 'text-brand-blue' },
  client: { icon: Building2, label: 'Client', tone: 'text-text-green' },
  contact: { icon: UserRound, label: 'Contact', tone: 'text-text-muted' },
};

export function MessageContactIcon({ contact, staffChannel = false, className }: {
  contact?: MessagingContact;
  staffChannel?: boolean;
  className?: string;
}) {
  const { icon: Icon, label, tone } = CONTACT_ICONS[staffChannel ? 'staff' : messageContactKind(contact)];
  return (
    <span role="img" aria-label={label} title={label} className={cn('inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-border-sub bg-bg-tertiary', tone, className)}>
      <Icon size={14} aria-hidden="true" />
    </span>
  );
}

export function InactiveContactIcon({ contact }: { contact?: MessagingContact }) {
  if (!isInactiveContact(contact)) return null;
  return (
    <span role="img" aria-label="Inactive account" title="Inactive account" className="inline-flex shrink-0 text-text-muted">
      <CircleMinus size={14} aria-hidden="true" />
    </span>
  );
}

export function ConversationUnread({ count }: { count: number }) {
  if (!count) return null;
  return <span role="img" className="min-w-4 shrink-0 rounded-full bg-brand-red px-1 text-center text-[10px] font-semibold leading-4 text-white" aria-label={`${count} unread`}>{count > 99 ? '99+' : count}</span>;
}
