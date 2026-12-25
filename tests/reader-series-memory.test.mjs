import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCoreadLastInjectionView } from '../features/reader/qianmu-reader-center-view.js';
import { earlierVolumes, pickSeriesMemories, seriesSections } from '../features/reader/qianmu-reader-series-memory.js';

const book = (summary, charTo, extra = {}) => ({ summary, provenance: { source: 'book', charTo }, ...extra }), talk = (summary) => ({ summary, provenance: { source: 'dialog' } });
const names = (items) => items.map((x) => x.slice.summary);

test('only volumes that clearly come earlier count, nearest first', () => {
  const books = ['群山1', '群山2', '群山2', '群山3', '群山 番外', '远海1'].map((title, i) => ({ id: String(i), title }));
  assert.deepEqual(earlierVolumes(books, '3').map((v) => v.id).sort(), ['0', '1', '2']); assert.equal(earlierVolumes(books, '3').at(-1).id, '0');
  assert.deepEqual(earlierVolumes(books, '1').map((v) => v.id), ['0'], 'another copy of the same volume is not an earlier one'); assert.deepEqual(earlierVolumes(books, '0'), []);
  assert.equal(earlierVolumes(books, '4').length, 4); assert.deepEqual(earlierVolumes(books, '5'), []); assert.deepEqual(earlierVolumes(null, 'x'), []);
  assert.deepEqual(earlierVolumes([{ id: 'a', title: '群山 上册' }, { id: 'b', title: '群山 下册' }], 'b').map((v) => v.id), ['a']);
  assert.deepEqual(earlierVolumes([{ id: 'a', title: '群山1' }, { id: 'b', title: '群山2', series: '' }], 'b'), [], 'a book kept on its own has no earlier volumes');
});

test('stage summaries stand for a volume; without them its ending does; topic matches come on top', () => {
  const near = { title: '三', pool: [book('三1', 1), book('三3', 3), book('三2', 2), talk('三谈')] }, staged = { title: '二', pool: [book('二阶', 5, { stage: true }), book('二细', 9)] }, far = { title: '一', pool: [book('一1', 1), book('一2', 2)] };
  assert.deepEqual(names(pickSeriesMemories([near, staged, far])), ['一2', '二阶', '三2', '三3']);
  let asked; const items = pickSeriesMemories([near, staged, far], (pool, n) => { asked = [pool.map((s) => s.summary), n]; return [near.pool[3], far.pool[0]]; });
  assert.deepEqual(asked, [['三1', '三谈', '二细', '一1'], 2]); assert.deepEqual(names(items).slice(0, 2), ['一1', '一2']);
  const [read, said] = seriesSections(items); assert.match(read, /1\. 〔《一》〕一1\n2\. 〔《一》〕一2\n3\. 〔《二》〕二阶/); assert.match(said, /1\. 〔《三》〕三谈$/);
  assert.equal(pickSeriesMemories(Array.from({ length: 6 }, (_, i) => ({ title: String(i), pool: [book('x', 1), book('y', 2)] }))).length, 4);
  assert.deepEqual(pickSeriesMemories([null, { title: '空', pool: [] }]), []); assert.deepEqual(seriesSections([]), []);
});

test('the injection page never says nothing was carried when earlier volumes were', () => {
  const view = (flow) => renderCoreadLastInjectionView({ last: { at: 1, flow }, injected: [], targetClass: '' }, {}, String);
  assert.match(view({ series: 3 }), /前几卷的记忆 3 条[\s\S]*这一轮没有带本书的记忆/); assert.match(view({}), /这一轮没有带记忆/);
});
