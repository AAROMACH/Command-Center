'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useClientData } from '@/hooks/use-client-data';
import { buildClientSites, type ClientSite } from '@/lib/client-sites';
import type { Site, Technician, WorkOrder } from '@/lib/types';

/** The signed-in client's sites and jobs (lib/client-sites). `ready` is false until both have loaded. */
export function useClientSites(user: Technician | null | undefined): { sites: ClientSite[]; jobs: WorkOrder[]; ready: boolean } {
  const { jobs, ready: jobsReady } = useClientData(user);
  const [docs, setDocs] = useState<Site[] | null>(null);
  const uid = user?.id;
  useEffect(() => {
    setDocs(null);
    if (!uid) return;
    return onSnapshot(query(collection(db, 'sites'), where('clientId', '==', uid)),
      snap => setDocs(snap.docs.map(d => ({ ...d.data(), id: d.id } as Site))), () => setDocs([]));
  }, [uid]);
  const managedSites = user?.managedSites;
  const sites = useMemo(() => buildClientSites({ sites: docs || [], managedSites, jobs }), [docs, managedSites, jobs]);
  return { sites, jobs, ready: jobsReady && docs !== null };
}
