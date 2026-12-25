import test from 'node:test';
import assert from 'node:assert/strict';
import { askConfirm, askFromMessage, askText, registerAskHost } from './ask';

test('a question becomes a title, an explanation and a named button', () => {
  const a = askFromMessage(`Delete invoice 42? This can't be undone. The project can be invoiced again.`);
  assert.equal(a.title, 'Delete invoice 42?');
  assert.equal(a.description, `This can't be undone. The project can be invoiced again.`);
  assert.equal(a.confirmLabel, 'Delete');
  assert.equal(a.destructive, true);
});

test('a non-destructive question reads Continue; options win', () => {
  const a = askFromMessage('Move this onto its own invoice?');
  assert.deepEqual([a.confirmLabel, a.destructive, a.description], ['Continue', false, undefined]);
  const b = askFromMessage('$50 goes in the bank as owed.', { title: 'Record as not paid?', confirmLabel: 'Record' });
  assert.deepEqual([b.title, b.description, b.confirmLabel], ['Record as not paid?', '$50 goes in the bank as owed.', 'Record']);
});

test('nothing is agreed to when no dialog can be shown, or on cancel', async () => {
  assert.equal(await askConfirm('Delete it?'), false);
  const off = registerAskHost(p => p.resolve(null));
  assert.equal(await askConfirm('Delete it?'), false);
  assert.equal(await askText('Why?', { label: 'Reason' }), null);
  off();
});

test('agreeing resolves true, and an empty note is still an answer', async () => {
  const off = registerAskHost(p => p.resolve(''));
  assert.equal(await askConfirm('Delete it?'), true);
  assert.equal(await askText('Why?', { label: 'Reason' }), '');
  off();
});
