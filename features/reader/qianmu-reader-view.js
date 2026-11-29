// 伴读的书视图（方案 5.1–5.3、5.6、5.7、5.10；S3：滚动模式，一次挂一个单元）。
// 外壳（顶栏、底栏、抽屉）由宿主常驻；这里只管 .sd-reader-article 里的影子根：读出单元 → 再净化 → 建 DOM → 建映射表，
// 位置用 {ch, off}（投影坐标），换章、换字号都按锚点落回同一个字；划线用 CSS Custom Highlight API 按偏移画，
// 不支持时铺一层色块。书里的东西只经净化器与 toDom 的白名单进 DOM，从不交给 innerHTML，也不带 href／src 外链。
import { sanitizeBookDocument } from './qianmu-reader-sanitize.js';
import { sanitizeBookCss } from './qianmu-reader-css.js';
import { topBlocks } from './qianmu-reader-model.js';
import { makeElement } from './qianmu-reader-tree.js';
import { mapBlocks, legacyUnitTree, remapNodes, wrapQuotes, toDom, offsetToPoint, pointToOffset } from './qianmu-reader-anchor.js';
import { baseCss, typographyCss, highlightCss, highlightGroup, highlightPaint } from './qianmu-reader-typography.js';
import { imageNaturalSize } from './qianmu-reader-media.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
const CACHE_DOCS = 5;
const CLASS_WORD = /^[A-Za-z0-9_-]{1,64}$/;
const classWords = value => String(value || '').split(/\s+/).filter(w => CLASS_WORD.test(w)).slice(0, 16);
let viewSeq = 0;

// 一张影子根里的样式表：能用 adoptedStyleSheets 就用（换表不重排正文），否则退回 <style>（textContent，不经 HTML 解析）。
function makeSheet(root, before) {
  const constructable = typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype && 'adoptedStyleSheets' in root;
  if (constructable) {
    const sheet = new CSSStyleSheet();
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    return { set: css => sheet.replaceSync(css) };
  }
  const el = document.createElement('style');
  root.insertBefore(el, before || null);
  return { set: css => { el.textContent = css; } };
}

const rectEmpty = r => !r || (r.width === 0 && r.height === 0);

/**
 * opts:
 *   book   { id, chapters, units, format, styled, images, css, fonts, comic }
 *   store  { doc(key), asset(key), image(n) → Promise }
 *   typography                     readerTypography() 的结果
 *   onLocation({start, end})       位置变了（滚动停一帧、换章、重排后）
 *   onError(error)                 渲染退路时记一笔
 * 注号（S5 接弹窗）：bindNoteRefs(view, onNoteRef)。
 */
export function createBookView(opts) {
  const { book, store } = opts;
  const id = ++viewSeq;
  const onLocation = typeof opts.onLocation === 'function' ? opts.onLocation : () => {};
  const onError = typeof opts.onError === 'function' ? opts.onError : error => console.warn('[qianmu] reader view', error);
  const chapters = Array.isArray(book.chapters) ? book.chapters : [];
  const host = document.createElement('div');
  host.className = 'sd-reader-book';
  const root = host.attachShadow({ mode: 'open' });
  const rootEl = document.createElement('div');
  rootEl.className = 'qm-book-root';
  if (book.comic) rootEl.classList.add('qm-comic');
  const layer = document.createElement('div');
  layer.className = 'qm-hl-layer';
  layer.setAttribute('aria-hidden', 'true');
  rootEl.appendChild(layer);
  root.appendChild(rootEl);
  const baseSheet = makeSheet(root, rootEl), bookSheet = makeSheet(root, rootEl), typoSheet = makeSheet(root, rootEl), hlSheet = makeSheet(root, rootEl);
  baseSheet.set(baseCss());
  let typo = opts.typography || {};
  typoSheet.set(typographyCss(typo));

  let scroller = null, article = null, probe = null, destroyed = false, token = 0;
  let cur = null;                 // { ch, el, map, items, images: Set<n>, styled }
  let anchor = { ch: 0, off: 0 };
  let landedTop = NaN, frame = 0, resizeFrame = 0, lastLoc = null;
  let marks = [], painted = [], hlNames = [];
  const hlApi = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  const docCache = new Map();     // doc 下标 → Promise<净化后的树>（最近 5 个）
  const imageUrls = new Map();    // n → Promise<url|null>
  const sizes = new Map();        // n → {w, h}（旧书的图读文件头补的尺寸，只在内存）
  const cssImages = new Set();
  const faces = [];
  const stats = { lastRenderMs: 0, lastLandMs: 0 };

  /* ── 书级资源：样式与字体 ── */

  const imageUrl = n => {
    if (!imageUrls.has(n)) imageUrls.set(n, Promise.resolve().then(() => store.image(n)).then(blob => (blob ? URL.createObjectURL(blob) : null)).catch(error => { onError(error); return null; }));
    return imageUrls.get(n);
  };
  const cssReady = (async () => {
    if (!book.styled || !Array.isArray(book.css) || !book.css.length) return;
    let css = '';
    for (const n of book.css) {
      try {
        const rec = await store.asset(`${book.id}::css::${n}`);
        if (rec && typeof rec.text === 'string') css += sanitizeBookCss(rec.text, { resolveUrl: u => (/^qm-img:\d+$/.test(u) ? u : null), embeddedFontsOnly: true, scalePx: true });
      } catch (error) { onError(error); }
    }
    const refs = [...new Set([...css.matchAll(/url\(qm-img:(\d+)\)/g)].map(m => Number(m[1])))];
    const urls = new Map();
    await Promise.all(refs.map(async n => { cssImages.add(n); urls.set(n, await imageUrl(n)); }));
    css = css.replace(/url\(qm-img:(\d+)\)/g, (m, n) => (urls.get(Number(n)) ? `url("${urls.get(Number(n))}")` : 'none'));
    if (!destroyed) bookSheet.set(`@layer qm-book{${css}}`);
  })().catch(onError);
  (async () => {
    if (!book.styled || typeof FontFace !== 'function' || !document.fonts) return;
    for (const f of Array.isArray(book.fonts) ? book.fonts : []) {
      try {
        const rec = await store.asset(`${book.id}::font::${f.n}`);
        const family = String(rec?.family || f.family || '');
        if (!rec?.blob || !/^qmf-[\w-]{1,60}$/.test(family) || destroyed) continue;
        const face = new FontFace(family, await rec.blob.arrayBuffer(), { weight: String(rec.weight || f.weight || 'normal'), style: String(rec.style || f.style || 'normal') });
        document.fonts.add(face); faces.push(face);
        face.load().catch(onError);
      } catch (error) { onError(error); }
    }
  })();

  /* ── 单元 → DOM 与映射表 ── */

  const sanitizedDoc = i => {
    if (docCache.has(i)) { const hit = docCache.get(i); docCache.delete(i); docCache.set(i, hit); return hit; }
    const job = (async () => {
      const rec = await store.doc(`${book.id}::d${i}`);
      if (!rec || typeof rec.xhtml !== 'string') throw new Error(`reader doc ${i} missing`);
      const parsed = new DOMParser().parseFromString(`<body xmlns="${XHTML}">${rec.xhtml}</body>`, 'application/xhtml+xml');
      if (parsed.getElementsByTagName('parsererror').length) throw new Error(`reader doc ${i} unreadable`);
      // 渲染前再净化一次（方案 3.5）：IDB 与备份包里的内容同样不可信
      const { root: clean } = sanitizeBookDocument(parsed.documentElement, { doc: i, mode: 'stored', resolveCssUrl: () => null });
      return { rec, root: clean };
    })();
    docCache.set(i, job);
    job.catch(() => docCache.delete(i));
    while (docCache.size > CACHE_DOCS) docCache.delete(docCache.keys().next().value);
    return job;
  };

  const shell = (cls, words, rec) => {
    const el = document.createElement('div');
    el.className = [cls, ...classWords(words)].join(' ');
    if (rec?.lang && /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/.test(rec.lang)) el.setAttribute('lang', rec.lang);
    if (/^(ltr|rtl)$/.test(rec?.dir || '')) el.setAttribute('dir', rec.dir);
    return el;
  };

  async function buildStyled(ch) {
    const unit = book.units[ch];
    const parts = await Promise.all(unit.parts.map(async part => ({ part, doc: await sanitizedDoc(part.doc) })));
    const el = document.createElement('div');
    el.className = `qm-unit qm-styled${unit.kind === 'cover' || unit.fullPage ? ' qm-cover' : ''}`;
    const domBlocks = [];
    for (const { part, doc } of parts) {
      const { chain, blocks } = topBlocks(doc.root);
      const html = shell(`qm-html qm-d${part.doc}`, doc.rec.htmlClass, doc.rec), body = shell('qm-body', doc.rec.bodyClass, null);
      html.appendChild(body); el.appendChild(html);
      let container = body;
      for (const wrapper of chain) {
        const copy = toDom(makeElement(wrapper.localName, wrapper.attributes, []), document);
        if (!copy || copy.nodeType !== 1) continue;
        container.appendChild(copy); container = copy;
      }
      for (const block of blocks.slice(part.from, part.to)) {
        const holder = makeElement('div', [], block.slice());
        wrapQuotes(holder);
        const nodes = [];
        for (const node of holder.childNodes) {
          const dom = toDom(node, document);
          if (!dom) continue;
          if (dom.nodeType === 11) nodes.push(...dom.childNodes); else nodes.push(dom);
          container.appendChild(dom);
        }
        domBlocks.push(nodes);
      }
    }
    const map = mapBlocks(domBlocks);
    const expect = String(chapters[ch]?.content || '');
    if (map.text !== expect) throw new Error(`reader unit ${ch} projection mismatch (${map.text.length} vs ${expect.length})`);
    return { ch, el, map, styled: true };
  }

  function buildLegacy(ch) {
    const chapter = chapters[ch] || {};
    const { nodes, map } = legacyUnitTree(chapter.content, { title: book.format === 2 ? '' : String(chapter.title || ''), figs: book.format === 2 ? book.units?.[ch]?.figs || null : null });
    const el = document.createElement('div');
    el.className = 'qm-unit qm-legacy';
    const pairs = new Map();
    for (const node of nodes) { const dom = toDom(node, document, pairs); if (dom) el.appendChild(dom); }
    return { ch, el, map: remapNodes(map, pairs), styled: false };
  }

  async function buildUnit(ch) {
    const unit = book.units?.[ch];
    if (book.styled && unit && Array.isArray(unit.parts) && unit.parts.length) {
      try {
        for (const part of unit.parts) sanitizedDoc(part.doc);   // 读文档与书的样式同时进行（失败在下面 buildStyled 里报）
        await cssReady; return await buildStyled(ch);
      }
      catch (error) { onError(error); }   // 排不出原样：退回由投影生成，坐标照旧
    }
    return buildLegacy(ch);
  }

  /* ── 图片 ── */

  const applySize = (img, size) => {
    img.style.setProperty('--qm-w', `${size.w}px`); img.style.setProperty('--qm-h', `${size.h}px`); img.style.setProperty('--qm-ar', `${size.w} / ${size.h}`);
    img.classList.add('qm-sized');
  };
  let imageObserver = null;
  const loadImage = async img => {
    if (img.dataset.qmLoading) return;
    img.dataset.qmLoading = '1';
    const n = Number(img.getAttribute('data-qm-img')) || 0;
    const url = await imageUrl(n);
    if (destroyed || !img.isConnected) return;
    if (!url) { img.hidden = true; return; }
    if (!img.classList.contains('qm-sized')) {
      try {
        const blob = await store.image(n);
        const size = sizes.get(n) || (blob ? imageNaturalSize(new Uint8Array(await blob.slice(0, 65536).arrayBuffer()), blob.type) : null);
        if (size?.w && size?.h) { sizes.set(n, size); applySize(img, size); }
      } catch (error) { onError(error); }
    }
    img.src = url;
  };
  function prepareImages(unit) {
    unit.images = new Set();
    imageObserver?.disconnect();
    imageObserver = typeof IntersectionObserver === 'function' && scroller
      ? new IntersectionObserver(entries => { for (const e of entries) if (e.isIntersecting) { imageObserver.unobserve(e.target); void loadImage(e.target); } }, { root: scroller, rootMargin: '150% 0px' })
      : null;
    for (const { node: img, solo } of unit.map.images || []) {
      const n = Number(img.getAttribute('data-qm-img')) || 0;
      unit.images.add(n);
      const size = book.images?.[n] || sizes.get(n);
      img.classList.add(solo ? 'qm-solo' : 'qm-inl');
      img.setAttribute('decoding', 'async');
      if (size?.w && size?.h) applySize(img, size);
      if (!solo && size && size.w <= 200 && size.h <= 200 && !img.hasAttribute('width') && !img.hasAttribute('height')) img.classList.add('qm-glyph');
      if (imageObserver) imageObserver.observe(img); else void loadImage(img);
    }
  }
  const releaseImages = (previous, next) => {
    for (const n of previous?.images || []) {
      if (next?.images?.has(n) || cssImages.has(n) || !imageUrls.has(n)) continue;
      const job = imageUrls.get(n);
      imageUrls.delete(n);
      job.then(url => { if (url) URL.revokeObjectURL(url); });
    }
  };

  // 书里写了居中、靠右的段落：两端对齐不作用在它们上面（方案 5.7）
  const markAligned = () => {
    if (!cur?.styled || !typo.justify || cur.aligned) return;
    for (const p of cur.el.querySelectorAll('p, li, dd')) if (/^(center|right|end)$/.test(getComputedStyle(p).textAlign)) p.classList.add('qm-al');
    cur.aligned = true;
  };

  /* ── 位置 ── */

  const range = () => document.createRange();
  const itemRect = item => {
    if (item.atom) return item.node.getBoundingClientRect();
    const r = range(); r.selectNodeContents(item.node); return r.getBoundingClientRect();
  };
  const charRect = (node, k) => {
    const r = range(); r.setStart(node, k); r.setEnd(node, Math.min(node.data.length, k + 1));
    const rects = r.getClientRects();
    return rects.length ? rects[0] : r.getBoundingClientRect();
  };
  // 二分：第一个满足 pred 的下标（pred 单调）。遇到没排版的（display:none）项往后找最近有大小的。
  const searchItems = (items, pred) => {
    let lo = 0, hi = items.length - 1, found = items.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let j = mid, r = itemRect(items[j]);
      while (rectEmpty(r) && j < hi) r = itemRect(items[++j]);
      if (rectEmpty(r)) { hi = mid - 1; continue; }
      if (pred(r)) { found = j; hi = mid - 1; } else lo = j + 1;
    }
    return found;
  };
  const viewport = () => {
    const r = scroller.getBoundingClientRect();
    return { top: r.top, bottom: Math.min(r.bottom, window.innerHeight || r.bottom) };
  };

  /** 视图里第一个完整可见的字（滚动模式：顶边以下第一行的第一字）与最后一个看得到的字（之后）。 */
  function location() {
    if (!cur) return { start: { ...anchor }, end: { ...anchor } };
    const ch = cur.ch, total = cur.map.text.length, items = cur.items;
    if (!scroller || scroller.clientHeight <= 0 || !items.length) return { start: { ...anchor }, end: { ch, off: total } };
    const { top, bottom } = viewport();
    let start = total;
    const i = searchItems(items, r => r.bottom > top + 0.5);
    if (i < items.length) {
      const item = items[i];
      if (itemRect(item).top >= top - 0.5) start = item.start;
      else if (item.atom) start = i + 1 < items.length ? items[i + 1].start : total;   // 图被顶边切了一截：从图后算起
      else {
        let lo = 0, hi = item.length - 1, k = item.length;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (charRect(item.node, mid).top >= top - 0.5) { k = mid; hi = mid - 1; } else lo = mid + 1; }
        start = item.start + k;
      }
    }
    let end = start;
    const j = searchItems(items, r => r.top >= bottom - 0.5) - 1;
    if (j >= 0) {
      const item = items[j], r = itemRect(item);
      if (r.bottom <= bottom + 0.5) end = item.start + item.length;
      else if (item.atom) end = item.start;
      else {
        let lo = 0, hi = item.length - 1, k = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (charRect(item.node, mid).bottom <= bottom + 0.5) { k = mid; lo = mid + 1; } else hi = mid - 1; }
        end = item.start + k + 1;
      }
      if (j === items.length - 1 && r.bottom <= bottom + 0.5) end = total;
    }
    return { start: { ch, off: Math.min(start, total) }, end: { ch, off: Math.max(Math.min(start, total), Math.min(end, total)) } };
  }

  const report = loc => {
    lastLoc = loc;
    try { onLocation(loc); } catch (error) { onError(error); }
  };

  // 把锚点那个字放到视图顶边。偏移 0 回到单元开头（连同上方留白）。
  function land() {
    if (!cur || !scroller || scroller.clientHeight <= 0) return false;
    const t0 = performance.now();
    const off = Math.max(0, Math.min(cur.map.text.length, anchor.off));
    if (off <= 0) scroller.scrollTop = 0;
    else {
      const point = offsetToPoint(cur.map, off, 'start');
      if (!point) return false;
      let rect;
      if (point.atom) rect = point.node.getBoundingClientRect();
      else if (point.offset < point.node.data.length) rect = charRect(point.node, point.offset);
      else { const r = range(); r.setStart(point.node, point.offset); r.collapse(true); rect = r.getBoundingClientRect(); }
      if (rectEmpty(rect) && !point.atom) return false;
      scroller.scrollTop += rect.top - viewport().top;
    }
    landedTop = scroller.scrollTop;
    stats.lastLandMs = performance.now() - t0;
    return true;
  }
  const reportAnchored = () => { const loc = location(); report({ start: { ...anchor }, end: loc.end.off < anchor.off ? { ...anchor } : loc.end }); };

  const onScroll = () => {
    if (Math.abs(scroller.scrollTop - landedTop) < 1) return;   // 自己落位引起的那一下
    landedTop = NaN;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (destroyed || !cur) return;
      const loc = location();
      anchor = { ...loc.start };
      repaintFallback();
      report(loc);
    });
  };
  // 排版变了（字体载入、图读到尺寸、页宽、窗口尺寸）：按锚点落回原处
  const relayout = () => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (destroyed || !cur || !scroller) return;
      setPageVars();
      if (land()) { repaintFallback(); reportAnchored(); }
    });
  };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null;
  resizeObserver?.observe(rootEl);
  const setPageVars = () => {
    if (!scroller) return;
    rootEl.style.setProperty('--qm-vh', `${Math.max(1, scroller.clientHeight / 100)}px`);
    rootEl.style.setProperty('--qm-vw', `${Math.max(1, scroller.clientWidth / 100)}px`);
  };

  // 字体库的「引用」字体在外层文档里，影子根里够不着：量一下外层的引用样式，换成变量带进来。
  const probeQuoteFont = () => {
    if (!article) return;
    if (!probe) { probe = document.createElement('span'); probe.className = 'sd-reader-q'; probe.hidden = true; probe.setAttribute('aria-hidden', 'true'); article.appendChild(probe); }
    const q = getComputedStyle(probe), base = getComputedStyle(article);
    const differs = q.fontFamily !== base.fontFamily || q.fontStyle !== base.fontStyle || q.fontWeight !== base.fontWeight;
    for (const [name, value] of [['--qm-quote-ff', q.fontFamily], ['--qm-quote-fw', q.fontWeight], ['--qm-quote-fst', q.fontStyle]]) {
      if (differs) host.style.setProperty(name, value); else host.style.removeProperty(name);
    }
  };

  /* ── 划线 ── */

  function markRange(from, to) {
    if (!cur) return null;
    const a = offsetToPoint(cur.map, from, 'start'), b = offsetToPoint(cur.map, to, 'end');
    if (!a || !b) return null;
    const r = range();
    try {
      if (a.atom) { if (a.before) r.setStartBefore(a.node); else r.setStartAfter(a.node); } else r.setStart(a.node, a.offset);
      if (b.atom) { if (b.before) r.setEndBefore(b.node); else r.setEndAfter(b.node); } else r.setEnd(b.node, b.offset);
    } catch (error) { onError(error); return null; }
    return r.collapsed ? null : r;
  }
  function clearPaint() {
    if (hlApi) for (const name of hlNames) CSS.highlights.delete(name);
    hlNames = [];
    layer.replaceChildren();
  }
  function repaintFallback() {
    if (hlApi || !painted.length) return;
    layer.replaceChildren();
    const base = rootEl.getBoundingClientRect();
    for (const item of painted) {
      const paint = highlightPaint(item.group);
      for (const r of item.range.getClientRects()) {
        if (rectEmpty(r)) continue;
        const box = document.createElement('div');
        box.className = 'qm-hl-box';
        box.style.left = `${r.left - base.left}px`; box.style.top = `${r.top - base.top}px`; box.style.width = `${r.width}px`; box.style.height = `${r.height}px`;
        if (paint.background) box.style.background = paint.background;
        else box.style.borderBottom = `2px ${item.group.style === 'pick' ? 'dashed' : item.group.style === 'wavy' ? 'dotted' : 'solid'} ${item.group.color || 'currentColor'}`;
        layer.appendChild(box);
      }
    }
  }
  function paint() {
    clearPaint();
    painted = [];
    if (!cur) return;
    const groups = new Map();
    for (const mark of marks) {
      const r = markRange(mark.from, mark.to);
      if (!r) continue;
      const group = highlightGroup(mark);
      painted.push({ id: mark.id, pick: mark.pick, from: mark.from, to: mark.to, range: r, group });
      if (!groups.has(group.key)) groups.set(group.key, { group, ranges: [] });
      groups.get(group.key).ranges.push(r);
    }
    if (hlApi) {
      const rules = [];
      for (const [key, { group, ranges }] of groups) {
        const name = `qm-hl-${id}-${key}`;
        CSS.highlights.set(name, new Highlight(...ranges));
        hlNames.push(name); rules.push({ name, group });
      }
      hlSheet.set(highlightCss(rules));
    } else repaintFallback();
  }

  /* ── 对外 ── */

  async function goTo(target = {}) {
    const ch = Math.max(0, Math.min(chapters.length - 1, Math.floor(Number(target.ch) || 0)));
    const off = Math.max(0, Math.floor(Number(target.off) || 0));
    const my = ++token;
    const nextMarks = Array.isArray(target.marks) ? target.marks : null;
    if (!cur || cur.ch !== ch) {
      const t0 = performance.now();
      const unit = await buildUnit(ch);
      if (my !== token || destroyed) return false;
      unit.items = unit.map.items;
      const previous = cur;
      // 新单元排好才换下旧的（同一任务里换、落位，浏览器不会画出中间那一帧）
      if (previous) previous.el.replaceWith(unit.el); else rootEl.appendChild(unit.el);
      cur = unit;
      releaseImages(previous, unit);
      prepareImages(unit);
      markAligned();
      stats.lastRenderMs = performance.now() - t0;
    }
    anchor = { ch, off: Math.min(off, cur.map.text.length) };
    if (nextMarks) marks = nextMarks;
    setPageVars();
    land();
    paint();
    reportAnchored();
    return true;
  }

  return {
    id, host, stats, bookId: book.id,
    /** 挂到外壳的 article 里（开书、换配色方案重建外壳时各一次）；scroller 是滚动容器 .sd-reader-body。 */
    mount(nextArticle, nextScroller) {
      if (scroller) scroller.removeEventListener('scroll', onScroll);
      if (probe) { probe.remove(); probe = null; }
      article = nextArticle; scroller = nextScroller;
      article.appendChild(host);
      scroller.addEventListener('scroll', onScroll, { passive: true });
      if (resizeObserver) { resizeObserver.disconnect(); resizeObserver.observe(rootEl); resizeObserver.observe(scroller); }
      probeQuoteFont();
      setPageVars();
      if (cur) { prepareImages(cur); land(); paint(); }
    },
    goTo,
    location: () => (lastLoc && cur ? lastLoc : location()),
    measure: location,
    current: () => (cur ? { ch: cur.ch, styled: cur.styled } : null),
    setTypography(next) {
      const t0 = performance.now();
      typo = next || typo;
      typoSheet.set(typographyCss(typo));   // 引用字体只在挂外壳时量一次：量外层样式会让整页重算一遍样式
      if (cur && typo.justify) markAligned();
      if (land()) { repaintFallback(); reportAnchored(); }
      return performance.now() - t0;
    },
    /** 当前单元的划线：[{id, from, to, hlStyle, color, pick?}]（单元内偏移，chapterMarks 的结果）。 */
    setMarks(list) { marks = Array.isArray(list) ? list : []; paint(); },
    /** 点中的划线：比较各条的矩形，取范围最小的那条；待挑的位置不算。 */
    markAt(x, y) {
      let best = null;
      for (const item of painted) {
        if (Number.isInteger(item.pick)) continue;
        for (const r of item.range.getClientRects()) {
          if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) {
            if (!best || item.to - item.from < best.to - best.from) best = item;
            break;
          }
        }
      }
      return best ? { id: best.id, rect: best.range.getBoundingClientRect(), from: best.from, to: best.to } : null;
    },
    /** 单元内区间的矩形（工具条跟随用）；不在当前单元或排不出时为 null。 */
    rangeRects(from, to) { const r = markRange(from, to); return r ? [...r.getClientRects()].filter(x => !rectEmpty(x)) : null; },
    viewport: () => (scroller ? viewport() : null),
    /** 影子根里的选区 → {from, to, text, rects}（单元内偏移，去掉首尾空白）；没有或不在书里为 null。 */
    selection() {
      if (!cur) return null;
      const sel = document.getSelection ? document.getSelection() : window.getSelection();
      let r = null;
      if (sel && typeof sel.getComposedRanges === 'function') {
        try { r = sel.getComposedRanges({ shadowRoots: [root] })[0] || null; }
        catch (error) {
          if (!(error instanceof TypeError)) throw error;
          r = sel.getComposedRanges(root)[0] || null;   // 早一些的写法：直接传影子根
        }
      }
      if (!r && typeof root.getSelection === 'function') { const own = root.getSelection(); if (own?.rangeCount) r = own.getRangeAt(0); }
      if (!r && sel?.rangeCount) r = sel.getRangeAt(0);
      if (!r || r.collapsed || !root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
      let from = pointToOffset(cur.map, r.startContainer, r.startOffset, false), to = pointToOffset(cur.map, r.endContainer, r.endOffset, true);
      if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
      const text = cur.map.text;
      while (from < to && /\s/.test(text[from])) from++;
      while (to > from && /\s/.test(text[to - 1])) to--;
      if (to <= from) return null;
      const live = range(); live.setStart(r.startContainer, r.startOffset); live.setEnd(r.endContainer, r.endOffset);
      return { from, to, text: text.slice(from, to), rects: [...live.getClientRects()].filter(x => !rectEmpty(x)) };
    },
    clearSelection() { const sel = document.getSelection?.(); sel?.removeAllRanges?.(); root.getSelection?.()?.removeAllRanges?.(); },
    contains: node => !!node && (node === host || root.contains(node)),
    destroy() {
      destroyed = true; token++;
      if (frame) cancelAnimationFrame(frame);
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      scroller?.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect(); imageObserver?.disconnect();
      clearPaint();
      for (const face of faces) document.fonts.delete(face);
      for (const job of imageUrls.values()) job.then(url => { if (url) URL.revokeObjectURL(url); });
      imageUrls.clear();
      probe?.remove();
      host.remove();
    },
  };
}

// S5 接注释弹窗时从这里接：影子根里点了注号（data-qm-noteref）→ onNoteRef(key, el)。
export function bindNoteRefs(view, onNoteRef) {
  const root = view.host.shadowRoot;
  const handler = event => {
    const ref = event.target?.closest?.('[data-qm-noteref]');
    if (!ref) return;
    event.stopPropagation();
    onNoteRef(ref.getAttribute('data-qm-noteref'), ref);
  };
  root.addEventListener('click', handler);
  return () => root.removeEventListener('click', handler);
}
