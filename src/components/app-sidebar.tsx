"use client";
import { onSharedSnapshot } from '@/lib/shared-snapshot';

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { doc, onSnapshot, collection, query, where } from "firebase/firestore";
import { hasPermission, type Permission } from "@/lib/permissions";
import type { Technician } from "@/lib/types";
import { isServiceTicketDoc } from "@/lib/request-intake";
import { useNewArrivals, ARRIVAL_KEYS, unassignedArrivalIds, reviewArrivalIds, recentAssignmentArrivalIds, recentAssignmentCutoff } from "@/hooks/use-new-arrivals";
import { NewArrivalPing } from "@/components/new-arrival-ping";
import { PlaceHolderImages } from "@/lib/placeholder-images";
import { UserNav } from "@/components/user-nav";
import { PortalSwitcher } from "@/components/portal-switcher";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  LayoutDashboard,
  Wrench,
  Briefcase,
  Users,
  Banknote,
  Activity,
  Coins,
  FolderKanban,
  ClipboardList,
  FileText,
  BookOpen,
  BarChart2,
  Target,
  CalendarDays,
  MessageSquare,
  Building2,
  Receipt,
  Package,
  Flag,
  Inbox,
  FileSearch,
  ClipboardCheck,
  CheckCircle2,
  MapPinned,
} from "lucide-react";
import { isAssignedTo } from '@/lib/jobs';

type NavItem = {
  href: string;
  label: string;
  icon: React.ElementType;
  permission: Permission;
};

type NavGroup = {
  label?: string;
  items: NavItem[];
};

const adminNavGroups: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/admin/dashboard",        label: "Dashboard",        icon: LayoutDashboard, permission: "admin.dashboard.view" },
      { href: "/admin/reports",          label: "History",          icon: Activity,        permission: "admin.reports.view" },
      { href: "/admin/analytics",        label: "Insights",         icon: BarChart2,     permission: "admin.reports.view" },
      { href: "/admin/company-planning", label: "Company Planning", icon: Flag,            permission: "admin.reports.view" },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/admin/requests",     label: "Requests",     icon: Inbox,       permission: "admin.requests.view" },
      { href: "/admin/dispatch",     label: "Dispatch",     icon: Wrench,      permission: "admin.dispatch.view" },
      { href: "/admin/calendar",     label: "Schedule",     icon: CalendarDays, permission: "admin.schedule.view" },
      { href: "/admin/assignments",  label: "Assignments",  icon: ClipboardList, permission: "admin.assignments.view" },
      { href: "/admin/projects",     label: "Projects",     icon: Briefcase,   permission: "admin.projects.view" },
    ],
  },
  {
    label: "People & Communication",
    items: [
      { href: "/admin/directory", label: "Directory", icon: Users,         permission: "admin.directory.view" },
      { href: "/admin/messaging", label: "Messages",  icon: MessageSquare, permission: "admin.messages.view" },
    ],
  },
  {
    label: "Sales & Clients",
    items: [
      { href: "/admin/crm",    label: "CRM",           icon: Target,     permission: "admin.crm.view" },
      { href: "/admin/crm/accounts", label: "Accounts", icon: Users,   permission: "admin.crm.view" },
      { href: "/admin/sites",  label: "Clients",  icon: Building2,  permission: "admin.clients.view" },
      { href: "/admin/quotes", label: "Quotes & Invoices",      icon: FileSearch, permission: "admin.crm.view" },
      { href: "/admin/plans",  label: "Service Plans", icon: BookOpen,   permission: "admin.reports.view" },
    ],
  },
  {
    label: "Financials & Assets",
    items: [
      { href: "/admin/financials",    label: "Financials",          icon: Banknote, permission: "admin.financials.view" },
      { href: "/admin/payroll/audit", label: "Payroll",             icon: Receipt,  permission: "admin.financials.view" },
      { href: "/admin/assets",        label: "Assets & Materials",  icon: Package,  permission: "admin.assignments.view" },
    ],
  },
];

// Sales Portal — the CRM screens without any Admin Portal pages.
const salesNavGroups: NavGroup[] = [
  {
    label: "Selling",
    items: [
      { href: "/sales/my-day",   label: "My Day",   icon: CalendarDays, permission: "admin.crm.view" },
      { href: "/sales/pipeline",           label: "Pipeline", icon: Target,       permission: "admin.crm.view" },
      { href: "/sales/accounts",           label: "Accounts", icon: Users,        permission: "admin.crm.view" },
      { href: "/sales/client-finder",      label: "Client Finder", icon: MapPinned, permission: "admin.crm.view" },
      { href: "/sales/quotes",             label: "Quotes",   icon: FileSearch,   permission: "admin.crm.view" },
    ],
  },
];

const techNavGroups: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/tech/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: "tech.dashboard.view" },
      { href: "/tech/activity",  label: "Insights",  icon: Activity,        permission: "tech.dashboard.view" },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/tech/calendar",    label: "Schedule",    icon: CalendarDays,  permission: "tech.schedule.view" },
      { href: "/tech/assignments", label: "Assignments", icon: ClipboardList, permission: "tech.assignments.view" },
      { href: "/tech/projects",    label: "Projects",    icon: FolderKanban,  permission: "tech.projects.view" },
      { href: "/tech/logs",        label: "Logs",        icon: FileText,      permission: "tech.logs.view" },
      { href: "/tech/site-walks",  label: "Site Walks",  icon: ClipboardCheck, permission: "tech.site_walks.view" },
      { href: "/tech/approvals",   label: "Approvals",   icon: CheckCircle2,   permission: "tech.approvals.view" },
      { href: "/tech/sop",         label: "SOP",         icon: BookOpen,       permission: "tech.dashboard.view" },
    ],
  },
  {
    label: "Communication",
    items: [
      { href: "/tech/messaging", label: "Messages", icon: MessageSquare, permission: "tech.messages.view" },
    ],
  },
  {
    label: "Financials",
    items: [
      { href: "/tech/earnings", label: "Earnings", icon: Coins, permission: "tech.earnings.view" },
    ],
  },
];

const clientNavGroups: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/client/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: "client.dashboard.view" },
      { href: "/client/tickets",   label: "Requests",  icon: Inbox,           permission: "client.tickets.view" },
    ],
  },
  {
    label: "Sites & Quotes",
    items: [
      { href: "/client/sites",   label: "Sites",   icon: Building2, permission: "client.sites.view" },
      { href: "/client/quotes",  label: "Quotes",  icon: Receipt,   permission: "client.quotes.view" },
    ],
  },
  {
    label: "Projects",
    items: [
      { href: "/client/projects", label: "Projects", icon: Briefcase, permission: "client.projects.view" },
    ],
  },
  {
    label: "Communication",
    items: [
      { href: "/client/messaging", label: "Messages", icon: MessageSquare, permission: "client.messages.view" },
    ],
  },
  {
    label: "Billing",
    items: [
      { href: "/client/financials", label: "Billing", icon: FileText, permission: "client.financials.view" },
    ],
  },
];

export function AppSidebar() {
  const pathname = usePathname();
  const [currentUser, setCurrentUser] = useState<Technician | undefined>(undefined);
  const [mounted, setMounted] = useState(false);
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [newAssignments, setNewAssignments] = useState(0);
  const logo = PlaceHolderImages.find(img => img.id === "app-logo");

  useEffect(() => {
    setMounted(true);
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser) {
        setFirebaseUid(fbUser.uid);
        const unsubUser = onSnapshot(doc(db, "users", fbUser.uid), (snap) => {
          if (snap.exists()) {
            setCurrentUser({ ...snap.data(), id: snap.id } as Technician);
          } else {
            // No profile yet — no demo-user fallback (it drove nav permissions).
            setCurrentUser(undefined);
          }
        });
        return () => unsubUser();
      } else {
        setFirebaseUid(null);
        setCurrentUser(undefined);
      }
    });
    return () => unsubAuth();
  }, []);

  // Unread DM badge
  useEffect(() => {
    if (!firebaseUid) return;
    const q = query(collection(db, "messages"), where("receiverId", "==", firebaseUid));
    return onSnapshot(q, (snap) => {
      const count = snap.docs.filter(d => {
        const rb = (d.data().readBy || []) as string[];
        return !rb.includes(firebaseUid);
      }).length;
      setUnreadMessages(count);
    });
  }, [firebaseUid]);

  // New assignment badge for techs
  useEffect(() => {
    if (!firebaseUid) return;
    const key = `lastAssignmentSeen_${firebaseUid}`;
    const lastSeen = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    if (!lastSeen) return;
    const q = query(collection(db, "assignments"), where("techId", "==", firebaseUid));
    return onSnapshot(q, (snap) => {
      const count = snap.docs.filter(d => {
        const data = d.data();
        if (!isAssignedTo(data as any, firebaseUid)) return false;
        const updated = data.updatedAt || data.createdAt || "";
        return updated > lastSeen;
      }).length;
      setNewAssignments(count);
    });
  }, [firebaseUid]);

  const isTechPortal = pathname.startsWith("/tech");
  const isClientPortal = pathname.startsWith("/client");
  const isSalesPortal = pathname.startsWith("/sales");
  const isAdminPortal = !isTechPortal && !isClientPortal && !isSalesPortal;

  // Admin "new item just landed" pings (bouncing "!") on Dispatch Hub and
  // Assignments — same keys/lists as the Dispatch page (hooks/use-new-arrivals).
  const canDispatch = mounted && hasPermission(currentUser, "admin.dispatch.view");
  const canAssignments = mounted && hasPermission(currentUser, "admin.assignments.view");
  const [arrivalData, setArrivalData] = useState<{
    unassigned: string[] | null; review: string[] | null; requests: string[] | null; assignments: string[] | null;
  }>({ unassigned: null, review: null, requests: null, assignments: null });
  useEffect(() => {
    if (!isAdminPortal || !firebaseUid || (!canDispatch && !canAssignments)) return;
    const set = (k: keyof typeof arrivalData) => (ids: string[]) => setArrivalData(d => ({ ...d, [k]: ids }));
    const ignore = () => { /* rule/permission denied — no ping */ };
    const unsubs: (() => void)[] = [];
    if (canDispatch) {
      unsubs.push(onSnapshot(query(collection(db, "workOrders"), where("status", "==", "unassigned")),
        snap => set("unassigned")(unassignedArrivalIds(snap.docs.map(d => ({ ...d.data(), id: d.id })))), ignore));
      unsubs.push(onSnapshot(query(collection(db, "assignments"), where("status", "==", "cancelled")),
        snap => set("review")(reviewArrivalIds(snap.docs.map(d => ({ ...d.data(), id: d.id })))), ignore));
      // Shared with Dispatch and Requests — one listener for all three.
      unsubs.push(onSharedSnapshot("clientRequests",
        snap => set("requests")(snap.docs.filter(d => isServiceTicketDoc(d.data())).map(d => d.id)), ignore));
    }
    if (canAssignments) {
      unsubs.push(onSnapshot(query(collection(db, "assignments"), where("assignedAt", ">=", recentAssignmentCutoff())),
        snap => set("assignments")(recentAssignmentArrivalIds(snap.docs.map(d => ({ ...d.data(), id: d.id })))), ignore));
    }
    return () => unsubs.forEach(u => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdminPortal, firebaseUid, canDispatch, canAssignments]);
  const EMPTY: string[] = useMemo(() => [], []);
  const onAdminAssignments = pathname.startsWith("/admin/assignments");
  const pingUnassigned = useNewArrivals(ARRIVAL_KEYS.unassigned, arrivalData.unassigned ?? EMPTY, { ready: arrivalData.unassigned !== null, viewing: false });
  const pingReview = useNewArrivals(ARRIVAL_KEYS.review, arrivalData.review ?? EMPTY, { ready: arrivalData.review !== null, viewing: false });
  const pingRequests = useNewArrivals(ARRIVAL_KEYS.requests, arrivalData.requests ?? EMPTY, { ready: arrivalData.requests !== null, viewing: false });
  const pingAssignments = useNewArrivals(ARRIVAL_KEYS.assignments, arrivalData.assignments ?? EMPTY, { ready: arrivalData.assignments !== null, viewing: onAdminAssignments });
  const dispatchPing = isAdminPortal ? pingUnassigned.newCount + pingReview.newCount + pingRequests.newCount : 0;
  const assignmentsPing = isAdminPortal ? pingAssignments.newCount : 0;
  const portalLabel = isTechPortal ? "Tech Portal" : isClientPortal ? "Client Portal" : isSalesPortal ? "Sales Portal" : "Command Center";
  const dashboardHref = isTechPortal ? "/tech/dashboard" : isClientPortal ? "/client/dashboard" : isSalesPortal ? "/sales/pipeline" : "/admin/dashboard";

  const activeNavGroups = isTechPortal ? techNavGroups : isClientPortal ? clientNavGroups : isSalesPortal ? salesNavGroups : adminNavGroups;

  const filteredGroups = useMemo(() => {
    return activeNavGroups
      .map(group => ({
        ...group,
        items: mounted
          ? group.items.filter(item => hasPermission(currentUser, item.permission))
          : group.items,
      }))
      .filter(group => group.items.length > 0);
  }, [mounted, currentUser, activeNavGroups]);

  const isActive = (href: string) => {
    if (href.endsWith("/dashboard")) return pathname === href;
    if (href === "/admin/crm" && pathname.startsWith("/admin/crm/accounts")) return false;
    // A client's own page lives under /admin/clients but belongs to Clients.
    if (href === "/admin/sites" && pathname.startsWith("/admin/clients/")) return true;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  // Phones: the menu covers the page, so close it once a page is chosen.
  const { setOpenMobile, openMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [pathname, setOpenMobile]);

  // The admin menu is taller than most laptop screens: keep the current page's
  // item in view instead of leaving it below the fold.
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      menuRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [pathname, mounted, currentUser?.id, openMobile]);

  return (
    <Sidebar collapsible="icon" className="border-r border-border-main" style={{ background: "#0f0f0f" }}>
      <SidebarHeader className="border-b border-border-sub px-3 py-3">
        <div className="flex items-center gap-2 overflow-hidden group-data-[collapsible=icon]:justify-center">
          {/* Tap the logo to refresh the page you're on (Dashboard is in the menu). */}
          <button type="button" onClick={() => window.location.reload()} title="Refresh" aria-label="Refresh this page"
            className="flex items-center gap-2.5 min-w-0 text-left rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-red">
            {logo && (
              <Image
                src={logo.imageUrl}
                alt="Aaromach"
                width={30}
                height={30}
                className="shrink-0 object-contain"
                style={{ height: "30px", width: "auto" }}
                priority
              />
            )}
            <div className="flex flex-col min-w-0 group-data-[collapsible=icon]:hidden">
              <span className="font-mono text-[13px] font-bold tracking-tight text-white leading-none truncate">Aaromach</span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-brand-red truncate">{portalLabel}</span>
            </div>
          </button>
        </div>
      </SidebarHeader>

      <SidebarContent className="px-2 py-2">
        <div ref={menuRef} className="space-y-1">
          {filteredGroups.map((group, gi) => (
            <div key={gi}>
              {group.label && (
                <div className={cn("px-2 pb-1", gi > 0 ? "pt-4" : "pt-1")}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted/70 group-data-[collapsible=icon]:hidden">
                    {group.label}
                  </p>
                  <div className="h-px bg-border-main mt-1 group-data-[collapsible=icon]:hidden" />
                </div>
              )}
              <SidebarMenu>
                {group.items.map((item) => {
                  const active = isActive(item.href);
                  const isMessages = item.href.endsWith("/messaging");
                  const isAssignments = item.href.endsWith("/assignments");
                  const badge = isMessages && unreadMessages > 0
                    ? unreadMessages
                    : isAssignments && newAssignments > 0
                    ? newAssignments
                    : 0;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={item.label}
                        className={cn(
                          "h-9 text-[13px] font-medium rounded-md transition-colors",
                          active
                            ? "!bg-brand-red/10 !text-brand-red"
                            : "text-text-muted hover:!bg-bg-tertiary hover:!text-text-primary"
                        )}
                      >
                        <Link href={item.href} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                          <item.icon className="h-4 w-4 shrink-0" />
                          <span className="flex-1">{item.label}</span>
                          {isAdminPortal && item.href === "/admin/dispatch" && <NewArrivalPing count={dispatchPing} className="group-data-[collapsible=icon]:hidden" />}
                          {isAdminPortal && item.href === "/admin/assignments" && <NewArrivalPing count={assignmentsPing} className="group-data-[collapsible=icon]:hidden" />}
                          {badge > 0 && (
                            <span className="ml-auto text-[10px] font-bold bg-brand-red text-white rounded-full min-w-[16px] h-4 flex items-center justify-center px-1 group-data-[collapsible=icon]:hidden">
                              {badge > 99 ? "99+" : badge}
                            </span>
                          )}
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </div>
          ))}
        </div>
      </SidebarContent>

      <SidebarFooter className="border-t border-border-sub p-3 space-y-2">
        <div className="group-data-[collapsible=icon]:hidden">
          <PortalSwitcher />
        </div>
        <div className="flex items-center justify-between gap-2 group-data-[collapsible=icon]:justify-center">
          <div className="group-data-[collapsible=icon]:hidden">
            <UserNav />
          </div>
          <SidebarTrigger className="text-text-muted hover:text-text-primary shrink-0" />
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
