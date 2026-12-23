import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { mutateProjectLifecycle, ProjectActionError } from '@/lib/server/project-lifecycle';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bearer = req.headers.get('authorization') || '';
  let uid: string;
  try {
    if (!bearer.startsWith('Bearer ')) throw new Error();
    uid = (await getAuth(adminApp).verifyIdToken(bearer.slice(7))).uid;
  } catch { return NextResponse.json({ error: 'Unauthorized' }, { status: 401 }); }
  try {
    const body = await req.json();
    const result = await mutateProjectLifecycle(getFirestore(adminApp), uid, id, body);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ProjectActionError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('Project lifecycle action failed', e);
    return NextResponse.json({ error: 'Unable to save project. Please retry.' }, { status: 500 });
  }
}
