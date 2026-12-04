'use client';

import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { InvoiceReviewInbox, useIncomingInvoiceReviews } from '@/components/invoice-review-inbox';

export default function InvoiceReviewsPage() {
  const incoming = useIncomingInvoiceReviews();
  const [requestedId, setRequestedId] = useState<string | null>(null);
  useEffect(() => setRequestedId(new URLSearchParams(window.location.search).get('review')), []);
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Invoices" icon={MessageSquare} title="Shared for review" />
      <InvoiceReviewInbox search="" incoming={incoming} requestedId={requestedId} onCloseRequest={() => {
        setRequestedId(null);
        window.history.replaceState(null, '', '/admin/invoice-reviews');
      }} />
    </div>
  );
}
