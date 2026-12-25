// Actual route + isolated Firebase Auth and Firestore. Never use a live project.
import assert from 'node:assert/strict';
import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, doc, updateDoc } from 'firebase/firestore';
import { NextRequest } from 'next/server';
import { buildAssignmentEvents, buildSiteTimes } from '../src/lib/assignment-events';
import { minutesOnSiteByJob } from '../src/lib/job-invoicing';
import type { WorkOrder } from '../src/lib/types';

async function main() {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-cc-site-time';
  assert(projectId.startsWith('demo-'));
  assert(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);
  const adb = getAdminFirestore(initAdmin({ projectId }));
  const { POST } = await import('../src/app/api/assignment-site-time/route');
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  async function profile(name: string, roles: string[], extra = {}) {
    const app = initializeApp({projectId,apiKey:'demo-key',appId:'demo-app'},name);
    const auth = getAuth(app);
    connectAuthEmulator(auth, 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST, {disableWarnings:true});
    const user = (await signInAnonymously(auth)).user;
    await adb.doc('users/'+user.uid).set({name, roles, ...extra});
    const db = getFirestore(app);
    connectFirestoreEmulator(db,host,Number(port));
    return {uid:user.uid,token:await user.getIdToken(),db};
  }
  const admin = await profile('Admin',['super_admin']);
  const lead = await profile('Lead',['field_technician']);
  const helper = await profile('Helper',['field_technician']);
  const client = await profile('Client',['client']);
  const inactive = await profile('Inactive',['super_admin'],{accountStatus:'inactive'});
  const restricted = await profile('Restricted',['dispatch_admin'],{permissionOverrides:{'admin.assignments.manage':false}});
  const inAt='2025-12-23T15:00:00.000Z', outAt='2025-12-23T16:00:00.000Z';
  const original={id:'job',status:'completed',source:'Manual',techId:lead.uid,assignedTechnicianId:lead.uid,
    additionalTechnicianIds:[helper.uid],helperProgress:{[helper.uid]:{status:'completed',checkInAt:inAt,checkOutAt:outAt}},
    checkInAt:inAt,checkOutAt:outAt,pay:125,history:[]};
  const ref=adb.doc('assignments/job');
  await ref.set(original);
  const before=[{in:inAt,out:outAt}];
  const data={assignmentId:'job',techId:lead.uid,sessions:[{in:inAt,out:'2025-12-23T17:00:00.000Z'}],reason:'Verified on work order',expected:JSON.stringify(['',before])};
  const post=(token:string, body:unknown=data)=>POST(new NextRequest('http://localhost/api/assignment-site-time',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)}));
  assert.equal((await post('')).status,401);
  for (const p of [lead,helper,client,inactive,restricted]) assert.equal((await post(p.token)).status,403);
  assert.equal((await post(admin.token,{...data,techId:'stranger'})).status,409);
  assert.equal((await post(admin.token,{...data,sessions:[{in:outAt,out:inAt}]})).status,400);
  const ok=await post(admin.token);
  assert.equal(ok.status,200,JSON.stringify(await ok.clone().json()));
  const receipt=await ok.json();
  const after=(await ref.get()).data() as WorkOrder;
  assert.equal(after.checkInAt,inAt); assert.equal(after.checkOutAt,outAt); assert.equal(after.pay,125);
  assert.equal(after.siteTimeCorrections?.[lead.uid].sessions[0].out,data.sessions[0].out);
  assert.equal(after.siteTimeCorrections?.[helper.uid],undefined);
  const audit=(await adb.doc('auditLog/job/events/'+receipt.correction.revision).get()).data();
  assert.equal(audit?.changedBy,admin.uid); assert.equal(audit?.reason,data.reason);
  assert.deepEqual(audit?.beforeSessions,before);
  assert.equal(buildSiteTimes(after,lead.uid,[helper.uid],buildAssignmentEvents(after),{[lead.uid]:'Lead',[helper.uid]:'Helper'})[0].minutes,120);
  assert.equal(minutesOnSiteByJob([], [after]).get('job'),120);
  assert.equal((await post(admin.token)).status,409); // repeat/stale
  for(const p of [lead,helper,admin]) await assert.rejects(updateDoc(doc(p.db,'assignments/job'),{siteTimeCorrections:{}}),/permission/i);
  await assert.rejects(updateDoc(doc(lead.db,'assignments/job'),{siteTimeCorrections:{[lead.uid]:{...receipt.correction,revision:"fake"}}}),/permission/i);
  await assert.rejects(updateDoc(doc(lead.db,'assignments/job'),{checkOutAt:'2025-12-23T19:00:00.000Z'}),/permission/i);
  await updateDoc(doc(lead.db,'assignments/job'),{notes:'ordinary note still allowed'});
  // Independently edit helper; lead correction remains intact.
  const helperResponse=await post(admin.token,{...data,techId:helper.uid});
  assert.equal(helperResponse.status,200,JSON.stringify(await helperResponse.clone().json()));
  await assert.rejects(updateDoc(doc(helper.db,'assignments/job'),{[`helperProgress.${helper.uid}.checkOutAt`]:'2025-12-23T19:00:00.000Z'}),/permission/i);
  const both=(await ref.get()).data() as WorkOrder;
  assert.equal(minutesOnSiteByJob([], [both]).get('job'),240);
  await assert.rejects(updateDoc(doc(lead.db,'assignments/job'),{[`helperProgress.${helper.uid}.checkOutAt`]:'2025-12-23T19:00:00.000Z'}),/permission/i);
  await ref.update({status:'in-progress'});
  assert.equal((await post(admin.token,{...data,expected:JSON.stringify([receipt.correction.revision,data.sessions])})).status,409);
  console.log('PASS: admin-only transaction, lead/helper separation, before/after audit, raw GPS and pay preserved, billing, stale and unauthorized writes rejected.');
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
