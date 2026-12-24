// S4 分页与滚动（方案 5.4、5.5）：页数、偏移落在第几页、一页上的首字与末字（模拟矩形）；
// rtl（竖排右起）下点按、按键、滑动的方向；滚动窗口最多挂 3 个单元、摘下时释放图片地址；竖排 EPUB 夹具的排法。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readerLayout, sameLayout, pageGeometry, pageCount, pageOf, pageTransform, pageRange,
  tapTurn, keyTurn, swipeTurn, wheelTurn, windowPlan, releasableImages, layoutCss, WINDOW_UNITS,
} from '../features/reader/qianmu-reader-paginator.js';
import { buildEpub, parseFixture, xhtml, filler } from './helpers/epub-fixture.mjs';

/* ── 模拟多栏：一行 lineChars 个字，一页 linesPerPage 行，页宽 pageW、栏间距 gap ── */
// 横排：第 g 个字在第 floor(g/每页字数) 页，那一页从 page*stride 起；行内每字 charW 宽。
function columnBook({ lengths, lineChars = 10, linesPerPage = 4, charW = 20, gap = 48, vertical = false }) {
  const pageExtent = lineChars * charW;
  const geo = pageGeometry({ width: vertical ? 300 : pageExtent, height: vertical ? pageExtent : 300, writing: vertical ? 'vertical-rl' : 'horizontal-tb', gap });
  const perPage = lineChars * linesPerPage;
  const items = [];
  let at = 0;
  for (const length of lengths) { items.push({ start: at, length, atom: false }); at += length + 1; }   // 段与段之间一个虚拟 \n
  const total = at - 1;
  const glyph = g => ({ a0: Math.floor(g / perPage) * geo.stride + (g % lineChars) * charW, a1: Math.floor(g / perPage) * geo.stride + (g % lineChars + 1) * charW });
  // 一项的起止：起点＝它第一个字所在那一栏的起边（多于一行时）；止点＝最后一个字所在那一栏的止边
  const span = i => {
    const it = items[i], first = glyph(it.start), last = glyph(it.start + it.length - 1);
    const pageOfFirst = Math.floor(it.start / perPage), pageOfLast = Math.floor((it.start + it.length - 1) / perPage);
    const multiLine = Math.floor(it.start / lineChars) !== Math.floor((it.start + it.length - 1) / lineChars);
    return { a0: multiLine ? pageOfFirst * geo.stride : first.a0, a1: multiLine ? pageOfLast * geo.stride + geo.extent : last.a1 };
  };
  const char = (i, k) => glyph(items[i].start + k);
  return { geo, items, total, span, char, perPage, pagesFor: () => pageCount(glyph(total).a0, geo) };
}

test('page count comes from where the end marker lands; positions map to pages by the stride', () => {
  const geo = pageGeometry({ width: 600, height: 800, gap: 48 });
  assert.equal(geo.stride, 648);
  assert.equal(pageCount(0, geo), 1, 'an empty unit still has one page');
  assert.equal(pageCount(600, geo), 1, 'the marker at the bottom of the first column');
  assert.equal(pageCount(648, geo), 2);
  assert.equal(pageCount(648 * 4 + 10, geo), 5);
  assert.equal(pageOf(647.6, geo, 5), 1, 'sub-pixel rounding lands on the next page');
  assert.equal(pageOf(648 * 9, geo, 5), 4, 'clamped to the last page');
  assert.equal(pageTransform(3, geo), 'translate3d(-1944px,0,0)');
  const v = pageGeometry({ width: 600, height: 800, writing: 'vertical-rl' });
  assert.equal(v.vertical, true); assert.equal(v.stride, 848, 'vertical columns run down the page height');
  assert.equal(pageTransform(2, v), 'translate3d(0,-1696px,0)');
});

test('the first and last character of a page, found by binary search over item and glyph rects', () => {
  const book = columnBook({ lengths: [25, 50, 7, 60] });   // 每页 40 字
  const { geo, items, total, span, char } = book;
  const at = p => pageRange(items, total, p, geo, span, char);
  assert.deepEqual(at(0), { start: 0, end: 40 }, 'page 0 ends after its 40th glyph (inside the second paragraph)');
  assert.deepEqual(at(1), { start: 40, end: 80 });
  assert.equal(at(1).start, 40, 'the page start is the glyph that opens the column, not the paragraph start');
  assert.deepEqual(at(2), { start: 80, end: 120 });
  assert.deepEqual(at(3), { start: 120, end: total }, 'the last page runs to the end of the unit');
  // 偏移落在哪一页（落位用）：字的起边所在的页
  for (const off of [0, 39, 40, 85, 125]) {
    const item = items.findLast(it => it.start <= off);
    assert.equal(pageOf(char(items.indexOf(item), off - item.start).a0, geo, book.pagesFor()), Math.floor(off / book.perPage), `offset ${off}`);
  }
});

test('vertical pages are measured along the column axis just the same', () => {
  const book = columnBook({ lengths: [30, 30, 30], vertical: true });
  assert.deepEqual(pageRange(book.items, book.total, 1, book.geo, book.span, book.char), { start: 40, end: 80 });
});

test('items that are not laid out (display:none) are skipped; an image cut by the page start counts from after it', () => {
  const geo = pageGeometry({ width: 100, height: 100, gap: 0 });
  const items = [{ start: 0, length: 5 }, { start: 6, length: 3 }, { start: 10, length: 1, atom: true }, { start: 11, length: 4 }];
  const rects = [{ a0: 0, a1: 50 }, null, { a0: 80, a1: 130 }, { a0: 130, a1: 170 }];
  const span = i => rects[i];
  const char = (i, k) => ({ 0: { a0: k * 10, a1: k * 10 + 10 }, 3: { a0: 130 + k * 10, a1: 140 + k * 10 } }[i]);
  assert.deepEqual(pageRange(items, 15, 0, geo, span, char), { start: 0, end: 10 }, 'page 0 ends before the image that spills over');
  assert.deepEqual(pageRange(items, 15, 1, geo, span, char), { start: 11, end: 15 }, 'page 1 starts after the image that began on page 0');
  assert.deepEqual(pageRange([], 0, 0, geo, span, char), { start: 0, end: 0 });
});

test('taps: left and right thirds turn, the middle does not; rtl swaps the sides', () => {
  assert.equal(tapTurn(10, 0, 400), -1); assert.equal(tapTurn(390, 0, 400), 1); assert.equal(tapTurn(200, 0, 400), 0);
  assert.equal(tapTurn(119, 0, 400), -1); assert.equal(tapTurn(121, 0, 400), 0); assert.equal(tapTurn(281, 0, 400), 1);
  assert.equal(tapTurn(10, 0, 400, true), 1, 'vertical right-to-left: the next page is on the left');
  assert.equal(tapTurn(390, 0, 400, true), -1);
  assert.equal(tapTurn(150, 100, 400), -1, 'measured from the reading area, not the window');
  assert.equal(tapTurn(10, 0, 0), 0);
});

test('keys: arrows follow the page direction, PageUp/PageDown and Space do not', () => {
  const ltr = k => keyTurn(k), rtl = k => keyTurn(k, { rtl: true });
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ', 'Enter', 'a'].map(ltr), [1, -1, 1, -1, 1, 0, 0]);
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' '].map(rtl), [-1, 1, 1, -1, 1]);
  assert.equal(keyTurn(' ', { shift: true }), -1, 'Shift+Space goes back');
});

test('swipes: a quick horizontal swipe turns, finger-left is next (finger-right under rtl); slow, short or slanted ones do not', () => {
  assert.equal(swipeTurn(-80, 5, 200), 1); assert.equal(swipeTurn(80, 5, 200), -1);
  assert.equal(swipeTurn(80, 5, 200, true), 1); assert.equal(swipeTurn(-80, 5, 200, true), -1);
  assert.equal(swipeTurn(-30, 0, 100), 0, 'too short');
  assert.equal(swipeTurn(-80, 70, 200), 0, 'too slanted (a scroll or a selection drag)');
  assert.equal(swipeTurn(-80, 0, 1200), 0, 'too slow (a long press)');
});

test('wheel: one burst turns one page; a pause of 250 ms starts the next', () => {
  let last = 0, turns = 0;
  for (let t = 1000; t < 2000; t += 16) { const [d, at] = wheelTurn(0, 30, t, last); last = at; if (d) turns++; }
  assert.equal(turns, 1, 'a trackpad flick of a second turns once');
  const [d] = wheelTurn(0, -30, last + 300, last);
  assert.equal(d, -1);
  assert.equal(wheelTurn(0, 2, 5000, 0)[0], 0, 'tiny deltas are ignored');
});

test('layout: paged by default for every book (also old ones); vertical only in paged mode; comics keep their own path', () => {
  const plain = { mode: 'paged', writing: 'horizontal-tb', rtl: false, continuous: true };
  assert.deepEqual(readerLayout({}, {}), plain, 'no setting yet → paged');
  assert.deepEqual(readerLayout({ readerMode: 'scroll' }, {}), { ...plain, mode: 'scroll' });
  const vbook = { writing: 'vertical-rl', pageProgression: 'rtl' };
  assert.deepEqual(readerLayout({}, vbook), { ...plain, writing: 'vertical-rl', rtl: true }, 'follows the book: vertical, pages right to left');
  assert.deepEqual(readerLayout({ writingMode: 'horizontal' }, vbook), plain, 'forced horizontal: an ordinary left-to-right book');
  assert.deepEqual(readerLayout({ readerMode: 'scroll' }, vbook).writing, 'horizontal-tb', 'scroll mode is always horizontal');
  assert.deepEqual(readerLayout({ writingMode: 'vertical-rl' }, {}), { ...plain, writing: 'vertical-rl', rtl: true }, 'forced vertical on a horizontal book');
  assert.deepEqual(readerLayout({ writingMode: 'vertical-lr' }, {}), { ...plain, writing: 'vertical-lr' }, 'left-to-right vertical pages left to right');
  assert.equal(readerLayout({}, { pageProgression: 'rtl' }).rtl, true, 'a horizontal book that declares rtl');
  assert.deepEqual(readerLayout({ readerMode: 'paged', writingMode: 'vertical-rl' }, { comic: true }), { mode: 'scroll', writing: 'horizontal-tb', rtl: false, continuous: false });
  assert.deepEqual(readerLayout({ readerMode: 'nonsense', writingMode: 'sideways' }, { writing: 'bogus' }), plain, 'unknown values fall back');
  assert.equal(sameLayout(plain, { ...plain }), true); assert.equal(sameLayout(plain, { ...plain, rtl: true }), false);
  assert.match(layoutCss({ writing: 'vertical-rl' }), /^@layer qm-base\{\.qm-paged img\{max-width:var\(--qm-page-w\) !important;max-height:var\(--qm-page-h\) !important;\}\}@layer qm-base\{[^@]*\}\}@layer qm-user\{\.qm-unit\{writing-mode:vertical-rl;\}\.qm-unit :where\(\.qm-html,\.qm-body\)\{writing-mode:inherit;\}\}$/,
    'vertical pages cap images to one page so a fixed book width cannot push them out of the frame');
  assert.match(layoutCss({}), /\.qm-paged \.qm-unit \*\{orphans:1 !important;widows:1 !important;\}/, 'single lines may stay at a page edge, so pages fill to the bottom');
  assert.doesNotMatch(layoutCss({ writing: 'horizontal-tb' }), /max-width/, 'horizontal sizing is left to the book and the base sheet');
  assert.match(layoutCss({ writing: 'expression(x)' }), /writing-mode:horizontal-tb/, 'only the three known values reach the stylesheet');
});

/* ── 滚动窗口：模拟一个滚动容器，单元有各自的高度，按 windowPlan 一步步补、摘 ── */
function scrollWindow(heights, { screen = 800 } = {}) {
  let mounted = [{ ch: 0 }], scrollTop = 0;
  const layoutOf = () => { let y = 0; return mounted.map(u => { const top = y; y += heights[u.ch]; return { ch: u.ch, top: top - scrollTop, bottom: y - scrollTop }; }); };
  const log = [];
  const settle = () => {
    for (let guard = 0; guard < 20; guard++) {
      const plan = windowPlan(layoutOf(), { top: 0, bottom: screen }, heights.length, screen);
      if (plan.drop != null) { if (plan.drop < mounted[0].ch + 1) scrollTop -= heights[plan.drop]; mounted = mounted.filter(u => u.ch !== plan.drop); log.push(`-${plan.drop}`); continue; }
      if (plan.load == null) return;
      if (plan.load < mounted[0].ch) { mounted.unshift({ ch: plan.load }); scrollTop += heights[plan.load]; } else mounted.push({ ch: plan.load });   // 补在上面：按它的高度补偿
      log.push(`+${plan.load}`);
    }
    throw new Error('window did not settle');
  };
  const height = () => mounted.reduce((s, u) => s + heights[u.ch], 0);
  return { settle, scrollBy: dy => { scrollTop = Math.max(0, Math.min(height() - screen, scrollTop + dy)); }, chs: () => mounted.map(u => u.ch), log, top: () => scrollTop, layoutOf };
}

test('scroll window: reading straight through ten chapters never keeps more than three mounted', () => {
  const w = scrollWindow(Array(10).fill(3000));
  w.settle();
  assert.deepEqual(w.chs(), [0], 'nothing more while the chapter end is over a screen away');
  w.scrollBy(1500); w.settle();
  assert.deepEqual(w.chs(), [0, 1], 'the next chapter is ready a screen before the end comes into view');
  let max = 0;
  for (let i = 0; i < 400; i++) { w.scrollBy(80); w.settle(); max = Math.max(max, w.chs().length); }
  assert.ok(max <= WINDOW_UNITS, `at most ${WINDOW_UNITS} after each step (saw ${max})`);
  const here = w.layoutOf().find(u => u.top <= 0 && u.bottom > 0);
  assert.ok(w.chs().includes(here.ch - 1) || here.ch === 0, 'the chapter above stays for a quick look back');
  assert.ok(w.log.some(x => x.startsWith('-')), 'chapters behind are unmounted');
});

test('scroll window: scrolling back up loads the chapter above and keeps the view still', () => {
  const w = scrollWindow(Array(10).fill(3000));
  w.settle();
  for (let i = 0; i < 150; i++) { w.scrollBy(80); w.settle(); }   // 读到第 4 章
  const viewCh = () => w.layoutOf().find(u => u.top <= 0 && u.bottom > 0).ch;
  const before = viewCh();
  for (let i = 0; i < 60; i++) { w.scrollBy(-80); w.settle(); assert.ok(w.chs().length <= WINDOW_UNITS); }
  assert.ok(viewCh() <= before, 'still reading in place after loads above');
  assert.ok(w.chs()[0] < before - 1 || w.chs()[0] === 0, 'the chapter above the one in view was loaded');
});

test('scroll window: several tiny chapters on one screen may hold four, never five', () => {
  const w = scrollWindow([200, 150, 120, 180, 3000, 3000]);
  w.settle();
  assert.ok(w.chs().length <= WINDOW_UNITS + 1, `${w.chs().length} mounted`);
  for (let i = 0; i < 40; i++) { w.scrollBy(60); w.settle(); assert.ok(w.chs().length <= WINDOW_UNITS + 1); }
});

test('unmounting a unit releases only the image URLs nobody else uses', () => {
  const created = new Map([[1, 'u1'], [2, 'u2'], [3, 'u3'], [4, 'u4']]);
  const gone = new Set([1, 2, 3, 5]);
  assert.deepEqual(releasableImages(gone, [new Set([2])], new Set([3]), created), [1], '2 is shown in another unit, 3 is a CSS background, 5 never got a URL');
  assert.deepEqual(releasableImages(new Set(), [], new Set(), created), []);
  assert.deepEqual(releasableImages(undefined, [], new Set(), created), []);
});

/* ── 竖排夹具：书的 CSS 在 html 上写 writing-mode，spine 声明从右往左 ── */
test('a vertical EPUB fixture is detected as vertical right-to-left and pages right to left; forcing horizontal flips it back', async () => {
  const css = 'html{writing-mode:vertical-rl;-epub-writing-mode:vertical-rl;}p{text-indent:1em;}';
  const buffer = await buildEpub({
    files: {
      'OEBPS/style.css': css,
      'OEBPS/c1.xhtml': xhtml(`<h1>第一章</h1><p>${filler(1, 300)}</p><p>${filler(2, 300)}</p>`, { head: '<link rel="stylesheet" href="style.css" type="text/css"/>' }),
      'OEBPS/c2.xhtml': xhtml(`<h1>第二章</h1><p>${filler(3, 400)}</p>`, { head: '<link rel="stylesheet" href="style.css" type="text/css"/>' }),
    },
    manifest: [{ id: 'css', href: 'style.css', type: 'text/css' }, { id: 'c1', href: 'c1.xhtml', type: 'application/xhtml+xml' }, { id: 'c2', href: 'c2.xhtml', type: 'application/xhtml+xml' }],
    spine: [{ idref: 'c1' }, { idref: 'c2' }],
    spineAttrs: ' page-progression-direction="rtl"',
  });
  const book = await parseFixture(buffer);
  assert.equal(book.writing, 'vertical-rl'); assert.equal(book.pageProgression, 'rtl');
  const layout = readerLayout({}, book);
  assert.deepEqual(layout, { mode: 'paged', writing: 'vertical-rl', rtl: true, continuous: true });
  assert.equal(tapTurn(20, 0, 400, layout.rtl), 1, 'tapping the left side goes forward');
  assert.equal(keyTurn('ArrowLeft', { rtl: layout.rtl }), 1);
  assert.equal(readerLayout({ writingMode: 'horizontal' }, book).rtl, false);
});
