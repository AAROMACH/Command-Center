import test from 'node:test';
import assert from 'node:assert/strict';
import { cents } from './display-money';

test('adds commas and keeps two decimals', () => {
  assert.deepEqual([0, 9.5, 999.99, 1012.94, 1234567.8, -1500].map(cents), ['0.00', '9.50', '999.99', '1,012.94', '1,234,567.80', '-1,500.00']);
});

test('never differs from toFixed by anything but commas', () => {
  for (const n of [1.005, 2.675, 1000.005, 126.225, 252.455, 85312.335]) assert.equal(cents(n).replace(/,/g, ''), n.toFixed(2));
});
