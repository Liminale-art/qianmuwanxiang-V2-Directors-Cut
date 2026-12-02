// 重新导入的对位（S6，方案 6.2）：插入、删除、重复段落、对不上的区间一律取保守的后位、切片水位不会提前；
// 笔记按原文校验与就近搜索、记忆切片与阶段的换算、Worker 查询结果与直接对位一致、同名书、补正文的比例换算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { alignProjections, alignQueries, normalizeForAlign, contentOverlap } from '../features/reader/qianmu-reader-reanchor.js';
import { reanchorNotes, reanchorChatRecord, reanchorQueries, alignerFromQueries, findSameNameBook, scaleAligner, searchNear, recordImageNumbers, metaReadPos } from '../features/reader/qianmu-reader-reimport.js';
import { createProjection } from '../features/reader/qianmu-reader-model.js';

const para = i => `第${i}段：这里是用于对位测试的中性占位文字，编号${i}，附带一些数字${i * 7}与标点。`;
const paras = (from, to) => Array.from({ length: to - from }, (_, k) => para(from + k));
const book = list => list.join('\n');

test('identical text maps every position to itself', () => {
  const text = book(paras(0, 50));
  const al = alignProjections(text, text);
  for (const p of [0, 1, 100, 777, text.length - 1, text.length]) assert.equal(al.map(p), p);
  assert.equal(al.overlap, 1);
});

test('whitespace, NFKC and image placeholders do not break alignment', () => {
  const old = book(paras(0, 30));
  const next = book(paras(0, 30).map((p, i) => (i === 10 ? `⟦img:3⟧\n${p.replace('，', ' ，')}` : p))).normalize('NFKC').replace(/1/g, '１');
  const al = alignProjections(old, next);
  const at = old.indexOf(para(20));
  assert.equal(next.slice(al.map(at), al.map(at) + 10).normalize('NFKC'), para(20).slice(0, 10).normalize('NFKC').replace(/1/g, '1'));
  assert.equal(normalizeForAlign('〔图：示意〕 Ａ ⟦img:1⟧b').text, 'Ab');
});

test('insertion in the new text: positions after it shift by the inserted length', () => {
  const old = book(paras(0, 40));
  const inserted = '这是一段新加的序言，只在新版里有。'.repeat(5);
  const next = book([...paras(0, 20), inserted, ...paras(20, 40)]);
  const al = alignProjections(old, next);
  const p = old.indexOf(para(30)) + 3;
  assert.equal(al.map(p), next.indexOf(para(30)) + 3);
  assert.equal(al.map(5), 5);
});

test('deletion: positions inside the deleted part do not map; before/after snap to the neighbours', () => {
  const old = book(paras(0, 40));
  const next = book([...paras(0, 15), ...paras(25, 40)]);
  const al = alignProjections(old, next);
  const inside = old.indexOf(para(20)) + 5;
  assert.equal(al.map(inside), null);
  // 空隙两边共有的字（如「第」）可能归到前一段，所以前位、后位都落在下一段开头前后一两个字之内
  const seam = next.indexOf(para(25));
  assert.ok(Math.abs(al.after(inside) - seam) <= 2, 'after snaps to where the next matching text starts');
  assert.ok(al.before(inside) <= seam + 2, 'before never goes past the next matching text');
  assert.ok(al.before(inside) <= al.after(inside));
  assert.equal(al.map(old.indexOf(para(30))), next.indexOf(para(30)));
});

test('duplicate paragraphs are not used as anchors, but the unique context around them still maps them in order', () => {
  const dup = '重复出现的一句话，前后两处完全相同，不能拿来当锚点。';
  const old = book([...paras(0, 10), dup, ...paras(10, 20), dup, ...paras(20, 30)]);
  const next = book([...paras(0, 10), dup, '新版在这里多了一句。', ...paras(10, 20), dup, ...paras(20, 30)]);
  const al = alignProjections(old, next);
  const first = old.indexOf(dup), second = old.lastIndexOf(dup);
  assert.equal(al.map(first + 2), next.indexOf(dup) + 2);
  assert.equal(al.map(second + 2), next.lastIndexOf(dup) + 2);
});

test('an unalignable range (very different lengths) never maps; slices take the later anchor', () => {
  const old = book([...paras(0, 10), '旧版里很短的一段。', ...paras(10, 20)]);
  const next = book([...paras(0, 10), '新版把这里改写得很长很长，完全不同。'.repeat(20), ...paras(10, 20)]);
  const al = alignProjections(old, next);
  const inside = old.indexOf('旧版里很短') + 3;
  assert.equal(al.map(inside), null);
  const nextStart = next.indexOf(para(10));
  assert.ok(al.after(inside) >= nextStart - 2, 'conservative: the later anchor is at or after the rewritten range');
  const { record, memories, snapped } = reanchorChatRecord({ slices: [{ id: 's', src: 'text', summary: '一条落在改写区间里的记忆', coveredFrom: inside - 2, coveredTo: inside, provenance: { source: 'book', readTo: inside, charFrom: inside - 2, charTo: inside } }] }, al);
  assert.equal(memories, 1);
  assert.equal(snapped.length, 1);
  assert.ok(record.slices[0].provenance.readTo >= nextStart - 2);
  assert.ok(record.slices[0].coveredTo >= nextStart - 2);
});

test('slice watermark never moves earlier relative to the text it covered', () => {
  const old = book(paras(0, 60));
  const next = book([...paras(0, 5), '插入的一段。'.repeat(10), ...paras(5, 30), ...paras(35, 60)]);
  const al = alignProjections(old, next);
  for (let i = 1; i < 60; i += 3) {
    const readTo = old.indexOf(para(i)) + 4;
    const { record } = reanchorChatRecord({ slices: [{ id: `s${i}`, src: 'dialog', coveredFrom: 0, coveredTo: 3, provenance: { source: 'dialog', readTo } }] }, al);
    const converted = record.slices[0].provenance.readTo;
    const where = next.indexOf(para(i));
    if (where >= 0) assert.ok(converted >= where + 4, `watermark of paragraph ${i} stays at or after the same text`);
    assert.equal(record.slices[0].coveredTo, 3, 'dialog indices are not character positions');
  }
});

test('readBoundary (the reader own position) snaps to the earlier anchor; stages are converted like slices', () => {
  const old = book([...paras(0, 10), '只在旧版里有的段落。'.repeat(6), ...paras(10, 20)]);
  const next = book([...paras(0, 10), ...paras(10, 20)]);
  const al = alignProjections(old, next);
  const inside = old.indexOf('只在旧版') + 10;
  const { record } = reanchorChatRecord({ readBoundary: { readTo: inside, totalChars: old.length }, stages: [{ id: 'g', stage: true, src: 'text', coveredFrom: 0, coveredTo: inside, provenance: { source: 'book', readTo: inside, charFrom: 0, charTo: inside } }] }, al, { newTotal: next.length });
  assert.ok(record.readBoundary.readTo <= next.indexOf(para(10)));
  assert.equal(record.readBoundary.totalChars, next.length);
  assert.ok(record.stages[0].provenance.readTo >= record.readBoundary.readTo);
});

test('notes: exact map with text check; otherwise searched near the estimate; otherwise unplaced', () => {
  const oldCh = [{ title: '一', content: book(paras(0, 20)) }, { title: '二', content: book(paras(20, 40)) }];
  const newCh = [{ title: '一', content: book([...paras(0, 20)]) }, { title: '二', content: book(['新增的开头。'.repeat(3), ...paras(20, 40)]) }];
  const oldP = createProjection(oldCh), newP = createProjection(newCh);
  const oldText = oldP.slice(0, oldP.total), newText = newP.slice(0, newP.total);
  const al = alignProjections(oldText, newText);
  const target = para(30), at = oldText.indexOf(target);
  const gone = '这句话两边都没有。';
  const notes = [
    { id: 'h1', kind: 'highlight', from: at, to: at + target.length, ch: 1, text: target },
    { id: 'h2', kind: 'highlight', from: 3, to: 9, ch: 0, text: gone },
    { id: 'b1', kind: 'bookmark', from: oldP.starts[1], ch: 1, text: '二' },
  ];
  const out = reanchorNotes(notes, al, { oldProjection: oldP, newProjection: newP });
  const h1 = out.notes.find(n => n.id === 'h1');
  assert.equal(newText.slice(h1.from, h1.to), target);
  assert.equal(h1.ch, 1);
  assert.equal(out.notes.find(n => n.id === 'h2').from, null);
  assert.equal(out.unmatched.length, 1);
  assert.equal(out.notes.find(n => n.id === 'b1').from, newP.starts[1]);
  assert.equal(out.highlights, 2);
  assert.equal(out.bookmarks, 1);
  assert.deepEqual(searchNear(newP, target, newText.indexOf(target)), { from: newText.indexOf(target), to: newText.indexOf(target) + target.length });
});

test('worker query results give the same answers as direct alignment', () => {
  const oldCh = [{ title: 'A', content: book(paras(0, 30)) }];
  const old = oldCh[0].content, next = book([...paras(0, 12), '多出的一段。'.repeat(4), ...paras(14, 30)]);
  const oldP = createProjection(oldCh);
  const notes = [{ id: 'n', kind: 'highlight', from: old.indexOf(para(20)), to: old.indexOf(para(20)) + 8, text: para(20).slice(0, 8) }];
  const chats = [{ key: 'k', record: { slices: [{ src: 'text', coveredFrom: 10, coveredTo: old.indexOf(para(13)), provenance: { source: 'book', readTo: old.indexOf(para(13)), charFrom: 10, charTo: old.indexOf(para(13)) } }] } }];
  const queries = reanchorQueries({ notes, chats, readPos: 50, linkReadTo: 60, oldProjection: oldP });
  const viaWorker = alignerFromQueries(queries, alignQueries(old, next, queries));
  const direct = alignProjections(old, next);
  for (const q of queries) {
    if (q.end) assert.equal(viaWorker.mapEnd(q.p), direct.mapEnd(q.p));
    else { assert.equal(viaWorker.map(q.p), direct.map(q.p)); assert.equal(viaWorker.before(q.p), direct.before(q.p)); assert.equal(viaWorker.after(q.p), direct.after(q.p)); }
  }
  assert.throws(() => viaWorker.map(123456), /not aligned/);
});

test('content overlap: 24 samples of 40 chars; unrelated text falls below 60%', () => {
  const a = normalizeForAlign(book(paras(0, 40))).text;
  assert.equal(contentOverlap(a, a), 1);
  assert.ok(contentOverlap(a, normalizeForAlign(book(paras(100, 140))).text) < 0.6);
});

test('same-name lookup only matches old-format text books; refill scaling rounds up', () => {
  const books = [{ id: 'a', title: '占位 书名', author: '甲', fmt: 1 }, { id: 'b', title: '占位书名', author: '甲', fmt: 2 }, { id: 'c', title: '另一本', author: '', mode: 'comic' }];
  assert.equal(findSameNameBook(books, '占位书名！', '甲')?.id, 'a');
  assert.equal(findSameNameBook(books, '占位书名', '')?.id, 'a');
  assert.equal(findSameNameBook(books, '占位书名', '乙'), null);
  assert.equal(findSameNameBook(books, '另一本', ''), null);
  const s = scaleAligner(1000, 1500);
  assert.equal(s.map(333), 500);
  assert.equal(s.after(1), 2);
  assert.equal(s.map(2000), 1500);
  assert.deepEqual(recordImageNumbers({ chapters: [{ content: 'a⟦img:3⟧b⟦img:1⟧' }], images: { 7: {} } }), [1, 3, 7]);
  const p = createProjection([{ title: '', content: 'x'.repeat(100) }, { title: '', content: 'y'.repeat(50) }]);
  assert.equal(metaReadPos({ lastChapterIndex: 1, lastOffset: 20 }, p), 120);
  assert.equal(metaReadPos({ lastChapterIndex: 1, lastScrollRatio: 0.5 }, p), 100, 'an old ratio is not read any more: the chapter start');
});
