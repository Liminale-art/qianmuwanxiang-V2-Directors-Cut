// 伴读漫画（R4）：每本书记住的设置、单双页分屏、缩放与平移、条漫、裁白边、ComicInfo 与导入时另记的几样、抽屉里的漫画几行。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeComicView, writeComicView, resolveComicView, pickWebtoon, isWideView, comicPageImage, croppedSize, isLandscape,
  planSpreads, spreadOf, spreadLayout, clampPan, overflows, landPan, panStep, zoomAt, atEdgeFor, webtoonWidth, webtoonTops, pageAtY,
  trimBox, readComicPages, writeComicPages,
} from '../features/reader/qianmu-reader-comic-layout.js';
import { parseComicInfo, comicImportExtras, comicInfoMarkup, renderComicQuick } from '../features/reader/qianmu-reader-comic-book.js';
import { renderReaderSettings } from '../features/reader/qianmu-reader-settings.js';
import * as store from '../qianmu-blobstore.js';
import { installMemoryIndexedDB } from './helpers/reader-idb-fixture.mjs';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const png = (w, h) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};

test('the per-book comic settings keep only what differs from the defaults, in short keys', () => {
  const meta = { id: 'c' };
  assert.equal(writeComicView(meta, 'mode', 'webtoon'), true);
  writeComicView(meta, 'gap', '12'); writeComicView(meta, 'crop', true); writeComicView(meta, 'fit', 'width'); writeComicView(meta, 'align', 'top');
  writeComicView(meta, 'pages', '1'); writeComicView(meta, 'shift', true); writeComicView(meta, 'width', 70);
  assert.deepEqual(meta.comicView, { m: 'w', pg: 1, sh: 1, f: 'w', al: 't', g: 12, w: 70, cr: 1 });
  assert.ok(JSON.stringify(meta.comicView).length < 64, 'the shelf entry is uploaded with the settings, so it stays tiny');
  // 回到默认就删掉那一项；全删光了字段也不留
  for (const [k, v] of [['mode', 'paged'], ['gap', 0], ['crop', false], ['fit', 'page'], ['align', 'center'], ['pages', '2'], ['shift', false]]) writeComicView(meta, k, v);
  assert.deepEqual(meta.comicView, { w: 70 }, 'picking the mode the images suggest stores nothing; the width stays until changed');
  writeComicView(meta, 'mode', 'paged', { autoMode: 'webtoon' });
  assert.deepEqual(meta.comicView, { m: 'p', w: 70 }, 'overriding the suggested webtoon mode is remembered');
  assert.equal(writeComicView(meta, 'bogus', 1), false);
  assert.deepEqual(normalizeComicView({ m: 'x', d: 'r', g: 999, w: 10, cr: 2, f: 'h' }), { d: 'r', g: 48, w: 50, f: 'h' });
});

test('the direction follows the book unless the reader picks the other one', () => {
  const rtlBook = { id: 'a', comicDir: 'rtl' };
  writeComicView(rtlBook, 'dir', 'rtl', { declaredDir: 'rtl' });
  assert.equal(rtlBook.comicView, undefined, 'picking what the book declares stores nothing');
  writeComicView(rtlBook, 'dir', 'ltr', { declaredDir: 'rtl' });
  assert.deepEqual(rtlBook.comicView, { d: 'l' });
  assert.equal(resolveComicView(rtlBook.comicView, { declaredDir: 'rtl' }).rtl, false);
  assert.equal(resolveComicView({}, { declaredDir: 'rtl' }).rtl, true);
  assert.equal(resolveComicView({}, { declaredDir: '' }).rtl, false);
  const plain = {};
  writeComicView(plain, 'dir', 'rtl');
  assert.deepEqual(plain.comicView, { d: 'r' });
});

test('double page only on wide screens; very tall narrow pages pick the webtoon mode unless overridden', () => {
  assert.equal(isWideView(1280, 760), true);
  assert.equal(isWideView(390, 780), false);
  assert.equal(isWideView(600, 300), false, 'too narrow for two pages');
  const wide = resolveComicView({}, { wide: true }), narrow = resolveComicView({}, { wide: false });
  assert.equal(wide.double, true); assert.equal(narrow.double, false); assert.equal(narrow.doubleSet, true);
  assert.equal(resolveComicView({ pg: 1 }, { wide: true }).double, false);
  const tall = [{ w: 800, h: 4000 }, { w: 800, h: 3600 }, { w: 800, h: 5000 }, { w: 1200, h: 1700 }];
  assert.equal(pickWebtoon(tall), true);
  assert.equal(pickWebtoon(tall.slice(0, 2)), false, 'needs a few known pages');
  assert.equal(pickWebtoon([{ w: 1200, h: 1700 }, { w: 1200, h: 1700 }, { w: 800, h: 4000 }]), false);
  assert.equal(resolveComicView({}, { sizes: tall }).mode, 'webtoon');
  assert.equal(resolveComicView({}, { sizes: tall }).auto, true);
  assert.equal(resolveComicView({ m: 'p' }, { sizes: tall }).autoMode, 'webtoon');
  assert.equal(resolveComicView({ m: 'p' }, { sizes: tall }).mode, 'paged');
});

test('pages and sizes: the first image of a page, crop permille, landscape spreads', () => {
  assert.equal(comicPageImage({ content: '⟦img:12⟧' }), 12);
  assert.equal(comicPageImage({ content: '文字页' }), 0);
  assert.deepEqual(croppedSize({ w: 1000, h: 2000 }, [100, 50, 100, 50]), { w: 900, h: 1600 });
  assert.equal(isLandscape({ w: 2000, h: 1400 }), true);
  assert.equal(isLandscape({ w: 1400, h: 1400 }), false);
  assert.equal(isLandscape(null), false);
});

test('spreads: the cover alone, then pairs; a landscape page alone; the shift moves the pairing by one', () => {
  assert.deepEqual(planSpreads(5), [[0], [1], [2], [3], [4]]);
  assert.deepEqual(planSpreads(6, { double: true }), [[0], [1, 2], [3, 4], [5]]);
  assert.deepEqual(planSpreads(6, { double: true, shift: true }), [[0], [1], [2, 3], [4, 5]]);
  const wideAt = new Set([3]);
  assert.deepEqual(planSpreads(7, { double: true, landscape: i => wideAt.has(i) }), [[0], [1, 2], [3], [4, 5], [6]]);
  assert.deepEqual(planSpreads(6, { double: true, landscape: i => i === 2 }), [[0], [1], [2], [3, 4], [5]], 'the page before a spread cannot pair across it');
  const spreads = planSpreads(6, { double: true });
  assert.equal(spreadOf(spreads, 0), 0); assert.equal(spreadOf(spreads, 2), 1); assert.equal(spreadOf(spreads, 4), 2); assert.equal(spreadOf(spreads, 99), 3);
  assert.deepEqual(planSpreads(0, { double: true }), []);
});

test('spread layout: pages share a height; fit page, width, height and original size', () => {
  const view = { w: 1000, h: 700 }, pages = [{ w: 700, h: 1000 }, { w: 1400, h: 2000 }];
  const page = spreadLayout(pages, view, 'page');
  assert.equal(page.h, 700); assert.equal(Math.round(page.w), 980);
  assert.deepEqual(page.parts.map(p => Math.round(p.x)), [0, 490]);
  const gap = spreadLayout(pages, view, 'page', 20);
  assert.equal(Math.round(gap.parts[1].x - gap.parts[0].w), 20, 'the gap sits between the two pages');
  assert.ok(gap.w <= view.w + 0.01 && gap.h <= view.h + 0.01);
  const width = spreadLayout([{ w: 1000, h: 3000 }], view, 'width');
  assert.equal(width.w, 1000); assert.equal(width.h, 3000);
  const height = spreadLayout([{ w: 3000, h: 1000 }], view, 'height');
  assert.equal(height.h, 700); assert.equal(height.w, 2100);
  const orig = spreadLayout([{ w: 600, h: 900 }], view, 'orig');
  assert.deepEqual([orig.w, orig.h], [600, 900]);
  assert.equal(spreadLayout([null], view, 'page').h, 700, 'an unknown size gets a portrait placeholder');
});

test('pan: content smaller than the view is placed by the alignment; larger content is clamped to its edges', () => {
  const view = { w: 400, h: 800 };
  assert.deepEqual(clampPan({ w: 400, h: 600 }, view, { x: 50, y: 50 }, 'top'), { x: 0, y: 0 });
  assert.deepEqual(clampPan({ w: 400, h: 600 }, view, { x: 0, y: 0 }, 'center'), { x: 0, y: 100 });
  assert.deepEqual(clampPan({ w: 400, h: 600 }, view, { x: 0, y: 0 }, 'bottom'), { x: 0, y: 200 });
  assert.deepEqual(clampPan({ w: 800, h: 1600 }, view, { x: 100, y: -5000 }), { x: 0, y: -800 });
  assert.equal(overflows({ w: 400, h: 800 }, view), false);
  assert.equal(overflows({ w: 400, h: 1200 }, view), true);
  // 翻到一屏：往后从顶端与起始边，往回从末尾
  assert.deepEqual(landPan({ w: 800, h: 1600 }, view), { x: 0, y: 0 });
  assert.deepEqual(landPan({ w: 800, h: 1600 }, view, { rtl: true }), { x: -400, y: 0 }, 'right-to-left starts at the right edge');
  assert.deepEqual(landPan({ w: 800, h: 1600 }, view, { back: true }), { x: -400, y: -800 });
});

test('a zoomed page scrolls inside the spread first and only reports the edge', () => {
  const view = { w: 400, h: 800 }, tall = { w: 400, h: 1600 };
  const a = panStep(tall, view, { x: 0, y: 0 }, 1);
  assert.deepEqual(a, { x: 0, y: -720 });
  const b = panStep(tall, view, a, 1);
  assert.deepEqual(b, { x: 0, y: -800 });
  assert.equal(panStep(tall, view, b, 1), null, 'at the bottom the next step turns the page');
  assert.deepEqual(panStep(tall, view, b, -1), { x: 0, y: -80 });
  assert.equal(panStep({ w: 400, h: 800 }, view, { x: 0, y: 0 }, 1), null, 'nothing to scroll: turn right away');
  // 横向也超出：到底后按方向横挪、回到顶
  const big = { w: 800, h: 1600 };
  assert.deepEqual(panStep(big, view, { x: 0, y: -800 }, 1), { x: -360, y: 0 });
  assert.deepEqual(panStep(big, view, { x: -400, y: -800 }, 1, { rtl: true }), { x: -40, y: 0 });
  assert.deepEqual(zoomAt({ x: 0, y: 0 }, 1, 2, { x: 100, y: 100 }), { x: -100, y: -100 });
  assert.equal(atEdgeFor(big, view, { x: -400, y: 0 }, -60), true, 'swiping left at the right edge');
  assert.equal(atEdgeFor(big, view, { x: -100, y: 0 }, -60), false);
  assert.equal(atEdgeFor({ w: 400, h: 1600 }, view, { x: 0, y: 0 }, 60), true, 'no horizontal overflow');
});

test('webtoon: width by percent or the screen up to 800 px, page tops with gaps, page at a scroll offset', () => {
  assert.equal(webtoonWidth(390, null), 390);
  assert.equal(webtoonWidth(1280, null), 800);
  assert.equal(webtoonWidth(1280, 50), 640);
  const tops = webtoonTops([100, 200, 300], 10);
  assert.deepEqual(tops, [0, 110, 320]);
  assert.equal(pageAtY(tops, 0), 0); assert.equal(pageAtY(tops, 109), 0); assert.equal(pageAtY(tops, 110), 1); assert.equal(pageAtY(tops, 5000), 2);
});

test('white borders are found per side, capped, and a blank or borderless page is not cropped', () => {
  const w = 100, h = 100;
  const make = (inked) => { const d = new Uint8ClampedArray(w * h * 4).fill(255); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inked(x, y)) { const k = (y * w + x) * 4; d[k] = d[k + 1] = d[k + 2] = 20; } return d; };
  assert.deepEqual(trimBox(make((x, y) => x >= 10 && x < 90 && y >= 5 && y < 80), w, h), [50, 100, 200, 100]);
  assert.deepEqual(trimBox(make(() => true), w, h), [0, 0, 0, 0]);
  assert.deepEqual(trimBox(make(() => false), w, h), [0, 0, 0, 0], 'an all-white page stays whole');
  assert.deepEqual(trimBox(make((x, y) => x >= 45 && x < 55 && y >= 45 && y < 55), w, h), [250, 250, 250, 250], 'at most a quarter per side');
  // 只有一两个噪点不算画
  assert.deepEqual(trimBox(make((x, y) => (x >= 10 && x < 90 && y >= 10 && y < 90) || (x === 2 && y === 2)), w, h), [100, 100, 100, 100]);
});

test('the size and crop cache in the book record round-trips and drops bad values', () => {
  const read = readComicPages({ s: { 1: [800, 1200], 2: [0, 5], x: [1, 1] }, c: { 1: [10, 0, 10, 0], 2: [900, 0, 0, 0] } });
  assert.deepEqual([...read.sizes], [[1, { w: 800, h: 1200 }]]);
  assert.deepEqual([...read.crops], [[1, [10, 0, 10, 0]]]);
  assert.deepEqual(writeComicPages(read), { s: { 1: [800, 1200] }, c: { 1: [10, 0, 10, 0] } });
  assert.deepEqual(readComicPages(undefined).sizes.size, 0);
});

test('ComicInfo.xml: title, series, number, writer, summary and right-to-left manga', () => {
  const xml = `<?xml version="1.0"?><ComicInfo xmlns:xsi="x"><Title>第一话 &amp; 序</Title><Series>示例系列</Series><Number>3</Number><Volume>1</Volume>
    <Writer>某作者</Writer><Summary><![CDATA[一段<简介> & 说明]]></Summary><Manga>YesAndRightToLeft</Manga></ComicInfo>`;
  assert.deepEqual(parseComicInfo(xml), { title: '第一话 & 序', series: '示例系列', number: '3', volume: '1', writer: '某作者', summary: '一段 & 说明', rtl: true });
  assert.equal(parseComicInfo('<root/>'), null);
  assert.equal(parseComicInfo(undefined), null);
  assert.equal(parseComicInfo('<ComicInfo><Manga>Yes</Manga></ComicInfo>'), null, 'plain "Yes" does not say the direction');
});

test('import extras: sizes from image headers, title and author from ComicInfo, declared direction', () => {
  const images = [{ n: 1, bytes: png(1200, 1700), mime: 'image/png' }, { n: 2, bytes: png(2400, 1700), mime: 'image/png' }, { n: 3, bytes: new Uint8Array(4), mime: '' }];
  const cbz = comicImportExtras({ images, comicInfoXml: '<ComicInfo><Series>示例系列</Series><Number>3</Number><Writer>某作者</Writer><Manga>YesAndRightToLeft</Manga></ComicInfo>' }, { fileTitle: 'file' });
  assert.deepEqual(cbz.pages, { s: { 1: [1200, 1700], 2: [2400, 1700] } });
  assert.equal(cbz.title, '示例系列 #3'); assert.equal(cbz.author, '某作者'); assert.equal(cbz.dir, 'rtl');
  assert.deepEqual(cbz.info, { series: '示例系列', number: '3', writer: '某作者' });
  const epub = comicImportExtras({ images: [], title: '书名', author: '作者', pageProgression: 'rtl' }, { fileTitle: 'file' });
  assert.deepEqual([epub.title, epub.author, epub.dir, epub.info], ['书名', '作者', 'rtl', null]);
  assert.equal(comicImportExtras({ images: [] }, { fileTitle: 'file' }).title, 'file');
  assert.equal(comicImportExtras({ images: [], pageProgression: 'ltr' }).dir, '');
});

test('book info shows the ComicInfo rows escaped; nothing without ComicInfo', () => {
  const html = comicInfoMarkup({ series: '<b>系列</b>', number: '3', summary: '简介' }, esc);
  assert.match(html, /<dt>系列<\/dt><dd>&lt;b&gt;系列&lt;\/b&gt;<\/dd>/);
  assert.match(html, /<dt>话<\/dt><dd>3<\/dd>/);
  assert.match(html, /sd-reader-comicinfo-summary">简介</);
  assert.equal(comicInfoMarkup(null, esc), '');
});

test('the comic quick drawer: paged rows or webtoon rows; double page greys out on narrow screens', () => {
  const paged = renderComicQuick({ ...resolveComicView({ d: 'r', sh: 1 }, { wide: true }), widthNow: null });
  for (const re of [/data-key="mode" data-v="paged"[^>]*class="active"/, /data-key="dir" data-v="rtl"[^>]*class="active"/, /data-key="pages" data-v="2"[^>]*class="active"/,
    /data-key="fit" data-v="page"[^>]*class="active"/, /data-key="align" data-v="center"[^>]*class="active"/, /data-act="comic-range" data-key="gap"/, /data-key="shift"[^>]* checked/, /data-key="crop"/]) assert.match(paged, re);
  assert.doesNotMatch(paged, /data-key="width"/);
  const narrow = renderComicQuick(resolveComicView({}, { wide: false }));
  assert.match(narrow, /data-key="pages" data-v="1"[^>]* disabled/);
  assert.match(narrow, /data-key="shift"[^>]* disabled/);
  const strip = renderComicQuick({ ...resolveComicView({ m: 'w' }, {}), widthNow: 62 });
  assert.match(strip, /data-key="width"[^>]*value="62"/);
  assert.doesNotMatch(strip, /data-key="dir"|data-key="fit"|data-key="pages"/);
  assert.equal(renderComicQuick(null), '');
  // 设置抽屉：漫画是主题卡与漫画几行，没有字号、间距与「更多设置」（本书主题 2026-12-02 去掉）
  const quick = renderReaderSettings({ readerThemes: [], books: [] }, { id: 'c' }, { ui: {}, info: { comic: true, comicView: resolveComicView({}, { wide: true }) } }, esc).quick;
  assert.match(quick, /data-act="theme"[\s\S]*data-key="mode"/);
  assert.doesNotMatch(quick, /book-theme/);
  assert.doesNotMatch(quick, /fontSizePx|data-act="preset"|data-act="sheet"/);
});

test('the size and crop cache is patched onto the book record without touching the text or savedAt', async () => {
  const idb = installMemoryIndexedDB(); store.configureBlobStoreAccount();
  try {
    await store.putBook('c', { meta: { title: 'c', mode: 'comic' }, fullText: '第 1 页', chapters: [{ title: '第 1 页', content: '⟦img:1⟧' }], comicInfo: { series: 's' } });
    const before = await store.getBook('c');
    assert.equal(await store.patchBookRecord('c', { comicPages: { s: { 1: [800, 1200] }, c: { 1: [0, 10, 0, 10] } } }), true);
    const after = await store.getBook('c');
    assert.deepEqual(after.comicPages, { s: { 1: [800, 1200] }, c: { 1: [0, 10, 0, 10] } });
    assert.equal(after.savedAt, before.savedAt, 'not a content change');
    assert.deepEqual([after.fullText, after.chapters, after.comicInfo], [before.fullText, before.chapters, before.comicInfo]);
    assert.equal(await store.patchBookRecord('missing', { comicPages: {} }), false, 'no record is created for a deleted book');
    assert.equal(await store.getBook('missing'), undefined);
  } finally { idb.restore(); store.configureBlobStoreAccount(); }
});

test('a tap acts at once: no double-tap zoom, so the middle toggles the bar without waiting', async () => {
  const { readFile } = await import('node:fs/promises');
  const view = await readFile(new URL('../features/reader/qianmu-reader-comic-view.js', import.meta.url), 'utf8');
  const tap = view.slice(view.indexOf('    tap(event) {'), view.indexOf('    setComic()'));
  assert.match(tap, /if \(zone\) turn\(st\.rtl \? -zone : zone\); else toggleBar\(\);/);
  assert.doesNotMatch(view, /setTimeout\([^)]*DOUBLE|pendingTap|TAP_ZOOM/, 'no tap is held back for a second tap');
});

test('the frame around the page layer keeps its height, or the clipped page shows blank', async () => {
  const source = await (await import('node:fs/promises')).readFile(new URL('../features/reader/qianmu-reader-comic-view.js', import.meta.url), 'utf8');
  assert.match(source, /\.qm-cv-frame\{height:100%;\}/); assert.match(source, /frame\.className = 'qm-cv-frame'/);
});
