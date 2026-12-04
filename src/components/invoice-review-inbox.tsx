'use client';

import { useEffect, useState } from 'react';
import { arrayUnion, collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { MessageSquare } from 'lucide-react';
import { auth, db } from '@/lib/firebase';
import { useAuth } from '@/contexts/auth-context';
import type { InvoiceReview } from '@/lib/invoice-review';
import type { InvoicePdfData } from '@/lib/invoice-pdf';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DocPreviewButton } from '@/components/doc-preview-button';
import { EmptyState, PageLoading } from '@/components/empty-state';
import { InvoicePdfButton } from '@/components/invoice-pdf-button';

export function useIncomingInvoiceReviews() {
  const { user } = useAuth();
  const [state, setState] = useState<{ uid: string; items: InvoiceReview[]; error?: string }>();
  const uid = user?.id;
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(query(collection(db, 'invoiceReviews'), where('recipientId', '==', uid)), snapshot => {
      const items = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as InvoiceReview));
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setState({ uid, items });
    }, () => setState({ uid, items: [], error: 'Could not load review requests.' }));
  }, [uid]);
  return state?.uid === uid && state ? { ...state, loading: false } : { items: [], loading: !!uid, error: undefined };
}

export function InvoiceReviewInbox({ search, incoming, requestedId, onCloseRequest }: {
  search: string;
  incoming: ReturnType<typeof useIncomingInvoiceReviews>;
  requestedId: string | null;
  onCloseRequest: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const reviewId = requestedId || selectedId;
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = incoming.items.filter(row => {
    const text = [row.invoiceNumber, row.invoiceTitle, row.clientName, row.senderName, row.note].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });

  return (
    <>
      {incoming.loading ? <PageLoading label="Loading review requests…" /> : incoming.error ? (
        <p role="alert" className="text-sm text-brand-red">{incoming.error}</p>
      ) : rows.length ? (
        <ul className="divide-y divide-border-sub rounded-xl border border-border-main bg-bg-secondary">
          {rows.map(review => (
            <li key={review.id}>
              <button type="button" onClick={() => setSelectedId(review.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 p-4 text-left hover:bg-bg-tertiary">
                <div className="min-w-0">
                  <p className="font-semibold text-text-primary">{review.invoiceTitle || `Invoice ${review.invoiceNumber}`}</p>
                  <p className="text-xs text-text-muted">{review.invoiceNumber} · {review.clientName} · From {review.senderName}</p>
                  {review.note && <p className="mt-1 line-clamp-2 text-sm text-text-secondary">{review.note}</p>}
                </div>
                <Badge variant="info">Shared for review</Badge>
              </button>
            </li>
          ))}
        </ul>
      ) : <EmptyState compact icon={MessageSquare} title={terms.length ? 'No matching review requests' : 'No invoices shared with you'} />}
      {reviewId && <InvoiceReviewDialog key={reviewId} reviewId={reviewId} onClose={() => {
        setSelectedId(null);
        if (requestedId) onCloseRequest();
      }} />}
    </>
  );
}

function InvoiceReviewDialog({ reviewId, onClose }: { reviewId: string; onClose: () => void }) {
  const { firebaseUid, loading } = useAuth();
  const [detail, setDetail] = useState<{ review: InvoiceReview; invoice: InvoicePdfData }>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    async function load() {
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) throw new Error('Sign in again to open this review.');
        const response = await fetch(`/api/invoices/review?id=${encodeURIComponent(reviewId)}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not open the review.');
        if (controller.signal.aborted) return;
        setDetail(result);
        if (firebaseUid && result.review.recipientId === firebaseUid && result.review.messageId) {
          void updateDoc(doc(db, 'messages', result.review.messageId), { readBy: arrayUnion(firebaseUid), read: true }).catch(() => {});
        }
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message);
      }
    }
    void load();
    return () => controller.abort();
  }, [reviewId, firebaseUid, loading]);

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="text-left">
          <DialogTitle>{detail?.review.invoiceTitle || 'Invoice review request'}</DialogTitle>
          <DialogDescription>{detail
            ? `Invoice ${detail.invoice.invoiceNumber} · ${detail.invoice.clientName} · From ${detail.review.senderName}`
            : 'Open the invoice a coworker shared with you.'}</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-brand-red">{error}</p> : detail ? (
          <div className="space-y-4">
            {detail.review.note && <p className="whitespace-pre-wrap break-words rounded-lg bg-bg-tertiary p-3 text-sm">{detail.review.note}</p>}
            <div className="flex flex-wrap gap-2">
              <DocPreviewButton data={detail.invoice} label="Preview invoice" />
              <InvoicePdfButton data={detail.invoice} />
            </div>
          </div>
        ) : <PageLoading label="Opening invoice…" />}
      </DialogContent>
    </Dialog>
  );
}
