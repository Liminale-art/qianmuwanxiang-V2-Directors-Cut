// 注释弹窗的定位函数（方案 5.9）：上下翻转、夹在阅读层内、竖排放左右、手机改底部抽屉。
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeAnchored, placeSheet, popupMode, popMaxHeight, POP_MARGIN } from '../features/reader/qianmu-reader-footnote-pop.js';

const bounds = { left: 0, top: 0, right: 800, bottom: 600 };
const rect = (left, top, w = 10, h = 20) => ({ left, top, right: left + w, bottom: top + h });
const size = { width: 300, height: 120 };

test('horizontal: below the ref by default, centred on it', () => {
  const p = placeAnchored({ anchor: rect(400, 100), bounds, size });
  assert.equal(p.side, 'below');
  assert.equal(p.top, 126);                 // 100 + 20 + 6
  assert.equal(p.left, 405 - 150);
});

test('horizontal: flips above when there is no room below', () => {
  const p = placeAnchored({ anchor: rect(400, 520), bounds, size });
  assert.equal(p.side, 'above');
  assert.equal(p.top, 520 - 6 - 120);
});

test('horizontal: stays below (clamped) when neither side fits but below has more room', () => {
  const tall = { width: 300, height: 590 };
  const p = placeAnchored({ anchor: rect(400, 40), bounds, size: tall });
  assert.equal(p.side, 'below');
  assert.equal(p.top, POP_MARGIN);          // 夹在阅读层里
});

test('clamped to the reader with an 8px margin on both edges', () => {
  assert.equal(placeAnchored({ anchor: rect(2, 100), bounds, size }).left, POP_MARGIN);
  assert.equal(placeAnchored({ anchor: rect(795, 100), bounds, size }).left, 800 - POP_MARGIN - 300);
  const offset = { left: 100, top: 50, right: 500, bottom: 650 };
  assert.equal(placeAnchored({ anchor: rect(110, 60), bounds: offset, size }).left, 108);
});

test('vertical-rl: to the left of the ref, flips right when the left is too narrow; centred vertically', () => {
  const left = placeAnchored({ anchor: rect(500, 300, 20, 10), bounds, size, writing: 'vertical-rl' });
  assert.equal(left.side, 'left');
  assert.equal(left.left, 500 - 6 - 300);
  assert.equal(left.top, 305 - 60);
  const right = placeAnchored({ anchor: rect(100, 300, 20, 10), bounds, size, writing: 'vertical-rl' });
  assert.equal(right.side, 'right');
  assert.equal(right.left, 126);
});

test('vertical-lr prefers the right side; top is clamped', () => {
  const p = placeAnchored({ anchor: rect(100, 590, 20, 10), bounds, size, writing: 'vertical-lr' });
  assert.equal(p.side, 'right');
  assert.equal(p.top, 600 - POP_MARGIN - 120);
});

test('mobile: narrow or zoomed viewports use a bottom sheet that follows the visual viewport', () => {
  assert.equal(popupMode({ width: 390, scale: 1 }), 'sheet');
  assert.equal(popupMode({ width: 1280, scale: 1.5 }), 'sheet');
  assert.equal(popupMode({ width: 1280, scale: 1.04 }), 'anchor');
  assert.equal(popupMode({ width: 480, scale: 1 }), 'anchor');
  assert.deepEqual(placeSheet({ viewport: { left: 30, top: 200, width: 260, height: 400 }, height: 150 }), { left: 30, top: 450, width: 260, side: 'sheet' });
  assert.equal(popMaxHeight(900), 360);
});
