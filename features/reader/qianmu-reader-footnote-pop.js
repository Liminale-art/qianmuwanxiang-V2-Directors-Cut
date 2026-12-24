// 注释弹窗（方案 5.9）。书视图在影子根里接到注号（data-qm-noteref）的点按后交给这里：按 key 查导入时存的注释
// （reader_docs `${bookId}::notes`），注文再净化一次、放进弹窗自己的影子根，套书的样式与 qm-user 层，字色跟主题。
// 弹窗挂在阅读层外壳上（影子根外），不受分页 transform 影响；锚在注号最后一个矩形旁，横排上下、竖排左右，
// 手机（窄屏或双指放大过）改成底部抽屉。翻页、换单元、滚动超过 8 px、窗口尺寸变化、点弹窗外、Esc 都收起。
// 注文里的注号在弹窗内换内容并压返回栈。定位函数是纯函数，测试直接调。
import { sanitizeBookDocument } from './qianmu-reader-sanitize.js';
import { toDom } from './qianmu-reader-anchor.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
export const POP_MARGIN = 8;
export const POP_GAP = 6;
export const POP_MAX_RATIO = 0.4;
export const SCROLL_CLOSE_PX = 8;

/** 用底部抽屉还是锚在注号旁：视口宽不到 480，或 visualViewport 放大过（scale > 1.05）。 */
export function popupMode({ width, scale = 1 } = {}) {
  return (Number(width) || 0) < 480 || (Number(scale) || 1) > 1.05 ? 'sheet' : 'anchor';
}

/** 最大高度：视口高的四成。 */
export const popMaxHeight = vh => Math.max(80, Math.round((Number(vh) || 0) * POP_MAX_RATIO));

const clamp = (v, lo, hi) => (hi < lo ? lo : Math.max(lo, Math.min(hi, v)));

/**
 * 锚定位置（都是视口坐标）。anchor：注号最后一个矩形；bounds：阅读层；size：弹窗量好的 {width, height}。
 * writing：horizontal-tb｜vertical-rl｜vertical-lr。横排优先放下方，下方放不下、上方更宽裕就翻到上方；
 * 竖排 rl 优先放左侧（后文那一侧），lr 优先右侧，放不下就换另一侧。另一维夹在阅读层内、留 margin。
 * 返回 { left, top, side }。
 */
export function placeAnchored({ anchor, bounds, size, writing = 'horizontal-tb', margin = POP_MARGIN, gap = POP_GAP }) {
  const w = size.width, h = size.height;
  const minL = bounds.left + margin, maxL = bounds.right - margin - w;
  const minT = bounds.top + margin, maxT = bounds.bottom - margin - h;
  if (/^vertical/.test(writing)) {
    const roomLeft = anchor.left - gap - minL - w, roomRight = maxL - (anchor.right + gap);
    const preferLeft = writing !== 'vertical-lr';
    let side = preferLeft ? 'left' : 'right';
    if (side === 'left' && roomLeft < 0 && roomRight > roomLeft) side = 'right';
    else if (side === 'right' && roomRight < 0 && roomLeft > roomRight) side = 'left';
    const left = clamp(side === 'left' ? anchor.left - gap - w : anchor.right + gap, minL, maxL);
    const top = clamp(anchor.top + (anchor.bottom - anchor.top) / 2 - h / 2, minT, maxT);
    return { left, top, side };
  }
  const below = maxT - (anchor.bottom + gap), above = anchor.top - gap - h - minT;
  const side = below < 0 && above > below ? 'above' : 'below';
  const top = clamp(side === 'below' ? anchor.bottom + gap : anchor.top - gap - h, minT, maxT);
  const left = clamp(anchor.left + (anchor.right - anchor.left) / 2 - w / 2, minL, maxL);
  return { left, top, side };
}

/** 底部抽屉：宽满可视视口，底边贴在 offsetTop + height（视口坐标）。 */
export function placeSheet({ viewport, height }) {
  return { left: viewport.left, top: viewport.top + viewport.height - height, width: viewport.width, side: 'sheet' };
}

// 弹窗里只用到的几条（不进 @layer，压过书的样式）：字色、底色强制跟主题（书里常把注释写死成黑字），换行与连续空格照原样。
export const POP_CSS ='.qm-book-root{padding:2px 2px 4px;}'
  + '.qm-fn,.qm-fn :where(*){color:inherit !important;background:transparent !important;}'
  + '.qm-fn .qm-body{font-size:calc(var(--qm-fs) * .88);white-space:pre-wrap;}'
  + '.qm-fn :where(p,li,dd,div){text-indent:0 !important;margin-block:0 .4em !important;}'
  + '.qm-fn :where(aside,ol,ul,li,div,p,section){display:revert !important;visibility:visible !important;}'
  + '.qm-fn img.qm-inl{height:1em;width:auto;vertical-align:-0.12em;}'
  + '.qm-fn [data-qm-noteref]{color:var(--sd-accent,currentColor) !important;}';

/** 一条注释 → 节点：注文再净化一次，按原文档的类名包一层（弹窗与页底注释共用）。 */
export function noteBody(note) {
  const parsed = new DOMParser().parseFromString(`<body xmlns="${XHTML}">${String(note.html || '')}</body>`, 'application/xhtml+xml');
  if (parsed.getElementsByTagName('parsererror').length) throw new Error('reader note unreadable');
  const doc = Number.isInteger(note.doc) && note.doc >= 0 ? note.doc : 0;
  const { root: clean } = sanitizeBookDocument(parsed.documentElement, { doc, mode: 'stored', resolveCssUrl: u => (/^qm-img:\d+$/.test(u) ? u : null) });
  const html = document.createElement('div'); html.className = `qm-html qm-d${doc}`;
  const body = document.createElement('div'); body.className = 'qm-body';
  html.appendChild(body);
  for (const child of clean.childNodes || []) { const dom = toDom(child, document); if (dom) body.appendChild(dom); }
  return html;
}

/**
 * opts:
 *   shell                  外壳（.sd-reader-stage），弹窗挂在它下面
 *   scroller               滚动容器（滚动、qm-turn）
 *   loadNotes()            → Promise<{notes, refs}|null>
 *   css()                  → [CSS 串]（qm-base、书、qm-user），与书视图同一份
 *   image(n)               → Promise<url|null>
 *   convert()              → 繁简转换函数或 null（只换显示）
 *   writing()              → 当前排版方向
 *   onError(error)
 */
export function createFootnotePop(opts) {
  const { shell, scroller } = opts;
  const onError = typeof opts.onError === 'function' ? opts.onError : error => console.warn('[qianmu] footnote', error);
  let notesJob = null, el = null, bodyHost = null, root = null, back = null;
  let current = null, stack = [], openScroll = 0, suppressClick = false, suppressTimer = 0, mode = 'anchor', anchorEl = null;
  const stats = { lastOpenMs: 0 };

  const notes = () => {
    if (!notesJob) notesJob = Promise.resolve().then(opts.loadNotes).then(rec => (rec && typeof rec === 'object' && rec.notes && typeof rec.notes === 'object' ? rec : null));
    notesJob.catch(() => { notesJob = null; });   // 读失败下次再读；错误由 open 报
    return notesJob;
  };

  function ensure() {
    if (el?.isConnected) return;
    el = document.createElement('div');
    el.className = 'sd-reader-fnpop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '注释');
    el.hidden = true;
    back = document.createElement('button');
    back.type = 'button'; back.className = 'sd-reader-fnpop-back'; back.title = '返回'; back.setAttribute('aria-label', '返回'); back.hidden = true;
    back.innerHTML = '<i class="fa-solid fa-chevron-left"></i>';
    back.addEventListener('click', event => { event.stopPropagation(); const prev = stack.pop(); if (prev) void show(prev, null, true); });
    bodyHost = document.createElement('div');
    bodyHost.className = 'sd-reader-fnpop-body';
    root = bodyHost.attachShadow({ mode: 'open' });
    root.addEventListener('click', event => {
      const ref = event.target?.closest?.('[data-qm-noteref]');
      if (!ref) return;
      event.stopPropagation();
      if (current) stack.push(current);
      void show(ref.getAttribute('data-qm-noteref'), null, true);
    });
    el.append(back, bodyHost);
    shell.appendChild(el);
  }

  // 注文 → 节点（再净化一次；书内图换成显示地址；繁简只换显示）
  async function build(note) {
    const book = document.createElement('div');
    book.className = 'qm-book-root qm-fn';
    book.appendChild(noteBody(note));
    const zh = opts.convert?.();
    if (zh) {
      const walker = document.createTreeWalker(book, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) { const next = zh(t.data); if (next.length === t.data.length) t.data = next; }
    }
    await Promise.all([...book.querySelectorAll('img[data-qm-img]')].map(async img => {
      img.classList.add('qm-inl');
      const url = await opts.image(Number(img.getAttribute('data-qm-img')) || 0);
      if (url) img.src = url; else img.hidden = true;
    }));
    return book;
  }

  const viewportBox = () => {
    const vv = window.visualViewport;
    return vv ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height, scale: vv.scale }
      : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, scale: 1 };
  };

  function place() {
    if (!el || el.hidden) return;
    const vp = viewportBox(), s = shell.getBoundingClientRect();
    mode = popupMode({ width: window.innerWidth, scale: vp.scale });
    el.classList.toggle('is-sheet', mode === 'sheet');
    const maxH = popMaxHeight(mode === 'sheet' ? vp.height : window.innerHeight);
    bodyHost.style.maxHeight = `${maxH}px`;
    if (mode === 'sheet') {
      el.style.width = `${vp.width}px`; el.style.maxWidth = 'none';
      const p = placeSheet({ viewport: vp, height: el.offsetHeight });
      el.style.left = `${p.left - s.left}px`; el.style.top = `${p.top - s.top}px`;
      return;
    }
    const box = (scroller || shell).getBoundingClientRect();   // 阅读层与视口的交集
    const bounds = { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(window.innerWidth, box.right), bottom: Math.min(window.innerHeight, box.bottom) };
    el.style.width = ''; el.style.maxWidth = `${Math.max(160, Math.min(440, bounds.right - bounds.left - POP_MARGIN * 2))}px`;
    const rects = anchorEl?.isConnected ? [...anchorEl.getClientRects()].filter(r => r.width || r.height) : [];
    const anchor = rects.length ? rects[rects.length - 1] : anchorEl?.getBoundingClientRect?.() || { left: bounds.left, right: bounds.left, top: bounds.top, bottom: bounds.top };
    const p = placeAnchored({ anchor, bounds, size: { width: el.offsetWidth, height: el.offsetHeight }, writing: opts.writing?.() || 'horizontal-tb' });
    el.dataset.side = p.side;
    el.style.left = `${p.left - s.left}px`; el.style.top = `${p.top - s.top}px`;
  }

  async function show(key, ref, inner = false) {
    const t0 = performance.now();
    let rec;
    try { rec = await notes(); } catch (error) { onError(error); return false; }
    const note = rec?.notes?.[key];
    if (!note || typeof note.html !== 'string') return false;
    let node;
    try { node = await build(note); } catch (error) { onError(error); return false; }
    ensure();
    root.replaceChildren();
    root.adoptedStyleSheets = [];
    const sheet = document.createElement('style');
    sheet.textContent = [...(opts.css?.() || []), POP_CSS].join('\n');
    root.append(sheet, node);
    current = key;
    if (!inner) { stack = []; anchorEl = ref; }
    back.hidden = !stack.length;
    el.hidden = false;
    el.style.visibility = 'hidden';
    place();
    el.style.visibility = '';
    bodyHost.scrollTop = 0;
    openScroll = scroller?.scrollTop || 0;
    listen(true);
    stats.lastOpenMs = performance.now() - t0;
    return true;
  }

  function close() {
    if (!el || el.hidden) return;
    el.hidden = true;
    root?.replaceChildren();
    current = null; stack = []; anchorEl = null;
    listen(false);
  }

  /* ── 收起的时机 ── */
  const inside = event => (event.composedPath?.() || []).includes(el);
  const onPointer = event => {
    if (inside(event)) return;
    const path = event.composedPath?.() || [];
    const onRef = path.some(n => n?.nodeType === 1 && n.hasAttribute?.('data-qm-noteref'));
    close();
    // 点在正文空白处只收弹窗，不再翻页、不收放底栏；点在别的注号上照常打开那一条
    if (!onRef && scroller && path.includes(scroller)) {
      suppressClick = true;
      clearTimeout(suppressTimer); suppressTimer = setTimeout(() => { suppressClick = false; }, 600);
    }
  };
  const onClickCapture = event => {
    if (!suppressClick) return;
    suppressClick = false;
    if (scroller && (event.composedPath?.() || []).includes(scroller)) { event.stopPropagation(); event.preventDefault(); }
  };
  const onKey = event => { if (event.key === 'Escape' && el && !el.hidden) { event.preventDefault(); event.stopPropagation(); close(); } };
  const onScroll = () => { if (Math.abs((scroller?.scrollTop || 0) - openScroll) > SCROLL_CLOSE_PX) close(); };
  const onResize = () => close();
  const onViewport = () => { if (mode === 'sheet') place(); else if (window.visualViewport && popupMode({ width: window.innerWidth, scale: window.visualViewport.scale }) === 'sheet') close(); };
  let listening = false;
  function listen(on) {
    if (on === listening) return;
    listening = on;
    const fn = on ? 'addEventListener' : 'removeEventListener';
    document[fn]('pointerdown', onPointer, true);
    window[fn]('keydown', onKey, true);
    window[fn]('resize', onResize);
    scroller?.[fn]('scroll', onScroll, { passive: true });
    scroller?.[fn]('qm-turn', close);
    window.visualViewport?.[fn]('resize', onViewport);
    window.visualViewport?.[fn]('scroll', onViewport);
  }
  // 吞掉「收弹窗那一下」的点按：一直挂着（收起后的那次 click 才到）
  window.addEventListener('click', onClickCapture, true);

  return {
    stats,
    open: (key, ref) => show(key, ref, false),
    close,
    isOpen: () => !!el && !el.hidden,
    current: () => current,
    /** 开书后空闲时先读一遍注释表（首次点注号不用等库）。 */
    prefetch: () => { notes().catch(onError); },
    destroy() {
      close();
      clearTimeout(suppressTimer);
      window.removeEventListener('click', onClickCapture, true);
      el?.remove(); el = null;
    },
  };
}
