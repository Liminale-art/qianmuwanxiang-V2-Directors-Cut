// 阅读页的生命周期（方案 5.1）：外壳只在开书、套用方案时建；换章只让书视图 goTo，外壳原地改；
// 书视图开书建一次、套用方案时搬进新外壳；document 上的选区监听始终只有一个，关书时摘干净。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';
import * as model from '../features/reader/qianmu-reader-model.js';
import { readerLayout } from '../features/reader/qianmu-reader-paginator.js';
import { bindReaderTools } from '../features/reader/qianmu-reader-tools.js';
import { renderReaderTocRows } from '../features/reader/qianmu-reader-stage-view.js';
import { tocDisplayRows } from '../features/reader/qianmu-reader-units.js';
import { resolveReaderType } from '../features/reader/qianmu-reader-theme.js';

const plain = value => JSON.parse(JSON.stringify(value));   // vm 里建的对象原型不同
// 只够这几个函数用的假元素：querySelector 按选择器缓存子元素，事件按名字记着。
function fakeElement(name = '') {
  const kids = new Map(), listeners = new Map();
  const el = {
    name, hidden: true, disabled: false, value: '', textContent: '', dataset: {}, style: { setProperty() {}, removeProperty() {} },
    classList: { set: new Set(), toggle(c, on) { if (on ?? !this.set.has(c)) this.set.add(c); else this.set.delete(c); }, add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    firstChild: { textContent: '' },
    querySelector(sel) { if (!kids.has(sel)) kids.set(sel, fakeElement(sel)); return kids.get(sel); },
    querySelectorAll(sel) { return el.lists?.[sel] || [el.querySelector(sel)]; },
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(f => f !== fn)); },
    listeners, getBoundingClientRect: () => ({ top: 0, left: 0, width: 400, height: 800, bottom: 800, right: 400 }),
  };
  return el;
}

function fixture() {
  const docListeners = new Map(), calls = { mount: 0, create: 0, bind: 0, save: 0, goTo: [], viewMount: 0, destroyed: 0 };
  const document = {
    addEventListener(type, fn) { docListeners.set(type, [...(docListeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { docListeners.set(type, (docListeners.get(type) || []).filter(f => f !== fn)); },
    getElementById: () => context.portal, querySelectorAll: () => [],
  };
  globalThis.document = document;   // 划线工具条模块在 node 这边跑，挂监听用的是全局 document
  const chapters = Array.from({ length: 12 }, (_, i) => ({ title: `第${i + 1}章`, content: '字'.repeat(100 + i) }));
  const reader = {
    ...model, tocDisplayRows, renderReaderTocRows, bindReaderTools, readerLayout, comicStatus: () => ({ currentDescribed: false }),
    readerTypography: () => ({ fontSize: 19 }),
    createBookView(opts) {
      calls.create++; calls.layout = opts.layout; calls.marksFor = typeof opts.marksFor;
      return { bookId: opts.book.id, mount: () => { calls.viewMount++; }, goTo: async target => { calls.goTo.push(target); return true; }, setMarks() {}, setTypography() {},
        destroy: () => { calls.destroyed++; }, selection: () => null, markAt: () => null, rangeRects: () => null, viewport: () => null, clearSelection() {} };
    },
  };
  const context = vm.createContext({
    document, reader, console, resolveReaderType, readerView: { bookId: 'b', chapterIndex: 0, offset: 0, activePanel: '' },
    readerContentCache: { bookId: 'b', chapters, projection: model.createProjection(chapters) },
    readerBookView: null, readerProactive: null, readerTools: null, readerLocationTimer: null, readerZh: null, coreadZh: s => s, readerPortalNode: null, readerPanelObserver: null, readerPanelObservedPortal: null, readerPanelRepairQueued: false,
    inlineImageUrls: new Map(), URL, clearTimeout() {}, setTimeout() { return 0; }, requestAnimationFrame() { return 0; }, cancelAnimationFrame() {},
    focusClockLockGuard: null, MODULE_NAME: 'fixture', blobStore: {}, coreadBookMeta: () => ({ id: 'b', title: '书', progress: 3 }), coread: () => ({}),
    coreadChapterMarks: () => [], coreadSetReaderActivePanel() {}, loadInlineImages() {}, coreadShowRecap() {}, buildReaderStage: () => '<div></div>',
    coreadSaveProgress: () => { calls.save++; }, coreadPaintBookmark() {}, paintRange() {}, readerLookOf: () => null, coreadReaderNotes: () => ({ notes: [] }),
    coreadAddHighlight() {}, coreadDeleteNote() {}, coreadFindReaderNote() {}, coreadNotePlainText() {}, coreadCopyText() {}, coreadOpenExcerptDialog() {},
    coreadOpenAssistant() {}, openReaderNoteDialog() {}, updateReaderArticle() {}, saveSettings() {}, sanitizeHexColor: v => v,
  });
  context.mountReaderPortal = () => {
    calls.mount++; context.unmountReaderPortal();
    const portal = fakeElement('portal');
    portal.lists = { '.sd-reader-toc-item': chapters.map((_, i) => { const item = fakeElement('toc'); item.dataset.ch = String(i); return item; }) };
    context.portal = portal; return portal;
  };
  // 外壳事件里与书视图、划线工具条有关的那一段（真函数太大，这里照它的写法挂工具条）
  context.bindReaderStageEvents = portal => {
    calls.bind++;
    context.detachReaderSelListener();
    context.readerTools = reader.bindReaderTools(portal, portal.querySelector('.sd-reader-body'), () => context.readerBookView, {
      addHighlight() {}, deleteNote() {}, findNote() {}, notePlainText() {}, copyText() {}, openExcerpt() {}, openAssistant() {}, openNoteDialog() {}, refresh() {}, setColor() {}, sanitizeHexColor: v => v, warn() {},
    });
  };
  vm.runInContext(['refreshReaderPortal', 'coreadReaderType', 'coreadReaderTypography', 'coreadReaderLayout', 'coreadCreateBookView', 'coreadReaderLocated', 'coreadGoToChapter', 'coreadPaintReaderShell', 'unmountReaderPortal', 'detachReaderSelListener'].map(section).join('\n'), context);
  return { context, calls, selectionListeners: () => (docListeners.get('selectionchange') || []).length };
}

test('ten chapter changes: the shell is mounted once, the book view is created once, nothing is rebound', () => {
  const e = fixture();
  e.context.refreshReaderPortal();
  assert.deepEqual([e.calls.mount, e.calls.create, e.calls.bind, e.selectionListeners()], [1, 1, 1, 1]);
  assert.deepEqual(plain(e.calls.goTo[0]), { ch: 0, off: 0, marks: [] });
  assert.deepEqual(plain(e.calls.layout), { mode: 'paged', writing: 'horizontal-tb', rtl: false, continuous: true }, 'paged by default, also for books opened before S4');
  assert.equal(e.calls.marksFor, 'function', 'the view asks for each mounted unit for its marks');
  for (let i = 1; i <= 10; i++) e.context.coreadGoToChapter(i, i === 5 ? 37 : 0);
  assert.equal(e.calls.mount, 1, 'mountReaderPortal is not called on chapter change');
  assert.equal(e.calls.create, 1); assert.equal(e.calls.bind, 1); assert.equal(e.selectionListeners(), 1, 'one selectionchange listener');
  assert.equal(e.calls.goTo.length, 11); assert.deepEqual(plain(e.calls.goTo[5]), { ch: 5, off: 37, marks: [] });
  assert.equal(e.calls.save, 10);
  const portal = e.context.portal;
  assert.equal(portal.querySelector('.sd-reader-chtitle').textContent, '第11章');
  assert.equal(portal.querySelector('.sd-reader-prog-page').textContent, '11 / 12');
  assert.equal(portal.querySelector('.sd-reader-prog-slider').value, '10');
  assert.deepEqual(portal.lists['.sd-reader-toc-item'].map(el => el.classList.contains('active')).indexOf(true), 10, 'the current TOC row lights in place');
  e.context.coreadGoToChapter(99);
  assert.equal(e.context.readerView.chapterIndex, 11, 'clamped to the last chapter');
});

test('applying a theme rebuilds the shell but keeps the same book view; closing removes the view and the listener', () => {
  const e = fixture();
  e.context.refreshReaderPortal();
  e.context.coreadGoToChapter(3, 12);
  e.context.refreshReaderPortal();
  assert.equal(e.calls.mount, 2); assert.equal(e.calls.create, 1, 'the book view moves into the new shell');
  assert.equal(e.calls.viewMount, 2); assert.equal(e.calls.goTo.length, 2, 'no reload: the moved view lands on its own anchor');
  assert.equal(e.calls.destroyed, 0); assert.equal(e.selectionListeners(), 1, 'the old shell listener was removed before the new one');
  e.context.unmountReaderPortal();
  assert.equal(e.calls.destroyed, 1); assert.equal(e.selectionListeners(), 0);
  assert.equal(e.context.readerBookView, null); assert.equal(e.context.readerTools, null);
});

test('opening another book replaces the view instead of moving it', () => {
  const e = fixture();
  e.context.refreshReaderPortal();
  e.context.readerView = { bookId: 'other', chapterIndex: 2, offset: 9, activePanel: '' };
  e.context.refreshReaderPortal();
  assert.equal(e.calls.create, 2); assert.equal(e.calls.destroyed, 1);
  assert.deepEqual(plain(e.calls.goTo.at(-1)), { ch: 2, off: 9, marks: [] });
});

test('the real stage binding hangs the tools on the shell once and the old reader renderer is gone', async () => {
  const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
  const binding = section('bindReaderStageEvents');
  assert.match(binding, /detachReaderSelListener\(\);\n  readerTools = reader\.bindReaderTools\(stageRoot, bodyEl, \(\) => readerBookView/);
  assert.doesNotMatch(binding, /refreshReaderPortal\(\);?\s*\}\s*\)\);?\s*\/\/ 笔记/, 'TOC clicks no longer rebuild the shell');
  for (const gone of ['function buildReaderParagraphs', 'function bindCoreadReadingPosition', 'scrollRatio', "addEventListener('selectionchange'"]) assert.ok(!source.includes(gone), `${gone} is gone from index.js`);
  const changers = ['goPrevChapter', 'goNextChapter'].map(name => binding.slice(binding.indexOf(`const ${name}`), binding.indexOf('\n', binding.indexOf(`const ${name}`))));
  for (const line of changers) { assert.match(line, /coreadGoToChapter\(/); assert.doesNotMatch(line, /refreshReaderPortal/); }
});

test('a middle tap hides the bar and the panel watcher keeps it hidden; opening a drawer hides it, closing one shows it again', () => {
  const stage = fakeElement('stage'); stage.dataset = {};
  const portal = { querySelector: sel => (sel === '.sd-reader-stage' ? stage : null), querySelectorAll: () => [] };
  const context = vm.createContext({ coreadSyncUnread() {}, readerView: { activePanel: '', barHidden: false }, currentReaderPortal: () => portal, readerPanelObservedPortal: portal, watchReaderPanelInvariant() {}, COREAD_READER_PANELS: new Set(['toc', 'progress', 'dialog', 'typo']) });
  vm.runInContext(section('coreadSetReaderActivePanel'), context);
  context.readerView.barHidden = true; stage.classList.add('sd-reader-bar-hidden');   // 点中间收起底栏
  context.coreadSetReaderActivePanel('', { keepBar: true });   // 监听到 class 变动后的校正
  assert.equal(stage.classList.contains('sd-reader-bar-hidden'), true, 'the watcher must not undo the user’s tap');
  context.coreadSetReaderActivePanel('toc');
  assert.equal(stage.classList.contains('sd-reader-bar-hidden'), true);
  context.coreadSetReaderActivePanel('');
  assert.equal(stage.classList.contains('sd-reader-bar-hidden'), false, 'closing a drawer brings the bar back');
  assert.equal(context.readerView.barHidden, false);
});
