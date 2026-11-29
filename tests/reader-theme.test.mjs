// 阅读页主题（R3）：主题＝配色＋它带着的排版；排版生效范围决定每一项读写全局还是当前主题；本书主题；复制粘贴排版。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  READER_PAPERS, readerPaperOf, readerPaperVars, normalizeReaderThemes, normalizeThemeTweaks, readerThemeList, currentThemeId, bookThemeOn,
  resolveReaderType, typeSource, writeReaderType, writeReaderTypes, restoreReaderTypeDefaults, setTypeScopeDefault, setTypeScope, toggleThemeOwn,
  pickReaderTheme, setBookTheme, setThemeColor, resetThemeColors, createReaderTheme, renameReaderTheme, deleteReaderTheme,
  readerTypeText, parseReaderTypeText, normalizeTypeValue, normalizeTypeScope, contrastRatio, readableInk, spacingPresetOf, SPACING_PRESETS,
  TYPE_ITEMS, TYPE_DEFAULTS, THEME_LIMIT,
} from '../features/reader/qianmu-reader-theme.js';

const settings = (extra = {}) => ({ ...TYPE_DEFAULTS, readerPaper: 'follow', readerThemes: [], readerThemeTweaks: {}, typeScope: null, books: [], ...extra });
const night = READER_PAPERS.find(p => p.id === 'night');

test('paper: follow adds nothing, built-ins give paper and ink, unknown ids fall back to follow', () => {
  assert.equal(readerPaperOf(settings()), null);
  assert.equal(readerPaperVars(settings()), '');
  assert.deepEqual(readerPaperOf(settings({ readerPaper: 'night' })), { id: 'night', paper: night.paper, ink: night.ink });
  assert.equal(readerPaperOf(settings({ readerPaper: 'custom' })), null, 'the old free-colour slot is gone; it reads as follow');
  assert.equal(currentThemeId(settings({ readerPaper: 'nope' })), 'follow');
  assert.match(readerPaperVars(settings({ readerPaper: 'cream' })), /^--rd-paper:#[0-9a-f]{6};--rd-ink:#[0-9a-f]{6};$/);
  assert.deepEqual(readerThemeList(settings()).map(t => t.id), READER_PAPERS.map(p => p.id));
});

test('1.59.628 schemes load: colours from the built-in or custom slot, every typography key they had becomes their own', () => {
  const list = normalizeReaderThemes([
    { id: 'a', name: '夜里读', paper: 'custom', custom: { paper: '#EEEEEE', ink: '#111111' }, fontSizePx: 22, lineHeight: 2.2, paraSpacing: 1, contentWidthRem: 42, justify: false, spacingPreset: 'custom' },
    { id: 'b', name: '白', paper: 'white', fontSizePx: 99 },
    { id: 'c', name: '跟随', paper: 'follow' },
    { id: 'white', name: '占用内置 id' }, null, { id: 'a', name: '重复' }, { id: '', name: 'x' },
  ]);
  assert.deepEqual(list.map(t => t.id), ['a', 'b', 'c']);
  assert.deepEqual(list[0], { id: 'a', name: '夜里读', paper: '#eeeeee', ink: '#111111', type: { fontSizePx: 22, lineHeight: 2.2, paraSpacing: 1, justify: false, contentWidthRem: 42 }, own: ['fontSizePx', 'lineHeight', 'paraSpacing', 'justify', 'contentWidthRem'] });
  assert.equal(list[1].paper, READER_PAPERS.find(p => p.id === 'white').paper);
  assert.equal(list[1].type.fontSizePx, 30, 'values are clamped');
  assert.equal(list[2].paper, '', 'follow keeps the Qianmu colours');
  // 套用旧方案：它带着的几项锁在它身上，换上就是它的值
  const c = settings({ readerThemes: list, readerPaper: 'a' });
  assert.equal(typeSource(c, null, 'fontSizePx'), 'locked');
  assert.equal(resolveReaderType(c, null).fontSizePx, 22);
  assert.equal(resolveReaderType(c, null).letterSpacing, 0, 'items the scheme never had come from the global value');
});

test('new-shape themes round-trip; twelve at most; tweaks only for built-in ids and only when non-empty', () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ id: `t${i}`, name: `主题${i}`, paper: '', ink: '', type: {}, own: [] }));
  assert.equal(normalizeReaderThemes(many).length, THEME_LIMIT);
  const one = { id: 'x', name: '  长长长长长长长长长长长长长长长长长长  ', paper: '#123456', ink: 'red', type: { fontSizePx: '24', bogus: 1, indent: 9 }, own: ['fontSizePx', 'nope', 'fontSizePx'] };
  const [t] = normalizeReaderThemes([one]);
  assert.equal(t.name.length, 16);
  assert.equal(t.ink, readableInk('#123456', '#000000'), 'a missing ink is made readable on the paper');
  assert.deepEqual(t.type, { fontSizePx: 24, indent: 'book' });
  assert.deepEqual(t.own, ['fontSizePx']);
  assert.deepEqual(normalizeThemeTweaks({ white: { paper: '#ffffff', ink: '#000000' }, cream: {}, mine: { paper: '#000000' }, night: { type: { justify: true } } }),
    { white: { paper: '#ffffff', ink: '#000000' }, night: { type: { justify: true } } });
});

test('scope: global by default; per-item overrides; the theme value falls back to the global one until written', () => {
  const c = settings({ readerPaper: 'night', fontSizePx: 20 });
  assert.equal(typeSource(c, null, 'fontSizePx'), 'global');
  writeReaderType(c, null, 'fontSizePx', 24);
  assert.equal(c.fontSizePx, 24, 'written to the global value');
  setTypeScope(c, 'fontSizePx', 'theme');
  assert.equal(typeSource(c, null, 'fontSizePx'), 'theme');
  assert.equal(resolveReaderType(c, null).fontSizePx, 24, 'night has no font size yet: the global one shows');
  writeReaderType(c, null, 'fontSizePx', 28);
  assert.equal(c.fontSizePx, 24, 'global untouched');
  assert.equal(c.readerThemeTweaks.night.type.fontSizePx, 28);
  pickReaderTheme(c, null, 'white');
  assert.equal(resolveReaderType(c, null).fontSizePx, 24, 'other themes still read the global value');
  pickReaderTheme(c, null, 'night');
  assert.equal(resolveReaderType(c, null).fontSizePx, 28);
  // 默认改成跟随主题：逐项「全局」的仍写全局，跟默认相同的逐项设置不留
  setTypeScopeDefault(c, 'theme');
  assert.deepEqual(normalizeTypeScope(c.typeScope), { def: 'theme', items: {} });
  setTypeScope(c, 'lineHeight', 'global');
  writeReaderType(c, null, 'lineHeight', 2.4);
  assert.equal(c.lineHeight, 2.4);
  writeReaderType(c, null, 'paraSpacing', 2);
  assert.equal(c.readerThemeTweaks.night.type.paraSpacing, 2);
  setTypeScope(c, 'lineHeight', '');
  assert.deepEqual(normalizeTypeScope(c.typeScope).items, {});
  assert.deepEqual(normalizeTypeScope({ def: 'x', items: { fontSizePx: 'theme', bogus: 'theme', lineHeight: 'global', justify: 'nope' } }), { def: 'global', items: { fontSizePx: 'theme' } });
});

test('items a theme carries are locked to it whatever the scope says; locking keeps the value on screen', () => {
  const c = settings({ readerPaper: 'cream', fontSizePx: 21 });
  assert.equal(toggleThemeOwn(c, null, 'writingMode'), true);
  assert.equal(typeSource(c, null, 'writingMode'), 'locked');
  writeReaderType(c, null, 'writingMode', 'vertical-rl');
  assert.equal(c.writingMode, 'book');
  assert.equal(resolveReaderType(c, null).writingMode, 'vertical-rl');
  pickReaderTheme(c, null, 'white');
  assert.equal(resolveReaderType(c, null).writingMode, 'book', 'only under that theme');
  pickReaderTheme(c, null, 'cream');
  assert.equal(toggleThemeOwn(c, null, 'fontSizePx'), true);
  assert.equal(c.readerThemeTweaks.cream.type.fontSizePx, 21, 'the value at lock time is kept on the theme');
  assert.equal(toggleThemeOwn(c, null, 'writingMode'), false);
  assert.equal(typeSource(c, null, 'writingMode'), 'global');
});

test('book theme: off by default; on takes the current theme; card picks then go to the book only', () => {
  const book = { id: 'b1' }, c = settings({ readerPaper: 'white', books: [book] });
  assert.equal(bookThemeOn(c, book), false);
  setBookTheme(c, book, true);
  assert.equal(book.readerTheme, 'white');
  pickReaderTheme(c, book, 'night');
  assert.equal(book.readerTheme, 'night');
  assert.equal(c.readerPaper, 'white', 'the global theme is untouched');
  assert.equal(currentThemeId(c, book), 'night');
  assert.equal(currentThemeId(c, { id: 'b2' }), 'white');
  setBookTheme(c, book, false);
  assert.equal('readerTheme' in book, false);
  assert.equal(currentThemeId(c, book), 'white');
  assert.equal(bookThemeOn(c, { readerTheme: 'gone' }), false, 'a book pointing at a deleted theme follows the global one');
});

test('colours: editing paper keeps the ink readable, editing ink is taken as is; built-ins can be reset', () => {
  const c = settings({ readerPaper: 'white' });
  const dark = setThemeColor(c, null, 'paper', '#202020');
  assert.ok(contrastRatio(dark.paper, dark.ink) >= 4.5, `ink corrected: ${dark.ink}`);
  assert.deepEqual(readerPaperOf(c, null), { id: 'white', ...dark });
  const faint = setThemeColor(c, null, 'ink', '#252525');
  assert.equal(faint.ink, '#252525', 'an explicit ink choice is respected');
  assert.ok(readerThemeList(c).find(t => t.id === 'white').tweaked);
  assert.equal(resetThemeColors(c, null), true);
  assert.equal(readerPaperOf(c, null).paper, READER_PAPERS.find(p => p.id === 'white').paper);
  // 跟随千幕：从屏幕上量到的两色起改
  const f = settings();
  const tone = setThemeColor(f, null, 'paper', '#fafafa', { paper: '#111111', ink: '#eeeeee' });
  assert.ok(contrastRatio(tone.paper, tone.ink) >= 4.5);
  assert.equal(readerPaperOf(f, null).id, 'follow');
  resetThemeColors(f, null);
  assert.equal(readerPaperOf(f, null), null);
  assert.equal(readableInk('#ffffff', '#333333'), '#333333', 'already readable: untouched');
  assert.equal(setThemeColor(f, null, 'paper', 'red'), null);
});

test('new copies the current theme and switches to it; rename; delete clears users of it; twelve at most', () => {
  const book = { id: 'b', readerTheme: 'cream' }, c = settings({ readerPaper: 'night', books: [book] });
  toggleThemeOwn(c, null, 'justify');
  const id = createReaderTheme(c, null, '', 'mine');
  assert.equal(id, 'mine');
  assert.equal(c.readerPaper, 'mine');
  const t = readerThemeList(c).find(x => x.id === 'mine');
  assert.equal(t.name, '夜墨 2');
  assert.equal(t.paper, night.paper);
  assert.deepEqual(t.own, ['justify']);
  assert.equal(renameReaderTheme(c, 'mine', '  晚上  '), true);
  assert.equal(readerThemeList(c).find(x => x.id === 'mine').name, '晚上');
  assert.equal(renameReaderTheme(c, 'white', 'x'), false, 'built-ins cannot be renamed');
  book.readerTheme = 'mine';
  assert.equal(deleteReaderTheme(c, 'mine', c.books), true);
  assert.equal(c.readerPaper, 'follow');
  assert.equal('readerTheme' in book, false);
  assert.equal(deleteReaderTheme(c, 'night', c.books), false);
  for (let i = 0; i < THEME_LIMIT; i++) createReaderTheme(c, null, `主题${i}`, `t${i}`);
  assert.equal(createReaderTheme(c, null, '再一个', 'over'), null);
  assert.equal(normalizeReaderThemes(c.readerThemes).length, THEME_LIMIT);
});

test('copy and paste typography as plain text; paste writes each item by its scope; restore defaults by scope', () => {
  const c = settings({ readerPaper: 'night', fontSizePx: 23, letterSpacing: 0.05, indent: 2, justify: true, headSize: 1.9, bookFonts: false });
  const text = readerTypeText(c, null);
  assert.equal(text.split('\n')[0], '千幕排版');
  assert.match(text, /^字号 23$/m);
  assert.match(text, /^字距 0\.05$/m);
  assert.match(text, /^缩进 2字$/m);
  assert.match(text, /^两端对齐 是$/m);
  assert.match(text, /^标题字号 大$/m);
  assert.match(text, /^书籍字体 否$/m);
  assert.equal(text.split('\n').length, TYPE_ITEMS.length + 1);
  const values = parseReaderTypeText(text);
  assert.deepEqual(values, Object.fromEntries(TYPE_ITEMS.map(i => [i.id, resolveReaderType(c, null)[i.id]])));
  // 另一处：字号跟随主题，其余全局
  const d = settings({ readerPaper: 'white' });
  setTypeScope(d, 'fontSizePx', 'theme');
  writeReaderTypes(d, null, values);
  assert.equal(d.fontSizePx, 19, 'the theme-scoped item went to the theme');
  assert.equal(d.readerThemeTweaks.white.type.fontSizePx, 23);
  assert.equal(d.indent, 2);
  assert.equal(d.bookFonts, false);
  restoreReaderTypeDefaults(d, null);
  assert.equal(d.readerThemeTweaks.white.type.fontSizePx, 19);
  assert.equal(d.indent, 'book');
  assert.equal(d.bookFonts, true);
  // 文本不对：没有开头那行、一项都认不出、值不合法
  assert.equal(parseReaderTypeText('字号 20'), null);
  assert.equal(parseReaderTypeText('千幕排版\n别的 1'), null);
  assert.deepEqual(parseReaderTypeText('千幕排版\r\n字号：99\n行距=abc\n方向 竖排\n两端对齐 也许\n缩进 7'), { fontSizePx: 30, writingMode: 'vertical-rl' });
});

test('values are normalised; spacing presets light up only on an exact match', () => {
  assert.equal(normalizeTypeValue('lineHeight', '1.94'), 1.9);
  assert.equal(normalizeTypeValue('letterSpacing', 0.123), 0.12);
  assert.equal(normalizeTypeValue('fontSizePx', null), 19);
  assert.equal(normalizeTypeValue('fontSizePx', true), 19);
  assert.equal(normalizeTypeValue('indent', '3'), 3);
  assert.equal(normalizeTypeValue('headSize', '1.5'), 1.5);
  assert.equal(normalizeTypeValue('bookFonts', 'no'), true);
  assert.equal(normalizeTypeValue('nope', 1), undefined);
  assert.equal(spacingPresetOf({ lineHeight: 1.9, paraSpacing: 1 }), 'normal');
  assert.equal(spacingPresetOf({ lineHeight: 1.9, paraSpacing: 1.1 }), '');
  const c = settings();
  writeReaderTypes(c, null, SPACING_PRESETS.loose);
  assert.equal(spacingPresetOf(resolveReaderType(c, null)), 'loose');
});
