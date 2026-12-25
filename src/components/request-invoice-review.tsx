'use client';

import { useRef, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useDirectory } from '@/hooks/use-directory';
import { useToast } from '@/hooks/use-toast';
import { auth } from '@/lib/firebase';
import { isAdmin } from '@/lib/permissions';
import { canReviewInvoices, canSendInvoiceReviewTo } from '@/lib/sales-document-access';
import { NotificationService } from '@/lib/notification-service';
import type { Invoice } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

export function RequestInvoiceReview({ invoice, className }: { invoice: Invoice; className?: string }) {
  const [open, setOpen] = useState(false);
  const { user, hasPermission } = useAuth();
  if (invoice.status === 'void' || !canReviewInvoices(user) ||
      (!isAdmin(user) && !hasPermission('admin.crm.create_invoice') && !hasPermission('admin.crm.send_invoice'))) return null;
  return (
    <span onClick={event => event.stopPropagation()} className="inline-flex">
      <Button type="button" size="icon-sm" variant="outline" className={className}
        aria-label="Request review" title="Request review" onClick={() => setOpen(true)}>
        <MessageSquare size={13} aria-hidden="true" />
      </Button>
      {open && <ReviewDialog invoice={invoice} onClose={() => setOpen(false)} />}
    </span>
  );
}

function ReviewDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const people = useDirectory();
  const { user } = useAuth();
  const { toast } = useToast();
  const [recipientId, setRecipientId] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const request = useRef<{ recipientId: string; id: string } | null>(null);
  const coworkers = people.filter(person => person.id !== user?.id && canSendInvoiceReviewTo(user, person, person.id))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  async function send() {
    if (!recipientId || sending) return;
    setSending(true);
    try {
      if (request.current?.recipientId !== recipientId) request.current = { recipientId, id: crypto.randomUUID() };
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in again to send a review request.');
      const response = await fetch('/api/invoices/review', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoiceId: invoice.id, recipientId, note, requestId: request.current.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not send the review request.');
      if (result.messageId) void NotificationService.messageSent(result.messageId);
      toast({ title: 'Review request sent', description: `Invoice ${invoice.invoiceNumber} was shared internally.` });
      onClose();
    } catch (error) {
      toast({ variant: 'destructive', title: 'Could not send review request', description: (error as Error).message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !sending) onClose(); }}>
      <DialogContent keepInput className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle>Request an invoice review</DialogTitle>
          <DialogDescription>Send invoice {invoice.invoiceNumber} to a coworker in Messages for a read-only review.</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1.5 text-sm">
          Coworker
          <select className="min-h-10 rounded-md border border-border-main bg-bg-primary px-3"
            value={recipientId} disabled={sending} onChange={event => setRecipientId(event.target.value)}>
            <option value="">Choose a coworker</option>
            {coworkers.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          Note (optional)
          <Textarea rows={3} maxLength={1000} disabled={sending} value={note} onChange={event => setNote(event.target.value)} />
        </label>
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={onClose}>Cancel</Button>
          <Button disabled={sending || !recipientId} onClick={send}>{sending ? 'Sending…' : 'Send for review'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
