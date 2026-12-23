// Run ONLY against a disposable Firestore emulator.
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createPayouts } from '../src/lib/server/project-payout-server';
import { logDisplayStatus } from '../src/lib/weekly-log-core';

async function main() {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Refusing to run against production.');
  const app = initializeApp({ projectId: 'demo-cc-payroll' });
  const fs = getFirestore(app);
  const actor = { id: 'admin', name: 'Payroll test', canEditRate: true };
  await fs.doc('users/tech-a').set({ name: 'Test Tech', hourlyRate: 20 });
  await fs.doc('projects/proj-a').set({ name: 'Project A' });
  await fs.doc('projects/proj-b').set({ name: 'Project B' });
  const seed = async (id: string, projectId: string, date: string, hoursWorked: number) => fs.doc(`projectDailyLogs/${id}`).set({ id, techId: 'tech-a', projectId, date, hoursWorked, checkOutTime: '17:00' });
  await seed('s1','proj-a','2026-12-01',2);
  await seed('s2','proj-b','2026-12-02',3);
  await seed('s3','proj-a','2026-12-08',4);
  const request = { techId: 'tech-a', source: 'timesheet' as const, sessionIds: ['s1','s2','s3'], approve: true };
  // Both UI entrypoints use the same transactional service. Same-session race
  // must result in exactly one record per project/week and one weekly log/week.
  const raced = await Promise.all([createPayouts(fs,request,actor), createPayouts(fs,request,actor)]);
  assert.equal(raced.reduce((sum,r)=>sum+r.created,0),3);
  assert.equal(raced.reduce((sum,r)=>sum+r.alreadyClaimed,0),3);
  const payouts = await fs.collection('projectPayouts').get();
  const logs = await fs.collection('weeklyLogs').get();
  assert.equal(payouts.size,3); assert.equal(logs.size,2);
  for (const d of payouts.docs) {
    const p = d.data();
    assert.equal(p.id,d.id);
    const log = (await fs.doc(`weeklyLogs/${p.weeklyLogId}`).get()).data()!;
    assert.equal(log.weekOf,p.weekOf);
    assert.equal(log.items.filter((i:any)=>i.projectPayoutId===d.id && i.jobPay===p.amount).length,1);
    for (const id of p.timesheetLogIds) assert.equal((await fs.doc(`projectPayoutSessionClaims/${id}`).get()).data()?.payoutId,d.id);
  }
  const first = logs.docs.find(d=>d.data().weekOf==='11-30-2026')!;
  assert.equal(first.data().items.length,2);
  // An approved/paid week in mixed batch aborts every write, including a new week.
  await first.ref.update({ status:'Approved', paid:true });
  await seed('s4','proj-b','2026-12-03',1);
  await seed('s5','proj-b','2026-12-16',1);
  await assert.rejects(createPayouts(fs,{...request,sessionIds:['s4','s5']},actor), /approved or paid/i);
  assert.equal((await fs.collection('projectPayouts').get()).size,3);
  assert.equal((await fs.doc('projectPayoutSessionClaims/s5').get()).exists,false);
  assert.equal((await fs.collection('weeklyLogs').get()).size,2);
  // Manual request retries use a stable request key.
  const manual = { source:'manual' as const, techId:'tech-a', projectId:'proj-a', requestId:'manual-test', workDate:'2026-12-16', amount:50, role:'crew' as const, payType:'fixed' as const, notes:'Test' };
  await createPayouts(fs,manual,actor);
  assert.equal((await createPayouts(fs,manual,actor)).alreadyClaimed,1);
  assert.equal((await fs.collection('projectPayouts').get()).size,4);
  // Historical payout orphan remains untouched; no duplicate is created.
  await seed('legacy','proj-a','2026-12-16',1);
  await fs.doc('projectPayouts/legacy-auto-id').set({ id:'legacy-friendly-id', technicianId:'tech-a', projectId:'proj-a', payoutSource:'timesheet', timesheetLogIds:['legacy'], amount:20 });
  await assert.rejects(createPayouts(fs,{...request,sessionIds:['legacy']},actor), /ambiguous existing payout/i);
  assert.equal((await fs.collection('projectPayouts').get()).size,5);
  assert.equal(logDisplayStatus({status:'Approved',paid:true}),'Paid');
  assert.equal(logDisplayStatus({status:'Approved'}),'Approved');
  assert.equal(logDisplayStatus({status:'Submitted'}),'Submitted');
  console.log('PASS: concurrent claim, canonical reverse link, work-week grouping, locked mixed-week atomicity, manual idempotency, legacy hold, display statuses');
  await fs.terminate();
}
main().catch(error=>{console.error(error); process.exit(1);});
