// Run only via Firebase emulator: no live Firebase credentials or project.
import assert from 'node:assert/strict';
import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, setDoc, updateDoc, deleteDoc, doc, getDoc } from 'firebase/firestore';
import { setProjectDocumentArchive } from '../src/lib/server/project-document-retention';

async function main() {
  assert(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);
  const projectId = process.env.GCLOUD_PROJECT || 'demo-cc-document-retention';
  assert(projectId.startsWith('demo-'));
  const adb = getAdminFirestore(initAdmin({ projectId }));
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  async function profile(name: string, roles: string[], extra = {}) {
    const app = initializeApp({projectId, apiKey:'demo-key', appId:'demo-app'}, name);
    const auth = getAuth(app);
    connectAuthEmulator(auth,'http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST,{disableWarnings:true});
    const uid = (await signInAnonymously(auth)).user.uid;
    const db = getFirestore(app);
    connectFirestoreEmulator(db,host,Number(port));
    await adb.doc('users/'+uid).set({roles,...extra});
    return {db,uid};
  }
  const admin = await profile('admin',['super_admin']);
  const lead = await profile('lead',['project_lead']);
  const pm = await profile('pm',['project_manager']);
  const tech = await profile('tech',['field_technician']);
  const disabled = await profile('disabled',['super_admin'],{accountStatus:'inactive'});
  const pending = await profile('pending',['project_manager'],{approvalStatus:'pending'});
  const pid = 'project-a';
  const original = {id:'general', projectId:pid, name:'Site plan.pdf', originalName:'site plan.pdf', label:'Pre-Site Document', url:'https://firebasestorage.googleapis.com/v0/b/demo-bucket/o/projectDocuments%2Fproject-a%2Fsite.pdf?alt=media&token=one', type:'pdf', size:'1 MB', uploader:'Test', uploadDate:'12-22-2026'};
  const project = adb.doc('projects/'+pid);
  await project.set({projectLeadId:lead.uid,team:[{techId:lead.uid,role:'Project Lead'}],assignedTechnicianIds:[lead.uid],status:'active',phases:[{id:'P',tasks:[]}]});
  await adb.doc('projectDocuments/general').set(original);
  for (const [id, patch] of Object.entries({
    phase:{phaseId:'P',label:'Phase Asset',url:original.url.replace('site.pdf','phase.pdf')},
    task:{taskId:'removed-task',label:'Pre-Site Document',url:original.url.replace('site.pdf','task.pdf')},
    evidence:{label:'Completion Evidence',url:original.url.replace('site.pdf','evidence.pdf')},
    referenced:{url:original.url.replace('site.pdf','reference.pdf')},
    session:{url:original.url.replace('site.pdf','session.pdf')},
    duplicate:{url:original.url.replace('site.pdf','duplicate.pdf')},
    duplicateEvidence:{phaseId:'P',label:'Completion Evidence',url:original.url.replace('site.pdf','duplicate.pdf')},
    other:{projectId:'different'},
  })) await adb.doc('projectDocuments/'+id).set({...original,id,...patch});
  await project.update({phases:[{id:'P',tasks:[{id:'T',photoUrl:original.url.replace('site.pdf','reference.pdf').replace('token=one','token=two') }]}]});
  await adb.doc('projectDailyLogs/session').set({projectId:pid,photoUrls:[original.url.replace('site.pdf','session.pdf')]});
  const change = (uid:string,id:string,action:'archive'|'restore'='archive')=>setProjectDocumentArchive(adb,uid,pid,id,action);
  await assert.rejects(deleteDoc(doc(admin.db,'projectDocuments','general')), /permission/i);
  await assert.rejects(deleteDoc(doc(lead.db,'projectDocuments','task')), /permission/i);
  await assert.rejects(updateDoc(doc(admin.db,'projectDocuments','general'),{archivedAt:'faked'}), /permission/i);
  await assert.rejects(setDoc(doc(tech.db,'projectDocuments','forged'),{...original,id:'forged',archivedAt:'faked'}),/permission/i);
  await assert.rejects(setDoc(doc(admin.db,'projectDocumentRetentionEvents','forged'),{action:'archive'}),/permission/i);
  await setDoc(doc(tech.db,'projectDocuments','upload'),{...original,id:'upload',url:original.url.replace('site.pdf','new.pdf')});
  for (const uid of [tech.uid,disabled.uid,pending.uid]) await assert.rejects(change(uid,'general'),/authorization/);
  await assert.rejects(change(admin.uid,'other'),/not found/);
  for (const id of ['phase','task','evidence']) await assert.rejects(change(admin.uid,id),/evidence/);
  for (const id of ['referenced','session']) await assert.rejects(change(admin.uid,id),/referenced/);
  await assert.rejects(change(admin.uid,'duplicate'), /evidence/);
  const archived = await change(lead.uid,'general');
  assert(!archived.unchanged);
  const read = (await adb.doc('projectDocuments/general').get()).data()!;
  for (const [k,v] of Object.entries(original)) assert.equal(read[k],v);
  assert.equal(read.archivedBy,lead.uid);
  assert(read.archivedAt);
  assert((await getDoc(doc(tech.db,'projectDocuments','general'))).exists(),'Company-wide read intentionally unchanged');
  assert((await change(lead.uid,'general')).unchanged,'Repeat archive is idempotent');
  await change(pm.uid,'general','restore');
  const restored = (await adb.doc('projectDocuments/general').get()).data()!;
  assert.equal(restored.archivedAt,null);
  assert.equal(restored.restoredBy,pm.uid);
  assert.equal(restored.url,original.url);
  assert.equal(restored.originalName,original.originalName);
  const events = (await adb.collection('projectDocumentRetentionEvents').where('documentId','==','general').get()).docs;
  assert.equal(events.length,2);
  assert.deepEqual(new Set(events.map(d=>d.data().action)),new Set(['archive','restore']));
  console.log('PASS: archive/restore authorization, immutable metadata, reference protection, evidence retention, event integrity and preserved read access');
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
