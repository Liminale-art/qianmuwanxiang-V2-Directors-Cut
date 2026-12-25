// 阅读页的主题（R3）：主题＝配色（纸色＋字色）＋它带着的排版值。只管数据，不碰界面与存储。
//
// 设置里存什么（都在 settings.coread，保持轻）：
//   readerPaper        当前主题 id：内置（follow／white／cream／green／mist／night）或自建主题的 id
//   readerThemes       自建主题 [{ id, name, paper, ink, type:{排版项:值}, own:[排版项], look? }]，最多 12 套（look：外观，见 -theme-look.js）；paper／ink 为空＝跟随千幕的颜色
//   readerThemeTweaks  内置主题上的改动 { white:{ paper?, ink?, type?, own? } }；没改过的不记
//   typeScope          排版生效范围 { def:'global'|'theme', items:{ 排版项:'global'|'theme' } }；items 只记与默认不同的
//   各排版项的全局值    fontSizePx、lineHeight……直接放在 coread 上（键名见 TYPE_ITEMS）
// 书目条目 coread.books[i].readerTheme：这本书用自己的主题（主题 id）；没有这个字段就跟着全局。
//
// 一项排版值从哪里读、写到哪里：主题自己带着（own 里有）→ 一律在主题上；否则看生效范围（逐项的，没有就用默认）。
// 「主题」时取主题上的值，主题上还没有就退回全局值；写入时写到主题上。

import { normalizeThemeLook, patchThemeLook, patchLookPicture, themeLookVars, readableInk, lookImageKeys } from './qianmu-reader-theme-look.js';
export { contrastRatio, readableInk, MIN_CONTRAST } from './qianmu-reader-theme-look.js';

export const READER_PAPERS = Object.freeze([
  { id: 'follow', name: '跟随千幕' },
  { id: 'white', name: '纸白', paper: '#fbfaf6', ink: '#2b2a27' },
  { id: 'cream', name: '米黄', paper: '#f3ead6', ink: '#3a3125' },
  { id: 'green', name: '豆绿', paper: '#e2ecd9', ink: '#2c3829' },
  { id: 'mist', name: '雾蓝', paper: '#e4eaf1', ink: '#252f3a' },
  { id: 'night', name: '夜墨', paper: '#1c1e22', ink: '#c8c4bc' },
]);
const BUILTIN = new Map(READER_PAPERS.map(p => [p.id, p]));
const HEX = /^#[0-9a-f]{6}$/i;
export const THEME_LIMIT = 12;
const NAME_CHARS = 16;
const hex = value => (HEX.test(String(value || '')) ? String(value).toLowerCase() : '');
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);

/* ── 排版项 ── */

// auto：滑杆最左再多一格，那一格是「跟随书」（值就是 auto）。group：在「排版」页的哪一组（font 在「字体」页）。text：复制排版时用的名字（要唯一）。
export const TYPE_ITEMS = Object.freeze([
  { id: 'fontSizePx', label: '字号', group: 'body', kind: 'range', min: 14, max: 30, step: 1, def: 19 },
  { id: 'lineHeight', label: '行距', group: 'body', kind: 'range', min: 1.2, max: 2.8, step: 0.1, def: 1.9 },
  { id: 'paraSpacing', label: '段距', group: 'body', kind: 'range', min: 0, max: 2.4, step: 0.1, def: 1 },
  { id: 'letterSpacing', label: '字距', group: 'body', kind: 'range', min: -0.05, max: 0.3, step: 0.01, def: 0 },
  { id: 'indent', label: '缩进', group: 'body', kind: 'range', min: 0, max: 4, step: 0.5, def: 'book', auto: 'book', unit: '字' },
  { id: 'justify', label: '两端对齐', group: 'body', kind: 'bool', def: false },
  { id: 'writingMode', label: '方向', bare: true, group: 'body', kind: 'seg', def: 'book', opts: [['book', '跟随书'], ['horizontal', '横排'], ['vertical-rl', '竖排'], ['vertical-lr', '竖排左起']] },
  { id: 'headAlign', label: '对齐', text: '标题对齐', group: 'head', kind: 'seg', def: 'book', opts: [['book', '跟随书'], ['start', '居左'], ['center', '居中']] },
  { id: 'headSize', label: '字号', text: '标题字号', group: 'head', kind: 'seg', def: 'book', opts: [['book', '跟随书'], [1.2, '小'], [1.5, '中'], [1.9, '大']] },
  { id: 'contentWidthRem', label: '页宽', group: 'page', kind: 'range', min: 28, max: 66, step: 1, def: 42 },
  // 阅读页自己的字体（用户 2026-12-02）：空＝跟随千幕；serif／sans／kai 或字体库里那一款的 id（qianmu-reader-fonts.js）。
  // 给主题的底图让出的地方：在原来的页边之外再空出屏高的百分之几。
  { id: 'padTop', label: '上留白', group: 'page', kind: 'range', min: 0, max: 35, step: 1, def: 0, unit: '%' },
  { id: 'padBottom', label: '下留白', group: 'page', kind: 'range', min: 0, max: 35, step: 1, def: 0, unit: '%' },
  { id: 'bodyFont', label: '正文', text: '正文字体', group: 'font', kind: 'font', def: '' },
  { id: 'quoteFont', label: '引用', text: '引用字体', group: 'font', kind: 'font', def: '' },
  { id: 'headFont', label: '标题', text: '标题字体', group: 'font', kind: 'font', def: '' },
]);
const ITEM = new Map(TYPE_ITEMS.map(item => [item.id, item]));
export const typeItem = id => ITEM.get(id) || null;
const decimals = step => (String(step).split('.')[1] || '').length;

/** 一项的值规整到它的范围与选项里；认不出的给默认值。 */
export function normalizeTypeValue(id, value) {
  const item = ITEM.get(id);
  if (!item) return undefined;
  if (item.kind === 'bool') return typeof value === 'boolean' ? value : item.def;
  if (item.kind === 'font') return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : '';
  if (item.kind === 'seg') { const hit = item.opts.find(([v]) => String(v) === String(value)); return hit ? hit[0] : item.def; }
  if (item.auto && value === item.auto) return item.auto;
  const n = Number(value);
  if (value === null || value === '' || typeof value === 'boolean' || !Number.isFinite(n)) return item.def;
  if (item.auto && n < item.min) return item.auto;   // 滑杆拖到最左那一格
  const p = 10 ** decimals(item.step);
  return Math.round(Math.max(item.min, Math.min(item.max, n)) * p) / p;
}
/** 滑杆的两端与此刻的位置；有「跟随书」的多一格。 */
export const typeRange = (item, value) => { const min = item.auto ? item.min - item.step : item.min; return { min, max: item.max, step: item.step, value: value === item.auto && item.auto ? min : value }; };
/** 滑杆右边写的字。 */
export const typeValueText = (item, value) => (item.auto && value === item.auto ? '跟随' : `${item.step < 1 && !item.unit ? Number(value).toFixed(decimals(item.step)) : value}${item.unit || ''}`);
/** 只保留认得的项（主题上记着的那几项）。 */
export function normalizeTypePartial(value) {
  const out = {};
  if (!plain(value)) return out;
  for (const item of TYPE_ITEMS) if (value[item.id] !== undefined) out[item.id] = normalizeTypeValue(item.id, value[item.id]);
  return out;
}
const withLook = (entry, value) => { const look = normalizeThemeLook(value); return look ? { ...entry, look } : entry; };
const normalizeOwn = value => (Array.isArray(value) ? [...new Set(value.filter(id => ITEM.has(id)))] : []);
export const TYPE_DEFAULTS = Object.freeze(Object.fromEntries(TYPE_ITEMS.map(item => [item.id, item.def])));

/** 间距三档：同时定行距与段距；此刻的值正好是哪一档就亮哪一档，都不是就不亮。 */
export const SPACING_PRESETS = Object.freeze({ compact: { lineHeight: 1.5, paraSpacing: 0.6 }, normal: { lineHeight: 1.9, paraSpacing: 1 }, loose: { lineHeight: 2.3, paraSpacing: 1.6 } });
export const spacingPresetOf = t => Object.keys(SPACING_PRESETS).find(k => SPACING_PRESETS[k].lineHeight === t?.lineHeight && SPACING_PRESETS[k].paraSpacing === t?.paraSpacing) || '';

/* ── 主题 ── */

function colorsOf(paper, ink) {
  const p = hex(paper);
  if (!p) return { paper: '', ink: '' };
  return { paper: p, ink: hex(ink) || readableInk(p, '#000000') };
}

// 1.59.628 的方案：paper 是内置配色的 id 或 custom（颜色在 custom 里），排版几项平铺在外面，全都算主题自带。
function legacyTheme(item) {
  const base = BUILTIN.get(item.paper);
  const colors = item.paper === 'custom' ? colorsOf(item.custom?.paper, item.custom?.ink) : colorsOf(base?.paper, base?.ink);
  const type = normalizeTypePartial(item);
  return { ...colors, type, own: Object.keys(type) };
}

/** 自建主题：名字、id、配色、带着的排版；认不出的丢掉，最多 12 套。旧格式的方案也从这里读进来。 */
export function normalizeReaderThemes(list) {
  const out = [], seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    if (!plain(item)) continue;
    const id = String(item.id || '').slice(0, 40), name = String(item.name || '').trim().slice(0, NAME_CHARS);
    if (!id || !name || seen.has(id) || BUILTIN.has(id)) continue;
    seen.add(id);
    const body = plain(item.type) ? { ...colorsOf(item.paper, item.ink), type: normalizeTypePartial(item.type), own: normalizeOwn(item.own) } : legacyTheme(item);
    out.push(withLook({ id, name, ...body }, item.look));
    if (out.length >= THEME_LIMIT) break;
  }
  return out;
}

/** 内置主题上的改动：只认内置 id，空的不留。 */
export function normalizeThemeTweaks(value) {
  const out = {};
  if (!plain(value)) return out;
  for (const id of BUILTIN.keys()) {
    const t = value[id];
    if (!plain(t)) continue;
    const entry = {}, colors = colorsOf(t.paper, t.ink), type = normalizeTypePartial(t.type), own = normalizeOwn(t.own);
    if (colors.paper) Object.assign(entry, colors);
    if (Object.keys(type).length) entry.type = type;
    if (own.length) entry.own = own;
    const look = normalizeThemeLook(t.look); if (look) entry.look = look;
    if (Object.keys(entry).length) out[id] = entry;
  }
  return out;
}

/** 卡片上列的全部主题：内置在前（带上改动），自建在后。 */
export function readerThemeList(c) {
  const tweaks = normalizeThemeTweaks(c?.readerThemeTweaks);
  const builtins = READER_PAPERS.map(p => {
    const t = tweaks[p.id] || {};
    return { id: p.id, name: p.name, builtin: true, tweaked: !!t.paper, ...(t.paper ? colorsOf(t.paper, t.ink) : colorsOf(p.paper, p.ink)), type: t.type || {}, own: t.own || [], look: t.look || null };
  });
  return [...builtins, ...normalizeReaderThemes(c?.readerThemes).map(t => ({ ...t, builtin: false }))];
}
const findTheme = (c, id) => readerThemeList(c).find(t => t.id === id) || null;

/** 此刻用的主题 id：认不出时跟随千幕。（「本书主题」2026-12-02 去掉，书目上旧的 readerTheme 不再读。） */
export function currentThemeId(c) {
  return findTheme(c, c?.readerPaper) ? c.readerPaper : 'follow';
}
export const currentTheme = (c, meta) => findTheme(c, currentThemeId(c, meta));

/** 当前配色：{ id, paper, ink }；跟随千幕（且没改过颜色）时是 null。 */
export function readerPaperOf(c, meta) {
  const t = currentTheme(c, meta);
  return t?.paper ? { id: t.id, paper: t.paper, ink: t.ink } : null;
}
/** 当前主题的外观（没改过是 null）。 */
export const readerLookOf = (c, meta) => currentTheme(c, meta)?.look || null;
/** 阅读层根节点 style 里要加的变量 [[名, 值]]；跟随千幕且没改过外观时是空的。 */
export function readerStageVars(c, meta) {
  const p = readerPaperOf(c, meta), t = resolveReaderType(c, meta), pads = [['--rd-pad-top', t.padTop], ['--rd-pad-bottom', t.padBottom]].filter(([, v]) => v).map(([name, v]) => [name, `${v}vh`]);
  return [...pads, ...(p ? [['--rd-paper', p.paper], ['--rd-ink', p.ink]] : []), ...themeLookVars(readerLookOf(c, meta), p?.ink)];
}
export const readerPaperVars = (c, meta) => readerStageVars(c, meta).map(([name, value]) => `${name}:${value};`).join('');

/* ── 生效范围与取值 ── */

export function normalizeTypeScope(value) {
  const def = value?.def === 'theme' ? 'theme' : 'global', items = {};
  if (plain(value?.items)) for (const [id, v] of Object.entries(value.items)) if (ITEM.has(id) && (v === 'global' || v === 'theme') && v !== def) items[id] = v;
  return { def, items };
}
/** 一项此刻从哪里来：locked（主题自带）| theme | global。 */
export function typeSource(c, meta, id, theme = currentTheme(c, meta)) {
  if (theme?.own.includes(id)) return 'locked';
  const scope = normalizeTypeScope(c?.typeScope);
  return scope.items[id] || scope.def;
}
/** 此刻生效的全部排版值（readerTypography 与外壳都从这里取）。 */
export function resolveReaderType(c, meta) {
  const theme = currentTheme(c, meta), out = {};
  for (const item of TYPE_ITEMS) {
    const fromTheme = typeSource(c, meta, item.id, theme) !== 'global' && theme?.type[item.id] !== undefined;
    out[item.id] = normalizeTypeValue(item.id, fromTheme ? theme.type[item.id] : c?.[item.id]);
  }
  return out;
}

// 主题在设置里的那份记录（可改）：自建主题是 readerThemes 里那一条，内置主题是 readerThemeTweaks 里那一份（没有就建）。
function themeRecord(c, id) {
  c.readerThemes = normalizeReaderThemes(c.readerThemes);
  c.readerThemeTweaks = normalizeThemeTweaks(c.readerThemeTweaks);
  if (BUILTIN.has(id)) return (c.readerThemeTweaks[id] ||= {});
  return c.readerThemes.find(t => t.id === id) || null;
}
const tidyTweaks = c => { c.readerThemeTweaks = normalizeThemeTweaks(c.readerThemeTweaks); };

/** 写一项排版值：按它的来源写到全局或当前主题上。 */
export function writeReaderType(c, meta, id, value) {
  if (!ITEM.has(id)) return false;
  const v = normalizeTypeValue(id, value);
  if (typeSource(c, meta, id) === 'global') { c[id] = v; return true; }
  const rec = themeRecord(c, currentThemeId(c, meta));
  if (!rec) { c[id] = v; return true; }
  rec.type = { ...(rec.type || {}), [id]: v };
  tidyTweaks(c);
  return true;
}
/** 一次写几项（粘贴排版、恢复默认、间距档）。 */
export function writeReaderTypes(c, meta, values) {
  let n = 0;
  for (const [id, v] of Object.entries(values || {})) if (writeReaderType(c, meta, id, v)) n++;
  return n;
}
export const restoreReaderTypeDefaults = (c, meta, group) => writeReaderTypes(c, meta, Object.fromEntries(TYPE_ITEMS.filter(i => !group || i.group === group).map(i => [i.id, i.def])));

export function setTypeScopeDefault(c, def) {
  const scope = normalizeTypeScope(c.typeScope);
  c.typeScope = normalizeTypeScope({ def: def === 'theme' ? 'theme' : 'global', items: scope.items });
}
/** 逐项的生效范围；v 为空＝跟默认。 */
export function setTypeScope(c, id, v) {
  if (!ITEM.has(id)) return;
  const scope = normalizeTypeScope(c.typeScope), items = { ...scope.items };
  if (v === 'global' || v === 'theme') items[id] = v; else delete items[id];
  c.typeScope = normalizeTypeScope({ def: scope.def, items });
}
/** 让当前主题带上（或不再带）这一项。带上时把此刻的值记到主题上，看到的不跳。 */
export function toggleThemeOwn(c, meta, id) {
  if (!ITEM.has(id)) return false;
  const now = resolveReaderType(c, meta)[id], rec = themeRecord(c, currentThemeId(c, meta));
  if (!rec) return false;
  const own = new Set(rec.own || []);
  if (own.has(id)) own.delete(id); else { own.add(id); rec.type = { ...(rec.type || {}), [id]: now }; }
  rec.own = [...own];
  tidyTweaks(c);
  return own.has(id);
}

/* ── 选主题、改颜色、增删改名 ── */

/** 点一张主题卡：换上这套主题。 */
export function pickReaderTheme(c, meta, id) {
  if (!findTheme(c, id)) return false;
  c.readerPaper = id;
  return true;
}

/**
 * 改当前主题的纸色或字色。shown：此刻屏幕上的两色（跟随千幕时由宿主量出来）。
 * 改纸色后字色对比不够就自动调成看得清的；改字色照用户选的。返回新的 { paper, ink }。
 */
export function setThemeColor(c, meta, part, value, shown = {}) {
  const v = hex(value), rec = themeRecord(c, currentThemeId(c, meta));
  if (!v || !rec) return null;
  const t = currentTheme(c, meta), paper = part === 'paper' ? v : (t.paper || hex(shown.paper) || '#ffffff');
  const ink = part === 'ink' ? v : readableInk(paper, t.ink || hex(shown.ink) || '#000000');
  rec.paper = paper; rec.ink = ink;
  tidyTweaks(c);
  return { paper, ink };
}
/** 内置主题的颜色改回原样（跟随千幕就是回到跟随）。 */
export function resetThemeColors(c, meta) {
  const id = currentThemeId(c, meta);
  if (!BUILTIN.has(id)) return false;
  const rec = themeRecord(c, id);
  delete rec.paper; delete rec.ink;
  tidyTweaks(c);
  return true;
}

/** 改当前主题外观的一项；value 为空＝回到默认。 */
export function setThemeLook(c, meta, key, value) {
  const rec = themeRecord(c, currentThemeId(c, meta));
  if (!rec) return false;
  const look = patchThemeLook(rec.look, key, value);
  if (look) rec.look = look; else delete rec.look;
  tidyTweaks(c);
  return true;
}
/** 换当前主题的一张图，或改它的几个数；value 为空＝移除。 */
export function setThemePicture(c, meta, slot, value) {
  const rec = themeRecord(c, currentThemeId(c, meta));
  if (!rec) return false;
  const look = patchLookPicture(normalizeThemeLook(rec.look), slot, value);
  if (look) rec.look = look; else delete rec.look;
  tidyTweaks(c);
  return true;
}
/** 内置主题整套改回原样：颜色、外观、主题上的排版，连同此刻从全局读的排版。 */
export function resetBuiltinTheme(c, meta) {
  const id = currentThemeId(c, meta);
  if (!BUILTIN.has(id)) return false;
  c.readerThemeTweaks = normalizeThemeTweaks(c.readerThemeTweaks);
  delete c.readerThemeTweaks[id];
  for (const item of TYPE_ITEMS) if (typeSource(c, meta, item.id) === 'global') c[item.id] = item.def;
  return true;
}
export const FONT_ITEMS = Object.freeze(['bodyFont', 'quoteFont', 'headFont']);
const PLAIN_FONTS = new Set(['', 'serif', 'sans', 'kai']);
/** 这份排版用到的字体库字体（去重）。 */
export const libraryFontsOf = type => [...new Set(FONT_ITEMS.map(id => String(type?.[id] || '')).filter(key => !PLAIN_FONTS.has(key)))];
/** 字体库的字体换成另一台设备上的 id；没有对应的那一项回到跟随。 */
export const mapThemeFonts = (type, ids) => ({ ...type, ...Object.fromEntries(FONT_ITEMS.map(id => [id, String(type?.[id] || '')]).filter(([, key]) => !PLAIN_FONTS.has(key)).map(([id, key]) => [id, ids.get(key) || ''])) });
/** 导出用的整套主题：排版写此刻看到的全部值；字体库的字体只留 carried 里（随文件带走）的。 */
export function exportableTheme(c, meta, carried = []) {
  const type = resolveReaderType(c, meta);
  return { ...currentTheme(c, meta), type: mapThemeFonts(type, new Map(carried.map(id => [id, id]))), own: TYPE_ITEMS.map(item => item.id) };
}
/** 所有主题里还用着的图片键（删主题、换图后据此清掉没人用的）。 */
export const usedThemeImages = c => new Set(readerThemeList(c).flatMap(t => lookImageKeys(t.look)));

const newId = () => `rdt-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** 新建：照着当前主题复制一份（配色、带着的排版都一样）并换上。满 12 套时不建，返回 null。 */
export function createReaderTheme(c, meta, name, id = newId()) {
  const t = currentTheme(c, meta);
  return t ? addReaderTheme(c, { ...t, name: String(name || '').trim() || `${t.name}`.slice(0, NAME_CHARS - 2) }, id) : null;
}
/** 加一套主题并换上（新建、导入都走这里）；重名自动加数字，值都规整过。满了返回 null。 */
export function addReaderTheme(c, theme, id = newId()) {
  const list = normalizeReaderThemes(c.readerThemes);
  if (list.length >= THEME_LIMIT || !plain(theme)) return null;
  const base = String(theme.name || '').trim().slice(0, NAME_CHARS) || '未命名';
  let clean = base, n = 2;
  while (readerThemeList(c).some(x => x.name === clean)) clean = `${base.slice(0, NAME_CHARS - 3)} ${n++}`;
  c.readerThemes = normalizeReaderThemes([...list, { id, name: clean, paper: theme.paper, ink: theme.ink, type: plain(theme.type) ? { ...theme.type } : {}, own: Array.isArray(theme.own) ? [...theme.own] : [], look: theme.look }]);
  pickReaderTheme(c, null, id);
  return id;
}
export function renameReaderTheme(c, id, name) {
  const clean = String(name || '').trim().slice(0, NAME_CHARS), list = normalizeReaderThemes(c.readerThemes), hit = list.find(t => t.id === id);
  if (!clean || !hit) return false;
  hit.name = clean; c.readerThemes = list;
  return true;
}
/** 删掉一套自建主题；正在用它时回到跟随千幕。 */
export function deleteReaderTheme(c, id) {
  const list = normalizeReaderThemes(c.readerThemes);
  if (!list.some(t => t.id === id)) return false;
  c.readerThemes = list.filter(t => t.id !== id);
  if (c.readerPaper === id) c.readerPaper = 'follow';
  return true;
}
