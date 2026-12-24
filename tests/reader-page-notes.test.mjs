import test from 'node:test';
import assert from 'node:assert/strict';
import { noteMode, planPage } from '../features/reader/qianmu-reader-page-notes.js';

const opts = { size: () => 40, overhead: 20, extent: 600 };
const ref = (key, start) => ({ key, start, end: start + 24 });

test('note placement setting: the old checkbox value means the chapter end', () => {
  assert.deepEqual([false, true, '', 'end', 'page', 'junk', undefined].map(noteMode), ['', 'end', '', 'end', 'page', '', '']);
});

test('every note that fits goes to the foot of its own page, once per note', () => {
  assert.deepEqual(planPage([ref('a', 50), ref('b', 300)], opts), { reserve: 100, keys: ['a', 'b'], taken: 2 });
  assert.deepEqual(planPage([ref('a', 50), ref('a', 300)], opts), { reserve: 60, keys: ['a'], taken: 2 });
});

test('a marker too low for its note moves to the next page together with its line', () => {
  const plan = planPage([ref('a', 50), ref('b', 560)], opts);
  assert.deepEqual(plan, { reserve: 60, keys: ['a'], taken: 1 }, 'the room kept for the first note already pushes that line off');
  assert.deepEqual(planPage([ref('b', 560)], opts), { reserve: 40, keys: [], taken: 0 });
});

test('a marker that was already pushed once is not pushed again', () => {
  const tall = { ...opts, size: () => 590 };
  assert.equal(planPage([ref('a', 100)], tall).taken, 0);
  assert.deepEqual(planPage([ref('a', 100)], { ...tall, pushed: () => true }), { reserve: 0, keys: [], taken: 1 });
});
