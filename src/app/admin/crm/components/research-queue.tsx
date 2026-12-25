'use client';

import { useEffect, useMemo, useState } from 'react';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { auth } from '@/lib/firebase';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import { hasPermission } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { TONE_BADGE, TONE_TEXT, type Tone } from '@/lib/status-styles';
import {
  CANDIDATE_STATUS_LABELS, TRACKS, TRACK_LABELS, allowedTransitions,
  daysOld, intentLabel, sortByRank, type ResearchSourceStatus,
} from '@/lib/sales-research';
import {
  approveCandidate, claimCandidate, expirePastDeadline, setCandidateStatus,
} from '@/lib/sales-research-actions';
import type {
  CandidateStatus, IntentLevel, ResearchRun, ResearchTrack, SalesLeadCandidate,
} from '@/lib/types';
import {
  Radar, ExternalLink, Check, X, Copy, Clock, AlertTriangle, ShieldAlert, Play, Loader2, UserCheck,
} from 'lucide-react';

const thCls = 'text-text-muted';

/** Intent 5 is urgent, 1 is noise. */
const INTENT_TONE: Record<IntentLevel, Tone> = { 5: 'problem', 4: 'progress', 3: 'info', 2: 'scheduled', 1: 'neutral' };

const STATUS_TONE: Record<CandidateStatus, Tone> = {
  new: 'progress', under_review: 'info', approved: 'done', assigned: 'done',
  rejected: 'neutral', duplicate: 'neutral', expired: 'neutral', quarantined: 'problem',
};

/**
 * How many candidates are waiting on a person — for the tab badge, so the
 * queue does not quietly fill up while nobody opens it.
 */
export function useResearchQueueCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => onSharedSnapshot('salesLeadCandidates', snap => {
    const waiting: CandidateStatus[] = ['new', 'under_review', 'quarantined'];
    setN(snap.docs.filter(d => waiting.includes((d.data() as SalesLeadCandidate).status)).length);
  }), []);
  return n;
}

/**
 * The sales research review queue (spec §8.7).
 *
 * Everything the agent found waits here. Nothing reaches the pipeline until a
 * person approves it, and approving is the only action that creates a lead.
 * The evidence behind each candidate is shown in full — quote, source URL and
 * whether the page was actually reachable — because a recommendation nobody
 * can check is not worth acting on.
 */
export function ResearchQueue() {
  const { toast } = useToast();
  const { user, firebaseUid } = useAuth();
  const [candidates, setCandidates] = useState<SalesLeadCandidate[]>([]);
  const [runs, setRuns] = useState<ResearchRun[]>([]);
  const [trackFilter, setTrackFilter] = useState<ResearchTrack | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<CandidateStatus | 'open'>('open');
  const [selected, setSelected] = useState<SalesLeadCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<ResearchTrack | null>(null);
  const [sourceStatus, setSourceStatus] = useState<ResearchSourceStatus | null>(null);

  const canRun = hasPermission(user, 'admin.crm.run_research');

  useEffect(() => {
    if (!firebaseUid) return;
    const controller = new AbortController();
    auth.currentUser?.getIdToken().then(async token => {
      const response = await fetch('/api/sales-agent/run', {
        headers: { authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (response.ok) setSourceStatus(await response.json());
    }).catch(() => { /* Run history stays available if configuration cannot be checked. */ });
    return () => controller.abort();
  }, [firebaseUid]);

  useEffect(() => {
    const offC = onSharedSnapshot('salesLeadCandidates', snap => {
      setCandidates(snap.docs.map(d => ({ ...d.data(), id: d.id } as SalesLeadCandidate)));
    });
    const offR = onSharedSnapshot('salesLeadRuns', snap => {
      setRuns(snap.docs.map(d => ({ ...d.data(), id: d.id } as ResearchRun)));
    });
    return () => { offC(); offR(); };
  }, []);

  // A passed deadline must never be shown as live (spec §10).
  useEffect(() => {
    expirePastDeadline().catch(() => { /* a reviewer still sees the date */ });
  }, []);

  const latestRun = useMemo(
    () => [...runs].sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))[0],
    [runs],
  );

  const visible = useMemo(() => {
    const open: CandidateStatus[] = ['new', 'under_review', 'quarantined'];
    return sortByRank(candidates.filter(c => {
      if (trackFilter !== 'all' && c.track !== trackFilter) return false;
      return statusFilter === 'open' ? open.includes(c.status) : c.status === statusFilter;
    }) as (SalesLeadCandidate & { rank?: number })[]);
  }, [candidates, trackFilter, statusFilter]);

  const counts = useMemo(() => ({
    neu: candidates.filter(c => c.status === 'new').length,
    review: candidates.filter(c => c.status === 'under_review').length,
    quarantined: candidates.filter(c => c.status === 'quarantined').length,
    approved: candidates.filter(c => c.status === 'approved' || c.status === 'assigned').length,
  }), [candidates]);

  async function runNow(track: ResearchTrack) {
    setRunning(track);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/sales-agent/run', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ track }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // A failed run is never reported as "no opportunities" (spec §10).
        toast({
          variant: 'destructive',
          title: data.status === 'failed' ? 'Research run failed' : 'Could not start the run',
          description: data.reason || data.error || `HTTP ${res.status}`,
        });
      } else {
        const c = data.counts || {};
        toast({
          title: `${TRACK_LABELS[track]} run finished`,
          description: `${data.documents} page(s) read · ${c.created || 0} new, ${c.updated || 0} updated, ${c.rejected || 0} rejected${c.quarantined ? `, ${c.quarantined} quarantined` : ''}.`,
        });
      }
    } catch (e) {
      toast({ variant: 'destructive', title: 'Could not reach the research agent', description: (e as Error).message });
    } finally {
      setRunning(null);
    }
  }

  async function act(c: SalesLeadCandidate, status: CandidateStatus) {
    if (!user) return;
    setBusy(true);
    try {
      if (status === 'approved') {
        const leadId = await approveCandidate(c, user.id, { assignTo: user.id, assignToName: user.name });
        toast({ title: 'Lead created', description: `${c.companyName} is in the pipeline as ${leadId}.` });
      } else {
        await setCandidateStatus(c.id, status, user.id);
        toast({ title: CANDIDATE_STATUS_LABELS[status], description: c.companyName });
      }
      setSelected(null);
    } catch (e) {
      toast({ variant: 'destructive', title: 'That did not save', description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {sourceStatus && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border-sub px-3 py-2.5 text-xs text-text-muted">
          <span className="font-semibold text-text-primary">Agent setup</span>
          <span>AI analysis {sourceStatus.ai ? 'configured' : 'needs setup'}</span>
          <span>SAM.gov {sourceStatus.samGov ? 'configured' : 'needs setup'}</span>
          <span>Web search {sourceStatus.webSearch ? 'configured' : 'needs setup'}</span>
        </div>
      )}
      {/* Run health. A thin or failed run must be visible, not inferred from an empty table. */}
      {latestRun && (
        <div className={cn(
          'rounded-xl border px-3 py-2.5 text-[12px] flex flex-wrap items-center gap-x-3 gap-y-1',
          latestRun.status === 'failed' ? 'border-brand-red/40 bg-brand-red/5' : 'border-border-sub',
        )}>
          {latestRun.status === 'failed'
            ? <AlertTriangle size={13} className="text-text-red" />
            : <Radar size={13} className="text-accent-gold" />}
          <span className="font-semibold text-text-primary">
            Last run: {TRACK_LABELS[latestRun.track]} — {latestRun.status}
          </span>
          <span className="text-text-muted">{String(latestRun.startedAt || '').slice(0, 16).replace('T', ' ')}</span>
          {typeof latestRun.searchQueries === 'number' && (
            <><span className="text-text-muted">·</span><span className="text-text-muted">{latestRun.searchQueries} search request(s)</span></>
          )}
          {latestRun.counts && (
            <><span className="text-text-muted">·</span>
              <span className="text-text-muted">
                {latestRun.counts.created} new, {latestRun.counts.updated} updated, {latestRun.counts.rejected} rejected
              </span></>
          )}
          {!!latestRun.errors?.length && (
            <span className="text-text-red w-full">{latestRun.errors.join(' · ')}</span>
          )}
          {!!latestRun.inaccessibleSources?.length && (
            <span className="text-text-muted w-full">
              Could not read: {latestRun.inaccessibleSources.slice(0, 4).map(s => `${s.source} (${s.reason})`).join('; ')}
              {latestRun.inaccessibleSources.length > 4 ? ` +${latestRun.inaccessibleSources.length - 4} more` : ''}
            </span>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 px-1 text-[12px] font-medium text-text-muted flex-wrap">
        <Radar size={12} className="text-accent-gold" /> {counts.neu} new
        <span>·</span> {counts.review} under review
        {counts.quarantined > 0 && (
          <><span>·</span><span className="text-text-red font-semibold">{counts.quarantined} quarantined</span></>
        )}
        <span>·</span> {counts.approved} approved

        <div className="ml-auto flex items-center gap-2">
          <Select value={trackFilter} onValueChange={v => setTrackFilter(v as ResearchTrack | 'all')}>
            <SelectTrigger aria-label="Filter by track" className="h-8 w-[180px] text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tracks</SelectItem>
              {TRACKS.map(t => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={v => setStatusFilter(v as CandidateStatus | 'open')}>
            <SelectTrigger aria-label="Filter by status" className="h-8 w-[160px] text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Needs review</SelectItem>
              {Object.entries(CANDIDATE_STATUS_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {canRun && (
        <div className="flex items-center gap-2 px-1 flex-wrap">
          <span className="text-[12px] text-text-muted">Run now:</span>
          {TRACKS.map(t => (
            <Button
              key={t.key}
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              disabled={!!running || !!sourceStatus && (!sourceStatus.ai || (!sourceStatus.webSearch && (t.key !== 'active_opportunity' || !sourceStatus.samGov)))}
              onClick={() => runNow(t.key)}
            >
              {running === t.key
                ? <Loader2 size={12} className="mr-1 animate-spin" />
                : <Play size={12} className="mr-1" />}
              {t.label}
            </Button>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-border-sub overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="border-border-sub">
              <TableHead className={thCls}>Company</TableHead>
              <TableHead className={thCls}>Opportunity</TableHead>
              <TableHead className={thCls}>Intent</TableHead>
              <TableHead className={thCls}>Rank</TableHead>
              <TableHead className={thCls}>Confidence</TableHead>
              <TableHead className={thCls}>Deadline</TableHead>
              <TableHead className={thCls}>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map(c => {
              const dl = c.deadline ? -(daysOld(c.deadline) ?? 0) : null;
              return (
                <TableRow
                  key={c.id}
                  className="border-border-sub cursor-pointer hover:bg-bg-tertiary/40"
                  onClick={() => setSelected(c)}
                >
                  <TableCell className="font-bold text-[12px] text-text-primary">
                    {c.companyName}
                    <span className="block text-[12px] font-normal text-text-muted">
                      {TRACK_LABELS[c.track]}
                    </span>
                  </TableCell>
                  <TableCell className="text-[12px] text-text-muted max-w-[280px] truncate">{c.title}</TableCell>
                  <TableCell>
                    <Badge variant={TONE_BADGE[INTENT_TONE[c.intentLevel]]} className="h-5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap">
                      {c.intentLevel} {intentLabel(c.intentLevel)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-[12px] font-bold text-text-primary">
                    {(c as SalesLeadCandidate & { rank?: number }).rank ?? '—'}
                  </TableCell>
                  <TableCell className={cn('text-[12px] font-semibold', c.confidence < 50 ? 'text-text-red' : 'text-text-muted')}>
                    {c.confidence}%
                  </TableCell>
                  <TableCell className={cn('text-[12px]', dl !== null && dl <= 7 ? 'text-brand-red font-bold' : 'text-text-muted')}>
                    {c.deadline ? `${String(c.deadline).slice(0, 10)}${dl !== null && dl >= 0 ? ` (${dl}d)` : ''}` : '—'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={TONE_BADGE[STATUS_TONE[c.status]]} className="h-5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap">
                      {CANDIDATE_STATUS_LABELS[c.status]}
                    </Badge>
                  </TableCell>
                </TableRow>
              );
            })}
            {visible.length === 0 && (
              <TableRow className="border-border-sub">
                <TableCell colSpan={7} className="text-center text-[12px] text-text-muted py-8">
                  {candidates.length === 0
                    ? 'No research has run yet.'
                    : 'Nothing matching that filter.'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <CandidateDialog
        candidate={selected}
        busy={busy}
        onClose={() => setSelected(null)}
        onAct={act}
        onClaim={async c => {
          if (!user) return;
          setBusy(true);
          try {
            await claimCandidate(c.id, user.id, user.name);
            toast({ title: 'Claimed', description: c.companyName });
            setSelected(null);
          } finally { setBusy(false); }
        }}
      />
    </div>
  );
}

/** The evidence behind one candidate, and what a reviewer may do with it. */
function CandidateDialog({ candidate, busy, onClose, onAct, onClaim }: {
  candidate: SalesLeadCandidate | null;
  busy: boolean;
  onClose: () => void;
  onAct: (c: SalesLeadCandidate, status: CandidateStatus) => void;
  onClaim: (c: SalesLeadCandidate) => void;
}) {
  if (!candidate) return null;
  const c = candidate;
  const can = allowedTransitions(c.status);

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{c.companyName}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 text-[12px]">
          <div>
            <p className="font-semibold text-text-primary">{c.title}</p>
            {c.description && <p className="text-text-muted mt-1 whitespace-pre-wrap">{c.description}</p>}
          </div>

          {c.status === 'quarantined' && (
            <div className="rounded-lg border border-brand-red/40 bg-brand-red/5 px-3 py-2 flex items-start gap-2">
              <ShieldAlert size={14} className="text-text-red mt-0.5 shrink-0" />
              <span className="text-text-red">
                Held back: {c.statusReason || 'some citations could not be traced to a page this run read'}.
                Check the evidence below before approving.
              </span>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5">
            <Field label="Track" value={TRACK_LABELS[c.track]} />
            <Field label="Intent" value={`${c.intentLevel} — ${intentLabel(c.intentLevel)}`} />
            <Field label="Confidence" value={`${c.confidence}%`} />
            <Field label="Service fit" value={`${c.fitScore}%`} />
            <Field label="Territory" value={c.territoryNote || '—'} />
            <Field label="Work location" value={c.workLocation || c.address || '—'} />
            <Field label="Posted" value={c.postedAt ? String(c.postedAt).slice(0, 10) : 'not stated'} />
            <Field label="Deadline" value={c.deadline ? String(c.deadline).slice(0, 10) : 'none stated'} />
            <Field label="Ownership" value={c.ownershipType || 'unknown'} />
            <Field label="Next action" value={c.nextAction || '—'} />
          </div>

          {!!c.requestedServices?.length && (
            <div className="flex flex-wrap gap-1.5">
              {c.requestedServices.map(s => (
                <Badge key={s} variant="draft" className="h-5 text-[10px]">{s}</Badge>
              ))}
            </div>
          )}

          {!!c.eligibilityFlags?.length && (
            <div className="rounded-lg border border-accent-gold/40 bg-accent-gold/5 px-3 py-2">
              <p className="font-semibold text-text-primary flex items-center gap-1.5 mb-1">
                <AlertTriangle size={13} className="text-accent-gold" /> Confirm before bidding
              </p>
              <ul className="list-disc pl-4 text-text-muted space-y-0.5">
                {c.eligibilityFlags.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          )}

          {/* The evidence. A recommendation nobody can check is worth nothing. */}
          <div>
            <p className="font-semibold text-text-primary mb-1.5">Evidence</p>
            <div className="space-y-2">
              {c.evidence.map((e, i) => (
                <div key={i} className="rounded-lg border border-border-sub px-3 py-2">
                  <p className="text-text-primary italic">&ldquo;{e.quote}&rdquo;</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-text-muted">
                    <a
                      href={e.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand-blue hover:underline inline-flex items-center gap-1 max-w-full break-all"
                      onClick={ev => ev.stopPropagation()}
                    >
                      <ExternalLink size={11} className="shrink-0" />{e.sourceUrl}
                    </a>
                    <span>·</span>
                    <span>{e.sourceType.replace(/_/g, ' ')}</span>
                    <span>·</span>
                    <span>{e.publishedAt ? `published ${String(e.publishedAt).slice(0, 10)}` : 'no date stated'}</span>
                    <span>·</span>
                    <span className={TONE_TEXT[e.status === 'verified' ? 'done' : e.status === 'unverified' ? 'progress' : 'problem']}>
                      {e.status}
                    </span>
                  </div>
                </div>
              ))}
              {c.evidence.length === 0 && <p className="text-text-red">No evidence recorded — do not act on this.</p>}
            </div>
          </div>

          {c.applicationUrl && (
            <a
              href={c.applicationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-blue hover:underline inline-flex items-center gap-1 break-all"
            >
              <ExternalLink size={12} className="shrink-0" /> {c.applicationUrl}
            </a>
          )}

          {c.leadId && (
            <p className="text-text-green font-semibold">Already in the pipeline as {c.leadId}.</p>
          )}
        </div>

        <DialogFooter className="gap-2 flex-wrap">
          {!c.assignedTo && can.includes('under_review') && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onClaim(c)}>
              <UserCheck size={13} className="mr-1" /> Claim
            </Button>
          )}
          {can.includes('expired') && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onAct(c, 'expired')}>
              <Clock size={13} className="mr-1" /> Expired
            </Button>
          )}
          {can.includes('duplicate') && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onAct(c, 'duplicate')}>
              <Copy size={13} className="mr-1" /> Duplicate
            </Button>
          )}
          {can.includes('rejected') && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onAct(c, 'rejected')}>
              <X size={13} className="mr-1" /> Reject
            </Button>
          )}
          {can.includes('approved') && (
            <Button size="sm" disabled={busy} onClick={() => onAct(c, 'approved')}>
              <Check size={13} className="mr-1" /> Approve into pipeline
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <span className="text-text-muted shrink-0">{label}:</span>
      <span className="text-text-primary">{value}</span>
    </div>
  );
}
