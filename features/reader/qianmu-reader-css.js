// 书内 CSS 的重建式白名单净化（自写解析，浏览器、Worker、node 测试同一条路）。
// 不信任书里的任何样式：逐条解析、逐条校验后重新拼出，校验不过的整条丢掉。规则见方案 3.3：
// 不准有外链（url 只认书内资源，改写成 qm-img:n／qm-font:n 占位）、@import、position:fixed/absolute/sticky、
// z-index、transform 等会盖住界面或拖垮页面的属性；值里出现 expression(、javascript:、attr(、未登记的函数、
// 字符串外的反斜杠转义、尖括号的，整条丢。!important 去掉。字号 px／pt、rem、vh／vw 换成随阅读设置变化的变量。

const MAX_SELECTOR = 512;
export const MAX_CSS_RULES = 5000;
// 上限：超出的整条（整个内联样式、整张表）不收并记警告，不在词中间截断。全书的预算跨表累计（见 createCssBudget）。
export const CSS_LIMITS = Object.freeze({ value: 1024, inlineStyle: 4096, inlineDecls: 64, bookBytes: 4 * 1048576, bookRules: 20000 });
const OUR_VARS = new Set(['--qm-fs', '--qm-vh', '--qm-vw']);

/** 一本书的样式预算：导入时、渲染时各建一个，依次传给每张表的 sanitizeBookCss（ctx.budget）。 */
export function createCssBudget() {
  return { bytes: CSS_LIMITS.bookBytes, rules: CSS_LIMITS.bookRules };
}

// 允许的属性（值另有规则的在 VALUE_RULES 里）。
export const CSS_PROPERTIES = new Set([
  'color', 'background', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'font-variant-caps', 'font-variant-east-asian', 'font-variant-numeric', 'font-variant-ligatures',
  'letter-spacing', 'word-spacing', 'line-height', 'text-align', 'text-align-last', 'text-indent',
  'text-decoration', 'text-decoration-line', 'text-decoration-style', 'text-decoration-color', 'text-decoration-thickness', 'text-underline-offset', 'text-underline-position',
  'text-transform', 'text-emphasis', 'text-emphasis-style', 'text-emphasis-color', 'text-emphasis-position',
  'text-combine-upright', 'text-orientation', 'writing-mode', 'direction', 'unicode-bidi', 'vertical-align', 'white-space',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'margin-block', 'margin-block-start', 'margin-block-end', 'margin-inline', 'margin-inline-start', 'margin-inline-end',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'padding-block', 'padding-block-start', 'padding-block-end', 'padding-inline', 'padding-inline-start', 'padding-inline-end',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color', 'border-style', 'border-width',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-radius', 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'display', 'float', 'clear', 'list-style', 'list-style-type', 'list-style-position', 'list-style-image',
  'break-before', 'break-after', 'break-inside', 'page-break-before', 'page-break-after', 'page-break-inside', 'orphans', 'widows',
  'hyphens', 'box-sizing', 'opacity', 'overflow', 'quotes', 'counter-reset', 'counter-increment', 'counter-set', 'content',
  'table-layout', 'border-collapse', 'border-spacing', 'caption-side', 'object-fit', 'ruby-position', 'position', 'top', 'left', 'right', 'bottom',
]);

// 带厂商前缀、但有标准写法的：改名后照标准属性校验。其余 -webkit-*、-moz-*、-epub-* 一律丢。
const PREFIX_ALIASES = {
  '-webkit-text-emphasis': 'text-emphasis', '-webkit-text-emphasis-style': 'text-emphasis-style', '-webkit-text-emphasis-color': 'text-emphasis-color',
  '-webkit-text-emphasis-position': 'text-emphasis-position', '-epub-text-emphasis': 'text-emphasis', '-epub-text-emphasis-style': 'text-emphasis-style',
  '-epub-text-emphasis-color': 'text-emphasis-color', '-epub-text-emphasis-position': 'text-emphasis-position',
  '-webkit-text-orientation': 'text-orientation', '-epub-text-orientation': 'text-orientation',
  '-webkit-writing-mode': 'writing-mode', '-epub-writing-mode': 'writing-mode',
  '-webkit-text-combine': 'text-combine-upright', '-epub-text-combine': 'text-combine-upright',
  '-webkit-hyphens': 'hyphens', '-epub-hyphens': 'hyphens',
};

// 值里允许出现的函数。url 另行处理（只认书内资源），var 只认千幕自己的三个变量。
export const CSS_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'calc', 'min', 'max', 'clamp', 'linear-gradient', 'radial-gradient',
  'repeating-linear-gradient', 'repeating-radial-gradient', 'counter', 'counters', 'url', 'var']);
const URL_PROPERTIES = new Set(['background', 'background-image', 'list-style', 'list-style-image']);

const KEYWORDS = {
  position: /^(static|relative)$/,
  display: /^(block|inline|inline-block|list-item|table|inline-table|table-row|table-cell|table-row-group|table-header-group|table-footer-group|table-column|table-column-group|table-caption|none|flex)$/,
  overflow: /^(hidden|visible)$/,
  float: /^(left|right|none|inline-start|inline-end)$/,
  'writing-mode': /^(horizontal-tb|vertical-rl|vertical-lr|lr-tb|tb-rl|tb-lr)$/,
  'text-combine-upright': /^(none|all|horizontal|digits(\s+[2-4])?)$/,
};
const WRITING_MODE_ALIASES = { 'lr-tb': 'horizontal-tb', 'tb-rl': 'vertical-rl', 'tb-lr': 'vertical-lr' };
const MEDIA_PART = /^\s*(?:(?:only|not)\s+)?(?:(?:all|screen|print)\b\s*)?(?:(?:and\s*)?\(\s*(?:(?:min|max)-)?(?:width|height|device-width|device-height|aspect-ratio|orientation|prefers-color-scheme)\s*:\s*[\w.\/\s-]+\)\s*)*$/i;
const SUPPORTS_COND = /^[\w\s():.,%#-]*$/;

/* ---------- 词法：去注释，切出顶层语句 ---------- */

// 去掉字符串外的注释与 <!-- -->；遇到未闭合的字符串、注释时把剩下的截掉（坏样式不补救）。
function stripComments(text) {
  const s = String(text || '').replace(/\u0000/g, '');
  if (!/\/\*|<!--|-->|["']/.test(s)) return s;   // 常见情形：没有注释、没有字符串
  // 按段拼接，不逐字 +=（大表上快一个数量级）
  let out = '', from = 0, i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") { const end = stringEnd(s, i); if (end < 0) return out + s.slice(from, i); i = end + 1; continue; }
    if (c === '/' && s[i + 1] === '*') { const end = s.indexOf('*/', i + 2); out += s.slice(from, i); if (end < 0) return out; out += ' '; i = from = end + 2; continue; }
    if (c === '<' && s.startsWith('<!--', i)) { out += `${s.slice(from, i)} `; i = from = i + 4; continue; }
    if (c === '-' && s.startsWith('-->', i)) { out += `${s.slice(from, i)} `; i = from = i + 3; continue; }
    i++;
  }
  return out + s.slice(from);
}

// s[i] 是引号：返回配对引号下标；换行或到结尾都算未闭合（返回 -1）。
function stringEnd(s, i) {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === q) return j;
    if (c === '\n' || c === '\r' || c === '\f') return -1;
  }
  return -1;
}

/** 字符串外的 ()、[]、{} 是否配对（顺序也对）。净化后的输出拼在一起前都要过这一关，免得一处坏括号吞掉后面的样式。 */
export function bracketsBalanced(s) {
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'") { const end = stringEnd(s, i); if (end < 0) return false; i = end; continue; }
    if (c === '(' || c === '[' || c === '{') stack.push(c);
    else if (c === ')' || c === ']' || c === '}') { if (stack.pop() !== { ')': '(', ']': '[', '}': '{' }[c]) return false; }
  }
  return stack.length === 0;
}

const isIdentStart = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c >= 0x80;
const isIdentChar = c => isIdentStart(c) || (c >= 48 && c <= 57) || c === 45;
const isSpace = c => c === 32 || c === 9 || c === 10 || c === 13 || c === 12;

/**
 * 值里的函数：一遍线性扫描（以前的回溯正则在长标识符上是平方级）。函数名不在白名单里、url( 不闭合、
 * url 解析不到书内图时返回 null；否则函数名统一小写，url(...) 换成 onUrl 给的占位。文字里的字符串已换成占位。
 */
function rewriteFunctions(text, onUrl) {
  let out = '', i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    const next = i + 1 < n ? text.charCodeAt(i + 1) : 0;
    if (!(isIdentStart(c) || (c === 45 && (isIdentStart(next) || next === 45)))) { out += text[i]; i++; continue; }
    let j = i + 1;
    while (j < n && isIdentChar(text.charCodeAt(j))) j++;
    let k = j;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    if (text[k] !== '(') { out += text.slice(i, j); i = j; continue; }
    const name = text.slice(i, j).toLowerCase();
    if (!CSS_FUNCTIONS.has(name)) return null;
    if (name === 'url') {
      const close = text.indexOf(')', k + 1);
      if (close < 0) return null;
      const target = onUrl(text.slice(k + 1, close).trim());
      if (target == null) return null;
      out += `url(${target})`; i = close + 1; continue;
    }
    out += `${name}(`; i = k + 1;
  }
  return out;
}

// 外边距、首行缩进里的负值：一律换成有上限的普通长度。指数写法、数学函数里的减法或负因子量不出大小，整条不收；
// 唯一放行的是自己由 rem 换算出的 calc(var(--qm-fs)*-N)（N 不超过 2，渲染时再净化读回的就是这种）。
function negativeLengthsBounded(text) {
  if (/\d\.?\d*e[+-]?\d/i.test(text)) return false;
  const rest = text.replace(/calc\(var\(--qm-fs\)\*(-?\d*\.?\d+)\)/g, (m, num) => (Number(num) >= -2 ? ' 0 ' : m));
  if (/\b(?:calc|min|max|clamp)\(/.test(rest) && rest.replace(/var\(--qm-[a-z]+\)/g, '').includes('-')) return false;
  for (const m of rest.matchAll(/-(\d*\.?\d+)([a-z%]*)/gi)) if (toEm(-Number(m[1]), m[2].toLowerCase()) == null) return false;
  return true;
}

// 从 i 起找到本层的 '{'、';' 或 '}'（跳过字符串与括号）。
// 两个扫描都用正则跳到下一个要紧的字符（原生搜索），不逐字走 JS 循环；仍是线性。
const SCAN_SPECIAL = /["'(){};]/g, BLOCK_SPECIAL = /["'{}]/g;
function scanTo(s, i, stops) {
  let paren = 0;
  SCAN_SPECIAL.lastIndex = i;
  for (let m = SCAN_SPECIAL.exec(s); m; m = SCAN_SPECIAL.exec(s)) {
    const j = m.index, c = s[j];
    if (c === '"' || c === "'") { const end = stringEnd(s, j); if (end < 0) return -1; SCAN_SPECIAL.lastIndex = end + 1; continue; }
    if (c === '(') paren++;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (paren === 0 && stops.includes(c)) return j;
  }
  return -1;
}

// s[i] 是 '{'：返回配对 '}' 的下标（-1 未闭合）。
function blockEnd(s, i) {
  let depth = 0;
  BLOCK_SPECIAL.lastIndex = i;
  for (let m = BLOCK_SPECIAL.exec(s); m; m = BLOCK_SPECIAL.exec(s)) {
    const j = m.index, c = s[j];
    if (c === '"' || c === "'") { const end = stringEnd(s, j); if (end < 0) return -1; BLOCK_SPECIAL.lastIndex = end + 1; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return j; }
  }
  return -1;
}

/** 切成语句：[{type:'rule', prelude, body} | {type:'at', name, prelude, body:null|string}]。 */
export function parseCssStatements(text) {
  const s = stripComments(text);
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    if (s[i] === '}' || s[i] === ';') { i++; continue; }
    if (s[i] === '@') {
      const m = /^@(-?[A-Za-z][\w-]*)/.exec(s.slice(i, i + 64));
      const name = m ? m[1].toLowerCase() : '';
      const stop = scanTo(s, i + 1, ['{', ';', '}']);
      if (stop < 0) break;
      const prelude = s.slice(i + 1 + name.length, stop).trim();
      if (s[stop] !== '{') { out.push({ type: 'at', name, prelude, body: null }); i = stop + 1; continue; }
      const end = blockEnd(s, stop);
      if (end < 0) break;
      out.push({ type: 'at', name, prelude, body: s.slice(stop + 1, end) });
      i = end + 1; continue;
    }
    const stop = scanTo(s, i, ['{', ';', '}']);
    if (stop < 0) break;
    if (s[stop] !== '{') { i = stop + 1; continue; }
    const end = blockEnd(s, stop);
    if (end < 0) break;
    out.push({ type: 'rule', prelude: s.slice(i, stop).trim(), body: s.slice(stop + 1, end) });
    i = end + 1;
  }
  return out;
}

/** 声明块 → [[prop, value]]（prop 已小写，value 原样）。 */
export function parseDeclarations(body) {
  const s = stripComments(body);
  const out = [];
  let i = 0;
  while (i < s.length) {
    let stop = scanTo(s, i, [';', '{', '}']);
    if (stop < 0) stop = s.length;
    if (s[stop] === '{') { const end = blockEnd(s, stop); i = end < 0 ? s.length : end + 1; continue; }   // 声明里夹了块：整段跳过
    const decl = s.slice(i, stop);
    const colon = decl.indexOf(':');
    if (colon > 0) {
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const value = decl.slice(colon + 1).trim();
      if (/^-?[a-z][a-z0-9-]*$/.test(prop) && value) out.push([prop, value]);
    }
    i = stop + 1;
  }
  return out;
}

/* ---------- 值 ---------- */

// 把字符串换成占位，便于只在字符串外做检查与换算；restore 放回。
function maskStrings(value) {
  const strings = [];
  let out = '', i = 0;
  while (i < value.length) {
    const c = value[i];
    if (c === '"' || c === "'") {
      const end = stringEnd(value, i);
      if (end < 0) return null;
      strings.push(value.slice(i, end + 1));
      out += `\u0000${strings.length - 1}\u0000`; i = end + 1; continue;
    }
    out += c; i++;
  }
  return { text: out, restore: t => t.replace(/\u0000(\d+)\u0000/g, (_, n) => strings[Number(n)]), strings };
}

const round = n => Math.round(n * 10000) / 10000;

/** 长度 → em（近似，只用于和 2em 比大小）；认不出的单位返回 null。 */
function toEm(n, unit) {
  switch (unit) {
    case 'em': case 'rem': return n;
    case 'px': return n / 16;
    case 'pt': return n / 12;
    case 'pc': return n;
    case 'ex': case 'ch': return n / 2;
    case '': return n === 0 ? 0 : null;
    default: return null;
  }
}

/**
 * 校验并改写一条声明的值。返回改写后的值，或 null（整条丢）。
 * ctx: { prop, pseudo:boolean（选择器带 ::before/::after）, pre:boolean（选择器指向 pre）, rootBox:boolean（选择器就是 html/body）,
 *        relative:boolean（同一条规则里 position:relative）, resolveUrl(url) → 'qm-img:n' | null }
 */
export function sanitizeCssValue(rawValue, ctx) {
  let value = String(rawValue).replace(/!\s*important\s*$/i, '').trim();
  if (!value || value.length > CSS_LIMITS.value) return null;
  // 尖括号、花括号、分号在值里只可能来自拼接攻击（存下的样式哪怕被放进 <style> 也拆不开标签）
  if (/[<>{};\u0000]/.test(value)) return null;
  if (/javascript:|vbscript:|expression\s*\(|-moz-binding|behavior/i.test(value)) return null;
  const masked = maskStrings(value);
  if (!masked) return null;
  let text = masked.text;
  if (text.includes('\\')) return null;                         // 字符串外的转义可拼出 url(、expression( 等，整条不收
  if (!bracketsBalanced(text)) return null;                     // 不配对的括号会吞掉后面的规则
  // 函数：名字在白名单内；url 只认书内资源并改写成占位
  let failed = false, hasUrl = false;
  text = rewriteFunctions(text, arg => {
    hasUrl = true;
    let raw = arg;
    const sm = /^\u0000(\d+)\u0000$/.exec(raw);
    if (sm) raw = masked.strings[Number(sm[1])].slice(1, -1);
    else if (/\u0000/.test(raw)) return null;
    const target = typeof ctx.resolveUrl === 'function' ? ctx.resolveUrl(raw) : null;
    return target && /^qm-img:\d+$/.test(target) ? target : null;
  });
  if (text == null || (hasUrl && !URL_PROPERTIES.has(ctx.prop))) return null;
  if (/^(margin|text-indent)/.test(ctx.prop) && !negativeLengthsBounded(text)) return null;
  // url 之外的字符串只在几种属性里有意义（内容、引号、字体名、着重号）
  if (/\u0000\d+\u0000/.test(text) && !/^(content|quotes|font-family|text-emphasis|text-emphasis-style)$/.test(ctx.prop)) return null;
  // var 只认千幕自己的变量，不许带回退值
  if (/\bvar\(/.test(text)) {
    for (const m of text.matchAll(/\bvar\(([^)]*)\)/g)) if (!OUR_VARS.has(m[1].trim())) return null;
  }
  const lower = text.toLowerCase().trim();
  const keywordRule = KEYWORDS[ctx.prop];
  if (keywordRule && !keywordRule.test(lower)) return null;
  if (ctx.prop === 'writing-mode') text = WRITING_MODE_ALIASES[lower] || lower;
  if (ctx.prop === 'text-combine-upright' && lower === 'horizontal') text = 'all';
  if (ctx.prop === 'white-space') {
    if (/^(normal|nowrap)$/.test(lower)) { /* 任何元素都行 */ }
    else if (/^(pre|pre-wrap)$/.test(lower) && ctx.pre) { /* 只在 pre 上 */ }
    else return null;
  }
  if (/^(top|left|right|bottom)$/.test(ctx.prop)) {
    if (!ctx.relative) return null;
    const m = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(lower);
    if (!m) return null;
    const em = toEm(Number(m[1]), m[2].toLowerCase());
    if (em == null || Math.abs(em) > 2) return null;
  }
  if (ctx.prop === 'opacity') { const n = Number(lower); if (!Number.isFinite(n) || n < 0 || n > 1) return null; }
  if (ctx.prop === 'content') {
    if (!ctx.pseudo) return null;
    const rest = text.replace(/\u0000\d+\u0000/g, ' ').replace(/\bcounters?\([^)]*\)/g, ' ').trim();
    if (rest && !/^((open-quote|close-quote|no-open-quote|no-close-quote|none|normal)\s*)+$/i.test(rest)) return null;
  }
  if (ctx.prop === 'quotes') {
    const rest = text.replace(/\u0000\d+\u0000/g, ' ').trim();
    if (rest && !/^(none|auto)$/i.test(rest)) return null;
  }
  if ((ctx.prop === 'background-image' || ctx.prop === 'list-style-image') && !/^(none|url\(qm-img:\d+\)|(repeating-)?(linear|radial)-gradient\(.*\))$/i.test(text.trim())) return null;
  // 换算：rem 一律、px／pt 只在字号里换成随字号变化的变量；vh／vw 换成页面变量；负值不小于 -2em
  text = text.replace(/(^|[\s,(/])(-?\d*\.?\d+)(rem|px|pt|vh|vw|em|ex|ch|pc|%)?(?=$|[\s,)/])/gi, (m, lead, num, unitRaw = '') => {
    const unit = unitRaw.toLowerCase(), n = Number(num);
    if (!Number.isFinite(n)) { failed = true; return m; }
    if (/^(margin|text-indent)/.test(ctx.prop) && n < 0) {
      if (unit === '%') { failed = true; return m; }
      const em = toEm(n, unit === 'vh' || unit === 'vw' ? '' : unit);
      if (em == null) { failed = true; return m; }
      if (em < -2) return `${lead}-2em`;
    }
    if (unit === 'rem') return `${lead}calc(var(--qm-fs)*${round(n)})`;
    if (unit === 'vh') return `${lead}calc(var(--qm-vh)*${round(n)})`;
    if (unit === 'vw') return `${lead}calc(var(--qm-vw)*${round(n)})`;
    if (ctx.prop === 'font-size' && unit === 'px') return `${lead}calc(var(--qm-fs)*${round(n / 16)})`;
    // 渲染时：小尺寸（≤64px，多是字形图、角标）跟着字号走，书是按 16px 正文排的
    if (ctx.scalePx && unit === 'px' && Math.abs(n) <= 64 && n !== 0 && /^(?:min-|max-)?(?:width|height)$/.test(ctx.prop)) return `${lead}calc(var(--qm-fs)*${round(n / 16)})`;
    if (ctx.prop === 'font-size' && unit === 'pt') return `${lead}calc(var(--qm-fs)*${round(n / 12)})`;
    return m;
  });
  if (failed) return null;
  if (ctx.rootBox && /^(margin|padding)-(left|right|inline|inline-start|inline-end)$/.test(ctx.prop)) {
    // 正文容器左右留白有上限，免得书把版心挤窄（左右内外边距合计约不超过 10%）
    for (const part of lower.split(/\s+/)) {
      const m = /^(-?\d*\.?\d+)([a-z%]*)$/.exec(part);
      if (part === 'auto' || part === '0') continue;
      if (!m) return null;
      const n = Number(m[1]), unit = m[2];
      if (unit === '%' ? n > 2.5 : (toEm(n, unit) ?? Infinity) > 0.5) return null;
    }
  }
  const out = masked.restore(text).trim();
  // 换算会把值拉长；超过上限的导入时就不收，渲染时读回的值才不会被同一条上限丢掉（两次净化结果一致）
  return out.length > CSS_LIMITS.value ? null : out;
}

// 盒模型简写在正文容器上展开成四边，以便逐边限宽。
function expandBox(prop, value) {
  const parts = value.trim().split(/\s+/);
  if (parts.length < 1 || parts.length > 4) return null;
  const [t, r = t, b = t, l = r] = parts;
  return [[`${prop}-top`, t], [`${prop}-right`, r], [`${prop}-bottom`, b], [`${prop}-left`, l]];
}

/** 一组声明 → 净化后的声明串（不含花括号）。selectorInfo 见 sanitizeCssValue 的 ctx。 */
export function sanitizeDeclarations(decls, selectorInfo = {}) {
  const relative = decls.some(([p, v]) => p === 'position' && /^relative\b/i.test(v.trim()));
  const out = [];
  for (let [prop, value] of decls) {
    if (PREFIX_ALIASES[prop]) prop = PREFIX_ALIASES[prop];
    if (!CSS_PROPERTIES.has(prop)) continue;
    let list = [[prop, value]];
    if (selectorInfo.rootBox && (prop === 'margin' || prop === 'padding')) list = expandBox(prop, value.replace(/!\s*important\s*$/i, '')) || [];
    for (const [p, v] of list) {
      const clean = sanitizeCssValue(v, { ...selectorInfo, prop: p, relative });
      if (clean != null && clean !== '') out.push(`${p}:${clean}`);
    }
  }
  return out.join(';');
}

/**
 * 元素 style 属性：没有选择器，不许 content，white-space 的 pre 只在 pre 元素上。
 * 长于 CSS_LIMITS.inlineStyle 或多于 CSS_LIMITS.inlineDecls 条声明的整个不收，返回 null（调用方记警告）。
 */
export function sanitizeInlineStyle(text, tag = '', resolveUrl = null) {
  const source = String(text || '');
  if (source.length > CSS_LIMITS.inlineStyle) return null;
  const decls = parseDeclarations(source);
  if (decls.length > CSS_LIMITS.inlineDecls) return null;
  const out = sanitizeDeclarations(decls, { pseudo: false, pre: tag === 'pre', rootBox: false, resolveUrl });
  return out.length > CSS_LIMITS.inlineStyle ? null : out;
}

/* ---------- 选择器 ---------- */

/**
 * 改写一条选择器列表；不收的返回 null。html／body／:root 换成 .qm-html／.qm-body（书的样式只作用在影子根里的
 * 两层容器上），#id 换成按「d<文档>-id」结尾匹配（导入时 id 都加了文档前缀）。
 */
export function sanitizeSelector(raw) {
  const selector = String(raw || '').trim();
  if (!selector || selector.length > MAX_SELECTOR) return null;
  if (/[\\<{}@;\u0000]|:host|::?part\b|::?slotted\b|::?cue\b|::?highlight\b|:has\(/i.test(selector)) return null;
  const masked = maskStrings(selector);
  if (!masked) return null;
  let text = masked.text;
  if (!bracketsBalanced(text)) return null;
  // 影子根里千幕自己的节点（qm-book-root、划线层、单元外壳、data-qm-* 标记）书的样式碰不到
  if (/\[\s*data-qm-/i.test(text)) return null;
  text = text.replace(/:root\b/gi, '.qm-html');
  text = text.replace(/(^|[\s>+~,(])(html|body)(?=$|[\s>+~,.:#[)])/gi, (m, lead, name) => `${lead}.qm-${name.toLowerCase()}`);
  for (const m of text.matchAll(/(\.qm-html)?\.(-?[_a-zA-Z -￿][\w -￿-]*)/gi)) {
    const cls = m[2];
    if (!/^qm-/i.test(cls) || cls === 'qm-html' || cls === 'qm-body' || (m[1] && /^qm-d\d{1,6}$/.test(cls))) continue;
    return null;
  }
  // .qm-html／.qm-body 后面接 ~ 或 +：够到别的文档的外壳，跳出单个文档的样式范围
  if (/\.qm-(?:html|body)\b[^\s>+~,]*\s*[~+]/.test(text)) return null;
  text = text.replace(/#(-?[_a-zA-Z -￿][\w -￿-]*)/g, (m, id) => `[id$="-${id}"]`);
  return masked.restore(text).replace(/\s+/g, ' ').trim();
}

const PSEUDO_RE = /::?(before|after)\b/i;

// 选择器列表按顶层逗号切开（:is(a,b)、[title="a,b"] 里的逗号不算）。
function splitSelectorList(selector) {
  const parts = [];
  let depth = 0, from = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === '"' || c === "'") { const end = stringEnd(selector, i); if (end < 0) break; i = end; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { parts.push(selector.slice(from, i).trim()); from = i + 1; }
  }
  parts.push(selector.slice(from).trim());
  return parts;
}

function selectorInfoOf(selector, resolveUrl) {
  const parts = splitSelectorList(selector);
  return {
    pseudo: parts.every(p => PSEUDO_RE.test(p)),
    pre: parts.every(p => /(^|[\s>+~])pre(?=$|[\s.:#[])/i.test(p)),
    rootBox: parts.some(p => /^\.qm-(html|body)$/.test(p)),
    resolveUrl,
  };
}

/**
 * 只管一个文档的样式（文档里自带的 <style>）：每条选择器限在 .qm-html.<scope> 之下。
 * scope 形如 qm-d5；渲染时这个文档的 qm-html 外层带同名类。
 */
export function scopeSelector(selector, scope) {
  if (!scope || !/^qm-d\d{1,6}$/.test(scope)) return selector;
  return splitSelectorList(selector).map(p => {
    if (/^\.qm-html(?=$|[\s>+~.:#[])/.test(p)) return p.replace(/^\.qm-html/, `.qm-html.${scope}`);
    return `.qm-html.${scope} ${p}`;
  }).join(',');
}

/* ---------- 整张表 ---------- */

/** 抽出 @font-face：[{family, weight, style, src:[url…]}]（url 原样，由调用方解析成书内字体）。 */
export function collectFontFaces(text) {
  const faces = [];
  const visit = statements => {
    for (const st of statements) {
      if (st.type !== 'at') continue;
      if (st.name === 'font-face' && st.body != null) {
        const face = { family: '', weight: 'normal', style: 'normal', src: [] };
        for (const [prop, value] of parseDeclarations(st.body)) {
          if (prop === 'font-family') face.family = value.replace(/^["']|["']$/g, '').trim();
          else if (prop === 'font-weight' && /^(normal|bold|[1-9]00)$/i.test(value.trim())) face.weight = value.trim().toLowerCase();
          else if (prop === 'font-style' && /^(normal|italic|oblique)$/i.test(value.trim())) face.style = value.trim().toLowerCase();
          else if (prop === 'src') for (const m of value.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)) face.src.push(m[2].trim());
        }
        if (face.family && face.src.length) faces.push(face);
      } else if ((st.name === 'media' || st.name === 'supports') && st.body != null) visit(parseCssStatements(st.body));
    }
  };
  visit(parseCssStatements(text));
  return faces;
}

/** font-family 值里的书内字体名换成带命名空间的名字；通用名与系统字体名原样。 */
function mapFontFamilies(value, familyMap) {
  if (!familyMap || !familyMap.size) return value;
  return value.split(',').map(part => {
    const name = part.trim().replace(/^["']|["']$/g, '').trim().toLowerCase();
    const mapped = familyMap.get(name);
    return mapped ? `"${mapped}"` : part.trim();
  }).join(',');
}

/**
 * 净化一张书内样式表。ctx: { resolveUrl(url) → 'qm-img:n' | null, familyMap: Map<小写原名, 新名>, warn(text), embeddedFontsOnly,
 *   scope（只管一个文档时：qm-d<下标>）, scalePx（渲染时：≤64px 的宽高随字号缩放） }
 * 返回净化后的 CSS 串（@font-face 已抽走，由调用方注册字体）。
 */
export function sanitizeBookCss(text, ctx = {}) {
  let rules = 0, truncated = false, bookTruncated = false, longSelectors = 0;
  const warn = typeof ctx.warn === 'function' ? ctx.warn : () => {};
  const budget = ctx.budget || createCssBudget();
  const source = String(text || '');
  if (source.length > budget.bytes) {
    // 整张表不收（不在规则中间截断）
    warn(`全书样式超过 ${Math.round(CSS_LIMITS.bookBytes / 1048576)} MB，超出的样式表未收`);
    return '';
  }
  budget.bytes -= source.length;
  const emitRules = (statements, depth) => {
    let out = '';
    for (const st of statements) {
      if (rules >= MAX_CSS_RULES) { truncated = true; break; }
      if (budget.rules <= 0) { bookTruncated = true; break; }
      if (st.type === 'rule') {
        const plain = sanitizeSelector(st.prelude);
        if (!plain) { if (st.prelude.length > MAX_SELECTOR) longSelectors++; continue; }
        const selector = scopeSelector(plain, ctx.scope);
        const info = { ...selectorInfoOf(plain, ctx.resolveUrl), scalePx: !!ctx.scalePx };
        let decls = parseDeclarations(st.body).map(([p, v]) => (p === 'font-family' ? [p, mapFontFamilies(v, ctx.familyMap)] : [p, v]));
        // 渲染时：只写了 serif 这类通用名、没带字体文件的 font-family 不要，正文用阅读字体（方案 5.7）
        if (ctx.embeddedFontsOnly) decls = decls.filter(([p, v]) => p !== 'font-family' || /["']?qmf-[\w-]+/.test(v));
        const body = sanitizeDeclarations(decls, info);
        rules++; budget.rules--;
        if (body) out += `${selector}{${body}}`;
      } else if (st.type === 'at' && st.body != null && depth < 4) {
        if (st.name === 'media') {
          if (!st.prelude.split(',').every(part => MEDIA_PART.test(part))) continue;
          const inner = emitRules(parseCssStatements(st.body), depth + 1);
          if (inner) out += `@media ${st.prelude.replace(/\s+/g, ' ').trim()}{${inner}}`;
        } else if (st.name === 'supports') {
          if (!SUPPORTS_COND.test(st.prelude) || !bracketsBalanced(st.prelude) || /url|var|expression|attr/i.test(st.prelude)) continue;
          const inner = emitRules(parseCssStatements(st.body), depth + 1);
          if (inner) out += `@supports ${st.prelude.replace(/\s+/g, ' ').trim()}{${inner}}`;
        }
        // @font-face 另行注册；@import @page @keyframes @namespace @layer 及其他一律丢
      }
    }
    return out;
  };
  const css = emitRules(parseCssStatements(source), 0);
  if (truncated) warn(`样式规则超过 ${MAX_CSS_RULES} 条，后面的未收`);
  if (bookTruncated) warn(`全书样式规则超过 ${CSS_LIMITS.bookRules} 条，后面的未收`);
  if (longSelectors) warn(`有 ${longSelectors} 条选择器过长，未收`);
  // 每张表单独把关：拼出来的括号不配对（不该发生）就整张不收，免得与别的表拼在一起时吞掉它们
  if (!bracketsBalanced(css)) { warn('有样式表结构异常，未收'); return ''; }
  return css;
}
