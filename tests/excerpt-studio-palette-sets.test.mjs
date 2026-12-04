// 书摘成图 12-01 反馈：色卡组（存几组颜色、按顺序换进色板）、头像任选人设、选头像的三段名单。
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePaletteSets, setPaletteColors, samePaletteColors, PALETTE_SET_LIMIT} from '../features/excerpt/qianmu-excerpt-palette.js';
import {normalizeAvatarBind, avatarTarget} from '../features/excerpt/qianmu-excerpt-bind.js';
import {buildAvatarPicker} from '../features/excerpt/qianmu-excerpt-picker.js';
import {normalizeStudioSettings} from '../features/excerpt/qianmu-excerpt-doc.js';
import {mergeExcerptStudioSettings} from '../features/excerpt/qianmu-excerpt-backup.js';

test('palette sets normalize: bad colors dropped, empty sets dropped, ids unique, capped', () => {
  const sets = normalizePaletteSets([
    {id: 'a', name: ' 暖色 ', colors: ['#ff0000', 'nope', '#00ff00']},
    {id: 'a', name: '重复', colors: ['#000000']},
    {id: 'b', name: '', colors: []},
    {id: 'c', colors: ['#123456']},
  ]);
  assert.deepEqual(sets, [{id: 'a', name: '暖色', colors: ['#ff0000', '#00ff00']}, {id: 'c', name: '色卡组', colors: ['#123456']}]);
  assert.equal(normalizePaletteSets(Array.from({length: 40}, (_, i) => ({id: `s${i}`, colors: ['#000000']}))).length, PALETTE_SET_LIMIT);
  assert.deepEqual(normalizeStudioSettings({paletteSets: [{id: 'x', name: '冷', colors: ['#0000ff']}]}).paletteSets, [{id: 'x', name: '冷', colors: ['#0000ff']}]);
});

test('applying a set swaps the palette colors in order: slot ids stay so references follow; extra slots go, missing slots are added', () => {
  const doc = {
    palette: [{id: 'p1', name: '', color: '#111111'}, {id: 'p2', name: '', color: '#222222'}, {id: 'p3', name: '', color: '#333333'}],
    pages: [{elements: [{props: {color: '#111111', fill: '#333333', refs: {color: 'p1', fill: 'p3'}}}]}],
  };
  setPaletteColors(doc, ['#aa0000', '#00aa00']);
  assert.deepEqual(doc.palette.map(slot => [slot.id, slot.color]), [['p1', '#aa0000'], ['p2', '#00aa00']]);
  const props = doc.pages[0].elements[0].props;
  assert.equal(props.color, '#aa0000', 'a color referencing slot 1 follows');
  assert.equal(props.fill, '#333333', 'the dropped slot leaves its color value');
  assert.equal(props.refs.fill, undefined);
  setPaletteColors(doc, ['#aa0000', '#00aa00', '#0000aa']);
  assert.deepEqual(doc.palette.map(slot => slot.id), ['p1', 'p2', 'p3']);
  assert.equal(samePaletteColors(doc.palette, ['#aa0000', '#00aa00', '#0000aa']), true);
  assert.equal(samePaletteColors(doc.palette, ['#aa0000', '#00aa00']), false);
});

test('backup merge brings palette sets and effect presets by id', () => {
  const merged = mergeExcerptStudioSettings({paletteSets: [{id: 'a', name: '本机', colors: ['#000000']}]},
    {paletteSets: [{id: 'a', name: '包里', colors: ['#ffffff']}, {id: 'b', name: '新', colors: ['#ff0000']}], fxPresets: [{id: 'f', name: '效果', effects: []}]});
  assert.deepEqual(merged.paletteSets.map(item => item.name), ['本机', '新']);
  assert.deepEqual(merged.fxPresets.map(item => item.id), ['f']);
});

test('an avatar can be any persona: the pick keeps kind user and resolves to the persona avatar', () => {
  const bind = normalizeAvatarBind({avatar: 'pick', kind: 'user', file: 'me.png', name: '我'});
  assert.deepEqual(bind, {avatar: 'pick', file: 'me.png', kind: 'user', name: '我'});
  assert.deepEqual(avatarTarget(bind), {kind: 'user', file: 'me.png'});
  assert.deepEqual(avatarTarget(normalizeAvatarBind({avatar: 'pick', file: 'ann.png'})), {kind: 'char', file: 'ann.png'});
});

function fakeUi() {
  const make = (tag, className = '', text) => {
    const node = {tag, className, textContent: text ?? '', children: [], dataset: {}, attrs: {}, listeners: {}, hidden: false, value: '', src: ''};
    node.append = (...kids) => { node.children.push(...kids); };
    node.replaceChildren = (...kids) => { node.children = [...kids]; };
    node.setAttribute = (k, v) => { node.attrs[k] = String(v); };
    node.addEventListener = (type, fn) => { node.listeners[type] = fn; };
    node.focus = () => {};
    return node;
  };
  return {make};
}
const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };

test('the avatar picker: USER / CHAR, the excerpt’s own people first with a tag, not listed twice', () => {
  const picks = [];
  const related = {users: [{name: '旅人', file: 'trip.png', bind: {avatar: 'pick', kind: 'user', file: 'trip.png', name: '旅人'}}],
    chars: [{name: '阿杰', file: 'a.png', bind: {avatar: 'char'}}]};
  const {node} = buildAvatarPicker({ui: fakeUi(), characters: [{name: '阿杰', file: 'a.png'}, {name: '小林', file: 'b.png'}], personas: [{name: '我', file: 'me.png'}, {name: '旅人', file: 'trip.png'}],
    related, current: {avatar: 'pick', kind: 'user', file: 'trip.png', name: '旅人'}, thumb: ({kind, file}) => `${kind}:${file}`, onPick: bind => picks.push(bind)});
  const tabs = walk(node).filter(n => n.attrs.role === 'tab');
  assert.deepEqual(tabs.map(n => n.textContent), ['USER', 'CHAR']);
  assert.equal(tabs[0].attrs['aria-selected'], 'true', 'a picked persona opens on USER');
  const names = () => walk(node).filter(n => n.className === 'qm-xs-avatar-name').map(n => n.textContent);
  const tags = () => walk(node).filter(n => n.className === 'qm-xs-avatar-tag').map(n => n.textContent);
  assert.deepEqual(names(), ['旅人', '当前人设', '我']);
  assert.deepEqual(tags(), ['本摘录相关角色']);
  assert.ok(walk(node).some(n => n.className === 'qm-xs-avatar-row is-current' && walk(n).some(k => k.textContent === '旅人')));
  walk(node).filter(n => n.className?.startsWith?.('qm-xs-avatar-row')).find(n => walk(n).some(k => k.textContent === '我')).listeners.click();
  assert.deepEqual(picks.pop(), {avatar: 'pick', kind: 'user', file: 'me.png', name: '我'});
  tabs[1].listeners.click();
  assert.deepEqual(names(), ['阿杰', '小林']);
  const top = walk(node).filter(n => n.className?.startsWith?.('qm-xs-avatar-row'))[0];
  assert.ok(walk(top).some(n => n.tag === 'img' && n.src === 'char:a.png'), 'the excerpt’s character shows its face');
  top.listeners.click();
  assert.deepEqual(picks.pop(), {avatar: 'char'}, 'choosing it binds 这条摘录的角色 (follows the excerpt)');
});

test('a few selected characters can take their own font and size: stored on the span, drawn with the resolved family', async () => {
  const {normalizeSpanStyle, applySpanStyle, spanCss, SPAN_SIZE} = await import('../features/excerpt/qianmu-excerpt-spans.js');
  assert.deepEqual(normalizeSpanStyle({font: 'kai', size: 60.4}), {font: 'kai', size: 60});
  assert.deepEqual(normalizeSpanStyle({font: 'bad key!', size: 9999}), {size: SPAN_SIZE.max});
  const spans = applySpanStyle([], 2, 5, {font: 'lib-1', size: 72, color: '#aa0000'});
  assert.deepEqual(spans, [{s: 2, e: 5, color: '#aa0000', font: 'lib-1', size: 72}]);
  assert.match(spanCss(spans[0], {font: key => (key === 'lib-1' ? '"库字体",serif' : '')}), /font-family:"库字体",serif;font-size:72px/);
  assert.doesNotMatch(spanCss(spans[0]), /font-family/, 'an unresolved font writes no family');
  assert.deepEqual(applySpanStyle(spans, 2, 5, {font: undefined}), [{s: 2, e: 5, color: '#aa0000', size: 72}], '跟随模板 removes the span font');
});
