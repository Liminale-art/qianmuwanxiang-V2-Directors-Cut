// 伴读的书视图（方案 5.1–5.6、5.10；S3 滚动、按位置划线，S4 分页、竖排、预取、滚动窗口化）。
// 外壳（顶栏、底栏、抽屉）由宿主常驻；这里只管 .sd-reader-article 里的影子根：读出单元 → 再净化 → 建 DOM → 建映射表，
// 位置用 {ch, off}（投影坐标），换章、换字号、转屏都按锚点落回同一个字；划线用 CSS Custom Highlight API 按偏移画，
// 不支持时铺一层色块。书里的东西只经净化器与 toDom 的白名单进 DOM，从不交给 innerHTML，也不带 href／src 外链。
//
// 分页：当前单元在页框里按多栏排，翻页只改 transform；下一单元空闲时在同一页框里藏着排好（visibility:hidden，
// 排完再 content-visibility:hidden 冻住），到边界时只换可见性。滚动：单元依次排在滚动容器里，最多挂 3 个，
// 补上面的单元时按它的高度补偿 scrollTop，摘单元时释放它的图片地址。
import { sanitizeBookDocument } from './qianmu-reader-sanitize.js';
import { sanitizeBookCss, createCssBudget } from './qianmu-reader-css.js';
import { topBlocks } from './qianmu-reader-model.js';
import { makeElement } from './qianmu-reader-tree.js';
import { mapBlocks, legacyUnitTree, remapNodes, wrapQuotes, toDom, offsetToPoint, pointToOffset } from './qianmu-reader-anchor.js';
import { baseCss, typographyCss, highlightCss, highlightGroup, highlightPaint, needsAligned } from './qianmu-reader-typography.js';
import { drawHighlightPictures } from './qianmu-reader-hl-pics.js';
import { imageNaturalSize, safeImageBlob } from './qianmu-reader-media.js';
import { sameLayout, pageGeometry, sameGeometry, pageCount, pageOf, pageTransform, pageRange, tapTurn, keyTurn, swipeTurn, wheelTurn, windowPlan, layoutCss, releasableImages } from './qianmu-reader-paginator.js';
import { createFootnotePop, noteBody } from './qianmu-reader-footnote-pop.js';
import { noteMode, layoutPageNotes, clearPageNotes } from './qianmu-reader-page-notes.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
const CACHE_DOCS = 5;
const CLASS_WORD = /^[A-Za-z0-9_-]{1,64}$/;
// qm- 开头的类名是千幕自己的（外壳、单元、划线层），书记录里的一律不用
const classWords = value => String(value || '').split(/\s+/).filter(w => CLASS_WORD.test(w) && !/^qm-/i.test(w)).slice(0, 16);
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
const now = () => performance.now();
const idle = fn => (typeof requestIdleCallback === 'function' ? { idle: requestIdleCallback(fn, { timeout: 1500 }) } : { timer: setTimeout(fn, 200) });
const cancelIdle = h => { if (h?.idle) cancelIdleCallback(h.idle); if (h?.timer) clearTimeout(h.timer); };
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
// 有模态对话框开着（showModal 打开的都在顶层、盖住阅读层）；不认 :modal 的内核退回只看 ST 的弹窗
const modalOpen = () => {
  try { return !!document.querySelector('dialog:modal'); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; return !!document.querySelector('dialog.popup[open]'); }
};

/**
 * opts:
 *   book   { id, chapters, units, format, styled, images, css, fonts, writing, pageProgression }（漫画另走 -comic-view.js）
 *   store  { doc(key), asset(key), image(n) → Promise }
 *   typography                     readerTypography() 的结果
 *   layout                         readerLayout() 的结果（不给时按 S3：滚动、一次一个单元）
 *   marksFor(ch)                   某单元要画的划线 [{id, from, to, hlStyle, color, pick?}]（单元内偏移）
 *   onLocation({start, end, page?, pages?})   位置变了（翻页、滚动停一帧、换章、重排后）；start.ch 可能已是相邻单元
 *   onError(error)                 渲染退路时记一笔
 *   showNotes                      ''｜'end' 被引用而藏起的注释在单元末尾另排一份｜'page' 分页时排在注号那一页的底部（只是显示，不进映射表）
 *   convert                        繁简转换函数（等长；只换显示，映射表与选区仍是原文）
 * 注号（S5）：点注号在外壳上弹出注释（qianmu-reader-footnote-pop.js）。
 */
export function createBookView(opts) {
  const { book, store } = opts;
  const id = ++viewSeq;
  const onLocation = typeof opts.onLocation === 'function' ? opts.onLocation : () => {};
  const onError = typeof opts.onError === 'function' ? opts.onError : error => console.warn('[qianmu] reader view', error);
  const marksFor = typeof opts.marksFor === 'function' ? opts.marksFor : null;
  const chapters = Array.isArray(book.chapters) ? book.chapters : [];
  const host = document.createElement('div');
  host.className = 'sd-reader-book';
  const root = host.attachShadow({ mode: 'open' });
  const rootEl = document.createElement('div');
  rootEl.className = 'qm-book-root';
  const layer = document.createElement('div');
  layer.className = 'qm-hl-layer';
  layer.setAttribute('aria-hidden', 'true');
  rootEl.appendChild(layer);
  root.appendChild(rootEl);
  const baseSheet = makeSheet(root, rootEl), bookSheet = makeSheet(root, rootEl), typoSheet = makeSheet(root, rootEl), layoutSheet = makeSheet(root, rootEl), hlSheet = makeSheet(root, rootEl);
  baseSheet.set(baseCss());
  let typo = opts.typography || {};
  typoSheet.set(typographyCss(typo));
  let layout = opts.layout || { mode: 'scroll', writing: 'horizontal-tb', rtl: false, continuous: false };

  let scroller = null, article = null, probe = null, destroyed = false, token = 0, pending = 0;
  let units = [];                 // 挂着的单元，按章号排：{ ch, el, end, map, items, images:Set, styled, page, pages, painted }
  let cur = null;                 // 锚点所在的单元
  let anchor = { ch: 0, off: 0 };
  let geo = null;                 // 分页的页框几何
  let landedTop = NaN, frame = 0, resizeFrame = 0, turnFrame = 0, lastLoc = null;
  let marks = [], hlNames = [];
  let windowBusy = false, prefetchHandle = null, neighborTimer = 0;
  const failed = new Set();       // 排不出的单元，窗口不反复重试
  const hlApi = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  const docCache = new Map();     // doc 下标 → Promise<净化后的树>（最近 5 个）
  const imageUrls = new Map();    // n → Promise<url|null>
  const sizes = new Map();        // n → {w, h}（旧书的图读文件头补的尺寸，只在内存）
  const cssImages = new Set();
  const faces = [];
  const stats = { lastRenderMs: 0, lastLandMs: 0, lastTurnMs: 0, lastCrossMs: 0, lastPrefetchMs: 0, crossPrefetched: null };
  const paged = () => layout.mode === 'paged';
  let bookCss = '', showNotes = noteMode(opts.showNotes), zh = typeof opts.convert === 'function' ? opts.convert : null, pop = null;
  const origText = new WeakMap();   // 转换过的文本节点 → 原文（换转换方式、关掉转换时从原文再算）

  /* ── 书级资源：样式与字体 ── */

  const imageUrl = n => {
    // 按文件头重新封成位图类型再取地址：库里的类型不可信，带 SVG／HTML 类型的同源 blob: 地址单独打开会执行脚本
    if (!imageUrls.has(n)) imageUrls.set(n, Promise.resolve().then(() => store.image(n)).then(safeImageBlob).then(blob => (blob ? URL.createObjectURL(blob) : null)).catch(error => { onError(error); return null; }));
    return imageUrls.get(n);
  };
  // 内联样式里的书内图 url(qm-img:n) 换成显示用的地址（与书的样式一样，关书时才释放）
  const inlineStyleImages = async el => {
    for (const node of el.querySelectorAll('[style*="qm-img:"]')) {
      const style = node.getAttribute('style'), urls = new Map();
      for (const m of style.matchAll(/url\(qm-img:(\d+)\)/g)) { const n = Number(m[1]); cssImages.add(n); urls.set(n, await imageUrl(n)); }
      node.setAttribute('style', style.replace(/url\(qm-img:(\d+)\)/g, (m, n) => (urls.get(Number(n)) ? `url("${urls.get(Number(n))}")` : 'none')));
    }
  };
  const cssReady = (async () => {
    if (!book.styled || !Array.isArray(book.css) || !book.css.length) return;
    let css = '';
    const budget = createCssBudget();   // 全书的样式预算跨表累计
    for (const n of book.css) {
      try {
        const rec = await store.asset(`${book.id}::css::${n}`);
        if (rec && typeof rec.text === 'string') css += sanitizeBookCss(rec.text, { resolveUrl: u => (/^qm-img:\d+$/.test(u) ? u : null), embeddedFontsOnly: true, scalePx: true, budget });
      } catch (error) { onError(error); }
    }
    const refs = [...new Set([...css.matchAll(/url\(qm-img:(\d+)\)/g)].map(m => Number(m[1])))];
    const urls = new Map();
    await Promise.all(refs.map(async n => { cssImages.add(n); urls.set(n, await imageUrl(n)); }));
    css = css.replace(/url\(qm-img:(\d+)\)/g, (m, n) => (urls.get(Number(n)) ? `url("${urls.get(Number(n))}")` : 'none'));
    if (!destroyed) { bookCss = `@layer qm-book{${css}}`; bookSheet.set(bookCss); }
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
      const { root: clean } = sanitizeBookDocument(parsed.documentElement, { doc: i, mode: 'stored', resolveCssUrl: u => (/^qm-img:\d+$/.test(u) ? u : null) });
      return { rec, root: clean };
    })();
    docCache.set(i, job);
    job.catch(() => docCache.delete(i));   // 失败的不留在缓存里；错误本身由 await 它的 buildStyled 报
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
    // 注号里的图（图片角标）不计字、不在映射表里，但要显示：一并交给图片加载
    for (const img of el.querySelectorAll('[data-qm-noteref] img[data-qm-img]')) map.images.push({ node: img, solo: false, ref: true });
    await inlineStyleImages(el);
    // 章名只写成一段普通文字的书：第一段就是章名时认作标题，标题的对齐、字号与版头照样作用
    if (!el.querySelector('h1, h2, h3')) markHead(el, ch);
    return { ch, el, map, styled: true };
  }

  function markHead(el, ch) {
    const flat = value => String(value || '').replace(/\s+/g, ''), first = [...el.querySelectorAll('p')].find(p => flat(p.textContent)), title = flat(chapters[ch]?.title);
    if (first && title && flat(first.textContent) === title) first.classList.add('qm-head');
  }

  function buildLegacy(ch) {
    const chapter = chapters[ch] || {};
    const { nodes, map } = legacyUnitTree(chapter.content, { title: book.format === 2 ? '' : String(chapter.title || ''), figs: book.format === 2 ? book.units?.[ch]?.figs || null : null });
    const el = document.createElement('div');
    el.className = 'qm-unit qm-legacy';
    const pairs = new Map();
    for (const node of nodes) { const dom = toDom(node, document, pairs); if (dom) el.appendChild(dom); }
    if (book.format === 2) markHead(el, ch);   // TXT：章名就是正文第一行
    return { ch, el, map: remapNodes(map, pairs), styled: false };
  }

  async function buildUnit(ch) {
    const unit = book.units?.[ch];
    let built = null;
    if (book.styled && unit && Array.isArray(unit.parts) && unit.parts.length) {
      try {
        for (const part of unit.parts) sanitizedDoc(part.doc);   // 读文档与书的样式同时进行（失败在下面 buildStyled 里报）
        await cssReady; built = await buildStyled(ch);
      }
      catch (error) { onError(error); }   // 排不出原样：退回由投影生成，坐标照旧
    }
    built ||= buildLegacy(ch);
    // 单元末尾的哨兵（不计字、不进映射表）：分页时量页数
    const end = document.createElement('div');
    end.className = 'qm-end'; end.setAttribute('data-qm-ui', ''); end.setAttribute('aria-hidden', 'true');
    built.el.appendChild(end);
    const made = { ...built, end, items: built.map.items, page: 0, pages: 1, painted: [], noteImages: [] };
    if (showNotes === 'page') await loadNotes();
    endNotes(made);
    convertUnit(made);
    return made;
  }

  // 页底注释要注释表（导入时存的，书末另一篇里的注释也在）
  let noteTable = null, notesJob = null, footRev = 0;
  const loadNotes = () => {
    notesJob ||= Promise.resolve().then(() => store.doc(`${book.id}::notes`)).then(rec => { noteTable = rec?.notes && typeof rec.notes === 'object' ? rec.notes : {}; }).catch(error => { notesJob = null; onError(error); });
    return notesJob;
  };
  const footing = () => showNotes === 'page' && paged() && !!noteTable;
  // 分页量页数之前先把页底注释排好；页框、字号、字体、图的尺寸没变过就不重排
  function footNotes(unit) {
    if (!footing()) { if (unit.foot) { clearPageNotes(unit); unit.foot = 0; } return; }
    if (unit.foot === footRev || !geo || !unit.styled || unit.noFoot) return;
    const t0 = now();
    unit.foot = footRev;
    unit.noteImages = [];
    const done = layoutPageNotes(unit, { geo, writing: layout.writing, body: key => {
      const note = noteTable[key];
      if (typeof note?.html !== 'string') return null;
      try {
        const node = noteBody(note);
        for (const el of node.querySelectorAll('[id], [data-qm-note]')) { el.removeAttribute('id'); el.removeAttribute('data-qm-note'); }
        return node;
      } catch (error) { onError(error); return null; }
    } });
    if (!done.ok) { unit.noFoot = true; endNotes(unit); }
    for (const img of unit.el.querySelectorAll(':scope > .qm-foot img[data-qm-img]')) unit.noteImages.push({ node: img, solo: false });
    convertUnit(unit);
    if (unit.noteImages.length) prepareImages(unit);
    stats.lastFootMs = now() - t0; stats.footLayouts = done.layouts;
  }

  // 「章末也显示」：被引用而藏起的注释体另抄一份排在单元末尾（data-qm-ui，映射表早已建好，所以坐标不变）。
  // 抄本去掉 id 与隐藏标记，仍按原文档的类名包一层，书的样式照样作用。
  function endNotes(unit) {
    unit.el.querySelector(':scope > .qm-endnotes')?.remove();
    if (footing() && !unit.noFoot) return;   // 排在页底了
    unit.noteImages = [];
    if (!showNotes || !unit.styled) return;
    const hiddenNotes = [...unit.el.querySelectorAll('[data-qm-note]')];
    if (!hiddenNotes.length) return;
    const block = document.createElement('div');
    block.className = 'qm-endnotes'; block.setAttribute('data-qm-ui', '');
    for (const note of hiddenNotes) {
      const html = document.createElement('div'), body = document.createElement('div');
      html.className = note.closest('.qm-html')?.className || 'qm-html';
      body.className = note.closest('.qm-body')?.className || 'qm-body';
      const copy = note.cloneNode(true);
      // 原件已经转换过的字：抄本记下同一份原文，免得在转换后的字上再转一次
      const a = document.createTreeWalker(note, NodeFilter.SHOW_TEXT), b = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
      for (let s = a.nextNode(), d = b.nextNode(); s && d; s = a.nextNode(), d = b.nextNode()) { const o = origText.get(s); if (o !== undefined) origText.set(d, o); }
      for (const n of [copy, ...copy.querySelectorAll('[id], [data-qm-note]')]) { n.removeAttribute('id'); n.removeAttribute('data-qm-note'); }
      for (const img of copy.querySelectorAll('img[data-qm-img]')) { delete img.dataset.qmLoading; img.removeAttribute('src'); unit.noteImages.push({ node: img, solo: false }); }
      body.appendChild(copy); html.appendChild(body); block.appendChild(html);
    }
    unit.end.before(block);
  }

  // 繁简只换显示：文本节点按原文转换（等长，映射表的偏移照旧有效）；原文记在 origText 里
  function convertUnit(unit) {
    const walker = document.createTreeWalker(unit.el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      let orig = origText.get(t);
      if (orig === undefined) { if (!zh) continue; orig = t.data; origText.set(t, orig); }
      const next = zh ? zh(orig) : orig;
      if (next.length === orig.length && next !== t.data) t.data = next;
    }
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
        if (size?.w && size?.h) { sizes.set(n, size); applySize(img, size); if (paged()) relayoutAll(); }   // 分页：尺寸变了页数就变
      } catch (error) { onError(error); }
    }
    img.src = url;
  };
  // 一个观察器管全部挂着的单元：滚动时以滚动容器为界、前后一屏半；分页时以页框为界、前后各一页。
  function observeImages() {
    imageObserver?.disconnect();
    imageObserver = null;
    if (typeof IntersectionObserver === 'function' && scroller) {
      const margin = paged() ? (geo?.vertical ? '110% 0px' : '0px 110%') : '150% 0px';
      imageObserver = new IntersectionObserver(entries => { for (const e of entries) if (e.isIntersecting) { imageObserver.unobserve(e.target); void loadImage(e.target); } },
        { root: paged() ? rootEl : scroller, rootMargin: margin });
    }
    for (const unit of units) watchImages(unit);
  }
  const imagesOf = unit => [...(unit.map.images || []), ...(unit.noteImages || [])];
  function watchImages(unit) {
    for (const { node: img } of imagesOf(unit)) {
      if (img.dataset.qmLoading) continue;
      if (imageObserver) imageObserver.observe(img); else void loadImage(img);
    }
  }
  function prepareImages(unit) {
    unit.images = new Set();
    for (const { node: img, solo, ref } of imagesOf(unit)) {
      const n = Number(img.getAttribute('data-qm-img')) || 0;
      unit.images.add(n);
      const size = book.images?.[n] || sizes.get(n);
      img.classList.add(solo ? 'qm-solo' : 'qm-inl');
      img.setAttribute('decoding', 'async');
      if (size?.w && size?.h) applySize(img, size);
      // 图片注号：原图不超过 200×200、没写尺寸时显示成一个字高（尺寸还不知道时也按角标处理）
      const small = size ? size.w <= 200 && size.h <= 200 : !!ref;
      if (!solo && small && !img.hasAttribute('width') && !img.hasAttribute('height')) img.classList.add('qm-glyph');
    }
    watchImages(unit);
  }
  // 摘下的单元：别的挂着的单元与书的样式都不用的图，释放地址
  const releaseImages = gone => {
    for (const n of releasableImages(gone?.images, units.filter(u => u !== gone).map(u => u.images), cssImages, imageUrls)) {
      const job = imageUrls.get(n);
      imageUrls.delete(n);
      job.then(url => { if (url) URL.revokeObjectURL(url); });
    }
  };

  // 书里写了居中、靠右的段落：两端对齐与缩进不作用在它们上面（方案 5.7）。量的时候根节点带 .qm-measure，用户的这两条先不生效
  const markAligned = unit => {
    if (!unit?.styled || !needsAligned(typo) || unit.aligned) return;
    rootEl.classList.add('qm-measure');
    for (const p of unit.el.querySelectorAll('p, li, dd')) if (/^(center|right|end)$/.test(getComputedStyle(p).textAlign)) p.classList.add('qm-al');
    rootEl.classList.remove('qm-measure');
    unit.aligned = true;
  };

  /* ── 挂载与摘下 ── */

  function insertUnit(unit) {
    const after = units.filter(u => u.ch < unit.ch).pop();
    if (after) after.el.after(unit.el);
    else { const before = units.find(u => u.ch > unit.ch); if (before) before.el.before(unit.el); else rootEl.appendChild(unit.el); }
    units = [...units, unit].sort((a, b) => a.ch - b.ch);
    prepareImages(unit);
    markAligned(unit);
  }
  function removeUnit(unit) {
    if (!unit) return;
    for (const { node } of imagesOf(unit)) imageObserver?.unobserve(node);
    unit.el.remove();
    units = units.filter(u => u !== unit);
    releaseImages(unit);
    unit.painted = [];
  }
  const unitOf = ch => units.find(u => u.ch === ch) || null;
  const unitOfNode = node => units.find(u => u.el.contains(node)) || null;

  /* ── 量位置 ── */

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

  // 滚动：单元里顶边以下第一行的第一个字
  function startIn(unit, top) {
    const items = unit.items, total = unit.map.text.length;
    const i = searchItems(items, r => r.bottom > top + 0.5);
    if (i >= items.length) return total;
    const item = items[i];
    if (itemRect(item).top >= top - 0.5) return item.start;
    if (item.atom) return i + 1 < items.length ? items[i + 1].start : total;   // 图被顶边切了一截：从图后算起
    let lo = 0, hi = item.length - 1, k = item.length;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (charRect(item.node, mid).top >= top - 0.5) { k = mid; hi = mid - 1; } else lo = mid + 1; }
    return item.start + k;
  }
  // 滚动：单元里底边以上看得到的最后一个字之后
  function endIn(unit, bottom, from) {
    const items = unit.items, total = unit.map.text.length;
    const j = searchItems(items, r => r.top >= bottom - 0.5) - 1;
    if (j < 0) return from;
    const item = items[j], r = itemRect(item);
    let end;
    if (r.bottom <= bottom + 0.5) end = item.start + item.length;
    else if (item.atom) end = item.start;
    else {
      let lo = 0, hi = item.length - 1, k = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (charRect(item.node, mid).bottom <= bottom + 0.5) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      end = item.start + k + 1;
    }
    if (j === items.length - 1 && r.bottom <= bottom + 0.5) end = total;
    return Math.min(end, total);
  }

  function scrollLocation() {
    const { top, bottom } = viewport();
    let su = units.find(u => u.el.getBoundingClientRect().bottom > top + 0.5) || units[units.length - 1];
    let start = startIn(su, top);
    const next = units[units.indexOf(su) + 1];
    if (start >= su.map.text.length && next && next.el.getBoundingClientRect().top < bottom) { su = next; start = 0; }   // 顶边落在章末留白里
    const eu = [...units].reverse().find(u => u.el.getBoundingClientRect().top < bottom - 0.5 && u.ch >= su.ch) || su;
    const end = endIn(eu, bottom, eu === su ? start : 0);
    return { start: { ch: su.ch, off: start }, end: { ch: eu.ch, off: eu === su ? Math.max(start, end) : end } };
  }

  // 分页：当前页的第一个字与最后一个字（沿流向量，离单元起点）
  function pagedLocation(unit) {
    const o = unit.el.getBoundingClientRect(), v = geo.vertical;
    const along = r => (rectEmpty(r) ? null : v ? { a0: r.top - o.top, a1: r.bottom - o.top } : { a0: r.left - o.left, a1: r.right - o.left });
    const span = i => along(itemRect(unit.items[i]));
    const char = (i, k) => along(charRect(unit.items[i].node, k)) || { a0: -Infinity, a1: -Infinity };
    const { start, end } = pageRange(unit.items, unit.map.text.length, unit.page, geo, span, char);
    return { start: { ch: unit.ch, off: start }, end: { ch: unit.ch, off: end }, page: unit.page, pages: unit.pages };
  }

  /** 视图里第一个完整可见的字与最后一个看得到的字（之后）；分页时另带 page、pages。 */
  function location() {
    if (!cur) return { start: { ...anchor }, end: { ...anchor } };
    if (!scroller || scroller.clientHeight <= 0 || !cur.items.length) return { start: { ...anchor }, end: { ch: cur.ch, off: cur.map.text.length } };
    return paged() && geo ? pagedLocation(cur) : scrollLocation();
  }

  const report = loc => {
    lastLoc = loc;
    try { onLocation(loc); } catch (error) { onError(error); }
  };
  // 落位后报位置：页首就是锚点那个字（不取整到页首，免得几次重排后一点点漂走）
  const reportAnchored = () => {
    const loc = location();
    const end = loc.end.ch > anchor.ch || (loc.end.ch === anchor.ch && loc.end.off >= anchor.off) ? loc.end : { ...anchor };
    report({ ...loc, start: { ...anchor }, end });
  };

  /* ── 页框几何（分页） ── */

  function measureGeometry() {
    if (!scroller || !article) return null;
    const cs = getComputedStyle(scroller);
    const height = scroller.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    const width = article.clientWidth || host.clientWidth;
    if (width <= 0 || height <= 0) return null;
    return pageGeometry({ width, height, writing: layout.writing });
  }
  function applyGeometry(next) {
    geo = next; footRev++;
    rootEl.style.width = `${geo.pageW}px`; rootEl.style.height = `${geo.pageH}px`;
    for (const [k, v] of [['--qm-page-w', geo.pageW], ['--qm-page-h', geo.pageH], ['--qm-col-w', geo.extent], ['--qm-gap', geo.gap]]) rootEl.style.setProperty(k, `${v}px`);
    rootEl.style.setProperty('--qm-vh', `${Math.max(1, geo.pageH / 100)}px`);
    rootEl.style.setProperty('--qm-vw', `${Math.max(1, geo.pageW / 100)}px`);
  }
  const setPageVars = () => {
    if (!scroller) return;
    if (paged()) { const next = measureGeometry(); if (next && !sameGeometry(next, geo)) applyGeometry(next); return; }
    rootEl.style.setProperty('--qm-vh', `${Math.max(1, scroller.clientHeight / 100)}px`);
    rootEl.style.setProperty('--qm-vw', `${Math.max(1, scroller.clientWidth / 100)}px`);
  };
  function applyLayoutClasses() {
    const isPaged = paged();
    rootEl.classList.toggle('qm-paged', isPaged); rootEl.classList.toggle('qm-scroll', !isPaged);
    layoutSheet.set(layoutCss(layout));
    if (!isPaged) {
      geo = null;
      for (const k of ['width', 'height']) rootEl.style.removeProperty(k);
      for (const k of ['--qm-page-w', '--qm-page-h', '--qm-col-w', '--qm-gap']) rootEl.style.removeProperty(k);
      for (const unit of units) { unit.el.style.removeProperty('transform'); unit.el.classList.remove('qm-off', 'qm-frozen'); }
    }
    if (scroller) {
      scroller.classList.toggle('sd-reader-paged', isPaged);
      if (isPaged) scroller.scrollTop = 0;
    }
    setWheel();
  }

  const measurePages = unit => {
    footNotes(unit);
    const o = unit.el.getBoundingClientRect(), e = unit.end.getBoundingClientRect();
    unit.pages = pageCount(geo.vertical ? e.top - o.top : e.left - o.left, geo);
    if (unit.page >= unit.pages) unit.page = unit.pages - 1;
    return unit.pages;
  };
  const setPage = (unit, p) => { unit.page = Math.max(0, Math.min(unit.pages - 1, p)); unit.el.style.transform = pageTransform(unit.page, geo); };
  // 锚点那个字在第几页
  function pageOfAnchor(unit, off) {
    if (off <= 0) return 0;
    const point = offsetToPoint(unit.map, Math.min(off, unit.map.text.length), 'start');
    if (!point) return 0;
    let rect;
    if (point.atom) rect = point.node.getBoundingClientRect();
    else if (point.offset < point.node.data.length) rect = charRect(point.node, point.offset);
    else { const r = range(); r.setStart(point.node, point.offset); r.collapse(true); rect = r.getBoundingClientRect(); }
    if (rectEmpty(rect) && !point.atom) return unit.page;
    const o = unit.el.getBoundingClientRect();
    return pageOf(geo.vertical ? rect.top - o.top : rect.left - o.left, geo, unit.pages);
  }
  // 分页：把 unit 换成看得见的那一个（别的藏起来、冻住），量页数，翻到锚点所在页
  function showPaged(unit) {
    for (const u of units) if (u !== unit) u.el.classList.add('qm-off', 'qm-frozen');
    unit.el.classList.remove('qm-off', 'qm-frozen');
    cur = unit;
    measurePages(unit);
  }

  // 滚动：把锚点那个字放到视图顶边。偏移 0 回到单元开头（第一个单元连同上方留白）。
  function land() {
    if (!cur || !scroller || scroller.clientHeight <= 0) return false;
    const t0 = now();
    if (paged()) {
      if (!geo) return false;
      showPaged(cur);
      setPage(cur, pageOfAnchor(cur, anchor.off));
      stats.lastLandMs = now() - t0;
      return true;
    }
    const off = Math.max(0, Math.min(cur.map.text.length, anchor.off));
    if (off <= 0) {
      if (cur === units[0]) scroller.scrollTop = 0;
      else scroller.scrollTop += cur.el.getBoundingClientRect().top - viewport().top;
    } else {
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
    noteSize();
    stats.lastLandMs = now() - t0;
    return true;
  }

  /* ── 滚动：窗口化 ── */

  // 改 DOM 时让视口里那一行不动：量一个留下的单元改前改后的位置差，补到 scrollTop 上（不依赖 overflow-anchor）
  function keepView(change) {
    const ref = cur && units.includes(cur) ? cur : units[0];
    const before = ref?.el.getBoundingClientRect().top;
    change();
    if (ref && ref.el.isConnected && before != null) {
      const delta = ref.el.getBoundingClientRect().top - before;
      if (Math.abs(delta) >= 0.5) { scroller.scrollTop += delta; landedTop = scroller.scrollTop; }
    }
    noteSize();   // 这次高度变化是自己补偿过的，尺寸观察器不必再落位
  }
  // 滚动模式：上一次落位时的尺寸；尺寸观察器报来的变化若与它相同（窗口增删单元引起），不重新落位
  let lastSize = null;
  const sizeNow = () => ({ h: Math.round(rootEl.getBoundingClientRect().height), sw: scroller.clientWidth, sh: scroller.clientHeight });
  const noteSize = () => { if (scroller) lastSize = sizeNow(); };
  async function maintainWindow() {
    if (paged() || !layout.continuous || windowBusy || pending || destroyed || !scroller || !units.length || scroller.clientHeight <= 0) return;
    const vp = viewport();
    const plan = windowPlan(units.map(u => { const r = u.el.getBoundingClientRect(); return { ch: u.ch, top: r.top, bottom: r.bottom }; }), vp, chapters.length, vp.bottom - vp.top);
    if (plan.drop != null) {
      const gone = unitOf(plan.drop);
      if (!gone || gone === cur) return;
      keepView(() => removeUnit(gone)); paint();
      return void maintainWindow();
    }
    if (plan.load == null || failed.has(plan.load)) return;
    windowBusy = true;
    const my = token;
    try {
      const unit = await buildUnit(plan.load);
      if (my !== token || destroyed || paged() || unitOf(unit.ch)) return;
      keepView(() => insertUnit(unit));
      paint();
    } catch (error) { failed.add(plan.load); onError(error); }
    finally { windowBusy = false; }
    void maintainWindow();
  }

  /* ── 分页：预取下一单元 ── */

  function schedulePrefetch() {
    cancelIdle(prefetchHandle); prefetchHandle = null;
    if (!paged() || !cur || destroyed) return;
    const want = cur.ch + 1;
    if (want >= chapters.length || unitOf(want) || failed.has(want)) return;
    const my = token;
    prefetchHandle = idle(async () => {
      prefetchHandle = null;
      if (my !== token || destroyed || !paged() || unitOf(want)) return;
      const t0 = now();
      try {
        const unit = await buildUnit(want);
        if (my !== token || destroyed || !paged() || unitOf(want) || !geo) return;
        unit.el.classList.add('qm-off');
        insertUnit(unit);
        trimPaged();
        measurePages(unit);            // 藏着排一遍，知道页数
        unit.el.classList.add('qm-frozen');
        paint();
        stats.lastPrefetchMs = now() - t0;
      } catch (error) { failed.add(want); onError(error); }
    });
  }
  // 分页只留当前单元和前后各一个
  function trimPaged() {
    for (const u of [...units]) if (u !== cur && Math.abs(u.ch - cur.ch) > 1) removeUnit(u);
  }
  // 排版或页框变了：相邻单元的排版作废，摘掉，空闲时再补（免得一次重排三个单元）
  function dropNeighbors() {
    let dropped = false;
    for (const u of [...units]) if (u !== cur) { (paged() ? removeUnit : gone => keepView(() => removeUnit(gone)))(u); dropped = true; }
    if (dropped) paint();
    clearTimeout(neighborTimer);
    neighborTimer = setTimeout(() => { if (paged()) schedulePrefetch(); else void maintainWindow(); }, 400);
  }

  /* ── 翻页 ── */

  const signalTurn = () => { try { scroller?.dispatchEvent(new Event('qm-turn')); } catch (error) { onError(error); } };
  // 翻过去以后：这一帧只换 transform；位置、色块等画完这一帧再量
  let turnMeasure = false;        // 翻过页、位置还没量
  function measureTurn() {
    if (!turnMeasure || destroyed || !cur || pending) return;
    turnMeasure = false;
    const loc = location();
    anchor = { ...loc.start };
    repaintFallback();
    report(loc);
  }
  function afterTurn() {
    signalTurn();
    clearSelection();
    turnMeasure = true;
    if (turnFrame) cancelAnimationFrame(turnFrame);
    turnFrame = requestAnimationFrame(() => { turnFrame = 0; setTimeout(measureTurn, 0); });
  }
  async function cross(dir) {
    const ch = cur.ch + dir;
    if (ch < 0 || ch >= chapters.length) return false;
    const t0 = now();
    let unit = unitOf(ch);
    stats.crossPrefetched = !!unit;
    const my = ++token;
    if (!unit) {
      pending = my;
      try {
        unit = await buildUnit(ch);
        if (my !== token || destroyed || !paged()) return false;
        unit.el.classList.add('qm-off');
        insertUnit(unit);
      } catch (error) { onError(error); return false; }
      finally { if (pending === my) pending = 0; }
    }
    showPaged(unit);
    setPage(unit, dir > 0 ? 0 : unit.pages - 1);
    trimPaged();
    paint();
    stats.lastCrossMs = now() - t0;
    signalTurn(); clearSelection();
    const loc = location();
    anchor = { ...loc.start };
    report(loc);
    schedulePrefetch();
    return true;
  }
  /** 往后（1）或往前（-1）翻一页；分页到单元边界接相邻单元，滚动模式滚九成屏高。 */
  function turn(dir) {
    if (!cur || pending || destroyed || !scroller || !dir) return false;
    if (!paged()) return scrollTurn(dir);
    if (!geo) return false;
    const t0 = now();
    const p = cur.page + dir;
    if (p >= 0 && p < cur.pages) { setPage(cur, p); stats.lastTurnMs = now() - t0; afterTurn(); return true; }
    if (cur.ch + dir < 0 || cur.ch + dir >= chapters.length) return false;   // 全书头尾
    void cross(dir);
    return true;
  }
  // 滚动模式的「下一页」：滚九成屏高，再让顶上第一行整行露出来（不被顶边截半行）
  function scrollTurn(dir) {
    const h = scroller.clientHeight;
    scroller.scrollTop += Math.round(h * 0.9) * dir;
    const loc = scrollLocation();
    const unit = unitOf(loc.start.ch);
    if (unit) { cur = unit; anchor = { ...loc.start }; land(); reportAnchored(); void maintainWindow(); }
    return true;
  }

  /* ── 事件：滚动、尺寸、字体、按键、滑动、滚轮 ── */

  const onScroll = () => {
    if (paged()) return;
    if (Math.abs(scroller.scrollTop - landedTop) < 1) return;   // 自己落位引起的那一下
    landedTop = NaN;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (destroyed || !cur || pending) return;
      const loc = location();
      anchor = { ...loc.start };
      cur = unitOf(anchor.ch) || cur;
      repaintFallback();
      report(loc);
      void maintainWindow();
    });
  };
  // 排版变了（字体载入、图读到尺寸、页宽、窗口尺寸、转屏）：按锚点落回原处
  function relayout() {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (destroyed || !cur || !scroller || pending) return;
      if (!paged() && lastSize) { const s = sizeNow(); if (s.h === lastSize.h && s.sw === lastSize.sw && s.sh === lastSize.sh) { paintPictures(); return; } }
      const before = geo;
      setPageVars();
      if (paged() && before && geo && !sameGeometry(before, geo)) dropNeighbors();
      if (land()) { repaintNotes(); reportAnchored(); }
    });
  }
  const relayoutAll = () => { footRev++; relayout(); };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null;
  const observeSizes = () => {
    if (!resizeObserver) return;
    resizeObserver.disconnect();
    // 分页时页框的大小是自己设的，量外面（文章栏宽、滚动容器高）；滚动时正文高度变了也要落回
    if (paged()) { if (article) resizeObserver.observe(article); } else resizeObserver.observe(rootEl);
    if (scroller) resizeObserver.observe(scroller);
  };
  const onFonts = () => relayoutAll();
  document.fonts?.addEventListener?.('loadingdone', onFonts);

  const onKey = event => {
    if (destroyed || !scroller || !host.isConnected || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const t = event.target;
    if (t?.closest?.(EDITABLE) || t?.closest?.('.sd-reader-panel.open, .sd-reader-sheet:not([hidden]), .sd-reader-morepage:not([hidden]), .sd-reader-noteoverlay:not([hidden])')) return;
    if (modalOpen()) return;   // ST 的弹窗、千幕面板盖在阅读层上面时不翻
    const dir = keyTurn(event.key, { shift: event.shiftKey, rtl: layout.rtl });
    if (!dir) return;
    if (!paged() && /^Arrow/.test(event.key)) { event.stopPropagation(); return; }   // 滚动模式只接 PageUp／PageDown／空格；←／→ 也不让 ST 拿去切回复
    if ((event.key === ' ' || event.key === 'Spacebar') && t?.closest?.('button, a, [role=button], [role=link]')) return;
    // 在 window 的捕获阶段接、接了就不再往下传：ST 在 document 上把 ←／→ 当成「切换最后一条回复」（会重新生成）
    event.preventDefault(); event.stopPropagation();
    turn(dir);
  };
  window.addEventListener('keydown', onKey, true);
  let touch = null, lastWheel = 0;
  const onTouchStart = e => { touch = paged() && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: now() } : null; };
  const onTouchEnd = e => {
    const t = touch; touch = null;
    if (!t || !paged() || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - t.x, dy = e.changedTouches[0].clientY - t.y;
    const dir = swipeTurn(dx, dy, now() - t.t, layout.rtl);
    if (dir && !selectionOf()) turn(dir);
  };
  const onWheel = e => {
    if (!paged() || e.ctrlKey) return;
    e.preventDefault();
    const [dir, at] = wheelTurn(e.deltaX, e.deltaY, now(), lastWheel);
    lastWheel = at;
    if (dir) turn(dir);
  };
  const listen = (el, on) => {
    if (!el) return;
    const fn = on ? 'addEventListener' : 'removeEventListener';
    el[fn]('scroll', onScroll, { passive: true });
    el[fn]('touchstart', onTouchStart, { passive: true });
    el[fn]('touchend', onTouchEnd, { passive: true });
  };
  // 滚轮只在分页时接（滚动模式不挂非被动监听，不拖慢原生滚动）
  let wheelOn = null;
  const setWheel = () => {
    const want = paged() ? scroller : null;
    if (wheelOn === want) return;
    wheelOn?.removeEventListener('wheel', onWheel);
    want?.addEventListener('wheel', onWheel, { passive: false });
    wheelOn = want;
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

  function markRange(unit, from, to) {
    if (!unit) return null;
    const a = offsetToPoint(unit.map, from, 'start'), b = offsetToPoint(unit.map, to, 'end');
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
  const visibleUnits = () => (paged() ? (cur ? [cur] : []) : units);
  function repaintFallback() {
    if (hlApi) return;
    layer.replaceChildren();
    const base = rootEl.getBoundingClientRect();
    for (const unit of visibleUnits()) for (const item of unit.painted) {
      const paintStyle = highlightPaint(item.group);
      for (const r of item.range.getClientRects()) {
        if (rectEmpty(r)) continue;
        const box = document.createElement('div');
        box.className = 'qm-hl-box';
        box.style.left = `${r.left - base.left}px`; box.style.top = `${r.top - base.top}px`; box.style.width = `${r.width}px`; box.style.height = `${r.height}px`;
        if (paintStyle.background) box.style.background = paintStyle.background;
        else box.style.borderBottom = `${item.group.style === 'name' ? 1 : 2}px ${item.group.style === 'pick' ? 'dashed' : item.group.style === 'wavy' || item.group.style === 'name' ? 'dotted' : 'solid'} ${item.group.color || 'currentColor'}`;
        layer.appendChild(box);
      }
    }
  }
  // 页底注释重排以后，注释上的高亮要跟着新的节点画
  const repaintNotes = () => { if (footing()) paint(); else { repaintFallback(); paintPictures(); } };
  // 带底图的高亮：只画看得见的单元；层在单元里，翻页与滚动不用重画
  function paintPictures() {
    const shown = visibleUnits();
    for (const unit of units) if (unit.pictures?.length || unit.picLayer) drawHighlightPictures(unit, shown.includes(unit) ? unit.pictures : null, !!geo?.vertical);
  }
  function paint() {
    clearPaint();
    const groups = new Map();
    const put = (group, r) => { if (!groups.has(group.key)) groups.set(group.key, { group, ranges: [] }); groups.get(group.key).ranges.push(r); };
    for (const unit of units) {
      unit.painted = []; unit.pictures = [];
      const list = marksFor ? marksFor(unit.ch) : unit === cur ? marks : [];
      for (const mark of Array.isArray(list) ? list : []) {
        if (mark.element) {   // 按元素认的规则（注号、章末注释）
          if (hlApi || mark.pic) for (const node of unit.el.querySelectorAll(mark.element)) {
            const r = range(); r.selectNodeContents(node);
            if (mark.pic) unit.pictures.push({ range: r, pic: mark.pic });
            if (hlApi && !(mark.pic && !mark.color)) put(highlightGroup(mark), r);
          }
          continue;
        }
        const r = markRange(unit, mark.from, mark.to);
        if (!r) continue;
        const group = highlightGroup(mark);
        if (mark.pic) { unit.pictures.push({ range: r, pic: mark.pic }); if (hlApi && group.color) put(group, r); continue; }
        if (mark.rule) { if (hlApi) put(group, r); else if (group.style !== 'color') unit.painted.push({ rule: true, from: mark.from, to: mark.to, range: r, group }); continue; }
        unit.painted.push({ id: mark.id, pick: mark.pick, name: !!mark.name, from: mark.from, to: mark.to, range: r, group });
        put(group, r);
      }
    }
    if (hlApi) {
      const rules = [];
      for (const [key, { group, ranges }] of groups) {
        const name = `qm-hl-${id}-${key}`;
        const highlight = new Highlight();
        for (const r of ranges) highlight.add(r);
        if (group.order) highlight.priority = group.order - 1000;
        CSS.highlights.set(name, highlight);
        hlNames.push(name); rules.push({ name, group });
      }
      hlSheet.set(highlightCss(rules));
    } else repaintFallback();
    paintPictures();
  }

  /* ── 选区 ── */

  function selectionOf() {
    if (!units.length) return null;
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
    const unit = unitOfNode(r.startContainer);
    if (!unit) return null;
    const text = unit.map.text;
    // 跨单元的选区在单元边界处截断
    let from = pointToOffset(unit.map, r.startContainer, r.startOffset, false);
    let to = unit.el.contains(r.endContainer) ? pointToOffset(unit.map, r.endContainer, r.endOffset, true) : text.length;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    if (to <= from) return null;
    const live = range(); live.setStart(r.startContainer, r.startOffset);
    if (unit.el.contains(r.endContainer)) live.setEnd(r.endContainer, r.endOffset); else live.setEndAfter(unit.el.lastChild);
    return { ch: unit.ch, from, to, text: text.slice(from, to), rects: [...live.getClientRects()].filter(x => !rectEmpty(x)) };
  }
  function clearSelection() { const sel = document.getSelection?.(); sel?.removeAllRanges?.(); root.getSelection?.()?.removeAllRanges?.(); }

  /* ── 对外 ── */

  async function goTo(target = {}) {
    const ch = Math.max(0, Math.min(chapters.length - 1, Math.floor(Number(target.ch) || 0)));
    const off = Math.max(0, Math.floor(Number(target.off) || 0));
    const my = ++token;
    pending = my;
    cancelIdle(prefetchHandle); prefetchHandle = null;
    pop?.close();
    try {
      if (!marksFor && Array.isArray(target.marks)) marks = target.marks;
      let unit = unitOf(ch);
      if (!unit) {
        const t0 = now();
        unit = await buildUnit(ch);
        if (my !== token || destroyed) return false;
        // 新单元排好才换下旧的（同一任务里换、落位，浏览器不会画出中间那一帧）
        if (paged()) { unit.el.classList.add('qm-off'); insertUnit(unit); }
        else { for (const u of [...units]) removeUnit(u); insertUnit(unit); }
        stats.lastRenderMs = now() - t0;
      }
      anchor = { ch, off: Math.min(off, unit.map.text.length) };
      setPageVars();
      if (paged() && geo) { showPaged(unit); trimPaged(); } else { unit.el.classList.remove('qm-off', 'qm-frozen'); cur = unit; }
      land();
      paint();
      reportAnchored();
    } finally { if (pending === my) pending = 0; }
    if (paged()) schedulePrefetch(); else void maintainWindow();
    return true;
  }

  /* ── 注释弹窗、复制原文 ── */

  function applyNotes() {
    measureTurn();
    footRev++;
    dropNeighbors();
    for (const unit of units) { unit.noFoot = false; footNotes(unit); endNotes(unit); convertUnit(unit); if (unit.noteImages.length) prepareImages(unit); }
    if (land()) { paint(); reportAnchored(); }
  }

  const makePop = () => createFootnotePop({
    shell: scroller.closest('.sd-reader-stage') || article.parentElement || article, scroller,
    loadNotes: () => store.doc(`${book.id}::notes`),
    css: () => [baseCss(), bookCss, typographyCss(typo)],
    image: imageUrl, convert: () => zh, onError,
    writing: () => (paged() && geo?.vertical ? layout.writing : 'horizontal-tb'),
  });
  const unbindRefs = bindNoteRefs({ host }, (key, ref) => { clearSelection(); void pop?.open(key, ref); });
  // 开着繁简转换时，复制的仍是原文（映射表里的字）
  const onCopy = event => {
    if (!zh || !event.clipboardData) return;
    const sel = selectionOf();
    if (!sel) return;
    event.clipboardData.setData('text/plain', sel.text);
    event.preventDefault();
  };
  document.addEventListener('copy', onCopy, true);

  return {
    id, host, stats, bookId: book.id,
    /** 挂到外壳的 article 里（开书、换配色方案重建外壳时各一次）；scroller 是滚动容器 .sd-reader-body。 */
    mount(nextArticle, nextScroller) {
      pop?.destroy(); pop = null;
      listen(scroller, false);
      if (scroller && scroller !== nextScroller) scroller.classList.remove('sd-reader-paged');
      if (probe) { probe.remove(); probe = null; }
      article = nextArticle; scroller = nextScroller;
      article.appendChild(host);
      listen(scroller, true);
      pop = makePop();
      if (book.styled) idle(() => { if (!destroyed) pop?.prefetch(); });
      applyLayoutClasses();
      observeSizes();
      probeQuoteFont();
      geo = null;
      setPageVars();
      observeImages();
      if (cur) { if (paged() && geo) showPaged(cur); land(); paint(); }
    },
    goTo,
    next: () => turn(1),
    prev: () => turn(-1),
    /** 正文上的一次点按（宿主先处理划线、选区、抽屉）：分页时点在左右三成就翻页，返回 true。 */
    tap(event) {
      if (!paged() || !scroller || !cur) return false;
      const r = scroller.getBoundingClientRect();
      const dir = tapTurn(event.clientX, r.left, r.width, layout.rtl);
      return dir ? turn(dir) : false;
    },
    /** 换分页／滚动或横竖（readerLayout 的结果）：当前单元留着，按锚点落回；相邻单元摘掉再补。 */
    setLayout(next) {
      if (!next || sameLayout(next, layout)) return false;
      pop?.close();
      measureTurn();
      layout = next; footRev++;
      cancelIdle(prefetchHandle); prefetchHandle = null;
      for (const u of [...units]) if (u !== cur) removeUnit(u);
      applyLayoutClasses();
      observeSizes();
      setPageVars();
      if (cur && showNotes === 'page') { cur.noFoot = false; footNotes(cur); endNotes(cur); convertUnit(cur); if (cur.noteImages.length) prepareImages(cur); }
      observeImages();
      if (cur) { if (paged() && geo) showPaged(cur); land(); paint(); reportAnchored(); }
      if (paged()) schedulePrefetch(); else void maintainWindow();
      return true;
    },
    layout: () => ({ ...layout }),
    location: () => (lastLoc && cur ? lastLoc : location()),
    measure: location,
    current: () => (cur ? { ch: cur.ch, styled: cur.styled, page: cur.page, pages: cur.pages } : null),
    /** 调试与实测：挂着哪些单元、各在第几页。 */
    mounted: () => units.map(u => ({ ch: u.ch, page: u.page, pages: u.pages, current: u === cur, images: u.images?.size || 0 })),
    setTypography(next) {
      const t0 = now();
      typo = next || typo;
      measureTurn(); footRev++;
      dropNeighbors();                      // 先摘相邻单元，再换表：只重排当前这一个
      typoSheet.set(typographyCss(typo));   // 引用字体只在挂外壳时量一次：量外层样式会让整页重算一遍样式
      if (cur && needsAligned(typo)) markAligned(cur);
      if (land()) { repaintNotes(); reportAnchored(); }
      return now() - t0;
    },
    /** 注释放哪里（noteMode）：挂着的单元就地换，按锚点落回。 */
    setShowNotes(on) {
      const next = noteMode(on);
      if (next === showNotes) return false;
      showNotes = next;
      pop?.close();
      if (next === 'page' && !noteTable) { void loadNotes().then(() => { if (!destroyed && showNotes === 'page') applyNotes(); }); return true; }
      applyNotes();
      return true;
    },
    /** 换繁简转换（fn 为 null 是原文）：文本节点按原文重算，划线重画，按锚点落回。 */
    setConvert(fn) {
      const next = typeof fn === 'function' ? fn : null;
      if (next === zh) return false;
      zh = next;
      pop?.close();
      measureTurn();
      for (const unit of units) convertUnit(unit);
      if (cur) { land(); paint(); reportAnchored(); }
      return true;
    },
    /** 调试与实测：注释弹窗。 */
    footnotes: () => pop,
    /** 重画划线：有 marksFor 时按它取各单元的划线（list 不用），否则 list 是当前单元的。 */
    setMarks(list) { if (!marksFor) marks = Array.isArray(list) ? list : []; paint(); },
    /** 点中的划线：比较各条的矩形，取范围最小的那条；待挑的位置不算。names 为真时只看人物名（R5），否则不看人物名。 */
    markAt(x, y, { names = false } = {}) {
      let best = null;
      for (const unit of visibleUnits()) for (const item of unit.painted) {
        if (item.rule || Number.isInteger(item.pick) || item.name !== names) continue;
        for (const r of item.range.getClientRects()) {
          if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) {
            if (!best || item.to - item.from < best.item.to - best.item.from) best = { item, ch: unit.ch };
            break;
          }
        }
      }
      return best ? { id: best.item.id, ch: best.ch, rect: best.item.range.getBoundingClientRect(), from: best.item.from, to: best.item.to } : null;
    },
    /** 单元内区间的矩形（工具条跟随用）；ch 不给时是当前单元；不在挂着的单元里或排不出时为 null。分页时只算当前页框里的。 */
    rangeRects(from, to, ch = cur?.ch) {
      const unit = unitOf(ch);
      if (!unit || (paged() && unit !== cur)) return null;
      const r = markRange(unit, from, to);
      if (!r) return null;
      let rects = [...r.getClientRects()].filter(x => !rectEmpty(x));
      if (paged()) { const f = rootEl.getBoundingClientRect(); rects = rects.filter(x => x.right > f.left && x.left < f.right && x.bottom > f.top && x.top < f.bottom); }
      return rects;
    },
    viewport: () => (scroller ? viewport() : null),
    /** 影子根里的选区 → {ch, from, to, text, rects}（单元内偏移，去掉首尾空白）；没有或不在书里为 null。 */
    selection: selectionOf,
    clearSelection,
    contains: node => !!node && (node === host || root.contains(node)),
    destroy() {
      destroyed = true; token++;
      if (frame) cancelAnimationFrame(frame);
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      if (turnFrame) cancelAnimationFrame(turnFrame);
      cancelIdle(prefetchHandle); clearTimeout(neighborTimer);
      listen(scroller, false);
      pop?.destroy(); pop = null; unbindRefs();
      document.removeEventListener('copy', onCopy, true);
      wheelOn?.removeEventListener('wheel', onWheel); wheelOn = null;
      scroller?.classList.remove('sd-reader-paged');
      window.removeEventListener('keydown', onKey, true);
      document.fonts?.removeEventListener?.('loadingdone', onFonts);
      resizeObserver?.disconnect(); imageObserver?.disconnect();
      clearPaint();
      for (const face of faces) document.fonts.delete(face);
      for (const job of imageUrls.values()) job.then(url => { if (url) URL.revokeObjectURL(url); });
      imageUrls.clear();
      units = []; cur = null;
      probe?.remove();
      host.remove();
    },
  };
}

// 影子根里点了注号（data-qm-noteref，含标题里的、图片角标）→ onNoteRef(key, el)。在影子根上接、接了就不再往外传，
// 所以先于外壳正文上的「点左右翻页、点中间收放底栏」；键盘上回车、空格同样打开。
export function bindNoteRefs(view, onNoteRef) {
  const root = view.host.shadowRoot;
  const handler = event => {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
    const ref = event.target?.closest?.('[data-qm-noteref], [data-qm-foot]');
    if (!ref) return;
    event.stopPropagation();
    if (event.type === 'keydown') event.preventDefault();
    onNoteRef(ref.getAttribute('data-qm-noteref') || ref.getAttribute('data-qm-foot'), ref);
  };
  root.addEventListener('click', handler);
  root.addEventListener('keydown', handler);
  return () => { root.removeEventListener('click', handler); root.removeEventListener('keydown', handler); };
}
