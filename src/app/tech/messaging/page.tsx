'use client';
import { NotificationService } from '@/lib/notification-service';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/empty-state';
import { ConversationSortSelect, ConversationUnread, InactiveContactIcon, MessageContactIcon } from '@/components/conversation-list-controls';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { conversationActivity, isInactiveContact, messageContactKind, orderConversations, type ConversationSort } from '@/lib/conversation-list';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { conversationFromLink } from '@/lib/message-link';
import { db, auth } from '@/lib/firebase';
import { collection, onSnapshot, addDoc, doc, updateDoc, arrayUnion, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { uploadFile } from '@/lib/upload';
import { useDirectory } from '@/hooks/use-directory';
import type { Technician, Project, AdminMessage } from '@/lib/types';
import { isAdmin as isAdminRole, isTech as isTechRole, isClient as isClientRole } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MessageSquare, Send, Briefcase, Paperclip, X, Radio, ArrowLeft } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

const TABS = ['Messages', 'Project Comms', 'Broadcasts'] as const;
type Tab = typeof TABS[number];

type DirectMessage = {
  id: string;
  senderId: string;
  receiverId?: string;
  projectId?: string;
  projectName?: string;
  senderName?: string;
  body: string;
  imageUrls?: string[];
  timestamp: string;
  createdAt?: string;
  read: boolean;
  readBy?: string[];
};

export default function TechMessagingPage() {
  const [activeTab, setActiveTab] = useState<Tab>('Messages');
  const [currentUser, setCurrentUser] = useState<Technician | null>(null);
  // Contacts and sender names from the public directory.
  const technicians = useDirectory(true);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<string>('admin');
  // On phones the DM list and thread are shown one at a time; this tracks
  // which pane is visible (both panes always show side-by-side on desktop).
  const [dmMobilePane, setDmMobilePane] = useState<'list' | 'thread'>('list');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  // ?dm=<userId> / ?project=<id> (from the messages menu or a notification)
  // opens that conversation.
  const searchParams = useSearchParams();
  useEffect(() => {
    conversationFromLink(searchParams, auth.currentUser?.uid).then(({ dm, project }) => {
      if (dm) { setActiveTab('Messages'); setSelectedContactId(dm); setDmMobilePane('thread'); }
      else if (project) { setActiveTab('Project Comms'); setSelectedProjectId(project); }
    });
  }, [searchParams]);
  const [projectBody, setProjectBody] = useState('');

  const [contactFilter, setContactFilter] = useState<'all' | 'admins' | 'techs' | 'clients'>('all');
  const [conversationSort, setConversationSort] = useState<ConversationSort>('latest');
  const [broadcasts, setBroadcasts] = useState<AdminMessage[]>([]);
  const [dmImageUrl, setDmImageUrl] = useState<string | null>(null);
  const [projectImageUrl, setProjectImageUrl] = useState<string | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const dmFileRef = useRef<HTMLInputElement>(null);
  const projFileRef = useRef<HTMLInputElement>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const projBottomRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    // Techs can read only their own `users` doc. The signed-in user comes
    // from Firebase Auth — sessionStorage is per-tab, so a new tab was empty.
    // Messages: this tech's own DMs plus project threads, instead of the
    // whole ever-growing collection.
    const slices: Record<'sent' | 'received' | 'project', DirectMessage[]> = { sent: [], received: [], project: [] };
    const publish = () => {
      const byId = new Map<string, DirectMessage>();
      [...slices.sent, ...slices.received, ...slices.project].forEach(m => byId.set(m.id, m));
      setMessages([...byId.values()]);
    };
    let inner: (() => void)[] = [];
    const stopInner = () => { inner.forEach(u => u()); inner = []; };
    const unsubAuth = onAuthStateChanged(auth, fbUser => {
      stopInner();
      if (!fbUser) { setMessages([]); return; }
      const listen = (key: keyof typeof slices, q: ReturnType<typeof query>) => onSnapshot(q, snap => {
        slices[key] = snap.docs.map(d => ({ ...(d.data() as object), id: d.id } as DirectMessage));
        publish();
      }, () => { slices[key] = []; publish(); });
      inner = [
        onSnapshot(doc(db, 'users', fbUser.uid), (snap) => {
          if (snap.exists()) setCurrentUser({ ...snap.data(), id: snap.id } as Technician);
        }, () => {}),
        listen('sent', query(collection(db, 'messages'), where('senderId', '==', fbUser.uid))),
        listen('received', query(collection(db, 'messages'), where('receiverId', '==', fbUser.uid))),
        listen('project', query(collection(db, 'messages'), where('projectId', '!=', null))),
      ];
    });
    const unsubUsers = () => { unsubAuth(); stopInner(); };

    const unsubProjects = onSharedSnapshot('projects', (snap) => {
      setAllProjects(snap.docs.map(d => ({ ...d.data(), id: d.id } as Project)));
    });

    const unsubBroadcasts = onSharedSnapshot('broadcasts', (snap) => {
      const all = snap.docs.map(d => ({ ...d.data(), id: d.id } as AdminMessage));
      setBroadcasts(all.filter(b => b.targetPortal === 'all' || b.targetPortal === 'tech'));
    });

    return () => { unsubUsers(); unsubProjects(); unsubBroadcasts(); };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, selectedContactId, activeTab]);

  useEffect(() => {
    projBottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, selectedProjectId, activeTab]);

  const myId = currentUser?.id || '';
  const activity = useMemo(() => conversationActivity(messages, myId), [messages, myId]);
  const contactsById = useMemo(() => new Map(technicians.map(contact => [contact.id, contact])), [technicians]);

  const markDMsRead = async (contactId: string) => {
    if (!myId) return;
    const unread = messages.filter(m =>
      !m.projectId &&
      m.senderId === contactId &&
      m.receiverId === myId &&
      !(m.readBy || []).includes(myId)
    );
    await Promise.all(unread.map(m => updateDoc(doc(db, 'messages', m.id), { readBy: arrayUnion(myId), read: true })));
  };

  const markProjectRead = async (projectId: string) => {
    if (!myId) return;
    const unread = messages.filter(m =>
      m.projectId === projectId &&
      m.senderId !== myId &&
      !(m.readBy || []).includes(myId)
    );
    await Promise.all(unread.map(m => updateDoc(doc(db, 'messages', m.id), { readBy: arrayUnion(myId), read: true })));
  };

  // Projects this tech is assigned to, grouped by status
  const myProjects = orderConversations(allProjects.filter(p => myId && p.assignedTechnicianIds?.includes(myId)),
    activity.projects, conversationSort, project => project.id, project => project.name || '');
  const myActiveProjects = myProjects.filter(p => p.status === 'active');
  const myOnHoldProjects = myProjects.filter(p => p.status === 'on-hold');
  const myCompletedProjects = myProjects.filter(p => p.status === 'completed');

  const selectedProject = allProjects.find(p => p.id === selectedProjectId);

  const blockedIds = new Set(currentUser?.messagingBlockedClientIds || []);
  const allowedRoles = currentUser?.messagingAllowedRoles || 'all';

  const isActiveUser = (u: Technician) => !isInactiveContact(u) && u.approvalStatus !== 'pending' && u.approvalStatus !== 'denied';

  // Whether the tech's messaging permission allows contacting this user/role.
  const permissionAllows = (u?: Technician, isAdminChannel = false): boolean => {
    if (allowedRoles === 'none') return false;
    if (allowedRoles === 'all') return true;
    if (allowedRoles === 'admins') return isAdminChannel || isAdminRole(u);
    if (allowedRoles === 'techs') return !isAdminChannel && isTechRole(u);
    if (allowedRoles === 'clients') return !isAdminChannel && isClientRole(u);
    return false;
  };

  // Recipient list is derived from ALL users the tech is permitted to message —
  // not only past conversation partners — so a tech with 'message all' sees
  // everyone allowed. Blocklist hides only the specific blocked users.
  const recipientIds = (() => {
    const ids = new Set<string>();
    if (allowedRoles === 'none') return [] as string[];
    // Special admin channel entry
    if (permissionAllows(undefined, true)) ids.add('admin');
    technicians.forEach(u => {
      if (!u.id || u.id === myId) return;
      if (blockedIds.has(u.id)) return;
      if (!isActiveUser(u)) return;
      if (!permissionAllows(u)) return;
      ids.add(u.id);
    });
    // Keep any existing conversation partners visible (e.g. legacy threads),
    // still subject to blocklist.
    for (const partner of activity.contacts.keys()) {
      if (blockedIds.has(partner)) continue;
      const u = contactsById.get(partner);
      if (partner === 'admin' ? permissionAllows(undefined, true) : (u && permissionAllows(u))) ids.add(partner);
    }
    return Array.from(ids);
  })();

  const getContactLabel = (id: string) => id === 'admin' ? 'Admin' : contactsById.get(id)?.name || id;
  const visiblePartners = orderConversations(recipientIds.filter(id => {
    if (id === 'admin') return contactFilter === 'all' || contactFilter === 'admins';
    const kind = messageContactKind(contactsById.get(id));
    if (contactFilter === 'admins') return kind === 'staff';
    if (contactFilter === 'techs') return kind === 'technician';
    if (contactFilter === 'clients') return kind === 'client';
    return true;
  }), activity.contacts, conversationSort, id => id, getContactLabel);

  const thread = messages
    .filter(m => !m.projectId &&
      ((m.senderId === myId && m.receiverId === selectedContactId) ||
       (m.receiverId === myId && m.senderId === selectedContactId)))
    .sort((a, b) => (a.timestamp || a.createdAt || '').localeCompare(b.timestamp || b.createdAt || ''));

  const projectThread = messages
    .filter(m => m.projectId === selectedProjectId)
    .sort((a, b) => (a.timestamp || a.createdAt || '').localeCompare(b.timestamp || b.createdAt || ''));

  const getLastProjectMessage = (projectId: string) => activity.projects.get(projectId)?.latest;
  const getProjectUnread = (projectId: string) => activity.projects.get(projectId)?.unread ?? 0;

  const handleImageUpload = async (
    file: File,
    setUrl: (u: string | null) => void,
    inputRef: React.RefObject<HTMLInputElement | null>
  ) => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      toast({ variant: 'destructive', title: 'Upload failed', description: 'You must be signed in to upload images.' });
      return;
    }
    setImageUploading(true);
    try {
      const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `messageImages/${uid}/${Date.now()}-${sanitizedName}`;
      console.debug('[MessageUpload] uid:', uid);
      console.debug('[MessageUpload] path:', path);
      console.debug('[MessageUpload] file:', file.name, file.type, `${(file.size / 1024).toFixed(1)}KB`);
      const { url } = await uploadFile(path, file, { contentType: file.type || 'image/jpeg' });
      setUrl(url);
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Upload failed', description: err.message });
    } finally {
      setImageUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleSend = async () => {
    if ((!body.trim() && !dmImageUrl) || !myId || !selectedContactId) return;
    setSending(true);
    try {
      const msgRef = await addDoc(collection(db, 'messages'), {
        senderId: myId,
        receiverId: selectedContactId,
        body: body.trim(),
        timestamp: new Date().toISOString(),
        read: false,
        ...(dmImageUrl && { imageUrls: [dmImageUrl] }),
      });
      NotificationService.messageSent(msgRef.id);
      setBody('');
      setDmImageUrl(null);
    } finally {
      setSending(false);
    }
  };

  const handleSendProject = async () => {
    if ((!projectBody.trim() && !projectImageUrl) || !selectedProjectId || !myId) return;
    setSending(true);
    try {
      const msgRef = await addDoc(collection(db, 'messages'), {
        senderId: myId,
        senderName: currentUser?.name || '',
        senderRole: 'tech',
        projectId: selectedProjectId,
        projectName: selectedProject?.name || '',
        body: projectBody.trim(),
        timestamp: new Date().toISOString(),
        read: false,
        readBy: [myId],
        ...(projectImageUrl && { imageUrls: [projectImageUrl] }),
      });
      NotificationService.messageSent(msgRef.id);
      setProjectBody('');
      setProjectImageUrl(null);
    } finally {
      setSending(false);
    }
  };

  const ProjectListSection = ({ label, projects, labelColor }: { label: string; projects: Project[]; labelColor: string }) => (
    <>
      <p className={cn('text-[10px] font-semibold uppercase tracking-wider px-2 pt-3 pb-0.5', labelColor)}>{label}</p>
      {projects.map(p => {
        const lastMsg = getLastProjectMessage(p.id);
        const unread = getProjectUnread(p.id);
        return (
          <button
            key={p.id}
            onClick={() => { setSelectedProjectId(p.id); markProjectRead(p.id); }}
            className={cn(
              'w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg transition-colors',
              selectedProjectId === p.id ? 'bg-brand-red/10 text-brand-red' : 'text-text-muted hover:bg-bg-tertiary hover:text-text-primary'
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold truncate flex-1">{p.name}</p>
              {unread > 0 && <span className="h-4 w-4 rounded-full bg-brand-red text-white text-[10px] font-bold flex items-center justify-center shrink-0">{unread}</span>}
            </div>
            <p className="text-[12px] text-text-muted truncate mt-0.5">{p.client}{p.location ? ` · ${p.location}` : ''}</p>
            {lastMsg && <p className="text-[12px] text-text-muted truncate mt-0.5">{lastMsg.body?.slice(0, 40) || (lastMsg.imageUrls?.length ? '📷 Image' : '')}</p>}
          </button>
        );
      })}
    </>
  );

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Tech portal" icon={MessageSquare} title="Messages" subtitle="Direct messages, project threads and office announcements." />

      {/* Tabs */}
      <div className="tabs !mb-0 flex-nowrap overflow-x-auto" role="tablist">
        {TABS.map(tab => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            onClick={() => setActiveTab(tab)}
            className={cn('tab whitespace-nowrap', activeTab === tab && 'active')}
          >
            {tab === 'Project Comms' ? 'Projects' : tab === 'Broadcasts' ? 'Announcements' : tab}
          </button>
        ))}
      </div>

      {/* ── Messages Tab ── */}
      {activeTab === 'Messages' && (
        <div className="flex gap-4 h-[calc(100vh-220px)] min-h-[500px]">
          {/* Contacts sidebar */}
          <div className={cn("w-full md:w-[200px] md:shrink-0 flex-col border border-border-main rounded-xl shadow-sm bg-bg-secondary overflow-hidden", dmMobilePane === 'thread' ? "hidden md:flex" : "flex")}>
            <div className="p-2 border-b border-border-sub shrink-0 space-y-1.5">
              <p className="section-label px-1">Conversations</p>
              <Select value={contactFilter} onValueChange={(v) => setContactFilter(v as typeof contactFilter)}>
                <SelectTrigger className="h-10 sm:h-8 bg-bg-tertiary border-border-sub" aria-label="Show">
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="admins">Staff</SelectItem>
                  <SelectItem value="techs">Technicians</SelectItem>
                  <SelectItem value="clients">Clients</SelectItem>
                </SelectContent>
              </Select>
              <ConversationSortSelect value={conversationSort} onChange={setConversationSort} />
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {visiblePartners.map(id => (
              <button
                key={id}
                onClick={() => { setSelectedContactId(id); setDmMobilePane('thread'); markDMsRead(id); }}
                className={cn(
                  'flex items-center gap-2 px-2.5 py-2 min-h-[44px] rounded-lg text-left transition-colors w-full',
                  selectedContactId === id
                    ? 'bg-brand-red/10 text-brand-red'
                    : 'text-text-muted hover:bg-bg-tertiary hover:text-text-primary'
                )}
              >
                <MessageContactIcon contact={contactsById.get(id)} staffChannel={id === 'admin'} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{getContactLabel(id)}</span>
                <InactiveContactIcon contact={contactsById.get(id)} />
                <ConversationUnread count={activity.contacts.get(id)?.unread ?? 0} />
              </button>
            ))}
            {visiblePartners.length === 0 && (
              <p className="px-2 py-6 text-center text-[12px] text-text-muted">
                {conversationSort === 'unread' ? 'No unread conversations match.' : 'No contacts match.'}
              </p>
            )}
            </div>
          </div>

          {/* Thread panel */}
          <div className={cn("flex-1 flex-col border border-border-main rounded-xl shadow-sm overflow-hidden bg-bg-secondary", dmMobilePane === 'thread' ? "flex" : "hidden md:flex")}>
            <div className="border-b border-border-sub px-4 py-2.5 flex items-center gap-2 bg-bg-tertiary/40 shrink-0">
              <button onClick={() => setDmMobilePane('list')} aria-label="Back to conversations" className="md:hidden -ml-2 flex h-10 w-10 items-center justify-center text-text-muted hover:text-text-primary shrink-0">
                <ArrowLeft size={16} />
              </button>
              <MessageContactIcon contact={contactsById.get(selectedContactId)} staffChannel={selectedContactId === 'admin'} />
              <span className="text-[14px] font-semibold text-text-primary truncate">{getContactLabel(selectedContactId)}</span>
              <InactiveContactIcon contact={contactsById.get(selectedContactId)} />
            </div>

            <ScrollArea className="flex-1 p-4">
              <div className="space-y-3">
                {thread.length === 0 ? (
                  <EmptyState compact icon={MessageSquare} title="No messages yet" description="Say hello below." className="border-0" />
                ) : (
                  thread.map(msg => {
                    const isMe = msg.senderId === myId;
                    return (
                      <div key={msg.id} className={cn('flex', isMe ? 'justify-end' : 'justify-start')}>
                        <div className={cn(
                          'max-w-[70%] px-3 py-2 rounded-xl',
                          isMe ? 'bg-brand-red text-white rounded-tr-sm' : 'bg-bg-tertiary border border-border-sub text-text-primary rounded-tl-sm'
                        )}>
                          {msg.body && <p className="text-[13px] leading-relaxed">{msg.body}</p>}
                          {msg.imageUrls?.map((url, i) => (
                            <img loading="lazy" decoding="async" key={i} src={url} alt="Attachment" className="mt-2 max-w-[200px] rounded-lg cursor-pointer" onClick={() => window.open(url, '_blank')} />
                          ))}
                          <p className={cn('text-[10px] mt-1 font-mono', isMe ? 'text-white/60' : 'text-text-muted')}>
                            {msg.timestamp || msg.createdAt ? format(parseISO(msg.timestamp || msg.createdAt!), 'MMM d, h:mm a') : ''}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>
            </ScrollArea>

            <div className="border-t border-border-sub p-3 space-y-2 bg-bg-primary shrink-0">
              {dmImageUrl && (
                <div className="relative w-16 h-16 rounded-lg overflow-hidden border border-border-sub">
                  <img src={dmImageUrl} alt="Preview" className="w-full h-full object-cover" />
                  <button aria-label="Remove photo" onClick={() => setDmImageUrl(null)} className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 flex items-center justify-center">
                    <X size={8} className="text-white" />
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <input type="file" ref={dmFileRef} accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, setDmImageUrl, dmFileRef); }} />
                <button aria-label="Attach a photo" onClick={() => dmFileRef.current?.click()} disabled={imageUploading} className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg border border-border-main bg-bg-secondary hover:border-brand-red/60 transition-colors">
                  <Paperclip size={14} className="text-text-muted" />
                </button>
                <Input
                  className="flex-1 h-9 text-[11px] bg-bg-secondary border-border-main"
                  placeholder="Type a message..."
                  value={body}
                  onChange={e => setBody(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                />
                <Button aria-label="Send message"
                  size="sm"
                  className="h-9 bg-brand-red hover:bg-brand-red/90 text-white shrink-0"
                  onClick={handleSend}
                  disabled={sending || imageUploading || (!body.trim() && !dmImageUrl)}
                >
                  <Send size={13} />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Project Comms Tab ── */}
      {activeTab === 'Project Comms' && (
        <div className="flex gap-4 h-[calc(100vh-220px)] min-h-[500px]">
          {/* Project list */}
          <div className={cn("w-full md:w-[220px] md:shrink-0 border border-border-main rounded-xl shadow-sm overflow-hidden bg-bg-secondary flex-col", selectedProjectId ? "hidden md:flex" : "flex")}>
            <div className="space-y-2 px-3 py-2.5 border-b border-border-sub">
              <p className="section-label flex items-center gap-2">
                <Briefcase size={12} /> My projects
              </p>
              <ConversationSortSelect value={conversationSort} onChange={setConversationSort} />
            </div>
            <ScrollArea className="flex-1">
              <div className="p-1.5">
                {myActiveProjects.length === 0 && myOnHoldProjects.length === 0 && myCompletedProjects.length === 0 ? (
                  <p className="text-[12px] text-text-muted text-center py-6">
                    {conversationSort === 'unread' ? 'No unread project conversations.' : 'You’re not on any projects yet.'}
                  </p>
                ) : (
                  <>
                    {myActiveProjects.length > 0 && (
                      <ProjectListSection label="Active" projects={myActiveProjects} labelColor="text-brand-red" />
                    )}
                    {myOnHoldProjects.length > 0 && (
                      <ProjectListSection label="On hold" projects={myOnHoldProjects} labelColor="text-accent-gold" />
                    )}
                    {myCompletedProjects.length > 0 && (
                      <ProjectListSection label="Completed" projects={myCompletedProjects} labelColor="text-text-muted" />
                    )}
                  </>
                )}
              </div>
            </ScrollArea>
          </div>

          {/* Project thread */}
          <div className={cn("flex-1 flex-col border border-border-main rounded-xl shadow-sm overflow-hidden bg-bg-secondary", selectedProjectId ? "flex" : "hidden md:flex")}>
            {!selectedProjectId ? (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState compact icon={Briefcase} title="Pick a project" description="Its message thread opens here." className="border-0" />
              </div>
            ) : (
              <>
                <div className="border-b border-border-sub px-4 py-2.5 bg-bg-tertiary/40 shrink-0 flex items-start gap-2">
                  <button onClick={() => setSelectedProjectId(null)} aria-label="Back to projects" className="md:hidden -ml-2 -mt-1.5 flex h-10 w-10 items-center justify-center text-text-muted hover:text-text-primary shrink-0">
                    <ArrowLeft size={16} />
                  </button>
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-text-primary truncate">{selectedProject?.name}</p>
                    <p className="text-[12px] text-text-muted mt-0.5 truncate">{selectedProject?.client}{selectedProject?.location ? ` · ${selectedProject.location}` : ''}</p>
                  </div>
                </div>

                <ScrollArea className="flex-1 p-4">
                  <div className="space-y-3">
                    {projectThread.length === 0 ? (
                      <EmptyState compact icon={MessageSquare} title="No messages yet" description="Start the conversation below." className="border-0" />
                    ) : (
                      projectThread.map(msg => {
                        const isMe = msg.senderId === myId;
                        const sender = contactsById.get(msg.senderId);
                        const senderName = msg.senderName || sender?.name || 'Admin';
                        return (
                          <div key={msg.id} className={cn('flex flex-col', isMe ? 'items-end' : 'items-start')}>
                            {!isMe && (
                              <div className="mb-1 ml-1 flex items-center gap-1.5">
                                <MessageContactIcon contact={sender} staffChannel={msg.senderId === 'admin'} className="size-5" />
                                <span className="text-[11px] font-semibold text-text-muted">{senderName}</span>
                                <InactiveContactIcon contact={sender} />
                              </div>
                            )}
                            <div className={cn(
                              'max-w-[70%] px-3 py-2 rounded-xl',
                              isMe ? 'bg-brand-red text-white rounded-tr-sm' : 'bg-bg-tertiary border border-border-sub text-text-primary rounded-tl-sm'
                            )}>
                              {msg.body && <p className="text-[13px] leading-relaxed">{msg.body}</p>}
                              {msg.imageUrls?.map((url, i) => (
                                <img loading="lazy" decoding="async" key={i} src={url} alt="Attachment" className="mt-2 max-w-[200px] rounded-lg cursor-pointer" onClick={() => window.open(url, '_blank')} />
                              ))}
                              <p className={cn('text-[10px] mt-1 font-mono', isMe ? 'text-white/60' : 'text-text-muted')}>
                                {msg.timestamp || msg.createdAt ? format(parseISO(msg.timestamp || msg.createdAt!), 'MMM d, h:mm a') : ''}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={projBottomRef} />
                  </div>
                </ScrollArea>

                <div className="border-t border-border-sub p-3 space-y-2 bg-bg-primary shrink-0">
                  {projectImageUrl && (
                    <div className="relative w-16 h-16 rounded-lg overflow-hidden border border-border-sub">
                      <img src={projectImageUrl} alt="Preview" className="w-full h-full object-cover" />
                      <button aria-label="Remove photo" onClick={() => setProjectImageUrl(null)} className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 flex items-center justify-center">
                        <X size={8} className="text-white" />
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input type="file" ref={projFileRef} accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, setProjectImageUrl, projFileRef); }} />
                    <button aria-label="Attach a photo" onClick={() => projFileRef.current?.click()} disabled={imageUploading} className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg border border-border-main bg-bg-secondary hover:border-brand-red/60 transition-colors">
                      <Paperclip size={14} className="text-text-muted" />
                    </button>
                    <Input
                      className="flex-1 h-9 text-[11px] bg-bg-secondary border-border-main"
                      placeholder="Type a project message..."
                      value={projectBody}
                      onChange={e => setProjectBody(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendProject(); } }}
                    />
                    <Button aria-label="Send message"
                      size="sm"
                      className="h-9 bg-brand-red hover:bg-brand-red/90 text-white shrink-0"
                      onClick={handleSendProject}
                      disabled={sending || imageUploading || (!projectBody.trim() && !projectImageUrl)}
                    >
                      <Send size={13} />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Broadcasts Tab ── */}
      {activeTab === 'Broadcasts' && (
        <div className="space-y-3">
          {broadcasts.length === 0 ? (
            <EmptyState icon={Radio} title="No announcements" description="Messages from the office show up here." />
          ) : (
            broadcasts
              .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
              .map(b => {
                const isAcknowledged = (b as any).acknowledgedBy?.includes(myId);
                return (
                  <div
                    key={b.id}
                    className={cn(
                      'p-4 rounded-xl border transition-all',
                      isAcknowledged
                        ? 'border-border-sub bg-bg-secondary opacity-70'
                        : 'border-brand-red/20 bg-brand-red-dim/5'
                    )}
                    onClick={async () => {
                      if (!isAcknowledged && myId) {
                        await updateDoc(doc(db, 'broadcasts', b.id), { acknowledgedBy: arrayUnion(myId) });
                      }
                    }}
                  >
                    <div className="flex items-start gap-3 mb-2">
                      <div className={cn(
                        'p-1.5 rounded-lg border shrink-0',
                        b.type === 'critical' ? 'bg-brand-red-dim border-brand-red/30 text-brand-red' :
                        b.type === 'warning' ? 'bg-accent-gold-dim border-accent-gold/30 text-accent-gold' :
                        'bg-bg-tertiary border-border-sub text-text-muted'
                      )}>
                        <Radio size={12} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-[14px] font-semibold text-text-primary truncate">{b.subject}</p>
                          {!isAcknowledged && (
                            <span className="h-2 w-2 rounded-full bg-brand-red shrink-0" />
                          )}
                        </div>
                        <p className="text-[12px] text-text-muted mt-0.5">
                          {b.timestamp ? format(parseISO(b.timestamp), 'MMM d, yyyy h:mm a') : ''} · {b.senderName || 'Admin'}
                        </p>
                      </div>
                    </div>
                    <p className="text-[13px] text-text-secondary leading-relaxed ml-9">{b.body}</p>
                    {!isAcknowledged && (
                      <p className="text-[12px] text-text-muted mt-2 ml-9">Tap to mark as read</p>
                    )}
                  </div>
                );
              })
          )}
        </div>
      )}
    </div>
  );
}
