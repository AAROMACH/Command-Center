import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { assignmentAdjustmentDetails, waitingAdjustmentDetails } from '@/lib/earnings-overview';
import { adminApp } from '@/lib/firebase-admin';
import { hasPermission } from '@/lib/permissions';
import type { PayAdjustment, Technician } from '@/lib/types';

export async function GET(request: NextRequest) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const caller = token ? await getAuth(adminApp).verifyIdToken(token).catch(() => null) : null;
  if (!caller) return NextResponse.json({ error: 'Sign in to see your adjustments.' }, { status: 401 });

  try {
    const firestore = getFirestore(adminApp);
    const profile = await firestore.collection('users').doc(caller.uid).get();
    const user = profile.exists ? profile.data() as Technician : null;
    if (!user || user.accountStatus === 'inactive' ||
        user.approvalStatus === 'pending' || user.approvalStatus === 'denied' || !hasPermission(user, 'tech.earnings.view')) {
      return NextResponse.json({ error: 'Earnings access is required.' }, { status: 403 });
    }

    const records = await firestore.collection('payrollAdjustments').where('techId', '==', caller.uid).get();
    const assignmentId = request.nextUrl.searchParams.get('assignmentId');
    const rows = records.docs
      .map(doc => ({ ...doc.data(), id: doc.id } as PayAdjustment))
      .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    const adjustments = assignmentId
      ? rows.filter(row => row.workOrderId === assignmentId).map(assignmentAdjustmentDetails)
      : rows.map(waitingAdjustmentDetails).filter(adjustment => adjustment !== null);
    return NextResponse.json({ adjustments }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[earnings-adjustments] Could not load adjustments', error);
    return NextResponse.json({ error: 'Could not load adjustments.' }, { status: 503 });
  }
}
