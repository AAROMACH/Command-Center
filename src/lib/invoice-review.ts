export type InvoiceReview = {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceTitle: string;
  clientName: string;
  senderId: string;
  senderName: string;
  recipientId: string;
  messageId?: string;
  note: string;
  createdAt: string;
};

export function invoiceReviewHref(id: string, portal: 'admin' | 'sales'): string {
  const path = portal === 'sales' ? '/sales/quotes' : '/admin/invoice-reviews';
  return `${path}?review=${encodeURIComponent(id)}`;
}
