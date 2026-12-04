'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowUpRight, Building2, FlaskConical, Globe, Loader2, MapPin, MapPinned, Phone, Plus, Search } from 'lucide-react';
import { NewLeadDialog } from '@/app/admin/crm/components/new-lead-dialog';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/auth-context';
import { findCompany } from '@/lib/crm-accounts';
import { auth, db } from '@/lib/firebase';
import { isSuperAdmin } from '@/lib/permissions';
import { PROSPECT_CATEGORIES, PROSPECT_RADII, type MapPoint, type Prospect, type ProspectCategory } from '@/lib/sales-prospects';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import type { CrmCompany, Lead } from '@/lib/types';
import { cn } from '@/lib/utils';

const ProspectMap = dynamic(() => import('./prospect-map'), {
  ssr: false,
  loading: () => <div className="h-[360px] rounded-xl bg-bg-tertiary lg:h-[550px]" role="status" aria-label="Loading business map" />,
});

const locations = {
  Detroit: { lat: 42.332, lng: -83.049 },
  Dearborn: { lat: 42.322, lng: -83.177 },
  Livonia: { lat: 42.369, lng: -83.352 },
  Southfield: { lat: 42.473, lng: -83.222 },
  Troy: { lat: 42.581, lng: -83.149 },
  Warren: { lat: 42.514, lng: -83.014 },
  Novi: { lat: 42.481, lng: -83.474 },
  Pontiac: { lat: 42.638, lng: -83.292 },
} satisfies Record<string, MapPoint>;

type SearchResult = {
  area: MapPoint & { radius: number };
  prospects: Prospect[];
  limited: boolean;
};

export default function ClientFinder() {
  const { user, firebaseUid, hasPermission } = useAuth();
  const canReview = hasPermission('admin.crm.review_research');
  const [location, setLocation] = useState<MapPoint>(locations.Detroit);
  const [center, setCenter] = useState<MapPoint>(locations.Detroit);
  const [radius, setRadius] = useState(3);
  const [category, setCategory] = useState<ProspectCategory>('offices');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Prospect | null>(null);
  const [leadFrom, setLeadFrom] = useState<Prospect | null>(null);
  const [companies, setCompanies] = useState<CrmCompany[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allAccounts = isSuperAdmin(user);

  useEffect(() => {
    if (!firebaseUid) return;
    const stopCompanies = allAccounts
      ? onSharedSnapshot('crmCompanies', snapshot => setCompanies(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }) as CrmCompany)))
      : onSnapshot(query(collection(db, 'crmCompanies'), where('ownerId', '==', firebaseUid)), snapshot => {
          setCompanies(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }) as CrmCompany));
        });
    const stopLeads = allAccounts
      ? onSharedSnapshot('leads', snapshot => setLeads(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }) as Lead)))
      : onSnapshot(query(collection(db, 'leads'), where('assignedTo', '==', firebaseUid)), snapshot => {
          setLeads(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }) as Lead));
        });
    return () => { stopCompanies(); stopLeads(); };
  }, [allAccounts, firebaseUid]);

  const visibleProspects = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return (result?.prospects ?? []).filter(prospect => `${prospect.name} ${prospect.address}`.toLowerCase().includes(query));
  }, [filter, result]);
  const prospect = visibleProspects.find(p => p.id === selected?.id);
  const match = prospect ? findCompany(companies, prospect.name) : undefined;
  const prefill = useMemo(() => leadFrom && ({
    companyName: leadFrom.name, industry: leadFrom.industry, website: leadFrom.website,
    address: leadFrom.address, contactPhone: leadFrom.phone, source: 'client_finder' as const,
    notes: `Business listing: ${leadFrom.sourceUrl}`,
  }), [leadFrom]);

  async function searchArea() {
    setBusy(true);
    setError('');
    const area = { lat: Number(center.lat.toFixed(3)), lng: Number(center.lng.toFixed(3)), radius };
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in to search for businesses.');
      const params = new URLSearchParams({ lat: String(area.lat), lng: String(area.lng), radius: String(radius), category });
      const response = await fetch(`/api/sales-prospects?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Business search failed. Try again.');
      setResult({ area, prospects: data.prospects, limited: data.limited });
      setSelected(null);
      setFilter('');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Business search failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-full space-y-4">
      <PageHeader
        eyebrow="Sales"
        icon={MapPinned}
        title="Client Finder"
        subtitle="Find businesses near a job site or across your sales territory."
        actions={<>
          <Button asChild variant="outline" size="sm">
            <Link href="/sales/accounts"><Building2 size={14} /> Accounts</Link>
          </Button>
          {canReview && (
            <Button asChild variant="outline" size="sm">
              <Link href="/sales/pipeline?tab=research"><FlaskConical size={14} /> AI Research</Link>
            </Button>
          )}
        </>}
      />

      <div className="grid items-end gap-3 rounded-xl border border-border-main bg-bg-secondary p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="finder-location">Jump to a city</Label>
          <Select value="" onValueChange={value => setLocation({ ...locations[value as keyof typeof locations] })}>
            <SelectTrigger id="finder-location" className="bg-bg-primary"><SelectValue placeholder="Metro Detroit" /></SelectTrigger>
            <SelectContent>
              {Object.keys(locations).map(city => <SelectItem key={city} value={city}>{city}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="finder-category">Business type</Label>
          <Select value={category} onValueChange={value => setCategory(value as ProspectCategory)}>
            <SelectTrigger id="finder-category" className="bg-bg-primary"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(PROSPECT_CATEGORIES).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="finder-radius">Search radius</Label>
          <Select value={String(radius)} onValueChange={value => setRadius(Number(value))}>
            <SelectTrigger id="finder-radius" className="bg-bg-primary"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PROSPECT_RADII.map(miles => <SelectItem key={miles} value={String(miles)}>{miles} {miles === 1 ? 'mile' : 'miles'}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" onClick={searchArea} disabled={busy || !firebaseUid} className="bg-brand-red text-white hover:bg-brand-red/90">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          {busy ? 'Searching…' : 'Search this area'}
        </Button>
      </div>

      {error && <p role="alert" className="rounded-lg border border-text-red/30 bg-text-red/10 px-3 py-2 text-sm text-text-red">{error}</p>}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,370px)]">
        <div className="min-w-0 space-y-2">
          <ProspectMap
            location={location}
            searchedArea={result?.area ?? null}
            prospects={visibleProspects}
            selectedId={prospect?.id ?? null}
            onCenterChange={setCenter}
            onSelect={setSelected}
          />
          <p className="text-xs text-text-muted">Move the map to center your next search. Distances are measured from the search center.</p>
        </div>

        <section aria-label="Business results" className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border-main bg-bg-secondary lg:h-[550px]">
          <div className="space-y-2 border-b border-border-main p-3">
            <h2 aria-live="polite" className="text-sm font-semibold text-text-primary">
              {result ? `${visibleProspects.length} ${visibleProspects.length === 1 ? 'business' : 'businesses'}` : 'Nearby businesses'}
            </h2>
            {result && <Input aria-label="Filter by business name or address" placeholder="Filter by name or address" value={filter} onChange={event => setFilter(event.target.value)} className="bg-bg-primary" />}
            {result?.limited && <p className="text-xs text-text-muted">Showing a sample. Narrow the radius to see more of a specific area.</p>}
          </div>

          {prospect && (
            <div className="space-y-2 border-b border-border-main bg-bg-tertiary/60 p-3">
              <div className="flex items-start justify-between gap-2">
                <h3 className="min-w-0 break-words text-sm font-semibold">{prospect.name}</h3>
                <span className="shrink-0 text-xs text-text-muted">{prospect.distance.toFixed(1)} mi</span>
              </div>
              <p className="flex items-start gap-1.5 text-xs text-text-secondary">
                <MapPin size={13} className="shrink-0" /> {prospect.address || 'Street address unavailable'}
              </p>
              {prospect.phone && <p className="flex items-center gap-1.5 text-xs text-text-secondary"><Phone size={13} /> {prospect.phone}</p>}
              <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs">
                {prospect.website && (
                  <a href={prospect.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-blue hover:underline">
                    <Globe size={13} /> Website
                  </a>
                )}
                <a href={prospect.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-blue hover:underline">
                  <ArrowUpRight size={13} /> Map listing
                </a>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button size="sm" className="bg-brand-red text-white hover:bg-brand-red/90" onClick={() => setLeadFrom(prospect)}>
                  <Plus size={14} /> New lead
                </Button>
                {match && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/sales/accounts?company=${encodeURIComponent(match.id)}`}>Possible CRM match</Link>
                  </Button>
                )}
              </div>
            </div>
          )}

          {visibleProspects.length > 0 ? (
            <ul className="safe-scroll max-h-[400px] min-h-0 flex-1 divide-y divide-border-main overflow-y-auto lg:max-h-none">
              {visibleProspects.map(item => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-pressed={prospect?.id === item.id}
                    onClick={() => setSelected(item)}
                    className={cn('flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue', prospect?.id === item.id && 'bg-brand-blue/10')}
                  >
                    <MapPin size={15} className="mt-0.5 shrink-0 text-brand-blue" />
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-sm font-medium text-text-primary">{item.name}</div>
                      <div className="break-words text-xs text-text-muted">{item.address || item.industry}</div>
                    </div>
                    <span className="pt-0.5 text-xs tabular-nums text-text-muted">{item.distance.toFixed(1)} mi</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-sm text-text-muted">
              {!result ? 'Choose a business type and search the map to see prospects.' : result.prospects.length ? 'No businesses match this filter.' : 'No businesses were found here. Try a wider radius or a different business type.'}
            </p>
          )}
        </section>
      </div>

      {firebaseUid && prefill && (
        <NewLeadDialog open onClose={() => setLeadFrom(null)} currentUserId={firebaseUid} currentUserName={user?.name} leads={leads} companies={companies} prefill={prefill} />
      )}
    </div>
  );
}
