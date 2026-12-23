// 阅读设置（R3）：设置抽屉的快捷几行与设置窗（主题／配色／排版／字体）的交互。
// 数据在 qianmu-reader-theme.js（主题、生效范围、取值写值、复制粘贴）；标记在 -settings-view.js。
// 改排版只经 host.apply 让书视图换覆盖层（setTypography）或排法（setLayout），按页首那个字落回，不重画外壳与正文；
// 配色、页宽在这里就地改阅读层的变量。
//
// host：{
//   coread()            settings.coread
//   book()              这本书的书目条目（coread.books 里那一条）
//   ui                  会话里的界面状态（readerView）：sheetOpen、sheetPage、scopeOpen
//   info()              { comic, comicView（漫画视图此刻的设置）, styled }
//   save()              存设置
//   apply({ type, layout })   书视图换排版／排法
//   zh(mode)、showNotes(on)、closeDrawer()、prompt(title, label, value)、toast(text, level)
//   comic(key, value)   漫画几行（写回这本书的 comicView，漫画视图按它重排）
//   icons(root)、esc(s)、widthToPad(rem)、warn(message, error)
// }

import {
  readerThemeList, currentTheme, currentThemeId, readerPaperOf, resolveReaderType, typeSource, normalizeTypeScope,
  writeReaderType, writeReaderTypes, restoreReaderTypeDefaults, setTypeScopeDefault, setTypeScope, toggleThemeOwn,
  pickReaderTheme, setThemeColor, resetThemeColors, createReaderTheme, renameReaderTheme, deleteReaderTheme,
  readerTypeText, parseReaderTypeText, spacingPresetOf, SPACING_PRESETS, TYPE_ITEMS, THEME_LIMIT, READER_PAPERS, typeItem,
} from './qianmu-reader-theme.js';
import { renderReaderQuick, renderReaderSheet, renderReaderSheetPage, SHEET_PAGES } from './qianmu-reader-settings-view.js';
import { guardTouchRanges } from '../../qianmu-touch-range.js';
import { readerFontStack, readerFontOptions, refreshReaderFontOptions, loadReaderFont, fontLoaded } from './qianmu-reader-fonts.js';

const PAGE_IDS = new Set(SHEET_PAGES.map(([id]) => id));
// 字体库的字体来源：整个页面共用一份（每次重建外壳都会重新绑定，不每次另取一份）。
let sharedFonts = null;
const SHEET_W = 360, PHONE = '(max-width: 640px)';
/** 设置窗的位置与不透明度（coread.readerSheet，很小）：{ opacity, x?, y? }，拖过才有位置。 */
export function normalizeReaderSheet(value) {
  const o = Number(value?.opacity), x = Number(value?.x), y = Number(value?.y);
  const out = { opacity: value?.opacity != null && Number.isFinite(o) ? Math.max(0.4, Math.min(1, Math.round(o * 20) / 20)) : 1 };
  if (value?.x != null && value?.y != null && Number.isFinite(x) && Number.isFinite(y)) { out.x = Math.max(0, Math.round(x)); out.y = Math.max(0, Math.round(y)); }
  return out;
}

const toHex = color => {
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
    readerMode: c.readerMode === 'scroll' ? 'scroll' : 'paged', zhConvert: c.zhConvert || '', showNotes: !!c.showNotes,
    open: !!ui.sheetOpen, page: PAGE_IDS.has(ui.sheetPage) ? ui.sheetPage : 'type', scopeOpen: !!ui.scopeOpen,
    opacity: sheet.opacity, pos: { x: sheet.x ?? 0, y: sheet.y ?? 64 },
    shown: shown || { paper: theme.paper || '#ffffff', ink: theme.ink || '#000000' },
    fontOptions: ui.sheetOpen && ui.sheetPage === 'color' ? readerFontOptions(fonts) : null, fontStack: readerFontStack, fontOpen: ui.fontOpen || '',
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
    const t = resolveReaderType(c(), meta()), keys = [t.bodyFont, t.quoteFont].filter(key => key && !fontLoaded(key));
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
    const p = readerPaperOf(c(), meta());
    if (p) return { paper: p.paper, ink: p.ink };
    const portal = stage.closest('#sd-reader-portal') || stage, cs = getComputedStyle(stage);
    return { paper: toHex(getComputedStyle(portal).backgroundColor) || '#ffffff', ink: toHex(cs.color) || '#000000' };
  }
  const model = () => settingsModel(c(), meta(), { ui, info: host.info(), shown: ui.sheetOpen && ui.sheetPage === 'color' ? shownColors() : null, armed, fonts });

  function snapshot() {
    const t = resolveReaderType(c(), meta());
    return { type: JSON.stringify({ ...t, contentWidthRem: 0, writingMode: 0 }), layout: `${c().readerMode}|${t.writingMode}`, width: t.contentWidthRem, paper: `${currentThemeId(c(), meta())}|${readerPaperOf(c(), meta())?.paper || ''}|${readerPaperOf(c(), meta())?.ink || ''}` };
  }
  function applyPaper() {
    const tone = readerPaperOf(c(), meta());
    if (tone) { stage.dataset.paper = tone.id; stage.style.setProperty('--rd-paper', tone.paper); stage.style.setProperty('--rd-ink', tone.ink); }
    else { delete stage.dataset.paper; stage.style.removeProperty('--rd-paper'); stage.style.removeProperty('--rd-ink'); }
  }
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
      if (m.open) { const top = body.scrollTop; body.innerHTML = renderReaderSheetPage(m, host.esc); host.icons(body); body.scrollTop = top; watchFontList(); }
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
    ui.sheetOpen = false; ui.fontOpen = ''; sheet.hidden = true; body.innerHTML = ''; fontSeen?.disconnect(); fontSeen = null;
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
  async function themeAction(act) {
    const cc = c(), m = meta(), theme = currentTheme(cc, m);
    if (act === 'new') {
      if (!createReaderTheme(cc, m)) { host.toast(`主题最多 ${THEME_LIMIT} 套。`, 'warning'); return; }
      commit();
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
      if (armed !== theme.id) { armed = theme.id; clearTimeout(armTimer); armTimer = setTimeout(() => { armed = ''; repaint(); }, 4000); repaint(); return; }
      disarm();
      deleteReaderTheme(cc, theme.id);
      commit();
    }
  }

  async function copyType() {
    const text = readerTypeText(c(), meta());
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
    } catch (error) {
      host.warn('reader typeset copy: clipboard', error);
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand?.('copy'); ta.remove();
      if (!ok) { host.toast('复制失败，请检查浏览器剪贴板权限。', 'error'); return; }
    }
    host.toast('已复制排版。', 'success');
  }
  async function pasteType() {
    let text = '';
    try {
      if (!navigator.clipboard?.readText) throw new Error('clipboard unavailable');
      text = await navigator.clipboard.readText();
    } catch (error) {
      host.warn('reader typeset paste: clipboard', error);
      text = await host.prompt('粘贴排版', '把复制的排版文字粘贴到这里', '');
      if (text == null) return;
    }
    const values = parseReaderTypeText(text);
    if (!values) { host.toast('剪贴板里不是千幕排版。', 'warning'); return; }
    writeReaderTypes(c(), meta(), values);
    commit();
    host.toast('已粘贴排版。', 'success');
  }

  const inScope = el => !!el && ((quick && quick.contains(el)) || (sheet && sheet.contains(el)));
  const valueLabel = (id, v) => { const item = typeItem(id); return item?.step < 1 ? Number(v).toFixed(String(item.step).split('.')[1].length) : String(v); };

  function onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!inScope(el) || el.disabled) return;
    const act = el.dataset.act, cc = c(), m = meta(), v = el.dataset.v;
    if (act !== 'delete') disarm();
    switch (act) {
      case 'theme': if (pickReaderTheme(cc, m, el.dataset.id)) commit(); break;
      case 'sheet': open(); break;
      case 'close': close(); break;
      case 'page': ui.sheetPage = v; ui.fontOpen = ''; repaint(); break;
      case 'preset': if (SPACING_PRESETS[v]) { writeReaderTypes(cc, m, SPACING_PRESETS[v]); commit(); } break;
      case 'mode': cc.readerMode = v === 'scroll' ? 'scroll' : 'paged'; commit(); break;
      case 'set': writeReaderType(cc, m, el.dataset.item, v); commit(); break;
      case 'zh': repaintAfter(host.zh(v || '')); break;
      case 'scope-def': setTypeScopeDefault(cc, v); commit(); break;
      case 'scope': setTypeScope(cc, el.dataset.item, v); commit(); break;
      case 'scope-list': ui.scopeOpen = !ui.scopeOpen; repaint(); break;
      case 'own': toggleThemeOwn(cc, m, el.dataset.item); commit(); break;
      case 'font-list': refreshReaderFontOptions(); ui.fontOpen = ui.fontOpen === el.dataset.item ? '' : el.dataset.item; repaint(); if (ui.fontOpen) body?.querySelector('.sd-reader-fontlist .active')?.scrollIntoView?.({ block: 'nearest' }); break;
      case 'font': void pickFont(el.dataset.item, v || ''); break;
      case 'new': case 'rename': case 'delete': void themeAction(act); break;
      case 'color-reset': if (resetThemeColors(cc, m)) commit(); break;
      case 'copy': void copyType(); break;
      case 'paste': void pasteType(); break;
      case 'restore': restoreReaderTypeDefaults(cc, m); commit(); break;
      case 'comic': host.comic?.(el.dataset.key, v); repaint(); break;
      default: break;
    }
  }
  const repaintAfter = p => { Promise.resolve(p).then(() => { if (stageRoot.isConnected) repaint(); }, error => host.warn('reader settings', error)); };

  // 拖滑杆、取色时只就地改值（不重画，免得手里的控件被换掉）；松手（change）再整页重画
  function onInput(e) {
    const el = e.target;
    if (!inScope(el)) return;
    const cc = c(), m = meta();
    if (el.dataset.item && el.type === 'range') {
      writeReaderType(cc, m, el.dataset.item, el.value);
      const v = resolveReaderType(cc, m)[el.dataset.item];
      stageRoot.querySelectorAll(`[data-val="${el.dataset.item}"]`).forEach(b => { b.textContent = valueLabel(el.dataset.item, v); });
      stageRoot.querySelectorAll(`input[data-item="${el.dataset.item}"]`).forEach(i => { if (i !== el) i.value = String(v); });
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
    } else if (el.dataset.act === 'color') {
      const colors = setThemeColor(cc, m, el.dataset.part, el.value, shownColors());
      if (!colors) return;
      for (const part of ['paper', 'ink']) {
        stageRoot.querySelectorAll(`input[data-act="color"][data-part="${part}"]`).forEach(i => { if (i !== el) i.value = colors[part]; });
        stageRoot.querySelectorAll(`[data-hex="${part}"]`).forEach(b => { b.textContent = colors[part]; });
        stageRoot.querySelectorAll(`input[data-part="${part}"]`).forEach(i => i.closest('.sd-reader-swatch')?.style.setProperty('--sw', colors[part]));
      }
      commit({ paint: false, live: true });
    }
  }
  function onChange(e) {
    const el = e.target;
    if (!inScope(el)) return;
    const cc = c(), m = meta();
    if (el.type === 'checkbox' && el.dataset.item) { writeReaderType(cc, m, el.dataset.item, el.checked); commit(); }
    else if (el.dataset.act === 'comic-check') { host.comic?.(el.dataset.key, el.checked); repaint(); }
    else if (el.dataset.act === 'comic-range') repaint();
    else if (el.dataset.act === 'notes') { cc.showNotes = el.checked; host.save(); host.showNotes(cc.showNotes); }
    else if (el.type === 'range' || el.dataset.act === 'color') { flush(); repaint(); }
  }
  stageRoot.addEventListener('click', onClick);
  stageRoot.addEventListener('input', onInput);
  stageRoot.addEventListener('change', onChange);

  return { open, close, refresh: repaint, isOpen: () => !!ui.sheetOpen };
}
