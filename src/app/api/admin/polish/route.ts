import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { hasPermission } from '@/lib/permissions';
import { GEMINI_MODEL, gemini, geminiKey } from '@/lib/server/gemini';
import {
  buildInstructions, clampResult, POLISH_SCHEMA,
  type PolishKind,
} from '@/lib/writing-style';
import type { Technician } from '@/lib/types';

/**
 * Rewrites an assignment or project title and scope into the house style.
 *
 * Suggestions only — the route never writes to Firestore. The caller shows the
 * before and after and the user applies each field, the same way the site-walk
 * gap check works. The model is told not to invent facts; anything it is
 * missing comes back as a question rather than a guess.
 */

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('authorization') || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let uid: string;
  try {
    uid = (await getAuth(adminApp).verifyIdToken(idToken)).uid;
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!geminiKey()) return NextResponse.json({ error: 'AI is not configured.' }, { status: 503 });

  const body = await req.json().catch(() => null) as {
    kind?: string; title?: string; scope?: string;
    context?: { clientName?: string; location?: string; jobType?: string; projectType?: string };
  } | null;

  const kind: PolishKind = body?.kind === 'project' ? 'project' : 'assignment';

  const db = getFirestore(adminApp);
  const userSnap = await db.collection('users').doc(uid).get();
  const user = userSnap.exists ? ({ ...(userSnap.data() as Technician), id: uid }) : null;
  // Editing a record's wording is an edit of that record.
  const permission = kind === 'project' ? 'admin.projects.edit' : 'admin.assignments.manage';
  if (!hasPermission(user, permission)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const title = String(body?.title || '').trim().slice(0, 500);
  const scope = String(body?.scope || '').trim().slice(0, 8000);
  if (!title && !scope) {
    return NextResponse.json({ error: 'Nothing to rewrite.' }, { status: 400 });
  }

  // Optional per-company additions to the house style, editable without a deploy.
  const styleDoc = await db.collection('adminConfig').doc('writingStyle').get().catch(() => null);
  const override = typeof styleDoc?.data()?.override === 'string'
    ? String(styleDoc!.data()!.override).slice(0, 2000)
    : undefined;

  const ctx = body?.context || {};
  const prompt = [
    `RECORD TYPE: ${kind}`,
    ctx.clientName ? `CLIENT: ${String(ctx.clientName).slice(0, 200)}` : '',
    ctx.location ? `SITE: ${String(ctx.location).slice(0, 300)}` : '',
    ctx.jobType || ctx.projectType
      ? `CATEGORY: ${String(ctx.jobType || ctx.projectType).slice(0, 100)}` : '',
    '',
    `CURRENT TITLE:\n${title || '(empty)'}`,
    '',
    `CURRENT SCOPE:\n${scope || '(empty)'}`,
    '',
    'Context lines are for your understanding only. Do not copy the client name or',
    'the site address into the title or the scope — they are already their own fields.',
  ].filter(x => x !== '').join('\n');

  try {
    const response = await gemini().models.generateContent({
      model: GEMINI_MODEL,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction: buildInstructions(kind, override),
        responseMimeType: 'application/json',
        responseJsonSchema: POLISH_SCHEMA,
        // Low temperature: this is an editing task, not a creative one. Two
        // people polishing similar jobs should land on similar wording.
        temperature: 0.2,
        maxOutputTokens: 2000,
      },
    });
    const result = clampResult(JSON.parse(response.text || '{}'));

    // An unchanged field is not a suggestion — don't make the user review a no-op.
    if (result.title && result.title.trim() === title.trim()) result.title = null;
    if (result.scope && result.scope.trim() === scope.trim()) result.scope = null;

    return NextResponse.json(result);
  } catch (e) {
    console.error('[polish] failed', e);
    return NextResponse.json({ error: 'Could not rewrite this right now.' }, { status: 502 });
  }
}
