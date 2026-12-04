import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { invoicePdfData } from '@/lib/invoice-pdf';
import { invoiceTitle } from '@/lib/invoice-title';
import { hasPermission, isAdmin } from '@/lib/permissions';
import { canReviewInvoices, canSendInvoiceReviewTo, withinSalesDocumentScope } from '@/lib/sales-document-access';
import type { InvoiceReview } from '@/lib/invoice-review';
import type { Invoice, Technician } from '@/lib/types';

const notFound = () => NextResponse.json({ error: 'Invoice review not found.' }, { status: 404 });
const validId = (id: unknown): id is string => typeof id === 'string' && !!id && id.length <= 180 && !id.includes('/');

async function actor(req: NextRequest) {
  const authorization = req.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  const token = await getAuth(adminApp).verifyIdToken(authorization.slice(7)).catch(() => null);
  if (!token) return null;
  const fs = getFirestore(adminApp);
  const user = (await fs.collection('users').doc(token.uid).get()).data() as Technician | undefined;
  return canReviewInvoices(user) ? { fs, uid: token.uid, user: user! } : null;
}

export async function POST(req: NextRequest) {
  const caller = await actor(req);
  if (!caller) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { fs, uid, user } = caller;
  if (!isAdmin(user) && !hasPermission(user, 'admin.crm.create_invoice') && !hasPermission(user, 'admin.crm.send_invoice')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!validId(body?.invoiceId) || !validId(body?.recipientId) || body.recipientId === uid ||
      typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId)) {
    return NextResponse.json({ error: 'Choose a coworker to review the invoice.' }, { status: 400 });
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
  const invoiceRef = fs.collection('invoices').doc(body.invoiceId);
  const recipientRef = fs.collection('users').doc(body.recipientId);
  const reviewRef = fs.collection('invoiceReviews').doc(`${uid}_${body.requestId}`);
  const messageRef = fs.collection('messages').doc();

  const result = await fs.runTransaction(async transaction => {
    const [invoiceSnap, recipientSnap, reviewSnap] = await transaction.getAll(invoiceRef, recipientRef, reviewRef);
    const invoice = invoiceSnap.data() as Invoice | undefined;
    const recipient = recipientSnap.data() as Technician | undefined;
    if (!invoice || invoice.status === 'void' || !withinSalesDocumentScope(user, uid, invoice.createdBy)) return 'invoice';
    if (!canSendInvoiceReviewTo(user, recipient, recipientRef.id)) return 'recipient';
    if (reviewSnap.exists) {
      const existing = reviewSnap.data() as InvoiceReview;
      return existing.invoiceId === invoiceRef.id && existing.recipientId === recipientRef.id ? 'already-created' : 'conflict';
    }

    const createdAt = new Date().toISOString();
    const review: InvoiceReview = {
      id: reviewRef.id, invoiceId: invoiceRef.id, invoiceNumber: invoice.invoiceNumber || invoiceRef.id,
      invoiceTitle: invoiceTitle(invoice), clientName: invoice.clientName || '',
      senderId: uid, senderName: user.name || 'Coworker', recipientId: recipientRef.id, messageId: messageRef.id, note, createdAt,
    };
    transaction.create(reviewRef, review);
    transaction.create(messageRef, {
      senderId: uid, receiverId: recipientRef.id, body: note || 'Please review this invoice.',
      timestamp: createdAt, read: false, invoiceReviewId: reviewRef.id,
    });
    return 'created';
  });

  if (result === 'invoice') return notFound();
  if (result === 'recipient') return NextResponse.json({ error: 'This coworker is unavailable for invoice review.' }, { status: 403 });
  if (result === 'conflict') return NextResponse.json({ error: 'This request was already used.' }, { status: 409 });
  return NextResponse.json({ reviewId: reviewRef.id, messageId: result === 'created' ? messageRef.id : null });
}

export async function GET(req: NextRequest) {
  const caller = await actor(req);
  if (!caller) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const id = req.nextUrl.searchParams.get('id');
  if (!validId(id)) return notFound();
  const { fs, uid } = caller;
  const review = (await fs.collection('invoiceReviews').doc(id).get()).data() as InvoiceReview | undefined;
  if (!review || (review.recipientId !== uid && review.senderId !== uid)) return notFound();
  const invoice = (await fs.collection('invoices').doc(review.invoiceId).get()).data() as Invoice | undefined;
  if (!invoice || invoice.status === 'void') return notFound();
  const pdf = invoicePdfData(invoice);
  return NextResponse.json({
    review,
    invoice: {
      ...pdf,
      lineItems: pdf.lineItems.map(({ description, quantity, unitPrice, category, multiplier, isEmergencyProtocol, unit, jobId }) =>
        ({ description, quantity, unitPrice, category, multiplier, isEmergencyProtocol, unit, jobId })),
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
