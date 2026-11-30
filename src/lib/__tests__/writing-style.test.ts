import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampResult, buildInstructions, TITLE_MAX,
} from '../writing-style';

test('a title is trimmed to the house maximum', () => {
  const r = clampResult({ title: 'x'.repeat(200), scope: null, changes: [], questions: [] });
  assert.equal(r.title!.length, TITLE_MAX);
});

test('wrapping quotes and trailing periods are stripped from titles', () => {
  assert.equal(
    clampResult({ title: '"Camera installation — Warren DC."' }).title,
    'Camera installation — Warren DC',
  );
});

test('empty or whitespace fields become null, not empty strings', () => {
  const r = clampResult({ title: '   ', scope: '\n\n' });
  assert.equal(r.title, null);
  assert.equal(r.scope, null);
});

test('non-string junk from the model is discarded rather than rendered', () => {
  const r = clampResult({ title: 42, scope: { a: 1 }, changes: 'nope', questions: [1, 2] });
  assert.equal(r.title, null);
  assert.equal(r.scope, null);
  assert.deepEqual(r.changes, []);
  assert.deepEqual(r.questions, []);
});

test('questions are capped at five and changes at eight', () => {
  const r = clampResult({
    changes: Array.from({ length: 30 }, (_, i) => `change ${i}`),
    questions: Array.from({ length: 30 }, (_, i) => `question ${i}`),
  });
  assert.equal(r.changes.length, 8);
  assert.equal(r.questions.length, 5);
});

test('a completely malformed response still yields a usable shape', () => {
  for (const junk of [null, undefined, 'string', 7, []]) {
    const r = clampResult(junk);
    assert.equal(r.title, null);
    assert.equal(r.scope, null);
    assert.ok(Array.isArray(r.changes));
    assert.ok(Array.isArray(r.questions));
  }
});

test('the do-not-invent rule is present in the instructions for both kinds', () => {
  for (const kind of ['assignment', 'project'] as const) {
    const i = buildInstructions(kind);
    assert.match(i, /DO NOT INVENT/);
    assert.match(i, /Never add a count/);
  }
});

test('a company override is appended and marked as winning over the defaults', () => {
  const i = buildInstructions('project', 'Always say "low-voltage", never "lowvoltage".');
  assert.match(i, /COMPANY OVERRIDES/);
  assert.match(i, /these win over the rules above/);
  assert.match(i, /never "lowvoltage"/);
});

test('an absent override adds no overrides block', () => {
  assert.ok(!buildInstructions('assignment').includes('COMPANY OVERRIDES'));
});
