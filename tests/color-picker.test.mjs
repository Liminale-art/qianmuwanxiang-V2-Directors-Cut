// 千幕统一色盘的换算与手写色值（外观主题菜单与伴读阅读页共用）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHexInput, hexRgb, rgbHex, rgbHsv, hsvRgb, COLOR_PICKER_INNER } from '../features/appearance/qianmu-color-picker.js';

test('hex input accepts short and long forms with or without #, and rejects the rest', () => {
  assert.equal(parseHexInput(' #0Cf '), '#00ccff');
  assert.equal(parseHexInput('123aBc'), '#123abc');
  for (const bad of ['', '#', '#12', '#1234', '#gggggg', 'red', null]) assert.equal(parseHexInput(bad), '');
});
test('colours survive a round trip through the picker coordinates', () => {
  for (const hex of ['#000000', '#ffffff', '#1c1e22', '#c8c4bc', '#5c79d3', '#ff0000']) assert.equal(rgbHex(hsvRgb(rgbHsv(hexRgb(hex)))), hex);
});
test('the picker never opens a system colour popup', () => assert.doesNotMatch(COLOR_PICKER_INNER, /type="color"/));
