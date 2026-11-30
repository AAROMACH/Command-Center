import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '@/lib/firebase-admin';
import { hasPermission } from '@/lib/permissions';
import { GEMINI_MODEL, gemini, geminiKey } from '@/lib/server/gemini';
import {
  EXTRACT_INSTRUCTIONS, EXTRACT_SCHEMA, clampExtract,
  MAX_IMAGES, MAX_IMAGE_BYTES, ACCEPTED_MIME,
} from '@/lib/intake-extract';
import type { Technician } from '@/lib/types';

/**
 * Reads a screenshot of a customer's emailed request into job fields.
 *
 * Suggestions only — nothing is written. The caller shows each value beside the
 * words it came from and the user applies what is right.
 *
 * The image is sent to Gemini and not stored by this route. It is a customer's
 * email, so it may carry their name, address and phone number; that is the same
 * trade already made by the site-walk gap check, but worth knowing.
 */

export const maxDuration = 60;

type Img = { mimeType: string; data: string };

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
    images?: { mimeType?: string; data?: string }[];
    kind?: string;
  } | null;

  const db = getFirestore(adminApp);
  const userSnap = await db.collection('users').doc(uid).get();
  const user = userSnap.exists ? ({ ...(userSnap.data() as Technician), id: uid }) : null;
  // Reading an intake is only useful to someone who can create the record.
  const permission = body?.kind === 'project'
    ? 'admin.projects.create'
    : 'admin.assignments.manage';
  if (!hasPermission(user, permission)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const raw = Array.isArray(body?.images) ? body!.images!.slice(0, MAX_IMAGES) : [];
  const images: Img[] = [];
  for (const img of raw) {
    const mimeType = String(img?.mimeType || '');
    const data = String(img?.data || '');
    if (!ACCEPTED_MIME.includes(mimeType)) {
      return NextResponse.json(
        { error: 'Use a PNG, JPEG, WebP or PDF.' }, { status: 400 },
      );
    }
    // base64 is about 4/3 of the byte size.
    if (!data || (data.length * 3) / 4 > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: 'That file is too large. Crop it or lower the resolution.' }, { status: 413 },
      );
    }
    images.push({ mimeType, data });
  }
  if (images.length === 0) {
    return NextResponse.json({ error: 'No image to read.' }, { status: 400 });
  }

  // Resolving "next Tuesday" needs a reference point. The model is told to use
  // a date visible in the image first, and to return null rather than guess.
  const today = new Date().toISOString().slice(0, 10);

  try {
    const response = await gemini().models.generateContent({
      model: GEMINI_MODEL,
      contents: [{
        role: 'user',
        parts: [
          ...images.map(i => ({ inlineData: { mimeType: i.mimeType, data: i.data } })),
          {
            text: [
              `Today's date is ${today}, for reference only.`,
              'Prefer a sent-date or a date written in the image over this one.',
              'If a relative date cannot be resolved from the image itself, return null',
              'for date and raise it in questions rather than computing it from today.',
              images.length > 1
                ? `These ${images.length} images are parts of one request, in order.`
                : '',
            ].filter(Boolean).join('\n'),
          },
        ],
      }],
      config: {
        systemInstruction: EXTRACT_INSTRUCTIONS,
        responseMimeType: 'application/json',
        responseJsonSchema: EXTRACT_SCHEMA,
        // Transcription, not composition.
        temperature: 0,
        maxOutputTokens: 3000,
      },
    });
    return NextResponse.json(clampExtract(JSON.parse(response.text || '{}')));
  } catch (e) {
    console.error('[extract-intake] failed', e);
    return NextResponse.json({ error: 'Could not read that image right now.' }, { status: 502 });
  }
}
