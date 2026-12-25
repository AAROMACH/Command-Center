'use client';
import { useSessionState } from '@/hooks/use-session-state';
import dynamic from 'next/dynamic';
import type { Technician, TimeOffRequest, WorkOrder, SiteRequest } from '@/lib/types';
import { isAdmin, isSales, isTech, isClient } from '@/lib/permissions';
import { seedContactFor } from '@/lib/client-contacts';
import { useAuth } from '@/contexts/auth-context';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { 
    Card, 
    CardContent, 
    CardHeader, 
    CardTitle, 
    CardDescription 
} from "@/components/ui/card";
import {
    Search,
    Mail,
    Phone,
    Plus,
    Map as MapIcon,
    ChevronLeft,
    ChevronRight,
    Building2,
    Rows3,
    LayoutGrid,
    ArrowUpDown,
    MapPin,
    Check,
    Navigation,
    User,
    Calendar as CalendarIcon,
    AlertTriangle,
    ShieldAlert,
    X,
    ClipboardCheck,
    Eye,
    ShieldCheck,
    ExternalLink,
    Activity,
    Lock,
    UserCheck,
    Gauge,
    UserPlus,
    UserX,
    Clock,
    Download,
    Users
} from 'lucide-react';
import { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AddPersonnelDialog } from './add-personnel-dialog';
import { canEditUserAccess, canGrantProjectManager, NON_ADMIN_ROLES } from '@/lib/profile-permissions';
import { useToast } from '@/hooks/use-toast';
import { cn, isInactiveTechnician } from '@/lib/utils';
import { 
    Select, 
    SelectContent, 
    SelectItem, 
    SelectTrigger, 
    SelectValue 
} from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import { format, parseISO } from 'date-fns';
import { useSearchParams } from 'next/navigation';
import { db, auth } from "@/lib/firebase";
import { NotificationService } from '@/lib/notification-service';
import { doc, updateDoc, setDoc, deleteDoc, addDoc, collection } from 'firebase/firestore';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { makeSiteId } from '@/lib/doc-ids';
import { SearchField } from '@/components/search-field';
import { EmptyState } from '@/components/empty-state';
import { downloadCsv } from '@/app/admin/reports/components/history-tabs';
import { statusLabel } from '@/lib/status-styles';
import { useClientDirectory } from '@/components/client-fields';
import { displayDate } from '@/lib/display-date';

declare global {
  interface Window {
    google: any;
    gm_authFailure?: () => void;
  }
}

const LocationMap = dynamic(() => import('@/components/location-map'), { ssr: false });

const ALL_ROLES = [
    { value: 'super_admin', label: 'Super Admin' },
    { value: 'dispatch_admin', label: 'Dispatch Admin' },
    { value: 'payroll_admin', label: 'Payroll Admin' },
    { value: 'sales', label: 'Sales (external)' },
    { value: 'project_manager', label: 'Project Manager' },
    { value: 'project_lead', label: 'Project Lead' },
    { value: 'field_technician', label: 'Field Technician' },
    { value: 'client', label: 'Client User' },
];

type DirectoryClientProps = {
    technicians: Technician[];
    timeOffRequests: TimeOffRequest[];
    workOrders: WorkOrder[];
    assignments: WorkOrder[];
    siteRequests: SiteRequest[];
    pendingUsers: Technician[];
};

type ViewMode = 'rows' | 'grid';
type SortOption = 'name' | 'contacts' | 'role';

export function DirectoryClient({ technicians: personnel, timeOffRequests, workOrders, assignments, siteRequests, pendingUsers }: DirectoryClientProps) {
    const searchParams = useSearchParams();
    const { hasPermission: canDo } = useAuth();
    const canOpenClient = canDo('admin.clients.view');
    const [searchQuery, setSearchQuery] = useSessionState('admin/directory/directory-client:searchQuery', "");
    const [viewMode, setViewMode] = useSessionState<ViewMode>('admin/directory/directory-client:viewMode', 'rows');
    const [sortBy, setSortBy] = useSessionState<SortOption>('admin/directory/directory-client:sortBy', 'name');
    const [showInactive, setShowInactive] = useState(false);
    const [activeTab, _setActiveTabRaw] = useState(() => { const sp = searchParams.get('tab'); if (sp) return sp; try { return localStorage.getItem('cc:directory:tab') || 'technicians'; } catch { return 'technicians'; } });
    const setActiveTab = (v: string) => { _setActiveTabRaw(v); try { localStorage.setItem('cc:directory:tab', v); } catch {} };
    const directory = useClientDirectory();
    const [mapViewMode, setMapViewMode] = useState<'techs' | 'sites'>('techs');
    const [mapSearch, setMapSearch] = useState("");
    const [selectedMapAddress, setSelectedMapAddress] = useState<string | null>(null);
    
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(10);

    const [isAddPersonnelOpen, setIsAddPersonnelOpen] = useState(false);

    const [selectedClientCompany, setSelectedClientCompany] = useState<{ name: string; businessType?: string; contacts: Technician[] } | null>(null);

    const [approveOpen, setApproveOpen] = useState(false);
    const [denyOpen, setDenyOpen] = useState(false);
    const [selectedPendingUser, setSelectedPendingUser] = useState<Technician | null>(null);
    const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
    const [primaryRole, setPrimaryRole] = useState('');
    const [denyReason, setDenyReason] = useState('');
    const [approving, setApproving] = useState(false);
    const [denying, setDenying] = useState(false);

    const { toast } = useToast();
    const router = useRouter();

    useEffect(() => {
        const tab = searchParams.get('tab');
        if (tab) setActiveTab(tab);
    }, [searchParams]);

    useEffect(() => {
        window.gm_authFailure = () => {
            console.warn("Google Maps could not load.");
            toast({
              variant: "destructive",
              title: "Google Maps unavailable",
              description: "Google Maps API referer or activation restriction active. Please authorize this workstation URL in your Cloud Console.",
            });
          };
    }, [toast]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, activeTab, itemsPerPage, sortBy, showInactive]);

    const handleRowClick = (person: Technician) => {
        router.push('/admin/directory/' + person.id);
    };

    const handleCompanyClick = (companyName: string) => {
        const company = companies.find(c => c.name === companyName);
        if (company) setSelectedClientCompany(company);
    };

    const handleApproveUser = async () => {
        if (!selectedPendingUser || selectedRoles.length === 0 || !primaryRole) return;
        // Any admin approves techs, leads, sales and clients; admin roles need
        // a super admin (firestore.rules adminMayUpdateUser).
        const me = personnel.find(p => p.id === auth.currentUser?.uid);
        if (selectedRoles.some(r => !NON_ADMIN_ROLES.includes(r)) && !canEditUserAccess(me)) {
            toast({ variant: 'destructive', title: 'Super admin only', description: 'Only a super admin can grant an admin role. Approve with a tech, sales or client role, or ask a super admin.' });
            return;
        }
        if (selectedRoles.includes('project_manager') && !canGrantProjectManager(me)) {
            toast({ variant: 'destructive', title: 'Dispatch or super admin only', description: 'Only a dispatch admin or super admin can make someone a Project Manager.' });
            return;
        }
        setApproving(true);
        try {
            const adminUid = auth.currentUser?.uid || '';
            await updateDoc(doc(db, 'users', selectedPendingUser.id), {
                roles: selectedRoles,
                role: primaryRole,
                approvalStatus: 'approved',
                accountStatus: 'active',
                approvedAt: new Date().toISOString(),
                approvedBy: adminUid,
                updatedAt: new Date().toISOString(),
            });
            toast({ title: 'Access Granted', description: `${selectedPendingUser.name} has been approved.` });
            setApproveOpen(false);
            setSelectedPendingUser(null);
            setSelectedRoles([]);
            setPrimaryRole('');
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Approval Failed', description: e.message });
        } finally {
            setApproving(false);
        }
    };

    const handleDenyUser = async () => {
        if (!selectedPendingUser) return;
        setDenying(true);
        try {
            const adminUid = auth.currentUser?.uid || '';
            await updateDoc(doc(db, 'users', selectedPendingUser.id), {
                approvalStatus: 'denied',
                accountStatus: 'inactive',
                deniedAt: new Date().toISOString(),
                deniedBy: adminUid,
                denialReason: denyReason.trim(),
                updatedAt: new Date().toISOString(),
            });
            toast({ title: 'Access Denied', description: `${selectedPendingUser.name}'s request has been denied.` });
            setDenyOpen(false);
            setSelectedPendingUser(null);
            setDenyReason('');
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Denial Failed', description: e.message });
        } finally {
            setDenying(false);
        }
    };

    const handleAddPersonnel = async (newPerson: Technician) => {
        try {
            await setDoc(doc(db, 'users', newPerson.id), newPerson);
            // A client's contact details were stored on the account and nowhere
            // else, so their Contacts tab opened empty on the person who had
            // just been entered. Seed them as the primary contact.
            if (isClient(newPerson)) {
                const seed = seedContactFor(newPerson);
                if (seed) {
                    await addDoc(collection(db, 'users', newPerson.id, 'contacts'), seed)
                        // The account is created either way; the list falls back
                        // to showing the account holder when this did not land.
                        .catch(e => console.error('seed contact failed', e));
                }
            }
            toast({
                title: "Person added",
                description: `${newPerson.name} is in the Directory.`
            });
        } catch (e: any) {
            toast({ variant: "destructive", title: "Could not add person", description: e.message });
            return false;
        }
    };

    const techniciansList = personnel.filter(isTech);

    // Staff = office personnel: admin subroles plus Sales (its own portal now).
    const staffList = personnel.filter(p => isAdmin(p) || isSales(p));

    const clientsList = personnel.filter(isClient);

    const companies = useMemo(() => {
        const grouped: Record<string, { name: string; businessType?: string; contacts: Technician[] }> = {};
        clientsList.forEach(client => {
            const companyName = client.clientCompany || 'Independent';
            if (!grouped[companyName]) {
                grouped[companyName] = { 
                    name: companyName, 
                    businessType: client.businessType, 
                    contacts: [] 
                };
            }
            grouped[companyName].contacts.push(client);
        });
        return Object.values(grouped);
    }, [clientsList]);

    const lowercasedQuery = searchQuery.toLowerCase();

    // Deactivated operatives are hidden by default and grouped at the bottom of
    // the list when revealed, so the active roster stays clean.
    const inactiveTechCount = useMemo(() => techniciansList.filter(isInactiveTechnician).length, [techniciansList]);

    const filteredTechnicians = useMemo(() => {
        return techniciansList
            .filter((tech) =>
                (tech.name || '').toLowerCase().includes(lowercasedQuery) ||
                (tech.email || '').toLowerCase().includes(lowercasedQuery) ||
                (tech.phone || '').toLowerCase().includes(lowercasedQuery) ||
                (tech.currentLocation || '').toLowerCase().includes(lowercasedQuery)
            )
            .filter((tech) => showInactive || !isInactiveTechnician(tech))
            .sort((a, b) => {
                // Active first, inactive grouped at the bottom.
                const ai = isInactiveTechnician(a) ? 1 : 0;
                const bi = isInactiveTechnician(b) ? 1 : 0;
                if (ai !== bi) return ai - bi;
                return (a.name || '').localeCompare(b.name || '');
            });
    }, [techniciansList, lowercasedQuery, sortBy, showInactive]);

    const filteredStaff = useMemo(() => {
        return staffList
            .filter((s) =>
                (s.name || '').toLowerCase().includes(lowercasedQuery) ||
                (s.email || '').toLowerCase().includes(lowercasedQuery) ||
                (s.phone || '').toLowerCase().includes(lowercasedQuery) ||
                (s.roles || [s.role]).join(' ').toLowerCase().includes(lowercasedQuery)
            )
            .sort((a, b) => {
                if (sortBy === 'role') return (a.role || '').localeCompare(b.role || '');
                return (a.name || '').localeCompare(b.name || '');
            });
    }, [staffList, lowercasedQuery, sortBy]);

    const filteredCompanies = useMemo(() => {
        return companies
            .filter((c) =>
                c.name.toLowerCase().includes(lowercasedQuery) ||
                c.contacts.some(contact => 
                    (contact.name || '').toLowerCase().includes(lowercasedQuery) || 
                    (contact.email || '').toLowerCase().includes(lowercasedQuery)
                )
            )
            .sort((a, b) => {
                if (sortBy === 'contacts') return b.contacts.length - a.contacts.length;
                return a.name.localeCompare(b.name);
            });
    }, [companies, lowercasedQuery, sortBy]);
    
    const paginatedTechnicians = useMemo(() => {
        const start = (currentPage - 1) * itemsPerPage;
        return filteredTechnicians.slice(start, start + itemsPerPage);
    }, [filteredTechnicians, currentPage, itemsPerPage]);

    const paginatedStaff = useMemo(() => {
        const start = (currentPage - 1) * itemsPerPage;
        return filteredStaff.slice(start, start + itemsPerPage);
    }, [filteredStaff, currentPage, itemsPerPage]);

    const paginatedCompanies = useMemo(() => {
        const start = (currentPage - 1) * itemsPerPage;
        return filteredCompanies.slice(start, start + itemsPerPage);
    }, [filteredCompanies, currentPage, itemsPerPage]);

    const totalRecords = activeTab === 'technicians' ? filteredTechnicians.length : 
                       activeTab === 'staff' ? filteredStaff.length :
                       activeTab === 'clients' ? filteredCompanies.length : 0;
    const totalPages = Math.max(1, Math.ceil(totalRecords / itemsPerPage));
    // Never sit past the last page when rows disappear (e.g. live updates).
    useEffect(() => {
        if (currentPage > totalPages) setCurrentPage(totalPages);
    }, [currentPage, totalPages]);

    const getPrimaryRoleLabel = (person: Technician) => {
        if (person.roles && person.roles.length > 0) {
            return statusLabel(person.roles[0]);
        }
        return statusLabel(person.role || '');
    };

    // CSV of the list as filtered on screen (every page). Contact details and
    // status only — never pay or tax fields.
    const exportCsv = () => {
        const roleList = (p: Technician) => (p.roles?.length ? p.roles : [p.role]).filter(Boolean).map(r => statusLabel(r)).join('; ');
        const status = (p: Technician) => (isInactiveTechnician(p) ? 'Inactive' : p.approvalStatus === 'pending' ? 'Pending approval' : 'Active');
        if (activeTab === 'clients') {
            const rows = filteredCompanies.flatMap(c => c.contacts.map(p => [c.name, p.name, roleList(p), p.email, p.phone, p.accountStatus ? statusLabel(p.accountStatus) : status(p), p.id]));
            downloadCsv('directory_clients', ['Company', 'Name', 'Roles', 'Email', 'Phone', 'Status', 'User ID'], rows);
            return;
        }
        const list = activeTab === 'staff' ? filteredStaff : filteredTechnicians;
        downloadCsv(`directory_${activeTab === 'staff' ? 'staff' : 'technicians'}`, ['Name', 'Roles', 'Email', 'Phone', 'Status', 'User ID'],
            list.map(p => [p.name, roleList(p), p.email, p.phone, status(p), p.id]));
    };

    const personnelRequestsCount = useMemo(() => 
        timeOffRequests.filter(r => r.status === 'pending').length, 
    [timeOffRequests]);

    const clientRequestsCount = useMemo(() => 
        siteRequests.filter(r => r.status === 'pending').length, 
    [siteRequests]);

    const pendingRequestsTotalCount = personnelRequestsCount + clientRequestsCount + pendingUsers.length;

    // A tech is on site when a job at that address is checked in (in
    // progress). This used to read the demo time logs, so "live" markers
    // never reflected real activity.
    const isTechOnSite = (location: string) =>
        [...assignments, ...workOrders].some(wo => wo.location === location && wo.status === 'in-progress');

    const mapLocations = useMemo(() => {
        const locations: { id: string; name: string; location: string; type: 'tech' | 'site'; isLive?: boolean }[] = [];
        if (mapViewMode === 'techs') {
            techniciansList.forEach(t => {
                const loc = t.address || t.currentLocation;
                if (loc) {
                    locations.push({ id: t.id, name: t.name || 'Unnamed', location: loc, type: 'tech' });
                }
            });
        } else {
            // Saved sites live in `sites`; reading only the old per-account list left this map empty.
            directory.sites.filter(s => s.location).forEach(s => {
                locations.push({ id: s.id, name: s.name || s.location, location: s.location, type: 'site', isLive: isTechOnSite(s.location) });
            });
        }
        return locations;
    }, [mapViewMode, techniciansList, directory.sites, assignments, workOrders]);

    const filteredMapLocations = useMemo(() => {
        const locations = mapLocations;
        if (!mapSearch) return locations;
        const q = mapSearch.toLowerCase();
        return locations.filter(loc => 
            loc.name.toLowerCase().includes(q) || 
            loc.location.toLowerCase().includes(q)
        );
    }, [mapLocations, mapSearch]);

    const selectedMapEntity = useMemo(() => {
        if (!selectedMapAddress) return null;
        const meta = mapLocations.find(l => l.location === selectedMapAddress);
        if (!meta) return null;

        if (meta.type === 'tech') {
            const data = techniciansList.find(t => t.id === meta.id);
            return data ? { ...data, metaType: 'tech' as const } : null;
        } else {
            const site = directory.sites.find(s => s.id === meta.id);
            if (site) return {
                id: site.id, name: site.name || site.location, location: site.location,
                clientCompany: directory.clients.find(c => c.id === site.clientId)?.company,
                metaType: 'site' as const,
                isLive: isTechOnSite(site.location)
            };
        }
        return null;
    }, [selectedMapAddress, mapLocations, techniciansList, directory, assignments, workOrders]);

    return (
        <>
            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <div className="flex flex-col gap-2">
                    <div className="flex flex-col md:flex-row justify-between items-center gap-2">
                        <TabsList className="tabs !mb-0 !p-0 !bg-bg-tertiary w-full md:w-auto !h-auto sm:!h-9">
                            <TabsTrigger value="technicians" className="tab !px-4 !py-1.5 h-full">Technicians</TabsTrigger>
                            <TabsTrigger value="staff" className="tab !px-4 !py-1.5 h-full">Staff</TabsTrigger>
                            <TabsTrigger value="clients" className="tab !px-4 !py-1.5 h-full">Clients</TabsTrigger>
                            <TabsTrigger value="requests" className="tab !px-4 !py-1.5 flex items-center justify-center gap-2 h-full">
                                Requests
                                {pendingRequestsTotalCount > 0 && (
                                    <Badge variant="destructive" className="h-4 px-1.5 min-w-[16px] flex items-center justify-center text-[10px]">
                                        {pendingRequestsTotalCount}
                                    </Badge>
                                )}
                            </TabsTrigger>
                        </TabsList>

                        <div className="flex items-center gap-2">
                            <Button 
                                variant={activeTab === 'map' ? 'default' : 'outline'} 
                                size="sm" 
                                onClick={() => setActiveTab('map')}
                                className={cn("h-9 px-3", activeTab === 'map' ? "bg-brand-red" : "border-border-main")}
                            >
                                <MapIcon size={14} className="mr-1.5"/>
                                Map
                            </Button>

                            {activeTab !== 'map' && activeTab !== 'requests' && (
                                <Button variant="outline" size="sm" onClick={exportCsv} disabled={totalRecords === 0} className="h-9 px-3 border-border-main">
                                    <Download size={14} className="mr-1.5"/>
                                    Export CSV
                                </Button>
                            )}

                            <Button variant="default" size="sm" onClick={() => setIsAddPersonnelOpen(true)} className="h-9 px-3">
                                <Plus size={14} className="mr-1.5"/>
                                Add person
                            </Button>
                        </div>
                    </div>

                    {activeTab !== 'map' && activeTab !== 'requests' && (
                        <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-2 p-2 rounded-xl bg-bg-secondary border border-border-main shadow-sm">
                            <div className="flex items-center gap-2">
                                <div className="flex items-center bg-bg-tertiary rounded-md border border-border-sub p-0.5 h-9">
                                    <Button 
                                        variant="ghost" 
                                        size="icon-sm" 
                                        className={cn("h-7 w-7", viewMode === 'rows' && "bg-bg-secondary text-brand-red")}
                                        onClick={() => setViewMode('rows')}
                                        aria-label="List view" aria-pressed={viewMode === 'rows'}
                                    >
                                        <Rows3 size={11} />
                                    </Button>
                                    <Button 
                                        variant="ghost" 
                                        size="icon-sm" 
                                        className={cn("h-7 w-7", viewMode === 'grid' && "bg-bg-secondary text-brand-red")}
                                        onClick={() => setViewMode('grid')}
                                        aria-label="Card view" aria-pressed={viewMode === 'grid'}
                                    >
                                        <LayoutGrid size={11} />
                                    </Button>
                                </div>
                                <div className="flex items-center gap-1">
                                    <Select value={sortBy} onValueChange={(val: any) => setSortBy(val)}>
                                        <SelectTrigger className="w-[150px] bg-bg-tertiary border-border-sub h-9" aria-label="Sort by">
                                            <div className="flex items-center gap-1.5">
                                                <ArrowUpDown size={10} className="text-text-muted" />
                                                <SelectValue placeholder="Sort" />
                                            </div>
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="name">Name</SelectItem>
                                            {activeTab === 'clients' && <SelectItem value="contacts">Most contacts</SelectItem>}
                                            {activeTab === 'staff' && <SelectItem value="role">Role</SelectItem>}
                                        </SelectContent>
                                    </Select>
                                </div>
                                {activeTab === 'technicians' && inactiveTechCount > 0 && (
                                    <Button
                                        variant={showInactive ? 'default' : 'outline'}
                                        size="sm"
                                        onClick={() => setShowInactive(v => !v)}
                                        className={cn("h-9 px-3 gap-1.5", showInactive ? "bg-brand-red" : "border-border-sub bg-bg-tertiary")}
                                    >
                                        {showInactive ? 'Hide' : 'Show'} inactive ({inactiveTechCount})
                                    </Button>
                                )}
                            </div>

                            <SearchField
                                className="flex-1 md:flex-none md:w-[280px]"
                                placeholder="Search name, email, phone…"
                                value={searchQuery}
                                onChange={setSearchQuery}
                            />
                        </div>
                    )}
                </div>

                <div className="w-full mt-3">
                    <TabsContent value="technicians" className="m-0">
                        {filteredTechnicians.length === 0 && (
                            searchQuery || (!showInactive && inactiveTechCount > 0)
                                ? <EmptyState compact icon={Users} title={`No technicians match${searchQuery ? ' this search' : ''}`} action={searchQuery ? <Button size="sm" variant="outline" onClick={() => setSearchQuery('')}>Clear search</Button> : undefined} />
                                : <EmptyState compact icon={Users} title="No technicians yet" />
                        )}
                        {/* Rows view is desktop-only; mobile always uses the card grid below. */}
                        {viewMode === 'rows' && (
                            <div className="table-wrap hidden md:block">
                                <div className="hidden md:grid grid-cols-[2fr,1fr,1.5fr,1.2fr,1fr] items-center px-4 py-2 bg-bg-tertiary text-text-muted text-[10px] font-bold uppercase tracking-wider border-b border-border-main">
                                    <div className="text-left pl-0">Technician</div>
                                    <div className="text-left">Role</div>
                                    <div className="text-left">Contact</div>
                                    <div className="text-left">Working location</div>
                                    <div className="text-center">Status</div>
                                </div>
                                <ScrollArea className="h-full">
                                    {paginatedTechnicians.map(tech => {
                                        return (
                                        <div key={tech.id} className="grid grid-cols-1 gap-1.5 md:gap-0 md:grid-cols-[2fr,1fr,1.5fr,1.2fr,1fr] items-start md:items-center px-4 py-3 border-b border-border-subtle cursor-pointer hover:bg-bg-tertiary transition-colors last:border-none" onClick={() => handleRowClick(tech)}>
                                            <div className="flex items-center justify-start gap-3 pl-0">
                                                <Avatar className="h-8 w-8 shrink-0 border border-border-sub">
                                                    <AvatarImage src={tech.avatarUrl} />
                                                    <AvatarFallback className="text-[10px]">{(tech.name || 'U').split(' ').map(n => n[0]).join('')}</AvatarFallback>
                                                </Avatar>
                                                <div className="flex flex-col items-start min-w-0">
                                                    <span className="font-semibold text-text-primary text-[13px] truncate w-full text-left">{tech.name || 'Unnamed'}</span>
                                                    <span className="text-[11px] font-mono text-brand-red">{tech.id}</span>
                                                </div>
                                            </div>
                                            <div className="text-left">
                                                <span className="text-[12px] text-text-secondary font-medium">{getPrimaryRoleLabel(tech)}</span>
                                            </div>
                                            <div className="min-w-0 flex flex-col items-start justify-center">
                                                <div className="flex items-center gap-1.5 text-[12px] text-text-primary truncate">
                                                    <Mail size={10} className="text-text-muted shrink-0"/>{tech.email}
                                                </div>
                                                <div className="flex items-center gap-1.5 text-[11px] text-text-muted mt-0.5">
                                                    <Phone size={10} className="text-text-muted shrink-0"/>{tech.phone}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1.5 text-[12px] text-text-secondary min-w-0">
                                                <MapPin size={10} className="text-text-muted shrink-0" />
                                                <span className="truncate">{tech.currentLocation || '—'}</span>
                                            </div>
                                            <div className="flex items-center justify-center">
                                                {isInactiveTechnician(tech) ? (
                                                    <Badge variant="outline" className="text-[10px] h-4 uppercase tracking-wider gap-1 text-text-muted border-border-sub bg-bg-tertiary">
                                                        Inactive
                                                    </Badge>
                                                ) : (
                                                    <Badge variant="active" className="text-[10px] h-4 uppercase tracking-wider">Active</Badge>
                                                )}
                                            </div>
                                        </div>
                                    )})}
                                </ScrollArea>
                            </div>
                        )}
                        <div className={cn("grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4", viewMode === 'rows' && "md:hidden")}>
                                {paginatedTechnicians.map(tech => {
                                    return (
                                        <Card key={tech.id} className="bg-bg-secondary border-border-main hover:border-brand-red transition-all cursor-pointer group" onClick={() => handleRowClick(tech)}>
                                            <CardHeader className="p-4 pb-2 text-left">
                                                <div className="flex justify-between items-start">
                                                    <Avatar className="h-12 w-12 border-2 border-border-sub group-hover:scale-105 transition-transform">
                                                        <AvatarImage src={tech.avatarUrl} />
                                                        <AvatarFallback>{(tech.name || 'U').charAt(0)}</AvatarFallback>
                                                    </Avatar>
                                                </div>
                                                <div className="mt-3 text-left">
                                                    <CardTitle className="text-[13px] font-semibold truncate">{tech.name}</CardTitle>
                                                    <CardDescription className="text-[12px] font-medium text-text-secondary mt-1">{getPrimaryRoleLabel(tech)}</CardDescription>
                                                </div>
                                            </CardHeader>
                                            <CardContent className="p-4 pt-2 space-y-3">
                                                <div className="space-y-1.5">
                                                    <div className="flex items-center gap-2 text-[12px] text-text-muted">
                                                        <MapPin size={10} className="text-brand-red"/>
                                                        <span className="truncate">{tech.address || tech.currentLocation}</span>
                                                    </div>
                                                    <div className="flex items-center gap-2 text-[12px] text-text-muted">
                                                        <Mail size={10}/>
                                                        <span className="truncate">{tech.email}</span>
                                                    </div>
                                                </div>
                                            </CardContent>
                                        </Card>
                                    )
                                })}
                        </div>
                    </TabsContent>

                    <TabsContent value="staff" className="m-0">
                        {filteredStaff.length === 0 && (
                            searchQuery || (false)
                                ? <EmptyState compact icon={Users} title={`No staff match${searchQuery ? ' this search' : ''}`} action={searchQuery ? <Button size="sm" variant="outline" onClick={() => setSearchQuery('')}>Clear search</Button> : undefined} />
                                : <EmptyState compact icon={Users} title="No staff yet" />
                        )}
                        {/* Rows view is desktop-only; mobile always uses the card grid below. */}
                        {viewMode === 'rows' && (
                            <div className="table-wrap hidden md:block">
                                <div className="hidden md:grid grid-cols-[2fr,1.2fr,2fr] items-center px-4 py-2 bg-bg-tertiary text-text-muted text-[10px] font-bold uppercase tracking-wider border-b border-border-main">
                                    <div className="text-left pl-0">Staff member</div>
                                    <div className="text-left">Role</div>
                                    <div className="text-left">Contact</div>
                                </div>
                                {paginatedStaff.map(s => (
                                    <div key={s.id} className="grid grid-cols-1 gap-1.5 md:gap-0 md:grid-cols-[2fr,1.2fr,2fr] items-start md:items-center px-4 py-3 border-b border-border-subtle cursor-pointer hover:bg-bg-tertiary transition-colors last:border-none" onClick={() => handleRowClick(s)}>
                                        <div className="flex items-center justify-start gap-3 pl-0">
                                            <Avatar className="h-8 w-8 shrink-0 border border-border-sub">
                                                <AvatarImage src={s.avatarUrl} />
                                                <AvatarFallback className="text-[10px]">{(s.name || 'S').split(' ').map(n => n[0]).join('')}</AvatarFallback>
                                            </Avatar>
                                            <span className="font-semibold text-text-primary text-[13px] text-left">{s.name || 'Unnamed'}</span>
                                        </div>
                                        <div className="text-left">
                                            <span className="text-[12px] text-text-secondary font-medium">{getPrimaryRoleLabel(s)}</span>
                                        </div>
                                        <div className="min-w-0 flex flex-col items-start justify-center">
                                            <div className="flex items-center gap-1.5 text-[12px] text-text-primary truncate">
                                                <Mail size={10} className="text-text-muted shrink-0"/>{s.email}
                                            </div>
                                            <div className="flex items-center gap-1.5 text-[11px] text-text-muted mt-0.5">
                                                <Phone size={10} className="text-text-muted shrink-0"/>{s.phone}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className={cn("grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4", viewMode === 'rows' && "md:hidden")}>
                                {paginatedStaff.map(s => (
                                    <Card key={s.id} className="bg-bg-secondary border-border-main hover:border-brand-red transition-all cursor-pointer group" onClick={() => handleRowClick(s)}>
                                        <CardHeader className="p-4 pb-2 flex flex-row items-center gap-4 text-left">
                                            <Avatar className="h-12 w-12 border-2 border-border-sub group-hover:scale-105 transition-transform">
                                                <AvatarImage src={s.avatarUrl} />
                                                <AvatarFallback>{(s.name || 'S').charAt(0)}</AvatarFallback>
                                            </Avatar>
                                            <div className="min-w-0">
                                                <CardTitle className="text-[13px] font-semibold truncate">{s.name}</CardTitle>
                                                <CardDescription className="text-[12px] font-medium text-text-secondary mt-1">{getPrimaryRoleLabel(s)}</CardDescription>
                                            </div>
                                        </CardHeader>
                                        <CardContent className="p-4 pt-2 space-y-2">
                                            <div className="flex items-center gap-2 text-[12px] text-text-muted">
                                                <Mail size={10}/>
                                                <span className="truncate">{s.email}</span>
                                            </div>
                                            <div className="flex items-center gap-2 text-[12px] text-text-muted">
                                                <Phone size={10}/>
                                                <span>{s.phone}</span>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                        </div>
                    </TabsContent>

                    <TabsContent value="clients" className="m-0">
                        {filteredCompanies.length === 0 && (
                            searchQuery || (false)
                                ? <EmptyState compact icon={Building2} title={`No clients match${searchQuery ? ' this search' : ''}`} action={searchQuery ? <Button size="sm" variant="outline" onClick={() => setSearchQuery('')}>Clear search</Button> : undefined} />
                                : <EmptyState compact icon={Building2} title="No clients yet" />
                        )}
                        {/* Rows view is desktop-only; mobile always uses the card grid below. */}
                        {viewMode === 'rows' && (
                            <div className="table-wrap hidden md:block">
                                <div className="hidden md:grid grid-cols-[2fr,1.5fr,1fr,1fr] items-center px-4 py-2 bg-bg-tertiary text-text-muted text-[10px] font-bold uppercase tracking-wider border-b border-border-main">
                                    <div className="text-left pl-0">Company</div>
                                    <div className="text-left">Business type</div>
                                    <div className="text-center">Contacts</div>
                                    <div className="text-center"><span className="sr-only">Open</span></div>
                                </div>
                                {paginatedCompanies.map(company => (
                                    <div key={company.name} className="grid grid-cols-1 gap-1.5 md:gap-0 md:grid-cols-[2fr,1.5fr,1fr,1fr] items-start md:items-center px-4 py-3 border-b border-border-subtle cursor-pointer hover:bg-bg-tertiary group transition-colors last:border-none" onClick={() => handleCompanyClick(company.name)}>
                                        <div className="flex items-center justify-start gap-3 pl-0">
                                            <div className="p-1.5 bg-bg-tertiary rounded border border-border-sub group-hover:bg-brand-red-dim transition-colors">
                                                <Building2 size={14} className="text-text-muted group-hover:text-brand-red transition-colors" />
                                            </div>
                                            <span className="font-semibold text-text-primary text-[13px] text-left">{company.name}</span>
                                        </div>
                                        <div className="flex items-center justify-start">
                                            <span className="text-[12px] text-text-secondary font-medium">{company.businessType || '—'}</span>
                                        </div>
                                        <div className="text-center flex items-center justify-center">
                                            <Badge variant="outline" className="text-[10px] h-4 px-2 bg-bg-primary border-border-sub">{company.contacts.length}</Badge>
                                        </div>
                                        <div className="text-center flex items-center justify-center">
                                            <ChevronRight size={14} className="text-text-muted group-hover:text-text-primary group-hover:translate-x-1 transition-all" />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className={cn("grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4", viewMode === 'rows' && "md:hidden")}>
                                {paginatedCompanies.map(company => (
                                    <Card key={company.name} className="bg-bg-secondary border-border-main hover:border-brand-red transition-all cursor-pointer group" onClick={() => handleCompanyClick(company.name)}>
                                        <CardHeader className="p-4 pb-2 text-left">
                                            <div className="p-2 bg-bg-tertiary rounded w-fit border border-border-sub group-hover:bg-brand-red-dim transition-colors mb-2">
                                                <Building2 size={18} className="text-text-muted group-hover:text-brand-red transition-colors" />
                                            </div>
                                            <CardTitle className="text-[13px] font-semibold truncate">{company.name}</CardTitle>
                                            <CardDescription className="text-[12px] font-medium text-text-secondary mt-1">{company.businessType || '—'}</CardDescription>
                                        </CardHeader>
                                        <CardContent className="p-4 pt-2">
                                            <div className="flex items-center justify-between p-2 rounded bg-bg-primary border border-border-sub">
                                                <span className="text-[11px] font-bold text-text-muted">Contacts</span>
                                                <Badge variant="outline" className="h-4 text-[10px] font-mono">{company.contacts.length}</Badge>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                        </div>
                    </TabsContent>

                    <TabsContent value="requests" className="m-0 animate-in fade-in duration-300">
                        <Tabs defaultValue={searchParams.get('subtab') || "personnel"} className="w-full">
                            <TabsList className="tabs !bg-bg-secondary/50 border border-border-sub mb-6 h-9">
                                <TabsTrigger value="personnel" className="tab !px-6 h-full flex items-center gap-2">
                                    Time off
                                    {personnelRequestsCount > 0 && (
                                        <Badge variant="destructive" className="h-3.5 px-1.5 text-[10px]">{personnelRequestsCount}</Badge>
                                    )}
                                </TabsTrigger>
                                <TabsTrigger value="client" className="tab !px-6 h-full flex items-center gap-2">
                                    Site requests
                                    {clientRequestsCount > 0 && (
                                        <Badge variant="destructive" className="h-3.5 px-1.5 text-[10px]">{clientRequestsCount}</Badge>
                                    )}
                                </TabsTrigger>
                                <TabsTrigger value="users" className="tab !px-6 h-full flex items-center gap-2">
                                    Access requests
                                    {pendingUsers.length > 0 && (
                                        <Badge variant="destructive" className="h-3.5 px-1.5 text-[10px]">{pendingUsers.length}</Badge>
                                    )}
                                </TabsTrigger>
                            </TabsList>
                            
                            <TabsContent value="personnel" className="mt-0">
                                <div className="max-w-3xl space-y-4">
                                    <div className="flex items-center justify-between border-b border-border-sub pb-2 px-1">
                                        <h3 className="text-[13px] font-semibold text-text-primary flex items-center gap-2">
                                            <CalendarIcon size={14} className="text-brand-red"/>
                                            Time-off requests
                                        </h3>
                                        <Badge variant="outline" className="text-[10px] uppercase tracking-wider">{personnelRequestsCount} Pending</Badge>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {timeOffRequests.filter(r => r.status === 'pending').map(req => {
                                            const tech = personnel.find(p => p.id === req.techId);
                                            return (
                                                <Card key={req.id} className="bg-bg-secondary border-border-sub shadow-sm">
                                                    <CardContent className="p-4 space-y-3">
                                                        <div className="flex items-center justify-between">
                                                            <div className="flex items-center gap-3">
                                                                <Avatar className="h-8 w-8 border border-border-sub">
                                                                    <AvatarImage src={tech?.avatarUrl} />
                                                                    <AvatarFallback>{(tech?.name || 'U').charAt(0)}</AvatarFallback>
                                                                </Avatar>
                                                                <div className="text-left">
                                                                    <p className="text-xs font-bold text-text-primary tracking-wide">{tech?.name || 'Technician'}</p>
                                                                    <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider">{req.type} Request</p>
                                                                </div>
                                                            </div>
                                                            <div className="text-right">
                                                                <p className="text-[12px] font-mono font-bold text-text-primary">{req.startDate}</p>
                                                                <p className="text-[10px] text-text-muted font-bold">to {req.endDate}</p>
                                                            </div>
                                                        </div>
                                                        <div className="p-2.5 rounded bg-bg-primary/50 border border-border-sub text-[12px] text-text-secondary leading-relaxed text-left">
                                                            &quot;{req.reason}&quot;
                                                        </div>
                                                        <div className="flex gap-2">
                                                            <Button variant="outline" size="sm" className="flex-1 h-7 text-[11px] font-bold border-border-alert text-text-red hover:bg-brand-red-dim" onClick={() => updateDoc(doc(db, 'timeOffRequests', req.id), { status: 'denied' }).then(() => NotificationService.notify(req.techId, 'Time off not approved',
                                                                `Your ${req.type} request for ${displayDate(req.startDate)} to ${displayDate(req.endDate)} was denied. Talk to dispatch if you have questions.`, undefined, { portal: 'tech' }))}>Deny</Button>
                                                            <Button variant="default" size="sm" className="flex-1 h-7 text-[11px] font-bold bg-text-green hover:bg-text-green/90" onClick={() => updateDoc(doc(db, 'timeOffRequests', req.id), { status: 'approved' }).then(() => NotificationService.notify(req.techId, 'Time off approved',
                                                                `Your ${req.type} request for ${displayDate(req.startDate)} to ${displayDate(req.endDate)} was approved.`, undefined, { portal: 'tech' }))}>Approve</Button>
                                                        </div>
                                                    </CardContent>
                                                </Card>
                                            );
                                        })}
                                    </div>
                                    {timeOffRequests.filter(r => r.status === 'pending').length === 0 && (
                                        <div className="p-12 text-center border border-dashed border-border-sub rounded-xl bg-bg-secondary/30">
                                            <ShieldAlert size={32} className="mx-auto text-text-muted mb-2 opacity-20" />
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">No pending absence logs</p>
                                        </div>
                                    )}
                                </div>
                            </TabsContent>

                            <TabsContent value="client" className="mt-0">
                                <div className="max-w-3xl space-y-4">
                                    <div className="flex items-center justify-between border-b border-border-sub pb-2 px-1">
                                        <h3 className="text-[13px] font-semibold text-text-primary flex items-center gap-2">
                                            <Building2 size={14} className="text-accent-gold"/>
                                            Client coordinate verification
                                        </h3>
                                        <Badge variant="outline" className="text-[10px] uppercase tracking-wider">{clientRequestsCount} Pending</Badge>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {siteRequests.filter(r => r.status === 'pending').map(req => (
                                            <Card key={req.id} className="bg-bg-secondary border-border-sub shadow-sm">
                                                <CardContent className="p-4 space-y-3">
                                                    <div className="flex items-center justify-between">
                                                        <div className="flex items-center gap-3">
                                                            <div className="p-2 bg-bg-tertiary rounded border border-border-sub text-accent-gold">
                                                                <MapPin size={16} />
                                                            </div>
                                                            <div className="text-left">
                                                                <p className="text-xs font-bold text-text-primary tracking-wide">{req.siteName}</p>
                                                                <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider">{req.clientName}</p>
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">Submitted</p>
                                                            <p className="text-[12px] font-mono font-bold text-text-primary">{req.submittedDate}</p>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2 text-[12px] text-text-secondary bg-bg-primary p-2 rounded border border-border-sub">
                                                        <Navigation size={12} className="text-brand-red shrink-0"/>
                                                        <span className="truncate">{req.location}</span>
                                                    </div>
                                                    <div className="flex gap-2">
                                                        <Button variant="outline" size="sm" className="flex-1 h-7 text-[11px] font-bold border-border-alert text-text-red hover:bg-brand-red-dim" onClick={() => updateDoc(doc(db, 'siteRequests', req.id), { status: 'denied' })}>Reject</Button>
                                                        <Button variant="default" size="sm" className="flex-1 h-7 text-[11px] font-bold bg-brand-red" onClick={async () => {
                                                            await updateDoc(doc(db, 'siteRequests', req.id), { status: 'approved' });
                                                            const siteId = await makeSiteId();
                                                            await setDoc(doc(db, 'sites', siteId), {
                                                                id: siteId,
                                                                name: req.siteName,
                                                                clientId: req.clientId,
                                                                clientName: req.clientName,
                                                                location: req.location,
                                                                managerName: req.managerName || '',
                                                                managerPhone: req.managerPhone || '',
                                                                status: 'active',
                                                                createdAt: new Date().toISOString(),
                                                            });
                                                        }}>Approve</Button>
                                                    </div>
                                                </CardContent>
                                            </Card>
                                        ))}
                                    </div>
                                    {siteRequests.filter(r => r.status === 'pending').length === 0 && (
                                        <div className="p-12 text-center border border-dashed border-border-sub rounded-xl bg-bg-secondary/30">
                                            <MapPin size={32} className="mx-auto text-text-muted mb-2 opacity-20" />
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">No pending site verifications</p>
                                        </div>
                                    )}
                                </div>
                            </TabsContent>

                            <TabsContent value="users" className="mt-0">
                                <div className="max-w-3xl space-y-4">
                                    <div className="flex items-center justify-between border-b border-border-sub pb-2 px-1">
                                        <h3 className="text-[13px] font-semibold text-text-primary flex items-center gap-2">
                                            <Clock size={14} className="text-accent-gold"/>
                                            Pending access requests
                                        </h3>
                                        <Badge variant="outline" className="text-[10px] uppercase tracking-wider">{pendingUsers.length} Pending</Badge>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {pendingUsers.map(user => (
                                            <Card key={user.id} className="bg-bg-secondary border-border-sub shadow-sm">
                                                <CardContent className="p-4 space-y-3">
                                                    <div className="flex items-center justify-between">
                                                        <div className="flex items-center gap-3">
                                                            <Avatar className="h-8 w-8 border border-border-sub">
                                                                <AvatarImage src={user.avatarUrl || user.photoURL} />
                                                                <AvatarFallback>{(user.name || 'U').charAt(0).toUpperCase()}</AvatarFallback>
                                                            </Avatar>
                                                            <div className="text-left min-w-0">
                                                                <p className="text-xs font-bold text-text-primary tracking-wide truncate">{user.name || 'Unknown User'}</p>
                                                                <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider truncate">{user.email}</p>
                                                            </div>
                                                        </div>
                                                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-accent-gold/40 bg-accent-gold/10 text-accent-gold text-[10px] font-bold uppercase tracking-wider shrink-0">
                                                            <Clock size={8} /> Pending
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-3 text-[10px] text-text-muted uppercase font-bold tracking-wider">
                                                        <span className="px-1.5 py-0.5 rounded bg-bg-tertiary border border-border-sub">
                                                            {user.createdVia === 'google_sso' ? 'Google SSO' : 'Email'}
                                                        </span>
                                                        {user.requestedAt && (
                                                            <span>Requested {(() => { try { return format(parseISO(user.requestedAt), 'MMM d, yyyy'); } catch { return user.requestedAt; } })()}</span>
                                                        )}
                                                    </div>
                                                    <div className="flex gap-2">
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            className="flex-1 h-7 text-[11px] font-bold border-border-alert text-text-red hover:bg-brand-red-dim"
                                                            onClick={() => { setSelectedPendingUser(user); setDenyReason(''); setDenyOpen(true); }}
                                                        >
                                                            <UserX size={10} className="mr-1"/> Deny
                                                        </Button>
                                                        <Button
                                                            variant="default"
                                                            size="sm"
                                                            className="flex-1 h-7 text-[11px] font-bold bg-text-green hover:bg-text-green/90"
                                                            onClick={() => { setSelectedPendingUser(user); setSelectedRoles([]); setPrimaryRole(''); setApproveOpen(true); }}
                                                        >
                                                            <UserPlus size={10} className="mr-1"/> Approve
                                                        </Button>
                                                    </div>
                                                </CardContent>
                                            </Card>
                                        ))}
                                    </div>
                                    {pendingUsers.length === 0 && (
                                        <div className="p-12 text-center border border-dashed border-border-sub rounded-xl bg-bg-secondary/30">
                                            <UserCheck size={32} className="mx-auto text-text-muted mb-2 opacity-20" />
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">No pending access requests</p>
                                        </div>
                                    )}
                                </div>
                            </TabsContent>
                        </Tabs>
                    </TabsContent>

                    <TabsContent value="map" className="m-0">
                         <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:h-[650px] mt-4">
                            <Card className="lg:col-span-2 h-[340px] lg:h-auto bg-bg-secondary border-border-main overflow-hidden relative">
                                <div className="absolute inset-0 bg-bg-primary">
                                     <LocationMap key={selectedMapAddress || 'all'} location={selectedMapAddress} zoom={13} interactive />

                                    {selectedMapEntity && (
                                        <div className="absolute top-3 left-3 right-3 sm:right-auto z-[500] sm:w-full sm:max-w-[280px] animate-in fade-in slide-in-from-left-4 duration-500">
                                            <Card className="bg-bg-elevated border-border-default shadow-2xl overflow-hidden">
                                                <CardHeader className="p-3 bg-bg-tertiary/50 border-b border-border-sub relative">
                                                    <button aria-label="Close" 
                                                        onClick={() => setSelectedMapAddress(null)}
                                                        className="absolute top-2 right-2 text-text-muted hover:text-text-primary"
                                                    >
                                                        <X size={14}/>
                                                    </button>
                                                    <div className="flex items-center gap-3">
                                                        {selectedMapEntity.metaType === 'tech' ? (
                                                            <Avatar className="h-8 w-8 border border-border-sub">
                                                                <AvatarImage src={(selectedMapEntity as Technician).avatarUrl} />
                                                                <AvatarFallback>{((selectedMapEntity as Technician).name || 'U').charAt(0)}</AvatarFallback>
                                                            </Avatar>
                                                        ) : (
                                                            <div className={cn(
                                                                "p-1.5 rounded border shadow-sm",
                                                                (selectedMapEntity as any).isLive ? "bg-green-dim border-green-border text-text-green" : "bg-bg-secondary rounded border border-border-sub text-accent-gold"
                                                            )}>
                                                                <Building2 size={16} />
                                                            </div>
                                                        )}
                                                        <div className="min-w-0 text-left">
                                                            <CardTitle className="text-xs truncate">{(selectedMapEntity as any).name || 'Unnamed'}</CardTitle>
                                                            <p className="text-[10px] text-text-muted font-bold uppercase tracking-wider">
                                                                {selectedMapEntity.metaType === 'tech' ? (selectedMapEntity as Technician).role : (selectedMapEntity as any).clientCompany}
                                                            </p>
                                                        </div>
                                                    </div>
                                                </CardHeader>
                                                <CardContent className="p-3 space-y-3 text-left">
                                                    <div className="flex items-start gap-2">
                                                        <MapPin size={12} className="text-brand-red shrink-0 mt-0.5" />
                                                        <p className="text-[12px] text-text-secondary leading-tight font-medium">{(selectedMapEntity as any).location}</p>
                                                    </div>
                                                    {selectedMapEntity.metaType === 'tech' ? (
                                                        <div className="flex items-center justify-between pt-1 border-t border-border-sub/30 mt-1">
                                                            <div className="space-y-0.5 text-left">
                                                                <p className="text-[10px] font-bold uppercase text-text-muted tracking-wider">Role</p>
                                                                <p className="text-xs font-bold text-text-primary">{getPrimaryRoleLabel(selectedMapEntity as Technician)}</p>
                                                            </div>
                                                            <Button 
                                                                size="sm" 
                                                                variant="outline" 
                                                                className="h-6 text-[10px] font-bold"
                                                                onClick={() => handleRowClick(selectedMapEntity as Technician)}
                                                            >
                                                                <Eye size={10} className="mr-1"/> Profile
                                                            </Button>
                                                        </div>
                                                    ) : (
                                                        <div className="space-y-2 pt-1 border-t border-border-sub/30 mt-1">
                                                            {(selectedMapEntity as any).isLive && (
                                                                <div className="flex items-center gap-2 p-1.5 rounded bg-green-dim border border-green-border mb-1">
                                                                    <div className="h-1.5 w-1.5 rounded-full bg-text-green animate-pulse" />
                                                                    <span className="text-[10px] font-bold text-text-green uppercase tracking-wider">Tech on site now</span>
                                                                </div>
                                                            )}
                                                            <div className="flex items-center justify-between">
                                                                <div className="space-y-0.5 text-left">
                                                                    <p className="text-[10px] font-bold uppercase text-text-muted tracking-wider">Site type</p>
                                                                    <p className="text-[12px] font-bold text-text-primary">Standard Site</p>
                                                                </div>
                                                                <Button 
                                                                    size="sm" 
                                                                    variant="outline" 
                                                                    className="h-6 text-[10px] font-bold"
                                                                    onClick={() => handleCompanyClick((selectedMapEntity as any).clientCompany)}
                                                                >
                                                                    <ShieldCheck size={10} className="mr-1"/> Audit Site
                                                                </Button>
                                                            </div>
                                                        </div>
                                                    )}
                                                </CardContent>
                                            </Card>
                                        </div>
                                    )}

                                    <div className="absolute top-2 right-2 z-10 bg-black/80 backdrop-blur-md p-1 rounded border border-white/10 shadow-2xl">
                                        <div className="flex items-center gap-1.5 px-1.5 py-0.5">
                                            <Label htmlFor="map-toggle" className="text-[12px] font-medium text-white cursor-pointer opacity-70">Techs</Label>
                                            <Switch 
                                                id="map-toggle" 
                                                className="scale-[0.6] data-[state=unchecked]:bg-brand-red data-[state=checked]:bg-brand-red"
                                                checked={mapViewMode === 'sites'} 
                                                onCheckedChange={(val) => {
                                                    setMapViewMode(val ? 'sites' : 'techs');
                                                    setSelectedMapAddress(null);
                                                }} 
                                            />
                                            <Label htmlFor="map-toggle" className="text-[12px] font-medium text-white cursor-pointer opacity-70">Sites</Label>
                                        </div>
                                    </div>
                                </div>
                            </Card>
                            
                            <Card className="h-[420px] lg:h-auto bg-bg-secondary border-border-main flex flex-col overflow-hidden">
                                <div className="p-4 border-b border-border-sub bg-bg-tertiary/50 space-y-3">
                                    <h3 className="text-[13px] font-semibold text-text-primary flex items-center gap-2">
                                        {mapViewMode === 'techs' ? <User size={14} className="text-brand-red"/> : <Building2 size={14} className="text-accent-gold"/>}
                                        {mapViewMode === 'techs' ? 'Technician home bases' : 'Client site locations'}
                                    </h3>
                                    <div className="search-wrap !mb-0 h-8">
                                        <Search className="h-3 w-3" />
                                        <input 
                                            className="search-input !w-full !h-8 !text-[10px]" 
                                            placeholder="Search name or address…" 
                                            value={mapSearch}
                                            onChange={(e) => setMapSearch(e.target.value)}
                                        />
                                    </div>
                                </div>
                                <ScrollArea className="flex-1">
                                    <div className="divide-y divide-border-sub">
                                        {filteredMapLocations.map(loc => (
                                            <div 
                                                key={loc.id} 
                                                onClick={() => setSelectedMapAddress(loc.location)}
                                                className={cn(
                                                    "p-4 hover:bg-bg-tertiary transition-colors cursor-pointer group",
                                                    selectedMapAddress === loc.location && "bg-bg-tertiary border-l-2 border-brand-red"
                                                )}
                                            >
                                                <div className="flex items-start gap-3">
                                                    <div className={cn(
                                                        "p-2 rounded border border-border-sub shrink-0 transition-all relative",
                                                        loc.type === 'tech' ? "bg-brand-red-dim/20 text-brand-red group-hover:bg-brand-red group-hover:text-white" : 
                                                        loc.isLive ? "bg-green-dim/20 text-text-green border-green-border group-hover:bg-text-green group-hover:text-on-positive" :
                                                        "bg-accent-gold-dim/20 text-accent-gold group-hover:bg-accent-gold group-hover:text-on-warning"
                                                    )}>
                                                        {loc.type === 'tech' ? <User size={14}/> : <Building2 size={14}/>}
                                                        {loc.isLive && (
                                                            <div className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-text-green animate-pulse" />
                                                        )}
                                                    </div>
                                                    <div className="space-y-0.5 overflow-hidden text-left">
                                                        <div className="flex items-center gap-2">
                                                            <p className="text-xs font-bold text-text-primary truncate">{loc.name}</p>
                                                            {loc.isLive && <Badge variant="active" className="h-4 px-1 text-[10px]">On site</Badge>}
                                                        </div>
                                                        <p className="text-[10px] text-text-muted uppercase tracking-tight flex items-center gap-1">
                                                            <Navigation size={8}/> {loc.location}
                                                        </p>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                        {filteredMapLocations.length === 0 && (
                                            <div className="p-12 text-center">
                                                <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider">No locations match</p>
                                            </div>
                                        )}
                                    </div>
                                </ScrollArea>
                            </Card>
                         </div>
                    </TabsContent>
                </div>

                {activeTab !== 'map' && activeTab !== 'requests' && totalRecords > 0 && (
                    <div className="mt-3 flex items-center justify-between p-2 bg-bg-secondary rounded-lg border border-border-sub">
                        <div className="flex items-center gap-4">
                            <p className="text-[12px] text-text-muted">
                                <span className="text-text-primary font-medium">{(currentPage - 1) * itemsPerPage + 1}–{Math.min(currentPage * itemsPerPage, totalRecords)}</span> of {totalRecords}
                            </p>
                        </div>
                        
                        <div className="flex items-center gap-1">
                            <Button aria-label="Previous page" 
                                variant="outline" 
                                size="icon-sm" 
                                disabled={currentPage === 1}
                                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                className="h-8 w-8 border-border-sub bg-bg-primary"
                            >
                                <ChevronLeft size={12} />
                            </Button>
                            <div className="flex items-center gap-1 px-2">
                                <span className="text-[12px] font-medium text-text-primary">Page {currentPage} of {totalPages}</span>
                            </div>
                            <Button aria-label="Next page" 
                                variant="outline" 
                                size="icon-sm" 
                                disabled={currentPage === totalPages}
                                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                className="h-8 w-8 border-border-sub bg-bg-primary"
                            >
                                <ChevronRight size={12} />
                            </Button>
                        </div>
                    </div>
                )}
            </Tabs>
            
            <AddPersonnelDialog 
                isOpen={isAddPersonnelOpen} 
                setIsOpen={setIsAddPersonnelOpen} 
                onSave={handleAddPersonnel}
            />
            
            {/* Approve User Dialog */}
            <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
                <DialogContent className="bg-bg-secondary border-border-main max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <UserPlus size={16} className="text-text-green" />
                            Grant Access — {selectedPendingUser?.name}
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <div>
                            <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider mb-3">Assign Roles</p>
                            <div className="grid grid-cols-2 gap-2">
                                {ALL_ROLES.map(r => (
                                    <label key={r.value} className="flex items-center gap-2 cursor-pointer group">
                                        <Checkbox
                                            checked={selectedRoles.includes(r.value)}
                                            onCheckedChange={(checked) => {
                                                setSelectedRoles(prev =>
                                                    checked ? [...prev, r.value] : prev.filter(v => v !== r.value)
                                                );
                                                if (!checked && primaryRole === r.value) setPrimaryRole('');
                                            }}
                                            className="border-border-main data-[state=checked]:bg-brand-red data-[state=checked]:border-brand-red"
                                        />
                                        <span className="text-[10px] font-bold uppercase tracking-wide text-text-secondary group-hover:text-text-primary transition-colors">{r.label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                        {selectedRoles.length > 0 && (
                            <div>
                                <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider mb-3">Primary Role</p>
                                <div className="space-y-1.5">
                                    {selectedRoles.map(rv => {
                                        const label = ALL_ROLES.find(r => r.value === rv)?.label || rv;
                                        return (
                                            <label key={rv} className="flex items-center gap-2 cursor-pointer group">
                                                <input
                                                    type="radio"
                                                    name="primaryRole"
                                                    value={rv}
                                                    checked={primaryRole === rv}
                                                    onChange={() => setPrimaryRole(rv)}
                                                    className="accent-brand-red"
                                                />
                                                <span className="text-[10px] font-bold uppercase tracking-wide text-text-secondary group-hover:text-text-primary transition-colors">{label}</span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" size="sm" onClick={() => setApproveOpen(false)} className="text-[11px] font-bold">Cancel</Button>
                        <Button
                            size="sm"
                            disabled={selectedRoles.length === 0 || !primaryRole || approving}
                            onClick={handleApproveUser}
                            className="text-[11px] font-bold bg-text-green hover:bg-text-green/90"
                        >
                            {approving ? 'Approving...' : 'Grant Access'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Deny User Dialog */}
            <Dialog open={denyOpen} onOpenChange={setDenyOpen}>
                <DialogContent keepInput className="bg-bg-secondary border-border-main max-w-sm">
                    <DialogHeader>
                        <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <UserX size={16} className="text-brand-red" />
                            Deny Access — {selectedPendingUser?.name}
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-2">
                        <p className="text-[12px] text-text-secondary leading-relaxed">
                            The user will see a denied message on their pending screen. You may optionally provide a reason.
                        </p>
                        <div>
                            <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider mb-2">Reason (optional)</p>
                            <Input
                                value={denyReason}
                                onChange={e => setDenyReason(e.target.value)}
                                placeholder="e.g. Not an authorized contractor"
                                className="bg-bg-primary border-border-sub text-xs h-9"
                            />
                        </div>
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" size="sm" onClick={() => setDenyOpen(false)} className="text-[11px] font-bold">Cancel</Button>
                        <Button
                            size="sm"
                            disabled={denying}
                            onClick={handleDenyUser}
                            className="text-[11px] font-bold bg-brand-red hover:bg-brand-red-hover"
                        >
                            {denying ? 'Denying...' : 'Deny Access'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Client Company Detail Sheet */}
            <Sheet open={!!selectedClientCompany} onOpenChange={open => !open && setSelectedClientCompany(null)}>
                <SheetContent side="right" className="bg-bg-elevated border-border-main w-full max-w-md overflow-y-auto">
                    {selectedClientCompany && (
                        <>
                            <SheetHeader className="mb-4">
                                <SheetTitle className="text-base font-semibold flex items-center gap-2">
                                    <Building2 size={14} className="text-brand-red" />
                                    {selectedClientCompany.name}
                                </SheetTitle>
                                {selectedClientCompany.businessType && (
                                    <p className="text-[12px] text-text-muted">{selectedClientCompany.businessType}</p>
                                )}
                            </SheetHeader>
                            <div className="space-y-3">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                                    Contacts ({selectedClientCompany.contacts.length})
                                </p>
                                {selectedClientCompany.contacts.map(contact => (
                                    <div key={contact.id} className="p-3 rounded-lg bg-bg-secondary border border-border-sub space-y-1.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <Avatar className="h-7 w-7 shrink-0">
                                                    <AvatarImage src={contact.avatarUrl} />
                                                    <AvatarFallback className="text-[11px] font-bold">{(contact.name || '?').slice(0,2).toUpperCase()}</AvatarFallback>
                                                </Avatar>
                                                <div className="min-w-0">
                                                    <p className="text-[12px] font-bold text-text-primary truncate">{contact.name}</p>
                                                    <p className="text-[12px] text-text-muted">{contact.role || 'Client'}</p>
                                                </div>
                                            </div>
                                            <Badge variant="outline" className={cn('text-[10px] h-4 shrink-0', contact.approvalStatus === 'approved' ? 'text-text-green border-text-green/30' : 'text-text-muted')}>
                                                {contact.approvalStatus || 'pending'}
                                            </Badge>
                                        </div>
                                        {contact.email && (
                                            <p className="text-[11px] text-text-muted flex items-center gap-1.5">
                                                <Mail size={9} /> {contact.email}
                                            </p>
                                        )}
                                        {contact.phone && (
                                            <p className="text-[11px] text-text-muted flex items-center gap-1.5">
                                                <Phone size={9} /> {contact.phone}
                                            </p>
                                        )}
                                    </div>
                                ))}
                                {selectedClientCompany.contacts[0]?.id && canOpenClient && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="w-full h-9 mt-2"
                                        onClick={() => { router.push('/admin/clients/' + selectedClientCompany.contacts[0].id); setSelectedClientCompany(null); }}
                                    >
                                        <ExternalLink size={10} className="mr-1.5" /> Open Full Profile
                                    </Button>
                                )}
                            </div>
                        </>
                    )}
                </SheetContent>
            </Sheet>

        </>
    );
}
