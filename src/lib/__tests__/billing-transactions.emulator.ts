/*
 * Run only against isolated demo Firestore/Auth emulators, never live data:
 * FIRESTORE_EMULATOR_HOST=127.0.0.1:8187 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9197
 * NEXT_PUBLIC_FIREBASE_API_KEY=demo-only NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-cc-billing
 * NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=localhost NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-cc-billing.appspot.com
 * node --import <tsx loader> --test src/lib/__tests__/billing-transactions.emulator.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { connectFirestoreEmulator, terminate } from 'firebase/firestore';
import { connectAuthEmulator, signInWithEmailAndPassword } from 'firebase/auth';
import type { Material, Project, Quote } from '../types';
const projectId = 'demo-cc-billing';
test('transaction race: one project, both parts, one invoice, audit-safe balance', async () => {
  assert.equal(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, projectId);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
  const { db, auth } = await import('../firebase');
  const { addProjectPart, createProjectFromQuote, createProjectInvoice } = await import('../project-billing');
  const { DEFAULT_PRICING } = await import('../billing');
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':');
  connectFirestoreEmulator(db, host, Number(port));
  connectAuthEmulator(auth, 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST, { disableWarnings: true });
  const admin = initializeApp({ projectId }, 'billing-fixture');
  const fs = getFirestore(admin);
  try {
    const user = await getAdminAuth(admin).createUser({ email: 'demo@demo.invalid', password: 'demo-password' });
    await fs.doc('users/' + user.uid).set({ roles: ['super_admin'], role: 'super_admin' });
    await signInWithEmailAndPassword(auth, 'demo@demo.invalid', 'demo-password');
    const q = {
      id: 'quo-demo', quoteNumber: 'Q-1', title: 'Demo', customerName: 'Demo', status: 'approved',
      lineItems: [{ id: 'labor', name: 'Labor', quantity: 1, category: 'labor', unitPrice: 1000, total: 1000 }],
      total: 900, planDiscount: { planId: 'demo', planName: 'Demo', laborPct: 10, materialsPct: 0 },
      optionalChoices: [{ title: 'Add-on', options: [{ id: 'extra', label: 'Extra', selected: true, priceAdjustment: 150 }] }],
      depositInvoiceId: 'inv-deposit-demo', depositAmount: 300, depositInvoiceNumber: 'DEP-1',
      leadId: 'lead-demo', updatedAt: '2026-12-23T00:00:00Z',
    } as unknown as Quote;
    await fs.doc('quotes/' + q.id).set(q);
    await fs.doc('leads/lead-demo').set({ id: 'lead-demo', stage: 'won' });
    const ids = await Promise.all([createProjectFromQuote(q, user.uid), createProjectFromQuote(q, user.uid)]);
    assert.equal(ids[0], ids[1]);
    assert.equal((await fs.collection('projects').get()).size, 1);
    const p = (await fs.doc('projects/' + ids[0]).get()).data() as Project;
    assert.equal(p.projectBudget, 1050);
    assert.equal((await fs.doc('leads/lead-demo').get()).data()?.projectId, p.id);
    const mat = { id: 'mat-demo', name: 'Demo material', standardCost: 10, billablePrice: 50, taxable: false, unitType: 'each' } as Material;
    await Promise.all([addProjectPart(p, mat, 1, user.uid, DEFAULT_PRICING), addProjectPart(p, mat, 2, user.uid, DEFAULT_PRICING)]);
    assert.equal((await fs.doc('projectBilling/' + p.id).get()).data()?.addedParts.length, 2);
    assert.equal((await fs.doc('quotes/' + q.id).get()).data()?.lineItems.length, 3);
    assert.equal((await fs.doc('projects/' + p.id).get()).data()?.projectBudget, 1200);
    const invoiceIds = await Promise.all([createProjectInvoice(p, DEFAULT_PRICING), createProjectInvoice(p, DEFAULT_PRICING)]);
    assert.equal(invoiceIds[0], invoiceIds[1]);
    assert.equal((await fs.collection('invoices').get()).size, 1);
    assert.equal((await fs.doc('invoices/' + invoiceIds[0]).get()).data()?.total, 900);
    assert.equal((await fs.doc('quotes/' + q.id).get()).data()?.convertedToInvoiceId, invoiceIds[0]);
    await assert.rejects(addProjectPart(p, mat, 1, user.uid, DEFAULT_PRICING), /already invoiced/);
  } finally {
    await auth.signOut();
    await terminate(db);
    await deleteApp(admin);
  }
});
