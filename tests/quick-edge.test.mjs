// 拖出入口贴边：拖出边多少藏多少、滑出／收回的位置、同一边错开、触屏第一下只滑出、半藏时的透明触控区、重建时不从左边滑回。
import test from 'node:test';
import assert from 'node:assert/strict';
import { snapToEdge, clampDrag, edgeLeft, clampEdgeTop, spaceOnEdge, bindEdgeEntry } from '../features/quick-wheel/qianmu-quick-edge.js';

const view = { left: 0, top: 0, width: 400, height: 800 };
const size = { width: 42, height: 48 };

test('like the main entry: the part dragged past an edge hides (at most half); inside the screen it stays put', () => {
  assert.deepEqual(snapToEdge({ x: 10, y: 300 }, size, view), { x: 10, y: 300, side: '' }, 'near the edge is not a snap');
  assert.deepEqual(snapToEdge({ x: 150, y: 300 }, size, view), { x: 150, y: 300, side: '' });
  assert.deepEqual(snapToEdge({ x: -15, y: 300 }, size, view), { x: -15, y: 300, side: 'left', depth: 15 });
  assert.deepEqual(snapToEdge({ x: -40, y: 300 }, size, view), { x: -21, y: 300, side: 'left', depth: 21 }, 'never more than half');
  assert.deepEqual(snapToEdge({ x: 400 - 42 + 10, y: 300 }, size, view), { x: 368, y: 300, side: 'right', depth: 10 });
  assert.deepEqual(snapToEdge({ x: -0.5, y: 300 }, size, view), { x: 0, y: 300, side: '' }, 'under 1px is not an edge');
  assert.deepEqual(clampDrag({ x: -100, y: -5 }, size, view), { x: -21, y: 0 }, 'dragging may go half past the edge');
  assert.deepEqual(clampDrag({ x: 999, y: 999 }, size, view), { x: 379, y: 752 });
  assert.equal(edgeLeft('left', size, view, false, 8), -8);
  assert.equal(edgeLeft('right', size, view, false, 8), 400 - 42 + 8);
  assert.equal(edgeLeft('left', size, view, false), -21, 'no depth recorded: half');
  assert.equal(edgeLeft('left', size, view, true), 4);
  assert.equal(edgeLeft('right', size, view, true), 400 - 42 - 4);
  assert.equal(clampEdgeTop(9999, size, view), 800 - 48);
});

test('entries on the same edge keep a gap: the nearest free slot wins, a full edge keeps the wanted spot', () => {
  const taken = [{ top: 300, height: 48 }];
  assert.equal(spaceOnEdge(100, size, taken, view), 100, 'already free');
  assert.equal(spaceOnEdge(310, size, taken, view), 356, 'below is nearer than above');
  assert.equal(spaceOnEdge(270, size, taken, view), 244, 'above is nearer');
  const full = Array.from({ length: 13 }, (_, i) => ({ top: i * 60, height: 56 }));
  assert.equal(spaceOnEdge(200, size, full, view), 200);
});

function fakeDom(coarse) {
  const mk = () => {
    const n = { dataset: {}, listeners: {}, classes: new Set(), hidden: false, children: [], leftLog: [] };
    let left;
    n.style = { removeProperty(key) { delete this[key]; } };
    Object.defineProperty(n.style, 'left', { get: () => left, set: value => { left = value; n.leftLog.push([value, n.style.transition]); }, enumerable: true });
    n.classList = { add: c => n.classes.add(c), remove: c => n.classes.delete(c), toggle: (c, on) => (on ? n.classes.add(c) : n.classes.delete(c)), contains: c => n.classes.has(c) };
    n.addEventListener = (t, fn) => { n.listeners[t] = fn; };
    n.removeEventListener = t => { delete n.listeners[t]; };
    n.setAttribute = () => {};
    n.remove = () => { n.removed = true; };
    return n;
  };
  const timers = [];
  const window = { matchMedia: () => ({ matches: coarse }), setTimeout: (fn, ms) => { timers.push([fn, ms]); return timers.length; } };
  const document = { createElement: () => mk() };
  const layer = mk(); layer.firstChild = null; layer.insertBefore = node => { layer.children.unshift(node); };
  const entry = mk(); entry.style.top = '300px';
  return { window, document, layer, entry, timers };
}

test('touch: the first tap only slides the entry out, the next opens; the hit area sits on the visible half', () => {
  const d = fakeDom(true);
  const ctl = bindEdgeEntry(d.entry, { side: 'left', size, layer: d.layer, view: () => view, window: d.window, document: d.document });
  assert.equal(d.entry.style.left, '-21px');
  const hit = d.layer.children[0];
  assert.deepEqual([hit.style.left, hit.style.top, hit.style.width, hit.style.height], ['0px', '284px', '37px', '80px']);
  assert.equal(ctl.consumeTap(), true, 'hidden: this tap only reveals');
  assert.equal(d.entry.style.left, '4px');
  assert.equal(hit.hidden, true);
  assert.equal(ctl.consumeTap(), false, 'revealed: open');
  d.timers.at(-1)[0]();
  assert.equal(d.entry.style.left, '-21px', 'it slides back by itself');
  hit.listeners.pointerdown({ stopPropagation() {}, preventDefault() {} });
  assert.equal(d.entry.style.left, '4px', 'a finger next to the visible half reveals it too');
  ctl.dispose();
  assert.equal(hit.removed, true);
});

test('mouse: hover reveals, a click opens straight away; no edge means nothing changes', () => {
  const d = fakeDom(false);
  const ctl = bindEdgeEntry(d.entry, { side: 'right', size, layer: d.layer, view: () => view, window: d.window, document: d.document });
  d.entry.listeners.pointerenter({ pointerType: 'mouse' });
  assert.equal(d.entry.style.left, `${400 - 42 - 4}px`);
  assert.equal(ctl.consumeTap(), false);
  d.entry.listeners.pointerleave({ pointerType: 'mouse' });
  d.timers.at(-1)[0]();
  assert.equal(d.entry.style.left, '379px');
  const plain = fakeDom(false);
  const none = bindEdgeEntry(plain.entry, { side: '', size, layer: plain.layer, view: () => view, window: plain.window, document: plain.document });
  assert.equal(none.consumeTap(), false);
  assert.equal(plain.layer.children.length, 0);
});

test('a rebuilt entry takes its edge spot without the slide (no jump from the left on keyboard/viewport changes)', () => {
  const d = fakeDom(true);
  const ctl = bindEdgeEntry(d.entry, { side: 'right', size, depth: 12, layer: d.layer, view: () => view, window: d.window, document: d.document });
  assert.deepEqual(d.entry.leftLog, [[`${400 - 42 + 12}px`, 'none']], 'first placement has the transition off');
  assert.equal(d.entry.style.transition, undefined, 'and gives it back afterwards');
  assert.equal(d.layer.children[0].style.width, `${42 - 12 + 16}px`, 'hit area covers the visible part');
  ctl.consumeTap();
  assert.deepEqual(d.entry.leftLog.at(-1), [`${400 - 42 - 4}px`, undefined], 'sliding out still animates');
});
