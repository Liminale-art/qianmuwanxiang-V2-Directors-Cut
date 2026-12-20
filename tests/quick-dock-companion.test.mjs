// 收纳的悬浮按钮旁边贴着的状态窗：同层、显示中、贴着按钮、没有控件才算；显示期间按钮露出，收回后再藏，收纳解除后不再管。
import test from 'node:test';
import assert from 'node:assert/strict';
import { dockCompanionShown, watchDockCompanions } from '../features/quick-wheel/qianmu-quick-dock-companion.js';

function fakeDom() {
  const timers = new Map(); let seq = 0;
  const observers = [];
  const view = {
    getComputedStyle: (node) => ({ display: node.css.display ?? 'block', visibility: node.css.visibility ?? 'visible', opacity: node.css.opacity ?? '1' }),
    setTimeout: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout: (id) => timers.delete(id),
    MutationObserver: class {
      constructor(fn) { this.fn = fn; this.targets = []; observers.push(this); }
      observe(target, options) { this.targets.push([target, options]); }
      disconnect() { this.targets = []; }
    },
  };
  const doc = { defaultView: view };
  doc.body = { tag: 'body' }; doc.documentElement = { tag: 'html' };
  const el = (name, rect, extra = {}) => ({
    name, rect, css: {}, hidden: false, isConnected: true, ownerDocument: doc, controls: false, ...extra,
    getBoundingClientRect() { const { x, y, w, h } = this.rect; return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h }; },
    matches() { return this.isControl === true; },
    querySelector() { return this.controls ? {} : null; },
  });
  const listeners = {};
  const root = { children: [], host: { name: 'shadow-host' },
    addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener: (type) => { delete listeners[type]; } };
  const ball = el('ball', { x: 300, y: 500, w: 48, h: 48 }, { parentNode: root });
  const pill = el('pill', { x: 200, y: 504, w: 120, h: 40 }, { parentNode: root, hidden: true });
  const panel = el('panel', { x: 260, y: 300, w: 240, h: 260 }, { parentNode: root, hidden: true, controls: true });
  root.children.push({ ...el('link', { x: 0, y: 0, w: 0, h: 0 }), css: { display: 'none' } }, pill, ball, panel);
  const flush = () => { for (const [id, { fn }] of [...timers]) { timers.delete(id); fn(); } };
  const mutate = (type = 'attributes') => { for (const o of observers) if (o.targets.length) o.fn([{ type }]); };
  return { doc, root, ball, pill, panel, timers, observers, listeners, flush, mutate };
}

test('only a shown, passive sibling glued to the docked button counts', () => {
  const d = fakeDom();
  assert.equal(dockCompanionShown(d.ball), false, 'the status window is hidden');
  d.pill.hidden = false; d.pill.css = { opacity: '0', visibility: 'hidden' };
  assert.equal(dockCompanionShown(d.ball), false, 'unhidden but not open yet');
  d.pill.css = { opacity: '0', visibility: 'visible' };
  const fade = (to, playState = 'running') => [{ playState, effect: { getKeyframes: () => [{ opacity: to === '1' ? '0' : '1' }, { opacity: to }] } },
    { playState: 'running', effect: { getKeyframes: () => [{ transform: 'scaleX(.1)' }, { transform: 'none' }] } }];
  d.pill.getAnimations = () => fade('1');
  assert.equal(dockCompanionShown(d.ball), true, 'fading in counts from its first frame');
  d.pill.getAnimations = () => fade('0');
  assert.equal(dockCompanionShown(d.ball), false, 'faded out');
  d.pill.getAnimations = () => fade('1', 'finished');
  assert.equal(dockCompanionShown(d.ball), false, 'a finished fade is not appearing');
  delete d.pill.getAnimations;
  d.pill.css = { opacity: '1', visibility: 'visible' };
  assert.equal(dockCompanionShown(d.ball), true);
  d.pill.rect = { x: 20, y: 100, w: 120, h: 40 };
  assert.equal(dockCompanionShown(d.ball), false, 'far from the button: something else');
  d.pill.rect = { x: 200, y: 504, w: 120, h: 40 }; d.pill.hidden = true;
  d.panel.hidden = false;
  assert.equal(dockCompanionShown(d.ball), false, 'a panel with controls is opened from the hive, it does not reveal the button');
  const loose = { ...d.ball, parentNode: d.doc.body };
  assert.equal(dockCompanionShown(loose), false, 'siblings directly under body are not companions');
  assert.equal(watchDockCompanions(loose, () => assert.fail('no watcher under body')).shown, false);
});

test('the watcher reports each change once after transitions settle, and stops once the dock record is gone', () => {
  const d = fakeDom();
  const seen = []; let live = true;
  const watcher = watchDockCompanions(d.ball, () => seen.push(watcher.shown), { isLive: () => live });
  assert.equal(watcher.shown, false);
  const watched = d.observers[0].targets.map(([target]) => target.name);
  assert.deepEqual(watched.slice(1).sort(), ['link', 'panel', 'pill', 'shadow-host'].sort(), 'parent, siblings and the shadow host are watched, the button itself is not');
  assert.ok(d.listeners.transitionend && d.listeners.transitioncancel);

  d.pill.hidden = false; d.pill.css = { opacity: '0' };
  d.mutate();
  assert.deepEqual([...d.timers.values()].map((t) => t.ms).sort((a, b) => a - b), [0, 420]);
  d.flush();
  assert.deepEqual(seen, [], 'still fading in');
  d.pill.css = { opacity: '1' };
  d.listeners.transitionend();
  d.flush();
  assert.deepEqual(seen, [true]);
  d.mutate(); d.flush();
  assert.deepEqual(seen, [true], 'no change, no call');
  d.pill.css = { opacity: '0', visibility: 'hidden' };
  d.mutate(); d.flush();
  assert.deepEqual(seen, [true, false]);

  live = false;
  d.pill.css = { opacity: '1' };
  d.mutate(); d.flush();
  assert.deepEqual(seen, [true, false], 'record gone: no more calls');
  assert.equal(d.observers[0].targets.length, 0, 'observer disconnected');
  assert.equal(d.listeners.transitionend, undefined);
  assert.equal(d.timers.size, 0);
});

test('a status window added later is picked up', () => {
  const d = fakeDom();
  d.root.children = [d.ball];
  const seen = [];
  watchDockCompanions(d.ball, (shown) => seen.push(shown));
  const late = { ...d.pill, hidden: false, css: {} };
  d.root.children.push(late);
  d.mutate('childList'); d.flush();
  assert.deepEqual(seen, [true]);
  assert.ok(d.observers[0].targets.some(([target]) => target === late), 'the new sibling is observed');
});
