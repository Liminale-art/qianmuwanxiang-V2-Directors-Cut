// 阅读页的高亮规则：按关键词、正则或内容类别（引用、注号、章末注释）给正文换字色、铺荧光、画线。只是显示，不进笔记，也不改书。
// 规则存 coread.readerRules：[{ id, name, on, kind, pattern, style, color, pic?, theme? }]，color 为空＝跟随强调色；
// pic＝底图 { key, slice, pad }（图在本机附属仓，画法见 -hl-pics.js）；theme＝只在这套主题下用（主题 id），没有就是全局。
// 匹配在 Worker 里跑（与导入同一个 Worker 文件、另开一份），一条规则超时就本次阅读里停用它并提示。
import { READER_QUOTE_RE } from './qianmu-reader-anchor.js';
import { BG_KEY } from './qianmu-reader-theme-look.js';

export const RULE_LIMIT = 20, RULE_HITS = 2000, RULE_TIMEOUT_MS = 1200;
export const RULE_STYLES = Object.freeze([['color', '字色'], ['mark', '荧光'], ['underline', '直线'], ['wavy', '波浪'], ['pic', '底图']]);
/** 底图的两个数：slice＝边角占图的百分之几（0＝整张拉伸），pad＝四周多出一行高的百分之几。 */
export const RULE_PIC = Object.freeze({ slice: [0, 45, 0], pad: [0, 60, 10] });
const KINDS = new Set(['word', 'regex', 'quote', 'noteref', 'endnote']), STYLES = new Set(RULE_STYLES.map(([id]) => id));
/** 按页面上的元素认、不用匹配文字的两类。 */
export const ELEMENT_KINDS = Object.freeze({ noteref: '[data-qm-noteref]', endnote: '.qm-endnotes,.qm-footin' });
export const RULE_TEMPLATES = Object.freeze([
  { id: 'quote', name: '引用', kind: 'quote', style: 'color' },
  { id: 'noteref', name: '注号', kind: 'noteref', style: 'color' },
  { id: 'endnote', name: '章末注释', kind: 'endnote', style: 'color' },
  { id: 'bracket', name: '括号里的字', kind: 'regex', pattern: '（[^（）\\n]{1,200}）|\\([^()\\n]{1,200}\\)', style: 'color' },
  { id: 'noteline', name: '注释段落', kind: 'regex', pattern: '^[ \\t　]*(?:\\[\\d+\\]|［\\d+］|〔\\d+〕|[①-⑳]|注[:：]).*$', style: 'color' },
  { id: 'title', name: '书名号', kind: 'regex', pattern: '《[^《》\\n]{1,60}》', style: 'underline' },
  { id: 'word', name: '关键词', kind: 'word', pattern: '', style: 'mark' },
  { id: 'regex', name: '正则', kind: 'regex', pattern: '', style: 'mark' },
]);
const HEX = /^#[0-9a-f]{6}$/i, THEME = /^[\w-]{1,40}$/;
function normalizePic(value) {
  if (typeof value?.key !== 'string' || !BG_KEY.test(value.key)) return null;
  const out = { key: value.key };
  for (const [name, [min, max, def]] of Object.entries(RULE_PIC)) { const n = Number(value[name] ?? def); out[name] = Number.isFinite(n) ? Math.round(Math.max(min, Math.min(max, n))) : def; }
  return out;
}
/** 全局与每套主题各自最多 20 条。 */
export function normalizeReaderRules(list) {
  const out = [], seen = new Set(), count = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const id = String(item?.id || '').slice(0, 40);
    if (!/^[\w-]+$/.test(id) || seen.has(id) || !KINDS.has(item.kind)) continue;
    const theme = THEME.test(item.theme || '') ? item.theme : '', pic = normalizePic(item.pic), n = count.get(theme) || 0;
    if (n >= RULE_LIMIT) continue;
    seen.add(id); count.set(theme, n + 1);
    out.push({ id, name: String(item.name || '').trim().slice(0, 16) || '高亮', on: item.on !== false, kind: item.kind,
      pattern: item.kind === 'word' || item.kind === 'regex' ? String(item.pattern || '').slice(0, 500) : '', style: STYLES.has(item.style) ? item.style : 'color', color: HEX.test(item.color || '') ? item.color.toLowerCase() : '', ...(pic ? { pic } : {}), ...(theme ? { theme } : {}) });
  }
  return out;
}
/** 此刻起作用的规则：全局的，加上这套主题自己的。 */
export const rulesFor = (list, themeId) => normalizeReaderRules(list).filter(rule => !rule.theme || rule.theme === themeId);
export const ruleImageKeys = list => normalizeReaderRules(list).map(rule => rule.pic?.key).filter(Boolean);
export const ruleVar = id => `--rd-rule-${id}`;
/** 正则写得对不对：对的返回空串，不对的返回浏览器给的原因。 */
export function ruleError(rule) {
  if (rule.kind !== 'regex' || !rule.pattern) return '';
  try { new RegExp(rule.pattern, 'gmu'); return ''; } catch (error) { if (error instanceof SyntaxError) return error.message; throw error; }
}
const matcher = rule => {
  if (rule.kind === 'quote') return new RegExp(READER_QUOTE_RE.source, 'g');
  if (!rule.pattern || ELEMENT_KINDS[rule.kind]) return null;
  // 关键词：空格、逗号、顿号隔开的几个词，长的先认
  if (rule.kind === 'word') { const words = rule.pattern.split(/[\s,，、]+/).filter(Boolean).sort((a, b) => b.length - a.length); return words.length ? new RegExp(words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi') : null; }
  return ruleError(rule) ? null : new RegExp(rule.pattern, 'gmu');
};
/** 一条规则在一章里的命中 [[from, to]]；空命中跳过，最多 2000 处。 */
export function matchRule(text, rule) {
  const re = matcher(rule), out = [];
  if (!re) return out;
  for (let m = re.exec(text); m && out.length < RULE_HITS; m = re.exec(text)) { if (m[0]) out.push([m.index, m.index + m[0].length]); else re.lastIndex += 1; }
  return out;
}

/**
 * 给书视图用：marks(ch) 立刻给出已经算好的（没算好的先空着，算好后叫 ready() 重画）。
 * host：{ rules() → 原始列表, text(ch) → 本章投影文字, run(payload, timeoutMs) → Promise<命中>, ready(), slow(rule), warn(message, error) }
 */
export function createRuleMarks(host) {
  const cache = new Map(), paused = new Set();   // `${章}|${类}|${式样}` → 命中；停用的按式样记，改了写法就重新试
  let bookId = null;
  const keyOf = rule => `${rule.kind}|${rule.pattern}`;
  async function compute(key, rule, text) {
    try { cache.set(key, await host.run({ text, rule }, RULE_TIMEOUT_MS)); }
    catch (error) {
      cache.set(key, []);
      if (error?.code === 'TXT_RULE_TIMEOUT') { if (!paused.has(keyOf(rule))) { paused.add(keyOf(rule)); host.slow(rule); } } else host.warn('reader rule', error);
      return;
    }
    host.ready();
  }
  return {
    marks(book, ch) {
      if (book !== bookId) { cache.clear(); bookId = book; }
      const out = [];
      for (const [order, rule] of normalizeReaderRules(host.rules()).entries()) {
        if (!rule.on || paused.has(keyOf(rule))) continue;
        const paint = { rule: order + 1, hlStyle: rule.style, color: rule.color };
        if (rule.style === 'pic') { if (!rule.pic) continue; paint.pic = { name: ruleVar(rule.id), slice: rule.pic.slice, pad: rule.pic.pad }; }
        if (ELEMENT_KINDS[rule.kind]) { out.push({ ...paint, element: ELEMENT_KINDS[rule.kind] }); continue; }
        const key = `${ch}|${keyOf(rule)}`, hits = cache.get(key);
        if (hits) for (const [from, to] of hits) out.push({ ...paint, from, to });
        else if (hits === undefined) { cache.set(key, null); void compute(key, rule, host.text(ch)); }
      }
      if (cache.size > 200) for (const key of [...cache.keys()].slice(0, 100)) cache.delete(key);
      return out;
    },
  };
}
