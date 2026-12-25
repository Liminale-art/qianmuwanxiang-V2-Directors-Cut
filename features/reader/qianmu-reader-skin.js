// 阅读主题的界面样式：用户（或别人的主题文件）写的 CSS，只认下面这些部件名，逐条校验后重新拼出。
// 设置窗与设置抽屉不在部件里，样式写坏了也总能进去改回来。图只能用主题自己带的：url(pic:项)。
import { parseCssStatements, parseDeclarations, bracketsBalanced } from './qianmu-reader-css.js';

const STAGE = '.sd-reader-stage';
/** 部件名 → [叫法, 真实选择器]。名字对外，定了就不改；内部的类名可以换。 */
export const SKIN_PARTS = Object.freeze({
  page: ['阅读页', STAGE],
  topbar: ['顶栏', `${STAGE} .sd-reader-topbar`],
  title: ['顶栏书名', `${STAGE} .sd-reader-chtitle`],
  bottombar: ['底栏', `${STAGE} .sd-reader-bottombar`],
  tab: ['底栏按钮', `${STAGE} .sd-reader-bb`],
  drawer: ['抽屉', `${STAGE} .sd-reader-panel:not(.sd-reader-typo)`],
  chat: ['对话区', `${STAGE} .sd-reader-dtab-chat`],
  mine: ['我的气泡', `${STAGE} .sd-reader-msg-user:not(.sd-reader-msg-editing) .sd-reader-msg-bubble`],
  friend: ['书友气泡', `${STAGE} .sd-reader-msg-friend:not(.sd-reader-msg-editing) .sd-reader-msg-bubble`],
  input: ['输入框', `${STAGE} .sd-reader-dialog-ta`],
  tools: ['划线工具条', `${STAGE} .sd-reader-hltools`],
});
export const SKIN_LIMITS = Object.freeze({ rules: 200, value: 600, px: 64, em: 4 });

const PROPS = new Set(['color', 'background', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color', 'border-style', 'border-width', 'border-radius',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius', 'border-image',
  'box-shadow', 'text-shadow', 'backdrop-filter', 'filter', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'line-height', 'text-align',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'gap']);
const FUNCS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'color-mix', 'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient',
  'blur', 'brightness', 'contrast', 'saturate', 'grayscale', 'sepia', 'hue-rotate', 'drop-shadow', 'var', 'url']);
const PICTURE_PROPS = new Set(['background', 'background-image', 'border-image']);
const SELECTOR = /^\.([a-z]+)((?::(?:hover|active|first-child|last-child))*)( (?:button|i|span))?((?::(?:hover|active|first-child|last-child))*)$/;
const VARIABLE = /^--(?:rd|sd)-[a-z-]+$/;

/** 一条声明的值：合规的返回改写后的值，不合规的返回 null。 */
export function skinValue(prop, raw) {
  const value = String(raw).replace(/!\s*important\s*$/i, '').trim();
  if (!PROPS.has(prop) || !value || value.length > SKIN_LIMITS.value || /[<>{};@\\\u0000]|\/\*/.test(value) || !bracketsBalanced(value)) return null;
  if (/["']/.test(value) && (prop !== 'font-family' || !/^(?:[^"']|"[^"']*"|'[^"']*')*$/.test(value))) return null;
  let bad = false;
  const out = value.replace(/url\(\s*([^)]*?)\s*\)/gi, (all, target) => {
    const slot = /^pic:([a-zA-Z]{1,20})$/.exec(target)?.[1];
    if (!slot || !PICTURE_PROPS.has(prop)) { bad = true; return all; }
    return `var(--rd-pic-${slot.toLowerCase()},none)`;
  });
  if (bad) return null;
  for (const m of value.matchAll(/([a-z-]+)\s*\(/gi)) if (!FUNCS.has(m[1].toLowerCase())) return null;
  for (const m of value.matchAll(/var\(([^)]*)\)/gi)) if (!VARIABLE.test(m[1].trim())) return null;
  if (prop === 'opacity') { const n = Number(value); return Number.isFinite(n) && n >= 0.3 && n <= 1 ? String(n) : null; }
  if (/\bopacity\s*\(/i.test(value)) return null;
  // 尺寸有上限，字号有下限，外边距不能是负的：按钮不会被挤出屏幕或缩没
  if (!/^(?:background|border-image|font-family)/.test(prop)) {
    const bare = value.replace(/(?:rgba?|hsla?|color-mix|(?:repeating-)?(?:linear|radial)-gradient|conic-gradient)\((?:[^()]|\([^()]*\))*\)/gi, ' ').replace(/#[0-9a-f]{3,8}\b/gi, ' ');
    for (const m of bare.matchAll(/(-?\d*\.?\d+(?:e[+-]?\d+)?)([a-z%]*)/gi)) {
      const n = Number(m[1]), unit = m[2].toLowerCase(), size = Math.abs(n);
      if (/^(?:padding|margin|gap)/.test(prop) && n < 0) return null;
      if (unit === 'px' ? size > SKIN_LIMITS.px : unit === 'em' || unit === 'rem' ? size > SKIN_LIMITS.em : unit === '%' ? size > 200 || /^(?:padding|margin|gap)/.test(prop) : unit && unit !== 'deg') return null;
    }
    if (prop === 'font-size') { const m = /^(\d*\.?\d+)(px|em|rem)$/i.exec(value); if (!m || !(m[2].toLowerCase() === 'px' ? m[1] >= 9 && m[1] <= 40 : m[1] >= 0.6 && m[1] <= 2.4)) return null; }
  }
  return out;
}

/** 选择器列表 → 真实选择器；有一个不认识就整条不收。 */
export function skinSelector(prelude) {
  const out = [];
  for (const part of String(prelude).split(',')) {
    const m = SELECTOR.exec(part.trim().replace(/\s+/g, ' ')), target = m && Object.hasOwn(SKIN_PARTS, m[1]) ? SKIN_PARTS[m[1]][1] : '';
    // 「.page button」会连设置窗里的按钮一起改，整页只认它自己
    if (!target || (m[1] === 'page' && m[3])) return null;
    out.push(`#sd-reader-portal ${target}${m[2]}${m[3] || ''}${m[4]}`);
  }
  return out.join(',');
}

/** 整段界面样式 → { css, dropped }；dropped 是没收下的条数，给界面提示用。 */
export function sanitizeSkinCss(text) {
  let css = '', rules = 0, dropped = 0;
  for (const st of parseCssStatements(text)) {
    const selector = st.type === 'rule' && rules < SKIN_LIMITS.rules ? skinSelector(st.prelude) : null;
    if (!selector) { dropped++; continue; }
    const page = /(^|,)\s*\.page\b/.test(st.prelude), body = [];
    for (const [prop, raw] of parseDeclarations(st.body)) {
      // 整页的字色、透明、滤镜、留白会带上设置窗一起变，不收（字色在「配色」里改）
      const value = page && !/^(?:background|font-family)/.test(prop) ? null : skinValue(prop, raw);
      if (value === null) dropped++; else body.push(`${prop}:${value}`);
    }
    if (body.length) { css += `${selector}{${body.join(';')}}`; rules++; }
  }
  return bracketsBalanced(css) ? { css, dropped } : { css: '', dropped: dropped + rules };
}
