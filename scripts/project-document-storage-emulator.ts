// Emulator only: verifies actual upload/read and denied overwrite/delete.
import assert from 'node:assert/strict';
import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getStorage, connectStorageEmulator, ref, uploadBytes, getBytes, getDownloadURL, deleteObject, updateMetadata } from 'firebase/storage';
import { setProjectDocumentArchive } from '../src/lib/server/project-document-retention';

async function main() {
  assert(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST);
  const projectId = process.env.GCLOUD_PROJECT || 'demo-cc-document-storage';
  assert(projectId.startsWith('demo-'));
  const adb = getAdminFirestore(initAdmin({projectId}));
  const [host, port] = process.env.FIREBASE_STORAGE_EMULATOR_HOST.split(':');
  async function profile(name:string,roles:string[],extra = {}) {
    const app = initializeApp({projectId,apiKey:'demo-key',appId:'demo-app',storageBucket:`${projectId}.appspot.com`},name);
    const auth = getAuth(app);
    connectAuthEmulator(auth,'http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST,{disableWarnings:true});
    const uid = (await signInAnonymously(auth)).user.uid;
    await adb.doc('users/'+uid).set({roles,...extra});
    const storage = getStorage(app);
    connectStorageEmulator(storage,host,Number(port));
    return {uid,storage};
  }
  const admin = await profile('admin',['super_admin']);
  const tech = await profile('tech',['field_technician']);
  const client = await profile('client',['client'],{clientCompany:'Company A'});
  const otherClient = await profile('other-client',['client'],{clientCompany:'Company B'});
  const inactive = await profile('inactive',['super_admin'],{accountStatus:'inactive'});
  const pending = await profile('pending',['field_technician'],{approvalStatus:'pending'});
  await adb.doc('projects/p').set({client:'Company A',assignedTechnicianIds:[tech.uid],team:[],phases:[]});
  const path = 'projectDocuments/p/random-site-plan.txt';
  const bytes = new TextEncoder().encode('Original site plan');
  await uploadBytes(ref(tech.storage,path),bytes,{contentType:'text/plain'});
  const url = await getDownloadURL(ref(tech.storage,path));
  await adb.doc('projectDocuments/d').set({id:'d',projectId:'p',name:'Site plan',label:'Pre-Site Document',url});
  const same = async (s: typeof tech) => assert.equal(new TextDecoder().decode(await getBytes(ref(s.storage,path))),'Original site plan');
  await same(admin); await same(tech); await same(client);
  await assert.rejects(getBytes(ref(otherClient.storage,path)),/unauthorized/i);
  await assert.rejects(getBytes(ref(inactive.storage,path)),/unauthorized/i);
  await assert.rejects(uploadBytes(ref(inactive.storage,'projectDocuments/p/denied.txt'),bytes),/unauthorized/i);
  await assert.rejects(uploadBytes(ref(pending.storage,'projectDocuments/p/pending.txt'),bytes),/unauthorized/i);
  await assert.rejects(uploadBytes(ref(admin.storage,path),new Uint8Array([42])),/unauthorized/i);
  await assert.rejects(deleteObject(ref(admin.storage,path)),/unauthorized/i);
  await assert.rejects(updateMetadata(ref(admin.storage,path),{contentType:'image/png'}),/unauthorized/i);
  await setProjectDocumentArchive(adb,admin.uid,'p','d','archive');
  await same(tech); await same(client);
  await setProjectDocumentArchive(adb,admin.uid,'p','d','restore');
  await same(admin);
  // Message attachments previously used raw request.auth checks.
  await assert.rejects(uploadBytes(ref(inactive.storage,`messageImages/${inactive.uid}/blocked.png`),bytes,{contentType:'image/png'}),/unauthorized/i);
  console.log('PASS: actual bytes survive archive/restore; overwrite/delete and inactive/pending Storage access denied; existing role/company reads preserved');
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
