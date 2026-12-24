import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { libraryTags, applyTagBoard, applyBookTags, shelfTags } from '../features/reader/qianmu-reader-shelf.js';
import { tagBoardMarkup, tagPickMarkup } from '../features/reader/qianmu-reader-tagboard.js';

const books = () => [{ id: 'a', tags: ['悬疑', '长篇'] }, { id: 'b', tags: ['悬疑'] }, { id: 'c' }];

test('标签池含还没用上的标签，用上后不重复', () => {
  assert.deepEqual(libraryTags(books(), ['待读', '悬疑', '待读', null]).map(item => [item.tag, item.count]), [['悬疑', 2], ['长篇', 1], ['待读', 0]]);
  assert.deepEqual(libraryTags(undefined, undefined), []);
});

test('管理标签：新建的留在池里并记住颜色，删掉的不留', () => {
  const list = books();
  let next = applyTagBoard(list, {}, [{ from: '悬疑', to: '推理', color: '' }, { from: '待读', to: '待读', color: '#112233', added: true }, { from: '误建', to: '误建', added: true, remove: true }]);
  assert.deepEqual(next, { colors: { 待读: '#112233' }, extra: ['待读'] });
  assert.deepEqual(list.map(book => book.tags), [['推理', '长篇'], ['推理'], undefined]);
  next = applyTagBoard(list, next, [{ from: '待读', to: '想读', color: '#112233' }]);
  assert.deepEqual(next, { colors: { 想读: '#112233' }, extra: ['想读'] });
  assert.deepEqual(applyTagBoard(list, next, [{ from: '想读', remove: true }]), { colors: {}, extra: [] });
});

test('统一上标签：各自原有的保留，满了如实报数', () => {
  const list = books();
  assert.equal(applyBookTags(list, { add: ['待读'], drop: ['长篇'] }), 0);
  assert.deepEqual(list.map(book => book.tags), [['悬疑', '待读'], ['悬疑', '待读'], ['待读']]);
  const full = [{ tags: Array.from({ length: 12 }, (_, i) => `t${i}`) }, { tags: [] }];
  assert.equal(applyBookTags(full, { add: ['新'] }), 1);
  assert.equal(full[0].tags.length, 12); assert.deepEqual(shelfTags([full[1]]), [{ tag: '新', count: 1 }]);
});

test('选色用千幕自己的色盘，不用系统取色框', () => {
  assert.match(tagBoardMarkup(), /sd-theme-sv[^]*sd-theme-hue[^]*sd-theme-hex/);
  assert.doesNotMatch(tagBoardMarkup() + tagPickMarkup(), /type="color"/);
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /\.sd-coread-dialog\) \.sd-theme-sv \{/);
  assert.doesNotMatch(css, /sd-reader-tagedit/);
});
