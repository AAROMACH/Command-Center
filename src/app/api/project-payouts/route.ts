import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { isAdmin, isSuperAdmin, getSubroles } from '@/lib/permissions';
import { createPayouts, PayoutError } from '@/lib/server/project-payout-server';
export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return NextResponse.json({error:'Unauthorized'},{status:401});
  let uid: string;
  try { uid = (await getAuth(adminApp).verifyIdToken(auth.slice(7))).uid; }
  catch { return NextResponse.json({error:'Unauthorized'},{status:401}); }
  try {
    const fs = getFirestore(adminApp);
    const caller = (await fs.doc(`users/${uid}`).get()).data();
    if (!caller || caller.accountStatus === 'inactive' || ['pending','denied'].includes(caller.approvalStatus) || !isAdmin(caller)) return NextResponse.json({error:'Forbidden'},{status:403});
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({error:'Invalid request'},{status:400});
    return NextResponse.json({result: await createPayouts(fs, body, { id: uid, name: caller.preferredName || caller.name || uid, canEditRate: isSuperAdmin(caller) || getSubroles(caller).includes('payroll_admin') })});
  } catch (e) {
    if (e instanceof PayoutError) return NextResponse.json({error:e.message},{status:e.status});
    console.error('[project-payouts]',e);
    return NextResponse.json({error:'Payout transaction failed. No partial records were created.'},{status:500});
  }
}
