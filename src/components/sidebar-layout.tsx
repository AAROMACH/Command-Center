"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { NavHistoryTracker } from '@/components/nav-history';
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { AlertBand } from "@/components/alert-band";
import { MessagesMenu } from "@/components/messages-menu";
import { NotificationBell } from "@/components/notification-bell";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/contexts/auth-context";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { startNativePush } from "@/lib/native-push";
import { refreshWebPush } from "@/lib/web-push";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { HelpAssistant } from "@/components/help-assistant";
import { AnnouncementBanner } from "@/components/announcement-banner";
import { getAvailablePortals } from "@/lib/permissions";
import { canAccessPath } from "@/lib/route-permissions";
import { Home, CalendarDays, FileText, Coins, Wrench, ClipboardList, Inbox, Receipt, Target, Users, FileSearch, Settings, Briefcase } from "lucide-react";

export function SidebarLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading } = useAuth();
  const mainRef = useRef<HTMLElement>(null);
  const isTechPortal = pathname.startsWith("/tech");
  const isAdminPortal = pathname.startsWith("/admin");
  const isSalesPortal = pathname.startsWith("/sales");
  const isClientPortal = pathname.startsWith("/client");

  // Enforce one composite effective-access decision (portal lock + page
  // permission) for direct-URL/refresh access — the same result the nav and
  // middleware use, read from the live user doc. A page hidden from the nav, or
  // inside a locked portal, must not be reachable by direct URL either. Only
  // gate once a real user profile has loaded — while loading (or when no
  // Firestore profile exists) the middleware/session flow remains in charge.
  const denied = !loading && !!user && !canAccessPath(user, pathname);

  // Every page keeps its scroll position: saved per page as you scroll, put
  // back when you return (Back, or the nav). Lists load after the page shows,
  // so keep trying for a moment until there's enough page to scroll to.
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const key = `scroll:${pathname}`;
    let target = 0;
    try { target = Number(sessionStorage.getItem(key)) || 0; } catch { /* storage blocked */ }
    let tries = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const restore = () => {
      main.scrollTop = target; // 0 for a page not visited yet: start at the top
      if (!target) return;
      if (Math.abs(main.scrollTop - target) > 2 && tries++ < 30) timer = setTimeout(restore, 100);
    };
    restore();
    const save = () => { tries = 99; try { sessionStorage.setItem(key, String(main.scrollTop)); } catch { /* ignore */ } };
    // Only start saving once the user scrolls, so the restore's own jumps
    // and a not-yet-loaded short page don't overwrite the saved spot.
    const onUserScroll = () => { main.addEventListener('scroll', save, { passive: true }); };
    main.addEventListener('touchstart', onUserScroll, { once: true, passive: true });
    main.addEventListener('wheel', onUserScroll, { once: true, passive: true });
    main.addEventListener('keydown', onUserScroll, { once: true });
    main.addEventListener('pointerdown', onUserScroll, { once: true });
    return () => {
      clearTimeout(timer);
      main.removeEventListener('scroll', save);
      main.removeEventListener('touchstart', onUserScroll);
      main.removeEventListener('wheel', onUserScroll);
      main.removeEventListener('keydown', onUserScroll);
      main.removeEventListener('pointerdown', onUserScroll);
    };
  }, [pathname]);

  // Android app: register this phone for push once someone is signed in.
  const { toast } = useToast();
  const uid = user?.id;
  useEffect(() => {
    if (!uid) return;
    let cleanup: (() => void) | undefined;
    startNativePush(url => router.push(url), (title, body, url) => toast({
      title, description: body,
      // Tappable, like the system banner — e.g. a message opens that DM.
      ...(url ? { action: <ToastAction altText="Open" onClick={() => router.push(url)}>Open</ToastAction> } : {}),
    }))
      .then(c => { cleanup = c; })
      .catch(e => console.warn('[push] setup failed', e));
    // Website (iPhone Home Screen app, Chrome): keep this device's token fresh.
    refreshWebPush().catch(() => {});
    return () => cleanup?.();
  }, [uid, router, toast]);

  useEffect(() => {
    if (!denied) return;
    const portals = getAvailablePortals(user);
    toast({ title: "You can't open that page", description: "Your account doesn't have access to it. Ask the office if you need it." });
    router.replace(portals[0]?.path ?? "/portal-select");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- say it once per refused page, not on every profile update
  }, [denied, pathname]);

  return (
    <SidebarProvider defaultOpen={true}>
      {/* Remembers the page you came from, so a detail page's Back goes there
          rather than to a fixed parent (lib/nav-history). */}
      <NavHistoryTracker />
      <div className="flex h-svh w-full overflow-hidden">
        <AppSidebar />
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
          {/* Top strip: trigger on desktop, minimal on mobile */}
          <div className="dark flex items-center shrink-0 bg-sidebar border-b border-border-main z-40 pt-[env(safe-area-inset-top)]">
            <div className="flex items-center gap-2 px-2 py-1.5 border-r border-border-sub">
              <SidebarTrigger className="text-text-muted hover:text-text-primary h-7 w-7" />
            </div>
            <div className="flex-1 min-w-0 overflow-hidden">
              <AlertBand />
            </div>
            {/* Messages + notifications on every page — small, out of the way */}
            <div className="flex items-center gap-0.5 px-1.5 shrink-0 border-l border-border-sub">
              <MessagesMenu />
              <NotificationBell compact />
            </div>
          </div>
          {/* Office announcements pop up on every page until dismissed */}
          {user && !denied && <AnnouncementBanner userId={user.id} />}
          {/* Page content */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <PullToRefresh scrollRef={mainRef} />
            <main ref={mainRef} className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-y-contain bg-bg-primary">
              <div className="page-content">
                {denied ? null : children}
              </div>
              {!denied && user && <HelpAssistant />}
            </main>
          </div>
          {/* Phone bottom tabs, one set per portal */}
          {isTechPortal && <BottomNav items={TECH_NAV} />}
          {isAdminPortal && <BottomNav items={ADMIN_NAV} />}
          {isSalesPortal && <BottomNav items={SALES_NAV} />}
          {isClientPortal && <BottomNav items={CLIENT_NAV} />}
        </div>
      </div>
    </SidebarProvider>
  );
}

type NavItem = { href: string; label: string; Icon: typeof Home; /** Path whose permission decides visibility (defaults to href). */ gate?: string };

const TECH_NAV: NavItem[] = [
  { href: "/tech/assignments", label: "Assignments", Icon: ClipboardList },
  { href: "/tech/calendar", label: "Schedule", Icon: CalendarDays },
  { href: "/tech/dashboard", label: "Home", Icon: Home },
  { href: "/tech/logs", label: "Logs", Icon: FileText },
  { href: "/tech/earnings", label: "Earnings", Icon: Coins },
];

// Phone bottom tabs, Home in the middle. Pages the user can't open are hidden
// (a dispatch admin without payroll sees four).
const ADMIN_NAV: NavItem[] = [
  { href: "/admin/assignments", label: "Jobs", Icon: ClipboardList },
  { href: "/admin/dispatch", label: "Dispatch", Icon: Wrench },
  { href: "/admin/dashboard", label: "Home", Icon: Home },
  { href: "/admin/payroll/audit", label: "Payroll", Icon: Receipt, gate: "/admin/financials" },
  { href: "/admin/requests", label: "Requests", Icon: Inbox },
];

// Sales: My Day in the middle as the home screen.
const SALES_NAV: NavItem[] = [
  { href: "/sales/pipeline", label: "Pipeline", Icon: Target },
  { href: "/sales/accounts", label: "Accounts", Icon: Users },
  { href: "/sales/my-day", label: "My Day", Icon: Home },
  { href: "/sales/quotes", label: "Quotes", Icon: FileSearch },
  { href: "/sales/settings", label: "Settings", Icon: Settings },
];

// Client: what they ask for, what they approve and what they owe, Home in the middle.
const CLIENT_NAV: NavItem[] = [
  { href: "/client/tickets", label: "Requests", Icon: Inbox },
  { href: "/client/projects", label: "Projects", Icon: Briefcase },
  { href: "/client/dashboard", label: "Home", Icon: Home },
  { href: "/client/quotes", label: "Quotes", Icon: FileSearch },
  { href: "/client/financials", label: "Billing", Icon: Receipt },
];

/** Phone-only bottom tabs; hides pages the user can't open (e.g. Earnings for project managers). */
function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const isActive = (href: string) => {
    if (href.endsWith("/dashboard")) return pathname === href;
    return pathname.startsWith(href);
  };
  const shown = items.filter(({ href, gate }) => !user || canAccessPath(user, gate || href)).slice(0, 5);

  return (
    <nav className="dark md:hidden shrink-0 bg-sidebar border-t border-border-main z-50 pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-center">
        {shown.map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(href) ? "page" : undefined}
            className={`flex flex-col items-center gap-1 py-2.5 min-h-[48px] flex-1 min-w-0 transition-colors ${
              isActive(href) ? "text-brand-red" : "text-sidebar-foreground hover:text-text-primary"
            }`}
          >
            <Icon size={18} strokeWidth={2} />
            <span className="text-[11px] font-medium leading-none truncate max-w-full px-0.5">{label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
