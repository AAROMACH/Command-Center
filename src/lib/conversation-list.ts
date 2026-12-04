import { isAdmin, isClient, isSales, isTech, type RoleLike } from './permissions';

export type ConversationSort = 'latest' | 'oldest' | 'unread';
export type MessagingContact = RoleLike & { accountStatus?: string; status?: string };
export type ContactKind = 'staff' | 'technician' | 'client' | 'contact';

export const isInactiveContact = (contact?: MessagingContact | null) =>
  contact?.accountStatus === 'inactive' || contact?.status === 'inactive';

export function messageContactKind(contact?: MessagingContact | null): ContactKind {
  if (isAdmin(contact) || isSales(contact)) return 'staff';
  if (isClient(contact)) return 'client';
  if (isTech(contact)) return 'technician';
  return 'contact';
}

type ConversationMessage = {
  senderId: string;
  receiverId?: string;
  projectId?: string;
  timestamp?: string;
  createdAt?: string;
  read?: boolean;
  readBy?: string[];
};

type ConversationActivity<T> = { latest: T; lastAt: number; unread: number };

export function conversationActivity<T extends ConversationMessage>(messages: T[], userId: string) {
  const contacts = new Map<string, ConversationActivity<T>>();
  const projects = new Map<string, ConversationActivity<T>>();
  if (!userId) return { contacts, projects };

  for (const message of messages) {
    const partner = message.senderId === userId ? message.receiverId
      : message.receiverId === userId ? message.senderId : undefined;
    const id = message.projectId || partner;
    if (!id || id === userId) continue;

    const list = message.projectId ? projects : contacts;
    const current = list.get(id);
    const lastAt = Date.parse(message.timestamp || '') || Date.parse(message.createdAt || '') || 0;
    // Project reads belong to each person; another participant may have set the legacy read flag.
    const unread = message.senderId !== userId && !message.readBy?.includes(userId) && (message.projectId || !message.read);
    list.set(id, {
      latest: !current || lastAt > current.lastAt ? message : current.latest,
      lastAt: Math.max(lastAt, current?.lastAt ?? 0),
      unread: (current?.unread ?? 0) + (unread ? 1 : 0),
    });
  }
  return { contacts, projects };
}

/** Sort by the latest message in each thread. Contacts without activity stay last. */
export function orderConversations<T>(
  items: T[],
  activity: ReadonlyMap<string, { lastAt: number; unread: number }>,
  order: ConversationSort,
  idOf: (item: T) => string,
  labelOf: (item: T) => string,
): T[] {
  return items.filter(item => order !== 'unread' || (activity.get(idOf(item))?.unread ?? 0) > 0)
    .sort((a, b) => {
      const timeA = activity.get(idOf(a))?.lastAt || 0;
      const timeB = activity.get(idOf(b))?.lastAt || 0;
      if ((timeA === 0) !== (timeB === 0)) return timeA ? -1 : 1;
      return (order === 'oldest' ? timeA - timeB : timeB - timeA) || labelOf(a).localeCompare(labelOf(b));
    });
}
