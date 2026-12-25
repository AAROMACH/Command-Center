'use client';
import { ClientField, useClientDirectory } from '@/components/client-fields';
import { PageHeader } from '@/components/page-header';
import { StatCard, StatGrid } from '@/components/stat-card';
import { PageLoading } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { useClientSubscriptions, useServicePlans } from '@/hooks/use-billing';
import { isLiveSubscription, SUBSCRIPTION_STATUS_LABELS } from '@/lib/billing';
import { onSharedSnapshot } from '@/lib/shared-snapshot';

import { useState, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db } from '@/lib/firebase';
import { doc, onSnapshot, collection, query, where, addDoc, updateDoc, deleteDoc, getDocs } from 'firebase/firestore';
import type { Site, SiteNote, WorkOrder, Technician } from '@/lib/types';
import { isClient } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Building2, MapPin, User, Phone, Plus, Trash2, Clock, DollarSign, FileText, ChevronLeft, Activity, CheckCircle2, AlertTriangle, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { mergeJobs } from '@/lib/jobs';
import { displayDate } from '@/lib/display-date';
import { formatClock } from '@/lib/time-on-site';
import { cents } from '@/lib/display-money';

const TABS = ['Site Info', 'Assignment History', 'Pay History', 'Notes', 'Documents'] as const;
const TAB_LABELS: Record<string, string> = { 'Site Info': 'Site info', 'Assignment History': 'Job history', 'Pay History': 'Pay history' };
type Tab = typeof TABS[number];

export default function SiteDetailPage() {
  const params = useParams();
  const router = useRouter();
  const siteId = params.id as string;
  const [site, setSite] = useState<Site | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('Site Info');
  const [woDocs, setWoDocs] = useState<WorkOrder[]>([]);
  const [assignmentDocs, setAssignmentDocs] = useState<WorkOrder[]>([]);
  // Assigning a job moves it from workOrders into assignments — read both.
  const workOrders = useMemo(() => mergeJobs(woDocs, assignmentDocs), [woDocs, assignmentDocs]);
  const [notes, setNotes] = useState<SiteNote[]>([]);
  const [noteText, setNoteText] = useState('');
  const [saving, setSaving] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Site>>({});
  const dir = useClientDirectory();
  const [isEditing, setIsEditing] = useState(false);
  const [clientUser, setClientUser] = useState<Technician | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    const unsubSite = onSnapshot(doc(db, 'sites', siteId), (snap) => {
      if (snap.exists()) {
        const data = { ...snap.data(), id: snap.id } as Site;
        // The client's own site page is the current one (documents, invoices,
        // working notes). This one stays only for sites with no client account.
        const owner = (data as { clientId?: string }).clientId;
        if (owner) { router.replace(`/admin/clients/${owner}/sites/${siteId}`); return; }
        setSite(data);
        setEditForm(data);
      }
    });

    const unsubWO = onSnapshot(
      query(collection(db, 'workOrders'), where('siteId', '==', siteId)),
      (snap) => setWoDocs(snap.docs.map(d => ({ ...d.data(), id: d.id } as WorkOrder)))
    );
    const unsubAsg = onSnapshot(
      query(collection(db, 'assignments'), where('siteId', '==', siteId)),
      (snap) => setAssignmentDocs(snap.docs.map(d => ({ ...d.data(), id: d.id } as WorkOrder)))
    );

    const unsubNotes = onSnapshot(
      collection(db, 'sites', siteId, 'notes'),
      (snap) => {
        const ns = snap.docs.map(d => ({ ...d.data(), id: d.id } as SiteNote));
        setNotes(ns.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      },
      () => {},
    );

    return () => { unsubSite(); unsubWO(); unsubAsg(); unsubNotes(); };
  }, [siteId, router]);

  useEffect(() => {
    if (!site) return;
    const lookupId = (site as any).clientId || '';
    const lookupName = site.clientName || '';
    const unsubClient = onSharedSnapshot('users', snap => {
      const users = snap.docs.map(d => ({ ...d.data(), id: d.id } as Technician));
      // By id first, then by company name. There used to be a third
      // fallback — "any client" — so an unmatched site showed some other
      // client's details and subscription.
      const found = (lookupId && users.find(u => u.id === lookupId))
        || (lookupName && users.find(u => isClient(u) && (u.clientCompany === lookupName || u.name === lookupName)))
        || undefined;
      setClientUser(found || null);
    });
    return () => { unsubClient(); };
  }, [site?.clientName, (site as any)?.clientId]);

  const totalPay = useMemo(() =>
    workOrders.filter(wo => wo.status === 'completed').reduce((sum, wo) => sum + (wo.finalPay || wo.pay || 0), 0),
    [workOrders]
  );

  const handleSaveInfo = async () => {
    setSaving(true);
    try {
      await updateDoc(doc(db, 'sites', siteId), editForm);
      toast({ title: 'Site updated' });
      setIsEditing(false);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to update', description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const handleAddNote = async () => {
    if (!noteText.trim()) return;
    const currentUser = typeof window !== 'undefined' ? sessionStorage.getItem('currentUserName') || 'Admin' : 'Admin';
    try {
      await addDoc(collection(db, 'sites', siteId, 'notes'), {
        text: noteText.trim(),
        author: currentUser,
        createdAt: new Date().toISOString(),
      });
      setNoteText('');
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to add note', description: e.message });
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await deleteDoc(doc(db, 'sites', siteId, 'notes', noteId));
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Failed to delete note' });
    }
  };


  if (!site) {
    return (
      <PageLoading label="Loading site…" />
    );
  }

  const completedJobs = workOrders.filter(wo => wo.status === 'completed');
  const activeJobs = workOrders.filter(wo => wo.status !== 'completed');

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: '/admin/sites', label: 'Clients' }}
        eyebrow="Site"
        icon={Building2}
        title={site.name}
        subtitle={site.clientName || undefined}
        actions={<>
          <Badge variant={site.status === 'active' || !site.status ? 'approved' : 'draft'} className="h-6 px-3 text-[10px] font-semibold uppercase tracking-wide">
            {site.status || 'active'}
          </Badge>
          <Button size="sm" variant="outline" onClick={() => setIsEditing(true)} className="h-9">
            Edit site
          </Button>
        </>}
      />

      {/* Stats strip */}
      <StatGrid className="md:grid-cols-4 xl:grid-cols-4">
        <StatCard label="Total jobs" value={workOrders.length} icon={Activity} />
        <StatCard label="Completed" value={completedJobs.length} icon={CheckCircle2} tone="done" />
        <StatCard label="Active" value={activeJobs.length} icon={Clock} tone="progress" />
        <StatCard label="Total paid" value={`$${totalPay.toFixed(0)}`} icon={DollarSign} />
      </StatGrid>

      {/* Tabs */}
      <div className="flex gap-0 border-b border-border-sub -mt-2">
        {TABS.map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={cn(
              'text-[13px] font-medium px-4 py-3 border-b-2 transition-colors whitespace-nowrap',
              activeTab === tab
                ? 'border-brand-red text-brand-red'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            )}
          >
            {TAB_LABELS[tab] || tab}
          </button>
        ))}
      </div>

      {/* Site Info Tab */}
      {activeTab === 'Site Info' && (
        <div className="max-w-lg space-y-4">
          {isEditing ? (
            <>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-[12px] font-medium text-text-secondary">Site Name</Label>
                  <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" value={editForm.name || ''} onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px] font-medium text-text-secondary">Client</Label>
                  <ClientField value={editForm.clientName || ''} clientId={editForm.clientId} clients={dir.clients} className="h-9 text-[11px] bg-bg-secondary border-border-main"
                    onChange={(name, c) => setEditForm(f => ({ ...f, clientName: name, ...(c ? { clientId: c.id } : {}) }))} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px] font-medium text-text-secondary">Location</Label>
                  <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" value={editForm.location || ''} onChange={e => setEditForm(f => ({ ...f, location: e.target.value }))} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-[12px] font-medium text-text-secondary">Manager</Label>
                    <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" value={editForm.managerName || ''} onChange={e => setEditForm(f => ({ ...f, managerName: e.target.value }))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[12px] font-medium text-text-secondary">Phone</Label>
                    <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" value={editForm.managerPhone || ''} onChange={e => setEditForm(f => ({ ...f, managerPhone: e.target.value }))} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px] font-medium text-text-secondary">Status</Label>
                  <Select value={editForm.status || 'active'} onValueChange={v => setEditForm(f => ({ ...f, status: v as any }))}>
                    <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-bg-elevated border-border-main">
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="inactive">Inactive</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={handleSaveInfo} disabled={saving} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold">
                  {saving ? 'Saving...' : 'Save'}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setIsEditing(false); setEditForm(site); }} className="text-[10px] font-bold">
                  Cancel
                </Button>
              </div>
            </>
          ) : (
            <div className="bg-bg-secondary border border-border-sub rounded-xl p-4 space-y-3">
              <InfoRow icon={Building2} label="Site Name" value={site.name} />
              {site.clientName && <InfoRow icon={User} label="Client" value={site.clientName} />}
              <InfoRow icon={MapPin} label="Location" value={site.location} />
              {site.managerName && <InfoRow icon={User} label="Site Manager" value={site.managerName} />}
              {site.managerPhone && <InfoRow icon={Phone} label="Manager Phone" value={site.managerPhone} />}
            </div>
          )}

          {/* Subscription — read from the client's real subscription;
              managed on Service Plans (it used to cycle a status flag here). */}
          {clientUser && <SiteSubscriptionCard clientId={clientUser.id} />}
        </div>
      )}

      {/* Assignment History Tab */}
      {activeTab === 'Assignment History' && (
        <div className="space-y-2">
          {workOrders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-sub p-12 text-center">
              <p className="text-[13px] text-text-muted">No jobs linked to this site yet</p>
            </div>
          ) : (
            workOrders.map(wo => (
              <div key={wo.id} className="bg-bg-secondary border border-border-sub rounded-xl p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12px] font-bold text-text-primary truncate">{wo.title || wo.description || wo.id}</p>
                  <p className="text-[11px] text-text-muted mt-0.5">{displayDate(wo.scheduleDate)} {wo.scheduleTime && `· ${formatClock(wo.scheduleTime)}`}</p>
                </div>
                <StatusBadge kind="job" value={wo.status} />
              </div>
            ))
          )}
        </div>
      )}

      {/* Pay History Tab */}
      {activeTab === 'Pay History' && (
        <div className="space-y-4">
          <div className="bg-bg-secondary border border-green-border/20 rounded-xl p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">Total paid (completed jobs)</p>
              <p className="text-2xl font-bold tabular-nums text-text-green">${cents(totalPay)}</p>
            </div>
            <DollarSign size={24} className="text-text-green/30" />
          </div>
          <div className="space-y-2">
            {workOrders.filter(wo => wo.status === 'completed').map(wo => (
              <div key={wo.id} className="bg-bg-secondary border border-border-sub rounded-xl p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12px] font-bold text-text-primary truncate">{wo.title || wo.id}</p>
                  <p className="text-[11px] text-text-muted mt-0.5">{displayDate(wo.scheduleDate)}</p>
                </div>
                <p className="text-[12px] font-bold font-mono text-text-green shrink-0">${cents(wo.finalPay || wo.pay || 0)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notes Tab */}
      {activeTab === 'Notes' && (
        <div className="space-y-4 max-w-lg">
          <div className="space-y-2">
            <Textarea
              placeholder="Add a note..."
              value={noteText}
              onChange={e => setNoteText(e.target.value)}
              className="min-h-[80px] text-[11px] bg-bg-secondary border-border-main resize-none"
            />
            <Button size="sm" onClick={handleAddNote} disabled={!noteText.trim()} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold">
              <Plus size={11} className="mr-1.5" />
              Add Note
            </Button>
          </div>
          <div className="space-y-2">
            {notes.length === 0 ? (
              <p className="text-[13px] text-text-muted text-center py-8">No notes yet</p>
            ) : notes.map(note => (
              <div key={note.id} className="bg-bg-secondary border border-border-sub rounded-xl p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[12px] text-text-secondary leading-relaxed flex-1">{note.text}</p>
                  <button aria-label="Delete note" onClick={() => handleDeleteNote(note.id)} className="text-text-muted hover:text-text-red transition-colors shrink-0">
                    <Trash2 size={12} />
                  </button>
                </div>
                <p className="text-[11px] text-text-muted mt-2">
                  {note.author} · {note.createdAt ? format(parseISO(note.createdAt), 'MMM d, yyyy h:mm a') : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Documents Tab */}
      {activeTab === 'Documents' && (
        <div className="rounded-xl border border-dashed border-border-sub p-16 text-center">
          <FileText size={32} className="text-text-muted mx-auto mb-3" />
          <p className="text-[11px] font-bold text-text-muted">Document management</p>
          <p className="text-[11px] text-text-muted mt-1">File upload and document storage coming soon.</p>
        </div>
      )}
    </div>
  );
}

function InfoRow({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3">
      <Icon size={13} className="text-brand-red shrink-0 mt-0.5" />
      <div>
        <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">{label}</p>
        <p className="text-[12px] text-text-primary font-medium mt-0.5">{value}</p>
      </div>
    </div>
  );
}

function SiteSubscriptionCard({ clientId }: { clientId: string }) {
  const { subscriptions } = useClientSubscriptions(clientId);
  const { plans } = useServicePlans();
  const sub = subscriptions.find(isLiveSubscription) || subscriptions.find(x => x.status === 'pending');
  const plan = plans.find(p => p.id === sub?.planId);
  return (
    <div className="bg-bg-secondary border border-border-sub rounded-xl p-4 space-y-2">
      <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Service Plan</p>
      {sub ? (
        <>
          <div className="flex items-center gap-2">
            <p className="text-[12px] font-bold text-text-primary">{plan?.name || sub.planId}</p>
            <Badge variant={sub.status === 'active' ? 'approved' : sub.status === 'pending' ? 'inprogress' : 'draft'} className="text-[10px] h-5 px-2 font-semibold uppercase tracking-wide">
              {SUBSCRIPTION_STATUS_LABELS[sub.status]}
            </Badge>
          </div>
          {plan && <p className="text-[10px] text-text-muted">{plan.benefits.responseHours}h response · {plan.benefits.laborDiscountPct}% off labor</p>}
        </>
      ) : (
        <p className="text-[12px] text-text-muted">No plan.</p>
      )}
      <Link href="/admin/plans" className="text-[10px] font-bold text-brand-red hover:underline">Manage on Service Plans →</Link>
    </div>
  );
}

