// 阅读设置（R3）的标记：设置抽屉的快捷几行（漫画另有简化的一份）与设置窗四页。交互在浏览器里走真实点击验，这里只验标记与模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReaderSettings, settingsModel, normalizeReaderSheet } from '../features/reader/qianmu-reader-settings.js';
import { renderReaderSheetPage } from '../features/reader/qianmu-reader-settings-view.js';
import { TYPE_DEFAULTS, TYPE_ITEMS, toggleThemeOwn, setThemeColor, createReaderTheme } from '../features/reader/qianmu-reader-theme.js';

const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const settings = (extra = {}) => ({ ...TYPE_DEFAULTS, readerPaper: 'cream', readerThemes: [], readerThemeTweaks: {}, books: [], readerMode: 'paged', ...extra });
const page = (c, meta, ui, info = { styled: true, fonts: { body: '霞鹜文楷', quote: '' } }) => renderReaderSheetPage(settingsModel(c, meta, { ui: { sheetOpen: true, ...ui }, info }), esc);

test('the drawer keeps the most-used controls: theme cards, font size, spacing, page turning, more settings (no book theme)', () => {
  const { quick, sheet } = renderReaderSettings(settings({ fontSizePx: 22 }), { id: 'b' }, { ui: {}, info: {} }, esc);
  assert.equal((quick.match(/data-act="theme"/g) || []).length, 6, 'six built-in cards');
  assert.match(quick, /class="sd-reader-tcard active" data-act="theme" data-id="cream"/);
  assert.match(quick, /data-item="fontSizePx"[^>]*value="22"/);
  assert.match(quick, /data-act="preset" data-v="normal" data-k="p-normal" class="active"/, 'default spacing is the middle preset');
  assert.match(quick, /data-act="mode" data-v="paged"[^>]*class="active"/);
  assert.doesNotMatch(quick, /book-theme|本书主题/);
  assert.match(quick, /data-act="sheet"/);
  assert.doesNotMatch(quick, /lineHeight|data-act="zh"|writingMode/, 'details live in the settings window');
  assert.match(sheet, /class="sd-reader-sheet" role="dialog"[^>]*hidden/, 'the window starts closed');
  assert.match(sheet, /<div class="sd-reader-sheet-body"><\/div>/, 'a closed window renders no page');
  // 漫画：只有主题卡（与漫画几行）
  const comic = renderReaderSettings(settings(), { id: 'c' }, { ui: {}, info: { comic: true } }, esc).quick;
  assert.match(comic, /data-act="theme"/);
  assert.doesNotMatch(comic, /book-theme/);
  assert.doesNotMatch(comic, /fontSizePx|data-act="preset"|data-act="sheet"|data-act="mode"/);
});

test('custom spacing lights no preset; an old per-book theme is no longer read; saved theme names are escaped', () => {
  const c = settings({ lineHeight: 2.2 }), book = { id: 'b', readerTheme: 'night' };
  createReaderTheme(c, null, '<b>夜</b>', 'mine');
  const quick = renderReaderSettings(c, book, { ui: {}, info: {} }, esc).quick;
  assert.doesNotMatch(quick, /data-act="preset"[^>]*class="active"/);
  assert.match(quick, /class="sd-reader-tcard active" data-act="theme" data-id="mine"/, 'the global theme, not the book one');
  assert.doesNotMatch(quick, /sd-reader-tcard-book/);
  assert.match(quick, /&lt;b&gt;夜&lt;\/b&gt;/);
  assert.doesNotMatch(quick, /<b>夜/);
});

test('typography page: scope on top, no jump bar, 两端对齐 beside the 正文 heading, scroll mode greys the direction, 注释 only for styled books', () => {
  const html = page(settings(), null, { sheetPage: 'type' });
  assert.match(html, /排版生效范围[\s\S]*data-act="scope-def" data-v="global"[^>]*class="active"/);
  assert.doesNotMatch(html, /data-act="anchor"|sd-reader-anchors/);
  assert.deepEqual([...html.matchAll(/data-group="(\w+)"/g)].map(m => m[1]), ['body', 'head', 'page', 'other']);
  for (const item of TYPE_ITEMS.filter(i => i.group !== 'font')) assert.match(html, new RegExp(`data-item="${item.id}"`), item.id);
  assert.match(html, /<div class="sd-reader-group-head"><h4>正文<\/h4><label class="sd-reader-group-check"><input type="checkbox" data-item="justify"/);
  assert.deepEqual([...html.matchAll(/data-act="notes" data-v="(\w*)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]), [['', '弹窗'], ['end', '章末'], ['page', '页底']]);
  assert.match(html, /data-act="zh" data-v=""[^>]*class="active"/);
  assert.equal((html.match(/data-act="zh"/g) || []).length, 3, '原书、简体、繁体');
  assert.doesNotMatch(html, /data-act="(?:copy|paste|restore)"/, 'copying and restoring live with the theme');
  assert.doesNotMatch(html, /data-item="writingMode"[^>]*disabled/);
  const scroll = page(settings({ readerMode: 'scroll' }), null, { sheetPage: 'type' }, { styled: false });
  assert.match(scroll, /data-item="writingMode"[^>]*disabled/);
  assert.doesNotMatch(scroll, /data-act="notes"/);
});

test('per-item scope list: default, global, theme; items the theme carries are locked and marked', () => {
  const c = settings({ typeScope: { def: 'global', items: { fontSizePx: 'theme' } } });
  toggleThemeOwn(c, null, 'writingMode');
  const html = page(c, null, { sheetPage: 'type', scopeOpen: true });
  assert.equal((html.match(/class="sd-reader-scope-item/g) || []).length, TYPE_ITEMS.length);
  assert.match(html, /data-act="scope" data-item="fontSizePx" data-v="theme"[^>]*class="active"/);
  assert.match(html, /data-act="scope" data-item="lineHeight" data-v=""[^>]*class="active"/);
  assert.match(html, /data-act="scope" data-item="writingMode" data-v="theme"[^>]*class="active"[^>]*disabled/);
  assert.match(html, /data-act="own" data-item="writingMode"[^>]*aria-pressed="true"/);
  assert.match(html, /<span>字号<span class="sd-reader-src is-theme"/, 'theme-scoped item is marked');
  assert.match(html, /<div class="sd-reader-typo-row"><span class="sd-reader-src is-locked"[^>]*>.*?<\/span><div class="sd-reader-preset-seg"><button[^>]*data-item="writingMode"/, 'the direction row has no title, and a carried item shows a lock');
  assert.doesNotMatch(page(c, null, { sheetPage: 'type' }), /sd-reader-scope-item/, 'the list stays folded until asked');
});

test('theme page and the combined colour and font page', () => {
  const c = settings();
  const themes = page(c, null, { sheetPage: 'theme' });
  assert.match(themes, /sd-reader-tgrid/);
  assert.doesNotMatch(themes, /data-act="(?:rename|delete)"/, 'built-ins cannot be renamed or deleted, only put back');
  assert.match(themes, /data-act="reset"/);
  assert.match(themes, /data-act="theme-file"[\s\S]*data-act="theme-export"/);
  assert.match(themes, /<h4>背景<\/h4>[\s\S]*<h4>顶栏底栏<\/h4>[\s\S]*<h4>版头<\/h4>[\s\S]*<h4>对话气泡<\/h4>[\s\S]*<h4>头像<\/h4>[\s\S]*正文样式[\s\S]*界面样式/);
  assert.doesNotMatch(themes, /data-act="bg-fit"|data-act="new-from"/, 'picture options and templates wait until asked');
  assert.equal((page(c, null, { sheetPage: 'theme', newOpen: true }).match(/data-act="new-from"/g) || []).length, 7, 'a copy of the current one, or six templates');
  const pictured = settings({ readerThemeTweaks: { cream: { look: { bg: { key: 'reader-theme::a', opacity: 40 }, css: '</textarea><b>' } } } });
  const withPicture = page(pictured, null, { sheetPage: 'theme' });
  assert.match(withPicture, /data-act="bg-fit"[\s\S]*data-key="opacity"[^>]*value="40"[\s\S]*data-key="blur"/);
  assert.match(withPicture, /&lt;\/textarea&gt;&lt;b&gt;/);
  createReaderTheme(c, null, '晚上', 'mine');
  const armed = renderReaderSheetPage(settingsModel(c, null, { ui: { sheetOpen: true, sheetPage: 'theme' }, armed: 'mine' }), esc);
  assert.match(armed, /class="sd-reader-tool is-armed" data-act="delete"[^>]*><i[^>]*><\/i><span>确认删除<\/span>/);
  const colour = page(settings({ readerPaper: 'night' }), null, { sheetPage: 'color' });
  assert.match(colour, /style="--sw:#1c1e22" data-act="color-open" data-v="paper"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(colour, /type="color"|sd-theme-custom-picker/, 'no system colour popup; the picker is folded until asked');
  const picking = page(settings({ readerPaper: 'night' }), null, { sheetPage: 'color', colorOpen: 'ink' });
  assert.match(picking, /data-picker="ink"[\s\S]*sd-theme-sv[\s\S]*sd-theme-hue[\s\S]*sd-theme-hex/, 'the shared Qianmu picker with an editable hex');
  assert.equal((picking.match(/data-picker=/g) || []).length, 1);
  assert.doesNotMatch(colour, /color-reset/, 'nothing to reset yet');
  const tweaked = settings({ readerPaper: 'night' });
  setThemeColor(tweaked, null, 'paper', '#000000');
  assert.match(page(tweaked, null, { sheetPage: 'color' }), /data-act="color-reset"/);
  assert.doesNotMatch(themes, /book-theme|本书主题/);
  // 字体在配色那一页：正文、引用各一个按钮写着当前那款，点开列出全部，每款用自己的字写
  assert.match(colour, /<h4>字体<\/h4>/);
  assert.match(colour, /data-act="font-list" data-item="bodyFont"[^>]*>跟随千幕<\/button>/);
  assert.match(colour, /data-act="font-list" data-item="quoteFont"/);
  assert.doesNotMatch(colour, /sd-reader-fontlist/, 'the list is folded until asked');
  const provider = { list: () => [{ id: 'lib-1', name: '库里的字' }] };
  const listed = renderReaderSheetPage(settingsModel(settings({ bodyFont: 'kai' }), null, { ui: { sheetOpen: true, sheetPage: 'color', fontOpen: 'bodyFont' }, info: {}, fonts: provider }), esc);
  assert.deepEqual([...listed.matchAll(/data-act="font" data-item="bodyFont" data-v="([\w-]*)"/g)].map(m => m[1]), ['', 'serif', 'sans', 'kai', 'lib-1']);
  assert.match(listed, /class="sd-reader-font-opt active"[^>]*data-v="kai"[^>]*data-font-sample style="font-family:[^"]*KaiTi/);
  assert.match(listed, /data-v="lib-1"[^>]*data-font="lib-1">库里的字</, 'a library font not yet loaded waits to be seen');
  assert.match(listed, /data-act="font-list" data-item="bodyFont"[^>]*>楷体<\/button>/);
  assert.doesNotMatch(page(settings(), null, { sheetPage: 'font' }), /data-act="font-list"/, 'the old font page is gone (falls back to 排版)');
});

test('window position and opacity are small and normalised', () => {
  assert.deepEqual(normalizeReaderSheet(null), { opacity: 1 });
  assert.deepEqual(normalizeReaderSheet({ x: 10.4, y: -5, opacity: 0.1 }), { opacity: 0.4, x: 10, y: 0 });
  assert.deepEqual(normalizeReaderSheet({ x: 'a', y: 3, opacity: '0.83' }), { opacity: 0.85 });
  const open = renderReaderSettings(settings({ readerSheet: { x: 40, y: 90, opacity: 0.6 } }), null, { ui: { sheetOpen: true, sheetPage: 'color' }, info: {} }, esc).sheet;
  assert.match(open, /style="--sheet-x:40px;--sheet-y:90px;--sheet-alpha:0\.6"/);
  assert.doesNotMatch(open, / hidden/);
  assert.deepEqual([...open.matchAll(/data-act="page" data-v="(\w+)"/g)].map(m => m[1]), ['theme', 'color', 'type']);
  assert.match(open, /data-act="page" data-v="color"[^>]*aria-selected="true"[^>]*>配色与字体</);
});

test('the font library is read once per opening, and only for the page that lists fonts', async () => {
  const { refreshReaderFontOptions } = await import('../features/reader/qianmu-reader-fonts.js');
  let reads = 0; const fonts = { list: () => { reads++; return [{ id: 'lib-2', name: '字' }]; } };
  const model = sheetPage => settingsModel(settings(), null, { ui: { sheetOpen: true, sheetPage }, info: {}, fonts });
  model('type'); model('theme'); assert.equal(reads, 0);
  model('color'); model('color'); assert.equal(reads, 1);
  refreshReaderFontOptions(); assert.equal(model('color').fontOptions.at(-1)[1], '字'); assert.equal(reads, 2);
});

test('every reader slider wears the shared gradient skin and starts filled to its value; indent is a slider whose first stop follows the book', () => {
  const html = page(settings({ fontSizePx: 22 }), null, { sheetPage: 'type' });
  const sliders = [...html.matchAll(/<input type="range"[^>]*>/g)].map(m => m[0]);
  assert.ok(sliders.length >= 6);
  for (const input of sliders) assert.match(input, /class="qm-range" style="--fill-pct:[\d.]+%"/);
  assert.match(html, /--fill-pct:50\.0%" data-item="fontSizePx"/);
  assert.match(html, /data-item="indent"[^>]*min="-0\.5" max="4" step="0\.5" value="-0\.5"[^>]*aria-valuetext="跟随"/);
  assert.match(page(settings({ indent: 2 }), null, { sheetPage: 'type' }), /data-item="indent"[^>]*value="2"[^>]*><b data-val="indent">2字<\/b>/);
});
