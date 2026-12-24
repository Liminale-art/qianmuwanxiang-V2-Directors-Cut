// 多本导入：排序、去重、上限、逐本排队、停止与汇总。
import test from 'node:test';
import assert from 'node:assert/strict';
import { planImportBatch, runImportBatch, importBatchSummary, batchSizeText, IMPORT_BATCH_LIMIT } from '../features/reader/qianmu-reader-import-batch.js';

const file = (name, size = 10) => ({ name, size, lastModified: 1 });
const pause = async () => {};

test('files are ordered by the numbers in their names, repeats dropped, unsupported counted', () => {
  const plan = planImportBatch([file('占位 10.epub'), file('占位 2.epub'), file('占位 2.epub'), file('图.png'), file('占位 1.cbz')]);
  assert.deepEqual(plan.files.map(f => f.name), ['占位 1.cbz', '占位 2.epub', '占位 10.epub']);
  assert.deepEqual([plan.unsupported, plan.over, plan.bytes], [1, 0, 30]);
});

test('anything past the limit is reported, not silently dropped', () => {
  const plan = planImportBatch(Array.from({ length: IMPORT_BATCH_LIMIT + 3 }, (_, i) => file(`${i}.txt`)));
  assert.equal(plan.files.length, IMPORT_BATCH_LIMIT); assert.equal(plan.over, 3);
});

test('books are imported strictly one at a time and one failure does not stop the rest', async () => {
  let running = 0, peak = 0; const steps = [];
  const result = await runImportBatch(['a', 'b', 'c', 'd'].map(n => file(`${n}.txt`)), {}, { pause, onStep: s => steps.push([s.at, s.total, s.name]), importOne: async f => {
    peak = Math.max(peak, ++running); await new Promise(r => setTimeout(r, 1)); running--;
    if (f.name === 'b.txt') throw new Error('EPUB_BAD_ZIP');
    return f.name === 'c.txt' ? 'duplicate' : 'done';
  } });
  assert.equal(peak, 1);
  assert.deepEqual(steps, [[0, 4, 'a.txt'], [1, 4, 'b.txt'], [2, 4, 'c.txt'], [3, 4, 'd.txt']]);
  assert.deepEqual([result.done, result.duplicate, result.left, result.failed.map(f => f.name)], [2, 1, 0, ['b.txt']]);
  assert.deepEqual(importBatchSummary(result), { text: '已导入 2 本，1 本已在书架上，1 本失败：《b.txt》。', level: 'warning' });
});

test('stopping or a changed account finishes the current book and starts no other', async () => {
  const files = ['a', 'b', 'c'].map(n => file(`${n}.txt`)), state = {};
  const stopped = await runImportBatch(files, state, { pause, importOne: async () => { state.stopped = true; } });
  assert.deepEqual([stopped.done, stopped.left], [1, 2]);
  let current = true;
  const stale = await runImportBatch(files, {}, { pause, isCurrent: () => current, importOne: async () => { current = false; } });
  assert.deepEqual([stale.done, stale.left], [1, 2]);
  assert.equal(importBatchSummary(stopped).text, '已导入 1 本，2 本未导入。');
});

test('sizes read naturally', () => { assert.deepEqual([500, 2048, 1572864, 209715200].map(batchSizeText), ['1 KB', '2 KB', '1.5 MB', '200 MB']); });

test('a parser file that no longer exists after an update asks for a refresh instead of blaming the book', () => {
  const error = new TypeError('Failed to fetch dynamically imported module: http://x/chunk.js');
  assert.equal(importBatchSummary({ done: 1, duplicate: 0, left: 0, failed: [{ name: 'a.mobi', error }] }).text, '已导入 1 本，1 本失败：《a.mobi》。解析组件没有载入，请刷新页面后再导入。');
});
