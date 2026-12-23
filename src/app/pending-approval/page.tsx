'use client';
import { signOutAndClear } from '@/lib/sign-out';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { isAccountEnabled } from '@/lib/account-access';
import { getPortalAccess, getAvailablePortals } from '@/lib/permissions';
import { PlaceHolderImages } from '@/lib/placeholder-images';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Clock, LogOut, RefreshCw, ShieldOff, ShieldCheck } from 'lucide-react';
import type { Technician } from '@/lib/types';

export default function PendingApprovalPage() {
  const router = useRouter();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const [approvalStatus, setApprovalStatus] = useState<'pending' | 'denied' | null>(null);
  const [denialReason, setDenialReason] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const logo = PlaceHolderImages.find(img => img.id === 'app-logo');

  // Set cookie + session and route to the correct portal for approved users
  const redirectApprovedUser = (uid: string, userData: Technician) => {
    const access = getPortalAccess(userData);
    const portals = getAvailablePortals(userData);
    // Approved but no portal access — stay on this screen instead of
    // bouncing between the middleware and portal-select forever.
    if (portals.length === 0) return;
    sessionStorage.setItem('currentUserId', uid);
    document.cookie = `aaromach_session=${uid}; path=/; max-age=86400; SameSite=Strict`;
    document.cookie = `aaromach_portals=${JSON.stringify(access)}; path=/; max-age=86400; SameSite=Strict`;
    if (portals.length > 1 && userData.primaryPortal) {
      const primary = portals.find(p => p.id === userData.primaryPortal);
      router.push(primary ? primary.path : portals[0].path);
    } else if (portals.length > 1) {
      router.push('/portal-select');
    } else {
      router.push(portals[0].path);
    }
  };

  const checkStatus = async (uid: string) => {
    setChecking(true);
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return;
      const data = { ...snap.data(), id: snap.id } as Technician;

      if (data.approvalStatus === 'denied' || data.accountStatus === 'inactive') {
        setApprovalStatus('denied');
        setDenialReason(data.accountStatus === 'inactive' ? 'This account is inactive. Contact the office.' : data.denialReason || null);
        return;
      }

      // Matches login.tsx's gate exactly: an explicit 'pending' status must
      // never be waved through just because roles were pre-provisioned
      // (e.g. via the directory permissions editor before formal approval)
      // — that was the bypass. Missing/undefined approvalStatus with roles
      // already set (legacy accounts) is still treated as approved, same
      // as login.tsx.
      const isApproved = data.approvalStatus === 'approved'
        || (data.approvalStatus !== 'pending' && ((data.roles?.length ?? 0) > 0 || !!data.role));

      if (isAccountEnabled(data) && isApproved) {
        redirectApprovedUser(uid, data);
      }
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    let unsubUser: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        router.push('/login');
        return;
      }
      setUserEmail(fbUser.email);
      setUserName(fbUser.displayName);

      // Real-time listener: fires immediately and whenever the doc changes
      unsubUser = onSnapshot(doc(db, 'users', fbUser.uid), (snap) => {
        if (!snap.exists()) return;
        const data = { ...snap.data(), id: snap.id } as Technician;

        if (data.approvalStatus === 'denied' || data.accountStatus === 'inactive') {
          setApprovalStatus('denied');
          setDenialReason(data.accountStatus === 'inactive' ? 'This account is inactive. Contact the office.' : data.denialReason || null);
          return;
        }

        const isApproved = data.approvalStatus === 'approved'
          || (data.roles?.length ?? 0) > 0
          || !!data.role;

        if (isAccountEnabled(data) && isApproved) {
          redirectApprovedUser(fbUser.uid, data);
        } else {
          setApprovalStatus('pending');
        }
      });
    });

    return () => {
      unsubAuth();
      unsubUser?.();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignOut = () => signOutAndClear();

  const isDenied = approvalStatus === 'denied';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg-primary p-6 text-center">
      <div className="w-full max-w-md space-y-8">

        {/* Logo */}
        {logo && (
          <div className="flex justify-center">
            <Image
              src={logo.imageUrl}
              alt="Aaromach"
              width={200}
              height={100}
              className="object-contain"
              style={{ height: '80px', width: 'auto' }}
              priority
            />
          </div>
        )}

        {/* Status icon */}
        <div className="flex justify-center">
          {isDenied ? (
            <div className="w-20 h-20 rounded-full bg-brand-red/10 border border-brand-red/30 flex items-center justify-center">
              <ShieldOff size={36} className="text-brand-red" />
            </div>
          ) : (
            <div className="w-20 h-20 rounded-full bg-accent-gold/10 border border-accent-gold/30 flex items-center justify-center">
              <Clock size={36} className="text-accent-gold" />
            </div>
          )}
        </div>

        {/* Heading */}
        <div className="space-y-3">
          <h1 className="text-2xl font-semibold text-text-primary">
            {isDenied ? 'Access denied' : 'Your account is waiting for approval'}
          </h1>

          {isDenied ? (
            <p className="text-sm text-text-secondary leading-relaxed">
              Your access request has been reviewed and denied. Please contact your administrator
              for more information or to appeal this decision.
            </p>
          ) : (
            <p className="text-sm text-text-secondary leading-relaxed">
              Your account has been created. An administrator needs to approve your access
              before you can enter the Aaromach Command Center.
            </p>
          )}
        </div>

        {/* Status badge */}
        <div className="flex justify-center">
          {isDenied ? (
            <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-brand-red/40 bg-brand-red/10 text-brand-red text-[10px] font-semibold uppercase tracking-wider">
              <ShieldOff size={12} /> Access denied
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-accent-gold/40 bg-accent-gold/10 text-accent-gold text-[10px] font-semibold uppercase tracking-wider">
              <Clock size={12} /> Pending approval
            </span>
          )}
        </div>

        {/* Denial reason */}
        {isDenied && denialReason && (
          <div className="rounded-lg border border-brand-red/20 bg-brand-red/5 px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">Reason</p>
            <p className="text-sm text-text-secondary">{denialReason}</p>
          </div>
        )}

        {/* Signed-in as */}
        {userEmail && (
          <div className="rounded-xl border border-border-main bg-bg-secondary px-4 py-3 shadow-sm">
            <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-1">Signed in as</p>
            {userName && <p className="text-sm font-semibold text-text-primary">{userName}</p>}
            <p className="text-[12px] text-text-muted">{userEmail}</p>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-col gap-3">
          {!isDenied && (
            <Button
              variant="outline"
              disabled={checking}
              onClick={() => {
                const fbUser = auth.currentUser;
                if (fbUser) checkStatus(fbUser.uid);
              }}
              className="w-full h-10 border-border-main bg-bg-secondary hover:bg-bg-tertiary"
            >
              {checking ? (
                <><RefreshCw size={14} className="mr-2 animate-spin" /> Checking…</>
              ) : (
                <><RefreshCw size={14} className="mr-2" /> Check again</>
              )}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={handleSignOut}
            className="w-full h-10 text-text-muted hover:text-text-primary"
          >
            <LogOut size={14} className="mr-2" /> Sign out
          </Button>
        </div>

        <p className="text-[12px] text-text-muted">
          Aaromach Command Center · For authorized users only
        </p>
      </div>
    </div>
  );
}
