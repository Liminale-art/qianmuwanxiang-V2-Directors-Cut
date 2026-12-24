import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjection } from '../features/reader/qianmu-reader-model.js';
import { trackReading, readSpansOf, clipRanges, chapterRange, defaultChapterRange, knowsWholeBook, wholeBookContext, companionScopeRule, assistantScopeRule, renderKnowsRow } from '../features/reader/qianmu-reader-scope.js';
import { buildCoreadSummaryPrompt, normalizeCoreadSummaryPrompts, coreadUncoveredTextRanges } from '../qianmu-reader.js';
import { buildComicVisionPrompt, normalizeComicRecord } from '../features/reader/qianmu-reader-comic.js';
import { moveCoreadPrompt } from '../features/reader/qianmu-reader-prompts-view.js';

test('reading on joins screens into one span; a jump opens a second span and still moves the furthest place', () => {
  const meta = {};
  for (let at = 0; at < 6000; at += 600) trackReading(meta, at, at + 600);
  assert.deepEqual(readSpansOf(meta), [[0, 6000]]);
  trackReading(meta, 50000, 50600); trackReading(meta, 50600, 51200);
  assert.deepEqual(readSpansOf(meta), [[0, 6000], [50000, 51200]]);
  assert.equal(meta.readMax, 51200);
  trackReading(meta, 100, 700);
  assert.equal(meta.readMax, 51200, 'turning back never moves it down');
  trackReading(meta, 7000, 50500);
  assert.deepEqual(readSpansOf(meta), [[0, 51200]], 'reading the gap joins both sides');
});

test('a bare jump target is not a span, damaged data is ignored and the list stays bounded', () => {
  const meta = { readSpans: [[5, 1], 'x', [NaN, 3]] };
  trackReading(meta, 900, 900);
  assert.deepEqual(readSpansOf(meta), []); assert.equal(meta.readMax, 900);
  for (let i = 0; i < 90; i++) trackReading(meta, i * 5000, i * 5000 + 100 + i);
  assert.equal(readSpansOf(meta).length, 60);
  assert.doesNotThrow(() => trackReading(null, 0, 1));
});

test('automatic summaries take only what was looked at: the skipped middle and short glances are left out', () => {
  const slices = [{ src: 'text', coveredFrom: 0, coveredTo: 3000 }];
  const gaps = clipRanges(coreadUncoveredTextRanges(slices, Infinity), [[0, 6000], [20000, 20300], [50000, 52000]], 500);
  assert.deepEqual(gaps, [{ from: 3000, to: 6000 }, { from: 50000, to: 52000 }]);
});

const chapters = [{ title: '起', content: '甲'.repeat(100) }, { title: '承', content: `${'乙'.repeat(50)}灯塔的守夜人失踪了。${'乙'.repeat(40)}` }, { title: '合', content: '丙'.repeat(100) }];
const projection = createProjection(chapters);

test('the chapter range is inclusive, tolerates reversed or wild numbers, and stops where a half-read chapter was left', () => {
  assert.deepEqual(chapterRange(projection, 1, 2), [0, 200]);
  assert.deepEqual(chapterRange(projection, 9, 2), [100, 300]);
  assert.deepEqual(chapterRange(projection, 1, 2, 150), [0, 150]);
  assert.deepEqual(chapterRange(projection, 3, 3, 150), [200, 300], 'an unread chapter is taken whole when asked for');
  assert.deepEqual(defaultChapterRange(projection, [{ from: 120, to: 250 }], 250), [2, 3]);
  assert.deepEqual(defaultChapterRange(projection, [], 100), [1, 1]);
});

test('whole-book mode brings the contents and marks passages not read yet; the default keeps the strict rule', () => {
  const { text } = wholeBookContext({ projection, chapters, query: '守夜人去哪了', readTo: 50 });
  assert.match(text, /【全书目录】\n第 1 章 起\n第 2 章 承/); assert.match(text, /还没读到〕[\s\S]*守夜人失踪/);
  assert.match(companionScopeRule(false, '我'), /不得预知、提及或暗示后续剧情/);
  assert.match(companionScopeRule(true, '我'), /已通读/); assert.doesNotMatch(companionScopeRule(true, '我'), /不得预知/);
  assert.match(assistantScopeRule(false), /不得透露、暗示或利用后文信息/);
  assert.equal(knowsWholeBook({ knows: 'all' }), true); assert.equal(knowsWholeBook({ knows: 'all', mode: 'comic' }), false); assert.equal(knowsWholeBook({}), false);
  assert.match(renderKnowsRow(true), /value="all" selected/); assert.match(renderKnowsRow(false), /value="read" selected/);
});

test('comic prompt items are editable while the order rule and the JSON format stay fixed; a switched-off item is left out', () => {
  const comic = normalizeCoreadSummaryPrompts({ comic: [{ id: 'a', title: '我的', text: '只写对白' }, { id: 'b', title: '关', text: '不要出现', enabled: false }] }).comic;
  const { system } = buildComicVisionPrompt({ record: normalizeComicRecord(null, 'b'), from: 0, to: 0, items: comic });
  assert.match(system, /【阅读顺序】[\s\S]*【我的】\n只写对白[\s\S]*【输出规范】[\s\S]*"pages"/); assert.doesNotMatch(system, /不要出现/);
  assert.throws(() => buildCoreadSummaryPrompt('comic', {}));
  assert.doesNotMatch(buildCoreadSummaryPrompt('book', { items: comic }), /不要出现/);
});

test('dragging a prompt renumbers its group', () => {
  const group = ['a', 'b', 'c'].map((id, order) => ({ id, order }));
  assert.equal(moveCoreadPrompt(group, 'a', 'c'), true);
  assert.deepEqual([...group].sort((x, y) => x.order - y.order).map((it) => it.id), ['b', 'c', 'a']);
  assert.equal(moveCoreadPrompt(group, 'a', 'zzz'), false);
});
