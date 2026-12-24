// 首页「读过的书」那一排：哪几本斜着靠、翻开与合上时整排怎么动。
// 宽度一次改到位，再把每本从原来看见的地方滑到新位置（只动 translate／rotate，不逐帧重排），翻开的那本往两边推，近的歪得多、远的少。
export const BOOK = Object.freeze({ w: 104, h: 150, gap: 4, open: 22, slice: 7 });   // open：翻开后封面偏多少度；slice：书脊取封面左边的几分之一
export const SHELF_MS = 680;
export const SHELF_EASE = 'cubic-bezier(.36, .08, .16, 1)';
const rad = deg => deg * Math.PI / 180;

const seed = text => { let n = 2166136261; for (const ch of String(text)) n = Math.imul(n ^ ch.charCodeAt(0), 16777619) >>> 0; return n; };
/**
 * 每本歪几度（负：往左靠，正：往右靠，0：立着）。跟着书走，不会每次打开都变。
 * 歪的书得有立着的书可靠：头一本不往左、末一本不往右，相邻两本不都歪。三本以上时至少有一本歪。
 */
export function shelfLeans(ids) {
  const out = ids.map(() => 0), last = ids.length - 1;
  if (ids.length < 3) return out;
  const angle = n => 2.5 + (n >>> 8) % 40 / 10;
  for (let i = 1; i <= last; i++) {
    const n = seed(ids[i]);
    if (out[i - 1] || n % 5 > 1) continue;
    out[i] = i < last && n % 5 === 1 ? angle(n) : -angle(n);
  }
  // 往右靠的那本，右边一本要立着
  for (let i = 1; i < last; i++) if (out[i] > 0) out[i + 1] = 0;
  if (!out.some(Boolean)) out[last] = -angle(seed(ids[last]));
  return out.map(x => Math.round(x * 10) / 10);
}
/** 歪着的书脚离它靠着的那本多远（书顶正好碰上）。 */
export const leanRoom = deg => Math.round(BOOK.h * Math.sin(rad(Math.abs(deg))));

/** 转到 deg 度时整本书看上去多宽：书脊与封面各自的投影。 */
export const bookWidth = (t, deg) => BOOK.w * Math.cos(rad(deg)) + t * Math.sin(rad(deg));
export const openWidth = t => Math.round(bookWidth(t, BOOK.open) + 2);
/** 翻开走到 p（0–1）时，宽度走了几成：旁边的书照这个让位，不会被转过来的封面压到。 */
export const widthShare = (t, p) => (bookWidth(t, 90 - (90 - BOOK.open) * p) - t) / (bookWidth(t, BOOK.open) - t);

const STEPS = [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1];
const px = value => Number.parseFloat(value) || 0;
const thick = node => px(node.style.getPropertyValue('--t'));

/** row：那一排（.sd-coread-spines）；next：要翻开的那本，null 是全部合上。 */
export function moveShelf(row, next) {
  const nodes = [...row.children], view = row.ownerDocument.defaultView;
  const prev = nodes.find(node => node.classList.contains('is-open')) || null;
  if (prev === next) return;
  const still = view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // 现在看见的位置（正在动的也从半路接着走）
  const from = nodes.map(node => { const cs = view.getComputedStyle(node); return { x: node.offsetLeft - row.scrollLeft + px(cs.translate), r: px(cs.rotate) }; });
  for (const node of nodes) for (const a of node.getAnimations()) if (a.id === 'qm-shelf') a.cancel();

  if (prev) { prev.classList.remove('is-open'); prev.setAttribute('aria-expanded', 'false'); }
  if (next) { next.classList.add('is-open'); next.setAttribute('aria-expanded', 'true'); }
  row.classList.toggle('has-open', !!next);
  // 滚到最后该在的地方，这一段也并进滑动里。能滚多远按排好的宽度算：正在转的书会把可滚的宽度撑大，等它缩回去浏览器会自己跳一下
  const tail = nodes[nodes.length - 1], cs = view.getComputedStyle(row);
  const most = Math.max(0, tail.offsetLeft - nodes[0].offsetLeft + tail.offsetWidth + px(view.getComputedStyle(nodes[0]).marginLeft) + px(cs.paddingLeft) + px(cs.paddingRight) - row.clientWidth);
  let left = row.scrollLeft;
  if (next) {   // 整本露出来：只横着滚书架，不动页面
    const start = next.offsetLeft - nodes[0].offsetLeft, end = start + next.offsetWidth, pad = 14;
    if (end + pad * 2 > left + row.clientWidth) left = end + pad * 2 - row.clientWidth;
    if (start < left) left = start;
  }
  row.scrollLeft = Math.max(0, Math.min(most, left));
  if (still) return;

  const pivot = nodes.indexOf(next || prev), t = thick(next || prev);
  const share = p => (!next ? 1 - widthShare(t, 1 - p) : prev ? (widthShare(t, p) + 1 - widthShare(t, 1 - p)) / 2 : widthShare(t, p));
  const to = nodes.map(node => ({ x: node.offsetLeft - row.scrollLeft, r: px(view.getComputedStyle(node).rotate) }));
  nodes.forEach((node, i) => {
    const dx = from[i].x - to[i].x, away = i - pivot, near = Math.abs(away);
    const nudge = next && near && near < 5 ? Math.sign(away) * 1.8 / near : 0;
    if (Math.abs(dx) < .5 && Math.abs(from[i].r - to[i].r) < .05 && !nudge) return;
    const frames = STEPS.map(p => ({
      offset: p,
      translate: `${(dx * (1 - share(p))).toFixed(2)}px`,
      rotate: `${(from[i].r + (to[i].r - from[i].r) * p + nudge * Math.sin(Math.PI * p)).toFixed(3)}deg`,
    }));
    const a = node.animate(frames, { duration: SHELF_MS, easing: SHELF_EASE });
    a.id = 'qm-shelf';
  });
}
