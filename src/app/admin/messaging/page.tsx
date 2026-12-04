'use client';
import { NotificationService } from '@/lib/notification-service';
import { PageHeader } from '@/components/page-header';
import { SearchField } from '@/components/search-field';
import { EmptyState } from '@/components/empty-state';
import { onSharedSnapshot } from '@/lib/shared-snapshot';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { conversationFromLink } from '@/lib/message-link';
import { invoiceReviewHref } from '@/lib/invoice-review';
import { db, auth } from '@/lib/firebase';
import { collection, onSnapshot, doc, setDoc, updateDoc, addDoc, arrayUnion, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { makeMessageId } from '@/lib/doc-ids';
import { uploadFile } from '@/lib/upload';
import type { Technician, AdminMessage, Project } from '@/lib/types';
import { isAdmin, isTech, isClient, isSuperAdmin } from '@/lib/permissions';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MessageSquare, Send, Lock, Activity, Radio, Users, Briefcase, Paperclip, X, ArrowLeft, Mail } from 'lucide-react';
import { format, parseISO, addHours } from 'date-fns';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

const TABS = ['Direct Messages', 'Project Comms', 'Broadcast'] as const;
const TAB_LABELS: Record<string, string> = { 'Broadcast': 'Announcements', 'Direct Messages': 'Direct messages', 'Project Comms': 'Project chat' };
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
  invoiceReviewId?: string;
  timestamp: string;
  createdAt?: string;
  read: boolean;
  readBy?: string[];
};

export default function AdminMessagingPage() {
  const [activeTab, setActiveTab] = useState<Tab>('Direct Messages');
  const [currentUser, setCurrentUser] = useState<Technician | null>(null);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [messages, setMessages] = useState<AdminMessage[]>([]);
  const [directMessages, setDirectMessages] = useState<DirectMessage[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [dmBody, setDmBody] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  // ?dm=<userId> / ?project=<id> (from the messages menu or a notification)
  // opens that conversation.
  const searchParams = useSearchParams();
  useEffect(() => {
    conversationFromLink(searchParams, auth.currentUser?.uid).then(({ dm, project }) => {
      if (dm) { setActiveTab('Direct Messages'); setSelectedUserId(dm); }
      else if (project) { setActiveTab('Project Comms'); setSelectedProjectId(project); }
    });
  }, [searchParams]);
  const dmEndRef = useRef<HTMLDivElement>(null);
  const projEndRef = useRef<HTMLDivElement>(null);
  const [projectMessageBody, setProjectMessageBody] = useState('');
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [sending, setSending] = useState(false);
  const [durationHours, setDurationHours] = useState('24');
  const [newMessage, setNewMessage] = useState<Partial<AdminMessage>>({
    type: 'info',
    targetPortal: 'all',
    subject: '',
    body: '',
    isLocked: false,
    repeat: 'once',
  });
  const [contactFilter, setContactFilter] = useState<'all' | 'admins' | 'techs' | 'clients'>('all');
  const [contactSearch, setContactSearch] = useState('');
  const [dmImageUrl, setDmImageUrl] = useState<string | null>(null);
  const [projectImageUrl, setProjectImageUrl] = useState<string | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const dmFileRef = useRef<HTMLInputElement>(null);
  const projFileRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    const unsubTechs = onSharedSnapshot('users', (snap) => {
      const techs = snap.docs.map(d => ({ ...d.data(), id: d.id } as Technician));
      setTechnicians(techs);
      const userId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('currentUserId') : null;
      if (userId) {
        const user = techs.find(t => t.id === userId);
        if (user) setCurrentUser(user);
      }
    });

    // Load broadcast messages from localStorage + Firestore
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('aaromach_broadcast_ledger') : null;
    setMessages(stored ? JSON.parse(stored) : []);

    // This admin's own DMs plus project threads — not every message between
    // everyone (it streamed the whole, ever-growing collection). Three
    // queries merged by id; each keeps its own slice.
    const slices: Record<'sent' | 'received' | 'project', DirectMessage[]> = { sent: [], received: [], project: [] };
    const publish = () => {
      const byId = new Map<string, DirectMessage>();
      [...slices.sent, ...slices.received, ...slices.project].forEach(m => byId.set(m.id, m));
      setDirectMessages([...byId.values()]);
    };
    let dmUnsubs: (() => void)[] = [];
    const stopDMs = () => { dmUnsubs.forEach(u => u()); dmUnsubs = []; };
    const unsubAuth = onAuthStateChanged(auth, fbUser => {
      stopDMs();
      if (!fbUser) { setDirectMessages([]); return; }
      const listen = (key: keyof typeof slices, q: ReturnType<typeof query>) => onSnapshot(q, snap => {
        slices[key] = snap.docs.map(d => ({ ...(d.data() as object), id: d.id } as DirectMessage));
        publish();
      }, () => { slices[key] = []; publish(); });
      dmUnsubs = [
        listen('sent', query(collection(db, 'messages'), where('senderId', '==', fbUser.uid))),
        listen('received', query(collection(db, 'messages'), where('receiverId', '==', fbUser.uid))),
        listen('project', query(collection(db, 'messages'), where('projectId', '!=', null))),
      ];
    });
    const unsubDMs = () => { unsubAuth(); stopDMs(); };

    const unsubProjects = onSharedSnapshot('projects', (snap) => {
      setAllProjects(snap.docs.map(d => ({ ...d.data(), id: d.id } as Project)));
    });

    return () => { unsubTechs(); unsubDMs(); unsubProjects(); };
  }, []);

  const activeProjects = allProjects.filter(p => p.status === 'active');
  const onHoldProjects = allProjects.filter(p => p.status === 'on-hold');
  const completedProjects = allProjects.filter(p => p.status === 'completed');
  const selectedProject = allProjects.find(p => p.id === selectedProjectId);

  const getLastProjectMessage = (projectId: string) =>
    directMessages
      .filter(m => m.projectId === projectId)
      .sort((a, b) => (b.timestamp || b.createdAt || '').localeCompare(a.timestamp || a.createdAt || ''))[0];

  const getProjectUnread = (projectId: string) =>
    directMessages.filter(m => m.projectId === projectId && !m.read && m.senderId !== currentUser?.id).length;

  const markDMsRead = useCallback(async (contactId: string) => {
    const myId = auth.currentUser?.uid || currentUser?.id;
    if (!myId) return;
    const unread = directMessages.filter(m =>
      m.senderId === contactId && m.receiverId === myId &&
      !(m.readBy as string[] | undefined || []).includes(myId)
    );
    await Promise.all(unread.map(m => updateDoc(doc(db, 'messages', m.id), { readBy: arrayUnion(myId), read: true })));
  }, [directMessages, currentUser]);

  const markProjectRead = useCallback(async (projectId: string) => {
    const myId = auth.currentUser?.uid || currentUser?.id;
    if (!myId) return;
    const unread = directMessages.filter(m =>
      m.projectId === projectId && m.senderId !== myId &&
      !(m.readBy as string[] | undefined || []).includes(myId)
    );
    await Promise.all(unread.map(m => updateDoc(doc(db, 'messages', m.id), { readBy: arrayUnion(myId), read: true })));
  }, [directMessages, currentUser]);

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

  const handleBroadcast = useCallback(async () => {
    if (!newMessage.subject || !newMessage.body) {
      toast({ variant: 'destructive', title: 'Missing fields', description: 'Subject and body are required.' });
      return;
    }
    setSending(true);
    try {
      const msgId = await makeMessageId();
      const msg: AdminMessage = {
        id: msgId,
        senderId: currentUser?.id || 'admin',
        senderName: currentUser?.name || 'System Admin',
        subject: newMessage.subject!,
        body: newMessage.body!,
        timestamp: new Date().toISOString(),
        type: newMessage.type as any,
        targetPortal: newMessage.targetPortal as any,
        isLocked: !!newMessage.isLocked,
        repeat: newMessage.repeat || 'once',
        expiresAt: addHours(new Date(), parseInt(durationHours)).toISOString(),
      };

      const updated = [msg, ...messages];
      setMessages(updated);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('aaromach_broadcast_ledger', JSON.stringify(updated));
      }
      await setDoc(doc(db, 'broadcasts', msg.id), { ...msg, revokedBy: [] });
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('storage'));

      toast({ title: 'Announcement sent', description: 'Everyone in the chosen group will see it.' });
      setIsBroadcasting(false);
      setNewMessage({ type: 'info', targetPortal: 'all', subject: '', body: '', isLocked: false, repeat: 'once' });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to broadcast', description: e.message });
    } finally {
      setSending(false);
    }
  }, [newMessage, currentUser, messages, durationHours, toast]);

  const handleRevokeMessage = useCallback((id: string) => {
    let revokedIds: string[] = [];
    try {
      const json = typeof localStorage !== 'undefined' ? localStorage.getItem('aaromach_revoked_messages') : null;
      if (json) revokedIds = JSON.parse(json);
    } catch {}
    if (!revokedIds.includes(id)) {
      revokedIds.push(id);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('aaromach_revoked_messages', JSON.stringify(revokedIds));
      }
    }
    const updated = messages.filter(m => m.id !== id);
    setMessages(updated);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('aaromach_broadcast_ledger', JSON.stringify(updated));
    }
    updateDoc(doc(db, 'broadcasts', id), { revoked: true }).catch(() => {});
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('storage'));
    toast({ title: 'Announcement removed' });
  }, [messages, toast]);

  const handleSendDM = async () => {
    if ((!dmBody.trim() && !dmImageUrl) || !selectedUserId || !currentUser) return;
    setSending(true);
    try {
      const msgRef = await addDoc(collection(db, 'messages'), {
        senderId: currentUser.id,
        receiverId: selectedUserId,
        body: dmBody.trim(),
        timestamp: new Date().toISOString(),
        read: false,
        ...(dmImageUrl && { imageUrls: [dmImageUrl] }),
      });
      NotificationService.messageSent(msgRef.id);
      setDmBody('');
      setDmImageUrl(null);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to send', description: e.message });
    } finally {
      setSending(false);
    }
  };

  const threadMessages = directMessages
    .filter(m => !m.projectId &&
      ((m.senderId === currentUser?.id && m.receiverId === selectedUserId) ||
       (m.senderId === selectedUserId && m.receiverId === currentUser?.id)))
    .sort((a, b) => (a.timestamp || a.createdAt || '').localeCompare(b.timestamp || b.createdAt || ''));

  const projectMessages = directMessages
    .filter(m => m.projectId === selectedProjectId)
    .sort((a, b) => (a.timestamp || a.createdAt || '').localeCompare(b.timestamp || b.createdAt || ''));

  // Keep the open conversation scrolled to the newest message (incl. your own).
  useEffect(() => { dmEndRef.current?.scrollIntoView({ block: 'end' }); }, [threadMessages.length, selectedUserId, activeTab]);
  useEffect(() => { projEndRef.current?.scrollIntoView({ block: 'end' }); }, [projectMessages.length, selectedProjectId, activeTab]);

  const handleSendProjectMessage = async () => {
    if ((!projectMessageBody.trim() && !projectImageUrl) || !selectedProjectId || !currentUser) return;
    setSending(true);
    try {
      const msgRef = await addDoc(collection(db, 'messages'), {
        senderId: currentUser.id,
        senderName: currentUser.name,
        senderRole: 'admin',
        projectId: selectedProjectId,
        projectName: selectedProject?.name || '',
        body: projectMessageBody.trim(),
        timestamp: new Date().toISOString(),
        read: false,
        readBy: [currentUser.id],
        ...(projectImageUrl && { imageUrls: [projectImageUrl] }),
      });
      NotificationService.messageSent(msgRef.id);
      setProjectMessageBody('');
      setProjectImageUrl(null);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to send', description: e.message });
    } finally {
      setSending(false);
    }
  };

  const allowedRoles = currentUser?.messagingAllowedRoles || 'all';
  const blockedClientIds: string[] = (currentUser as any)?.messagingBlockedClientIds || [];
  const adminTechs = technicians.filter(t => {
    if (!isClient(t) && t.id !== currentUser?.id) {
      if (allowedRoles === 'clients') return false;
      if (allowedRoles === 'none') return false;
      if (allowedRoles === 'admins') return isAdmin(t);
      if (allowedRoles === 'techs') return isTech(t);
      return true;
    }
    return false;
  });
  const clientContacts = technicians.filter(t => {
    if (!isClient(t)) return false;
    if (allowedRoles === 'none' || allowedRoles === 'admins' || allowedRoles === 'techs') return false;
    if (blockedClientIds.includes(t.id)) return false;
    return true;
  });
  // Contact search (name, company, email) — narrows both groups.
  const contactQuery = contactSearch.trim().toLowerCase();
  const matchesContact = (t: Technician) => !contactQuery ||
    [t.name, t.clientCompany, t.email].some(v => (v || '').toLowerCase().includes(contactQuery));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Messages"
        icon={MessageSquare}
        title="Messaging"
        subtitle="Send announcements to everyone or message people directly."
        actions={(activeTab === 'Broadcast' || isSuperAdmin(currentUser)) ? (
          <div className="flex items-center gap-2">
            {/* Super admins: every email the app sent. */}
            {isSuperAdmin(currentUser) && (
              <Link href="/admin/email-log">
                <Button size="sm" variant="outline" className="h-9"><Mail size={14} className="mr-1.5" /> Email log</Button>
              </Link>
            )}
            {activeTab === 'Broadcast' && (
              <Button size="sm" className="h-9 bg-brand-red hover:bg-brand-red/90 text-white" onClick={() => setIsBroadcasting(true)}>
                <Radio size={14} className="mr-1.5" />
                New announcement
              </Button>
            )}
          </div>
        ) : undefined}
      />

      {/* Tabs */}
      <div className="flex gap-0 border-b border-border-sub">
        {TABS.map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={cn(
              'flex-1 sm:flex-none text-[13px] font-medium px-2 sm:px-4 py-3 border-b-2 transition-colors whitespace-nowrap',
              activeTab === tab
                ? 'border-brand-red text-brand-red'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            )}
          >
            {TAB_LABELS[tab] || tab}
          </button>
        ))}
      </div>

      {/* Broadcast Tab */}
      {activeTab === 'Broadcast' && (
        <div className="space-y-3">
          {messages.length === 0 ? (
            <EmptyState icon={Radio} title="No announcements yet" description="Announcements show in the portals of everyone you send them to." />
          ) : (
            messages.map(msg => (
              <div key={msg.id} className="bg-bg-secondary border border-border-sub rounded-xl p-4 space-y-3">
                <div className="flex justify-between items-start">
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      'p-2 rounded-lg border',
                      msg.type === 'critical' ? 'bg-brand-red-dim text-text-red border-brand-red/30' :
                      msg.type === 'warning' ? 'bg-accent-gold-dim text-accent-gold border-accent-gold/30' :
                      msg.type === 'success' ? 'bg-green-dim text-text-green border-green-border/30' :
                      'bg-bg-primary text-text-secondary border border-border-sub'
                    )}>
                      <Activity size={14} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-[12px] font-bold text-text-primary tracking-wide">{msg.subject}</p>
                        {msg.isLocked && <Lock size={11} className="text-brand-red" />}
                      </div>
                      <p className="text-[11px] text-text-muted">
                        {format(parseISO(msg.timestamp), 'MMM d, yyyy h:mm a')} · To: {msg.targetPortal}{msg.repeat && msg.repeat !== 'once' ? ` · Shows ${({ open: 'every app open', hourly: 'hourly', daily: 'daily' } as Record<string, string>)[msg.repeat]}` : ''}
                        {msg.expiresAt && ` · Expires: ${format(parseISO(msg.expiresAt), 'MMM d, h:mm a')}`}
                      </p>
                    </div>
                  </div>
                  <Badge variant={msg.type === 'critical' ? 'disputed' : msg.type === 'warning' ? 'inprogress' : msg.type === 'success' ? 'approved' : 'info'} className="text-[10px] font-semibold uppercase tracking-wide shrink-0">{msg.type}</Badge>
                </div>
                <p className="text-[12px] text-text-secondary leading-relaxed">{msg.body}</p>
                <div className="pt-3 border-t border-border-sub/30 flex justify-between items-center">
                  <div className="flex items-center gap-2">
                    <div className="h-4 w-4 rounded-full bg-bg-tertiary border border-border-sub flex items-center justify-center text-[10px] font-bold">
                      {(msg.senderName || 'A').charAt(0)}
                    </div>
                    <span className="text-[11px] text-text-muted">Sent by {msg.senderName}</span>
                  </div>
                  <Button variant="ghost" size="sm" className="h-7 text-[11px] font-bold text-text-muted hover:text-text-red" onClick={() => handleRevokeMessage(msg.id)}>
                    Revoke
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Direct Messages Tab */}
      {activeTab === 'Direct Messages' && (
        <div className="flex gap-4 h-[calc(100vh-280px)] min-h-[400px]">
          {/* User list */}
          <div className={cn("w-full md:w-56 md:shrink-0 border border-border-sub rounded-xl overflow-hidden bg-bg-secondary flex-col", selectedUserId ? "hidden md:flex" : "flex")}>
            <div className="px-2 py-2 border-b border-border-sub shrink-0">
              <Select value={contactFilter} onValueChange={(v) => setContactFilter(v as typeof contactFilter)}>
                <SelectTrigger className="h-9 bg-bg-tertiary border-border-sub" aria-label="Show">
                  <SelectValue placeholder="All contacts" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All contacts</SelectItem>
                  <SelectItem value="admins">Admins</SelectItem>
                  <SelectItem value="techs">Techs</SelectItem>
                  <SelectItem value="clients">Clients</SelectItem>
                </SelectContent>
              </Select>
              <SearchField className="mt-2" placeholder="Search contacts…" value={contactSearch} onChange={setContactSearch} />
            </div>
            <ScrollArea className="flex-1">
              <div className="p-1.5">
                {/* Team group */}
                {(contactFilter === 'all' || contactFilter === 'admins' || contactFilter === 'techs') && (
                <div className="px-2 py-1.5">
                  <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Team</p>
                </div>
                )}
                <div className="space-y-0.5 mb-2">
                  {adminTechs.filter(t => {
                    if (contactFilter === 'admins') return t.roles?.includes('super_admin') || t.roles?.includes('dispatch_admin');
                    if (contactFilter === 'techs') return t.roles?.includes('field_technician') || t.roles?.includes('project_lead') || t.roles?.includes('project_manager');
                    if (contactFilter === 'clients') return false;
                    return true;
                  }).filter(matchesContact).map(t => {
                    const hasUnread = directMessages.some(m => m.senderId === t.id && m.receiverId === currentUser?.id && !m.read);
                    return (
                      <button
                        key={t.id}
                        onClick={() => { setSelectedUserId(t.id); markDMsRead(t.id); }}
                        className={cn(
                          'w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-center gap-2.5',
                          selectedUserId === t.id
                            ? 'bg-brand-red/10 text-brand-red'
                            : 'hover:bg-bg-tertiary text-text-muted hover:text-text-primary'
                        )}
                      >
                        <div className="w-6 h-6 rounded-full bg-bg-tertiary border border-border-sub flex items-center justify-center shrink-0">
                          <span className="text-[10px] font-bold">{(t.name || 'T').charAt(0)}</span>
                        </div>
                        <span className="text-[13px] font-medium truncate flex-1">{t.name}</span>
                        {hasUnread && <div className="w-2 h-2 rounded-full bg-brand-red shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                {contactQuery && ![...adminTechs, ...clientContacts].some(matchesContact) && (
                  <p className="px-3 py-6 text-center text-[12px] text-text-muted">No contacts match “{contactSearch}”.</p>
                )}
                {/* Clients group */}
                {clientContacts.filter(matchesContact).length > 0 && (contactFilter === 'all' || contactFilter === 'clients') && (
                  <>
                    <div className="h-px bg-border-sub mx-2 mb-2" />
                    <div className="px-2 py-1.5">
                      <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Clients</p>
                    </div>
                    <div className="space-y-0.5">
                      {clientContacts.filter(matchesContact).map(t => {
                        const hasUnread = directMessages.some(m => m.senderId === t.id && m.receiverId === currentUser?.id && !m.read);
                        return (
                          <button
                            key={t.id}
                            onClick={() => { setSelectedUserId(t.id); markDMsRead(t.id); }}
                            className={cn(
                              'w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-center gap-2.5',
                              selectedUserId === t.id
                                ? 'bg-brand-red/10 text-brand-red'
                                : 'hover:bg-bg-tertiary text-text-muted hover:text-text-primary'
                            )}
                          >
                            <div className="w-6 h-6 rounded-full bg-bg-tertiary border border-border-sub flex items-center justify-center shrink-0">
                              <span className="text-[10px] font-bold">{(t.name || 'C').charAt(0)}</span>
                            </div>
                            <span className="text-[13px] font-medium truncate flex-1">{t.name}</span>
                            {hasUnread && <div className="w-2 h-2 rounded-full bg-brand-red shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </ScrollArea>
          </div>

          {/* Thread */}
          <div className={cn("flex-1 border border-border-sub rounded-xl overflow-hidden bg-bg-secondary flex-col", selectedUserId ? "flex" : "hidden md:flex")}>
            {!selectedUserId ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <Users size={32} className="text-text-muted mx-auto mb-3" />
                  <p className="text-[13px] text-text-muted">Choose a contact to start a conversation</p>
                </div>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-border-sub shrink-0 flex items-center gap-2">
                  <button onClick={() => setSelectedUserId(null)} className="md:hidden text-text-muted hover:text-text-primary shrink-0">
                    <ArrowLeft size={16} />
                  </button>
                  <p className="text-[12px] font-bold text-text-primary truncate">
                    {[...adminTechs, ...clientContacts].find(t => t.id === selectedUserId)?.name || 'Unknown'}
                  </p>
                </div>
                <ScrollArea className="flex-1 p-4">
                  <div className="space-y-3">
                    {threadMessages.length === 0 ? (
                      <p className="text-[10px] text-text-muted text-center py-8 uppercase tracking-wider">No messages yet — say something!</p>
                    ) : (
                      threadMessages.map(m => {
                        const isMine = m.senderId === currentUser?.id;
                        return (
                          <div key={m.id} className={cn('flex', isMine ? 'justify-end' : 'justify-start')}>
                            <div className={cn(
                              'max-w-[70%] rounded-xl px-3 py-2.5 text-[11px] leading-relaxed',
                              isMine
                                ? 'bg-brand-red/10 border border-brand-red/20 text-text-primary'
                                : 'bg-bg-tertiary border border-border-sub text-text-secondary'
                            )}>
                              {m.body && <p>{m.body}</p>}
                              {m.invoiceReviewId && <Link href={invoiceReviewHref(m.invoiceReviewId, 'admin')}
                                className="mt-1 inline-block font-semibold text-brand-blue underline">Open invoice review</Link>}
                              {m.imageUrls?.map((url, i) => (
                                <img loading="lazy" decoding="async" key={i} src={url} alt="Attachment" className="mt-2 max-w-[200px] rounded-lg cursor-pointer" onClick={() => window.open(url, '_blank')} />
                              ))}
                              <p className="text-[10px] text-text-muted mt-1 font-bold uppercase tracking-wider">
                                {format(parseISO(m.timestamp || m.createdAt || new Date().toISOString()), 'h:mm a')}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={dmEndRef} />
                  </div>
                </ScrollArea>
                <div className="px-4 py-3 border-t border-border-sub shrink-0 space-y-2 bg-bg-primary">
                  {dmImageUrl && (
                    <div className="relative w-16 h-16 rounded-lg overflow-hidden border border-border-sub">
                      <img src={dmImageUrl} alt="Preview" className="w-full h-full object-cover" />
                      <button onClick={() => setDmImageUrl(null)} className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 flex items-center justify-center">
                        <X size={8} className="text-white" />
                      </button>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input type="file" ref={dmFileRef} accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, setDmImageUrl, dmFileRef); }} />
                    <button onClick={() => dmFileRef.current?.click()} disabled={imageUploading} className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg border border-border-main bg-bg-secondary hover:border-brand-red/60 transition-colors">
                      <Paperclip size={14} className="text-text-muted" />
                    </button>
                    <Input
                      placeholder="Type a message..."
                      value={dmBody}
                      onChange={e => setDmBody(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSendDM()}
                      className="h-9 text-[11px] bg-bg-secondary border-border-main flex-1"
                    />
                    <Button size="sm" onClick={handleSendDM} disabled={(!dmBody.trim() && !dmImageUrl) || sending || imageUploading} className="h-9 bg-brand-red hover:bg-brand-red/90 text-white">
                      <Send size={13} />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Project Comms Tab */}
      {activeTab === 'Project Comms' && (
        <div className="flex gap-4 h-[calc(100vh-280px)] min-h-[400px]">
          {/* Project List */}
          <div className={cn("w-full md:w-64 md:shrink-0 border border-border-sub rounded-xl overflow-hidden bg-bg-secondary flex-col", selectedProjectId ? "hidden md:flex" : "flex")}>
            <div className="px-3 py-2.5 border-b border-border-sub">
              <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider flex items-center gap-2">
                <Briefcase size={10} /> Projects
              </p>
            </div>
            <ScrollArea className="flex-1">
              <div className="p-1.5">
                {allProjects.length === 0 ? (
                  <p className="text-[10px] text-text-muted text-center py-6 uppercase tracking-wider">No projects yet</p>
                ) : (
                  <>
                    {activeProjects.length > 0 && (
                      <>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-brand-red px-2 pt-2 pb-0.5">Active</p>
                        {activeProjects.map(p => {
                          const lastMsg = getLastProjectMessage(p.id);
                          const unread = getProjectUnread(p.id);
                          return (
                            <button key={p.id} onClick={() => { setSelectedProjectId(p.id); markProjectRead(p.id); }} className={cn('w-full text-left px-3 py-2.5 rounded-lg transition-colors', selectedProjectId === p.id ? 'bg-brand-red/10 text-brand-red' : 'hover:bg-bg-tertiary text-text-muted hover:text-text-primary')}>
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[10px] font-bold uppercase tracking-wide truncate flex-1">{p.name}</p>
                                {unread > 0 && <span className="h-4 w-4 rounded-full bg-brand-red text-white text-[10px] font-bold flex items-center justify-center shrink-0">{unread}</span>}
                              </div>
                              <p className="text-[10px] text-text-muted truncate mt-0.5">{p.client}{p.location ? ` · ${p.location}` : ''}</p>
                              {lastMsg && <p className="text-[10px] text-text-muted/70 truncate mt-0.5">{lastMsg.body?.slice(0, 40) || (lastMsg.imageUrls?.length ? '📷 Image' : '')}</p>}
                            </button>
                          );
                        })}
                      </>
                    )}
                    {onHoldProjects.length > 0 && (
                      <>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-text-amber px-2 pt-3 pb-0.5">On hold</p>
                        {onHoldProjects.map(p => {
                          const lastMsg = getLastProjectMessage(p.id);
                          const unread = getProjectUnread(p.id);
                          return (
                            <button key={p.id} onClick={() => { setSelectedProjectId(p.id); markProjectRead(p.id); }} className={cn('w-full text-left px-3 py-2.5 rounded-lg transition-colors', selectedProjectId === p.id ? 'bg-brand-red/10 text-brand-red' : 'hover:bg-bg-tertiary text-text-muted hover:text-text-primary')}>
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[10px] font-bold uppercase tracking-wide truncate flex-1">{p.name}</p>
                                {unread > 0 && <span className="h-4 w-4 rounded-full bg-brand-red text-white text-[10px] font-bold flex items-center justify-center shrink-0">{unread}</span>}
                              </div>
                              <p className="text-[10px] text-text-muted truncate mt-0.5">{p.client}{p.location ? ` · ${p.location}` : ''}</p>
                              {lastMsg && <p className="text-[10px] text-text-muted/70 truncate mt-0.5">{lastMsg.body?.slice(0, 40) || (lastMsg.imageUrls?.length ? '📷 Image' : '')}</p>}
                            </button>
                          );
                        })}
                      </>
                    )}
                    {completedProjects.length > 0 && (
                      <>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted px-2 pt-3 pb-0.5">Completed</p>
                        {completedProjects.map(p => {
                          const lastMsg = getLastProjectMessage(p.id);
                          const unread = getProjectUnread(p.id);
                          return (
                            <button key={p.id} onClick={() => { setSelectedProjectId(p.id); markProjectRead(p.id); }} className={cn('w-full text-left px-3 py-2.5 rounded-lg transition-colors', selectedProjectId === p.id ? 'bg-brand-red/10 text-brand-red' : 'hover:bg-bg-tertiary text-text-muted hover:text-text-primary')}>
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[10px] font-bold uppercase tracking-wide truncate flex-1">{p.name}</p>
                                {unread > 0 && <span className="h-4 w-4 rounded-full bg-brand-red text-white text-[10px] font-bold flex items-center justify-center shrink-0">{unread}</span>}
                              </div>
                              <p className="text-[10px] text-text-muted truncate mt-0.5">{p.client}{p.location ? ` · ${p.location}` : ''}</p>
                              {lastMsg && <p className="text-[10px] text-text-muted/70 truncate mt-0.5">{lastMsg.body?.slice(0, 40) || (lastMsg.imageUrls?.length ? '📷 Image' : '')}</p>}
                            </button>
                          );
                        })}
                      </>
                    )}
                  </>
                )}
              </div>
            </ScrollArea>
          </div>

          {/* Message Thread */}
          <div className={cn("flex-1 border border-border-sub rounded-xl overflow-hidden bg-bg-secondary flex-col", selectedProjectId ? "flex" : "hidden md:flex")}>
            {!selectedProjectId ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <Briefcase size={32} className="text-text-muted mx-auto mb-3" />
                  <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Select a project to view its thread</p>
                </div>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-border-sub shrink-0 flex items-start gap-2">
                  <button onClick={() => setSelectedProjectId(null)} className="md:hidden text-text-muted hover:text-text-primary shrink-0 mt-0.5">
                    <ArrowLeft size={16} />
                  </button>
                  <div className="min-w-0">
                  <p className="text-[12px] font-bold text-text-primary truncate">
                    {selectedProject?.name || 'Unknown project'}
                  </p>
                  <p className="text-[11px] text-text-muted mt-0.5">
                    {selectedProject?.client}{selectedProject?.location ? ` · ${selectedProject.location}` : ''}
                  </p>
                  </div>
                </div>
                <ScrollArea className="flex-1 p-4">
                  <div className="space-y-3">
                    {projectMessages.length === 0 ? (
                      <p className="text-[10px] text-text-muted text-center py-8 uppercase tracking-wider">No messages yet — start the conversation!</p>
                    ) : (
                      projectMessages.map(m => {
                        const isMine = m.senderId === currentUser?.id;
                        const senderName = m.senderName || technicians.find(t => t.id === m.senderId)?.name || 'Unknown';
                        return (
                          <div key={m.id} className={cn('flex flex-col', isMine ? 'items-end' : 'items-start')}>
                            {!isMine && <p className="text-[10px] font-bold text-text-muted mb-0.5 ml-1">{senderName}</p>}
                            <div className={cn('max-w-[70%] rounded-xl px-3 py-2.5 text-[11px] leading-relaxed',
                              isMine ? 'bg-brand-red/10 border border-brand-red/20 text-text-primary' : 'bg-bg-tertiary border border-border-sub text-text-secondary'
                            )}>
                              {m.body && <p>{m.body}</p>}
                              {m.imageUrls?.map((url, i) => (
                                <img loading="lazy" decoding="async" key={i} src={url} alt="Attachment" className="mt-2 max-w-[200px] rounded-lg cursor-pointer" onClick={() => window.open(url, '_blank')} />
                              ))}
                              <p className="text-[10px] text-text-muted mt-1 font-bold uppercase tracking-wider">
                                {format(parseISO(m.timestamp || m.createdAt || new Date().toISOString()), 'h:mm a')}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={projEndRef} />
                  </div>
                </ScrollArea>
                <div className="px-4 py-3 border-t border-border-sub shrink-0 space-y-2 bg-bg-primary">
                  {projectImageUrl && (
                    <div className="relative w-16 h-16 rounded-lg overflow-hidden border border-border-sub">
                      <img src={projectImageUrl} alt="Preview" className="w-full h-full object-cover" />
                      <button onClick={() => setProjectImageUrl(null)} className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 flex items-center justify-center">
                        <X size={8} className="text-white" />
                      </button>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input type="file" ref={projFileRef} accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, setProjectImageUrl, projFileRef); }} />
                    <button onClick={() => projFileRef.current?.click()} disabled={imageUploading} className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg border border-border-main bg-bg-secondary hover:border-brand-red/60 transition-colors">
                      <Paperclip size={14} className="text-text-muted" />
                    </button>
                    <input
                      className="h-9 flex-1 rounded-md border border-border-main bg-bg-secondary px-3 text-[11px] outline-none focus:border-brand-red placeholder:text-text-muted"
                      placeholder="Type a project message..."
                      value={projectMessageBody}
                      onChange={e => setProjectMessageBody(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSendProjectMessage()}
                    />
                    <Button size="sm" onClick={handleSendProjectMessage} disabled={(!projectMessageBody.trim() && !projectImageUrl) || sending || imageUploading} className="h-9 bg-brand-red hover:bg-brand-red/90 text-white">
                      <Send size={13} />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Broadcast Dialog */}
      <Dialog open={isBroadcasting} onOpenChange={setIsBroadcasting}>
        <DialogContent className="bg-bg-elevated border-border-main max-w-lg">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Radio className="text-brand-red h-5 w-5" />
              <DialogTitle className="text-base font-semibold">New announcement</DialogTitle>
            </div>
            <DialogDescription className="text-[10px]">Send a message to all users in the selected portal.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Target</Label>
                <Select value={newMessage.targetPortal} onValueChange={(v: any) => setNewMessage(m => ({ ...m, targetPortal: v }))}>
                  <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-bg-elevated border-border-main">
                    <SelectItem value="all">Everyone</SelectItem>
                    <SelectItem value="tech">Technicians only</SelectItem>
                    <SelectItem value="client">Clients only</SelectItem>
                    <SelectItem value="admin">Office staff</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Priority</Label>
                <Select value={newMessage.type} onValueChange={(v: any) => setNewMessage(m => ({ ...m, type: v }))}>
                  <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-bg-elevated border-border-main">
                    <SelectItem value="info">Info</SelectItem>
                    <SelectItem value="warning">Warning</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                    <SelectItem value="success">Success</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Show again</Label>
              <Select value={newMessage.repeat || 'once'} onValueChange={(v: any) => setNewMessage(m => ({ ...m, repeat: v }))}>
                <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                <SelectContent className="bg-bg-elevated border-border-main">
                  <SelectItem value="once">Once (until Got it)</SelectItem>
                  <SelectItem value="open">Every time the app opens</SelectItem>
                  <SelectItem value="hourly">Every hour</SelectItem>
                  <SelectItem value="daily">Every day</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Expires after</Label>
              <Select value={durationHours} onValueChange={setDurationHours}>
                <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                <SelectContent className="bg-bg-elevated border-border-main">
                  <SelectItem value="4">4 hours</SelectItem>
                  <SelectItem value="24">24 hours</SelectItem>
                  <SelectItem value="48">48 hours</SelectItem>
                  <SelectItem value="72">72 hours</SelectItem>
                  <SelectItem value="168">1 week</SelectItem>
                </SelectContent>
              </Select>
            </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Subject *</Label>
              <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Subject…" value={newMessage.subject} onChange={e => setNewMessage(m => ({ ...m, subject: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Message *</Label>
              <Textarea className="min-h-[100px] text-[11px] bg-bg-secondary border-border-main resize-none" placeholder="Message body..." value={newMessage.body} onChange={e => setNewMessage(m => ({ ...m, body: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setIsBroadcasting(false)} className="text-[10px] font-bold">Cancel</Button>
            <Button size="sm" onClick={handleBroadcast} disabled={sending} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold">
              <Send size={12} className="mr-1.5" />
              {sending ? 'Sending…' : 'Send announcement'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
