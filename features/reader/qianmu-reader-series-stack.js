// 一叠系列书：最前一本端正，后面的向两侧斜着错开、近大远小，左右各露出两层；像切牌一样左右切，首尾相接。
// 位置用一个连续的数 p 表示（p＝2 就是第三本在最前），拖动时 p 跟着手指走，松手滑到最近的一本；每张牌的样子只由它离 p 多远决定，
// 所以拖到一半反向、动画中途再按住都接得上。只留前后几张在页面里，一套几百本也一样轻。

const FRONT = 0.84, TALL = 0.92;   // 最前一张占格子的宽、高（与 style.css 的 .sd-reader-stack-card 一致）
const TRAVEL = 0.9;            // 拖过格宽的这么多＝换一本
const SWING = 0.28;            // 换牌时向外让开的最大幅度（格宽）；与 TRAVEL 配合，起手时牌与手指同速
const START = 7;               // 横向移动多少像素才算切牌
const FLICK = 0.28;            // 像素／毫秒，超过就算甩
const SETTLE_MS = 300;

const mod = (value, n) => ((value % n) + n) % n;
const mix = (a, b, t) => a + (b - a) * t;
// 每层：[横移（格宽）, 上移（格高）, 角度, 大小]。两侧故意不对称，像随手拢起来的一叠
const RIGHT = [[0, 0, 0, 1], [0.085, -0.055, 6, 0.88], [0.135, -0.09, 11, 0.77]];
const LEFT = [[0, 0, 0, 1], [-0.08, -0.035, -4.5, 0.86], [-0.125, -0.08, -9, 0.75]];

/** 离最前 d 张的牌怎么摆：x（格宽的比例）、y（格高的比例）、rotate（度）、scale、z、opacity。 */
export function cardPose(d, depth = 2) {
  const far = Math.abs(d), side = d < 0 ? -1 : 1, i = Math.min(1, Math.floor(far)), t = Math.min(1, far - i);
  const swing = far < 1 ? SWING * Math.sin(Math.PI * far) : 0;
  const [a, b] = (side < 0 ? LEFT : RIGHT).slice(i, i + 2), at = k => mix(a[k], b[k], t);
  return { x: at(0) + side * swing, y: at(1), rotate: at(2), scale: at(3), z: 100 - Math.round(far * 20) - (side < 0 ? 1 : 0), opacity: far <= depth ? 1 : Math.max(0, 1 - (far - depth) * 2) };
}

/** 松手后停在哪一本：慢拖过两成就换；甩的方向优先；一次甩最多多走两本。 */
export function settleTarget(from, p, velocity) {
  const moved = p - from;
  if (Math.abs(velocity) > FLICK) {
    const extra = Math.min(2, Math.floor(Math.abs(velocity) / 1.4));
    return velocity > 0 ? Math.floor(p) + 1 + extra : Math.ceil(p) - 1 - extra;
  }
  if (Math.abs(moved) < 0.2) return from;
  return Math.abs(moved) < 1 ? from + Math.sign(moved) : Math.round(p);
}

/**
 * el：叠的容器；cards：[{ html }]；start：最前是第几本。
 * onFront(index)：最前一本变了；onNodes(el)：新放进来的牌要补封面；locked()：长按拖书时不切牌。
 */
export function mountSeriesStack(el, { cards, start = 0, onFront = () => {}, onNodes = () => {}, locked = () => false }) {
  const n = cards.length, depth = n > 2 ? 2 : 1, nodes = new Map();
  let p = start, goal = start, shown = start, frame = 0, drag = null;
  const swallow = on => { if (on) el.dataset.swiped = '1'; else delete el.dataset.swiped; };
  const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const paint = () => {
    const center = Math.round(p);
    let added = false;
    for (let k = center - depth - 1; k <= center + depth + 1; k++) {
      let node = nodes.get(k);
      if (!node) {
        node = document.createElement('div');
        node.className = 'sd-reader-card-cover sd-reader-stack-card';
        node.innerHTML = cards[mod(k, n)].html;
        nodes.set(k, node); el.append(node); added = true;
      }
      const pose = cardPose(k - p, depth);
      node.style.transform = `translate(${(pose.x / FRONT * 100).toFixed(2)}%, ${(pose.y / TALL * 100).toFixed(2)}%) rotate(${pose.rotate.toFixed(2)}deg) scale(${pose.scale.toFixed(4)})`;
      node.style.zIndex = String(pose.z); node.style.opacity = pose.opacity.toFixed(2);
      node.classList.toggle('is-front', k === center);
    }
    for (const [k, node] of nodes) if (Math.abs(k - center) > depth + 1) { node.remove(); nodes.delete(k); }
    if (added) onNodes(el);
    if (center !== shown) { shown = center; onFront(mod(center, n)); }
  };
  const halt = () => { cancelAnimationFrame(frame); frame = 0; };
  const glide = target => {
    halt(); goal = target;
    const from = p, begin = performance.now();
    if (still() || from === target) { p = target; paint(); el.classList.remove('is-moving'); return; }
    el.classList.add('is-moving');
    const tick = now => {
      const t = Math.min(1, Math.max(0, (now - begin) / SETTLE_MS));
      p = t < 1 ? mix(from, target, 1 - (1 - t) ** 3) : target;
      paint();
      if (t < 1 && el.isConnected) frame = requestAnimationFrame(tick); else { frame = 0; el.classList.remove('is-moving'); }
    };
    frame = requestAnimationFrame(tick);
  };

  const step = by => glide((frame ? goal : Math.round(p)) + by);   // 连点几下就走几本

  el.addEventListener('pointerdown', event => {
    if ((event.button ?? 0) !== 0 || drag || event.target.closest('button')) return;
    const caught = !!frame;
    halt();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, p, from: Math.round(p), on: caught, width: el.clientWidth || 1, trail: [[event.timeStamp, event.clientX]] };
    swallow(caught);
    if (caught) el.setPointerCapture?.(event.pointerId);
  });
  el.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.on) {
      if (locked()) { drag = null; return; }
      if (Math.abs(dx) < START || Math.abs(dx) < Math.abs(dy)) return;
      drag.on = true; swallow(true); drag.x += Math.sign(dx) * START;   // 从起手处接上，不跳一下
      el.setPointerCapture?.(event.pointerId); el.classList.add('is-moving');
    }
    event.preventDefault();
    drag.trail.push([event.timeStamp, event.clientX]);
    while (drag.trail.length > 2 && event.timeStamp - drag.trail[0][0] > 90) drag.trail.shift();
    p = drag.p - (event.clientX - drag.x) / (drag.width * TRAVEL);
    paint();
  });
  const release = event => {
    if (!drag || event.pointerId !== drag.id) return;
    const { on, trail, from } = drag; drag = null;
    if (!on) return;
    const [t0, x0] = trail[0], [t1, x1] = trail.at(-1), fresh = event.timeStamp - t1 < 80;
    const velocity = event.type === 'pointerup' && fresh && t1 > t0 ? -(x1 - x0) / (t1 - t0) : 0;
    glide(settleTarget(from, p, velocity));
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('dragstart', event => event.preventDefault());
  // 切过牌的那一下不算点开
  el.addEventListener('click', event => {
    const arrow = event.target.closest('[data-step]');
    if (arrow) { event.stopPropagation(); step(Number(arrow.dataset.step)); return; }
    if (el.dataset.swiped) { swallow(false); event.stopPropagation(); event.preventDefault(); }
  });
  paint();
  /** 切到第 index 本，走近的一边 */
  const show = index => { const now = mod(goal, n), by = mod(index - now, n); if (by) step(by > n / 2 ? by - n : by); };
  return { step, show, get front() { return mod(Math.round(p), n); } };
}
