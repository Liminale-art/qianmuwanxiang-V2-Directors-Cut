// 阅读主题的外观部分：强调色、栏色、对话气泡、背景图、版头、进阶样式，以及整套主题的导出导入。纯数据，不碰界面与存储。
// 主题上记成 look：只留改过的项，什么都没改就没有这个字段（默认极简）。背景图本身在本机附属仓里，这里只记它的键。

const HEX = /^#[0-9a-f]{6}$/i;
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const hex = value => (typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : '');
const whole = (value, min, max, def) => { const n = Number(value); return value === null || value === '' || typeof value === 'boolean' || !Number.isFinite(n) ? def : Math.round(Math.max(min, Math.min(max, n))); };

/* ── 配色与对比度 ── */

const channel = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const luminance = h => { const [r, g, b] = rgb(h).map(channel); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export function contrastRatio(a, b) {
  const x = luminance(hex(a) || '#000000'), y = luminance(hex(b) || '#000000');
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const mix = (a, b, t) => `#${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
export const MIN_CONTRAST = 4.5;
/** 字色在这张纸上看不清时，往黑或白（哪边对比更高往哪边）一步步调，够了就停，色相尽量留着。 */
export function readableInk(paper, ink, min = MIN_CONTRAST) {
  const p = hex(paper), k = hex(ink) || '#000000';
  if (!p || contrastRatio(p, k) >= min) return k;
  const toward = contrastRatio(p, '#000000') >= contrastRatio(p, '#ffffff') ? '#000000' : '#ffffff';
  for (let step = 1; step <= 10; step++) { const c = mix(k, toward, step / 10); if (contrastRatio(p, c) >= min) return c; }
  return toward;
}

export const LOOK_COLORS = Object.freeze([['accent', '强调色'], ['bar', '顶栏底栏'], ['headInk', '标题色'], ['mine', '我的气泡'], ['mineInk', '我的字色'], ['friend', '书友气泡'], ['friendInk', '书友字色']]);
export const HEAD_STYLES = Object.freeze([['', '跟随书'], ['line', '下划线'], ['rules', '双线'], ['side', '侧线'], ['dots', '圆点']]);
export const BG_FITS = Object.freeze([['cover', '铺满'], ['contain', '完整'], ['tile', '平铺']]);
export const BG_SPOTS = Object.freeze([['', '居中'], ['top', '靠上'], ['bottom', '靠下']]);
export const BG_KEY = /^reader-theme::[\w-]{1,60}$/;
export const RADIUS_DEFAULT = 14, CSS_LIMIT = 20000;

/** 只留认得且与默认不同的项；空的返回 null。 */
export function normalizeThemeLook(value) {
  if (!plain(value)) return null;
  const out = {};
  for (const [key] of LOOK_COLORS) { const color = hex(value[key]); if (color) out[key] = color; }
  const radius = whole(value.radius, 0, 24, RADIUS_DEFAULT);
  if (radius !== RADIUS_DEFAULT) out.radius = radius;
  if (value.head && HEAD_STYLES.some(([id]) => id === value.head)) out.head = value.head;
  if (plain(value.bg) && typeof value.bg.key === 'string' && BG_KEY.test(value.bg.key)) {
    out.bg = { key: value.bg.key, opacity: whole(value.bg.opacity, 5, 100, 100), blur: whole(value.bg.blur, 0, 20, 0), fit: BG_FITS.some(([id]) => id === value.bg.fit) ? value.bg.fit : 'cover' };
    if (BG_SPOTS.some(([id]) => id && id === value.bg.at)) out.bg.at = value.bg.at;
  }
  // 章名底图：slice＝边角占图的百分之几（九宫格：四角不变形，中间拉开；0＝整张拉伸），pad＝四周留白（十分之一字）
  if (plain(value.plate) && typeof value.plate.key === 'string' && BG_KEY.test(value.plate.key)) out.plate = { key: value.plate.key, slice: whole(value.plate.slice, 0, 45, 0), pad: whole(value.plate.pad, 0, 60, 20) };
  const clear = whole(value.barClear, 0, 100, 0); if (clear) out.barClear = clear;
  if (typeof value.css === 'string' && value.css.trim()) out.css = value.css.slice(0, CSS_LIMIT);
  return Object.keys(out).length ? out : null;
}
/** 改一项；value 为空就去掉这一项。返回新的 look（可能是 null）。 */
export function patchThemeLook(look, key, value) {
  const next = { ...(normalizeThemeLook(look) || {}) };
  if (value === '' || value === null || value === undefined) delete next[key]; else next[key] = value;
  return normalizeThemeLook(next);
}

export const LOOK_VARS = Object.freeze(['--sd-accent', '--sd-primary', '--sd-primary-text', '--rd-bar', '--rd-bar-ink', '--rd-mine', '--rd-mine-ink', '--rd-friend', '--rd-friend-ink', '--rd-radius', '--rd-bar-keep']);
/** 阅读层根节点上的变量：[[名, 值]]，没改过的不写。底色换了而没挑字色时，字色自动调到看得清。 */
export function themeLookVars(look, ink = '') {
  const v = normalizeThemeLook(look) || {}, out = [], on = (paper, base) => readableInk(paper, base || '#000000');
  if (v.accent) out.push(['--sd-accent', v.accent], ['--sd-primary', v.accent], ['--sd-primary-text', on(v.accent, '#ffffff')]);
  if (v.bar) out.push(['--rd-bar', v.bar], ['--rd-bar-ink', on(v.bar, ink)]);
  if (v.mine) out.push(['--rd-mine', v.mine]);
  if (v.mine || v.mineInk) out.push(['--rd-mine-ink', v.mineInk || on(v.mine, '#ffffff')]);
  if (v.friend) out.push(['--rd-friend', v.friend]);
  if (v.friend || v.friendInk) out.push(['--rd-friend-ink', v.friendInk || on(v.friend, ink)]);
  if (v.radius !== undefined) out.push(['--rd-radius', `${v.radius}px`]);
  if (v.barClear) out.push(['--rd-bar-keep', `${100 - v.barClear}%`]);
  return out;
}

/** 主题里用到的图：[项, 键]。 */
export const LOOK_IMAGES = Object.freeze(['bg', 'plate']);
export const lookImageKeys = look => LOOK_IMAGES.map(slot => look?.[slot]?.key).filter(Boolean);

/** 章名的颜色与底图，进正文的用户层。底图的地址在阅读层的 --rd-plate 上，这台设备没有这张图时只留白。 */
export function headPlateCss(look) {
  const target = ':is(.qm-legacy :is(.qm-title,.qm-head),.qm-body :where(h1,h2,.qm-head))', v = normalizeThemeLook(look) || {};
  let css = v.headInk ? `${target}{color:${v.headInk} !important;}` : '';
  if (v.plate) {
    const pad = `${v.plate.pad / 10}em`;
    css += `${target}{box-sizing:border-box;text-indent:0;${v.plate.slice ? `border:${pad} solid transparent;border-image:var(--rd-plate,none) ${v.plate.slice}% fill stretch;` : `padding:${pad};background:var(--rd-plate,none) center/100% 100% no-repeat !important;`}}`;
  }
  return css;
}

/** 版头（章名）的样子，进正文的用户层。跟随书时为空串。 */
export function headStyleCss(head) {
  const target = ':is(.qm-legacy :is(.qm-title,.qm-head),.qm-body :where(h1,h2,.qm-head))', line = 'color-mix(in srgb,currentColor 32%,transparent)';
  if (head === 'line') return `${target}{padding-bottom:.5em;border-bottom:1px solid ${line};}`;
  if (head === 'rules') return `${target}{padding-block:.5em;border-block:1px solid ${line};}`;
  if (head === 'side') return `${target}{padding-inline-start:.6em;border-inline-start:3px solid var(--sd-accent,currentColor);}`;
  if (head === 'dots') return `${target}::after{content:"· · ·";display:block;margin-top:.5em;font-size:.6em;letter-spacing:.3em;color:var(--sd-accent,currentColor);}`;
  return '';
}

/* ── 新建时可选的模板 ── */

// 每套自带几项排版（锁在主题上），换走就回到自己原来的排版。
const template = (id, name, paper, ink, type, look = null) => Object.freeze({ id, name, paper, ink, type, own: Object.keys(type), look });
export const THEME_TEMPLATES = Object.freeze([
  template('blank', '素页', '#ffffff', '#222222', {}),
  template('letter', '信笺', '#f6efe0', '#40352a', { lineHeight: 2.1, indent: 2, bodyFont: 'kai' }, { accent: '#a8683f', head: 'dots', radius: 6 }),
  template('press', '报章', '#f4f3ef', '#1f1f1f', { lineHeight: 1.7, paraSpacing: 0.2, indent: 2, justify: true, headAlign: 'center', bodyFont: 'serif' }, { accent: '#8c2f2f', head: 'rules', radius: 0 }),
  template('column', '竖读', '#f2ead8', '#35291f', { writingMode: 'vertical-rl', lineHeight: 2, indent: 2, bodyFont: 'serif' }, { accent: '#9a4a3a' }),
  template('lamp', '灯下', '#23201c', '#d3c6b1', { lineHeight: 2 }, { accent: '#d09a5b', bar: '#1b1916', head: 'side' }),
  template('tide', '深海', '#16212b', '#c2d0d8', { lineHeight: 2, paraSpacing: 1.2 }, { accent: '#6fa8b8', bar: '#111a22', head: 'line', radius: 18 }),
]);

/* ── 导出导入 ── */

export const THEME_FILE_KIND = 'qianmu-reader-theme', THEME_FILE_BYTES = 12 * 1048576;
const IMAGE_DATA = /^data:image\/(?:jpeg|png|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=]+$/;
/** 主题写成一份文件；image、plate 是背景图与章名底图的 data: 地址（没有就不写）。本机的图片键不带出去。 */
export function themeFileText(theme, image = '', plate = '') {
  const look = normalizeThemeLook(theme.look), { key: _key, ...bg } = look?.bg || {}, { key: _plate, ...plateLook } = look?.plate || {};
  const body = { name: theme.name, paper: theme.paper || '', ink: theme.ink || '', type: theme.type || {}, own: theme.own || [] };
  if (look) { body.look = { ...look }; if (look.bg) { if (image) body.look.bg = bg; else delete body.look.bg; } if (look.plate) { if (plate) body.look.plate = plateLook; else delete body.look.plate; } }
  return JSON.stringify({ kind: THEME_FILE_KIND, v: 1, theme: body, ...(look?.bg && image ? { image } : {}), ...(look?.plate && plate ? { plate } : {}) }, null, 2);
}
/** 读一份主题文件 → { theme, image, plate }；不是千幕主题返回 null。各项的值由主题那边再规整一遍。 */
export function parseThemeFile(text) {
  if (typeof text !== 'string' || text.length > THEME_FILE_BYTES * 1.5) return null;
  let data;
  try { data = JSON.parse(text); } catch (error) { if (error instanceof SyntaxError) return null; throw error; }
  if (data?.kind !== THEME_FILE_KIND || data.v !== 1 || !plain(data.theme)) return null;
  const picture = value => (typeof value === 'string' && IMAGE_DATA.test(value) ? value : '');
  return { theme: data.theme, image: picture(data.image), plate: picture(data.plate) };
}
