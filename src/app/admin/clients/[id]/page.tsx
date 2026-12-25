'use client';
import { PageHeader } from '@/components/page-header';
import { PageLoading, EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { statusLabel } from '@/lib/status-styles';
import { invoicePaid, outstandingTotal } from '@/lib/invoice-balance';
import { AccountStatusBadge } from '@/app/admin/clients/account-status';

import { useState, useEffect, useMemo } from 'react';
import { usePaged, ListPager, PAGE_SIZES_LARGE, PAGE_SIZES_SMALL } from '@/components/list-pager';
import { useParams, useRouter } from 'next/navigation';
import { db } from '@/lib/firebase';
import { collection, doc, getDoc, onSnapshot, addDoc, updateDoc, setDoc, query, where, or, type Query, type DocumentData } from 'firebase/firestore';
import type { Technician, Site, Project, WorkOrder, Invoice, Quote, ClientDocument, ClientContact, SiteAccessInfo, ClientNote } from '@/lib/types';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
    ArrowLeft, Building2, Mail, Phone, MapPin, Briefcase,
    Receipt, Users, FileText, CheckCircle, AlertTriangle, Plus, DollarSign,
    Upload, Key, Shield, Lock, PenLine, User, ChevronRight, StickyNote,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { format, parseISO, differenceInDays } from 'date-fns';
import Link from 'next/link';
import { jobDateTimeValue, mergeJobs } from '@/lib/jobs';
import { money } from '@/lib/financial-summary';
import { paymentTermsLabel, normalizeTerms } from '@/lib/quote-deposit';
import { useAuth } from '@/contexts/auth-context';
import { StaffPicker } from '@/components/staff-picker';

const ACCOUNT_STATUS_OPTIONS = [
    { value: 'lead', label: 'Lead' },
    { value: 'prospect', label: 'Prospect' },
    { value: 'active', label: 'Active' },
    { value: 'vip', label: 'VIP' },
    { value: 'inactive', label: 'Inactive' },
    { value: 'on_hold', label: 'On hold' },
    { value: 'past_client', label: 'Past client' },
    { value: 'collections', label: 'Collections' },
    { value: 'do_not_service', label: 'Do not service' },
];


const CDOC_TYPE_LABELS: Record<string, string> = {
    contract: 'Contract', blueprint: 'Blueprint', compliance: 'Compliance',
    w9: 'W-9', insurance: 'Insurance', agreement: 'Agreement',
    permit: 'Permit', other: 'Other',
};

import { withAccountContact, isAccountContact } from '@/lib/client-contacts';
import { invoiceForJob, jobsAwaitingInvoice } from '@/lib/job-invoicing';
import { BillJobsDialog } from '@/components/job-invoice';
import { ClientLaborRatesEditor } from '@/components/client-labor-rates-editor';
import { normalizeClientLaborRates, validateClientLaborRates, type ClientLaborRate } from '@/lib/client-labor-rates';
import { invoiceTitle } from '@/lib/invoice-title';
import { DEFAULT_PAYMENT_TERMS, PAYMENT_TERMS } from '@/lib/quote-deposit';
import { displayDate } from '@/lib/display-date';

const CONTACT_TYPE_LABELS: Record<string, string> = {
    main: 'Main', billing: 'Billing', site: 'Site', emergency: 'Emergency',
    decision_maker: 'Decision Maker', accounts_payable: 'Accounts Payable',
    store_manager: 'Store Manager', regional_manager: 'Regional Manager',
};

export default function ClientWorkspacePage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const { user: me } = useAuth();
    const meId = me?.id || '';

    const [client, setClient] = useState<Technician | null>(null);
    const [sites, setSites] = useState<Site[]>([]);
    const [contacts, setContacts] = useState<ClientContact[]>([]);
    const [projects, setProjects] = useState<Project[]>([]);
    const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
    const [assignments, setAssignments] = useState<WorkOrder[]>([]);
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [quotes, setQuotes] = useState<Quote[]>([]);
    const [clientDocuments, setClientDocuments] = useState<ClientDocument[]>([]);
    const [clientNotes, setClientNotes] = useState<ClientNote[]>([]);
    const [accessInfo, setAccessInfo] = useState<Partial<SiteAccessInfo>>({});
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState('overview');

    // Note form
    const [noteText, setNoteText] = useState('');
    const [noteType, setNoteType] = useState<'client' | 'site'>('client');
    const [noteSiteId, setNoteSiteId] = useState('');
    const [addingNote, setAddingNote] = useState(false);

    // Contact form
    const [contactOpen, setContactOpen] = useState(false);
    const [contactForm, setContactForm] = useState({ name: '', title: '', phone: '', email: '', contactType: 'main', siteId: '', notes: '', ownerId: '', ownerName: '' });
    const [contactSaving, setContactSaving] = useState(false);
    const [contactFilter, setContactFilter] = useState<string>('all');
    const [contactSiteFilter, setContactSiteFilter] = useState<string>('all');
    const [contactSort, setContactSort] = useState<'name' | 'type' | 'site'>('name');

    // Document upload
    const [cdocOpen, setCdocOpen] = useState(false);
    const [cdocForm, setCdocForm] = useState({ name: '', documentType: 'other', expirationDate: '', notes: '' });
    const [cdocSaving, setCdocSaving] = useState(false);

    // Access info editing
    const [editingAccess, setEditingAccess] = useState(false);
    const [accessForm, setAccessForm] = useState<Partial<SiteAccessInfo>>({});
    const [accessSaving, setAccessSaving] = useState(false);

    // Jobs filter
    const [jobsStatusFilter, setJobsStatusFilter] = useState<string>('all');
    const [billOpen, setBillOpen] = useState(false);

    // Edit client
    const [editClientOpen, setEditClientOpen] = useState(false);
    const [editClientForm, setEditClientForm] = useState({
        name: '', company: '', email: '', phone: '', accountStatus: 'active',
        businessType: '', billingContactName: '', billingEmail: '', billingPhone: '',
        billingTerms: DEFAULT_PAYMENT_TERMS,
    });
    const [editClientSaving, setEditClientSaving] = useState(false);
    const [laborRates, setLaborRates] = useState<ClientLaborRate[]>([]);
    const [laborRatesError, setLaborRatesError] = useState<string | null>(null);

    useEffect(() => {
        if (!id) return;

        getDoc(doc(db, 'users', id)).then(snap => {
            if (snap.exists()) setClient({ ...snap.data(), id: snap.id } as Technician);
            setLoading(false);
        });

        const unsubNotes = onSnapshot(collection(db, `users/${id}/clientNotes`), snap => {
            const notes = snap.docs.map(d => ({ ...d.data(), id: d.id } as ClientNote));
            setClientNotes(notes.sort((a, b) => {
                if (a.isPinned && !b.isPinned) return -1;
                if (!a.isPinned && b.isPinned) return 1;
                return (b.createdAt || '').localeCompare(a.createdAt || '');
            }));
        });
        const unsubCDocs = onSnapshot(collection(db, `users/${id}/clientDocuments`), snap => {
            setClientDocuments(snap.docs.map(d => ({ ...d.data(), id: d.id } as ClientDocument)));
        });
        const unsubContacts = onSnapshot(collection(db, `users/${id}/contacts`), snap => {
            setContacts(snap.docs.map(d => ({ ...d.data(), id: d.id } as ClientContact)));
        });
        const unsubAccess = onSnapshot(doc(db, `users/${id}/accessInfo/main`), snap => {
            if (snap.exists()) setAccessInfo(snap.data() as Partial<SiteAccessInfo>);
        });
        return () => { unsubNotes(); unsubCDocs(); unsubContacts(); unsubAccess(); };
    }, [id]);

    const clientName = client?.clientCompany || client?.name || '';

    // Only this client's records — these used to stream every client's
    // sites, projects, work orders, invoices and quotes and filter here.
    // Records link by id or (older ones) by company name, so match either.
    useEffect(() => {
        if (!id || loading) return;
        const byIdOrName = (nameField: string) => clientName
            ? or(where('clientId', '==', id), where(nameField, '==', clientName))
            : or(where('clientId', '==', id));
        const listen = <T,>(name: string, q: Query<DocumentData>, set: (rows: T[]) => void) =>
            onSnapshot(q, snap => set(snap.docs.map(d => ({ ...d.data(), id: d.id } as T))), () => set([]));
        const unsubs = [
            listen<Site>('sites', query(collection(db, 'sites'), byIdOrName('clientName')), setSites),
            listen<Invoice>('invoices', query(collection(db, 'invoices'), byIdOrName('clientName')), setInvoices),
            listen<Quote>('quotes', query(collection(db, 'quotes'), byIdOrName('customerName')), setQuotes),
        ];
        if (clientName) {
            unsubs.push(
                listen<Project>('projects', query(collection(db, 'projects'), where('client', '==', clientName)), setProjects),
                listen<WorkOrder>('workOrders', query(collection(db, 'workOrders'), where('clientName', '==', clientName)), setWorkOrders),
                // Assigning a job moves it from workOrders into assignments.
                listen<WorkOrder>('assignments', query(collection(db, 'assignments'), where('clientName', '==', clientName)), setAssignments),
            );
        } else {
            setProjects([]);
            setWorkOrders([]);
            setAssignments([]);
        }
        return () => unsubs.forEach(u => u());
    }, [id, clientName, loading]);

    const clientSites = useMemo(() => sites.filter(s => s.clientName === clientName || s.clientId === id), [sites, clientName, id]);
    const clientProjects = useMemo(() => projects.filter(p => p.client === clientName), [projects, clientName]);
    const clientWOs = useMemo(() => mergeJobs(workOrders, assignments).filter(wo => wo.clientName === clientName), [workOrders, assignments, clientName]);
    const clientInvoices = useMemo(() => invoices.filter(inv => inv.clientName === clientName || inv.clientId === id), [invoices, clientName, id]);
    const clientQuotes = useMemo(() => quotes.filter(q => q.customerName === clientName || q.clientId === id), [quotes, clientName, id]);

    /**
     * Every contact on the account, whatever site they belong to — the site is
     * a column and a filter, never a reason to leave someone out. The account
     * holder is included for clients created before a contact row was seeded
     * at creation, so this is not empty for the person whose name and email
     * were typed in when the client was made.
     */
    const allContacts = useMemo(() => withAccountContact(client, contacts), [client, contacts]);

    const filteredContacts = useMemo(() => {
        const bySite = contactSiteFilter === 'all'
            ? allContacts
            : contactSiteFilter === 'none'
                ? allContacts.filter((c: ClientContact) => !c.siteId)
                : allContacts.filter((c: ClientContact) => c.siteId === contactSiteFilter);

        const byType = contactFilter === 'all' ? bySite
            : contactFilter === 'mine' ? bySite.filter((c: ClientContact) => c.ownerId && c.ownerId === meId)
            : bySite.filter((c: ClientContact) => c.contactType === contactFilter);

        const siteName = (c: ClientContact) =>
            c.siteId ? (clientSites.find((s: Site) => s.id === c.siteId)?.name || c.siteId) : '';

        return [...byType].sort((a: ClientContact, b: ClientContact) => {
            switch (contactSort) {
                case 'type': return (CONTACT_TYPE_LABELS[a.contactType] || a.contactType)
                    .localeCompare(CONTACT_TYPE_LABELS[b.contactType] || b.contactType)
                    || a.name.localeCompare(b.name);
                case 'site': return siteName(a).localeCompare(siteName(b)) || a.name.localeCompare(b.name);
                // Primary first, then by name — the default a person expects.
                default: return Number(!!b.isPrimary) - Number(!!a.isPrimary) || a.name.localeCompare(b.name);
            }
        });
    }, [allContacts, contactFilter, contactSiteFilter, contactSort, clientSites, meId]);

    /** Finished work for this client that nobody has billed yet. */
    const awaitingInvoice = useMemo(
        () => jobsAwaitingInvoice(clientWOs, clientInvoices),
        [clientWOs, clientInvoices]);

    const filteredJobs = useMemo(() => {
        if (jobsStatusFilter === 'all') return clientWOs;
        if (jobsStatusFilter === 'open') return clientWOs.filter(wo => wo.status !== 'completed');
        if (jobsStatusFilter === 'completed') return clientWOs.filter(wo => wo.status === 'completed');
        // Finished work nobody has billed, and work already on an invoice.
        if (jobsStatusFilter === 'to_invoice') return awaitingInvoice;
        if (jobsStatusFilter === 'invoiced') return clientWOs.filter((wo: WorkOrder) => !!invoiceForJob(wo.id, clientInvoices));
        return clientWOs.filter(wo => wo.status === jobsStatusFilter);
    }, [clientWOs, jobsStatusFilter, awaitingInvoice, clientInvoices]);
    const jobsPager = usePaged(filteredJobs, PAGE_SIZES_LARGE, 'client-jobs', [jobsStatusFilter]);

    const stats = useMemo(() => ({
        openWOs: clientWOs.filter(wo => wo.status !== 'completed').length,
        completedWOs: clientWOs.filter(wo => wo.status === 'completed').length,
        // Owed and received, both at what's actually been collected — a
        // part-paid invoice owes its balance and has paid the rest.
        outstandingBalance: outstandingTotal(clientInvoices),
        totalRevenue: clientInvoices.reduce((s, inv) => s + invoicePaid(inv), 0),
        lastJobDate: clientWOs.filter(wo => wo.status === 'completed' && wo.scheduleDate).sort((a, b) => jobDateTimeValue(b.scheduleDate, b.scheduleTime) - jobDateTimeValue(a.scheduleDate, a.scheduleTime))[0]?.scheduleDate || null,
    }), [clientWOs, clientInvoices]);

    const handleAddNote = async () => {
        if (!noteText.trim() || !id) return;
        setAddingNote(true);
        try {
            await addDoc(collection(db, `users/${id}/clientNotes`), {
                text: noteText.trim(),
                createdBy: 'Admin',
                createdAt: new Date().toISOString(),
                noteType,
                relatedSiteId: noteType === 'site' ? noteSiteId : null,
                isPinned: false,
                visibility: 'internal',
            });
            setNoteText('');
            setNoteType('client');
            setNoteSiteId('');
        } finally {
            setAddingNote(false);
        }
    };

    const handleAddContact = async () => {
        if (!contactForm.name || !id) return;
        setContactSaving(true);
        try {
            await addDoc(collection(db, `users/${id}/contacts`), {
                ...contactForm,
                clientId: id,
                createdAt: new Date().toISOString(),
            });
            setContactOpen(false);
            setContactForm({ name: '', title: '', phone: '', email: '', contactType: 'main', siteId: '', notes: '', ownerId: '', ownerName: '' });
        } finally {
            setContactSaving(false);
        }
    };

    const handleUploadCDoc = async () => {
        if (!cdocForm.name || !id) return;
        setCdocSaving(true);
        try {
            await addDoc(collection(db, `users/${id}/clientDocuments`), {
                name: cdocForm.name,
                documentType: cdocForm.documentType,
                fileUrl: '#',
                uploadedBy: 'Admin',
                uploadedAt: new Date().toISOString(),
                expirationDate: cdocForm.expirationDate || null,
                notes: cdocForm.notes || null,
            });
            setCdocOpen(false);
            setCdocForm({ name: '', documentType: 'other', expirationDate: '', notes: '' });
        } finally {
            setCdocSaving(false);
        }
    };

    const handleSaveAccess = async () => {
        if (!id) return;
        setAccessSaving(true);
        try {
            await setDoc(doc(db, `users/${id}/accessInfo/main`), {
                ...accessForm,
                clientId: id,
                updatedAt: new Date().toISOString(),
            }, { merge: true });
            setEditingAccess(false);
        } finally {
            setAccessSaving(false);
        }
    };

    const openEditClient = () => {
        if (!client) return;
        setEditClientForm({
            name: client.name || '',
            company: client.clientCompany || '',
            email: client.email || '',
            phone: client.phone || '',
            accountStatus: client.accountStatus || 'active',
            businessType: client.businessType || '',
            billingContactName: client.billingDetails?.contactName || '',
            billingEmail: client.billingEmail || client.billingDetails?.email || '',
            billingPhone: client.billingDetails?.phone || '',
            billingTerms: normalizeTerms(client.billingDetails?.terms) || DEFAULT_PAYMENT_TERMS,
        });
        setLaborRates(normalizeClientLaborRates(client.clientLaborRates));
        setLaborRatesError(null);
        setEditClientOpen(true);
    };

    const handleSaveClient = async () => {
        if (!id) return;
        // A half-filled rate row looks saved on screen, so it is reported
        // rather than quietly dropped.
        const { rates, error } = validateClientLaborRates(laborRates);
        if (error) { setLaborRatesError(error); return; }
        setLaborRatesError(null);
        setEditClientSaving(true);
        try {
            await updateDoc(doc(db, 'users', id), {
                name: editClientForm.name,
                clientCompany: editClientForm.company,
                email: editClientForm.email,
                phone: editClientForm.phone,
                accountStatus: editClientForm.accountStatus,
                businessType: editClientForm.businessType,
                // The address money mail goes to, kept apart from the person
                // we deal with: the manager on site rarely pays the bills.
                billingEmail: editClientForm.billingEmail.trim(),
                billingDetails: {
                    ...(client?.billingDetails || {}),
                    contactName: editClientForm.billingContactName.trim(),
                    email: editClientForm.billingEmail.trim(),
                    phone: editClientForm.billingPhone.trim(),
                    terms: editClientForm.billingTerms,
                },
                clientLaborRates: rates,
                updatedAt: new Date().toISOString(),
            });
            setClient(prev => prev ? {
                ...prev,
                businessType: editClientForm.businessType,
                billingEmail: editClientForm.billingEmail.trim(),
                billingDetails: {
                    ...(prev.billingDetails || {}),
                    contactName: editClientForm.billingContactName.trim(),
                    email: editClientForm.billingEmail.trim(),
                    phone: editClientForm.billingPhone.trim(),
                    terms: editClientForm.billingTerms,
                },
                name: editClientForm.name,
                clientCompany: editClientForm.company,
                email: editClientForm.email,
                phone: editClientForm.phone,
                accountStatus: editClientForm.accountStatus as Technician['accountStatus'],
                clientLaborRates: rates,
            } : prev);
            setEditClientOpen(false);
        } finally {
            setEditClientSaving(false);
        }
    };

    if (loading) {
        return <PageLoading label="Loading client…" />;
    }

    if (!client) {
        return (
            <EmptyState icon={AlertTriangle} title="Client not found" description="This client may have been removed."
                action={<Button variant="outline" size="sm" onClick={() => router.push('/admin/sites')}><ArrowLeft size={14} className="mr-2" /> Back to clients</Button>} />
        );
    }

    const tabTriggerClass = "tab-underline";
    const currentAccountStatus = client.accountStatus || 'active';

    return (
        <div className="space-y-5">
            <PageHeader
                back={{ href: '/admin/sites', label: 'Clients' }}
                eyebrow="Client"
                icon={Building2}
                title={<span className="inline-flex flex-wrap items-center gap-3">{clientName || 'Unnamed client'}<AccountStatusBadge status={currentAccountStatus} /></span>}
                subtitle={client.name && client.clientCompany ? client.name : undefined}
                actions={
                    <Button size="sm" variant="outline" className="h-9" onClick={openEditClient}>
                        <PenLine size={14} className="mr-1.5" /> Edit client
                    </Button>
                }
            />

            {/* Client hero */}
            <div className="flex flex-col md:flex-row gap-5 p-5 rounded-xl border border-border-main bg-bg-secondary shadow-sm">
                <div className="h-16 w-16 rounded-xl bg-brand-red/10 border border-brand-red/20 flex items-center justify-center shrink-0">
                    <Building2 size={24} className="text-brand-red" />
                </div>
                <div className="flex-1 space-y-3">
                    <div className="flex flex-wrap gap-4">
                        {client.email && (
                            <a href={`mailto:${client.email}`} className="flex items-center gap-2 text-[12px] text-text-secondary hover:text-brand-red transition-colors">
                                <Mail size={12} className="text-text-muted" />{client.email}
                            </a>
                        )}
                        {client.phone && (
                            <a href={`tel:${client.phone}`} className="flex items-center gap-2 text-[12px] text-text-secondary hover:text-brand-red transition-colors">
                                <Phone size={12} className="text-text-muted" />{client.phone}
                            </a>
                        )}
                    </div>
                    {client.billingDetails && (
                        <p className="text-[11px] text-text-muted">
                            Billing: {paymentTermsLabel(normalizeTerms(client.billingDetails.terms))}{client.accountManager?.name ? ` · Account manager: ${client.accountManager.name}` : ''}
                        </p>
                    )}
                </div>
                <div className="flex flex-wrap md:flex-col gap-2 md:w-48 shrink-0">
                    {[
                        { label: 'Open jobs', value: stats.openWOs, color: 'text-text-amber', tab: 'jobs', filter: 'open' },
                        // Money sitting on finished work nobody has billed.
                        { label: 'To invoice', value: awaitingInvoice.length, color: awaitingInvoice.length ? 'text-accent-gold' : 'text-text-muted', tab: 'jobs', filter: 'to_invoice' },
                        { label: 'Outstanding', value: `$${stats.outstandingBalance.toFixed(0)}`, color: 'text-text-red', tab: 'invoices', filter: '' },
                        { label: 'Revenue', value: `$${stats.totalRevenue.toFixed(0)}`, color: 'text-text-green', tab: 'invoices', filter: '' },
                    ].map(kpi => (
                        <button
                            key={kpi.label}
                            type="button"
                            onClick={() => { setActiveTab(kpi.tab); if (kpi.filter) setJobsStatusFilter(kpi.filter); }}
                            className="flex-1 p-2.5 rounded-lg bg-bg-primary border border-border-sub text-center transition-colors hover:border-brand-red/40"
                        >
                            <p className={cn('text-[16px] font-bold tabular-nums', kpi.color)}>{kpi.value}</p>
                            <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">{kpi.label}</p>
                        </button>
                    ))}
                </div>
            </div>

            {/* Tabs */}
            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <div className="overflow-x-auto">
                    <TabsList className="grid grid-cols-3 sm:flex border-b border-border-sub bg-transparent rounded-none h-auto p-0 gap-x-3 gap-y-1 sm:gap-6 mb-6 w-full sm:min-w-max">
                        {[
                            { value: 'overview', label: 'Overview' },
                            { value: 'sites', label: `Sites (${clientSites.length})` },
                            { value: 'contacts', label: `Contacts (${allContacts.length})` },
                            { value: 'jobs', label: `Jobs (${clientWOs.length})` },
                            { value: 'quotes', label: `Quotes (${clientQuotes.length})` },
                            { value: 'invoices', label: `Invoices (${clientInvoices.length})` },
                            { value: 'notes', label: `Notes (${clientNotes.length})` },
                            { value: 'documents', label: `Documents (${clientDocuments.length})` },
                            { value: 'accessInfo', label: 'Access info' },
                        ].map(tab => (
                            <TabsTrigger key={tab.value} value={tab.value} className={tabTriggerClass}>{tab.label}</TabsTrigger>
                        ))}
                    </TabsList>
                </div>

                {/* Overview */}
                <TabsContent value="overview" className="m-0">
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                        <div className="lg:col-span-2 space-y-5">
                            <div>
                                <h3 className="text-[13px] font-semibold text-text-primary border-b border-border-sub pb-2 mb-3">Recent jobs</h3>
                                {clientWOs.length === 0
                                    ? <p className="text-[12px] text-text-muted py-3">No jobs yet</p>
                                    : clientWOs.slice(0, 5).map(wo => (
                                        <Link key={wo.id} href={`/admin/assignments/${wo.id}`} className="flex items-center justify-between p-2.5 rounded-lg border border-border-sub bg-bg-secondary hover:border-brand-red/30 transition-colors mb-2 group">
                                            <div className="min-w-0">
                                                <p className="text-[12px] font-bold text-text-primary truncate group-hover:text-brand-red transition-colors">{wo.title || wo.description}</p>
                                                <p className="text-[11px] text-text-muted">{displayDate(wo.scheduleDate, 'TBD')} · {wo.location}</p>
                                            </div>
                                            <StatusBadge kind="job" value={wo.status} className="ml-2" />
                                        </Link>
                                    ))}
                            </div>
                            <div>
                                <h3 className="text-[13px] font-semibold text-text-primary border-b border-border-sub pb-2 mb-3">Active projects</h3>
                                {clientProjects.filter(p => p.status === 'active').length === 0
                                    ? <p className="text-[12px] text-text-muted py-3">No active projects</p>
                                    : clientProjects.filter(p => p.status === 'active').map(p => (
                                        <div key={p.id} className="flex items-center justify-between p-2.5 rounded-lg border border-border-sub bg-bg-secondary mb-2">
                                            <div className="min-w-0">
                                                <p className="text-[12px] font-bold text-text-primary truncate">{p.name}</p>
                                                <p className="text-[11px] text-text-muted">{p.location} · {p.phases?.length || 0} phase{p.phases?.length !== 1 ? 's' : ''}</p>
                                            </div>
                                            <Badge variant="active" className="text-[10px] h-4 shrink-0">Active</Badge>
                                        </div>
                                    ))}
                            </div>
                        </div>
                        <div className="space-y-5">
                            <div>
                                <h3 className="text-[13px] font-semibold text-text-primary border-b border-border-sub pb-2 mb-3">Sites ({clientSites.length})</h3>
                                {clientSites.slice(0, 5).map(s => (
                                    <Link key={s.id} href={`/admin/clients/${id}/sites/${s.id}`} className="flex items-center gap-2 p-2 rounded-lg hover:bg-bg-secondary transition-colors mb-1 group">
                                        <MapPin size={10} className="text-brand-red shrink-0" />
                                        <p className="text-[12px] font-bold text-text-primary group-hover:text-brand-red transition-colors truncate">{s.name}</p>
                                    </Link>
                                ))}
                            </div>
                            <div>
                                <h3 className="text-[13px] font-semibold text-text-primary border-b border-border-sub pb-2 mb-3">Outstanding invoices</h3>
                                {clientInvoices.filter(i => i.status !== 'paid' && i.status !== 'void').slice(0, 4).map(inv => (
                                    <div key={inv.id} className="flex items-center justify-between p-2 rounded-lg border border-border-sub bg-bg-secondary mb-1">
                                        <div>
                                            <p className="text-[12px] font-bold text-text-primary">{invoiceTitle(inv) || inv.invoiceNumber}</p>
                                            {invoiceTitle(inv) && <p className="text-[11px] text-text-muted">{inv.invoiceNumber}</p>}
                                            <p className="text-[10px] text-text-muted">Due {inv.dueDate}</p>
                                        </div>
                                        <div className="text-right">
                                            <p className="text-[11px] font-bold text-text-red font-mono">${inv.total}</p>
                                            <StatusBadge kind="invoice" value={inv.status} />
                                        </div>
                                    </div>
                                ))}
                                {clientInvoices.filter(i => i.status !== 'paid' && i.status !== 'void').length === 0 &&
                                    <p className="text-[12px] text-text-muted py-2">No outstanding invoices</p>}
                            </div>
                            {stats.lastJobDate && (
                                <div className="p-3 rounded-lg border border-border-sub bg-bg-secondary">
                                    <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Last Job Date</p>
                                    <p className="text-[12px] font-bold text-text-primary mt-0.5">{stats.lastJobDate}</p>
                                </div>
                            )}
                        </div>
                    </div>
                </TabsContent>

                {/* Sites */}
                <TabsContent value="sites" className="m-0">
                    {clientSites.length === 0
                        ? <p className="text-[12px] text-text-muted py-8 text-center">No sites for this client yet</p>
                        : <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {clientSites.map(s => {
                                const siteJobs = clientWOs.filter(wo => wo.location === s.location || wo.location === s.name);
                                const openSiteJobs = siteJobs.filter(wo => wo.status !== 'completed').length;
                                const lastService = siteJobs.filter(wo => wo.status === 'completed').sort((a, b) => jobDateTimeValue(b.scheduleDate, b.scheduleTime) - jobDateTimeValue(a.scheduleDate, a.scheduleTime))[0]?.scheduleDate;
                                return (
                                    <Link key={s.id} href={`/admin/clients/${id}/sites/${s.id}`} className="p-4 rounded-xl border border-border-sub bg-bg-secondary hover:border-brand-red transition-colors group flex flex-col gap-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-[12px] font-bold text-text-primary group-hover:text-brand-red transition-colors truncate">{s.name}</p>
                                                {s.location && <p className="flex items-center gap-1 text-[11px] text-text-muted mt-0.5"><MapPin size={9} />{s.location}</p>}
                                            </div>
                                            <Badge variant={s.status === 'active' || !s.status ? 'approved' : 'draft'} className="text-[10px] h-5 shrink-0 font-semibold uppercase tracking-wide">{s.status || 'active'}</Badge>
                                        </div>
                                        {s.managerName && <p className="flex items-center gap-1 text-[11px] text-text-muted"><User size={9} />{s.managerName}</p>}
                                        <div className="flex items-center gap-4 pt-1 border-t border-border-sub">
                                            <div className="text-center">
                                                <p className={cn('text-[13px] font-bold font-mono', openSiteJobs > 0 ? 'text-text-amber' : 'text-text-muted')}>{openSiteJobs}</p>
                                                <p className="text-[10px] font-bold text-text-muted">Open Jobs</p>
                                            </div>
                                            {lastService && (
                                                <div>
                                                    <p className="text-[11px] font-bold text-text-muted">Last service</p>
                                                    <p className="text-[12px] text-text-secondary">{lastService}</p>
                                                </div>
                                            )}
                                        </div>
                                    </Link>
                                );
                            })}
                        </div>}
                </TabsContent>

                {/* Contacts */}
                <TabsContent value="contacts" className="m-0">
                    <div className="flex items-center justify-between mb-4 gap-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                            {['all', 'mine', 'main', 'billing', 'accounts_payable', 'site', 'emergency', 'decision_maker'].map(f => (
                                <button
                                    key={f}
                                    onClick={() => setContactFilter(f)}
                                    className={cn('text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-full border transition-colors whitespace-nowrap',
                                        contactFilter === f
                                            ? 'bg-brand-red text-white border-brand-red'
                                            : 'bg-bg-primary text-text-muted border-border-sub hover:border-border-main'
                                    )}
                                >
                                    {f === 'all' ? 'All' : f === 'mine' ? 'Mine' : CONTACT_TYPE_LABELS[f] || f}
                                </button>
                            ))}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            {/* Site narrows the list; it never decides who is in it. */}
                            {clientSites.length > 0 && (
                                <select
                                    value={contactSiteFilter}
                                    onChange={e => setContactSiteFilter(e.target.value)}
                                    className="h-8 rounded-md border border-border-sub bg-bg-primary px-2 text-[11px] text-text-secondary"
                                >
                                    <option value="all">All sites</option>
                                    <option value="none">No site</option>
                                    {clientSites.map((st: Site) => (
                                        <option key={st.id} value={st.id}>{st.name || st.location}</option>
                                    ))}
                                </select>
                            )}
                            <select
                                value={contactSort}
                                onChange={e => setContactSort(e.target.value as 'name' | 'type' | 'site')}
                                className="h-8 rounded-md border border-border-sub bg-bg-primary px-2 text-[11px] text-text-secondary"
                            >
                                <option value="name">Sort: Name</option>
                                <option value="type">Sort: Type</option>
                                <option value="site">Sort: Site</option>
                            </select>
                            <Button size="sm" className="h-8 text-[10px] font-bold bg-brand-red hover:bg-brand-red/90 text-white shrink-0" onClick={() => setContactOpen(true)}>
                                <Plus size={11} className="mr-1.5" /> Add Contact
                            </Button>
                        </div>
                    </div>
                    {filteredContacts.length === 0
                        ? <p className="text-[12px] text-text-muted py-8 text-center">
                            {allContacts.length === 0
                                ? 'No contacts yet. Add one, or set the client\u2019s own name and email on their profile.'
                                : 'No contacts match that filter.'}
                          </p>
                        : <div className="rounded-xl border border-border-sub overflow-hidden">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-border-sub">
                                        <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Name</TableHead>
                                        <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Phone</TableHead>
                                        <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Email</TableHead>
                                        <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Type</TableHead>
                                        <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Site</TableHead>
                                        <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Our contact</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {filteredContacts.map(c => (
                                        <TableRow key={c.id} className="border-border-sub">
                                            <TableCell>
                                                <p className="text-[12px] font-bold text-text-primary">
                                                    {c.name}
                                                    {c.isPrimary && <span className="ml-1.5 text-[10px] font-normal text-accent-gold">primary</span>}
                                                </p>
                                                {/* Says where this row comes from: it is the
                                                    account itself, edited in the profile. */}
                                                {isAccountContact(c)
                                                    ? <p className="text-[11px] text-text-muted">From the account — edit in the profile</p>
                                                    : c.title && <p className="text-[11px] text-text-muted">{c.title}</p>}
                                            </TableCell>
                                            <TableCell className="text-[12px] text-text-secondary">{c.phone || '—'}</TableCell>
                                            <TableCell className="text-[12px] text-text-secondary">{c.email || '—'}</TableCell>
                                            <TableCell>
                                                <Badge variant="scheduled" className="text-[10px] h-4">{CONTACT_TYPE_LABELS[c.contactType] || c.contactType}</Badge>
                                            </TableCell>
                                            <TableCell className="text-[11px] text-text-muted">
                                                {c.siteId ? clientSites.find(s => s.id === c.siteId)?.name || c.siteId : '—'}
                                            </TableCell>
                                            <TableCell className="text-[11px] text-text-muted">
                                                {c.ownerId === meId ? <span className="font-semibold text-text-primary">You</span> : c.ownerName || '—'}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>}
                </TabsContent>

                {/* Jobs */}
                <TabsContent value="jobs" className="m-0">
                    <div className="flex flex-wrap items-center gap-2 mb-4">
                        {/* Bill the finished work from here, rather than going
                            to Financials and picking the client again. */}
                        {awaitingInvoice.length > 0 && (
                            <Button size="sm" className="order-last ml-auto h-8 bg-brand-red text-[10px] font-bold text-white hover:bg-brand-red/90"
                                onClick={() => setBillOpen(true)}>
                                <FileText size={11} className="mr-1.5" />
                                Batch invoice ({awaitingInvoice.length})
                            </Button>
                        )}
                        {[
                            { value: 'all', label: 'All' },
                            { value: 'open', label: 'Open' },
                            { value: 'completed', label: 'Completed' },
                            { value: 'unassigned', label: 'Unassigned' },
                            { value: 'to_invoice', label: `To invoice${awaitingInvoice.length ? ` (${awaitingInvoice.length})` : ''}` },
                            { value: 'invoiced', label: 'Invoiced' },
                        ].map(f => (
                            <button
                                key={f.value}
                                onClick={() => setJobsStatusFilter(f.value)}
                                className={cn('text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-full border transition-colors whitespace-nowrap',
                                    jobsStatusFilter === f.value
                                        ? 'bg-brand-red text-white border-brand-red'
                                        : 'bg-bg-primary text-text-muted border-border-sub hover:border-border-main'
                                )}
                            >
                                {f.label}
                            </button>
                        ))}
                    </div>
                    {filteredJobs.length === 0
                        ? <p className="text-[12px] text-text-muted py-8 text-center">No jobs match filter</p>
                        : <div className="space-y-2">
                            {jobsPager.items.map(wo => (
                                <Link key={wo.id} href={`/admin/assignments/${wo.id}`} className="flex items-center justify-between p-3.5 rounded-xl border border-border-sub bg-bg-secondary hover:border-brand-red/30 transition-colors group">
                                    <div className="min-w-0">
                                        <p className="text-[12px] font-bold text-text-primary group-hover:text-brand-red transition-colors truncate">{wo.title || wo.description}</p>
                                        <p className="text-[11px] text-text-muted">{displayDate(wo.scheduleDate, 'TBD')} · {wo.location}</p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="text-[12px] font-bold font-mono text-text-primary">${wo.pay}</span>
                                        <StatusBadge kind="job" value={wo.status} />
                                        <ChevronRight size={12} className="text-text-muted group-hover:text-text-primary" />
                                    </div>
                                </Link>
                            ))}
                            <ListPager pager={jobsPager} noun="jobs" />
                        </div>}
                </TabsContent>

                {/* Quotes */}
                <TabsContent value="quotes" className="m-0">
                    {clientQuotes.length === 0
                        ? <p className="text-[12px] text-text-muted py-8 text-center">No quotes on file</p>
                        : (
                            <div className="rounded-xl border border-border-sub overflow-hidden">
                                <Table>
                                    <TableHeader>
                                        <TableRow className="border-border-sub">
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Title</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Scope</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted text-right">Total</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Expires</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Status</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {clientQuotes.map(q => (
                                            <TableRow key={q.id} className="border-border-sub">
                                                <TableCell className="font-bold text-[12px] text-text-primary">{q.title}</TableCell>
                                                <TableCell className="text-[11px] text-text-muted max-w-[200px] truncate">{q.scopeSummary}</TableCell>
                                                <TableCell className="text-[12px] font-mono text-text-primary text-right">${q.total}</TableCell>
                                                <TableCell className="text-[12px] text-text-muted">{q.expirationDate || '—'}</TableCell>
                                                <TableCell>
                                                    <Badge variant={q.status === 'approved' || q.status.startsWith('converted') ? 'approved' : q.status === 'rejected' || q.status === 'expired' ? 'disputed' : q.status === 'draft' || q.status === 'archived' ? 'draft' : 'inprogress'}
                                                        className="h-5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap">{statusLabel(q.status)}</Badge>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                </TabsContent>

                {/* Invoices */}
                <TabsContent value="invoices" className="m-0">
                    {clientInvoices.length === 0
                        ? <p className="text-[12px] text-text-muted py-8 text-center">No invoices on file</p>
                        : <div className="space-y-2">
                            {clientInvoices.map(inv => (
                                <div key={inv.id} className="flex items-center justify-between p-3.5 rounded-xl border border-border-sub bg-bg-secondary">
                                    <div className="min-w-0">
                                        <p className="text-[12px] font-bold text-text-primary">{invoiceTitle(inv) || inv.invoiceNumber}</p>
                                        {invoiceTitle(inv) && <p className="text-[11px] text-text-muted">{inv.invoiceNumber}</p>}
                                        <p className="text-[11px] text-text-muted">Issued {inv.issueDate} · Due {inv.dueDate}</p>
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <p className={cn('text-[13px] font-bold font-mono', inv.status === 'paid' ? 'text-text-green' : inv.status === 'overdue' ? 'text-text-red' : 'text-text-primary')}>${inv.total}</p>
                                        <StatusBadge kind="invoice" value={inv.status} />
                                    </div>
                                </div>
                            ))}
                        </div>}
                </TabsContent>

                {/* Notes */}
                <TabsContent value="notes" className="m-0">
                    <div className="space-y-4 max-w-2xl">
                        <div className="p-4 rounded-xl border border-border-sub bg-bg-secondary space-y-3">
                            <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Add Note</p>
                            <Textarea
                                className="text-[11px] bg-bg-primary border-border-main min-h-[80px]"
                                placeholder="Add a note about this client..."
                                value={noteText}
                                onChange={e => setNoteText(e.target.value)}
                            />
                            <div className="flex items-center gap-3 flex-wrap">
                                <div className="flex items-center gap-2">
                                    <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted whitespace-nowrap">Type:</Label>
                                    <Select value={noteType} onValueChange={v => setNoteType(v as 'client' | 'site')}>
                                        <SelectTrigger className="h-7 w-24 text-[10px] bg-bg-primary border-border-main">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent className="bg-bg-elevated border-border-main">
                                            <SelectItem value="client">Client</SelectItem>
                                            <SelectItem value="site">Site</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                {noteType === 'site' && clientSites.length > 0 && (
                                    <Select value={noteSiteId} onValueChange={setNoteSiteId}>
                                        <SelectTrigger className="h-7 w-40 text-[10px] bg-bg-primary border-border-main">
                                            <SelectValue placeholder="Select site" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-bg-elevated border-border-main">
                                            {clientSites.map(s => (
                                                <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                                <Button size="sm" onClick={handleAddNote} disabled={addingNote || !noteText.trim()} className="h-7 bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold ml-auto">
                                    <Plus size={11} className="mr-1" /> Add
                                </Button>
                            </div>
                        </div>
                        {clientNotes.length === 0
                            ? <p className="text-[12px] text-text-muted py-4 text-center">No notes yet</p>
                            : clientNotes.map(note => (
                                <div key={note.id} className={cn('p-3 rounded-lg border bg-bg-secondary', note.isPinned ? 'border-brand-red/30' : 'border-border-sub')}>
                                    <div className="flex items-center gap-2 mb-1.5">
                                        <Badge variant={note.noteType === 'site' ? 'scheduled' : 'onhold'} className="text-[10px] h-4">{note.noteType}</Badge>
                                        {note.relatedSiteId && <span className="text-[10px] text-text-muted">{clientSites.find(s => s.id === note.relatedSiteId)?.name}</span>}
                                        {note.isPinned && <span className="text-[10px] text-brand-red font-bold">Pinned</span>}
                                    </div>
                                    <p className="text-[12px] text-text-primary">{note.text}</p>
                                    <p className="text-[10px] text-text-muted mt-1.5 font-mono">
                                        {note.createdBy} · {note.createdAt ? format(parseISO(note.createdAt), 'MMM d, yyyy h:mm a') : ''}
                                    </p>
                                </div>
                            ))}
                    </div>
                </TabsContent>

                {/* Documents */}
                <TabsContent value="documents" className="m-0">
                    <div className="flex items-center justify-between mb-4">
                        <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider flex items-center gap-2">
                            <FileText size={11} /> {clientDocuments.length} Document{clientDocuments.length !== 1 ? 's' : ''}
                        </p>
                        <Button size="sm" className="h-8 text-[10px] font-bold bg-brand-red hover:bg-brand-red/90 text-white" onClick={() => setCdocOpen(true)}>
                            <Upload size={11} className="mr-1.5" /> Upload Document
                        </Button>
                    </div>
                    {clientDocuments.length === 0
                        ? <p className="text-[12px] text-text-muted py-8 text-center">No documents on file</p>
                        : (
                            <div className="rounded-xl border border-border-sub overflow-hidden">
                                <Table>
                                    <TableHeader>
                                        <TableRow className="border-border-sub">
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Name</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Type</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Uploaded</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Expires</TableHead>
                                            <TableHead className="text-[10px] font-bold uppercase tracking-wider text-text-muted w-20">File</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {clientDocuments.map(d => {
                                            const daysLeft = d.expirationDate ? differenceInDays(new Date(d.expirationDate), new Date()) : null;
                                            const expiringSoon = daysLeft !== null && daysLeft <= 30 && daysLeft >= 0;
                                            const expired = daysLeft !== null && daysLeft < 0;
                                            return (
                                                <TableRow key={d.id} className={cn('border-border-sub', expiringSoon && 'bg-accent-gold/5', expired && 'bg-text-red/5')}>
                                                    <TableCell className="font-bold text-[12px] text-text-primary">{d.name}</TableCell>
                                                    <TableCell>
                                                        <Badge variant="scheduled" className="text-[10px] h-4">{CDOC_TYPE_LABELS[d.documentType] || d.documentType}</Badge>
                                                    </TableCell>
                                                    <TableCell className="text-[12px] text-text-muted">
                                                        {d.uploadedAt ? format(new Date(d.uploadedAt), 'MM/dd/yyyy') : '—'}
                                                    </TableCell>
                                                    <TableCell className={cn('text-[10px]', expiringSoon ? 'text-accent-gold font-bold' : expired ? 'text-text-red font-bold' : 'text-text-muted')}>
                                                        {d.expirationDate ? format(new Date(d.expirationDate), 'MM/dd/yyyy') : '—'}
                                                        {expiringSoon && <span className="ml-1 text-[10px]">({daysLeft}d)</span>}
                                                        {expired && <span className="ml-1 text-[10px]">Expired</span>}
                                                    </TableCell>
                                                    <TableCell>
                                                        {d.fileUrl && d.fileUrl !== '#' && (
                                                            <a href={d.fileUrl} target="_blank" rel="noreferrer" className="text-[11px] text-brand-red hover:underline font-bold">View</a>
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                </TabsContent>

                {/* Access Info */}
                <TabsContent value="accessInfo" className="m-0">
                    <div className="space-y-5 max-w-2xl">
                        <div className="flex items-center justify-between">
                            <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider flex items-center gap-2">
                                <Key size={11} /> Client-Wide Access Info
                            </p>
                            {!editingAccess ? (
                                <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold" onClick={() => { setAccessForm(accessInfo); setEditingAccess(true); }}>
                                    <PenLine size={10} className="mr-1.5" /> Edit
                                </Button>
                            ) : (
                                <div className="flex gap-2">
                                    <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold" onClick={() => setEditingAccess(false)}>Cancel</Button>
                                    <Button size="sm" className="h-7 text-[11px] font-bold bg-brand-red hover:bg-brand-red/90 text-white" onClick={handleSaveAccess} disabled={accessSaving}>
                                        {accessSaving ? 'Saving...' : 'Save'}
                                    </Button>
                                </div>
                            )}
                        </div>

                        <div className="p-4 rounded-xl border border-border-sub bg-bg-secondary space-y-4">
                            {editingAccess ? (
                                <div className="grid grid-cols-1 gap-3">
                                    {[
                                        { key: 'checkInProcess', label: 'Check-In Process' },
                                        { key: 'securityDesk', label: 'Security Desk' },
                                        { key: 'gateCode', label: 'Gate Code' },
                                        { key: 'lockboxCode', label: 'Lockbox Code' },
                                        { key: 'alarmInstructions', label: 'Alarm Instructions' },
                                        { key: 'parkingInstructions', label: 'Parking Instructions' },
                                        { key: 'afterHoursAccess', label: 'After-Hours Access' },
                                        { key: 'emergencyContact', label: 'Emergency Contact' },
                                        { key: 'specialSafetyRequirements', label: 'Special Safety Requirements' },
                                    ].map(field => (
                                        <div key={field.key} className="space-y-1">
                                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">{field.label}</Label>
                                            <Input
                                                className="h-9 text-[11px] bg-bg-primary border-border-main"
                                                value={(accessForm as any)[field.key] || ''}
                                                onChange={e => setAccessForm(f => ({ ...f, [field.key]: e.target.value }))}
                                            />
                                        </div>
                                    ))}
                                    <div className="flex gap-4">
                                        {[
                                            { key: 'badgeRequired', label: 'Badge required' },
                                            { key: 'escortRequired', label: 'Escort Required' },
                                        ].map(toggle => (
                                            <label key={toggle.key} className="flex items-center gap-2 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={(accessForm as any)[toggle.key] || false}
                                                    onChange={e => setAccessForm(f => ({ ...f, [toggle.key]: e.target.checked }))}
                                                    className="accent-brand-red"
                                                />
                                                <span className="text-[10px] font-bold text-text-muted">{toggle.label}</span>
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            ) : Object.keys(accessInfo).filter(k => k !== 'clientId' && k !== 'updatedAt' && k !== 'id').length === 0 ? (
                                <p className="text-[12px] text-text-muted py-4 text-center">No access info yet. Choose Edit to add it.</p>
                            ) : (
                                <div className="space-y-2">
                                    {[
                                        { key: 'checkInProcess', label: 'Check-In', icon: CheckCircle },
                                        { key: 'securityDesk', label: 'Security Desk', icon: Shield },
                                        { key: 'gateCode', label: 'Gate Code', icon: Lock },
                                        { key: 'lockboxCode', label: 'Lockbox Code', icon: Key },
                                        { key: 'alarmInstructions', label: 'Alarm', icon: AlertTriangle },
                                        { key: 'parkingInstructions', label: 'Parking', icon: MapPin },
                                        { key: 'afterHoursAccess', label: 'After Hours', icon: Key },
                                        { key: 'emergencyContact', label: 'Emergency Contact', icon: Phone },
                                        { key: 'specialSafetyRequirements', label: 'Safety', icon: Shield },
                                    ].filter(f => (accessInfo as any)[f.key]).map(f => (
                                        <div key={f.key} className="flex items-start gap-3">
                                            <f.icon size={11} className="text-text-muted shrink-0 mt-0.5" />
                                            <div>
                                                <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">{f.label}</p>
                                                <p className="text-[12px] text-text-primary">{(accessInfo as any)[f.key]}</p>
                                            </div>
                                        </div>
                                    ))}
                                    {(accessInfo.badgeRequired || accessInfo.escortRequired) && (
                                        <div className="flex gap-3 pt-1">
                                            {accessInfo.badgeRequired && <Badge variant="destructive" className="text-[10px] h-4">Badge required</Badge>}
                                            {accessInfo.escortRequired && <Badge variant="destructive" className="text-[10px] h-4">Escort required</Badge>}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Per-site access */}
                        {clientSites.some(s => s.gateCode || s.lockboxCode || s.accessInstructions) && (
                            <div>
                                <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider flex items-center gap-2 mb-3 border-t border-border-sub pt-4">
                                    <MapPin size={11} /> Site-Specific Access
                                </p>
                                {clientSites.filter(s => s.gateCode || s.lockboxCode || s.accessInstructions).map(s => (
                                    <div key={s.id} className="p-4 rounded-xl border border-border-sub bg-bg-secondary space-y-2 mb-3">
                                        <p className="text-[12px] font-bold text-text-primary">{s.name}</p>
                                        {s.gateCode && <p className="text-[12px] text-text-secondary"><span className="font-bold text-text-muted">Gate: </span>{s.gateCode}</p>}
                                        {s.lockboxCode && <p className="text-[12px] text-text-secondary"><span className="font-bold text-text-muted">Lockbox: </span>{s.lockboxCode}</p>}
                                        {s.accessInstructions && <p className="text-[12px] text-text-secondary"><span className="font-bold text-text-muted">Instructions: </span>{s.accessInstructions}</p>}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </TabsContent>
            </Tabs>
            <BillJobsDialog open={billOpen} onClose={() => setBillOpen(false)} initialClient={clientName} />

            {/* Add Contact Dialog */}
            <Dialog open={contactOpen} onOpenChange={setContactOpen}>
                <DialogContent keepInput className="bg-bg-elevated border-border-main max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <User size={14} className="text-brand-red" /> Add Contact
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-2">
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Name *</Label>
                                <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Full name" value={contactForm.name} onChange={e => setContactForm(f => ({ ...f, name: e.target.value }))} />
                            </div>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Title / Role</Label>
                                <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="e.g. Site Manager" value={contactForm.title} onChange={e => setContactForm(f => ({ ...f, title: e.target.value }))} />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Phone</Label>
                                <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="555-000-0000" value={contactForm.phone} onChange={e => setContactForm(f => ({ ...f, phone: e.target.value }))} />
                            </div>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Email</Label>
                                <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="email@co.com" value={contactForm.email} onChange={e => setContactForm(f => ({ ...f, email: e.target.value }))} />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Contact Type</Label>
                                <Select value={contactForm.contactType} onValueChange={v => setContactForm(f => ({ ...f, contactType: v }))}>
                                    <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                                    <SelectContent className="bg-bg-elevated border-border-main">
                                        {Object.entries(CONTACT_TYPE_LABELS).map(([k, v]) => (
                                            <SelectItem key={k} value={k}>{v}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Our contact</Label>
                                <StaffPicker
                                    value={contactForm.ownerId}
                                    onChange={(ownerId, staff) => setContactForm(f => ({ ...f, ownerId, ownerName: staff?.name || '' }))}
                                    className="h-9 text-[11px] bg-bg-secondary border-border-main"
                                    noneLabel="Nobody in particular"
                                />
                            </div>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Site (optional)</Label>
                                <Select value={contactForm.siteId} onValueChange={v => setContactForm(f => ({ ...f, siteId: v }))}>
                                    <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue placeholder="None" /></SelectTrigger>
                                    <SelectContent className="bg-bg-elevated border-border-main">
                                        <SelectItem value="">None (client-level)</SelectItem>
                                        {clientSites.map(s => (
                                            <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" size="sm" onClick={() => setContactOpen(false)} className="text-[10px] font-bold">Cancel</Button>
                        <Button size="sm" onClick={handleAddContact} disabled={contactSaving || !contactForm.name} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold">
                            {contactSaving ? 'Saving...' : 'Add Contact'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Upload Client Document Dialog */}
            <Dialog open={cdocOpen} onOpenChange={setCdocOpen}>
                <DialogContent keepInput className="bg-bg-elevated border-border-main max-w-sm">
                    <DialogHeader>
                        <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <Upload size={14} className="text-brand-red" /> Upload Document
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-2">
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Document Name</Label>
                            <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="e.g. Master Service Agreement" value={cdocForm.name} onChange={e => setCdocForm(p => ({ ...p, name: e.target.value }))} />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Document Type</Label>
                            <Select value={cdocForm.documentType} onValueChange={v => setCdocForm(p => ({ ...p, documentType: v }))}>
                                <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                                <SelectContent className="bg-bg-elevated border-border-main">
                                    {Object.entries(CDOC_TYPE_LABELS).map(([k, v]) => (
                                        <SelectItem key={k} value={k}>{v}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Expiration Date (optional)</Label>
                            <Input type="date" className="h-9 text-[11px] bg-bg-secondary border-border-main" value={cdocForm.expirationDate} onChange={e => setCdocForm(p => ({ ...p, expirationDate: e.target.value }))} />
                        </div>
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" size="sm" onClick={() => setCdocOpen(false)} className="text-[10px] font-bold">Cancel</Button>
                        <Button size="sm" onClick={handleUploadCDoc} disabled={!cdocForm.name || cdocSaving} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold">
                            {cdocSaving ? 'Saving...' : 'Upload'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Edit Client Dialog */}
            <Dialog open={editClientOpen} onOpenChange={setEditClientOpen}>
                <DialogContent keepInput className="bg-bg-elevated border-border-main max-w-lg max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <PenLine size={14} className="text-brand-red" /> Edit Client
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-2">
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Company Name</Label>
                            <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Acme Corp" value={editClientForm.company} onChange={e => setEditClientForm(f => ({ ...f, company: e.target.value }))} />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Contact Name</Label>
                            <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Jane Smith" value={editClientForm.name} onChange={e => setEditClientForm(f => ({ ...f, name: e.target.value }))} />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Email</Label>
                                <Input type="email" className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="jane@acme.com" value={editClientForm.email} onChange={e => setEditClientForm(f => ({ ...f, email: e.target.value }))} />
                            </div>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Phone</Label>
                                <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="555-000-0000" value={editClientForm.phone} onChange={e => setEditClientForm(f => ({ ...f, phone: e.target.value }))} />
                            </div>
                        </div>
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Business Type</Label>
                            <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Property management, retail, healthcare…"
                                value={editClientForm.businessType} onChange={e => setEditClientForm(f => ({ ...f, businessType: e.target.value }))} />
                        </div>

                        {/* Billing is its own thing. The person we deal with on
                            site is rarely the one who pays the bills, and an
                            invoice sent to them is an invoice that waits. */}
                        <div className="space-y-3 rounded-lg border border-border-sub bg-bg-primary p-3">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Billing</p>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Billing Contact</Label>
                                <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Accounts payable contact"
                                    value={editClientForm.billingContactName} onChange={e => setEditClientForm(f => ({ ...f, billingContactName: e.target.value }))} />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Billing Email</Label>
                                    <Input type="email" className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="ap@acme.com"
                                        value={editClientForm.billingEmail} onChange={e => setEditClientForm(f => ({ ...f, billingEmail: e.target.value }))} />
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Billing Phone</Label>
                                    <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="555-000-0000"
                                        value={editClientForm.billingPhone} onChange={e => setEditClientForm(f => ({ ...f, billingPhone: e.target.value }))} />
                                </div>
                            </div>
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Payment Terms</Label>
                                <Select value={editClientForm.billingTerms} onValueChange={v => setEditClientForm(f => ({ ...f, billingTerms: v }))}>
                                    <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                                    <SelectContent className="bg-bg-elevated border-border-main">
                                        {PAYMENT_TERMS.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </div>
                            <p className="text-[10px] leading-relaxed text-text-muted">
                                Invoices go here. Without a billing email they go to the primary
                                contact instead; a contact marked accounts payable beats both.
                            </p>

                            {/* What we CHARGE them, which is not what we pay
                                the tech — those were one number, so billing a
                                client more meant paying the tech more. */}
                            <div className="border-t border-border-sub pt-3">
                                <ClientLaborRatesEditor rows={laborRates} onChange={setLaborRates} error={laborRatesError} />
                            </div>
                        </div>

                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Account Status</Label>
                            <Select value={editClientForm.accountStatus} onValueChange={v => setEditClientForm(f => ({ ...f, accountStatus: v }))}>
                                <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue /></SelectTrigger>
                                <SelectContent className="bg-bg-elevated border-border-main">
                                    {ACCOUNT_STATUS_OPTIONS.map(o => (
                                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" size="sm" onClick={() => setEditClientOpen(false)} className="text-[10px] font-bold">Cancel</Button>
                        <Button size="sm" onClick={handleSaveClient} disabled={editClientSaving} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold">
                            {editClientSaving ? 'Saving...' : 'Save Changes'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
