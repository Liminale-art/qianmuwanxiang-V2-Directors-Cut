// 系列识别与叠放：哪些书名算一套、哪些不能误合、顺序、手改的系列名，以及切牌的停靠。
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSeries, shelveSeries, seriesFieldValue } from '../features/reader/qianmu-reader-series.js';
import { cardPose, settleTarget } from '../features/reader/qianmu-reader-series-stack.js';

const shelf = list => list.map((item, i) => { const [title, author = '', mode = 'text'] = [].concat(item); return { id: String(i), title, author, mode, addedAt: i }; });
const view = list => { const books = shelf(list); return shelveSeries(books, detectSeries(books)).map(x => x.series ? [x.series.name, ...x.series.books.map(b => b.title)] : x.book.title); };

test('volumes written differently form one series in volume order', () => {
  assert.deepEqual(view(['长河（3）', '长河 第2部', '长河1']), [['长河', '长河1', '长河 第2部', '长河（3）']]);
  assert.deepEqual(view(['山海志（下）', '山海志（上）']), [['山海志', '山海志（上）', '山海志（下）']]);
  assert.deepEqual(view(['群星', '群星III', '群星2：暗林']), [['群星', '群星', '群星2：暗林', '群星III']]);
});

test('named volumes and comic extras join; extras come last and 10 follows 2', () => {
  assert.deepEqual(view(['远歌 北境', '远歌：王冠', '远歌·风暴']), [['远歌', '远歌 北境', '远歌：王冠', '远歌·风暴']]);
  assert.deepEqual(view([['对岸 番外', '', 'comic'], ['对岸 10', '', 'comic'], ['[漫画][对岸]卷01', '', 'comic'], ['对岸 - 卷02', '', 'comic']]),
    [['对岸', '[漫画][对岸]卷01', '对岸 - 卷02', '对岸 10', '对岸 番外']]);
  assert.equal(view(['North Road: The Gate', 'North Road: The Tower'])[0][0], 'North Road');
});

test('unrelated books are never merged', () => {
  const plain = ['1984', '2666', '2001漫游', '2010漫游', '第七天', '十日谈', '人间甲话', '人间乙格', 'The Shadow Lines', 'The Shadow of Sun'];
  assert.deepEqual(view(plain), plain);
  assert.deepEqual(view([['全集 1', '甲某'], ['全集 2', '乙某']]), ['全集 1', '全集 2']);
  assert.deepEqual(view([['某作者：甲书', '某作者'], ['某作者：乙书', '某作者']]), ['某作者：甲书', '某作者：乙书']);
  assert.deepEqual(view([['长河1'], ['长河2', '', 'comic']]), ['长河1', '长河2']);
});

test('a hand-set name wins, later volumes follow it, and an empty one keeps the book apart', () => {
  const books = [{ id: 'a', title: '长河1', series: '大河' }, { id: 'b', title: '长河2' }, { id: 'c', title: '长河3', series: '' }, { id: 'd', title: '别册一本', series: '大河' }];
  assert.deepEqual([...detectSeries(books)].map(([id, at]) => [id, at.name]), [['a', '大河'], ['b', '大河'], ['d', '大河']]);
  assert.equal(seriesFieldValue('长河', books[0], books), undefined);
  assert.equal(seriesFieldValue('', books[0], books), '');
  assert.equal(seriesFieldValue('大河', books[0], books), '大河');
});

test('a release picks the neighbour on a slow drag, follows a flick, and returns from a nudge', () => {
  assert.equal(settleTarget(2, 2.1, 0), 2);
  assert.equal(settleTarget(2, 2.3, 0), 3); assert.equal(settleTarget(2, 1.7, 0), 1);
  assert.equal(settleTarget(2, 2.05, 0.5), 3); assert.equal(settleTarget(2, 1.95, -0.5), 1);
});

test('the pose is continuous, so a drag can turn back anywhere', () => {
  for (let d = -3; d < 3; d += 0.01) {
    const a = cardPose(d), b = cardPose(d + 0.01);
    assert.ok(Math.abs(a.x - b.x) < 0.02 && Math.abs(a.scale - b.scale) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.rotate - b.rotate) < 0.2, `jump at ${d}`);
  }
  const front = cardPose(0);
  assert.deepEqual([front.x, front.y, front.rotate, front.scale], [0, 0, 0, 1]);
});

test('cards behind lean outwards and get smaller and higher with distance, unevenly on the two sides', () => {
  for (const side of [1, -1]) {
    const near = cardPose(side), far = cardPose(2 * side);
    assert.ok(near.rotate * side > 0 && far.rotate * side > near.rotate * side && far.x * side > near.x * side);
    assert.ok(1 > near.scale && near.scale > far.scale && 0 > near.y && near.y > far.y);
  }
  assert.notEqual(cardPose(1).rotate, -cardPose(-1).rotate);
});
