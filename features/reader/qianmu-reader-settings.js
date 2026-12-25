// 阅读设置（R3）：设置抽屉的快捷几行与设置窗（主题／配色／排版／字体）的交互。
// 数据在 qianmu-reader-theme.js（主题、生效范围、取值写值）与 -theme-look.js（外观、模板、主题文件）；标记在 -settings-view.js。
// 改排版只经 host.apply 让书视图换覆盖层（setTypography）或排法（setLayout），按页首那个字落回，不重画外壳与正文；
// 配色、页宽在这里就地改阅读层的变量。
//
// host：{
//   coread()            settings.coread
//   book()              这本书的书目条目（coread.books 里那一条）
//   ui                  会话里的界面状态（readerView）：sheetOpen、sheetPage、scopeOpen
//   info()              { comic, comicView（漫画视图此刻的设置）, styled }
//   save()              存设置
//   apply({ type, layout, rules })   书视图换排版／排法／重画高亮
//   zh(mode)、showNotes(on)、closeDrawer()、prompt(title, label, value)、toast(text, level)
//   faces()             { mine, friend }：对话两边的头像地址
//   images              { get(key), put(key, blob), drop(key) }：主题背景图（本机附属仓）；download(blob, name)
//   comic(key, value)   漫画几行（写回这本书的 comicView，漫画视图按它重排）
//   icons(root)、esc(s)、widthToPad(rem)、warn(message, error)
// }

import {
  readerThemeList, currentTheme, currentThemeId, readerPaperOf, resolveReaderType, typeSource, normalizeTypeScope,
  writeReaderType, writeReaderTypes, setTypeScopeDefault, setTypeScope, toggleThemeOwn,
  pickReaderTheme, setThemeColor, resetThemeColors, createReaderTheme, renameReaderTheme, deleteReaderTheme,
  setThemeLook, setThemePicture, readerLookOf, readerStageVars, addReaderTheme, resetBuiltinTheme, exportableTheme, usedThemeImages, spacingPresetOf, SPACING_PRESETS, TYPE_ITEMS, THEME_LIMIT, READER_PAPERS, typeItem, typeRange, typeValueText,
} from './qianmu-reader-theme.js';
import { LOOK_COLORS, LOOK_VARS, LOOK_IMAGES, PIC_SLOTS, slotEdge, lookPicture, attachLookPictures, lookImageKeys, THEME_TEMPLATES, themeFileText, parseThemeFile, THEME_FILE_BYTES } from './qianmu-reader-theme-look.js';
import { sanitizeSkinCss } from './qianmu-reader-skin.js';
import { noteMode } from './qianmu-reader-page-notes.js';
import { normalizeReaderRules, RULE_TEMPLATES, ruleError } from './qianmu-reader-rules.js';
import { prepareThemeImage, saveThemeImage, blobToDataUrl, dataUrlToBlob, themeImageUrl } from './qianmu-reader-theme-files.js';
import { renderReaderQuick, renderReaderSheet, renderReaderSheetPage, SHEET_PAGES } from './qianmu-reader-settings-view.js';
import { bindColorPicker } from '../appearance/qianmu-color-picker.js';
import { guardTouchRanges, paintRange } from '../../qianmu-touch-range.js';
import { readerFontStack, readerFontOptions, refreshReaderFontOptions, loadReaderFont, fontLoaded } from './qianmu-reader-fonts.js';

const PAGE_IDS = new Set(SHEET_PAGES.map(([id]) => id));
// 字体库的字体来源：整个页面共用一份（每次重建外壳都会重新绑定，不每次另取一份）。
let sharedFonts = null;
// 外观的几种颜色此刻实际是什么（没改过的从界面上量）
const SHOWN_VARS = { accent: 'var(--sd-accent)', bar: 'var(--rd-bar, var(--sd-folder-head))', headInk: 'currentColor', mine: 'var(--rd-mine, var(--sd-accent))', mineInk: 'var(--rd-mine-ink, var(--sd-primary-text))', friend: 'var(--rd-friend, var(--sd-card))', friendInk: 'var(--rd-friend-ink, var(--sd-text))' };
const LOOK_KEYS = new Set(LOOK_COLORS.map(([key]) => key));
const SHEET_W = 360, PHONE = '(max-width: 640px)';
/** 设置窗的位置与不透明度（coread.readerSheet，很小）：{ opacity, x?, y? }，拖过才有位置。 */
export function normalizeReaderSheet(value) {
  const o = Number(value?.opacity), x = Number(value?.x), y = Number(value?.y);
  const out = { opacity: value?.opacity != null && Number.isFinite(o) ? Math.max(0.4, Math.min(1, Math.round(o * 20) / 20)) : 1 };
  if (value?.x != null && value?.y != null && Number.isFinite(x) && Number.isFinite(y)) { out.x = Math.max(0, Math.round(x)); out.y = Math.max(0, Math.round(y)); }
  return out;
}

const toHex = color => {
  const f = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(String(color || ''));   // color-mix 出来的颜色
  if (f) return `#${f.slice(1, 4).map(v => Math.max(0, Math.min(255, Math.round(Number(v) * 255))).toString(16).padStart(2, '0')).join('')}`;
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(String(color || ''));
  return m ? `#${m.slice(1, 4).map(v => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, '0')).join('')}` : '';
};

/** 设置窗与抽屉要的全部值。 */
export function settingsModel(c, meta, { ui = {}, info = {}, shown = null, armed = '', fonts = null } = {}) {
  const theme = currentTheme(c, meta), type = resolveReaderType(c, meta), themes = readerThemeList(c);
  const sources = Object.fromEntries(TYPE_ITEMS.map(i => [i.id, typeSource(c, meta, i.id, theme)]));
  const sheet = normalizeReaderSheet(c.readerSheet);
  return {
    comic: !!info.comic, comicView: info.comicView || null, styled: !!info.styled, hasBook: !!meta,
    themes, builtinCount: READER_PAPERS.length, limit: THEME_LIMIT, theme, themeId: theme.id, armed,
    type, sources, scope: normalizeTypeScope(c.typeScope), own: theme.own, preset: spacingPresetOf(type),
    readerMode: c.readerMode === 'scroll' ? 'scroll' : 'paged', zhConvert: c.zhConvert || '', showNotes: noteMode(c.showNotes),
    open: !!ui.sheetOpen, page: PAGE_IDS.has(ui.sheetPage) ? ui.sheetPage : 'type', scopeOpen: !!ui.scopeOpen,
    opacity: sheet.opacity, pos: { x: sheet.x ?? 0, y: sheet.y ?? 64 },
    shown: shown || { paper: theme.paper || '#ffffff', ink: theme.ink || '#000000' },
    fontOptions: ui.sheetOpen && ui.sheetPage === 'color' ? readerFontOptions(fonts) : null, fontStack: readerFontStack, fontOpen: ui.fontOpen || '', colorOpen: ui.colorOpen || '',
    look: theme.look || {}, rules: normalizeReaderRules(c.readerRules), ruleOpen: ui.ruleOpen || '', ruleNew: !!ui.ruleNew,
    newOpen: !!ui.newOpen, cssOpen: !!ui.cssOpen, skinOpen: !!ui.skinOpen,
  };
}

/** 外壳要的两段标记：抽屉里的快捷几行（quick）与设置窗（sheet）。 */
export function renderReaderSettings(c, meta, opts, esc) {
  const m = settingsModel(c, meta, opts);
  return { quick: renderReaderQuick(m, esc), sheet: renderReaderSheet(m, esc) };
}

export function bindReaderSettings(stageRoot, host) {
  guardTouchRanges('.sd-reader-portal');
  const stage = stageRoot.querySelector('.sd-reader-stage') || stageRoot;
  const quick = stageRoot.querySelector('.sd-reader-typo-inner');
  const sheet = stageRoot.querySelector('.sd-reader-sheet');
  const body = sheet?.querySelector('.sd-reader-sheet-body');
  const ui = host.ui;
  const c = () => host.coread(), meta = () => host.book();
  let armed = '', armTimer = 0, last = snapshot();
  // 字体库（阅读页自己的字体要用）：开书时取一次；正在用的那两款先注册好，注册好了换一次排版。
  let fonts = sharedFonts;
  const fontsReady = (sharedFonts ? Promise.resolve(sharedFonts) : Promise.resolve(host.fonts?.()))
    .then(provider => { fonts = sharedFonts = provider || null; return fonts; }, error => { host.warn('reader fonts: provider', error); return null; });
  void fontsReady.then(provider => {
    if (!provider) return;
    const t = resolveReaderType(c(), meta()), keys = [t.bodyFont, t.quoteFont, t.headFont].filter(key => key && !fontLoaded(key));
    if (!keys.length) { if (ui.sheetOpen) repaint(); return; }
    void Promise.all(keys.map(key => loadReaderFont(key, provider))).then(done => { if (done.some(Boolean)) host.apply({ type: true }); if (ui.sheetOpen) repaint(); });
  });
  // 字体列表里还没注册的那几款，滚到看得见才取，取到了换上它自己的字。
  let fontSeen = null;
  function watchFontList() {
    fontSeen?.disconnect(); fontSeen = null;
    const list = body?.querySelector('.sd-reader-fontlist'), lazy = list ? [...list.querySelectorAll('[data-font]')] : [];
    if (!lazy.length || !fonts || typeof IntersectionObserver !== 'function') return;
    fontSeen = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const row = entry.target, key = row.dataset.font;
        fontSeen?.unobserve(row);
        void loadReaderFont(key, fonts).then(ok => { if (ok) { row.style.fontFamily = readerFontStack(key); delete row.dataset.font; } });
      }
    }, { root: list, rootMargin: '60px 0px' });
    for (const row of lazy) fontSeen.observe(row);
  }
  async function pickFont(id, key) {
    if (key && fonts && !await loadReaderFont(key, fonts)) { host.toast('这款字体没能载入。', 'warning'); return; }
    writeReaderType(c(), meta(), id, key);
    ui.fontOpen = '';
    commit();
  }

  // 跟随千幕的主题没有自己的颜色：从阅读层量出此刻的纸色与字色，配色页从这两色起改
  function shownColors() {
    const p = readerPaperOf(c(), meta()), probe = document.createElement('i'), out = {};
    probe.hidden = true; stage.appendChild(probe);
    const pics = readerLookOf(c(), meta())?.pics || {}, inks = { ...(pics.mine ? { mineInk: 'var(--rd-mine-own, var(--sd-text))' } : {}), ...(pics.friend ? { friendInk: 'var(--rd-friend-own, var(--sd-text))' } : {}) };
    for (const [key, css] of Object.entries({ ...SHOWN_VARS, ...inks })) { probe.style.color = css; out[key] = toHex(getComputedStyle(probe).color); }
    probe.remove();
    if (p) return { ...out, paper: p.paper, ink: p.ink };
    const portal = stage.closest('#sd-reader-portal') || stage, cs = getComputedStyle(stage);
    return { ...out, paper: toHex(getComputedStyle(portal).backgroundColor) || '#ffffff', ink: toHex(cs.color) || '#000000' };
  }
  const model = () => settingsModel(c(), meta(), { ui, info: host.info(), shown: ui.sheetOpen && (ui.sheetPage === 'color' || ui.sheetPage === 'theme') ? shownColors() : null, armed, fonts });

  function snapshot() {
    const t = resolveReaderType(c(), meta()), look = readerLookOf(c(), meta());
    return { type: JSON.stringify({ ...t, contentWidthRem: 0, writingMode: 0, padTop: 0, padBottom: 0, head: look?.head, css: look?.css, headInk: look?.headInk, plate: look?.plate }), layout: `${c().readerMode}|${t.writingMode}`, width: t.contentWidthRem, paper: `${currentThemeId(c(), meta())}|${JSON.stringify(readerStageVars(c(), meta()))}|${JSON.stringify([look?.bg, look?.plate?.key, look?.pics, look?.faces, look?.skin])}` };
  }
  function applyPaper() {
    const tone = readerPaperOf(c(), meta());
    if (tone) stage.dataset.paper = tone.id; else delete stage.dataset.paper;
    for (const name of ['--rd-paper', '--rd-ink', '--rd-pad-top', '--rd-pad-bottom', ...LOOK_VARS]) stage.style.removeProperty(name);
    for (const [name, value] of readerStageVars(c(), meta())) stage.style.setProperty(name, value);
    void applyBackground(); void applyPlate(); void applyPics(); applySkin();
  }
  // 背景图垫在正文下面；这台设备上没有这张图就只剩纸色
  async function applyBackground() {
    const bg = readerLookOf(c(), meta())?.bg;
    let url = '';
    try { url = await themeImageUrl(host.images, bg?.key || ''); } catch (error) { host.warn('reader theme image', error); }
    if (!stageRoot.isConnected || (readerLookOf(c(), meta())?.bg?.key || '') !== (bg?.key || '')) return;
    if (!url) { delete stage.dataset.bg; stage.style.removeProperty('--rd-bg'); stage.style.removeProperty('--rd-pic-bg'); return; }
    stage.style.setProperty('--rd-pic-bg', `url("${url}")`);
    stage.dataset.bg = bg.fit; stage.style.setProperty('--rd-bg-at', bg.at || 'center');
    stage.style.setProperty('--rd-bg', `url("${url}")`); stage.style.setProperty('--rd-bg-alpha', String(bg.opacity / 100)); stage.style.setProperty('--rd-bg-blur', `${bg.blur}px`);
  }
  // 章名底图：地址挂在阅读层上，正文的样式自己来取
  async function applyPlate() {
    const now = () => readerLookOf(c(), meta())?.plate?.key || '', key = now();
    let url = '';
    try { url = await themeImageUrl(host.images, key, 'plate'); } catch (error) { host.warn('reader theme image', error); }
    if (!stageRoot.isConnected || now() !== key) return;
    for (const name of ['--rd-plate', '--rd-pic-plate']) if (url) stage.style.setProperty(name, `url("${url}")`); else stage.style.removeProperty(name);
  }
  // 栏、气泡、头像框的图：地址挂在阅读层的 --rd-pic-* 上，有图的槽位在 data-pics 里列出名字
  async function applyPics() {
    const keys = () => Object.keys(PIC_SLOTS).map(slot => lookPicture(readerLookOf(c(), meta()), slot)?.key || ''), at = keys(), slots = Object.keys(PIC_SLOTS);
    const urls = await Promise.all(slots.map((slot, i) => themeImageUrl(host.images, at[i], slot).catch(error => { host.warn('reader theme image', error); return ''; })));
    if (!stageRoot.isConnected || keys().join() !== at.join()) return;
    const look = readerLookOf(c(), meta()), units = { slice: v => `${v}%`, pad: v => `${v / 10}em`, size: v => String(v / 100), alpha: v => String(v / 100) };
    for (const [i, slot] of slots.entries()) {
      if (urls[i]) stage.style.setProperty(`--rd-pic-${slot}`, `url("${urls[i]}")`); else stage.style.removeProperty(`--rd-pic-${slot}`);
      for (const name of Object.keys(PIC_SLOTS[slot])) if (urls[i]) stage.style.setProperty(`--rd-${slot}-${name}`, units[name](look.pics[slot][name])); else stage.style.removeProperty(`--rd-${slot}-${name}`);
    }
    stage.dataset.pics = slots.filter((_, i) => urls[i]).join(' ');
  }
  // 界面样式放在阅读层自己的一张 <style> 里；头像地址给样式画，不进消息的标记
  function applySkin() {
    const look = readerLookOf(c(), meta()), css = look?.skin ? sanitizeSkinCss(look.skin).css : '';
    let sheetEl = stage.querySelector(':scope > style.sd-reader-skin');
    if (!sheetEl && css) { sheetEl = document.createElement('style'); sheetEl.className = 'sd-reader-skin'; stage.append(sheetEl); }
    if (sheetEl && sheetEl.textContent !== css) sheetEl.textContent = css;
    stage.toggleAttribute('data-faces', !!look?.faces);
    const faces = look?.faces ? host.faces?.() || {} : {};
    for (const who of ['mine', 'friend']) if (faces[who]) stage.style.setProperty(`--rd-face-${who}`, `url("${String(faces[who]).replace(/["\\\n\r\f]/g, encodeURIComponent)}")`); else stage.style.removeProperty(`--rd-face-${who}`);
  }
  if (readerLookOf(c(), meta())) { void applyPics(); applySkin(); }
  if (readerLookOf(c(), meta())?.bg) void applyBackground();
  if (readerLookOf(c(), meta())?.plate) void applyPlate();
  function applyWidth(w) {
    const article = stageRoot.querySelector('.sd-reader-article'), bodyEl = stageRoot.querySelector('.sd-reader-body');
    if (article) article.style.maxWidth = `${w}rem`;
    if (bodyEl) bodyEl.style.setProperty('--sd-rd-px', `${host.widthToPad(w)}%`);   // 窄屏靠内边距生效；书视图量到尺寸变了自己落回锚点
  }
  // 把变了的那几样就地换上。换排版要把整章重排一遍，长章很慢：拖滑杆时上一次花得久（超过两帧），就等手停一下再排，数字照样跟手；松手立刻排。
  let applyTimer = 0, applyFrame = 0, applyCost = 33;   // 头一次还不知道快慢，先当慢的
  function flush() {
    clearTimeout(applyTimer); cancelAnimationFrame(applyFrame); applyTimer = applyFrame = 0;
    if (!stageRoot.isConnected) return;
    applyColors();
    const now = snapshot(), type = now.type !== last.type, layout = now.layout !== last.layout, t0 = performance.now();
    if (now.width !== last.width) applyWidth(now.width);
    if (type || layout) host.apply({ type, layout });
    if (type || layout) applyCost = performance.now() - t0;
    last = now;
  }
  function applyColors() { const { paper } = snapshot(); if (paper !== last.paper) { applyPaper(); last = { ...last, paper }; } }
  function flushSoon() {
    applyColors();
    if (applyCost > 32) { clearTimeout(applyTimer); applyTimer = setTimeout(flush, 140); }
    else if (!applyFrame) applyFrame = requestAnimationFrame(flush);
  }
  /** 设置改完：存、换上，再按需重画控件；live：还在拖。 */
  function commit({ paint = true, live = false } = {}) {
    host.save();
    if (live) flushSoon();
    else {   // 点选：颜色与按钮先画出来，下一帧再重排正文
      applyColors();
      clearTimeout(applyTimer); cancelAnimationFrame(applyFrame); applyFrame = 0;
      applyTimer = setTimeout(() => { applyFrame = requestAnimationFrame(() => { applyFrame = 0; applyTimer = setTimeout(flush, 0); }); }, 0);
    }
    if (paint) repaint();
  }

  // 展开着的那块色盘。拖动时只就地换色，不重画设置窗，手里的色盘不会被换掉
  let picker = null;
  function bindPicker(m) {
    picker?.dispose(); picker = null;
    const root = body.querySelector('[data-picker]');
    if (!root) return;
    const part = root.dataset.picker;
    const pick = (value, live) => {
      if (part.startsWith('rule:')) { patchRule(part.slice(5), { color: value }, { paint: false, live }); body.querySelector(`.sd-reader-swatch[data-v="${CSS.escape(part)}"]`)?.style.setProperty('--sw', value); return; }
      const look = LOOK_KEYS.has(part);
      if (look) setThemeLook(c(), meta(), part, value);
      const colors = look ? { [part]: value } : setThemeColor(c(), meta(), part, value, shownColors());
      if (!colors) return;
      for (const key of Object.keys(colors)) {
        body.querySelectorAll(`[data-hex="${key}"]`).forEach(el => { el.textContent = colors[key]; });
        body.querySelector(`.sd-reader-swatch[data-v="${key}"]`)?.style.setProperty('--sw', colors[key]);
      }
      commit({ paint: false, live });
      // 头一回挑这种颜色：松手后重画一次，露出「恢复跟随」
      if (!live && look && !body.querySelector(`[data-act="look-clear"][data-v="${part}"]`)) repaint();
    };
    picker = bindColorPicker(root, { value: part.startsWith('rule:') ? m.rules.find(rule => rule.id === part.slice(5))?.color || m.shown.accent : m.shown[part], onInput: value => pick(value, true), onChange: value => pick(value, false) });
  }

  // 重画抽屉与设置窗当前页；焦点与滚动位置照旧
  function repaint() {
    const m = model(), focusKey = document.activeElement?.closest?.('[data-k]')?.dataset.k;
    const within = el => el && document.activeElement && el.contains(document.activeElement);
    const refocus = within(quick) || within(sheet);
    if (quick) { quick.innerHTML = renderReaderQuick(m, host.esc); host.icons(quick); }
    if (sheet) {
      sheet.dataset.page = m.page;
      sheet.style.setProperty('--sheet-alpha', String(m.opacity));
      sheet.querySelectorAll('[data-act="page"]').forEach(b => { const on = b.dataset.v === m.page; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
      if (m.open) { const top = body.scrollTop; body.innerHTML = renderReaderSheetPage(m, host.esc); host.icons(body); body.scrollTop = top; watchFontList(); bindPicker(m); }
    }
    if (refocus && focusKey) stageRoot.querySelector(`[data-k="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  }

  /* ── 设置窗：开合、位置、拖动 ── */

  const phone = () => !!globalThis.matchMedia?.(PHONE).matches;
  function place() {
    if (!sheet || phone()) return;
    const s = normalizeReaderSheet(c().readerSheet), w = stage.clientWidth, h = stage.clientHeight;
    const width = Math.min(SHEET_W, w - 16);
    const x = s.x !== undefined ? Math.min(Math.max(8, s.x), Math.max(8, w - width - 8)) : Math.max(8, w - width - 24);
    const y = Math.min(Math.max(8, s.y ?? 64), Math.max(8, h - 160));
    sheet.style.setProperty('--sheet-x', `${x}px`); sheet.style.setProperty('--sheet-y', `${y}px`);
  }
  function open(page) {
    if (!sheet) return;
    if (PAGE_IDS.has(page)) ui.sheetPage = page;
    ui.sheetOpen = true;
    refreshReaderFontOptions();
    host.closeDrawer();
    sheet.hidden = false;
    place();
    repaint();
    sheet.querySelector('[data-act="page"].active')?.focus({ preventScroll: true });
  }
  function close() {
    if (!sheet || sheet.hidden) return;
    ui.sheetOpen = false; ui.fontOpen = ''; ui.colorOpen = ''; picker?.dispose(); picker = null; sheet.hidden = true; body.innerHTML = ''; fontSeen?.disconnect(); fontSeen = null;
    stageRoot.querySelector('.sd-reader-typo-btn')?.focus({ preventScroll: true });
  }
  if (sheet && ui.sheetOpen) { place(); repaint(); }   // 重建外壳（如换繁简）后设置窗照开着；配色页要量一次颜色
  // 漫画几行要漫画视图此刻的设置（宽屏与否、自动选的条漫）：外壳先于视图建好，绑上时画一次，视图报变化（qm-comic-state）时再画
  if (quick && host.info().comic) repaint();
  stageRoot.addEventListener('qm-comic-state', () => repaint());

  let drag = null;
  const head = sheet?.querySelector('.sd-reader-sheet-head');
  head?.addEventListener('pointerdown', e => {
    if (phone() || e.button !== 0 || e.target.closest('button, input')) return;
    const r = sheet.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, sr, w: r.width, h: r.height };
    head.setPointerCapture(e.pointerId);
    sheet.classList.add('is-dragging');
    e.preventDefault();
  });
  head?.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const x = Math.min(Math.max(0, e.clientX - drag.sr.left - drag.dx), drag.sr.width - drag.w);
    const y = Math.min(Math.max(0, e.clientY - drag.sr.top - drag.dy), drag.sr.height - 48);
    sheet.style.setProperty('--sheet-x', `${Math.round(x)}px`); sheet.style.setProperty('--sheet-y', `${Math.round(y)}px`);
  });
  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null; sheet.classList.remove('is-dragging');
    const x = parseFloat(sheet.style.getPropertyValue('--sheet-x')), y = parseFloat(sheet.style.getPropertyValue('--sheet-y'));
    c().readerSheet = { ...normalizeReaderSheet(c().readerSheet), x: Math.round(x), y: Math.round(y) };
    host.save();
  };
  head?.addEventListener('pointerup', endDrag);
  head?.addEventListener('pointercancel', endDrag);
  sheet?.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });

  /* ── 各控件 ── */

  const disarm = () => { clearTimeout(armTimer); armed = ''; };
  // 会抹掉东西的钮点两下才算：头一下变成「确认…」，4 秒内再点才做
  function arm(id) {
    if (armed === id) { disarm(); return true; }
    armed = id; clearTimeout(armTimer); armTimer = setTimeout(() => { armed = ''; repaint(); }, 4000); repaint();
    return false;
  }
  // 换掉、移除后没有别的主题还在用的图才删
  function dropImage(key) {
    if (key && !usedThemeImages(c()).has(key)) Promise.resolve(host.images.drop(key)).catch(error => host.warn('reader theme image: drop', error));
  }
  function newTheme(templateId) {
    const from = THEME_TEMPLATES.find(t => t.id === templateId);
    if (!(from ? addReaderTheme(c(), from) : createReaderTheme(c(), meta()))) { host.toast(`主题最多 ${THEME_LIMIT} 套。`, 'warning'); return; }
    ui.newOpen = false; commit();
  }
  async function pickBackground(file, slot = 'bg') {
    const blob = await prepareThemeImage(file, slotEdge(slot));
    if (!blob) { host.toast('这张图片读不出来，换一张试试。', 'warning'); return; }
    const key = await saveThemeImage(host.images, blob), old = lookPicture(readerLookOf(c(), meta()), slot);
    setThemePicture(c(), meta(), slot, { ...(slot === 'bg' ? { opacity: 35, blur: 0, fit: 'cover' } : {}), ...old, key });
    commit(); dropImage(old?.key);
  }
  async function exportTheme() {
    const theme = exportableTheme(c(), meta()), pictures = {};
    for (const slot of LOOK_IMAGES) { const key = lookPicture(theme.look, slot)?.key, blob = key ? await host.images.get(key) : null; if (blob) pictures[slot] = await blobToDataUrl(blob); }
    const text = themeFileText(theme, pictures);
    host.download(new Blob([text], { type: 'application/json' }), `千幕阅读主题-${theme.name.replace(/[\\/:*?"<>|]/g, '_')}.json`);
  }
  async function importTheme(file) {
    const parsed = file.size <= THEME_FILE_BYTES * 1.5 ? parseThemeFile(await file.text()) : null;
    if (!parsed) { host.toast('这不是千幕的阅读主题文件。', 'warning'); return; }
    const { theme, pictures } = parsed, keys = {};
    for (const [slot, url] of Object.entries(pictures)) { const blob = await prepareThemeImage(dataUrlToBlob(url), slotEdge(slot)); if (blob) keys[slot] = await saveThemeImage(host.images, blob); }
    if (!addReaderTheme(c(), { ...theme, look: attachLookPictures(theme.look, keys) })) { host.toast(`主题最多 ${THEME_LIMIT} 套。`, 'warning'); Object.values(keys).forEach(dropImage); return; }
    commit();
  }
  const run = (job, message) => { void job.catch(error => { host.warn('reader theme', error); host.toast(message, 'error'); }); };
  async function themeAction(act) {
    const cc = c(), m = meta(), theme = currentTheme(cc, m);
    if (act === 'reset') {
      if (!arm(theme.id)) return;
      resetBuiltinTheme(cc, m);
      commit(); lookImageKeys(theme.look).forEach(dropImage);
      return;
    }
    if (theme.builtin) return;
    if (act === 'rename') {
      const name = await host.prompt('主题改名', '主题名字', theme.name);
      if (name == null || !String(name).trim()) return;
      if (renameReaderTheme(c(), theme.id, name)) commit();
      return;
    }
    if (act === 'delete') {
      if (!arm(theme.id)) return;
      deleteReaderTheme(cc, theme.id);
      commit(); lookImageKeys(theme.look).forEach(dropImage);
    }
  }

  function changeRules(change, { paint = true, live = false } = {}) {
    const next = change(normalizeReaderRules(c().readerRules));
    c().readerRules = normalizeReaderRules(next);
    commit({ paint, live }); host.apply({ rules: true });
  }
  const patchRule = (id, patch, options) => changeRules(list => list.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)), options);
  function addRule(templateId) {
    const from = RULE_TEMPLATES.find(t => t.id === templateId), id = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    if (!from) return;
    ui.ruleNew = false; ui.ruleOpen = from.pattern === '' ? id : '';
    changeRules(list => [...list, { ...from, id, on: true }]);
    if (ui.ruleOpen) body.querySelector(`[data-act="rule-pattern"][data-id="${id}"]`)?.focus();
  }

  const inScope = el => !!el && ((quick && quick.contains(el)) || (sheet && sheet.contains(el)));

  function onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!inScope(el) || el.disabled) return;
    const act = el.dataset.act, cc = c(), m = meta(), v = el.dataset.v;
    if (act !== 'delete' && act !== 'reset') disarm();
    switch (act) {
      case 'theme': if (pickReaderTheme(cc, m, el.dataset.id)) commit(); break;
      case 'sheet': open(); break;
      case 'close': close(); break;
      case 'page': ui.sheetPage = v; ui.fontOpen = ''; ui.colorOpen = ''; ui.newOpen = false; ui.ruleNew = false; repaint(); body.scrollTop = 0; break;
      case 'preset': if (SPACING_PRESETS[v]) { writeReaderTypes(cc, m, SPACING_PRESETS[v]); commit(); } break;
      case 'mode': cc.readerMode = v === 'scroll' ? 'scroll' : 'paged'; commit(); break;
      case 'set': writeReaderType(cc, m, el.dataset.item, v); commit(); break;
      case 'notes': cc.showNotes = noteMode(v); host.save(); host.showNotes(cc.showNotes); repaint(); break;
      case 'zh': repaintAfter(host.zh(v || '')); break;
      case 'scope-def': setTypeScopeDefault(cc, v); commit(); break;
      case 'scope': setTypeScope(cc, el.dataset.item, v); commit(); break;
      case 'scope-list': ui.scopeOpen = !ui.scopeOpen; repaint(); break;
      case 'own': toggleThemeOwn(cc, m, el.dataset.item); commit(); break;
      case 'font-list': refreshReaderFontOptions(); ui.fontOpen = ui.fontOpen === el.dataset.item ? '' : el.dataset.item; repaint(); if (ui.fontOpen) body?.querySelector('.sd-reader-fontlist .active')?.scrollIntoView?.({ block: 'nearest' }); break;
      case 'font': void pickFont(el.dataset.item, v || ''); break;
      case 'rename': case 'delete': case 'reset': void themeAction(act); break;
      case 'new': ui.newOpen = !ui.newOpen; repaint(); break;
      case 'new-from': newTheme(v); break;
      case 'rule-new': ui.ruleNew = !ui.ruleNew; repaint(); break;
      case 'rule-add': addRule(v); break;
      case 'rule-open': ui.ruleOpen = ui.ruleOpen === el.dataset.id ? '' : el.dataset.id; repaint(); break;
      case 'rule-style': patchRule(el.dataset.id, { style: v }); break;
      case 'rule-delete': changeRules(list => list.filter(rule => rule.id !== el.dataset.id)); break;
      case 'theme-export': run(exportTheme(), '主题没能导出。'); break;
      case 'look-head': setThemeLook(cc, m, 'head', v); commit(); break;
      case 'look-clear': setThemeLook(cc, m, v, ''); ui.colorOpen = ''; commit(); break;
      case 'bg-fit': setThemeLook(cc, m, 'bg', { ...readerLookOf(cc, m)?.bg, fit: v }); commit(); break;
      case 'bg-at': setThemeLook(cc, m, 'bg', { ...readerLookOf(cc, m)?.bg, at: v }); commit(); break;
      case 'plate-clear': { const key = readerLookOf(cc, m)?.plate?.key; setThemeLook(cc, m, 'plate', ''); commit(); dropImage(key); break; }
      case 'bg-clear': { const key = readerLookOf(cc, m)?.bg?.key; setThemeLook(cc, m, 'bg', ''); commit(); dropImage(key); break; }
      case 'pic-clear': { const key = lookPicture(readerLookOf(cc, m), v)?.key; setThemePicture(cc, m, v, null); commit(); dropImage(key); break; }
      case 'css-open': ui[v === 'skin' ? 'skinOpen' : 'cssOpen'] = !el.parentElement.open; break;
      case 'color-open': ui.colorOpen = ui.colorOpen === v ? '' : v; repaint(); break;
      case 'color-reset': if (resetThemeColors(cc, m)) commit(); break;
      case 'comic': host.comic?.(el.dataset.key, v); repaint(); break;
      default: break;
    }
  }
  const repaintAfter = p => { Promise.resolve(p).then(() => { if (stageRoot.isConnected) repaint(); }, error => host.warn('reader settings', error)); };

  // 拖滑杆、取色时只就地改值（不重画，免得手里的控件被换掉）；松手（change）再整页重画
  function onInput(e) {
    const el = e.target;
    if (el.classList?.contains('qm-range')) paintRange(el);   // 外壳里的滑杆都在这里填色（进度、可读范围也算）
    if (!inScope(el)) return;
    const cc = c(), m = meta();
    if (el.dataset.item && el.type === 'range') {
      writeReaderType(cc, m, el.dataset.item, el.value);
      const v = resolveReaderType(cc, m)[el.dataset.item];
      stageRoot.querySelectorAll(`[data-val="${el.dataset.item}"]`).forEach(b => { b.textContent = typeValueText(typeItem(el.dataset.item), v); });
      stageRoot.querySelectorAll(`input[data-item="${el.dataset.item}"]`).forEach(i => { if (i !== el) { i.value = String(typeRange(typeItem(el.dataset.item), v).value); paintRange(i); } });
      commit({ paint: false, live: true });
    } else if (el.dataset.act === 'look-range') {
      const key = el.dataset.key, value = Number(el.value);
      if (['radius', 'barClear', 'iconSize'].includes(key)) setThemeLook(cc, m, key, value);
      else { const [slot, name] = key.includes('.') ? key.split('.') : [key === 'slice' || key === 'pad' ? 'plate' : 'bg', key]; setThemePicture(cc, m, slot, { ...lookPicture(readerLookOf(cc, m), slot), [name]: value }); }
      body.querySelector(`[data-look-val="${key}"]`).textContent = String(value);
      commit({ paint: false, live: true });
    } else if (el.dataset.act === 'comic-range') {
      host.comic?.(el.dataset.key, el.value);
      stageRoot.querySelectorAll(`[data-comic-val="${el.dataset.key}"]`).forEach(b => { b.textContent = el.value; });
    } else if (el.dataset.act === 'opacity') {
      const opacity = Math.max(0.4, Math.min(1, Number(el.value) / 100));
      cc.readerSheet = { ...normalizeReaderSheet(cc.readerSheet), opacity };
      sheet?.style.setProperty('--sheet-alpha', String(opacity));
      stageRoot.querySelectorAll('[data-val="opacity"]').forEach(b => { b.textContent = String(Math.round(opacity * 100)); });
      host.save();
    }
  }
  function onChange(e) {
    const el = e.target;
    if (!inScope(el)) return;
    const cc = c(), m = meta();
    if (el.type === 'file') {
      const file = el.files?.[0]; el.value = '';
      if (file && el.dataset.act === 'bg-file') run(pickBackground(file), '图片没能存下。');
      else if (file && el.dataset.act === 'plate-file') run(pickBackground(file, 'plate'), '图片没能存下。');
      else if (file && el.dataset.act === 'pic-file') run(pickBackground(file, el.dataset.slot), '图片没能存下。');
      else if (file && el.dataset.act === 'theme-file') run(importTheme(file), '主题没能导入。');
    } else if (el.dataset.act === 'rule-on') patchRule(el.dataset.id, { on: el.checked }, { paint: false });
    else if (el.dataset.act === 'rule-name') patchRule(el.dataset.id, { name: el.value });
    else if (el.dataset.act === 'rule-pattern') {
      patchRule(el.dataset.id, { pattern: el.value });
      const rule = normalizeReaderRules(cc.readerRules).find(item => item.id === el.dataset.id);
      if (rule && ruleError(rule)) host.toast('这条正则写得不对，先不会高亮。', 'warning');
    } else if (el.dataset.act === 'look-css') { setThemeLook(cc, m, 'css', el.value); commit({ paint: false }); }
    else if (el.dataset.act === 'look-skin') {
      setThemeLook(cc, m, 'skin', el.value); commit({ paint: false });
      const { dropped } = sanitizeSkinCss(el.value);
      if (dropped) host.toast(`界面样式里有 ${dropped} 处没有用上。`, 'warning');
    } else if (el.dataset.act === 'look-faces') { setThemeLook(cc, m, 'faces', el.checked || ''); commit(); }
    else if (el.type === 'checkbox' && el.dataset.item) { writeReaderType(cc, m, el.dataset.item, el.checked); commit(); }
    else if (el.dataset.act === 'comic-check') { host.comic?.(el.dataset.key, el.checked); repaint(); }
    else if (el.dataset.act === 'comic-range') repaint();
    else if (el.type === 'range' && (el.dataset.item || el.dataset.act === 'opacity')) { flush(); repaint(); }
  }
  stageRoot.addEventListener('click', onClick);
  stageRoot.addEventListener('input', onInput);
  stageRoot.addEventListener('change', onChange);

  return { open, close, refresh: repaint, isOpen: () => !!ui.sheetOpen };
}
