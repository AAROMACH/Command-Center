import { NextRequest, NextResponse } from 'next/server';
import { publicOrigin } from '@/lib/server/public-origin';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { isAdmin, isSales, type RoleLike } from '@/lib/permissions';
import { withinSalesDocumentScope } from '@/lib/sales-document-access';
import { createDepositInvoice } from '@/lib/server/quote-deposit';

/** Staff recorded the customer's approval (phone, in person…): make the deposit invoice. */
export async function POST(req: NextRequest) {
  const fs = getFirestore(adminApp);
  let name = 'Office';
  let uid: string;
  let user: RoleLike;
  try {
    uid = (await getAuth(adminApp).verifyIdToken((req.headers.get('authorization') || '').replace(/^Bearer /, ''))).uid;
    const u = (await fs.doc(`users/${uid}`).get()).data();
    if (!u || !(isAdmin(u as never) || isSales(u as never))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    user = u as RoleLike;
    name = (u.name as string) || name;
  } catch { return NextResponse.json({ error: 'Unauthorized' }, { status: 401 }); }
  const { quoteId } = await req.json().catch(() => ({} as { quoteId?: string }));
  if (typeof quoteId !== 'string' || !quoteId || quoteId.includes('/')) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const q = (await fs.doc(`quotes/${quoteId}`).get()).data();
  if (!q || !withinSalesDocumentScope(user, uid, q.createdBy)) return NextResponse.json({ error: 'Quote not found' }, { status: 404 });
  if (q.status !== 'approved') return NextResponse.json({ error: 'The quote isn’t approved.' }, { status: 409 });
  try { return NextResponse.json(await createDepositInvoice(quoteId, await publicOrigin(req), name) || { invoiceId: null }); }
  catch (e) { return NextResponse.json({ error: String((e as Error).message).slice(0, 300) }, { status: 502 }); }
}
