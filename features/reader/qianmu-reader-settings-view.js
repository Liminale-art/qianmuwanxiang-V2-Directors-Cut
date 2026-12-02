// 阅读设置的标记（R3）：底栏「设置」抽屉里的快捷几行，与单独的设置窗「主题／配色与字体／排版」三页（2026-12-02 配色与字体并成一页）。
// 纯函数：m 由 qianmu-reader-settings.js 的 settingsModel() 算好，esc 是转义函数。控件靠 data-act／data-item 认，事件在那边委托。

import { TYPE_ITEMS, SPACING_PRESETS } from './qianmu-reader-theme.js';
import { renderComicQuick } from './qianmu-reader-comic-book.js';

export const SHEET_PAGES = [['theme', '主题'], ['color', '配色与字体'], ['type', '排版']];
const READER_MODES = [['paged', '分页'], ['scroll', '滚动']];
const ZH_OPTS = [['', '原书'], ['t2s', '简体'], ['s2t', '繁体']];
const SPACING_NAMES = { compact: '紧凑', normal: '适中', loose: '宽松' };
const SCOPE_OPTS = [['', '默认'], ['global', '全局'], ['theme', '主题']];
const icon = (fa, extra = '') => `<i class="fa-solid ${fa}"${extra}></i>`;
const pressed = on => ` aria-pressed="${on ? 'true' : 'false'}"`;

/** 一张主题卡：纸色上写一个「文」字；跟随千幕（没改过颜色）写「幕」。 */
function themeCard(t, m, esc) {
  const on = t.id === m.themeId;
  const style = t.paper ? ` style="--tc-paper:${t.paper};--tc-ink:${t.ink}"` : '';
  return `<button type="button" class="sd-reader-tcard${on ? ' active' : ''}${t.paper ? '' : ' is-follow'}" data-act="theme" data-id="${esc(t.id)}" data-k="t-${esc(t.id)}"${pressed(on)} title="${esc(t.name)}"${style}><span class="sd-reader-tcard-face">${t.paper ? '文' : '幕'}</span><small>${esc(t.name)}</small></button>`;
}

const seg = (opts, current, attrs, disabled = false) => `<div class="sd-reader-preset-seg">${opts.map(([v, label]) => {
  const on = String(v) === String(current);
  return `<button type="button" ${attrs(v)} class="${on ? 'active' : ''}"${pressed(on)}${disabled ? ' disabled' : ''}>${label}</button>`;
}).join('')}</div>`;

const fmt = (item, v) => (item.step < 1 ? Number(v).toFixed(String(item.step).split('.')[1].length) : String(v));
// 来自主题的项在名字后面带个小记号：主题上的值是一个点，主题自带的是一把锁
const srcMark = src => (src === 'locked' ? `<span class="sd-reader-src is-locked" title="主题自带">${icon('fa-lock', ' data-qm-icon="qm-regular-lock-keyhole"')}</span>` : src === 'theme' ? '<span class="sd-reader-src is-theme" title="跟随主题"></span>' : '');

function itemRow(item, m, esc, { label = item.label, disabled = false } = {}) {
  const v = m.type[item.id], mark = srcMark(m.sources[item.id]);
  if (item.kind === 'range') {
    return `<div class="sd-reader-typo-row"><span>${esc(label)}${mark}</span><input type="range" data-item="${item.id}" data-k="r-${item.id}" min="${item.min}" max="${item.max}" step="${item.step}" value="${v}" aria-label="${esc(label)}"><b data-val="${item.id}">${fmt(item, v)}</b></div>`;
  }
  if (item.kind === 'bool') {
    return `<div class="sd-reader-typo-row sd-reader-typo-checks"><label><input type="checkbox" data-item="${item.id}" data-k="c-${item.id}"${v ? ' checked' : ''}> <span>${esc(label)}</span></label>${mark}</div>`;
  }
  return `<div class="sd-reader-typo-row"><span>${esc(label)}${mark}</span>${seg(item.opts.map(([x, l]) => [x, esc(l)]), v, x => `data-act="set" data-item="${item.id}" data-v="${esc(String(x))}" data-k="s-${item.id}-${esc(String(x))}"`, disabled)}</div>`;
}

/** 设置抽屉：主题卡一排、字号、间距、翻页、「更多设置」；漫画是主题卡与漫画几行（-comic-book.js）。 */
export function renderReaderQuick(m, esc) {
  const cards = `<div class="sd-reader-tcards">${m.themes.map(t => themeCard(t, m, esc)).join('')}</div>`;
  if (m.comic) return `${cards}${renderComicQuick(m.comicView)}`;
  const font = TYPE_ITEMS.find(i => i.id === 'fontSizePx');
  return `${cards}
    ${itemRow(font, m, esc)}
    <div class="sd-reader-typo-row sd-reader-preset-row"><span>间距</span>${seg(Object.keys(SPACING_PRESETS).map(k => [k, SPACING_NAMES[k]]), m.preset, k => `data-act="preset" data-v="${k}" data-k="p-${k}"`)}</div>
    <div class="sd-reader-typo-row"><span>翻页</span>${seg(READER_MODES, m.readerMode, v => `data-act="mode" data-v="${v}" data-k="q-mode-${v}"`)}</div>
    <div class="sd-reader-quick-foot"><button type="button" class="sd-reader-quick-btn" data-act="sheet" data-k="q-more">${icon('fa-sliders')}<span>更多设置</span>${icon('fa-chevron-right', ' aria-hidden="true"')}</button></div>`;
}

function themePage(m, esc) {
  const t = m.theme, armed = m.armed === t.id;
  return `<div class="sd-reader-tgrid">${m.themes.map(x => themeCard(x, m, esc)).join('')}</div>
    <div class="sd-reader-sheet-tools">
      <button type="button" class="sd-reader-tool" data-act="new" data-k="t-new"${m.themes.length - m.builtinCount >= m.limit ? ' disabled' : ''}>${icon('fa-plus')}<span>新建</span></button>
      <button type="button" class="sd-reader-tool" data-act="rename" data-k="t-rename"${t.builtin ? ' disabled' : ''}>${icon('fa-pen')}<span>改名</span></button>
      <button type="button" class="sd-reader-tool${armed ? ' is-armed' : ''}" data-act="delete" data-k="t-delete"${t.builtin ? ' disabled' : ''}>${icon('fa-trash')}<span>${armed ? '确认删除' : '删除'}</span></button>
    </div>`;
}

function colorPage(m, esc) {
  const row = (part, label) => `<div class="sd-reader-typo-row sd-reader-color-row"><span>${label}</span><label class="sd-reader-swatch" style="--sw:${m.shown[part]}"><input type="color" data-act="color" data-part="${part}" data-k="k-${part}" value="${m.shown[part]}" aria-label="${label}"></label><code data-hex="${part}">${m.shown[part]}</code></div>`;
  const reset = m.theme.builtin && m.theme.tweaked ? `<button type="button" class="sd-reader-preset-custom" data-act="color-reset" data-k="k-reset" title="恢复原色" aria-label="恢复原色">${icon('fa-rotate-left')}</button>` : '';
  return `<section class="sd-reader-sheet-group"><div class="sd-reader-group-head"><h4>配色 · ${esc(m.theme.name)}</h4>${reset}</div>${row('paper', '纸色')}${row('ink', '字色')}</section>
    <section class="sd-reader-sheet-group"><div class="sd-reader-group-head"><h4>字体</h4></div>${fontRow(m, esc, 'bodyFont')}${fontRow(m, esc, 'quoteFont')}</section>`;
}

// 字体一行：名字＋当前那款（用它自己的字写）；点开在下面列出全部字体，每款用自己的字写出来（字体库的滚到看得见才取）。
function fontRow(m, esc, id) {
  const item = TYPE_ITEMS.find(i => i.id === id), value = m.type[id] || '', open = m.fontOpen === id;
  const options = m.fontOptions || [['', '跟随千幕']];
  const name = (options.find(([key]) => key === value) || ['', value ? value : '跟随千幕'])[1];
  const face = key => { const stack = m.fontStack?.(key) || ''; return stack ? ` style="font-family:${esc(stack)}"` : key ? ` data-font="${esc(key)}"` : ''; };
  const list = open ? `<div class="sd-reader-fontlist" role="listbox" aria-label="${esc(item.label)}字体">${options.map(([key, label]) => `<button type="button" role="option" class="sd-reader-font-opt${key === value ? ' active' : ''}" aria-selected="${key === value}" data-act="font" data-item="${id}" data-v="${esc(key)}" data-k="f-${id}-${esc(key || 'follow')}" data-font-sample${face(key)}>${esc(label)}</button>`).join('')}</div>` : '';
  return `<div class="sd-reader-typo-row sd-reader-font-row"><span>${esc(item.label)}${srcMark(m.sources[id])}</span><button type="button" class="sd-reader-font-pick${open ? ' active' : ''}" data-act="font-list" data-item="${id}" data-k="fp-${id}" aria-expanded="${open}" data-font-sample${face(value)}>${esc(name)}</button></div>${list}`;
}

function scopeBlock(m, esc) {
  const head = `<div class="sd-reader-typo-row sd-reader-scope-row"><span>排版生效范围</span>${seg([['global', '跟随全局'], ['theme', '跟随主题']], m.scope.def, v => `data-act="scope-def" data-v="${v}" data-k="sd-${v}"`)}<button type="button" class="sd-reader-preset-custom${m.scopeOpen ? ' active' : ''}" data-act="scope-list" data-k="sd-list" aria-expanded="${m.scopeOpen}" title="逐项">${icon('fa-list-ul')}</button></div>`;
  if (!m.scopeOpen) return head;
  const rows = TYPE_ITEMS.map(item => {
    const locked = m.own.includes(item.id), pick = m.scope.items[item.id] || '';
    return `<div class="sd-reader-scope-item${locked ? ' is-locked' : ''}"><span>${esc(item.text || item.label)}</span>${seg(SCOPE_OPTS, locked ? 'theme' : pick, v => `data-act="scope" data-item="${item.id}" data-v="${v}" data-k="si-${item.id}-${v}"`, locked)}<button type="button" class="sd-reader-lock${locked ? ' active' : ''}" data-act="own" data-item="${item.id}" data-k="so-${item.id}"${pressed(locked)} title="主题自带">${icon('fa-lock', ' data-qm-icon="qm-regular-lock-keyhole"')}</button></div>`;
  }).join('');
  return `${head}<div class="sd-reader-scope-list">${rows}</div>`;
}

function typePage(m, esc) {
  const items = group => TYPE_ITEMS.filter(i => i.group === group);
  const scroll = m.readerMode === 'scroll';
  const body = items('body').filter(i => i.id !== 'justify').map(i => itemRow(i, m, esc, { disabled: i.id === 'writingMode' && scroll })).join('');
  // 两端对齐放在「正文」小标题右边（用户 2026-12-02）
  const justify = `<label class="sd-reader-group-check"><input type="checkbox" data-item="justify" data-k="c-justify"${m.type.justify ? ' checked' : ''}> <span>两端对齐</span>${srcMark(m.sources.justify)}</label>`;
  const head = items('head').map(i => itemRow(i, m, esc)).join('');
  const page = items('page').map(i => itemRow(i, m, esc)).join('')
    + `<div class="sd-reader-typo-row"><span>翻页</span>${seg(READER_MODES, m.readerMode, v => `data-act="mode" data-v="${v}" data-k="s-mode-${v}"`)}</div>`;
  const other = (m.styled ? `<div class="sd-reader-typo-row sd-reader-typo-checks"><label><input type="checkbox" data-act="notes" data-k="o-notes"${m.showNotes ? ' checked' : ''}> <span>章末注释</span></label></div>` : '')
    + `<div class="sd-reader-typo-row"><span>繁简</span>${seg(ZH_OPTS, m.zhConvert, v => `data-act="zh" data-v="${v}" data-k="o-zh-${v || 'none'}"`)}</div>`
    + `<div class="sd-reader-typo-row sd-reader-opacity-row"><span>窗口</span><input type="range" data-act="opacity" data-k="o-alpha" min="40" max="100" step="5" value="${Math.round(m.opacity * 100)}" aria-label="窗口不透明度"><b data-val="opacity">${Math.round(m.opacity * 100)}</b></div>`;
  const section = (id, title, html, extra = '') => `<section class="sd-reader-sheet-group" data-group="${id}"><div class="sd-reader-group-head"><h4>${title}</h4>${extra}</div>${html}</section>`;
  return `${scopeBlock(m, esc)}
    ${section('body', '正文', body, justify)}${section('head', '标题', head)}${section('page', '页面', page)}${section('other', '其他', other)}
    <div class="sd-reader-sheet-tools">
      <button type="button" class="sd-reader-tool" data-act="copy" data-k="x-copy">${icon('fa-copy')}<span>复制排版</span></button>
      <button type="button" class="sd-reader-tool" data-act="paste" data-k="x-paste">${icon('fa-file-import')}<span>粘贴排版</span></button>
      <button type="button" class="sd-reader-tool" data-act="restore" data-k="x-restore">${icon('fa-rotate-left')}<span>恢复默认</span></button>
    </div>`;
}

const PAGES = { theme: themePage, color: colorPage, type: typePage };
export const renderReaderSheetPage = (m, esc) => (PAGES[m.page] || typePage)(m, esc);

/** 设置窗（电脑上浮在正文上、可拖动；手机上是底部升起的一块）。open：打开在哪一页；空＝收着。 */
export function renderReaderSheet(m, esc) {
  const open = !!m.open;
  return `<section class="sd-reader-sheet" role="dialog" aria-label="阅读设置" data-page="${m.page}"${open ? '' : ' hidden'} style="--sheet-x:${m.pos.x}px;--sheet-y:${m.pos.y}px;--sheet-alpha:${m.opacity}">
      <header class="sd-reader-sheet-head">
        <span class="sd-reader-sheet-grip" aria-hidden="true">${icon('fa-grip-lines')}</span>
        <div class="sd-reader-sheet-tabs" role="tablist">${SHEET_PAGES.map(([id, label]) => `<button type="button" role="tab" data-act="page" data-v="${id}" data-k="pg-${id}" aria-selected="${id === m.page}" class="${id === m.page ? 'active' : ''}">${label}</button>`).join('')}</div>
        <button type="button" class="sd-reader-sheet-close" data-act="close" data-k="close" title="关闭" aria-label="关闭">${icon('fa-xmark')}</button>
      </header>
      <div class="sd-reader-sheet-body">${open ? renderReaderSheetPage(m, esc) : ''}</div>
    </section>`;
}
