// 阅读设置的标记（R3）：底栏「设置」抽屉里的快捷几行，与单独的设置窗「主题／配色与字体／排版」三页（2026-12-02 配色与字体并成一页）。
// 纯函数：m 由 qianmu-reader-settings.js 的 settingsModel() 算好，esc 是转义函数。控件靠 data-act／data-item 认，事件在那边委托。

import { TYPE_ITEMS, SPACING_PRESETS, typeRange, typeValueText } from './qianmu-reader-theme.js';
import { LOOK_COLORS, HEAD_STYLES, BG_FITS, BG_SPOTS, THEME_TEMPLATES, RADIUS_DEFAULT, PIC_SLOTS, ICON_SLOTS } from './qianmu-reader-theme-look.js';
import { SKIN_PARTS } from './qianmu-reader-skin.js';
import { RULE_STYLES, RULE_TEMPLATES, RULE_LIMIT, RULE_PIC, ruleError } from './qianmu-reader-rules.js';
import { COLOR_PICKER_INNER } from '../appearance/qianmu-color-picker.js';
import { rangeFill } from '../../qianmu-touch-range.js';
import { renderComicQuick } from './qianmu-reader-comic-book.js';

export const SHEET_PAGES = [['theme', '主题'], ['color', '配色与字体'], ['type', '排版']];
const READER_MODES = [['paged', '分页'], ['scroll', '滚动']];
const NOTE_OPTS = [['', '弹窗'], ['end', '章末'], ['page', '页底']];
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

// 来自主题的项在名字后面带个小记号：主题上的值是一个点，主题自带的是一把锁
const srcMark = src => (src === 'locked' ? `<span class="sd-reader-src is-locked" title="主题自带">${icon('fa-lock', ' data-qm-icon="qm-regular-lock-keyhole"')}</span>` : src === 'theme' ? '<span class="sd-reader-src is-theme" title="跟随主题"></span>' : '');

function itemRow(item, m, esc, { label = item.label, disabled = false } = {}) {
  const v = m.type[item.id], mark = srcMark(m.sources[item.id]);
  if (item.kind === 'range') {
    const r = typeRange(item, v);
    return `<div class="sd-reader-typo-row"><span>${esc(label)}${mark}</span><input type="range" class="qm-range" style="--fill-pct:${rangeFill(r.min, r.max, r.value)}" data-item="${item.id}" data-k="r-${item.id}" min="${r.min}" max="${r.max}" step="${r.step}" value="${r.value}" aria-label="${esc(label)}" aria-valuetext="${typeValueText(item, v)}"><b data-val="${item.id}">${typeValueText(item, v)}</b></div>`;
  }
  if (item.kind === 'bool') {
    return `<div class="sd-reader-typo-row sd-reader-typo-checks"><label><input type="checkbox" data-item="${item.id}" data-k="c-${item.id}"${v ? ' checked' : ''}> <span>${esc(label)}</span></label>${mark}</div>`;
  }
  // 排版方向只留按钮，不写名字；来自主题的记号照样放在前面
  return `<div class="sd-reader-typo-row">${item.bare ? mark : `<span>${esc(label)}${mark}</span>`}${seg(item.opts.map(([x, l]) => [x, esc(l)]), v, x => `data-act="set" data-item="${item.id}" data-v="${esc(String(x))}" data-k="s-${item.id}-${esc(String(x))}"`, disabled)}</div>`;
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

// 一个色块按钮，点开在下面展开千幕统一色盘（绑定在 -settings.js）
const swatchButton = (key, color, label, open) => `<button type="button" class="sd-reader-swatch${open ? ' active' : ''}" style="--sw:${color}" data-act="color-open" data-v="${key}" data-k="k-${key}" aria-expanded="${open}" aria-label="${label}"></button>`;
const pickerBlock = (key, label) => `<div class="sd-theme-custom-picker sd-reader-picker" data-picker="${key}" role="group" aria-label="${label}">${COLOR_PICKER_INNER}</div>`;

// 一种颜色：色块、色值，改过的可以退回（外观的颜色没改过时写「跟随」）
function colorRow(m, key, label) {
  const set = key === 'paper' || key === 'ink' || !!m.look[key], open = m.colorOpen === key, color = m.shown[key] || m.look[key] || '#888888';
  const clear = set && key !== 'paper' && key !== 'ink' ? `<button type="button" class="sd-reader-color-clear" data-act="look-clear" data-v="${key}" data-k="kc-${key}" title="恢复跟随" aria-label="${label}恢复跟随">${icon('fa-rotate-left')}</button>` : '';
  return `<div class="sd-reader-typo-row sd-reader-color-row"><span>${label}</span>${swatchButton(key, color, label, open)}<code data-hex="${key}">${set ? color : '跟随'}</code>${clear}</div>${open ? pickerBlock(key, label) : ''}`;
}
const lookRange = (key, label, min, max, value) => `<div class="sd-reader-typo-row"><span>${label}</span><input type="range" class="qm-range" style="--fill-pct:${rangeFill(min, max, value)}" data-act="look-range" data-key="${key}" data-k="lr-${key}" min="${min}" max="${max}" step="1" value="${value}" aria-label="${label}"><b data-look-val="${key}">${value}</b></div>`;
const group = (title, html, extra = '') => `<section class="sd-reader-sheet-group"><div class="sd-reader-group-head"><h4>${title}</h4>${extra}</div>${html}</section>`;
const tool = (act, fa, label, { disabled = false, armed = false } = {}) => `<button type="button" class="sd-reader-tool${armed ? ' is-armed' : ''}" data-act="${act}" data-k="t-${act}"${disabled ? ' disabled' : ''}>${icon(fa)}<span>${label}</span></button>`;
const fileTool = (act, fa, label, accept, disabled = false) => `<label class="sd-reader-tool${disabled ? ' is-disabled' : ''}">${icon(fa)}<span>${label}</span><input type="file" class="sd-reader-native-file" data-act="${act}" data-k="t-${act}" accept="${accept}"${disabled ? ' disabled' : ''}></label>`;

// 一张界面图：选图、换图、移除，有图时露出它的几个滑杆
const PIC_RANGES = { slice: '边角', pad: '留白', size: '大小', alpha: '浓淡' };
function picRows(look, slot, label) {
  const pic = look.pics?.[slot];
  return `<div class="sd-reader-sheet-tools"><label class="sd-reader-tool">${icon('fa-image')}<span>${label}</span><input type="file" class="sd-reader-native-file" data-act="pic-file" data-slot="${slot}" data-k="pf-${slot}" accept="image/*"></label>${pic ? `<button type="button" class="sd-reader-tool" data-act="pic-clear" data-v="${slot}" data-k="pc-${slot}" aria-label="移除${label}">${icon('fa-trash')}<span>移除</span></button>` : ''}</div>${pic ? Object.entries(PIC_SLOTS[slot]).map(([name, [min, max]]) => lookRange(`${slot}.${name}`, PIC_RANGES[name], min, max, pic[name])).join('') : ''}`;
}
// 图标：一格一个，点格子换图，换过的右上角有叉
function iconRows(look) {
  const cells = ICON_SLOTS.map(([slot, label, fa]) => {
    const set = !!look.pics?.[slot];
    return `<div class="sd-reader-pic-cell"><label class="sd-reader-tool">${set ? `<b class="sd-reader-pic-thumb" style="background-image:var(--rd-pic-${slot}, none)"></b>` : icon(fa)}<span>${label}</span><input type="file" class="sd-reader-native-file" data-act="pic-file" data-slot="${slot}" data-k="pf-${slot}" accept="image/*" aria-label="${label}图标"></label>${set ? `<button type="button" class="sd-reader-pic-clear" data-act="pic-clear" data-v="${slot}" data-k="pc-${slot}" title="移除" aria-label="移除${label}图标">${icon('fa-xmark')}</button>` : ''}</div>`;
  }).join('');
  return `<div class="sd-reader-pic-grid">${cells}</div>${ICON_SLOTS.some(([slot]) => look.pics?.[slot]) ? lookRange('iconSize', '大小', 60, 200, look.iconSize || 100) : ''}`;
}
const styleBox = (key, act, title, label, value, open, hint, esc) => `<details class="sd-reader-css"${open ? ' open' : ''}><summary data-act="css-open" data-v="${key}" data-k="${key}-open">${title}</summary><textarea data-act="${act}" data-k="${act}" spellcheck="false" rows="7" aria-label="${label}" placeholder="${hint}">${esc(value || '')}</textarea></details>`;

function themePage(m, esc) {
  const t = m.theme, armed = m.armed === t.id, full = m.themes.length - m.builtinCount >= m.limit, look = m.look, bg = look.bg;
  const templates = m.newOpen && !full ? `<div class="sd-reader-tgrid sd-reader-templates">
      <button type="button" class="sd-reader-tcard is-follow" data-act="new-from" data-v="" data-k="tn-copy"><span class="sd-reader-tcard-face">${icon('fa-copy')}</span><small>照当前</small></button>
      ${THEME_TEMPLATES.map(x => `<button type="button" class="sd-reader-tcard" data-act="new-from" data-v="${x.id}" data-k="tn-${x.id}" style="--tc-paper:${x.paper};--tc-ink:${x.ink}"><span class="sd-reader-tcard-face">文</span><small>${x.name}</small></button>`).join('')}</div>` : '';
  const own = t.builtin ? tool('reset', 'fa-rotate-left', armed ? '确认恢复' : '恢复原样', { armed })
    : tool('rename', 'fa-pen', '改名') + tool('delete', 'fa-trash', armed ? '确认删除' : '删除', { armed });
  const background = `<div class="sd-reader-sheet-tools">${fileTool('bg-file', 'fa-image', bg ? '换一张' : '选图片', 'image/*')}${bg ? tool('bg-clear', 'fa-trash', '移除') : ''}</div>${bg ? `<div class="sd-reader-typo-row"><span>铺法</span>${seg(BG_FITS, bg.fit, v => `data-act="bg-fit" data-v="${v}" data-k="bf-${v}"`)}</div><div class="sd-reader-typo-row"><span>位置</span>${seg(BG_SPOTS, bg.at || '', v => `data-act="bg-at" data-v="${v}" data-k="ba-${v || 'mid'}"`)}</div>${lookRange('opacity', '浓淡', 5, 100, bg.opacity)}${lookRange('blur', '模糊', 0, 20, bg.blur)}${picRows(look, 'bgdark', '夜间图')}` : ''}`;
  const plate = look.plate, headImage = `<div class="sd-reader-sheet-tools">${fileTool('plate-file', 'fa-image', plate ? '换一张' : '章名底图', 'image/*')}${plate ? tool('plate-clear', 'fa-trash', '移除') : ''}</div>${plate ? lookRange('slice', '边角', 0, 45, plate.slice) + lookRange('pad', '留白', 0, 60, plate.pad) : ''}`;
  return `<div class="sd-reader-tgrid">${m.themes.map(x => themeCard(x, m, esc)).join('')}</div>
    <div class="sd-reader-sheet-tools">${tool('new', 'fa-plus', '新建', { disabled: full })}${own}${fileTool('theme-file', 'fa-file-import', '导入', 'application/json,.json', full)}${tool('theme-export', 'fa-file-export', '导出')}</div>${templates}
    ${group('背景', background)}
    ${group('顶栏底栏', picRows(look, 'top', '顶栏图') + picRows(look, 'bottom', '底栏图') + lookRange('barClear', '透明', 0, 100, look.barClear || 0))}
    ${group('版头', `<div class="sd-reader-typo-row">${seg(HEAD_STYLES, look.head || '', v => `data-act="look-head" data-v="${v}" data-k="lh-${v || 'book'}"`)}</div>${headImage}`)}
    ${group('对话气泡', LOOK_COLORS.slice(3, 7).map(([key, label]) => colorRow(m, key, label)).join('') + lookRange('radius', '圆角', 0, 24, look.radius ?? RADIUS_DEFAULT) + picRows(look, 'mine', '我的气泡图') + picRows(look, 'friend', '书友气泡图'))}
    ${group('头像', look.faces ? picRows(look, 'myframe', '我的头像框') + picRows(look, 'palframe', '书友头像框') : '', `<label class="sd-reader-group-check"><input type="checkbox" data-act="look-faces" data-k="look-faces"${look.faces ? ' checked' : ''}> <span>显示</span></label>`)}
    ${group('图标', iconRows(look))}
    ${group('书架', picRows(look, 'shelf', '书架底图') + (look.pics?.shelf ? picRows(look, 'shelfdark', '夜间书架图') : '') + picRows(look, 'cover', '默认封面') + picRows(look, 'boot', '启动图'))}
    ${styleBox('css', 'look-css', '正文样式', '正文 CSS', look.css, m.cssOpen, 'p { }&#10;h1, h2 { }&#10;blockquote { }', esc)}
    ${styleBox('skin', 'look-skin', '界面样式', '界面 CSS', look.skin, m.skinOpen, Object.keys(SKIN_PARTS).map(name => `.${name} { }`).join('&#10;'), esc)}`;
}

// 高亮的底图：选图、边角、留白；挑过字色的可以退回原色
const rulePicRows = rule => `<div class="sd-reader-sheet-tools"><label class="sd-reader-tool">${icon('fa-image')}<span>${rule.pic ? '换一张' : '选图片'}</span><input type="file" class="sd-reader-native-file" data-act="rule-file" data-id="${rule.id}" data-k="rf-${rule.id}" accept="image/*"></label>${rule.color ? `<button type="button" class="sd-reader-tool" data-act="rule-plain" data-id="${rule.id}" data-k="rc-${rule.id}">${icon('fa-rotate-left')}<span>原字色</span></button>` : ''}</div>${rule.pic ? Object.entries(RULE_PIC).map(([name, [min, max]]) => `<div class="sd-reader-typo-row"><span>${PIC_RANGES[name]}</span><input type="range" class="qm-range" style="--fill-pct:${rangeFill(min, max, rule.pic[name])}" data-act="rule-range" data-id="${rule.id}" data-name="${name}" data-k="rr-${rule.id}-${name}" min="${min}" max="${max}" step="1" value="${rule.pic[name]}" aria-label="${PIC_RANGES[name]}"><b data-look-val="${rule.id}.${name}">${rule.pic[name]}</b></div>`).join('') : ''}`;
// 高亮：一条规则一行（开关、名字、颜色），点开改样式与写法
function ruleRow(rule, m, esc) {
  const open = m.ruleOpen === rule.id, key = `rule:${rule.id}`, color = rule.color || (rule.style === 'pic' ? m.shown.ink : m.shown.accent) || '#888888', writes = rule.kind === 'word' || rule.kind === 'regex', bad = ruleError(rule);
  const picking = m.colorOpen === key;
  const detail = open ? `<div class="sd-reader-rule-body">
      ${writes ? `<input type="text" class="sd-reader-rule-text" data-act="rule-name" data-id="${rule.id}" data-k="rn-${rule.id}" maxlength="16" value="${esc(rule.name)}" aria-label="名字">
      <input type="text" class="sd-reader-rule-text${rule.kind === 'regex' ? ' is-code' : ''}" data-act="rule-pattern" data-id="${rule.id}" data-k="rp-${rule.id}" maxlength="500" value="${esc(rule.pattern)}" spellcheck="false" placeholder="${rule.kind === 'regex' ? '正则' : '几个词用逗号隔开'}" aria-label="${rule.kind === 'regex' ? '正则' : '关键词'}"${bad ? ` aria-invalid="true" title="${esc(bad)}"` : ''}>` : ''}
      <div class="sd-reader-typo-row">${seg(RULE_STYLES, rule.style, v => `data-act="rule-style" data-id="${rule.id}" data-v="${v}" data-k="rs-${rule.id}-${v}"`)}<button type="button" class="sd-reader-color-clear" data-act="rule-delete" data-id="${rule.id}" data-k="rd-${rule.id}" title="删除" aria-label="删除">${icon('fa-trash')}</button></div>${rule.style === 'pic' ? rulePicRows(rule) : ''}
      <label class="sd-reader-group-check"><input type="checkbox" data-act="rule-theme" data-id="${rule.id}" data-k="rt-${rule.id}"${rule.theme ? ' checked' : ''}> <span>仅此主题</span></label>
    </div>` : '';
  return `<div class="sd-reader-rule"><div class="sd-reader-typo-row sd-reader-rule-head"><input type="checkbox" data-act="rule-on" data-id="${rule.id}" data-k="ro-${rule.id}"${rule.on ? ' checked' : ''} aria-label="${esc(rule.name)}"><button type="button" class="sd-reader-rule-name" data-act="rule-open" data-id="${rule.id}" data-k="re-${rule.id}" aria-expanded="${open}">${esc(rule.name)}</button>${swatchButton(key, color, `${esc(rule.name)}的颜色`, picking)}</div>${picking ? pickerBlock(key, '颜色') : ''}${detail}</div>`;
}
function rulesGroup(m, esc) {
  const add = m.rules.filter(rule => !rule.theme).length < RULE_LIMIT ? `<button type="button" class="sd-reader-preset-custom${m.ruleNew ? ' active' : ''}" data-act="rule-new" data-k="rule-new" aria-expanded="${m.ruleNew}" title="添加" aria-label="添加高亮">${icon('fa-plus')}</button>` : '';
  const pick = m.ruleNew && add ? `<div class="sd-reader-rule-picks">${RULE_TEMPLATES.map(t => `<button type="button" class="sd-reader-tool" data-act="rule-add" data-v="${t.id}" data-k="ra-${t.id}">${t.name}</button>`).join('')}</div>` : '';
  return group('高亮', pick + m.rules.map(rule => ruleRow(rule, m, esc)).join(''), add);
}

function colorPage(m, esc) {
  const reset = m.theme.builtin && m.theme.tweaked ? `<button type="button" class="sd-reader-preset-custom" data-act="color-reset" data-k="k-reset" title="恢复原色" aria-label="恢复原色">${icon('fa-rotate-left')}</button>` : '';
  return `${group(`配色 · ${esc(m.theme.name)}`, colorRow(m, 'paper', '纸色') + colorRow(m, 'ink', '字色') + LOOK_COLORS.slice(0, 3).map(([key, label]) => colorRow(m, key, label)).join(''), reset)}
    ${m.theme.paper ? group('夜间', colorRow(m, 'nightPaper', '纸色') + (m.look.nightPaper ? colorRow(m, 'nightInk', '字色') : '')) : ''}
    ${group('字体', fontRow(m, esc, 'bodyFont') + fontRow(m, esc, 'quoteFont') + fontRow(m, esc, 'headFont'))}
    ${rulesGroup(m, esc)}`;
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
  const other = (m.styled ? `<div class="sd-reader-typo-row"><span>注释</span>${seg(NOTE_OPTS, scroll && m.showNotes === 'page' ? 'end' : m.showNotes, v => `data-act="notes" data-v="${v}" data-k="o-notes-${v || 'pop'}"${scroll && v === 'page' ? ' disabled' : ''}`)}</div>` : '')
    + `<div class="sd-reader-typo-row"><span>繁简</span>${seg(ZH_OPTS, m.zhConvert, v => `data-act="zh" data-v="${v}" data-k="o-zh-${v || 'none'}"`)}</div>`
    + `<div class="sd-reader-typo-row sd-reader-opacity-row"><span>窗口</span><input type="range" class="qm-range" style="--fill-pct:${rangeFill(40, 100, m.opacity * 100)}" data-act="opacity" data-k="o-alpha" min="40" max="100" step="5" value="${Math.round(m.opacity * 100)}" aria-label="窗口不透明度"><b data-val="opacity">${Math.round(m.opacity * 100)}</b></div>`;
  const section = (id, title, html, extra = '') => `<section class="sd-reader-sheet-group" data-group="${id}"><div class="sd-reader-group-head"><h4>${title}</h4>${extra}</div>${html}</section>`;
  return `${scopeBlock(m, esc)}
    ${section('body', '正文', body, justify)}${section('head', '标题', head)}${section('page', '页面', page)}${section('other', '其他', other)}`;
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
