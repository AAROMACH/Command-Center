import { NextRequest, NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { invoicePdfData } from '@/lib/invoice-pdf';
import type { Invoice } from '@/lib/types';

/** The public invoice page reads its invoice here, matched on the exact token
 *  server-side (a security rule can't tie a query to the caller's token). */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  if (token.length < 16 || token.length > 128) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const snap = await getFirestore(adminApp).collection('invoices').where('publicToken', '==', token).limit(1).get();
  if (snap.empty) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const i = snap.docs[0].data() as Invoice;
  if (i.status === 'void') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const pdf = invoicePdfData(i);
  const jobKeys = new Map(pdf.jobs?.map((job, index) => [job.id, String(index + 1)]));
  // Only what the client needs to see.
  return NextResponse.json({ invoice: {
    invoiceNumber: i.invoiceNumber, clientName: i.clientName, issueDate: i.issueDate, dueDate: i.dueDate, status: i.status,
    title: pdf.title, pdfNotes: pdf.notes, reference: pdf.reference, paymentTerms: pdf.paymentTerms,
    jobs: pdf.jobs?.map(({ id, title, date, location, notes }) => ({ id: jobKeys.get(id)!, title, date, location, notes })),
    lineItems: pdf.lineItems.map(({ description, quantity, unitPrice, category, multiplier, isEmergencyProtocol, unit, jobId }) =>
      ({ description, quantity, unitPrice, category, multiplier, isEmergencyProtocol, unit, jobId: jobId ? jobKeys.get(jobId) : undefined })),
    subtotal: i.subtotal, discountAmount: i.discountAmount || 0, planName: i.planDiscount?.planName || null, laborPct: i.planDiscount?.laborPct || 0, materialsPct: i.planDiscount?.materialsPct || 0, tax: i.tax, total: i.total, notes: i.notes || '',
    payLink: i.status !== 'paid' && i.qbo?.link ? i.qbo.link : null,
  } });
}
