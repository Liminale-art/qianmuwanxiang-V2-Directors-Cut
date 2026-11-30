// R5 AI 补缺的纯逻辑：读位硬截止（正文、大纲、人物卡、记忆都不越过读位）、大纲与人物卡的解析、记录清洗、名字标记、情节检索。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjection } from '../features/reader/qianmu-reader-model.js';
import * as ai from '../features/reader/qianmu-reader-ai.js';

// 中性占位文字：三章，第三章后半是读位之后的「后文」，里面有只在那里出现的词。
const chapters = [
  { title: '第一章 晨', content: '甲生走进院子。乙女在井边打水。甲生问她昨夜的灯为何亮着。乙女说丙翁病了。\n'.repeat(30) },
  { title: '第二章 午', content: '丙翁躺在床上，甲生替他煎药。乙女去镇上请大夫。大夫说要静养。\n'.repeat(30) },
  { title: '第三章 夜', content: `${'夜里起了风，甲生守在门外。'.repeat(20)}${'后文秘密：丁客其实是丙翁的旧友，带着信回来了。'.repeat(20)}` },
];
const projection = createProjection(chapters);
const readTo = projection.starts[2] + chapters[2].content.indexOf('后文秘密');   // 读到第三章「后文秘密」之前
const SPOILER = /后文秘密|丁客|旧友/;

test('chapter spans and pieces never reach past the read position', () => {
  assert.equal(ai.lastReadChapter(projection, readTo), 2);
  assert.equal(ai.chapterSpan(projection, 3, readTo), null);
  const span = ai.chapterSpan(projection, 2, readTo);
  assert.deepEqual([span.from, span.to], [projection.starts[2], readTo]);
  assert.ok(span.end > readTo);
  assert.doesNotMatch(projection.slice(span.from, span.to), SPOILER);
  const pieces = ai.splitSpan(projection, 0, readTo, 500);
  assert.equal(pieces[0].from, 0);
  assert.equal(pieces.at(-1).to, readTo, 'the pieces cover everything up to the read position');
  for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i].from, pieces[i - 1].to, 'no gap, nothing dropped');
  assert.ok(pieces.every(p => p.to - p.from <= 500));
  assert.ok(pieces.slice(0, -1).every(p => /[。\n]/.test(projection.slice(p.to - 1, p.to))), 'cut at sentence ends');
  assert.equal(ai.chapterSpan(projection, 0, 0), null, 'nothing read yet');
});

test('a chapter outline is invalidated by a text change and hidden when the reader moves back before it', () => {
  const sig = ai.chapterSig(projection, 1);
  const record = { outlines: { 1: { sig, from: projection.starts[1], to: projection.starts[2], points: ['煎药'] } } };
  assert.equal(ai.outlineState(record, projection, 1, readTo).status, 'ok');
  const changed = createProjection(chapters.map((c, i) => (i === 1 ? { ...c, content: `${c.content}多一句。` } : c)));
  assert.equal(ai.outlineState(record, changed, 1, changed.total).status, 'none', 'text changed: the outline no longer counts');
  const back = projection.starts[1] + 10;
  assert.equal(ai.outlineState(record, projection, 1, back).status, 'hidden', 'moved back into the chapter: the outline knows more than the reader');
  assert.deepEqual(ai.outlineState(record, projection, 1, back).points, []);
  const partial = { outlines: { 2: { sig: ai.chapterSig(projection, 2), from: projection.starts[2], to: projection.starts[2] + 50, points: ['起风'] } } };
  assert.equal(ai.outlineState(partial, projection, 2, readTo).status, 'stale', 'read further since: shown, marked to refresh');
});

test('outline answers: bullets, numbered lines, batch answers by chapter number', () => {
  assert.deepEqual(ai.parseOutline('```\n- 甲生进院\n2. 乙女打水\n（3）丙翁病了\n```'), ['甲生进院', '乙女打水', '丙翁病了']);
  assert.deepEqual(ai.parseOutline('甲生进院\n\n乙女打水'), ['甲生进院', '乙女打水'], 'plain lines when nothing looks like a bullet');
  assert.deepEqual(ai.parseOutlineBatch('### 1\n- 进院\n### 2\n- 煎药\n- 请大夫\n### 9\n- 不在请求里', [0, 1]), { 0: ['进院'], 1: ['煎药', '请大夫'] });
  const p = ai.outlinePrompt({ title: '书' }, '第一章', '甲⟦img:3⟧乙');
  assert.match(p.user, /甲乙/, 'image placeholders are not sent');
  assert.match(p.system, /不写这段正文之后的事/);
});

test('the book outline covers only chapters up to the read position and goes stale when the outlines change', () => {
  const rec = { outlines: {} };
  for (const ch of [0, 1]) rec.outlines[ch] = { sig: ai.chapterSig(projection, ch), from: projection.starts[ch], to: projection.starts[ch] + projection.lengthOf(ch), points: [`第${ch}章要点`] };
  rec.outlines[2] = { sig: ai.chapterSig(projection, 2), from: projection.starts[2], to: readTo, points: ['守门'] };
  const items = ai.readChapters(rec, projection, chapters, readTo);
  assert.deepEqual(items.map(i => i.ch), [0, 1, 2]);
  rec.book = { to: readTo, sig: ai.bookSig(items), sections: [{ title: '一（第 1–3 章）', points: ['病与药'] }] };
  assert.equal(ai.bookState(rec, items, readTo).status, 'ok');
  assert.equal(ai.bookState(rec, ai.readChapters(rec, projection, chapters, readTo - 400), readTo - 400).status, 'hidden');
  const later = ai.readChapters(rec, projection, chapters, readTo + 20);
  assert.equal(ai.bookState(rec, later, readTo + 20).status, 'stale', 'read on in the last chapter: refresh');
  assert.deepEqual(ai.parseBookOutline('## 一（第 1–2 章）\n- 病\n- 药\n## 二\n守门'), [{ title: '一（第 1–2 章）', points: ['病', '药'] }, { title: '二', points: ['守门'] }]);
  const groups = ai.groupForBook(items, 30);
  assert.equal(groups.flat().length, items.length, 'grouping keeps every chapter');
});

test('people: names must occur in the text, aliases and relations are checked, each card shows what was known at the read position', () => {
  let n = 0;
  const id = () => `id${++n}`;
  const text1 = projection.slice(0, projection.starts[1]);
  const found1 = ai.parsePeople('说明\n```json\n[{"name":"甲生","aliases":["阿甲"],"identity":"书生","relations":[{"name":"乙女","relation":"邻居"}]},{"name":"乙女","identity":"打水的姑娘"},{"name":"丁客","identity":"后文的人"},]\n```');
  const plan1 = ai.planPeople([], found1, { from: 0, to: projection.starts[1], text: text1 }, id);
  assert.deepEqual(plan1.map(c => c.name), ['甲生', '乙女'], 'a name that is not in this part of the text is dropped');
  assert.deepEqual(plan1[0].snap.aliases, [], 'an alias not in the text and not known before is dropped');
  assert.equal(plan1[0].first, text1.indexOf('甲生'));
  let list = ai.applyPeople([], plan1);
  const text2 = projection.slice(projection.starts[1], projection.starts[2]);
  const plan2 = ai.planPeople(list, [{ name: '甲生', aliases: [], identity: '书生，替丙翁煎药', relations: [{ name: '丙翁', relation: '照看' }] }], { from: projection.starts[1], to: projection.starts[2], text: text2 }, id);
  assert.equal(plan2.length, 1); assert.equal(plan2[0].isNew, false);
  list = ai.applyPeople(list, plan2);
  const rec = { people: { list } };
  const early = ai.visiblePeople(rec, projection.starts[1] - 5).find(p => p.name === '甲生');
  assert.equal(early.identity, '', 'between first appearance and the end of that part: only the name');
  assert.equal(ai.visiblePeople(rec, projection.starts[1]).find(p => p.name === '甲生').identity, '书生');
  assert.equal(ai.visiblePeople(rec, readTo).find(p => p.name === '甲生').identity, '书生，替丙翁煎药');
  assert.equal(ai.visiblePeople(rec, 0).length, 0, 'not met yet: no card at all');
  assert.deepEqual(ai.visiblePeople(rec, 3).map(p => p.name), ['甲生'], 'the second person appears later');
  assert.throws(() => ai.parsePeople('没有人物'), /格式/);
  const unchanged = ai.planPeople(list, [{ name: '甲生', aliases: [], identity: '书生，替丙翁煎药', relations: [{ name: '丙翁', relation: '照看' }] }], { from: projection.starts[2], to: readTo, text: projection.slice(projection.starts[2], readTo) }, id);
  assert.equal(unchanged.length, 0, 'nothing new: no change to confirm');
});

test('name marks: longest first, no overlap, only people already met, two characters or more', () => {
  const people = [{ id: 'a', name: '甲生', aliases: ['甲'] }, { id: 'b', name: '甲生之父', aliases: [] }];
  const marks = ai.nameMarks(people, '甲生之父与甲生、甲。');
  assert.deepEqual(marks.map(m => [m.id, m.from, m.to]), [['qm-name:b', 0, 4], ['qm-name:a', 5, 7]]);
  assert.ok(marks.every(m => m.name));
});

test('records from a backup are cleaned: unknown fields dropped, numbers floored, cards capped', () => {
  const rec = ai.normalizeAiRecord({ outlines: { 3: { sig: 'x', to: '12.7', points: ['a', 2, ''] }, bad: { sig: 'y', points: ['b'] } }, people: { scannedTo: -4, list: [{ id: 'p', name: '甲', first: 3, snaps: [{ at: 9, aliases: ['甲', '阿甲'], relations: [{ name: '乙', rel: '友' }, { name: '' }] }] }, { id: 'p', name: '重复' }] }, evil: '<script>' });
  assert.deepEqual(Object.keys(rec.outlines), ['3']);
  assert.equal(rec.outlines[3].to, 12);
  assert.deepEqual(rec.outlines[3].points, ['a', '2']);
  assert.equal(rec.people.scannedTo, 0);
  assert.equal(rec.people.list.length, 1);
  assert.deepEqual(rec.people.list[0].snaps[0].aliases, ['阿甲']);
  assert.deepEqual(rec.people.list[0].snaps[0].relations, [{ name: '乙', relation: '友' }]);
  assert.equal(rec.evil, undefined);
});

test('memory slices without a watermark, or formed after the read position, are not used', () => {
  assert.equal(ai.sliceWithin({ provenance: { source: 'dialog', readTo: 10 } }, 20), true);
  assert.equal(ai.sliceWithin({ provenance: { source: 'dialog', readTo: 30 } }, 20), false);
  assert.equal(ai.sliceWithin({ provenance: { source: 'dialog' } }, 20), false, 'no watermark: not used');
  assert.equal(ai.sliceWithin({ src: 'text', coveredTo: 15, provenance: { source: 'book', readTo: 15, charTo: 15 } }, 20), true);
  assert.equal(ai.sliceWithin({ src: 'text', coveredTo: 25, provenance: { source: 'book', readTo: 10, charTo: 25 } }, 20), false, 'book text past the read position');
});

test('asking about the plot: nothing in the context comes from past the read position, whatever is stored', () => {
  // 存着的东西里故意放进后文：一份比读位靠后的全书大纲、一章越过读位的大纲、一个读位之后才出场的人物、一条读位之后形成的记忆
  const record = ai.normalizeAiRecord({
    outlines: { 2: { sig: ai.chapterSig(projection, 2), from: projection.starts[2], to: projection.total, points: ['后文秘密揭开'] },
      1: { sig: ai.chapterSig(projection, 1), from: projection.starts[1], to: projection.starts[2], points: ['甲生煎药'] } },
    book: { to: projection.total, sig: 'x', sections: [{ title: '全书', points: ['丁客归来'] }] },
    people: { scannedTo: projection.total, list: [
      { id: 'a', name: '甲生', first: 0, snaps: [{ at: projection.starts[1], identity: '书生', aliases: [], relations: [] }, { at: projection.total, identity: '丁客的旧友', aliases: [], relations: [] }] },
      { id: 'd', name: '丁客', first: readTo + 10, snaps: [{ at: projection.total, identity: '旧友', aliases: [], relations: [] }] }] },
  });
  const slices = [{ summary: '甲生在煎药', provenance: { source: 'dialog', readTo: readTo - 5 } }, { summary: '丁客是旧友', provenance: { source: 'dialog', readTo: projection.total } }];
  const built = ai.buildPlotContext({ question: '甲生为什么守在门外？丁客是谁？', projection, chapters, readTo, record, slices });
  assert.doesNotMatch(built.text, SPOILER, built.text);
  assert.match(built.text, /【读到的地方】/);
  assert.match(built.text, /甲生在煎药/);
  assert.match(built.text, /甲生：书生/, 'the card as known at the read position');
  assert.ok(built.passages.every(p => p.to <= readTo));
  assert.ok(built.passages.length > 0, 'found related passages in the read text');
});

test('passage search ranks the passage with the asked names first and skips the excluded span', () => {
  const text = `${'风声。'.repeat(300)}丙翁咳了一夜，大夫说要静养。${'风声。'.repeat(300)}`;
  const hits = ai.searchPassages(text, ai.queryTerms('大夫怎么说丙翁的病', []), { n: 3 });
  assert.ok(hits.length >= 1);
  assert.match(text.slice(hits[0].from, hits[0].to), /大夫说要静养/);
  const skip = ai.searchPassages(text, ai.queryTerms('大夫', []), { exclude: { from: 0, to: text.length } });
  assert.deepEqual(skip, []);
});
