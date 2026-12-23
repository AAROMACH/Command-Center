import { collection, doc, getDocs, increment, query, runTransaction, where } from 'firebase/firestore';
import { db } from './firebase';
import type { Invoice, InvoiceLineItem, InventoryItem, InventoryMovement } from './types';

export const STOCK_TRACKING_FROM = '2026-11-13';
export const OUT_STATUSES: Invoice['status'][] = ['sent', 'partial', 'overdue', 'paid'];
export const isMaterialLine = (l: InvoiceLineItem) => l.category !== 'labor';
const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined));

/** Invoice marker, inventory changes and append-only history commit together.
 * A second submission is a harmless conflict, including "nothing from stock". */
export async function pullInvoiceStock(invoice: Invoice, picks: { itemId: string; qty: string }[], actorName: string) {
  const invoiceRef = doc(db, 'invoices', invoice.id);
  const lines = invoice.lineItems.filter(isMaterialLine);
  const now = new Date().toISOString();
  return runTransaction(db, async tx => {
    const snap = await tx.get(invoiceRef);
    if (!snap.exists()) throw new Error('Invoice no longer exists.');
    const live = snap.data() as Invoice;
    if (live.stockPull) throw new Error('This invoice was already pulled from stock. Refresh the list.');
    if (!OUT_STATUSES.includes(live.status) || (live.sentAt || live.issueDate || '') < STOCK_TRACKING_FROM ||
        JSON.stringify(live.lineItems || []) !== JSON.stringify(invoice.lineItems || [])) {
      throw new Error('Invoice materials or eligibility changed. Refresh and review the invoice.');
    }
    const selections = lines.flatMap((line, i) => {
      const pick = picks[i];
      if (!pick || pick.itemId === '__none__') return [];
      const quantity = Number(pick.qty);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Enter a positive stock quantity or select Not from stock.');
      return [{ line, itemId: pick.itemId, quantity }];
    });
    const stock = new Map<string, InventoryItem>();
    for (const id of new Set(selections.map(s => s.itemId))) {
      const item = await tx.get(doc(db, 'inventory', id));
      if (!item.exists() || item.data().status !== 'active') throw new Error('Selected inventory is no longer available. Refresh the list.');
      stock.set(id, { ...item.data(), id } as InventoryItem);
    }
    const pulled: { itemId: string; itemName: string; qty: number }[] = [];
    const totals = new Map<string, { quantity: number; priceBookId?: string }>();
    for (const { line, itemId, quantity } of selections) {
      const item = stock.get(itemId)!;
      pulled.push({ itemId, itemName: item.name, qty: quantity });
      const total = totals.get(itemId) || { quantity: 0 };
      total.quantity += quantity;
      if (line.itemRef?.startsWith('mat:')) total.priceBookId = line.itemRef.slice(4);
      totals.set(itemId, total);
      tx.set(doc(collection(db, 'inventoryMovements')), {
        itemId, itemName: item.name, change: -quantity, reason: 'used',
        note: `Invoice ${live.invoiceNumber}${live.clientName ? ` · ${live.clientName}` : ''} · ${line.description}`,
        byName: actorName, createdAt: now, invoiceId: invoice.id,
      });
    }
    for (const [id, total] of totals) {
      tx.update(doc(db, 'inventory', id), clean({ quantityOnHand: increment(-total.quantity), updatedAt: now, priceBookId: total.priceBookId }));
    }
    tx.update(invoiceRef, { stockPull: { at: now, by: actorName, lines: pulled } });
    return pulled;
  });
}

type Receipt = { collection: 'reimbursements' | 'expenses'; id: string; label: string; vendor: string; amount: number };
type StockInput = { targetId?: string; name: string; category: string; unitType: InventoryItem['unitType']; count: number; location: string };

/** Link the original receipt and stock transaction atomically. If a legacy
 * stock movement already exists without a link, restore only the link. */
export async function receiveStock(receipt: Receipt, input: StockInput, actorName: string) {
  if (!Number.isFinite(input.count) || input.count <= 0) throw new Error('Enter a positive quantity.');
  const receiptRef = doc(db, receipt.collection, receipt.id);
  const movementRef = doc(db, 'inventoryMovements', `receipt-${receipt.collection}-${receipt.id}`);
  const target = input.targetId ? doc(db, 'inventory', input.targetId) : doc(collection(db, 'inventory'));
  // Older releases generated random movement IDs. Recover their unlinked
  // receipts by looking up the recorded source before any stock write.
  const legacy = (await getDocs(query(collection(db, 'inventoryMovements'), where('receipt.id', '==', receipt.id)))).docs
    .filter(s => s.id !== movementRef.id && s.data().receipt?.collection === receipt.collection);
  const now = new Date().toISOString();
  return runTransaction(db, async tx => {
    const source = await tx.get(receiptRef);
    if (!source.exists()) throw new Error('Receipt not found.');
    const record = source.data();
    if (record.assetId) throw new Error('This receipt is already linked to an asset.');
    if (record.inventoryItemId) return { itemName: String(record.inventoryItemName || record.inventoryItemId), alreadyReceived: true };
    const movement = await tx.get(movementRef);
    if (legacy.length > 1 || (legacy.length && movement.exists())) throw new Error('Several movements already reference this receipt. Reconcile the duplicate history before linking.');
    const previous = movement.exists() ? movement : legacy.length ? await tx.get(legacy[0].ref) : null;
    if (previous?.exists()) {
      const saved = previous.data() as InventoryMovement;
      const item = await tx.get(doc(db, 'inventory', saved.itemId));
      if (!item.exists()) throw new Error('Previously received stock item is missing. Review inventory history.');
      tx.update(receiptRef, { inventoryItemId: saved.itemId, inventoryItemName: saved.itemName });
      return { itemName: saved.itemName, alreadyReceived: true };
    }
    if (Number(record.amount || 0) !== Number(receipt.amount || 0)) throw new Error('Receipt amount changed. Refresh and review before receiving.');
    const existing = input.targetId ? await tx.get(target) : null;
    if (existing && (!existing.exists() || existing.data()?.status !== 'active')) throw new Error('Inventory item no longer available.');
    const itemName = existing?.data()?.name || input.name.trim();
    if (!itemName) throw new Error('Name the item.');
    const unitCost = receipt.amount ? Math.round((receipt.amount / input.count) * 100) / 100 : undefined;
    if (existing) {
      tx.update(target, clean({ quantityOnHand: increment(input.count), unitCost, vendor: existing.data()?.vendor || receipt.vendor || undefined, updatedAt: now }));
    } else {
      tx.set(target, clean({ name: itemName, category: input.category || undefined, unitType: input.unitType, quantityOnHand: input.count,
        unitCost, vendor: receipt.vendor || undefined, location: input.location.trim() || undefined, status: 'active', createdAt: now, updatedAt: now }));
    }
    tx.set(movementRef, clean({ itemId: target.id, itemName, change: input.count, reason: 'receipt', cost: receipt.amount || undefined,
      note: receipt.label, receipt: { collection: receipt.collection, id: receipt.id }, byName: actorName, createdAt: now }));
    tx.update(receiptRef, { inventoryItemId: target.id, inventoryItemName: itemName });
    return { itemName, alreadyReceived: false };
  });
}
