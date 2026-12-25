// 故事成书第 3 步：续写到最新、从聊天补正文。走真实的收楼层、成书、对位与写库；内容是中性占位文字。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../qianmu-blobstore.js';
import { installMemoryIndexedDB } from './helpers/reader-idb-fixture.mjs';
import { parseXml, parseXmlOrNull } from './helpers/xml-tree.mjs';
import { continueStoryBook, refillStoryBook, isStoryOf, recipeForm } from '../features/reader/qianmu-reader-story-update.js';
import { createProjection } from '../features/reader/qianmu-reader-model.js';
import { bookEditMarkup } from '../features/reader/qianmu-reader-bookedit-view.js';
import { reanchorReach } from '../features/reader/qianmu-reader-reimport.js';

globalThis.DOMParser = class { parseFromString(text, type) { return type === 'text/html' ? parseXml(text.replace(/<!DOCTYPE[^>]*>/i, ''), { html: true }) : parseXmlOrNull(text) || { getElementsByTagName: () => [1] }; } };
globalThis.document = { createElement: () => ({ innerHTML: '', textContent: '' }), querySelector: () => null };

const line = i => `<p>第${i}层，灯挪近了${i * 7}寸，桌上的信还剩${i * 13}行没有念。</p>`;
const chatOf = n => Array.from({ length: n }, (_, i) => ({ name: '甲', is_user: i % 2 === 0, mes: line(i + 1), send_date: '' }));
const origin = { avatar: 'a.png', file: '聊天一', integrity: 'i1' };
const storyOf = (chat, stages = [], extra = {}) => ({ chat, origin, group: false, tagRules: [], format: raw => raw, stages: async () => stages, isCurrent: () => true, cover: async () => null, pictures: null, ...extra });
const recipe = { ...origin, split: '20', you: true, from: 1, to: 40, marks: [] };

function device(books, notes = null, chats = {}) {
  installMemoryIndexedDB(); store.configureBlobStoreAccount();
  const state = { books, notes, toasts: [], popups: [], answer: true, opened: [] };
  const blobStore = { ...store, getReaderNotes: async () => state.notes, listReaderChatKeys: async () => Object.keys(chats) };
  state.host = { blobStore, coread: () => state, saveSettings() {}, renderModal() {}, requestCover() {}, warn: (m, e) => { throw e; }, toast: m => state.toasts.push(m),
    notesSync: { refresh: async () => {}, put: async (_id, value) => { state.notes = value; } }, chatSync: { get: async key => chats[key], put: async (key, value) => { chats[key] = value; } },
    captureLink: () => null, dropDialog() {}, isOpen: () => false, openBook: id => state.opened.push(id), popup: async wrap => { state.popups.push(wrap.innerHTML || wrap.textContent); return state.answer; } };
  state.meta = () => state.books[0];
  state.text = async () => { const p = createProjection((await store.getBook('b')).chapters); return { p, all: p.slice(0, p.total) }; };
  return state;
}
const entry = (over = {}) => ({ id: 'b', title: '占位', author: '甲', fmt: 2, hasCover: true, lastChapterIndex: 0, lastOffset: 0, story: recipe, ...over });
/** 一台设备：从 40 层的聊天补出正文，再在上面划线、记读位。 */
async function seeded(options = recipe, stages = []) {
  const d = device([entry({ story: options })]);
  assert.equal(await refillStoryBook('b', storyOf(chatOf(40), stages), d.host), true);
  const { p, all } = await d.text(), mark = i => { const text = `第${i}层，灯挪近了${i * 7}寸`, from = all.indexOf(text); return { id: `h${i}`, kind: 'highlight', from, to: from + text.length, ch: from >= p.starts[1] ? 1 : 0, text }; };
  d.notes = { v: 2, notes: [mark(5), mark(30), { id: 'm', kind: 'bookmark', from: p.starts[1], ch: 1, text: '' }], updatedAt: 1 };
  const at = all.indexOf('第31层');
  Object.assign(d.meta(), { lastChapterIndex: 1, lastOffset: at - p.starts[1], readMax: at + 10, readSpans: [[0, at + 10]] });
  d.toasts.length = 0; d.opened.length = 0;
  return d;
}
const quotes = async d => { const { all } = await d.text(); return d.notes.notes.filter(n => n.kind === 'highlight').map(n => (n.from == null ? null : all.slice(n.from, n.to) === n.text)); };

test('聊天再写十层后续写：划线、书签、读位、读到过的最远处都在，全对得上就不出预览；再点一次说已经是最新', async () => {
  const d = await seeded(), before = await d.text();
  assert.equal(await continueStoryBook('b', storyOf(chatOf(50)), d.host), true);
  const { p, all } = await d.text(), meta = d.meta(), pos = p.starts[meta.lastChapterIndex] + meta.lastOffset;
  assert.equal(p.starts.length, 3); assert.match(all, /第50层/); assert.deepEqual(d.popups, []);
  assert.deepEqual(await quotes(d), [true, true]); assert.equal(d.notes.notes[2].from, p.starts[1]);
  assert.match(all.slice(pos, pos + 4), /^第31层/); assert.equal(meta.readMax, all.indexOf('第31层') + 10); assert.deepEqual(meta.readSpans, [[0, meta.readMax]]);
  assert.equal(meta.story.to, 50); assert.equal(meta.projSig, (await store.getBook('b')).sig); assert.equal(meta.hasCover, true);
  assert.equal((await store.getReaderDoc('b::legacy')).record.chapters.length, before.p.starts.length);
  assert.match(d.toasts.at(-1), /3 章，多了 1 章/);
  assert.equal(await continueStoryBook('b', storyOf(chatOf(50)), d.host), false); assert.match(d.toasts.at(-1), /已经是最新/);
});

test('改过一层旧回复：预览只列对不上的那一条；取消就什么都不动', async () => {
  const d = await seeded(), chat = chatOf(50), was = JSON.stringify([d.books, d.notes]);
  chat[4] = { ...chat[4], mes: '<p>整段换成了另外的话，与从前毫无关系。</p>' };
  d.answer = false;
  assert.equal(await continueStoryBook('b', storyOf(chat), d.host), false);
  assert.equal(d.popups.length, 1); assert.match(d.popups[0], /对不上 1 条/); assert.match(d.popups[0], /第5层，灯挪近了35寸/); assert.doesNotMatch(d.popups[0], /第30层/);
  assert.equal(JSON.stringify([d.books, d.notes]), was); assert.doesNotMatch((await d.text()).all, /第50层/);
  d.answer = true;
  assert.equal(await continueStoryBook('b', storyOf(chat), d.host), true);
  assert.deepEqual(await quotes(d), [null, true]);
});

test('按阶段分的：「待续」后来有了阶段，章名换了，那一章的书签仍在章首；忆幕给不出阶段时用成书时的', async () => {
  const first = [{ title: '初见', start: 1, end: 20 }], d = await seeded({ ...recipe, split: 'stage', stages: first, titles: { s1: '灯下' } });
  assert.deepEqual((await store.getBook('b')).units.map(unit => unit.title), ['灯下', '待续']);
  assert.equal(await continueStoryBook('b', storyOf(chatOf(50), [...first, { title: '雨停之后', start: 21, end: 40 }]), d.host), true);
  const { p } = await d.text();
  assert.deepEqual((await store.getBook('b')).units.map(unit => unit.title), ['灯下', '雨停之后', '待续']);
  assert.deepEqual(d.popups, []); assert.deepEqual(await quotes(d), [true, true]); assert.equal(d.notes.notes[2].from, p.starts[1]);
  assert.equal(await continueStoryBook('b', storyOf(chatOf(52), []), d.host), true);
  assert.deepEqual((await store.getBook('b')).units.map(unit => unit.title), ['灯下', '雨停之后', '待续']);
});

test('另一台设备只有书目：照书架上的选项从聊天补，聊天往后写了也与原来那份一字不差，划线与读位照用', async () => {
  const d = await seeded({ ...recipe, split: '10', you: false }), meta = structuredClone(d.meta()), notes = structuredClone(d.notes), was = (await store.getBook('b')).sig;
  const other = device([meta], notes);
  assert.equal(await refillStoryBook('b', storyOf(chatOf(50)), other.host), true);
  assert.equal((await store.getBook('b')).sig, was); assert.deepEqual(other.notes, notes); assert.deepEqual(other.opened, ['b']);
  assert.deepEqual([other.meta().lastOffset, other.meta().readMax, other.meta().story.to], [d.meta().lastOffset, d.meta().readMax, 40]);
  assert.doesNotMatch(other.toasts.join(), /重挂/);
});

test('别的设备先续写过、本机还是旧正文：只换正文；聊天又往后写了，照那一版的位置来对', async () => {
  const cut = chatOf(50); cut[1] = { ...cut[1], mes: '<p>短。</p>' };
  for (const [length, puts] of [[50, 0], [60, 1]]) {
    const a = await seeded(), stale = await store.getBook('b');
    assert.equal(await continueStoryBook('b', storyOf(cut), a.host), true);
    const b = device([structuredClone(a.meta())], structuredClone(a.notes)); let wrote = 0;
    await store.putBook('b', stale);
    const put = b.host.notesSync.put; b.host.notesSync.put = (...args) => { wrote++; return put(...args); };
    assert.equal(await continueStoryBook('b', storyOf([...cut, ...chatOf(60).slice(50, length)]), b.host), true);
    const { p, all } = await b.text(), meta = b.meta(), pos = p.starts[meta.lastChapterIndex] + meta.lastOffset;
    assert.equal(wrote, puts); assert.deepEqual(await quotes(b), [true, true]); assert.match(all.slice(pos, pos + 4), /^第31层/); assert.deepEqual(b.popups, []);
  }
});

test('书正开着、本机没正文、途中换了聊天：都不动书', async () => {
  const d = await seeded(), sig = (await store.getBook('b')).sig;
  assert.equal(await continueStoryBook('b', storyOf(chatOf(50)), { ...d.host, isOpen: () => true }), false); assert.match(d.toasts.at(-1), /先关上/);
  let asked = 0;
  assert.equal(await continueStoryBook('b', storyOf(chatOf(50), [], { isCurrent: () => ++asked < 9 }), d.host), false); assert.match(d.toasts.at(-1), /聊天已经换了/);
  assert.equal((await store.getBook('b')).sig, sig);
  const empty = device([entry()]);
  assert.equal(await continueStoryBook('b', storyOf(chatOf(50)), empty.host), false); assert.match(empty.toasts.at(-1), /没有正文/);
});

test('认来源：文件名或内部编号有一样就算，角色不同不算；选项来回一致；故事书的入口是续写，不是选文件', () => {
  assert.equal(isStoryOf(origin, { ...origin, file: '改过名' }), true); assert.equal(isStoryOf(origin, { ...origin, integrity: 'x' }), true);
  assert.equal(isStoryOf(origin, { ...origin, avatar: 'b.png' }), false); assert.equal(isStoryOf(origin, null), false);
  assert.equal(isStoryOf({ avatar: '', file: '', integrity: '' }, { avatar: '', file: '', integrity: '' }), false);
  assert.deepEqual([recipeForm(recipe, false).to, recipeForm(recipe, true).to, recipeForm(recipe, true).split, recipeForm({ split: 'day' }).split], [40, undefined, 'custom', 'day']);
  const model = { id: 'b', title: '', author: '', tags: [], allTags: [], collections: [], accept: '.txt' }, tools = { esc: String, color: () => '', placeholder: () => '' };
  const html = bookEditMarkup({ ...model, story: true }, tools);
  assert.match(html, /<button type="button" class="[^"]*sd-reader-bookedit-continue">.*续写到最新/); assert.doesNotMatch(html, /type="file"/); assert.doesNotMatch(bookEditMarkup(model, tools), /续写/);
  const shift = { map: p => (p < 10 ? p : p < 20 ? null : p + 5), before: () => 10, after: () => 25 };
  assert.deepEqual(reanchorReach({ readMax: 15, readSpans: [[0, 15], [12, 18], [16, 30]] }, shift), { readMax: 10, readSpans: [[0, 10], [25, 35]] });
});
