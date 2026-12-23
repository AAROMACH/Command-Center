'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { Pencil, Loader2 } from 'lucide-react';
import { auth } from '@/lib/firebase';
import type { SiteTime } from '@/lib/assignment-events';
import { correctedSiteMinutes, validSiteSessions, type CorrectedSiteSession, type SiteTimeCorrection } from '@/lib/site-time-corrections';
import type { AssignmentHistoryEntry } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type Original = { in: string; out: string | null };
type Receipt = { techId: string; correction: SiteTimeCorrection; history: AssignmentHistoryEntry };
const inputDate = (iso: string | null) => iso ? format(new Date(iso), "yyyy-MM-dd'T'HH:mm") : '';
const parseInput = (value: string, original: string | null) => {
  if (original && value === inputDate(original)) return original; // don't truncate untouched seconds
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && inputDate(parsed.toISOString()) === value ? parsed.toISOString() : '';
};

export function SiteTimeEditor({ assignmentId, techId, name, site, onSaved }: {
  assignmentId: string; techId: string; name: string; site?: SiteTime; onSaved: (receipt: Receipt) => void;
}) {
  const [open, setOpen] = useState(false);
  const [original, setOriginal] = useState<Original[]>([]);
  const [rows, setRows] = useState<{in: string; out: string}[]>([]);
  const [expected, setExpected] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const start = () => {
    const before = site?.sessions.length ? site.sessions.map(s => ({ in: s.in.toISOString(), out: s.out?.toISOString() || null }))
      : site?.checkInAt ? [{ in: site.checkInAt.toISOString(), out: site.checkOutAt?.toISOString() || null }] : [];
    setOriginal(before);
    setExpected(JSON.stringify([site?.correctionRevision || '', before]));
    setRows(before.length ? before.map(s => ({ in: inputDate(s.in), out: inputDate(s.out) })) : [{ in: '', out: '' }]);
    setReason(''); setError(''); setOpen(true);
  };
  const sessions: CorrectedSiteSession[] = rows.map((s, i) => ({
    in: parseInput(s.in, original[i]?.in || null), out: parseInput(s.out, original[i]?.out || null),
  }));
  const valid = validSiteSessions(sessions);
  const unchanged = JSON.stringify(sessions) === JSON.stringify(original);
  const minutes = valid ? correctedSiteMinutes(sessions) : null;
  async function save() {
    if (!valid || unchanged || !reason.trim() || saving) return;
    setSaving(true); setError('');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in again.');
      const response = await fetch('/api/assignment-site-time', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignmentId, techId, expected, sessions, reason }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not correct time.');
      onSaved(result as Receipt); setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setSaving(false); }
  }

  return <>
    <Button size="sm" variant="outline" className="h-9 px-2 gap-1 shrink-0" onClick={start} aria-label={`Edit site time for ${name}`}>
      <Pencil size={13} /> {site ? 'Edit' : 'Add time'}
    </Button>
    <Dialog open={open} onOpenChange={value => { if (!saving) setOpen(value); }}>
      <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto bg-bg-elevated border-border-main">
        <DialogHeader>
          <DialogTitle>Correct site time</DialogTitle>
          <DialogDescription>{name} · {Intl.DateTimeFormat().resolvedOptions().timeZone}. Original GPS records remain unchanged.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {rows.map((row, i) => <div key={i} className="space-y-2 border border-border-sub rounded-lg p-3">
            <p className="text-xs font-semibold text-text-secondary">Visit {i + 1}</p>
            {(['in', 'out'] as const).map(key => <div key={key} className="space-y-1">
              <Label htmlFor={`site-time-${key}-${i}`}>{key === 'in' ? 'Check-in' : 'Check-out'}</Label>
              <Input id={`site-time-${key}-${i}`} type="datetime-local" className="min-w-0 w-full" value={row[key]} disabled={saving} onChange={e => {
                const value = e.target.value;
                setRows(prev => prev.map((r, idx) => idx === i ? { ...r, [key]: value } : r));
              }} />
            </div>)}
          </div>)}
          <p className="text-sm font-semibold">Corrected duration: {minutes === null ? '—' : `${Math.floor(minutes / 60)}h ${minutes % 60}m`}</p>
          {!valid && <p className="text-xs text-text-muted">Enter past check-in and check-out times in order; visits cannot overlap.</p>}
          <div className="space-y-1">
            <Label htmlFor="site-time-reason">Reason for correction</Label>
            <Textarea id="site-time-reason" maxLength={500} value={reason} disabled={saving} onChange={e => setReason(e.target.value)} placeholder="e.g. Tech forgot to check out" />
          </div>
          <p className="text-xs text-text-muted">Updates recorded site time and future invoice estimates. Existing invoices, approved payroll and pay amounts are not changed.</p>
          {error && <p role="alert" className="text-sm text-text-red">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving || !valid || unchanged || !reason.trim()}>{saving && <Loader2 size={14} className="mr-1 animate-spin" />} Save correction</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
