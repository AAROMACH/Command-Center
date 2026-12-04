import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { hasPermission } from '@/lib/permissions';
import { normalizeProspects, parseProspectSearch, prospectQuery } from '@/lib/server/sales-prospects';
import type { Technician } from '@/lib/types';

export const maxDuration = 30;

export async function GET(request: NextRequest) {
  const header = request.headers.get('authorization');
  const token = header?.match(/^Bearer (.+)$/i)?.[1];
  const caller = token ? await getAuth(adminApp).verifyIdToken(token).catch(() => null) : null;
  if (!caller) return NextResponse.json({ error: 'Sign in to search for businesses.' }, { status: 401 });

  const profile = await getFirestore(adminApp).collection('users').doc(caller.uid).get();
  const user = profile.exists ? { ...profile.data(), id: caller.uid } as Technician : null;
  if (!hasPermission(user, 'admin.crm.view')) {
    return NextResponse.json({ error: 'Sales access is required.' }, { status: 403 });
  }

  const search = parseProspectSearch(request.nextUrl.searchParams);
  if (!search) return NextResponse.json({ error: 'Choose a valid search area and category.' }, { status: 400 });

  try {
    const response = await fetch(process.env.SALES_PROSPECTS_OVERPASS_URL || 'https://overpass.private.coffee/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'AAROMACH-Command-Center (https://github.com/AAROMACH/Command-Center)',
      },
      body: new URLSearchParams({ data: prospectQuery(search) }),
      signal: AbortSignal.timeout(17_000),
      next: { revalidate: 600 },
    });
    if (!response.ok) throw new Error(`Overpass returned ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.elements) || data.remark) throw new Error('Incomplete Overpass response');
    return NextResponse.json(normalizeProspects(data.elements, search), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.warn('Client Finder lookup failed', error);
    return NextResponse.json({ error: 'Business search is temporarily unavailable. Try a smaller radius or try again shortly.' }, { status: 503 });
  }
}
