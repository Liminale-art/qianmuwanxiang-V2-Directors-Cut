// 阅读设置（R3）的标记：设置抽屉的快捷几行（漫画另有简化的一份）与设置窗四页。交互在浏览器里走真实点击验，这里只验标记与模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReaderSettings, settingsModel, normalizeReaderSheet } from '../features/reader/qianmu-reader-settings.js';
import { renderReaderSheetPage } from '../features/reader/qianmu-reader-settings-view.js';
import { TYPE_DEFAULTS, TYPE_ITEMS, toggleThemeOwn, setThemeColor, createReaderTheme } from '../features/reader/qianmu-reader-theme.js';

const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const settings = (extra = {}) => ({ ...TYPE_DEFAULTS, readerPaper: 'cream', readerThemes: [], readerThemeTweaks: {}, books: [], readerMode: 'paged', ...extra });
const page = (c, meta, ui, info = { styled: true, fonts: { body: '霞鹜文楷', quote: '' } }) => renderReaderSheetPage(settingsModel(c, meta, { ui: { sheetOpen: true, ...ui }, info }), esc);

test('the drawer keeps the most-used controls: theme cards, font size, spacing, page turning, book theme, more settings', () => {
  const { quick, sheet } = renderReaderSettings(settings({ fontSizePx: 22 }), { id: 'b' }, { ui: {}, info: {} }, esc);
  assert.equal((quick.match(/data-act="theme"/g) || []).length, 6, 'six built-in cards');
  assert.match(quick, /class="sd-reader-tcard active" data-act="theme" data-id="cream"/);
  assert.match(quick, /data-item="fontSizePx"[^>]*value="22"/);
  assert.match(quick, /data-act="preset" data-v="normal" data-k="p-normal" class="active"/, 'default spacing is the middle preset');
  assert.match(quick, /data-act="mode" data-v="paged"[^>]*class="active"/);
  assert.match(quick, /data-act="book-theme"[^>]*aria-pressed="false"/);
  assert.match(quick, /data-act="sheet"/);
  assert.doesNotMatch(quick, /lineHeight|data-act="zh"|writingMode/, 'details live in the settings window');
  assert.match(sheet, /class="sd-reader-sheet" role="dialog"[^>]*hidden/, 'the window starts closed');
  assert.match(sheet, /<div class="sd-reader-sheet-body"><\/div>/, 'a closed window renders no page');
  // 漫画：只有主题卡与本书主题
  const comic = renderReaderSettings(settings(), { id: 'c' }, { ui: {}, info: { comic: true } }, esc).quick;
  assert.match(comic, /data-act="theme"/);
  assert.match(comic, /data-act="book-theme"/);
  assert.doesNotMatch(comic, /fontSizePx|data-act="preset"|data-act="sheet"|data-act="mode"/);
});

test('custom spacing lights no preset; the book theme marks its card; saved theme names are escaped', () => {
  const c = settings({ lineHeight: 2.2 }), book = { id: 'b', readerTheme: 'night' };
  createReaderTheme(c, null, '<b>夜</b>', 'mine');
  const quick = renderReaderSettings(c, book, { ui: {}, info: {} }, esc).quick;
  assert.doesNotMatch(quick, /data-act="preset"[^>]*class="active"/);
  assert.match(quick, /data-id="night"[^>]*><span class="sd-reader-tcard-face">文<span class="sd-reader-tcard-book">/);
  assert.match(quick, /data-act="book-theme"[^>]*aria-pressed="true"/);
  assert.match(quick, /&lt;b&gt;夜&lt;\/b&gt;/);
  assert.doesNotMatch(quick, /<b>夜/);
});

test('typography page: scope on top, grouped anchors, scroll mode greys the direction, notes only for styled books', () => {
  const html = page(settings(), null, { sheetPage: 'type' });
  assert.match(html, /排版生效范围[\s\S]*data-act="scope-def" data-v="global"[^>]*class="active"/);
  assert.deepEqual([...html.matchAll(/data-act="anchor" data-v="(\w+)"/g)].map(m => m[1]), ['body', 'head', 'page', 'other']);
  assert.deepEqual([...html.matchAll(/data-group="(\w+)"/g)].map(m => m[1]), ['body', 'head', 'page', 'other']);
  for (const item of TYPE_ITEMS.filter(i => i.group !== 'font')) assert.match(html, new RegExp(`data-item="${item.id}"`), item.id);
  assert.match(html, /data-act="notes"/);
  assert.match(html, /data-act="zh" data-v=""[^>]*class="active"/);
  assert.equal((html.match(/data-act="zh"/g) || []).length, 3, '原书、简体、繁体');
  assert.match(html, /data-act="copy"[\s\S]*data-act="paste"[\s\S]*data-act="restore"/);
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
  assert.match(html, /<span>方向<span class="sd-reader-src is-locked"/, 'carried item shows a lock');
  assert.doesNotMatch(page(c, null, { sheetPage: 'type' }), /sd-reader-scope-item/, 'the list stays folded until asked');
});

test('theme, colour and font pages', () => {
  const c = settings();
  const themes = page(c, null, { sheetPage: 'theme' });
  assert.match(themes, /sd-reader-tgrid/);
  assert.match(themes, /data-act="rename"[^>]*disabled/, 'built-ins cannot be renamed or deleted');
  assert.match(themes, /data-act="delete"[^>]*disabled/);
  createReaderTheme(c, null, '晚上', 'mine');
  const armed = renderReaderSheetPage(settingsModel(c, null, { ui: { sheetOpen: true, sheetPage: 'theme' }, armed: 'mine' }), esc);
  assert.match(armed, /class="sd-reader-tool is-armed" data-act="delete"[^>]*><i[^>]*><\/i><span>确认删除<\/span>/);
  const colour = page(settings({ readerPaper: 'night' }), null, { sheetPage: 'color' });
  assert.match(colour, /data-act="color" data-part="paper"[^>]*value="#1c1e22"/);
  assert.doesNotMatch(colour, /color-reset/, 'nothing to reset yet');
  const tweaked = settings({ readerPaper: 'night' });
  setThemeColor(tweaked, null, 'paper', '#000000');
  assert.match(page(tweaked, null, { sheetPage: 'color' }), /data-act="color-reset"/);
  const fonts = page(settings({ bookFonts: false }), null, { sheetPage: 'font' });
  assert.match(fonts, /<b>霞鹜文楷<\/b>/);
  assert.match(fonts, /<b>跟随正文<\/b>/);
  assert.match(fonts, /data-item="bookFonts"(?![^>]*checked)/);
});

test('window position and opacity are small and normalised', () => {
  assert.deepEqual(normalizeReaderSheet(null), { opacity: 1 });
  assert.deepEqual(normalizeReaderSheet({ x: 10.4, y: -5, opacity: 0.1 }), { opacity: 0.4, x: 10, y: 0 });
  assert.deepEqual(normalizeReaderSheet({ x: 'a', y: 3, opacity: '0.83' }), { opacity: 0.85 });
  const open = renderReaderSettings(settings({ readerSheet: { x: 40, y: 90, opacity: 0.6 } }), null, { ui: { sheetOpen: true, sheetPage: 'font' }, info: {} }, esc).sheet;
  assert.match(open, /style="--sheet-x:40px;--sheet-y:90px;--sheet-alpha:0\.6"/);
  assert.doesNotMatch(open, / hidden/);
  assert.match(open, /data-act="page" data-v="font"[^>]*aria-selected="true"/);
});
