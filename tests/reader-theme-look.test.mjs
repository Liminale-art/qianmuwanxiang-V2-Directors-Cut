// 阅读主题的外观（强调色、气泡、背景图、版头、正文样式）与整套导出导入。
import test from 'node:test';
import assert from 'node:assert/strict';
import { slotEdge, attachLookPictures, lookImageKeys, headPlateCss, normalizeThemeLook, patchThemeLook, themeLookVars, headStyleCss, themeFileText, parseThemeFile, HEAD_STYLES, CSS_LIMIT, THEME_TEMPLATES, readableInk, contrastRatio } from '../features/reader/qianmu-reader-theme-look.js';
import { TYPE_DEFAULTS, setThemePicture, setThemeLook, readerLookOf, readerPaperVars, createReaderTheme, addReaderTheme, resetBuiltinTheme, usedThemeImages, libraryFontsOf, mapThemeFonts, exportableTheme, currentTheme, writeReaderType, setTypeScope, readerThemeList } from '../features/reader/qianmu-reader-theme.js';

const settings = (extra = {}) => ({ ...TYPE_DEFAULTS, readerPaper: 'cream', readerThemes: [], readerThemeTweaks: {}, books: [], ...extra });
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('a look keeps only known, changed values; nothing changed means no look at all', () => {
  assert.equal(normalizeThemeLook({ radius: 14, head: '', css: '  ', accent: 'red', bogus: 1 }), null);
  assert.equal(normalizeThemeLook({ radius: null }), null);
  assert.deepEqual(normalizeThemeLook({ accent: '#AABBCC', radius: 99, head: 'nope', bg: { key: 'https://x/y.png' } }), { accent: '#aabbcc', radius: 24 });
  assert.deepEqual(normalizeThemeLook({ bg: { key: 'reader-theme::a1', opacity: 0, blur: 50, fit: 'x' } }), { bg: { key: 'reader-theme::a1', opacity: 5, blur: 20, fit: 'cover' } });
  assert.equal(normalizeThemeLook({ css: 'a'.repeat(CSS_LIMIT + 5) }).css.length, CSS_LIMIT);
  assert.equal(patchThemeLook({ accent: '#aabbcc' }, 'accent', ''), null);
});

test('look values become stage variables on top of paper and ink; follow with no look adds nothing', () => {
  const c = settings();
  setThemeLook(c, null, 'mine', '#112233'); setThemeLook(c, null, 'radius', 4);
  assert.match(readerPaperVars(c, null), /^--rd-paper:#[0-9a-f]{6};--rd-ink:#[0-9a-f]{6};--rd-mine:#112233;--rd-mine-ink:#ffffff;--rd-radius:4px;$/);
  assert.equal(readerPaperVars(settings({ readerPaper: 'follow' }), null), '');
  assert.deepEqual(themeLookVars(null), []);
  assert.deepEqual(themeLookVars({ mine: '#ffffff' }), [['--rd-mine', '#ffffff'], ['--rd-mine-ink', readableInk('#ffffff', '#ffffff')]], 'an unset text colour stays readable');
  for (const t of THEME_TEMPLATES) { assert.deepEqual(normalizeThemeLook(t.look), t.look, t.name); assert.ok(contrastRatio(t.paper, t.ink) >= 4.5, t.name); }
  assert.equal(headStyleCss(''), '');
  for (const [id] of HEAD_STYLES.slice(1)) assert.match(headStyleCss(id), /qm-title/);
});

test('a new theme carries the look of the current one; resetting a built-in clears every change', () => {
  const c = settings();
  setTypeScope(c, 'fontSizePx', 'theme'); writeReaderType(c, null, 'fontSizePx', 25);
  setThemeLook(c, null, 'bg', { key: 'reader-theme::pic', opacity: 40 });
  createReaderTheme(c, null, '我的', 'mine');
  assert.equal(readerLookOf(c, null).bg.opacity, 40);
  assert.equal(currentTheme(c, null).type.fontSizePx, 25);
  assert.deepEqual([...usedThemeImages(c)], ['reader-theme::pic']);
  assert.equal(resetBuiltinTheme(c, null), false, 'own themes are not reset');
  c.readerPaper = 'cream';
  assert.equal(resetBuiltinTheme(c, null), true);
  assert.deepEqual(c.readerThemeTweaks, {});
  assert.deepEqual([...usedThemeImages(c)], ['reader-theme::pic'], 'the copy still uses the picture');
});

test('export and import carry the whole theme, not the local picture key; foreign files are refused', () => {
  const c = settings();
  setThemeLook(c, null, 'accent', '#445566'); setThemeLook(c, null, 'bg', { key: 'reader-theme::pic', blur: 3 });
  const text = themeFileText(currentTheme(c, null), { bg: PNG });
  assert.doesNotMatch(text, /reader-theme::/);
  const { theme, pictures } = parseThemeFile(text);
  assert.deepEqual(pictures, { bg: PNG });
  assert.equal(theme.look.bg.blur, 3);
  const d = settings({ readerPaper: 'white' });
  assert.equal(addReaderTheme(d, { ...theme, look: { ...theme.look, bg: { ...theme.look.bg, key: 'reader-theme::new' } } }, 'in'), 'in');
  assert.equal(readerLookOf(d, null).bg.key, 'reader-theme::new');
  assert.equal(readerLookOf(d, null).accent, '#445566');
  assert.equal(readerThemeList(d).at(-1).name, '米黄 2', 'a clashing name gets a number');
  assert.equal(parseThemeFile(themeFileText(currentTheme(c, null))).theme.look.bg, undefined, 'no picture, no background');
  for (const bad of ['', '{', '[]', 'null', '{"kind":"other","v":1,"theme":{}}', JSON.stringify({ kind: 'qianmu-reader-theme', v: 1 })]) assert.equal(parseThemeFile(bad), null);
  assert.equal(parseThemeFile(JSON.stringify({ kind: 'qianmu-reader-theme', v: 1, theme: {}, image: 'data:image/svg+xml;base64,AAAA' })).pictures.bg, undefined);
});

test('chapter plate, title colour, bar transparency and picture position are part of a theme and travel with its file', () => {
  const c = settings();
  setThemeLook(c, null, 'plate', { key: 'reader-theme::p', slice: 90, pad: 25 }); setThemeLook(c, null, 'headInk', '#334455'); setThemeLook(c, null, 'barClear', 40);
  setThemeLook(c, null, 'bg', { key: 'reader-theme::b', at: 'top' });
  const look = readerLookOf(c, null);
  assert.deepEqual(look.plate, { key: 'reader-theme::p', slice: 45, pad: 25 }); assert.equal(look.bg.at, 'top');
  assert.equal(normalizeThemeLook({ bg: { key: 'reader-theme::b', at: 'left;}' } }).bg.at, undefined); assert.equal(normalizeThemeLook({ plate: { key: 'http://x' }, barClear: 0 }), null);
  assert.match(headPlateCss(look), /color:#334455 !important/); assert.match(headPlateCss(look), /border:2\.5em solid transparent;border-image:var\(--rd-plate,none\) 45% fill/);
  assert.match(headPlateCss({ plate: { key: 'reader-theme::p' } }), /100% 100% no-repeat/); assert.equal(headPlateCss(null), '');
  assert.match(readerPaperVars(c, null), /--rd-bar-keep:60%/);
  assert.deepEqual([...usedThemeImages(c)].sort(), ['reader-theme::b', 'reader-theme::p']);
  const text = themeFileText(currentTheme(c, null), { bg: PNG, plate: PNG }); assert.doesNotMatch(text, /reader-theme::/);
  const file = parseThemeFile(text); assert.equal(file.pictures.plate, PNG); assert.deepEqual(file.theme.look.plate, { slice: 45, pad: 25 });
  assert.equal(parseThemeFile(themeFileText(currentTheme(c, null), { bg: PNG })).theme.look.plate, undefined);
  writeReaderType(c, null, 'padTop', 12); assert.match(readerPaperVars(c, null), /--rd-pad-top:12vh/);
});

test('bar, bubble and avatar-frame pictures, faces and interface CSS belong to a theme and come back from its file', () => {
  const c = settings();
  setThemePicture(c, null, 'mine', { key: 'reader-theme::m', slice: 99 }); setThemePicture(c, null, 'top', { key: 'reader-theme::t' }); setThemePicture(c, null, 'palframe', { key: 'https://x' });
  setThemeLook(c, null, 'faces', true); setThemeLook(c, null, 'skin', '.topbar{color:#123456}');
  const look = readerLookOf(c, null);
  assert.deepEqual(look, { pics: { top: { key: 'reader-theme::t' }, mine: { key: 'reader-theme::m', slice: 45, pad: 14 } }, faces: true, skin: '.topbar{color:#123456}' });
  assert.deepEqual([...usedThemeImages(c)].sort(), ['reader-theme::m', 'reader-theme::t']);
  const text = themeFileText(currentTheme(c, null), { mine: PNG }); assert.doesNotMatch(text, /reader-theme::/);
  const file = parseThemeFile(text); assert.deepEqual(file.pictures, { mine: PNG });
  const back = attachLookPictures(file.theme.look, { mine: 'reader-theme::n' });
  assert.deepEqual(back, { pics: { mine: { key: 'reader-theme::n', slice: 45, pad: 14 } }, faces: true, skin: '.topbar{color:#123456}' }, 'a picture missing from the file is simply absent');
  assert.deepEqual(lookImageKeys(back), ['reader-theme::n']);
  assert.equal(attachLookPictures({ pics: { mine: { slice: 9 } } }, {}), null);
  setThemePicture(c, null, 'mine', null); setThemePicture(c, null, 'top', null); assert.equal(readerLookOf(c, null).pics, undefined);
});

test('both bubble text colours can be chosen and travel with the theme file; a picture bubble only follows a chosen one', () => {
  const c = settings();
  setThemeLook(c, null, 'mineInk', '#123456'); setThemeLook(c, null, 'friendInk', '#654321');
  const vars = Object.fromEntries(themeLookVars(readerLookOf(c, null)));
  assert.equal(vars['--rd-mine-ink'], '#123456'); assert.equal(vars['--rd-mine-own'], '#123456'); assert.equal(vars['--rd-friend-ink'], '#654321'); assert.equal(vars['--rd-friend-own'], '#654321');
  const { look } = parseThemeFile(themeFileText(currentTheme(c, null))).theme;
  assert.equal(look.mineInk, '#123456'); assert.equal(look.friendInk, '#654321');
  assert.equal(Object.fromEntries(themeLookVars({ mine: '#000000' }))['--rd-mine-own'], undefined);
});

test('icons, shelf background, default cover and opening picture are theme pictures too', () => {
  const c = settings();
  for (const slot of ['itoc', 'cover', 'boot']) setThemePicture(c, null, slot, { key: `reader-theme::${slot}` });
  setThemePicture(c, null, 'shelf', { key: 'reader-theme::shelf', alpha: 400 }); setThemeLook(c, null, 'iconSize', 150);
  const look = readerLookOf(c, null);
  assert.deepEqual(look.pics.shelf, { key: 'reader-theme::shelf', alpha: 100 });
  assert.deepEqual(themeLookVars(look), [['--rd-icon-size', '1.5']]);
  const file = parseThemeFile(themeFileText(currentTheme(c, null), { itoc: PNG, shelf: PNG, cover: PNG, boot: PNG }));
  assert.deepEqual(Object.keys(file.pictures).sort(), ['boot', 'cover', 'itoc', 'shelf']);
  assert.deepEqual(attachLookPictures(file.theme.look, { shelf: 'reader-theme::x' }), { iconSize: 150, pics: { shelf: { key: 'reader-theme::x', alpha: 100 } } });
  assert.deepEqual(['itoc', 'myframe', 'cover', 'shelf'].map(slotEdge), [256, 512, 1024, 2560]);
});

test('night pictures and colours go with their day ones', () => {
  const c = settings();
  setThemePicture(c, null, 'bg', { key: 'reader-theme::d' }); setThemePicture(c, null, 'bgdark', { key: 'reader-theme::n' }); setThemePicture(c, null, 'shelfdark', { key: 'reader-theme::s' });
  assert.deepEqual(readerLookOf(c, null).pics, { bgdark: { key: 'reader-theme::n' } }, 'no night shelf without a day one');
  const file = parseThemeFile(themeFileText(currentTheme(c, null), { bg: PNG, bgdark: PNG }));
  assert.deepEqual(attachLookPictures(file.theme.look, { bg: 'reader-theme::1', bgdark: 'reader-theme::2' }).pics, { bgdark: { key: 'reader-theme::2' } });
  setThemePicture(c, null, 'bg', null); assert.equal(readerLookOf(c, null), null);
  setThemeLook(c, null, 'nightInk', '#eeeeee'); assert.equal(readerLookOf(c, null), null);
  setThemeLook(c, null, 'nightPaper', '#101010');
  const night = Object.fromEntries(themeLookVars(readerLookOf(c, null), '#222222'));
  assert.equal(night['--rd-night-paper'], '#101010'); assert.ok(contrastRatio('#101010', night['--rd-night-ink']) >= 9);
});

test('a theme file carries highlight rules with pictures and the library fonts it uses', () => {
  const c = settings({ bodyFont: 'local_a', quoteFont: 'kai', headFont: 'web_b' });
  assert.deepEqual(libraryFontsOf(c), ['local_a', 'web_b']);
  assert.deepEqual(['bodyFont', 'quoteFont', 'headFont'].map(id => exportableTheme(c, null, ['local_a']).type[id]), ['local_a', 'kai', '']);
  const rule = { id: 'r1', theme: 'mine', name: '书名', kind: 'regex', pattern: '《.+?》', style: 'pic', color: '', on: true, pic: { key: 'reader-theme::x', slice: 20, pad: 5 } };
  const text = themeFileText(exportableTheme(c, null, ['local_a']), {}, { rules: [{ rule, image: PNG }], fonts: [{ id: 'local_a', record: { name: 'A' }, data: 'data:application/octet-stream;base64,AAAA' }] });
  assert.doesNotMatch(text, /reader-theme::|"r1"|"mine"/);
  const file = parseThemeFile(text);
  assert.equal(file.rules[0].image, PNG); assert.deepEqual(file.rules[0].rule.pic, { slice: 20, pad: 5 }); assert.equal(file.fonts[0].id, 'local_a');
  assert.deepEqual(mapThemeFonts({ bodyFont: 'local_a', quoteFont: 'kai', headFont: 'gone' }, new Map([['local_a', 'local_z']])), { bodyFont: 'local_z', quoteFont: 'kai', headFont: '' });
  const bad = parseThemeFile(JSON.stringify({ kind: 'qianmu-reader-theme', v: 1, theme: {}, rules: [null, { kind: 'quote', pic: { image: 'https://x/a.png' } }], fonts: [1, { id: 'x', record: {}, data: 'https://x/f.ttf' }] }));
  assert.deepEqual([bad.rules.length, bad.rules[0].image, bad.rules[0].rule.pic, bad.fonts.length, bad.fonts[0].data], [1, '', null, 1, '']);
});

test('night pictures switch for the classic night theme as well as for the skins’ dark mode', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../style.css', import.meta.url), 'utf8'), index = await readFile(new URL('../index.js', import.meta.url), 'utf8');
  assert.equal(css.split('#sd-reader-portal:is([data-qm-mode="dark"], [data-qm-classic="dark"]:not([data-qm-mode])) .sd-reader-stage').length, 3);
  assert.match(css, /#story-director-modal:is\(\[data-qm-mode="dark"\], \.sd-theme-dark:not\(\[data-qm-mode\]\)\) \.sd-coread-shelf-pic/);
  assert.match(index, /portal\.dataset\.qmClassic = themeKey;/);
});
