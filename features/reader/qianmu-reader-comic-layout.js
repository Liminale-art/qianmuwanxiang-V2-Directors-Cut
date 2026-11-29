// 伴读漫画的排法（R4）：纯函数，不碰 DOM。漫画视图（-comic-view.js）用它们定单双页、缩放、平移与裁边。
// 坐标不变：一页＝一章，页号就是章号。
//
// 每本书记住的轻量设置在书目条目 meta.comicView（随千幕设置上传，所以只存与默认不同的几项、键名缩写）：
//   m  'p' 翻页 | 'w' 条漫（不写＝按图自动选）     d  'l' | 'r' 方向（不写＝跟随书）
//   pg 1 单页（不写＝双页，宽屏才生效）           sh 1 错开一页
//   f  'w' 适应宽 | 'h' 适应高 | 'o' 原尺寸（不写＝整页）   al 't' | 'b' 对齐（不写＝居中）
//   g  间距 px（1–48）                           w  条漫宽度 %（50–100；不写＝按屏宽，最宽 800px）
//   cr 1 裁白边
// 图片尺寸与裁边量在书记录 comicPages（IndexedDB，不上传）：{ s: { n: [w, h] }, c: { n: [上, 右, 下, 左] } }，裁边按千分比。

export const COMIC_FITS = Object.freeze(['page', 'width', 'height', 'orig']);
export const COMIC_ALIGNS = Object.freeze(['top', 'center', 'bottom']);
const FIT_CODE = { width: 'w', height: 'h', orig: 'o' };
const FIT_OF = { w: 'width', h: 'height', o: 'orig' };
const ALIGN_CODE = { top: 't', bottom: 'b' };
const ALIGN_OF = { t: 'top', b: 'bottom' };
export const COMIC_GAP_MAX = 48;
export const COMIC_ZOOM_MAX = 6;
export const WEBTOON_AUTO_PX = 800;   // 条漫没调过宽度时最宽多少
const FALLBACK = Object.freeze({ w: 1000, h: 1414 });   // 尺寸还不知道的页先按 A 系列竖版占位

const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };

/** 存着的设置只留认得的、与默认不同的几项。 */
export function normalizeComicView(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if (s.m === 'p' || s.m === 'w') out.m = s.m;
  if (s.d === 'l' || s.d === 'r') out.d = s.d;
  if (s.pg === 1) out.pg = 1;
  if (s.sh === 1) out.sh = 1;
  if (FIT_OF[s.f]) out.f = s.f;
  if (ALIGN_OF[s.al]) out.al = s.al;
  const g = int(s.g, 0, COMIC_GAP_MAX); if (g) out.g = g;
  const w = int(s.w, 50, 100); if (w != null && s.w != null) out.w = w;
  if (s.cr === 1) out.cr = 1;
  return out;
}

/**
 * 抽屉里改了一项：写回书目条目的 comicView（空了就删掉这个字段）。declaredDir：书自己声明的方向（'rtl' 或空）；
 * autoMode：按图自动会选的阅读方式（选的正是它就不记，仍跟着图走）。
 * key：mode（paged／webtoon）、dir（ltr／rtl）、pages（1／2）、shift、fit、align、gap、width、crop。
 */
export function writeComicView(meta, key, value, { declaredDir = '', autoMode = 'paged' } = {}) {
  if (!meta) return false;
  const s = normalizeComicView(meta.comicView);
  const on = value === true || value === 'true' || value === '1' || value === 1;
  switch (key) {
    case 'mode': if ((value === 'webtoon' ? 'webtoon' : 'paged') === autoMode) delete s.m; else s.m = value === 'webtoon' ? 'w' : 'p'; break;
    case 'dir': { const rtl = value === 'rtl'; if (rtl === (declaredDir === 'rtl')) delete s.d; else s.d = rtl ? 'r' : 'l'; break; }
    case 'pages': if (Number(value) === 1) s.pg = 1; else delete s.pg; break;
    case 'shift': if (on) s.sh = 1; else delete s.sh; break;
    case 'fit': if (FIT_CODE[value]) s.f = FIT_CODE[value]; else delete s.f; break;
    case 'align': if (ALIGN_CODE[value]) s.al = ALIGN_CODE[value]; else delete s.al; break;
    case 'gap': { const g = int(value, 0, COMIC_GAP_MAX); if (g) s.g = g; else delete s.g; break; }
    case 'width': { const w = int(value, 50, 100); if (w != null) s.w = w; else delete s.w; break; }
    case 'crop': if (on) s.cr = 1; else delete s.cr; break;
    default: return false;
  }
  const out = normalizeComicView(s);
  if (Object.keys(out).length) meta.comicView = out; else delete meta.comicView;
  return true;
}

/** 很高很窄的图占多数（已知尺寸的页里一半以上高宽比 ≥ 2.5，至少 3 页）就是条漫。 */
export function pickWebtoon(sizes) {
  const known = (sizes || []).filter(s => s && s.w > 0 && s.h > 0);
  if (known.length < 3) return false;
  return known.filter(s => s.h / s.w >= 2.5).length / known.length >= 0.5;
}

/** 宽屏：够宽且横着（双页只在这时生效）。 */
export const isWideView = (w, h) => Number(w) >= 640 && Number(w) >= Number(h) * 1.15;

/**
 * 此刻怎么排。stored：meta.comicView；declaredDir：书声明的方向；sizes：各页（裁后）尺寸，自动选条漫用；wide：宽屏。
 * 返回 { mode, autoMode, rtl, double, doubleSet, shift, fit, align, gap, width, crop, auto, wide }：double 是生效的（宽屏且没选单页），autoMode 是按图自动会选的。
 */
export function resolveComicView(stored, { declaredDir = '', sizes = [], wide = false } = {}) {
  const s = normalizeComicView(stored);
  const auto = !s.m, autoMode = pickWebtoon(sizes) ? 'webtoon' : 'paged';
  const mode = s.m === 'w' ? 'webtoon' : s.m === 'p' ? 'paged' : autoMode;
  const doubleSet = s.pg !== 1;
  return {
    mode, autoMode, auto, wide: !!wide,
    rtl: s.d ? s.d === 'r' : declaredDir === 'rtl',
    doubleSet, double: doubleSet && !!wide, shift: s.sh === 1,
    fit: FIT_OF[s.f] || 'page', align: ALIGN_OF[s.al] || 'center',
    gap: s.g || 0, width: s.w ?? null, crop: s.cr === 1,
  };
}

/* ── 页与尺寸 ── */

/** 一页（章）里的图号：内容里第一个 ⟦img:n⟧；没有图（文字页）为 0。 */
export function comicPageImage(chapter) {
  const m = /⟦img:(\d+)⟧/.exec(String(chapter?.content || ''));
  return m ? Number(m[1]) : 0;
}

/** 裁边后的尺寸。crop：[上, 右, 下, 左] 千分比。 */
export function croppedSize(size, crop) {
  if (!size) return null;
  if (!crop) return { w: size.w, h: size.h };
  const [t, r, b, l] = crop;
  return { w: Math.max(1, size.w * (1 - (l + r) / 1000)), h: Math.max(1, size.h * (1 - (t + b) / 1000)) };
}

/** 横图（宽大于高）当跨页，单独一屏。 */
export const isLandscape = size => !!size && size.w > size.h * 1.02;

/**
 * 单双页的分屏：[[0], [1, 2], [3], …]（页号升序）。双页时封面单独一屏；错开一页时封面之后那一页也单独；
 * 横图单独一屏，跟它相邻、凑不成一对的那页也单独。landscape(i) → 第 i 页是不是横图。
 */
export function planSpreads(count, { double = false, shift = false, landscape = () => false } = {}) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const out = [];
  if (!double) { for (let i = 0; i < n; i++) out.push([i]); return out; }
  let i = 0;
  if (n) out.push([i++]);
  if (shift && i < n) out.push([i++]);
  while (i < n) {
    if (landscape(i) || i + 1 >= n || landscape(i + 1)) { out.push([i]); i++; continue; }
    out.push([i, i + 1]); i += 2;
  }
  return out;
}

/** 第 page 页在第几屏。 */
export function spreadOf(spreads, page) {
  const p = Math.max(0, Math.floor(Number(page) || 0));
  let lo = 0, hi = spreads.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, sp = spreads[mid];
    if (p < sp[0]) hi = mid - 1; else if (p > sp[sp.length - 1]) lo = mid + 1; else return mid;
  }
  return Math.max(0, Math.min(spreads.length - 1, lo));
}

/**
 * 一屏的大小（缩放为 1 时，屏幕 px）：几页按同一高度并排，页间留 gap。sizes：按显示顺序（右到左时已倒过来）。
 * fit：page 整页放下、width 宽贴满、height 高贴满、orig 原尺寸（按最高那页的像素高）。
 * 返回 { w, h, parts: [{ x, w, h }] }。
 */
export function spreadLayout(sizes, view, fit = 'page', gap = 0) {
  const list = (sizes || []).map(s => (s && s.w > 0 && s.h > 0 ? s : FALLBACK));
  const vw = Math.max(1, Number(view?.w) || 1), vh = Math.max(1, Number(view?.h) || 1);
  const aspect = list.reduce((sum, s) => sum + s.w / s.h, 0) || 1;
  const gaps = Math.max(0, list.length - 1) * Math.max(0, Number(gap) || 0);
  const byWidth = Math.max(1, (vw - gaps) / aspect);
  let h;
  if (fit === 'width') h = byWidth;
  else if (fit === 'height') h = vh;
  else if (fit === 'orig') h = Math.max(...list.map(s => s.h));
  else h = Math.min(vh, byWidth);
  let x = 0;
  const parts = list.map(s => { const w = h * s.w / s.h, part = { x, w, h }; x += w + (gaps ? gap : 0); return part; });
  return { w: Math.max(1, x - (gaps ? gap : 0)), h, parts };
}

/* ── 缩放与平移（pos 是内容左上角相对视口的位置，内容比视口小时按对齐摆放） ── */

const axis = (c, v, p, align) => (c <= v + 0.5 ? (align === 'start' ? 0 : align === 'end' ? v - c : (v - c) / 2) : Math.min(0, Math.max(v - c, p)));
const vAlign = a => (a === 'top' ? 'start' : a === 'bottom' ? 'end' : 'center');

/** 夹到能看的范围。content／view：{ w, h }。 */
export function clampPan(content, view, pos, align = 'center') {
  return { x: axis(content.w, view.w, pos.x, 'center'), y: axis(content.h, view.h, pos.y, vAlign(align)) };
}

export const overflows = (content, view) => content.w > view.w + 0.5 || content.h > view.h + 0.5;

/** 翻到一屏时的起点：往后翻从开头（上、按方向的起始边），往回翻从末尾，好接着看。 */
export function landPan(content, view, { back = false, rtl = false, align = 'center' } = {}) {
  const top = !back, startLeft = rtl ? back : !back;
  return clampPan(content, view, { x: startLeft ? 0 : view.w - content.w, y: top ? 0 : view.h - content.h }, align);
}

/**
 * 放大时的「下一页」：先在这一屏里挪（往下九成屏；到底了再按方向横挪、回到顶），挪不动了返回 null（该翻页了）。
 * 往回同理。
 */
export function panStep(content, view, pos, dir, { rtl = false, align = 'center' } = {}) {
  const eps = 0.5, p = clampPan(content, view, pos, align);
  const minX = view.w - content.w, minY = view.h - content.h;
  const hOver = content.w > view.w + eps, vOver = content.h > view.h + eps;
  if (dir > 0) {
    if (vOver && p.y > minY + eps) return clampPan(content, view, { x: p.x, y: p.y - view.h * 0.9 }, align);
    if (hOver && !rtl && p.x > minX + eps) return clampPan(content, view, { x: p.x - view.w * 0.9, y: 0 }, align);
    if (hOver && rtl && p.x < -eps) return clampPan(content, view, { x: p.x + view.w * 0.9, y: 0 }, align);
    return null;
  }
  if (vOver && p.y < -eps) return clampPan(content, view, { x: p.x, y: p.y + view.h * 0.9 }, align);
  if (hOver && !rtl && p.x < -eps) return clampPan(content, view, { x: p.x + view.w * 0.9, y: minY }, align);
  if (hOver && rtl && p.x > minX + eps) return clampPan(content, view, { x: p.x - view.w * 0.9, y: minY }, align);
  return null;
}

/** 以 point（视口坐标）为中心从 z0 缩放到 z1 后内容的位置。 */
export const zoomAt = (pos, z0, z1, point) => ({ x: point.x - (point.x - pos.x) * (z1 / z0), y: point.y - (point.y - pos.y) * (z1 / z0) });

/** 拖到边上还往外划：横向拖动的起点已贴着那一边（往左划要贴右边，往右划要贴左边）。 */
export function atEdgeFor(content, view, pos, dx) {
  if (content.w <= view.w + 0.5) return true;
  return dx < 0 ? pos.x <= view.w - content.w + 0.5 : pos.x >= -0.5;
}

/* ── 条漫 ── */

/** 条漫一页的显示宽度：调过宽度按百分比；没调过按屏宽，最宽 800px。 */
export const webtoonWidth = (viewW, width) => Math.max(1, Math.round(width ? viewW * width / 100 : Math.min(viewW, WEBTOON_AUTO_PX)));

/** 各页顶端（相对第一页）。heights：各页高；gap：页间距。 */
export function webtoonTops(heights, gap = 0) {
  const tops = new Array(heights.length);
  let y = 0;
  for (let i = 0; i < heights.length; i++) { tops[i] = y; y += heights[i] + gap; }
  return tops;
}

/** y 落在第几页（最后一个顶端 ≤ y 的页）。 */
export function pageAtY(tops, y) {
  let lo = 0, hi = tops.length - 1, found = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (tops[mid] <= y) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  return found;
}

/* ── 裁白边 ── */

/**
 * 图四周的白边（千分比 [上, 右, 下, 左]）。data：RGBA；亮度 ≥ white 算白。一行／一列里非白的像素不到 tolerance 算空白。
 * 每边最多裁 maxSide；四边都不到 1% 时返回 [0,0,0,0]（量过、不用裁）。
 */
export function trimBox(data, w, h, { white = 232, tolerance = 0.006, maxSide = 0.25 } = {}) {
  if (!data || !(w > 0) || !(h > 0) || data.length < w * h * 4) return [0, 0, 0, 0];
  const ink = (x, y) => { const k = (y * w + x) * 4; return data[k + 3] > 16 && (data[k] * 0.299 + data[k + 1] * 0.587 + data[k + 2] * 0.114) < white; };
  const rowInk = y => { let c = 0; for (let x = 0; x < w; x++) if (ink(x, y)) c++; return c; };
  const colInk = (x, y0, y1) => { let c = 0; for (let y = y0; y < y1; y++) if (ink(x, y)) c++; return c; };
  const rowMin = Math.max(2, w * tolerance);   // 一两个噪点不算画
  let top = 0; while (top < h && rowInk(top) < rowMin) top++;
  if (top >= h) return [0, 0, 0, 0];   // 整页空白：不裁
  let bottom = h - 1; while (bottom > top && rowInk(bottom) < rowMin) bottom--;
  const colMin = Math.max(2, (bottom - top + 1) * tolerance);
  let left = 0; while (left < w && colInk(left, top, bottom + 1) < colMin) left++;
  let right = w - 1; while (right > left && colInk(right, top, bottom + 1) < colMin) right--;
  const cap = v => Math.round(Math.min(maxSide, Math.max(0, v)) * 1000);
  const box = [cap(top / h), cap((w - 1 - right) / w), cap((h - 1 - bottom) / h), cap(left / w)];
  return box.every(v => v < 10) ? [0, 0, 0, 0] : box.map(v => (v < 10 ? 0 : v));
}

/** 书记录里的尺寸与裁边缓存整理成 Map（坏值丢掉）。 */
export function readComicPages(raw) {
  const sizes = new Map(), crops = new Map();
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const [k, v] of Object.entries(src.s || {})) {
    const n = Number(k);
    if (Number.isInteger(n) && n > 0 && Array.isArray(v) && v[0] > 0 && v[1] > 0) sizes.set(n, { w: Math.round(v[0]), h: Math.round(v[1]) });
  }
  for (const [k, v] of Object.entries(src.c || {})) {
    const n = Number(k);
    if (Number.isInteger(n) && n > 0 && Array.isArray(v) && v.length === 4 && v.every(x => Number.isInteger(x) && x >= 0 && x <= 500)) crops.set(n, v.slice());
  }
  return { sizes, crops };
}

/** Map 写回书记录的样子。 */
export function writeComicPages({ sizes, crops }) {
  const s = {}, c = {};
  for (const [n, v] of sizes) s[n] = [v.w, v.h];
  for (const [n, v] of crops) c[n] = v;
  return { s, c };
}
