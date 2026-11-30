// R5 AI 补缺接到阅读页的那一半：走真实的 createReaderAi，记下每一次发给模型的内容，
// 核对章节大纲、理大纲、人物卡、按情节问都拿不到读位之后的字；写入的记录、预览后的取舍、失败提示。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjection } from '../features/reader/qianmu-reader-model.js';
import { createReaderAi } from '../features/reader/qianmu-reader-ai-host.js';

const chapters = [
  { title: '第一章', content: '甲生走进院子。乙女在井边打水。'.repeat(40) },
  { title: '第二章', content: '丙翁病了，甲生替他煎药。'.repeat(40) },
  { title: '第三章', content: `${'夜里起了风，甲生守在门外。'.repeat(20)}${'后文秘密：丁客回来了。'.repeat(30)}` },
];
const projection = createProjection(chapters);
const readTo = projection.starts[2] + chapters[2].content.indexOf('后文秘密');
const SPOILER = /后文秘密|丁客/;

function answer(system, user) {
  if (/人物卡/.test(system)) {
    const out = [];
    if (user.includes('甲生')) out.push({ name: '甲生', aliases: [], identity: '书生', relations: [] });
    if (user.includes('乙女')) out.push({ name: '乙女', aliases: [], identity: '邻家姑娘', relations: [{ name: '甲生', relation: '邻居' }] });
    out.push({ name: '丁客', identity: '不该出现' });   // 正文里没有这个名字：应被丢掉
    return JSON.stringify(out);
  }
  if (/整理一本书的大纲/.test(system)) return '## 一（第 1–3 章）\n- 甲生照看丙翁';
  if (/下面有几章正文/.test(system)) return [...user.matchAll(/【章 (\d+)：/g)].map(m => `### ${m[1]}\n- 第${m[1]}章要点`).join('\n');
  return '- 要点一\n- 要点二';
}

function fixture({ fail = null, confirm = true } = {}) {
  const sent = [], toasts = [], saved = new Map();
  let at = readTo;
  globalThis.document = { createElement: () => ({ innerHTML: '', querySelector: () => ({ checked: true }) }) };
  const deps = {
    store: { getReaderAi: async id => saved.get(id), putReaderAi: async (id, rec) => { saved.set(id, structuredClone(rec)); } },
    call: async (system, user) => { sent.push({ system, user }); if (fail && fail(sent.length)) throw new Error('HTTP 500'); return answer(system, user); },
    reading: () => ({ bookId: 'b1', meta: { title: '书', progress: 40 }, chapters, projection, readTo: at }),
    slices: async () => [{ summary: '甲生在煎药', provenance: { source: 'dialog', readTo: readTo - 3 } }, { summary: '丁客回来了', provenance: { source: 'dialog', readTo: projection.total } }],
    config: () => ({}), save() {}, repaint() {}, toast: (text, kind) => toasts.push({ text, kind }), explain: e => e.message, esc: s => String(s), icons() {}, zh: s => s,
    ctx: () => ({ POPUP_TYPE: { CONFIRM: 1 }, Popup: class { show() { return Promise.resolve(confirm); } } }),
  };
  return { ai: createReaderAi(deps), sent, toasts, saved, moveTo: pos => { at = pos; } };
}

test('a chapter outline sends only the read part of the chapter and is stored with where it stopped', async () => {
  const f = fixture();
  await f.ai.generateOutline(2);
  assert.equal(f.sent.length, 1);
  assert.doesNotMatch(f.sent[0].user, SPOILER);
  assert.match(f.sent[0].user, /夜里起了风/);
  const rec = f.saved.get('b1');
  assert.equal(rec.outlines[2].to, readTo);
  assert.deepEqual(rec.outlines[2].points, ['要点一', '要点二']);
  await f.ai.generateOutline(2 + 1);   // 没有这一章
  assert.equal(f.sent.length, 1);
});

test('organizing the outline writes the missing chapter outlines in one batch, then the book outline, all cut at the read position', async () => {
  const f = fixture();
  await f.ai.runBook();
  assert.equal(f.sent.length, 2, 'one batch for three short chapters, one call to organize');
  for (const { user } of f.sent) assert.doesNotMatch(user, SPOILER);
  const rec = f.saved.get('b1');
  assert.deepEqual(Object.keys(rec.outlines).sort(), ['0', '1', '2']);
  assert.equal(rec.outlines[2].to, readTo);
  assert.equal(rec.book.to, readTo);
  assert.equal(rec.book.sections[0].title, '一（第 1–3 章）');
  f.sent.length = 0;
  await f.ai.runBook();
  assert.equal(f.sent.length, 1, 'chapter outlines are reused, only the organizing call runs again');
});

test('extracting people: in pieces up to the read position, names not in the text dropped, saved after the preview', async () => {
  const f = fixture();
  await f.ai.runPeople();
  assert.ok(f.sent.length >= 1);
  for (const { user } of f.sent) assert.doesNotMatch(user, SPOILER);
  const rec = f.saved.get('b1');
  assert.deepEqual(rec.people.list.map(p => p.name), ['甲生', '乙女']);
  assert.equal(rec.people.scannedTo, readTo);
  assert.deepEqual(rec.people.list[1].snaps.at(-1).relations, [{ name: '甲生', relation: '邻居' }]);
});

test('cancelling the preview stores nothing; a failed request is reported, not swallowed', async () => {
  const cancelled = fixture({ confirm: false });
  await cancelled.ai.runPeople();
  assert.equal(cancelled.saved.has('b1'), false);
  const broken = fixture({ fail: () => true });
  await broken.ai.generateOutline(0);
  assert.equal(broken.saved.has('b1'), false);
  assert.deepEqual(broken.toasts.map(t => t.kind), ['error']);
  assert.match(broken.toasts[0].text, /本章大纲失败：HTTP 500/);
});

test('asking about the plot: the context is cut at the read position; slices formed later are left out', async () => {
  const f = fixture();
  await f.ai.runPeople();
  const ctx = await f.ai.plotContext('甲生为什么守在门外');
  assert.equal(ctx.label, '与问题相关的已读内容');
  assert.doesNotMatch(ctx.visibleText, SPOILER);
  assert.match(ctx.visibleText, /甲生在煎药/);
  assert.match(ctx.visibleText, /【相关人物】\n- 甲生：书生/);
  f.moveTo(projection.starts[1] - 10);   // 往回翻：人物卡只剩当时已知的
  const back = await f.ai.plotContext('乙女是谁');
  assert.doesNotMatch(back.visibleText, /邻家姑娘|煎药/);
});

test('name marks follow the stored cards and the read position', async () => {
  const f = fixture();
  assert.deepEqual(f.ai.nameMarks(0), [], 'no cards yet');
  await f.ai.runPeople();
  const marks = f.ai.nameMarks(0);
  assert.ok(marks.length > 10);
  assert.ok(marks.every(m => m.name && /^qm-name:/.test(m.id)));
  f.moveTo(0);
  assert.deepEqual(f.ai.nameMarks(0), [], 'before anyone appears: nothing to tap');
});

test('TOC rows: one hidden outline button per unit, on its first row; name marks paint as a thin dotted line', async () => {
  const { renderReaderTocRows } = await import('../features/reader/qianmu-reader-stage-view.js');
  const { highlightGroup, highlightCss } = await import('../features/reader/qianmu-reader-typography.js');
  const html = renderReaderTocRows([{ unit: 0, label: '一' }, { unit: 0, off: 30, label: '一·上' }, { unit: 1, label: '二' }], 0, s => s);
  assert.equal((html.match(/data-ol="/g) || []).length, 2);
  assert.match(html, /data-ol="0" title="本章大纲" hidden/);
  assert.equal((html.match(/class="sd-reader-toc-item/g) || []).length, 3, 'every TOC row is still a jump button');
  const group = highlightGroup({ id: 'qm-name:p1', from: 0, to: 2, name: true, hlStyle: 'mark', color: '#ff0000' });
  assert.deepEqual(group, { style: 'name', color: '', key: 'name' });
  assert.match(highlightCss([{ name: 'n', group }]), /underline dotted/);
});
