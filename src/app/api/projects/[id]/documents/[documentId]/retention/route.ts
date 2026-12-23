import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { ProjectDocumentError, setProjectDocumentArchive } from '@/lib/server/project-document-retention';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  const { id, documentId } = await params;
  let uid: string;
  try {
    const header = req.headers.get('authorization') || '';
    if (!header.startsWith('Bearer ')) throw new Error();
    uid = (await getAuth(adminApp).verifyIdToken(header.slice(7))).uid;
  } catch { return NextResponse.json({ error: 'Unauthorized' }, { status: 401 }); }
  try {
    const body = await req.json();
    const result = await setProjectDocumentArchive(getFirestore(adminApp), uid, id, documentId, body.action);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ProjectDocumentError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Project document retention action failed', error);
    return NextResponse.json({ error: 'Unable to save document archive state.' }, { status: 500 });
  }
}
