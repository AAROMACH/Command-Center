import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { createHash } from 'node:crypto';
import { adminApp } from '@/lib/firebase-admin';
import { assignmentPhotoAccess, photoJobKey, safeJobId, safePhotoId, photoUploadError, photoFileName, matchesPhotoSignature, MAX_ASSIGNMENT_PHOTO_BYTES, type AssignmentPhoto } from '@/lib/assignment-photos';
import type { Technician, WorkOrder } from '@/lib/types';

export const runtime = 'nodejs';
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: privateHeaders });

type PhotoAuthorization = { error: NextResponse } | { uid: string; prefix: string; bucket: ReturnType<ReturnType<typeof getStorage>['bucket']> };
async function authorize(request: NextRequest, upload: boolean): Promise<PhotoAuthorization> {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const caller = token ? await getAuth(adminApp).verifyIdToken(token, true).catch(() => null) : null;
  if (!caller) return { error: json({ error: 'Sign in to access job photos.' }, 401) } as const;
  const id = request.nextUrl.searchParams.get('assignmentId') || '';
  if (!safeJobId(id)) return { error: json({ error: 'Invalid assignment.' }, 400) } as const;
  const db = getFirestore(adminApp);
  const [profile, assignment] = await Promise.all([db.doc('users/' + caller.uid).get(), db.doc('assignments/' + id).get()]);
  const record = assignment.exists ? assignment : await db.doc('workOrders/' + id).get();
  const job = record.exists ? record.data() as WorkOrder : null;
  const access = assignmentPhotoAccess(profile.data() as Technician | undefined, caller.uid, job);
  if (!job || !access.read || (upload && !access.upload)) return { error: json({ error: 'Manual work order not available.' }, 404) } as const;
  const key = photoJobKey(job, record.id);
  if (!safeJobId(key)) return { error: json({ error: 'Invalid work order reference.' }, 409) } as const;
  const bucketName = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
  if (!bucketName) return { error: json({ error: 'Photo storage is unavailable.' }, 503) } as const;
  return { uid: caller.uid, prefix: 'assignmentPhotos/' + key + '/', bucket: getStorage(adminApp).bucket(bucketName) } as const;
}

// Only this authenticated server route reads or writes the namespace. No public
// token URLs, arbitrary bucket paths, or direct Firestore assignment writes.
function toPhoto(name: string, metadata: { contentType?: string; size?: number | string; timeCreated?: string; metadata?: Record<string, unknown> }): AssignmentPhoto | null {
  const id = name.split('/').pop() || '';
  const size = Number(metadata.size);
  if (!safePhotoId(id) || photoUploadError({ type: metadata.contentType || '', size }) || !Number.isFinite(size)) return null;
  return { id, name: photoFileName(String(metadata.metadata?.originalName || 'Photo')), contentType: metadata.contentType!,
    size, uploadedAt: metadata.timeCreated || '', uploadedBy: String(metadata.metadata?.uploadedBy || '') };
}

export async function GET(request: NextRequest) {
  try {
    const access = await authorize(request, false);
    if ('error' in access) return access.error;
    const id = request.nextUrl.searchParams.get('photoId');
    if (id !== null) {
      if (!safePhotoId(id)) return json({ error: 'Invalid photo.' }, 400);
      const file = access.bucket.file(access.prefix + id);
      const [metadata] = await file.getMetadata();
      const photo = toPhoto(file.name, metadata);
      if (!photo) return json({ error: 'Photo not found.' }, 404);
      const [bytes] = await file.download();
      return new NextResponse(new Uint8Array(bytes), { headers: { ...privateHeaders, 'Content-Type': photo.contentType,
        'Content-Disposition': 'inline', 'Content-Length': String(bytes.length) } });
    }
    const [files] = await access.bucket.getFiles({ prefix: access.prefix });
    const photos = files.map(file => toPhoto(file.name, file.metadata)).filter((item): item is AssignmentPhoto => item !== null);
    photos.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.id.localeCompare(b.id));
    return json({ photos });
  } catch (error) {
    if ((error as { code?: number }).code === 404) return json({ error: 'Photo not found.' }, 404);
    console.error('[assignment-photos] Read failed', error instanceof Error ? error.name : 'Unknown error');
    return json({ error: 'Could not load photos. Try again.' }, 503);
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await authorize(request, true);
    if ('error' in access) return access.error;
    if (Number(request.headers.get('content-length')) > MAX_ASSIGNMENT_PHOTO_BYTES + 16384)
      return json({ error: 'Image exceeds the 10 MB limit.' }, 413);
    const form = await request.formData().catch(() => null);
    const file = form?.get('photo');
    const id = form?.get('uploadId');
    if (!(file instanceof File) || typeof id !== 'string' || !safePhotoId(id)) return json({ error: 'Choose an image.' }, 400);
    const validation = photoUploadError(file);
    if (validation) return json({ error: validation }, 400);
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!matchesPhotoSignature(bytes, file.type)) return json({ error: 'The file does not match its image format.' }, 400);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const target = access.bucket.file(access.prefix + id);
    const sameUpload = (metadata: { contentType?: string; metadata?: Record<string, unknown> }) =>
      metadata.metadata?.uploadedBy === access.uid && metadata.metadata?.sha256 === digest && metadata.contentType === file.type;
    // Read-before-write makes the collision/receipt behavior explicit. The
    // generation precondition additionally closes the concurrent create race
    // in production Cloud Storage (the Firebase emulator may ignore it).
    const existing = await target.getMetadata().then(([metadata]) => metadata).catch(error => {
      if (Number((error as { code?: number }).code) === 404) return null;
      throw error;
    });
    if (existing) {
      if (!sameUpload(existing)) return json({ error: 'Upload ID conflict. Select the image again.' }, 409);
    } else {
      try {
        await target.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
          metadata: { contentType: file.type, cacheControl: 'private, no-store',
            metadata: { originalName: photoFileName(file.name), uploadedBy: access.uid, sha256: digest } } });
      } catch (error) {
        // A lost response or concurrent retry may already have created it.
        if (Number((error as { code?: number }).code) !== 412) throw error;
        const [concurrent] = await target.getMetadata();
        if (!sameUpload(concurrent)) return json({ error: 'Upload ID conflict. Select the image again.' }, 409);
      }
    }
    const [metadata] = await target.getMetadata();
    if (!sameUpload(metadata)) return json({ error: 'Upload could not be confirmed. Retry the same image.' }, 409);
    const photo = toPhoto(target.name, metadata);
    if (!photo) return json({ error: 'Photo could not be verified. Retry the upload.' }, 503);
    return json({ photo }, 201);
  } catch (error) {
    console.error('[assignment-photos] Upload failed', error instanceof Error ? error.name : 'Unknown error');
    return json({ error: 'Upload could not be confirmed. Retry the same image.' }, 503);
  }
}
