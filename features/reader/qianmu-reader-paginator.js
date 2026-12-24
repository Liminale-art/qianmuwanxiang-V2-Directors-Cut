// 伴读的分页与滚动（方案 5.4、5.5；S4）。纯函数：怎么排（分页／滚动、横竖、翻页方向）、页的几何、
// 某一页上第一个与最后一个字（只读矩形，不碰 DOM）、点按／按键／滑动换成翻页方向。书视图（-view.js）用它们量与翻。
//
// 分页：单元放进多栏容器（栏宽＝页宽，栏高＝页高，column-fill:auto），多出来的栏沿行内方向排下去；
// 翻页只改容器的 translate。横排的栏往右排、translateX；竖排的行内方向是纵向，栏往下排、translateY。
// 栏一律按 ltr 排，从右往左翻（竖排右起、书声明了 rtl）只把点按、按键、滑动的方向倒过来。

export const READER_MODES = ['paged', 'scroll'];
export const WRITING_MODES = ['book', 'horizontal', 'vertical-rl', 'vertical-lr'];
export const PAGE_GAP = 48;   // 栏间距：页框只露一栏，这段留白挡住相邻一页的字形外溢

const VERTICAL = /^vertical-(rl|lr)$/;

/**
 * 这本书此刻怎么排。coread：设置（readerMode、writingMode）；book：{ comic, writing, pageProgression }。
 * 返回 { mode, writing, rtl, continuous }：
 *   mode        paged | scroll（漫画仍走自己的路：滚动、一次一页，不接续）
 *   writing     horizontal-tb | vertical-rl | vertical-lr（滚动模式一律横排）
 *   rtl         下一页在左边（竖排右起，或横排的书自己声明了 rtl）
 *   continuous  滚动模式读到单元末尾接下一个单元
 */
export function readerLayout(coread = {}, book = {}) {
  if (book.comic) return { mode: 'scroll', writing: 'horizontal-tb', rtl: false, continuous: false };
  const mode = coread.readerMode === 'scroll' ? 'scroll' : 'paged';
  const own = VERTICAL.test(book.writing || '') ? book.writing : 'horizontal-tb';
  const pick = coread.writingMode;
  let writing = pick === 'horizontal' ? 'horizontal-tb' : VERTICAL.test(pick || '') ? pick : own;
  if (mode === 'scroll') writing = 'horizontal-tb';
  // 竖排的书多半声明 rtl；用户强制横排后它就是普通的横排书，从左往右翻
  const rtl = writing === 'vertical-rl' || (writing === 'horizontal-tb' && own === 'horizontal-tb' && book.pageProgression === 'rtl');
  return { mode, writing, rtl, continuous: true };
}

export const sameLayout = (a, b) => !!a && !!b && a.mode === b.mode && a.writing === b.writing && a.rtl === b.rtl && a.continuous === b.continuous;

/** 页的几何：width／height 是页框的大小（px）。stride 是相邻两页在流向上的距离。 */
export function pageGeometry({ width, height, writing = 'horizontal-tb', gap = PAGE_GAP }) {
  const pageW = Math.max(1, Math.floor(Number(width) || 0)), pageH = Math.max(1, Math.floor(Number(height) || 0));
  const vertical = VERTICAL.test(writing);
  const extent = vertical ? pageH : pageW;
  return { pageW, pageH, gap, vertical, extent, stride: extent + gap };
}

export const sameGeometry = (a, b) => !!a && !!b && a.pageW === b.pageW && a.pageH === b.pageH && a.vertical === b.vertical && a.gap === b.gap;

/** 页数：单元末尾的哨兵离单元起点 pos（沿流向，px）。 */
export function pageCount(pos, geo) {
  const n = Math.floor((Math.max(0, Number(pos) || 0) + 0.5) / geo.stride) + 1;
  return Math.max(1, n);
}

/** 流向上的位置 pos（离单元起点）落在第几页。 */
export function pageOf(pos, geo, pages = Infinity) {
  const p = Math.floor((Math.max(0, Number(pos) || 0) + 0.5) / geo.stride);
  return Math.max(0, Math.min(Math.max(0, pages - 1), p));
}

/** 第 p 页的平移（CSS transform）。 */
export const pageTransform = (p, geo) => (geo.vertical ? `translate3d(0,${-p * geo.stride}px,0)` : `translate3d(${-p * geo.stride}px,0,0)`);

/**
 * 第 p 页上第一个字与看到的最后一个字之后（单元内偏移）。
 * items：[{start, length, atom}]（映射表的 items）；total：单元长度；
 * span(i) → {a0, a1}：第 i 项沿流向的起止（离单元起点，px）；排不出（display:none）时为 null；
 * char(i, k) → {a0, a1}：第 i 项里第 k 个字的起止。
 * 每一项落在哪一页随文档顺序单调不减（多栏按顺序排），所以都能二分；返回 { start, end }，end ≥ start。
 */
export function pageRange(items, total, p, geo, span, char) {
  const n = items.length;
  if (!n) return { start: 0, end: total };
  const lo = p * geo.stride, hi = lo + geo.extent;
  // 第一个满足 pred 的下标；遇到排不出的项往后找最近排得出的
  const first = pred => {
    let a = 0, b = n - 1, found = n;
    while (a <= b) {
      const mid = (a + b) >> 1;
      let j = mid, r = span(j);
      while (!r && j < b) r = span(++j);
      if (!r) { b = mid - 1; continue; }
      if (pred(r)) { found = j; b = mid - 1; } else a = j + 1;
    }
    return found;
  };
  let start = total;
  const i = first(r => r.a1 > lo + 0.5);
  if (i < n) {
    const item = items[i], r = span(i);
    if (r.a0 >= lo - 0.5) start = item.start;
    else if (item.atom) start = i + 1 < n ? items[i + 1].start : total;   // 图从上一页跨过来：从图后算起
    else {
      let a = 0, b = item.length - 1, k = item.length;
      while (a <= b) { const mid = (a + b) >> 1; if (char(i, mid).a0 >= lo - 0.5) { k = mid; b = mid - 1; } else a = mid + 1; }
      start = item.start + k;
    }
  }
  let end = start;
  let j = first(r => r.a0 >= hi - 0.5) - 1;
  while (j >= 0 && !span(j)) j--;
  if (j >= 0) {
    const item = items[j], r = span(j);
    if (r.a1 <= hi + 0.5) end = item.start + item.length;
    else if (item.atom) end = item.start;
    else {
      let a = 0, b = item.length - 1, k = -1;
      while (a <= b) { const mid = (a + b) >> 1; if (char(j, mid).a1 <= hi + 0.5) { k = mid; a = mid + 1; } else b = mid - 1; }
      end = item.start + k + 1;
    }
    if (j === n - 1 && r.a1 <= hi + 0.5) end = total;
  }
  start = Math.min(start, total);
  return { start, end: Math.max(start, Math.min(end, total)) };
}

/* ── 点按、按键、滑动 → 翻页方向（1 下一页，-1 上一页，0 不翻） ── */

/** 点在页上：左三成、右三成翻页，中间不翻（交给宿主切换栏）。rtl 时左边是下一页。 */
export function tapTurn(x, left, width, rtl = false) {
  const w = Number(width) || 0;
  if (w <= 0) return 0;
  const r = (Number(x) - Number(left)) / w;
  const side = r < 0.3 ? -1 : r > 0.7 ? 1 : 0;
  return rtl ? -side : side;
}

/** 按键：← → 按方向（rtl 倒过来），PageUp／PageDown、空格（Shift＋空格往回）不管方向。 */
export function keyTurn(key, { shift = false, rtl = false } = {}) {
  if (key === 'ArrowRight') return rtl ? -1 : 1;
  if (key === 'ArrowLeft') return rtl ? 1 : -1;
  if (key === 'PageDown') return 1;
  if (key === 'PageUp') return -1;
  if (key === ' ' || key === 'Spacebar') return shift ? -1 : 1;
  return 0;
}

/** 横向滑动：手指往左划是下一页（rtl 时往右划）。太短、太斜、太慢的不算。 */
export function swipeTurn(dx, dy, ms, rtl = false) {
  const ax = Math.abs(Number(dx) || 0), ay = Math.abs(Number(dy) || 0);
  if (ax < 40 || ax < ay * 1.5 || !(Number(ms) <= 800)) return 0;
  const turn = dx < 0 ? 1 : -1;
  return rtl ? -turn : turn;
}

/** 滚轮：一阵连着的滚动只翻一页，停 250 ms 以上才算下一次。返回 [方向, 记下的时间]。 */
export function wheelTurn(dx, dy, now, lastAt) {
  const quiet = !(now - lastAt < 250);
  const d = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
  if (!quiet || Math.abs(d) < 4) return [0, now];
  return [d > 0 ? 1 : -1, now];
}

/* ── 滚动模式的窗口：最多挂 3 个单元 ── */

export const WINDOW_UNITS = 3;

/**
 * 窗口里该摘哪一个、该补哪一个。mounted：按章号排好的 [{ch, top, bottom}]（相对视口的 px）；
 * view：{ top, bottom }；count：全书单元数；ahead：提前多远就补（一屏）。
 * 返回 { drop: ch | null, load: ch | null }：超过 3 个时先摘离视口最远、且离视口一屏以外的那一个；
 * 再补离视口近的一头。几个很短的单元挤在一屏里时摘不掉，窗口暂到 4 个，第 5 个不补（免得补了又摘、来回抖）。
 */
export function windowPlan(mounted, view, count, ahead) {
  const out = { drop: null, load: null };
  if (!mounted.length) return out;
  const dist = u => Math.max(view.top - u.bottom, u.top - view.bottom);
  if (mounted.length > WINDOW_UNITS) {
    const far = mounted.filter(u => dist(u) >= ahead).sort((a, b) => dist(b) - dist(a))[0];
    if (far) { out.drop = far.ch; return out; }
  }
  if (mounted.length > WINDOW_UNITS) return out;
  const first = mounted[0], last = mounted[mounted.length - 1];
  const below = last.bottom - view.bottom, above = view.top - first.top;
  const needNext = last.ch + 1 < count && below < ahead;
  const needPrev = first.ch > 0 && above < ahead;
  if (needNext && (!needPrev || below <= above)) out.load = last.ch + 1;
  else if (needPrev) out.load = first.ch - 1;
  return out;
}

/** 摘下一个单元时哪些图的地址可以释放：别的挂着的单元与书的样式都不用、也确实建过地址的。 */
export function releasableImages(gone, others, cssImages, created) {
  const out = [];
  for (const n of gone || []) if (!cssImages.has(n) && created.has(n) && !others.some(set => set?.has(n))) out.push(n);
  return out;
}

/** 影子根里与排法有关的规则（放进 qm-user 层，压过书自己的 writing-mode）。 */
export function layoutCss(layout = {}) {
  const writing = VERTICAL.test(layout.writing || '') ? layout.writing : 'horizontal-tb';
  // 竖排时图不能大过一页：书里常写死 width（如 900px），竖排时宽是块方向，max-width:100% 拦不住，
  // 图会伸出页框左边被裁掉。放在底层并加 !important（层叠里底层的 !important 压过书的样式，含书自己的 !important），只限尺寸上限。
  const cap = writing === 'horizontal-tb' ? '' : '@layer qm-base{.qm-paged img{max-width:var(--qm-page-w) !important;max-height:var(--qm-page-h) !important;}}';
  // 分页时一行也可以单独留在页首或页尾：默认的「至少两行」会把整行推到下一页，页底空出一截
  const fill = '@layer qm-base{.qm-paged .qm-unit,.qm-paged .qm-unit *{orphans:1 !important;widows:1 !important;}}';
  return `${cap}${fill}@layer qm-user{.qm-unit{writing-mode:${writing};}.qm-unit :where(.qm-html,.qm-body){writing-mode:inherit;}}`;
}
