// 阅读主题的界面样式：只认部件名，没有外链，按钮挤不出屏幕，设置窗碰不到。
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSkinCss, skinSelector, skinValue, SKIN_PARTS } from '../features/reader/qianmu-reader-skin.js';

test('part names become real selectors inside the reader; anything else is refused', () => {
  assert.equal(skinSelector('.topbar button:hover'), '#sd-reader-portal .sd-reader-stage .sd-reader-topbar button:hover');
  for (const bad of ['body', '.sd-reader-sheet', '.topbar, #send_form', '.topbar ~ *', '.topbar:has(i)', '*', '.constructor', '.topbar::before', '.page button']) assert.equal(skinSelector(bad), null, bad);
  for (const [, selector] of Object.values(SKIN_PARTS)) assert.doesNotMatch(selector, /sd-reader-sheet/);
  assert.match(SKIN_PARTS.drawer[1], /:not\(\.sd-reader-typo\)/, 'the settings drawer stays reachable');
});

test('ordinary skinning works and theme pictures are the only pictures', () => {
  const { css, dropped } = sanitizeSkinCss('.topbar{background:linear-gradient(90deg,#fff 0%,rgba(0,0,0,.2) 100%);box-shadow:0 2px 8px rgba(0,0,0,.2)} .mine{border-image:url(pic:mine) 30% fill;border-radius:18px !important}');
  assert.equal(dropped, 0);
  assert.match(css, /linear-gradient/); assert.match(css, /border-image:var\(--rd-pic-mine,none\) 30% fill/); assert.match(css, /border-radius:18px\}/);
  for (const bad of ['url(https://x/y.png)', 'url("data:image/png;base64,AA")', 'url(//x)', 'image-set("x" 1x)', 'u\\72l(x)']) assert.equal(skinValue('background', bad), null, bad);
  assert.equal(skinValue('color', 'url(pic:bg)'), null);
});

test('values that would hide or push away controls are dropped, the rest of the rule stays', () => {
  for (const [prop, value] of [['display', 'none'], ['position', 'fixed'], ['pointer-events', 'none'], ['visibility', 'hidden'], ['opacity', '0'], ['filter', 'opacity(0)'], ['font-size', '0'], ['font-size', '1px'], ['font-size', 'var(--sd-x)'],
    ['margin', '-20px'], ['margin-top', '900px'], ['padding', '50%'], ['padding', '10vh'], ['padding', '1e9px'], ['color', 'expression(1)'], ['color', 'var(--evil)'], ['color', 'red}body{x']]) assert.equal(skinValue(prop, value), null, `${prop}:${value}`);
  assert.equal(skinValue('font-size', '14px'), '14px'); assert.equal(skinValue('opacity', '.8'), '0.8'); assert.equal(skinValue('padding', '6px 12px'), '6px 12px');
  const { css, dropped } = sanitizeSkinCss('.tab{display:none;color:#123456} @import "x"; .nope{color:red} .page{filter:blur(9px);color:#111111;background:#222222}');
  assert.equal(css, '#sd-reader-portal .sd-reader-stage .sd-reader-bb{color:#123456}#sd-reader-portal .sd-reader-stage{background:#222222}'); assert.equal(dropped, 5);
});
