// Actual Next route, Admin Storage and Firestore emulator only. No live data.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, doc, updateDoc } from 'firebase/firestore';
import { getStorage, connectStorageEmulator, ref, getBytes, uploadBytes } from 'firebase/storage';
import { NextRequest } from 'next/server';

async function main() {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-cc-assignment-photos';
  assert(projectId.startsWith('demo-'));
  assert(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST);
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = projectId + '.appspot.com';
  const app = initAdmin({ projectId });
  const adb = getAdminFirestore(app);
  const { GET, POST } = await import('../src/app/api/assignment-photos/route');
  const [firestoreHost, firestorePort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  const [storageHost, storagePort] = process.env.FIREBASE_STORAGE_EMULATOR_HOST.split(':');
  async function profile(name: string, roles: string[], extra = {}) {
    const client = initializeApp({ projectId, apiKey: 'demo-key', appId: 'demo-app', storageBucket: projectId + '.appspot.com' }, name);
    const auth = getAuth(client);
    connectAuthEmulator(auth, 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST, { disableWarnings: true });
    const user = (await signInAnonymously(auth)).user;
    await adb.doc('users/' + user.uid).set({ roles, ...extra });
    const db = getFirestore(client);
    connectFirestoreEmulator(db, firestoreHost, Number(firestorePort));
    const storage = getStorage(client);
    connectStorageEmulator(storage, storageHost, Number(storagePort));
    return { uid: user.uid, token: await user.getIdToken(), db, storage };
  }
  const lead = await profile('lead', ['field_technician']);
  const helper = await profile('helper', ['field_technician']);
  const outsider = await profile('outsider', ['field_technician']);
  const office = await profile('office', ['dispatch_admin']);
  const client = await profile('client', ['client']);
  const inactive = await profile('inactive', ['field_technician'], { accountStatus: 'inactive' });
  const original = { source: 'Manual', status: 'in-progress', workOrderId: 'WO-100', techId: lead.uid,
    assignedTechnicianId: lead.uid, additionalTechnicianIds: [helper.uid, inactive.uid], pay: 100 };
  await adb.doc('assignments/AS-100').set(original);
  await adb.doc('assignments/AS-imported').set({ ...original, source: 'Imported', workOrderId: 'WO-200' });
  await adb.doc('assignments/AS-unrelated').set({ ...original, workOrderId: 'WO-300', techId: outsider.uid, assignedTechnicianId: outsider.uid, additionalTechnicianIds: [] });

  // A real 1×1 PNG, not an arbitrary blob with an image header.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv2sAAAAASUVORK5CYII=', 'base64');
  const id = randomUUID();
  const url = (assignmentId = 'AS-100', photoId?: string) => 'http://localhost/api/assignment-photos?' +
    new URLSearchParams({ assignmentId, ...(photoId ? { photoId } : {}) });
  const get = (token: string, assignmentId = 'AS-100', photoId?: string) => GET(new NextRequest(url(assignmentId, photoId), { headers: { Authorization: 'Bearer ' + token } }));
  const post = (token: string, photoId = id, assignmentId = 'AS-100', bytes = png, type = 'image/png') => {
    const form = new FormData();
    form.append('photo', new File([new Uint8Array(bytes)], 'site.png', { type }));
    form.append('uploadId', photoId);
    return POST(new NextRequest(url(assignmentId), { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form }));
  };
  assert.equal((await GET(new NextRequest(url()))).status, 401);
  assert.equal((await get(lead.token)).status, 200);
  assert.deepEqual((await (await get(lead.token)).json()).photos, []);
  const first = await post(lead.token);
  assert.equal(first.status, 201, JSON.stringify(await first.clone().json()));
  assert.equal((await first.json()).photo.id, id);
  assert.equal((await post(lead.token)).status, 201); // same upload, not duplicate
  assert.equal((await post(helper.token)).status, 409); // cannot replace other's file
  const helperId = randomUUID();
  assert.equal((await post(helper.token, helperId)).status, 201);
  const listing = await get(office.token);
  assert.equal(listing.status, 200);
  assert.equal((await listing.json()).photos.length, 2);
  const read = await get(helper.token, 'AS-100', id);
  assert.equal(read.status, 200);
  assert.equal(read.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), png);
  for (const profile of [outsider, client, inactive]) {
    assert.equal((await get(profile.token)).status, 404);
    assert.equal((await post(profile.token, randomUUID())).status, 404);
    assert.equal((await get(profile.token, 'AS-100', id)).status, 404);
  }
  assert.equal((await get(lead.token, 'AS-imported')).status, 404);
  assert.equal((await post(office.token, randomUUID())).status, 404);
  assert.equal((await post(lead.token, randomUUID(), 'AS-100', Buffer.from('<html>'))).status, 400);
  assert.equal((await post(lead.token, randomUUID(), 'AS-100', png, 'image/svg+xml')).status, 400);
  assert.equal((await get(outsider.token, 'AS-unrelated', id)).status, 404);
  await assert.rejects(updateDoc(doc(outsider.db, 'assignments/AS-unrelated'), { workOrderId: 'WO-100' }), /permission/i);
  await assert.rejects(getBytes(ref(lead.storage, 'assignmentPhotos/WO-100/' + id)), /unauthorized/i);
  await assert.rejects(uploadBytes(ref(lead.storage, 'assignmentPhotos/WO-100/' + randomUUID()), png, { contentType: 'image/png' }), /unauthorized/i);
  // Return-to-pool and redispatch to another tech retains the same originals.
  await adb.doc('assignments/AS-100').delete();
  await adb.doc('workOrders/WO-100').set({ source: 'Manual', status: 'unassigned' });
  assert.equal((await get(office.token, 'WO-100', id)).status, 200);
  assert.equal((await get(lead.token, 'WO-100', id)).status, 404);
  await adb.doc('workOrders/WO-100').delete();
  await adb.doc('assignments/AS-101').set({ ...original, assignedTechnicianId: outsider.uid, techId: outsider.uid, additionalTechnicianIds: [] });
  assert.equal((await get(outsider.token, 'AS-101', id)).status, 200);
  assert.equal((await get(lead.token, 'AS-101', id)).status, 404);
  assert.equal((await get(helper.token, 'AS-101')).status, 404);
  console.log('PASS: authenticated route, real upload/list/bytes, retry, invalid files, cross-job/role denial, immutable link, direct storage denial, reassignment retention.');
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
