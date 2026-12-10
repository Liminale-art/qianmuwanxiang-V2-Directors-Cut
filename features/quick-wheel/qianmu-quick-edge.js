// 拖出的快捷入口贴边：和千幕主入口一样，拖出屏幕边多少就藏多少（至多半格），整个在屏内就停在原处。
// 电脑上指针移上去滑出、移开收回；触屏上第一下只滑出（不打开），滑出后再点才打开，几秒不点自己收回。
// 半藏时在看得见的那半周围另铺一块透明的触控区（入口本身是六边形裁切，伪元素扩不了点击范围）。
// 本模块只管位置与这几种手势，不存东西；位置、贴哪边由调用方记。

const SHOW_MARGIN = 4;                // 滑出后离边的距离
const STACK_GAP = 8;                  // 同一边几个入口之间至少留的空
const HIT_PAD = 16;                   // 触控区比看得见的半个多出的宽（朝屏内）与上下各多出的高
const TOUCH_HIDE_MS = 2600;
const HOVER_HIDE_MS = 420;

export function viewBox(win = globalThis.window) {
  const v = win.visualViewport;
  return { left: Number(v?.offsetLeft || 0), top: Number(v?.offsetTop || 0), width: Math.max(1, Number(v?.width || win.innerWidth)), height: Math.max(1, Number(v?.height || win.innerHeight)) };
}

// 藏进屏外的宽度（depth）由用户拖到哪决定，至多半格（和千幕主入口一样，总留半格能拖）。
const edgeDepth = (depth, size) => Math.max(0, Math.min(size.width / 2, Number.isFinite(Number(depth)) ? Number(depth) : size.width / 2));
/** 拖动时的位置：横向可以拖出屏幕至多半格，纵向留在屏内。pos 是入口左上角。 */
export function clampDrag(pos, size, view) {
  const right = view.left + view.width, bottom = view.top + view.height;
  return {
    x: Math.max(view.left - size.width / 2, Math.min(right - size.width / 2, Number(pos.x) || 0)),
    y: Math.max(view.top, Math.min(bottom - size.height, Number(pos.y) || 0)),
  };
}
/** 放下时：有一部分拖出了左或右边就贴那一边，藏进去的就是拖出去的那么多（至多半格，不足 1px 不算）；整个在屏内就原样。 */
export function snapToEdge(pos, size, view) {
  const right = view.left + view.width;
  const over = { left: view.left - pos.x, right: pos.x + size.width - right };
  for (const side of ['left', 'right']) {
    if (over[side] < 1) continue;
    const depth = edgeDepth(over[side], size);
    return { x: edgeLeft(side, size, view, false, depth), y: pos.y, side, depth };
  }
  return { x: Math.max(view.left, Math.min(right - size.width, pos.x)), y: pos.y, side: '' };
}
/** 贴边入口此刻的 left：藏着时 depth 那么宽在屏外（没记就半格），滑出时整个在屏内。 */
export function edgeLeft(side, size, view, revealed = false, depth) {
  const right = view.left + view.width, d = edgeDepth(depth, size);
  if (side === 'left') return revealed ? view.left + SHOW_MARGIN : view.left - d;
  return revealed ? right - size.width - SHOW_MARGIN : right - size.width + d;
}
export function clampEdgeTop(y, size, view) {
  return Math.max(view.top, Math.min(view.top + view.height - size.height, Number.isFinite(y) ? y : view.top + view.height * 0.45));
}
/**
 * 同一边已有的入口（[{ top, height }]）占着的地方不压：从想放的位置往上下找最近的空位。
 * 放不下（这一边挤满了）就按原位置放。
 */
export function spaceOnEdge(y, size, taken, view, gap = STACK_GAP) {
  const want = clampEdgeTop(y, size, view);
  const busy = taken.map(t => [t.top - gap, t.top + t.height + gap]).sort((a, b) => a[0] - b[0]);
  const free = top => busy.every(([a, b]) => top + size.height <= a || top >= b);
  if (free(want)) return want;
  const lo = view.top, hi = view.top + view.height - size.height;
  const candidates = busy.flatMap(([a, b]) => [a - size.height, b]).filter(t => t >= lo && t <= hi && free(t));
  if (!candidates.length) return want;
  return candidates.reduce((best, t) => (Math.abs(t - want) < Math.abs(best - want) ? t : best));
}
/** 页面上同一边别的贴边入口占着的地方（不算自己）。 */
export function takenOnEdge(side, self, document = globalThis.document) {
  return [...document.querySelectorAll(`.sd-detached-notes-entry[data-edge="${side}"]`)].filter(n => n !== self).map(n => { const r = n.getBoundingClientRect(); return { top: r.top, height: r.height }; });
}

/**
 * 给一个已放好的入口接上贴边行为。side 为空时什么都不做（返回的 consumeTap 总是 false）。
 * size：入口宽高；layer：入口所在的整屏图层（触控区放进去）。
 * 返回 { consumeTap()：触屏上半藏时这一下只滑出、返回 true（调用方不要打开）；place()：按此刻视口重放；dispose() }
 */
export function bindEdgeEntry(entry, { side, size, depth, layer, view = () => viewBox(), window = globalThis.window, document = globalThis.document } = {}) {
  const none = { consumeTap: () => false, place() {}, dispose() {}, get revealed() { return false; } };
  if (!entry || (side !== 'left' && side !== 'right')) { if (entry) delete entry.dataset.edge; return none; }
  entry.dataset.edge = side;
  entry.classList.add('is-edge');
  let revealed = false, timer = 0, hit = null;
  const coarse = () => !!window.matchMedia?.('(hover: none), (pointer: coarse)').matches;
  const dragging = () => entry.classList.contains('is-dragging');
  function place() {
    const v = view();
    entry.style.left = `${edgeLeft(side, size, v, revealed, depth)}px`;
    entry.classList.toggle('is-edge-revealed', revealed);
    if (!hit) return;
    const top = parseFloat(entry.style.top) || 0, w = size.width - edgeDepth(depth, size) + HIT_PAD;
    hit.hidden = revealed;
    hit.style.left = `${side === 'left' ? v.left : v.left + v.width - w}px`;
    hit.style.top = `${top - HIT_PAD}px`;
    hit.style.width = `${w}px`;
    hit.style.height = `${size.height + HIT_PAD * 2}px`;
  }
  const show = (ms = 0) => { clearTimeout(timer); revealed = true; place(); if (ms) timer = window.setTimeout(hide, ms); };
  function hide() { clearTimeout(timer); timer = 0; if (dragging()) return; revealed = false; place(); }
  const enter = event => { if (event.pointerType === 'mouse' && !coarse()) show(); };
  const leave = event => { if (event.pointerType === 'mouse' && !coarse()) { clearTimeout(timer); timer = window.setTimeout(hide, HOVER_HIDE_MS); } };
  entry.addEventListener('pointerenter', enter);
  entry.addEventListener('pointerleave', leave);
  if (layer) {
    hit = document.createElement('div');
    hit.className = 'sd-edge-hit';
    hit.setAttribute('aria-hidden', 'true');
    // 看得见的半个旁边落下手指：先滑出（不打开），手指抬起后再点入口才打开
    hit.addEventListener('pointerdown', event => { event.stopPropagation(); event.preventDefault(); show(TOUCH_HIDE_MS); });
    hit.addEventListener('click', event => { event.stopPropagation(); event.preventDefault(); });
    layer.insertBefore(hit, layer.firstChild);
  }
  // 第一次放位不走过渡：入口刚重建时 left 还是占位的 0，若这时已算过样式，
  // left 过渡会让它从屏幕左边滑回来（移动端键盘弹起、视口变化时整个重画最明显）。
  entry.style.transition = 'none';
  place();
  void entry.offsetWidth;
  entry.style.removeProperty('transition');
  return {
    get revealed() { return revealed; },
    consumeTap() {
      if (revealed) { if (coarse()) show(TOUCH_HIDE_MS); return false; }
      if (!coarse()) return false;
      show(TOUCH_HIDE_MS);
      return true;
    },
    place,
    dispose() { clearTimeout(timer); hit?.remove(); hit = null; entry.removeEventListener('pointerenter', enter); entry.removeEventListener('pointerleave', leave); },
  };
}
