import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workMonths } from './monthly-policy.js';
test('starts the current month on the third, and catches up missed runs', () => {
  assert.deepEqual(workMonths({}, { year: '2026', month: '12', day: '02' }), []);
  assert.deepEqual(workMonths({}, { year: '2026', month: '12', day: '03' }), ['2026-12']);
  assert.deepEqual(workMonths({}, { year: '2026', month: '12', day: '04' }), ['2026-12']);
});
test('continues pending requests across month boundaries, without reopening completed months', () => {
  assert.deepEqual(workMonths({ '2026-11': { phase: 'requested' } }, { year: '2026', month: '12', day: '01' }), ['2026-11']);
  assert.deepEqual(workMonths({ '2026-12': { phase: 'sent' } }, { year: '2026', month: '12', day: '03' }), []);
  assert.deepEqual(workMonths({ '2026-12': { phase: 'requesting' } }, { year: '2026', month: '12', day: '04' }), ['2026-12']);
});
