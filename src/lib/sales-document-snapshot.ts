'use client';

import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { onSharedSnapshot } from './shared-snapshot';

export function onSalesDocumentSnapshot(
  name: 'quotes' | 'siteSurveys' | 'invoices',
  owner: string | undefined,
  next: Parameters<typeof onSharedSnapshot>[1],
  error?: Parameters<typeof onSharedSnapshot>[2],
) {
  return owner
    ? onSnapshot(query(collection(db, name), where('createdBy', '==', owner)), next, error)
    : onSharedSnapshot(name, next, error);
}
