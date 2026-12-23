/** Synthetic integration regression: run only with Auth + Firestore emulators.
 * FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST must be loopback. */
import assert from 'node:assert/strict';
import { initializeApp as initializeAdminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, terminate, doc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

async function main() {
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || '';
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
  const projectId = process.env.GCLOUD_PROJECT || '';
  assert.match(firestoreHost, /^127\.0\.0\.1:\d+$/);
  assert.match(authHost, /^127\.0\.0\.1:\d+$/);
  assert.match(projectId, /^demo-/);
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = projectId;
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'demo-key';
  const { db, auth } = await import('../src/lib/firebase');
  connectFirestoreEmulator(db, '127.0.0.1', Number(firestoreHost.split(':')[1]));
  connectAuthEmulator(auth, 'http://' + authHost, { disableWarnings: true });
  const admin = initializeAdminApp({ projectId }, 'synthetic-dispatch-stock');
  const seed = getAdminFirestore(admin);
  try {
    const user = await createUserWithEmailAndPassword(auth, `regression-${Date.now()}@example.test`, 'synthetic-password');
    await seed.doc(`users/${user.user.uid}`).set({ role: 'super_admin', roles: ['super_admin'] });
    const { movePoolJob, returnJobToPool } = await import('../src/lib/job-moves');
    const { assignJobToTechnician } = await import('../src/lib/job-actions');
    const { pullInvoiceStock, receiveStock } = await import('../src/lib/inventory-actions');
    const wo = { id: 'wo-race', status: 'unassigned', title: 'Synthetic job', history: [], updatedAt: '2026-12-01T00:00:00Z' } as any;
    await seed.doc('workOrders/wo-race').set(wo);
    const assignments = await Promise.allSettled([
      movePoolJob(wo, { assignedTechnicianId: 'tech-a', status: 'assigned' }),
      assignJobToTechnician({ job: wo, source: 'workOrder', techId: 'tech-b' }),
    ]);
    assert.equal(assignments.filter(r => r.status === 'fulfilled').length, 1);
    const assignmentRows = await seed.collection('assignments').where('workOrderId', '==', wo.id).get();
    assert.equal(assignmentRows.size, 1);
    assert.equal((await seed.doc('workOrders/wo-race').get()).exists, false);
    const assignment = assignmentRows.docs[0].data() as any;
    assert.equal(assignment.techId, assignment.assignedTechnicianId);
    const reversal = await Promise.allSettled([returnJobToPool(assignment, {}, []), returnJobToPool(assignment, {}, [])]);
    assert.equal(reversal.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal((await seed.doc('workOrders/wo-race').get()).exists, true);
    assert.equal((await seed.doc('assignments/' + assignment.id).get()).exists, false);
    // Stale edit cannot replace a more recent record.
    await seed.doc('workOrders/wo-race').update({ title: 'Fresh', updatedAt: '2026-12-02T00:00:00Z' });
    await assert.rejects(movePoolJob(wo, { assignedTechnicianId: 'tech-b', status: 'assigned' }), /changed/);
    console.log('PASS dispatch concurrent claim, reverse, stale version');
    // Payroll's not-mine dispute removes the log item and moves the assignment
    // in the same transaction. An approved week must leave both records unchanged.
    const disputed = { id: 'assign-disputed', workOrderId: 'wo-disputed', status: 'assigned', title: 'Disputed job', techId: 'tech-a', history: [], updatedAt: '2026-12-01T00:00:00Z' } as any;
    const logItem = { id:'item-disputed', workOrderId:disputed.id };
    const lockedLog = { id:'log-disputed', techId:'tech-a', status:'Approved', items:[logItem] } as any;
    await seed.doc('assignments/'+disputed.id).set(disputed);
    await seed.doc('weeklyLogs/'+lockedLog.id).set(lockedLog);
    const request = { log:lockedLog, items:[], removedItemId:logItem.id, stamp:{ type:'dispute_removed', itemId:logItem.id } };
    await assert.rejects(returnJobToPool(disputed, {}, [], request), /locked/);
    assert.equal((await seed.doc('assignments/'+disputed.id).get()).exists,true);
    assert.equal((await seed.doc('workOrders/wo-disputed').get()).exists,false);
    await seed.doc('weeklyLogs/'+lockedLog.id).update({status:'Submitted'});
    await returnJobToPool(disputed, {}, [], {...request,log:{...lockedLog,status:'Submitted'}});
    assert.equal((await seed.doc('assignments/'+disputed.id).get()).exists,false);
    assert.equal((await seed.doc('workOrders/wo-disputed').get()).exists,true);
    assert.deepEqual((await seed.doc('weeklyLogs/'+lockedLog.id).get()).data()?.items,[]);
    // Direct payout writes cannot bypass the server claim transaction.
    await assert.rejects(setDoc(doc(db,'projectPayouts','new-payout'),{status:'pending'}));
    await seed.doc('projectPayouts/existing-payout').set({status:'pending',amount:50,technicianId:'tech-a'});
    await updateDoc(doc(db,'projectPayouts','existing-payout'),{status:'approved',approvedBy:user.user.uid});
    await assert.rejects(updateDoc(doc(db,'projectPayouts','existing-payout'),{amount:999}));
    await assert.rejects(deleteDoc(doc(db,'projectPayouts','existing-payout')));
    assert.equal((await seed.doc('projectPayouts/existing-payout').get()).data()?.amount,50);
    console.log('PASS atomic payroll dispute and protected payout lineage');

    await seed.doc('inventory/stock-a').set({ id: 'stock-a', status: 'active', name: 'Synthetic cable', quantityOnHand: 10, unitType: 'each' });
    const invoice = { id: 'invoice-race', status: 'sent', sentAt: '2026-12-01', invoiceNumber: 'T-1', lineItems: [{ id: 'line-a', description: 'Synthetic cable', category: 'material', quantity: 3 }] } as any;
    await seed.doc('invoices/invoice-race').set(invoice);
    const selections = [{ itemId: 'stock-a', qty: '3' }];
    const pulls = await Promise.allSettled([pullInvoiceStock(invoice, selections, 'Test'), pullInvoiceStock(invoice, selections, 'Test')]);
    assert.equal(pulls.filter(p => p.status === 'fulfilled').length, 1);
    assert.equal((await seed.doc('inventory/stock-a').get()).data()?.quantityOnHand, 7);
    assert.equal((await seed.collection('inventoryMovements').where('invoiceId', '==', invoice.id).get()).size, 1);
    assert.equal((await seed.doc('invoices/invoice-race').get()).data()?.stockPull.lines.length, 1);
    console.log('PASS concurrent invoice pull 10 → 7, one movement');
    const receipt = { collection: 'expenses', id: 'receipt-race', label: 'Synthetic receipt', amount: 30, vendor: 'Test' } as const;
    await seed.doc('expenses/receipt-race').set({ amount: 30, status: 'Approved' });
    const input = { targetId: 'stock-a', name: '', category: '', unitType: 'each', count: 3, location: '' } as const;
    const received = await Promise.all([receiveStock(receipt, input, 'Test'), receiveStock(receipt, input, 'Test')]);
    assert.equal(received.filter(r => !r.alreadyReceived).length, 1);
    assert.equal((await seed.doc('inventory/stock-a').get()).data()?.quantityOnHand, 10);
    assert.equal((await seed.doc('expenses/receipt-race').get()).data()?.inventoryItemId, 'stock-a');
    const prior = { ...receipt, id: 'legacy' };
    await seed.doc('expenses/legacy').set({ amount: 30, status: 'Approved' });
    await seed.doc('inventoryMovements/legacy-random-id').set({ itemId: 'stock-a', itemName: 'Synthetic cable', receipt: { collection: 'expenses', id: 'legacy' }, reason: 'receipt', change: 3 });
    assert.equal((await receiveStock(prior, input, 'Test')).alreadyReceived, true);
    assert.equal((await seed.doc('inventory/stock-a').get()).data()?.quantityOnHand, 10);
    assert.equal((await seed.doc('expenses/legacy').get()).data()?.inventoryItemId, 'stock-a');
    console.log('PASS receipt concurrent receive + legacy link recovery without duplicate stock');
  } finally { await terminate(db); await deleteAdminApp(admin); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
