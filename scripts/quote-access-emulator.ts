// Quote access under the security rules. Run with FIRESTORE_EMULATOR_HOST and
// FIREBASE_AUTH_EMULATOR_HOST set by firebase emulators:exec. Demo data only.
import assert from 'node:assert/strict';
import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as getAdmin } from 'firebase-admin/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, query, where, updateDoc } from 'firebase/firestore';
import { CLIENT_QUOTE_STATUSES } from '../src/lib/quote-access';

async function main() {
  assert(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Emulator required');
  const projectId = process.env.GCLOUD_PROJECT || 'demo-cc-quote-access';
  assert(projectId.startsWith('demo-'));
  const adb = getAdmin(initAdmin({ projectId }));
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  async function profile(label: string, roles: string[]) {
    const app = initializeApp({ projectId, apiKey: 'demo-key', appId: 'demo-app' }, label);
    const auth = getAuth(app);
    connectAuthEmulator(auth, 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST, { disableWarnings: true });
    const uid = (await signInAnonymously(auth)).user.uid;
    const db = getFirestore(app);
    connectFirestoreEmulator(db, host, Number(port));
    await adb.doc('users/' + uid).set({ roles });
    return { db, uid };
  }
  const client = await profile('client', ['client']);
  const other = await profile('other', ['client']);
  const office = await profile('office', ['super_admin']);
  const pm = await profile('pm', ['project_manager']);
  const id = (s: string) => `qa-${client.uid}-${s}`;
  for (const status of ['draft', ...CLIENT_QUOTE_STATUSES]) await adb.doc('quotes/' + id(status)).set({ clientId: client.uid, status, total: 100 });
  const mine = (db: typeof client.db, uid: string) => query(collection(db, 'quotes'), where('clientId', '==', uid), where('status', 'in', CLIENT_QUOTE_STATUSES));

  await assert.rejects(getDoc(doc(client.db, 'quotes', id('draft'))), /permission/i, 'a client opens their own draft');
  await assert.rejects(getDocs(query(collection(client.db, 'quotes'), where('clientId', '==', client.uid))), /permission/i, 'a list that could include drafts');
  await assert.rejects(getDocs(query(collection(client.db, 'quotes'), where('clientId', '==', client.uid), where('status', '==', 'draft'))), /permission/i);
  assert.equal((await getDocs(mine(client.db, client.uid))).size, CLIENT_QUOTE_STATUSES.length, 'every sent quote still lists');
  for (const s of CLIENT_QUOTE_STATUSES) assert((await getDoc(doc(client.db, 'quotes', id(s)))).exists(), s);
  await assert.rejects(getDocs(mine(other.db, client.uid)), /permission/i, "another client's quotes");
  await assert.rejects(getDoc(doc(other.db, 'quotes', id('sent'))), /permission/i);
  await assert.rejects(updateDoc(doc(client.db, 'quotes', id('sent')), { status: 'approved' }), /permission/i, 'clients still cannot write quotes');
  assert((await getDoc(doc(office.db, 'quotes', id('draft')))).exists(), 'the office still reads drafts');
  assert((await getDoc(doc(pm.db, 'quotes', id('draft')))).exists(), 'project managers still approve drafts');
  console.log('Quote access rules: all checks passed');
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
