// 伴读的漫画视图（R4）。外壳（顶栏、底栏、抽屉）由宿主常驻；这里只管 .sd-reader-article 里的影子根。
// 与书视图（-view.js）同一套对外接口（mount、goTo、tap、location、destroy…），文字相关的几样（划线、选区、注释）是空的。
//
// 翻页：一屏（单页或双页）的几张图换进同一个容器，外壳与容器都不重建；前后两屏的图先解码好，远的放掉。
// 缩放：整屏一个 transform（平移＋缩放）；放大或图比屏大时，翻页先在这一屏里挪，挪到边上才翻。
// 条漫：各页按宽度排成一列在滚动容器里滚，靠近视口才取图、远了放掉。
// 坐标：一页＝一章；位置报的是这一屏看到的最后一页（双页时是两页里靠后的那页），偏移 0 到本页末。
import { safeImageBlob, imageNaturalSize } from './qianmu-reader-media.js';
import { keyTurn, swipeTurn, wheelTurn, tapTurn } from './qianmu-reader-paginator.js';
import {
  resolveComicView, isWideView, comicPageImage, croppedSize, isLandscape, planSpreads, spreadOf, spreadLayout,
  clampPan, overflows, landPan, panStep, zoomAt, atEdgeFor, webtoonWidth, webtoonTops, pageAtY, trimBox,
  readComicPages, writeComicPages, COMIC_ZOOM_MAX,
} from './qianmu-reader-comic-layout.js';

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const COVERED = '.sd-reader-panel.open, .sd-reader-sheet:not([hidden]), .sd-reader-morepage:not([hidden]), .sd-reader-noteoverlay:not([hidden])';
const modalOpen = () => {
  try { return !!document.querySelector('dialog:modal'); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; return !!document.querySelector('dialog.popup[open]'); }
};
const now = () => performance.now();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const DOUBLE_TAP_MS = 300;
const TAP_ZOOM = 2.5;
const SHOW_WAIT_MS = 400;     // 没预载过的那屏最多等多久图再换上
const FALLBACK = { w: 1000, h: 1414 };

const SHEET = `:host{display:block;height:100%;}
.qm-cv{position:relative;width:100%;height:100%;overflow:hidden;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;}
.qm-cv-spread{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;}
.qm-cv-spread.qm-anim{transition:transform .18s ease-out;}
.qm-cv-pg,.qm-wt-pg{position:absolute;top:0;overflow:hidden;}
.qm-cv-pg img,.qm-wt-pg img{position:absolute;display:block;max-width:none;max-height:none;pointer-events:none;-webkit-user-drag:none;user-select:none;}
.qm-cv-text{position:absolute;inset:0;overflow:hidden;padding:7%;box-sizing:border-box;white-space:pre-wrap;line-height:1.7;color:inherit;}
.qm-wt{position:relative;margin:0 auto;}
.qm-wt-pg{position:relative;margin:0 auto;}
.qm-wt-end{height:96px;}`;

/**
 * opts:
 *   book    { id, chapters, pages（书记录 comicPages）, dir（书声明的方向 'rtl' 或空） }
 *   store   { image(n) → Promise<Blob> }
 *   state() → 这本书存着的设置（meta.comicView）
 *   onLocation({ start, end })      位置变了（start.ch＝end.ch＝这一屏最后一页；条漫时 start 是视口中间那页、end 是底边那页）
 *   onCache(pages)                  量到新的图片尺寸或裁边（书记录 comicPages 的样子），宿主写回
 *   toggleBar()                     点中间（等过双击判定之后）收放底栏
 *   onError(error)
 */
export function createComicView(opts) {
  const { book, store } = opts;
  const onLocation = typeof opts.onLocation === 'function' ? opts.onLocation : () => {};
  const onError = typeof opts.onError === 'function' ? opts.onError : error => console.warn('[qianmu] comic view', error);
  const chapters = Array.isArray(book.chapters) ? book.chapters : [];
  const count = chapters.length;
  const pageImg = chapters.map(comicPageImage);
  const { sizes, crops } = readComicPages(book.pages);
  const host = document.createElement('div');
  host.className = 'sd-reader-book sd-reader-comic';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = SHEET;
  root.appendChild(style);
  const frame = document.createElement('div');
  root.appendChild(frame);

  let st = resolveComicView(opts.state?.(), { declaredDir: book.dir, sizes: [], wide: false });
  let article = null, scroller = null, destroyed = false, token = 0, built = '';
  let page = 0;                   // 当前页（翻页时是这一屏最后一页）
  let spreads = [], cur = 0, wanted = 0, spreadEl = null, base = null, z = 1, pos = { x: 0, y: 0 };
  let wt = null, wtEls = [], heights = [], tops = [], wtW = 0, wtBase = 0, wtAnchor = { i: 0, frac: 0 };
  let lastKey = '', lastLoc = null, lastSize = null;
  let persistTimer = 0, replanFrame = 0, scrollFrame = 0, resizeFrame = 0, preloadTimer = 0, pendingTap = null, animTimer = 0;
  let suppressTap = 0, lastWheel = 0, requested = false, stateKey = '';
  const imgs = new Map();         // 图号 → { url, el, job }
  const stats = { lastTurnMs: 0, lastShowMs: 0, preloaded: null, scanMs: 0 };
  const paged = () => st.mode === 'paged';
  const viewSize = () => ({ w: Math.max(1, scroller?.clientWidth || 1), h: Math.max(1, scroller?.clientHeight || 1) });
  const len = ch => String(chapters[ch]?.content || '').length;

  /* ── 图：取、解码、量尺寸与裁边、放掉 ── */

  const persistSoon = () => {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(flushCache, 1500);
  };
  function flushCache() {
    clearTimeout(persistTimer); persistTimer = 0;
    try { opts.onCache?.(writeComicPages({ sizes, crops })); } catch (error) { onError(error); }
  }
  const sizeOf = i => {
    const n = pageImg[i];
    if (!n) return FALLBACK;
    const s = sizes.get(n);
    if (!s) return null;
    const c = st.crop ? crops.get(n) : null;
    if (!c) return s;
    return croppedSize(s, st.mode === 'webtoon' ? [0, c[1], 0, c[3]] : c);   // 条漫只裁左右，上下要接缝
  };
  const landscape = i => isLandscape(sizeOf(i));

  function measureCrop(n, el) {
    const w0 = el.naturalWidth, h0 = el.naturalHeight;
    if (!w0 || !h0 || crops.has(n)) return false;
    try {
      const k = Math.min(1, 200 / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
      const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(el, 0, 0, w, h);
      crops.set(n, trimBox(ctx.getImageData(0, 0, w, h).data, w, h));
      persistSoon();
      return true;
    } catch (error) { onError(error); return false; }
  }
  // 解码后量到的尺寸与缓存不同（或缓存里没有）：记下，排法可能要变
  function noteSize(n, w, h) {
    if (!(w > 0 && h > 0)) return false;
    const old = sizes.get(n);
    if (old && old.w === w && old.h === h) return false;
    sizes.set(n, { w, h });
    persistSoon();
    return true;
  }

  function load(n) {
    const hit = imgs.get(n);
    if (hit) return hit.job;
    const rec = { url: null, el: null, job: null };
    imgs.set(n, rec);
    rec.job = (async () => {
      // 按文件头重新封成位图类型再取地址（库里的类型不可信，见 -media.js）
      const blob = await safeImageBlob(await store.image(n));
      if (!blob || destroyed || imgs.get(n) !== rec) return null;
      rec.url = URL.createObjectURL(blob);
      const el = new Image();
      el.decoding = 'async'; el.draggable = false; el.alt = '';
      el.src = rec.url;
      try { await el.decode(); }
      catch (error) { if (!el.naturalWidth) throw error; }   // 解码被打断但图已有尺寸：照常用
      if (destroyed || imgs.get(n) !== rec) return null;
      rec.el = el;
      let changed = noteSize(n, el.naturalWidth, el.naturalHeight);
      if (st.crop && measureCrop(n, el)) changed = true;
      if (changed) scheduleReplan();
      return el;
    })().catch(error => { onError(error); return null; });
    return rec.job;
  }
  function release(n) {
    const rec = imgs.get(n);
    if (!rec) return;
    imgs.delete(n);
    rec.el?.remove();
    if (rec.url) URL.revokeObjectURL(rec.url);
  }

  // 旧书的记录里没有尺寸：读各图的文件头补上（只读开头一段，不解码），补完按新尺寸重排一次
  async function scanSizes() {
    const missing = [...new Set(pageImg.filter(n => n && !sizes.has(n)))];
    if (!missing.length) return;
    const t0 = now();
    let changed = false;
    for (const n of missing) {
      if (destroyed) return;
      try {
        const blob = await store.image(n);
        if (!blob || typeof blob.slice !== 'function') continue;
        const size = imageNaturalSize(new Uint8Array(await blob.slice(0, 262144).arrayBuffer()));
        if (size && !sizes.has(n) && noteSize(n, size.w, size.h)) changed = true;
      } catch (error) { onError(error); }
    }
    stats.scanMs = now() - t0;
    if (changed && !destroyed) { refresh(); }
  }

  // 图的摆放：页框裁掉白边（裁边按千分比，条漫只裁左右），图按百分比放大、往左上挪
  function placeImg(box, n) {
    const img = box.querySelector('img');
    if (!img) return;
    let c = (st.crop && crops.get(n)) || [0, 0, 0, 0];
    if (st.mode === 'webtoon') c = [0, c[1], 0, c[3]];
    const [t, r, b, l] = c.map(v => v / 1000), kw = 1 - l - r, kh = 1 - t - b;
    img.style.width = `${100 / kw}%`; img.style.height = `${100 / kh}%`;
    img.style.left = `${-l / kw * 100}%`; img.style.top = `${-t / kh * 100}%`;
  }
  function pageBox(i, cls) {
    const box = document.createElement('div');
    box.className = cls;
    box.dataset.page = String(i);
    const n = pageImg[i];
    if (!n) {
      const text = document.createElement('div');
      text.className = 'qm-cv-text';
      text.textContent = String(chapters[i]?.content || '').replace(/⟦img:\d+⟧/g, '').trim();
      box.appendChild(text);
      return box;
    }
    const rec = imgs.get(n);
    if (rec?.el) { box.appendChild(rec.el); placeImg(box, n); }
    else if (cls === 'qm-cv-pg') {
      void load(n).then(el => { if (el && box.isConnected && !el.isConnected) { box.appendChild(el); placeImg(box, n); } });
    }
    return box;
  }

  /* ── 翻页模式 ── */

  const content = (zz = z) => ({ w: base.w * zz, h: base.h * zz });
  function apply() { if (spreadEl) spreadEl.style.transform = `translate3d(${pos.x}px,${pos.y}px,0) scale(${z})`; }
  function animate() {
    if (!spreadEl) return;
    spreadEl.classList.add('qm-anim');
    clearTimeout(animTimer);
    animTimer = setTimeout(() => spreadEl?.classList.remove('qm-anim'), 220);
  }
  function buildPaged() {
    const cv = document.createElement('div');
    cv.className = 'qm-cv qm-cv-paged';
    spreadEl = document.createElement('div');
    spreadEl.className = 'qm-cv-spread';
    cv.appendChild(spreadEl);
    frame.replaceChildren(cv);
    wt = null; wtEls = [];
    spreads = planSpreads(count, { double: st.double, shift: st.shift, landscape });
    cur = wanted = spreadOf(spreads, page);
  }
  // 这一屏的各页按显示顺序摆好（右到左时倒过来），算大小；keep：保留缩放与位置（只夹回范围）
  function layoutSpread({ back = false, keep = false } = {}) {
    if (!spreadEl || !spreads.length) return;
    const v = viewSize(), boxes = [...spreadEl.children];
    base = spreadLayout(boxes.map(b => sizeOf(Number(b.dataset.page))), v, st.fit, st.gap);
    spreadEl.style.width = `${base.w}px`; spreadEl.style.height = `${base.h}px`;
    boxes.forEach((box, k) => {
      const p = base.parts[k], i = Number(box.dataset.page);
      box.style.left = `${p.x}px`; box.style.width = `${p.w}px`; box.style.height = `${p.h}px`;
      if (pageImg[i]) placeImg(box, pageImg[i]);
      else box.style.fontSize = `${p.h / 1414 * 30}px`;
    });
    if (keep) pos = clampPan(content(), v, pos, st.align);
    else { z = 1; pos = landPan(content(), v, { back, rtl: st.rtl, align: st.align }); }
    apply();
  }
  function fillSpread() {
    const sp = spreads[cur] || [];
    spreadEl.replaceChildren(...(st.rtl ? [...sp].reverse() : sp).map(i => pageBox(i, 'qm-cv-pg')));
  }
  async function show(idx, { back = false } = {}) {
    if (!spreads.length) return false;
    const my = ++token, t0 = now();
    const target = Math.max(0, Math.min(spreads.length - 1, idx));
    wanted = target;
    const jobs = spreads[target].map(i => (pageImg[i] ? load(pageImg[i]) : null)).filter(Boolean);
    stats.preloaded = spreads[target].every(i => !pageImg[i] || !!imgs.get(pageImg[i])?.el);
    await Promise.race([Promise.all(jobs), wait(SHOW_WAIT_MS)]);
    if (my !== token || destroyed || !paged() || !spreadEl) return false;
    const t1 = now();
    cur = target;
    page = spreads[cur][spreads[cur].length - 1];
    closeTap();
    fillSpread();
    layoutSpread({ back });
    stats.lastTurnMs = now() - t1; stats.lastShowMs = now() - t0;
    signalTurn();
    report();
    schedulePreload();
    return true;
  }
  // 前后两屏的图先解码；其余的放掉（正在等着换上的那屏也不放）
  function schedulePreload() {
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(() => {
      if (destroyed || !paged()) return;
      const keep = new Set();
      for (const k of [cur, cur + 1, cur - 1, cur + 2, wanted]) for (const i of spreads[k] || []) if (pageImg[i]) keep.add(pageImg[i]);
      for (const n of [...imgs.keys()]) if (!keep.has(n)) release(n);
      for (const n of keep) void load(n);
    }, 0);
  }

  /* ── 条漫 ── */

  // 观察者要以滚动容器为根：挂到新外壳时重建
  let nearObs = null, farObs = null;
  function observeWebtoon() {
    nearObs?.disconnect(); farObs?.disconnect(); nearObs = farObs = null;
    if (!wt || !scroller || typeof IntersectionObserver !== 'function') { wtEls.forEach((_, i) => attach(i)); return; }
    nearObs = new IntersectionObserver(entries => { for (const e of entries) if (e.isIntersecting) attach(Number(e.target.dataset.page)); }, { root: scroller, rootMargin: '200% 0px' });
    farObs = new IntersectionObserver(entries => { for (const e of entries) if (!e.isIntersecting) detach(Number(e.target.dataset.page)); }, { root: scroller, rootMargin: '600% 0px' });
    for (const el of wtEls) { nearObs.observe(el); farObs.observe(el); }
  }
  function attach(i) {
    const el = wtEls[i], n = pageImg[i];
    if (!el || !n || el.querySelector('img')) return;
    void load(n).then(img => { if (img && wtEls[i] === el && !img.isConnected) { el.appendChild(img); placeImg(el, n); } });
  }
  function detach(i) { const n = pageImg[i]; if (n && wtEls[i]) release(n); }
  function buildWebtoon() {
    spreadEl = null; base = null; z = 1;
    wt = document.createElement('div');
    wt.className = 'qm-cv qm-wt';
    wtEls = chapters.map((_, i) => pageBox(i, 'qm-wt-pg'));
    const end = document.createElement('div');
    end.className = 'qm-wt-end';
    wt.append(...wtEls, end);
    frame.replaceChildren(wt);
    for (const n of [...imgs.keys()]) release(n);
    wtAnchor = { i: page, frac: 0 };
  }
  function layoutWebtoon() {
    if (!wt || !scroller) return;
    const v = viewSize();
    wtW = webtoonWidth(v.w, st.width);
    heights = chapters.map((_, i) => { const s = sizeOf(i) || FALLBACK; return Math.max(1, Math.round(wtW * s.h / s.w)); });
    tops = webtoonTops(heights, st.gap);
    wt.style.width = `${wtW}px`;
    wtEls.forEach((el, i) => {
      el.style.width = `${wtW}px`; el.style.height = `${heights[i]}px`;
      el.style.marginBottom = i < wtEls.length - 1 && st.gap ? `${st.gap}px` : '0';
      if (pageImg[i]) placeImg(el, pageImg[i]); else el.style.fontSize = `${heights[i] / 1414 * 30}px`;
    });
    wtBase = wt.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const a = wtAnchor, i = Math.max(0, Math.min(count - 1, a.i));
    if (count) scroller.scrollTop = Math.round(wtBase + tops[i] + a.frac * heights[i]);
  }
  function webtoonLocate() {
    if (!wt || !scroller || !count) return;
    const top = scroller.scrollTop - wtBase, vh = scroller.clientHeight;
    const i = pageAtY(tops, Math.max(0, top));
    wtAnchor = { i, frac: heights[i] ? Math.max(0, Math.min(1, (top - tops[i]) / heights[i])) : 0 };
    page = pageAtY(tops, Math.max(0, top + vh / 2));
    report(Math.max(page, pageAtY(tops, Math.max(0, top + vh - 1))));
  }
  const onScroll = () => {
    if (paged() || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; if (!destroyed) webtoonLocate(); });
  };

  /* ── 排法变了：重建或重排，停在同一页 ── */

  function build() {
    built = st.mode;
    if (paged()) buildPaged(); else buildWebtoon();
    scroller?.classList.toggle('sd-reader-comic-paged', paged());
    scroller?.classList.toggle('sd-reader-comic-scroll', !paged());
    syncWheel();
    if (!paged()) observeWebtoon();
  }
  function render({ back = false } = {}) {
    if (!scroller) return;
    if (built !== st.mode) build();
    if (paged()) {
      spreads = planSpreads(count, { double: st.double, shift: st.shift, landscape });
      void show(spreadOf(spreads, page), { back });
    } else {
      wtAnchor = { i: page, frac: 0 };
      layoutWebtoon();
      webtoonLocate();
    }
  }
  function resolve() {
    const v = viewSize();
    return resolveComicView(opts.state?.(), { declaredDir: book.dir, sizes: chapters.map((_, i) => sizeOf(i)), wide: isWideView(v.w, v.h) });
  }
  // 设置、窗口或尺寸缓存变了：按新结果决定重建、重新分屏或只重排
  function refresh() {
    if (destroyed || !scroller) return;
    const prev = st;
    st = resolve();
    if (st.crop && !prev.crop) for (const [n, rec] of imgs) if (rec.el) measureCrop(n, rec.el);
    signalState();
    if (built !== st.mode) { render(); return; }
    if (paged()) {
      if (!count || !spreadEl) return;
      const next = planSpreads(count, { double: st.double, shift: st.shift, landscape });
      const same = next.length === spreads.length && next.every((sp, k) => sp.length === spreads[k].length && sp[0] === spreads[k][0]);
      if (!same || prev.rtl !== st.rtl) {
        const at = spreads[cur] ? spreads[cur][0] : page;
        spreads = next; cur = wanted = spreadOf(spreads, at); token++;
        page = spreads[cur][spreads[cur].length - 1];
        fillSpread(); layoutSpread(); report(); schedulePreload();
      } else layoutSpread({ keep: prev.fit === st.fit && prev.crop === st.crop });
    } else {
      layoutWebtoon();
      webtoonLocate();
    }
  }
  // 此刻的设置变了（宽窄屏、自动选的条漫、抽屉里改的）：在滚动容器上发 qm-comic-state，设置抽屉据此重画漫画几行
  function signalState() {
    const key = JSON.stringify(st);
    if (key === stateKey || !scroller) return;
    stateKey = key;
    try { scroller.dispatchEvent(new Event('qm-comic-state', { bubbles: true })); } catch (error) { onError(error); }
  }
  function scheduleReplan() {
    if (replanFrame) return;
    replanFrame = requestAnimationFrame(() => { replanFrame = 0; refresh(); });
  }

  /* ── 位置 ── */

  function report(endCh) {
    if (!count) return;
    const start = Math.max(0, Math.min(count - 1, page)), end = Math.max(start, Math.min(count - 1, endCh ?? page));
    const key = `${start}|${end}`;
    if (key === lastKey) return;
    lastKey = key;
    lastLoc = { start: { ch: start, off: 0 }, end: { ch: end, off: len(end) } };
    onLocation(lastLoc);
  }
  const signalTurn = () => { try { scroller?.dispatchEvent(new Event('qm-turn')); } catch (error) { onError(error); } };

  /* ── 翻页、缩放、手势 ── */

  // 往后（1）或往前（-1）：翻页模式图比屏大时先在这一屏里挪（pan＝false 直接翻）；条漫滚九成屏高
  function turn(dir, { pan = true } = {}) {
    if (!dir || destroyed || !scroller) return false;
    if (!paged()) { scroller.scrollTop += Math.round(scroller.clientHeight * 0.9) * dir; return true; }
    if (!base) return false;
    if (pan) {
      const next = panStep(content(), viewSize(), pos, dir, { rtl: st.rtl, align: st.align });
      if (next) { pos = next; apply(); return true; }
    }
    // 从正要换上的那屏算起：图还在取时连按，每一下都要算数
    const idx = wanted + dir;
    if (idx < 0 || idx >= spreads.length) return false;
    void show(idx, { back: dir < 0 });
    return true;
  }
  function zoomTo(nz, point, { anim = false } = {}) {
    if (!base) return;
    const v = viewSize(), next = Math.max(1, Math.min(COMIC_ZOOM_MAX, nz));
    pos = clampPan(content(next), v, zoomAt(pos, z, next, point), st.align);
    z = next;
    if (anim) animate();
    apply();
  }
  const closeTap = () => { if (pendingTap) { clearTimeout(pendingTap.timer); pendingTap = null; } };
  const toggleBar = () => { try { opts.toggleBar?.(); } catch (error) { onError(error); } };
  const local = (x, y) => { const r = scroller.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; };

  const onKey = event => {
    if (destroyed || !scroller || !host.isConnected || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const t = event.target;
    if (t?.closest?.(EDITABLE) || t?.closest?.(COVERED) || modalOpen()) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      // 只在图比屏高时接（挪一下）；否则照旧交给页面
      if (!paged() || !base || !overflows(content(), viewSize())) return;
      event.preventDefault(); event.stopPropagation();
      pos = clampPan(content(), viewSize(), { x: pos.x, y: pos.y + (event.key === 'ArrowUp' ? 1 : -1) * viewSize().h * 0.15 }, st.align);
      apply();
      return;
    }
    const dir = keyTurn(event.key, { shift: event.shiftKey, rtl: paged() && st.rtl });
    if (!dir) return;
    if ((event.key === ' ' || event.key === 'Spacebar') && t?.closest?.('button, a, [role=button], [role=link]')) return;
    // 在 window 的捕获阶段接、接了就不再往下传：ST 在 document 上把 ←／→ 当成「切换最后一条回复」
    event.preventDefault(); event.stopPropagation();
    turn(dir);
  };
  window.addEventListener('keydown', onKey, true);

  const pts = new Map();
  let gesture = null;
  const onDown = e => {
    if (!paged() || !base || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) gesture = { kind: 'one', id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: now(), pos0: { ...pos }, moved: false, type: e.pointerType };
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      gesture = { kind: 'pinch', d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), m0: local((a.x + b.x) / 2, (a.y + b.y) / 2), z0: z, pos0: { ...pos } };
      closeTap();
    }
  };
  const onMove = e => {
    if (!pts.has(e.pointerId) || !gesture) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture.kind === 'pinch') {
      if (pts.size < 2) return;
      const [a, b] = [...pts.values()], m = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      const nz = Math.max(1, Math.min(COMIC_ZOOM_MAX, gesture.z0 * Math.hypot(a.x - b.x, a.y - b.y) / gesture.d0));
      const p = zoomAt(gesture.pos0, gesture.z0, nz, gesture.m0);
      z = nz;
      pos = clampPan(content(), viewSize(), { x: p.x + m.x - gesture.m0.x, y: p.y + m.y - gesture.m0.y }, st.align);
      apply();
      return;
    }
    if (e.pointerId !== gesture.id) return;
    const dx = e.clientX - gesture.x0, dy = e.clientY - gesture.y0;
    if (!gesture.moved && Math.hypot(dx, dy) > 8) {
      gesture.moved = true;
      try { scroller.setPointerCapture(e.pointerId); } catch (error) { onError(error); }
    }
    if (gesture.moved && overflows(content(), viewSize())) {
      pos = clampPan(content(), viewSize(), { x: gesture.pos0.x + dx, y: gesture.pos0.y + dy }, st.align);
      apply();
    }
  };
  const onUp = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    const g = gesture;
    if (g?.kind === 'pinch') {
      if (pts.size < 2) {
        gesture = null;
        suppressTap = now() + 400;
        if (z < 1.05) { z = 1; pos = clampPan(content(), viewSize(), pos, st.align); animate(); apply(); }
      }
      return;
    }
    if (!g || e.pointerId !== g.id) return;
    gesture = null;
    if (!g.moved) return;   // 一下点按：交给 click（tap）
    suppressTap = now() + 400;
    if (e.type === 'pointercancel' || g.type === 'mouse') return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    const dir = swipeTurn(dx, dy, now() - g.t0, st.rtl);
    if (!dir) return;
    // 图没超出屏，或拖动起点已贴着那一边、又没挪动：翻页
    const v = viewSize();
    if (!overflows(content(), v) || (atEdgeFor(content(), v, g.pos0, dx) && Math.abs(pos.x - g.pos0.x) < 1)) turn(dir, { pan: false });
  };
  const onWheel = e => {
    if (!paged() || !base) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewSize().h : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey) { closeTap(); zoomTo(z * Math.exp(-dy * 0.0025), local(e.clientX, e.clientY)); lastWheel = now(); return; }
    const v = viewSize();
    if (overflows(content(), v)) {
      const before = pos;
      pos = clampPan(content(), v, { x: pos.x - dx, y: pos.y - dy }, st.align);
      apply();
      if (Math.abs(pos.x - before.x) + Math.abs(pos.y - before.y) > 0.5) { lastWheel = now(); return; }
    }
    // 不用挪或挪到头了：一阵连着的滚动只翻一页
    const [dir, at] = wheelTurn(dx, dy, now(), lastWheel);
    lastWheel = at;
    if (dir) turn(dir, { pan: false });
  };
  const listen = (el, on) => {
    if (!el) return;
    const fn = on ? 'addEventListener' : 'removeEventListener';
    el[fn]('pointerdown', onDown);
    el[fn]('pointermove', onMove);
    el[fn]('pointerup', onUp);
    el[fn]('pointercancel', onUp);
    el[fn]('scroll', onScroll, { passive: true });
  };

  // 滚轮只在翻页模式接（条漫不挂非被动监听，不拖慢原生滚动）
  let wheelOn = null;
  const syncWheel = () => {
    const want = paged() ? scroller : null;
    if (wheelOn === want) return;
    wheelOn?.removeEventListener('wheel', onWheel);
    want?.addEventListener('wheel', onWheel, { passive: false });
    wheelOn = want;
  };

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (destroyed || !scroller) return;
      const v = viewSize();
      if (lastSize && lastSize.w === v.w && lastSize.h === v.h) return;
      lastSize = v;
      refresh();
    });
  }) : null;

  void scanSizes();

  return {
    id: `comic-${book.id}`, host, stats, bookId: book.id, comic: true,
    /** 挂到外壳的 article 里（开书、重建外壳时各一次）；scroller 是滚动容器 .sd-reader-body。 */
    mount(nextArticle, nextScroller) {
      listen(scroller, false);
      wheelOn?.removeEventListener('wheel', onWheel); wheelOn = null;
      scroller?.classList.remove('sd-reader-comic-paged', 'sd-reader-comic-scroll');
      resizeObserver?.disconnect();
      article = nextArticle; scroller = nextScroller;
      article.appendChild(host);
      listen(scroller, true);
      resizeObserver?.observe(scroller);
      lastSize = viewSize();
      st = resolve();
      built = '';
      if (requested) render();   // 开书时图还在解码、外壳就重建了：在新外壳里重排（旧的那次 show 按 token 作废）
    },
    /** 落到第 ch 页（所在的那一屏）；off 不用（一页没有页内位置）。 */
    async goTo(target = {}) {
      if (!count) return false;
      page = Math.max(0, Math.min(count - 1, Math.floor(Number(target.ch) || 0)));
      lastKey = ''; requested = true;
      if (!scroller) return false;
      if (built !== st.mode) build();
      if (paged()) {
        spreads = planSpreads(count, { double: st.double, shift: st.shift, landscape });
        return show(spreadOf(spreads, page));
      }
      wtAnchor = { i: page, frac: 0 };
      layoutWebtoon();
      webtoonLocate();
      return true;
    },
    next: () => turn(1),
    prev: () => turn(-1),
    /** 进度抽屉的上一页／下一页：整屏翻，不先挪。 */
    turnPage: dir => turn(dir, { pan: false }),
    /**
     * 正文上的一次点按（宿主先处理抽屉）。翻页模式：左右三成翻页（右到左时倒过来），中间收放底栏；
     * 中间或放大时点两下切换放大，所以这几种点按等过双击判定再生效。条漫：左右三成滚一屏，中间交回宿主收放底栏。
     */
    tap(event) {
      if (!scroller || destroyed) return false;
      if (now() < suppressTap) { suppressTap = 0; return true; }
      const r = scroller.getBoundingClientRect();
      const zone = tapTurn(event.clientX, r.left, r.width, false);
      if (!paged()) { if (!zone) return false; turn(zone); return true; }
      const pt = local(event.clientX, event.clientY), t = now(), dir = st.rtl ? -zone : zone;
      if (pendingTap && t - pendingTap.t < DOUBLE_TAP_MS && Math.hypot(pt.x - pendingTap.x, pt.y - pendingTap.y) < 40) {
        closeTap();
        if (z > 1.01) zoomTo(1, pt, { anim: true }); else zoomTo(TAP_ZOOM, pt, { anim: true });
        return true;
      }
      if (pendingTap) { const run = pendingTap.run; closeTap(); run(); }
      if (zone && z <= 1.01) { turn(dir); return true; }
      const run = () => (zone ? turn(dir) : toggleBar());
      pendingTap = { t, x: pt.x, y: pt.y, run, timer: setTimeout(() => { const p = pendingTap; pendingTap = null; p?.run(); }, DOUBLE_TAP_MS) };
      return true;
    },
    /** 抽屉里改了漫画设置（宿主已写回书目条目）：按新设置重建、重新分屏或重排，停在同一页。 */
    setComic() { refresh(); return true; },
    /** 抽屉要的此刻设置（条漫另带此刻宽度占屏宽的百分比）。 */
    comicState: () => ({ ...st, widthNow: st.mode === 'webtoon' && scroller ? Math.round(Math.min(100, Math.max(50, wtW / viewSize().w * 100))) : null }),
    zoom: () => ({ z, x: pos.x, y: pos.y, w: base?.w || 0, h: base?.h || 0 }),
    setLayout: () => false,
    layout: () => ({ mode: 'comic', writing: 'horizontal-tb', rtl: st.rtl, continuous: false }),
    location: () => lastLoc,
    measure: () => lastLoc,
    current: () => ({ ch: page, styled: false, page: cur, pages: spreads.length }),
    /** 调试与实测：这一屏、挂着几张图、解码好的有几张。 */
    mounted: () => ({ mode: st.mode, spread: paged() ? spreads[cur] || [] : [page], spreads: spreads.length, images: imgs.size, decoded: [...imgs.values()].filter(r => r.el).length }),
    setTypography: () => 0,
    setShowNotes: () => false,
    setConvert: () => false,
    footnotes: () => null,
    setMarks() {},
    markAt: () => null,
    rangeRects: () => null,
    viewport: () => (scroller ? scroller.getBoundingClientRect() : null),
    selection: () => null,
    clearSelection() {},
    contains: node => !!node && (node === host || root.contains(node)),
    destroy() {
      if (destroyed) return;
      if (persistTimer) flushCache();
      destroyed = true; token++;
      closeTap();
      clearTimeout(preloadTimer); clearTimeout(animTimer);
      for (const f of [replanFrame, scrollFrame, resizeFrame]) if (f) cancelAnimationFrame(f);
      listen(scroller, false);
      wheelOn?.removeEventListener('wheel', onWheel); wheelOn = null;
      window.removeEventListener('keydown', onKey, true);
      resizeObserver?.disconnect(); nearObs?.disconnect(); farObs?.disconnect();
      scroller?.classList.remove('sd-reader-comic-paged', 'sd-reader-comic-scroll');
      for (const n of [...imgs.keys()]) release(n);
      host.remove();
    },
  };
}
