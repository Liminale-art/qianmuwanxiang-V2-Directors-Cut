// 故事成书：当前聊天的楼层 → 书（用户 12-16 定：只收正文，能当纯小说读）。
// 楼层先过「正文收藏」的标签规则、再走 ST 自己的格式化，最后只留文字层的标记；分章后拼成内存 EPUB，
// 交给 parseEpubBook，之后与别的书完全一样。本模块不读设置、不碰界面，宿主注入格式化与规则。
import { applyTextCollectionTagRules } from '../text-collection/qianmu-text-collection-markup.js';
import { childrenOf, createSlicer, nameOf, stripXmlInvalid, textContentOf, TEXT, CDATA, ELEMENT } from './qianmu-reader-tree.js';
import { buildVirtualEpub, docHref, esc, xhtmlDocument } from './qianmu-reader-virtual-epub.js';

export const STORY_PARSER_VERSION = 1;
export const STORY_TAG = '故事';
const DAY_CHAPTER_MAX = 30000;      // 一天写得特别多时再按楼层拆
const FLOOR_STEPS = Object.freeze([10, 20, 50]);
const DEFAULT_STEP = 20;

const DROPPED = new Set(['script', 'style', 'template', 'noscript', 'head', 'title', 'svg', 'math', 'button', 'input', 'select', 'textarea',
  'iframe', 'video', 'audio', 'canvas', 'object', 'embed', 'img', 'picture', 'link', 'meta']);
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'details', 'summary', 'center', 'form', 'fieldset',
  'blockquote', 'pre', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'figure', 'figcaption', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const INLINE = { em: 'em', i: 'em', strong: 'strong', b: 'strong', del: 'del', s: 's', sup: 'sup', sub: 'sub', ruby: 'ruby', rt: 'rt', rp: 'rp' };
const isText = node => node.nodeType === TEXT || node.nodeType === CDATA;
const textOf = node => node.data ?? node.nodeValue ?? '';
const plain = xml => xml.replace(/<[^>]*>/g, '');
const hasWords = xml => /[^\s\u00a0\u200b]/.test(plain(xml));

function inline(node) {
  if (isText(node)) return esc(stripXmlInvalid(textOf(node)));
  if (node.nodeType !== ELEMENT) return '';
  const name = nameOf(node);
  if (DROPPED.has(name)) return '';
  if (name === 'br') return '<br/>';
  const inner = childrenOf(node).map(inline).join('');
  return INLINE[name] && inner ? `<${INLINE[name]}>${inner}</${INLINE[name]}>` : inner;
}
const containsBlock = node => childrenOf(node).some(child => child.nodeType === ELEMENT && !DROPPED.has(nameOf(child)) && (BLOCKS.has(nameOf(child)) || containsBlock(child)));

/** 格式化后的一层（解析好的根节点）→ 干净的 XHTML 片段。聊天里一行就是一段，段内换行拆成段。 */
export function storyFloorXhtml(root) {
  const out = [];
  let line = '';
  const flush = () => { if (hasWords(line)) out.push(`<p>${line.trim()}</p>`); line = ''; };
  const walk = node => {
    for (const child of childrenOf(node)) {
      if (isText(child)) { line += inline(child); continue; }
      if (child.nodeType !== ELEMENT) continue;
      const name = nameOf(child);
      if (DROPPED.has(name)) continue;
      if (name === 'br') { flush(); continue; }
      if (!BLOCKS.has(name) && !containsBlock(child)) { line += inline(child); continue; }
      flush();
      if (name === 'hr') out.push('<hr/>');
      else if (/^h[1-6]$/.test(name)) { const text = inline(child); if (hasWords(text)) out.push(`<p><strong>${text.trim()}</strong></p>`); }
      else if (name === 'ul' || name === 'ol') {
        const items = childrenOf(child).filter(item => nameOf(item) === 'li').map(inline).filter(hasWords);
        if (items.length) out.push(`<${name}>${items.map(item => `<li>${item.trim()}</li>`).join('')}</${name}>`);
      } else if (name === 'tr') {
        const cells = childrenOf(child).filter(cell => cell.nodeType === ELEMENT).map(inline).filter(hasWords);
        if (cells.length) out.push(`<p>${cells.map(cell => cell.trim()).join('　')}</p>`);
      } else if (name === 'pre') {
        // 代码块里装的网页（状态栏、卡片）不是正文；普通文字照行收
        const text = stripXmlInvalid(textContentOf(child));
        if (!/<\/?[a-z][^>]*>/i.test(text)) for (const row of text.split(/\r?\n/)) if (row.trim()) out.push(`<p>${esc(row.trim())}</p>`);
      } else if (name === 'blockquote') {
        const at = out.length; walk(child); flush();
        const inner = out.splice(at).join('');
        if (inner) out.push(`<blockquote>${inner}</blockquote>`);
      } else { walk(child); flush(); }
    }
  };
  walk(root); flush();
  while (out[0] === '<hr/>') out.shift();
  while (out[out.length - 1] === '<hr/>') out.pop();
  return out.join('');
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** ST 各版本写过的发送时间 → 本地日子 { y, m, d }；认不出为 null。 */
export function storyDay(value) {
  const local = date => (Number.isFinite(date.getTime()) ? { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() } : null);
  if (value instanceof Date) return local(value);
  if (typeof value === 'number' || /^\d{12,14}$/.test(String(value || ''))) return local(new Date(Number(value)));
  const text = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return local(new Date(text));
  const day = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { y, m, d } : null);
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\D|$)/.exec(text);
  if (match) return day(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^([a-z]+) (\d{1,2}), (\d{4})/i.exec(text);
  return match ? day(Number(match[3]), MONTHS.indexOf(match[1].toLowerCase()) + 1, Number(match[2])) : null;
}

const DIGITS = '〇一二三四五六七八九';
const cn = n => (n < 10 ? DIGITS[n] : `${n >= 20 ? DIGITS[Math.floor(n / 10)] : ''}十${n % 10 ? DIGITS[n % 10] : ''}`);
// 章号：一百以上写「一百零二」「一百一十」
const chapterNo = n => {
  if (n < 100) return cn(n);
  if (n > 999) return String(n);
  const rest = n % 100;
  return `${DIGITS[Math.floor(n / 100)]}百${!rest ? '' : rest < 10 ? `零${DIGITS[rest]}` : rest < 20 ? `一${cn(rest)}` : cn(rest)}`;
};
const dayKey = day => (day ? `${day.y}-${day.m}-${day.d}` : '');

/**
 * 聊天楼层 → [{ floor（从 1 数）, user, name, day, xhtml, chars, text }]。空层、用户自己隐藏的楼层不收；忆幕藏起来的照收。
 * format(raw, message, index) → HTML 串；parseHtml(html) → Document。
 */
export async function collectStoryFloors(chat, { tagRules, format, parseHtml, pause = createSlicer(), onProgress = () => {} }) {
  const floors = [], list = [...chat];
  for (let index = 0; index < list.length; index++) {
    const message = list[index];
    if (message && typeof message.mes === 'string' && (message.is_system !== true || message.extra?.yimu_hidden === true)) {
      const raw = applyTextCollectionTagRules(message.mes, tagRules);
      const html = raw ? format(raw, message, index) : '';
      const doc = html ? parseHtml(`<!DOCTYPE html><html><head><title></title></head><body>${html}</body></html>`) : null;
      const xhtml = doc ? storyFloorXhtml(doc.body || doc.documentElement) : '';
      if (xhtml) {
        const text = plain(xhtml.replace(/<\/(?:p|li)>/g, '\n'));
        floors.push({ floor: index + 1, user: message.is_user === true, name: String(message.name || ''), day: storyDay(message.send_date), xhtml, chars: text.length, text });
      }
    }
    onProgress({ done: index + 1, total: list.length });
    await pause();
  }
  return floors;
}

export const storyHasDays = floors => floors.some(floor => floor.day);

/** options: { split: 'day' | 每章层数, you: 收不收用户说的话, from, to } → [{ title, floors }] */
export function storyChapters(floors, options = {}) {
  const from = Number(options.from) || 1, to = Number(options.to) || Infinity;
  const kept = floors.filter(floor => floor.floor >= from && floor.floor <= to && (options.you !== false || !floor.user));
  if (!kept.length) return [];
  if (options.split !== 'day' || !storyHasDays(kept)) {
    const step = Number(options.split) > 0 ? Number(options.split) : DEFAULT_STEP, groups = new Map();
    for (const floor of kept) {
      const at = Math.floor((floor.floor - from) / step);
      if (!groups.has(at)) groups.set(at, []);
      groups.get(at).push(floor);
    }
    return [...groups.values()].map((group, index) => ({ title: `第${chapterNo(index + 1)}章`, floors: group }));
  }
  // 没有时间的楼层跟着前一层；开头几层没有时间就跟着第一个有时间的
  let current = kept.find(floor => floor.day).day;
  const days = [];
  for (const floor of kept) {
    if (floor.day) current = floor.day;
    const last = days[days.length - 1];
    if (last && dayKey(last.day) === dayKey(current)) last.floors.push(floor); else days.push({ day: current, floors: [floor] });
  }
  const years = new Set(days.map(item => item.day.y)).size > 1;
  return days.flatMap(({ day, floors: group }) => {
    const title = `${years ? `${[...String(day.y)].map(digit => DIGITS[digit]).join('')}年` : ''}${cn(day.m)}月${cn(day.d)}日`;
    const total = group.reduce((sum, floor) => sum + floor.chars, 0), parts = Math.min(group.length, Math.ceil(total / DAY_CHAPTER_MAX));
    if (parts < 2) return [{ title, floors: group }];
    const split = Array.from({ length: parts }, () => []);
    let seen = 0;
    for (const floor of group) { split[Math.min(parts - 1, Math.floor(seen / total * parts))].push(floor); seen += floor.chars; }
    return split.filter(part => part.length).map((part, index) => ({ title: `${title}（${cn(index + 1)}）`, floors: part }));
  });
}

const CSS = '.st-you{opacity:.68;margin-top:1em;margin-bottom:1em;padding-inline-start:1.5em}.st-name{font-weight:600;margin-top:1.2em}';

/** 章 → 内存 EPUB（一章一个文档、目录、封面图）。 */
export function storyVirtualEpub(chapters, { title = '', author = '', group = false, cover = null } = {}) {
  const head = '<link rel="stylesheet" type="text/css" href="story.css"/>';
  const docs = chapters.map(chapter => ({ xhtml: xhtmlDocument(`<h1>${esc(chapter.title)}</h1>${chapter.floors.map(floor =>
    `${group && floor.name ? `<p class="st-name">${esc(stripXmlInvalid(floor.name))}</p>` : ''}<div class="${floor.user ? 'st-you' : 'st-floor'}">${floor.xhtml}</div>`).join('')}`, { head }) }));
  const resources = [{ href: 'story.css', data: CSS, type: 'text/css' }];
  if (cover?.data?.length) resources.push({ href: 'cover.img', data: cover.data, type: cover.type || 'image/png' });
  return buildVirtualEpub({ meta: { title, author }, docs, resources, toc: chapters.map((chapter, index) => ({ label: chapter.title, href: docHref(index), children: [] })),
    cover: cover?.data?.length ? 'cover.img' : '' });
}

/** 预览弹窗要的那一份（形状同其他格式，另带 story）。 */
export function storyPreview(story, options) {
  const chapters = storyChapters(story.floors, options), used = chapters.flatMap(chapter => chapter.floors);
  return {
    format: 'story', title: story.title, author: story.author, chapterCount: chapters.length, unitCount: chapters.length,
    charCount: used.reduce((sum, floor) => sum + floor.chars, 0), footnotes: 0, images: 0, warnings: [],
    rows: chapters.slice(0, 20).map(chapter => ({ label: chapter.title, depth: 0 })),
    story: { ...options, last: story.lastFloor, days: storyHasDays(story.floors), steps: FLOOR_STEPS,
      sample: used.slice(0, 3).map(floor => ({ user: floor.user, text: floor.text.trim().slice(0, 160) })) },
  };
}

export function storyOptions(story, form = {}) {
  const floorOf = (value, fallback) => { const n = Math.trunc(Number(value)); return n >= 1 && n <= story.lastFloor ? n : fallback; };
  let from = floorOf(form.from, 1), to = floorOf(form.to, story.lastFloor);
  if (from > to) [from, to] = [to, from];
  const split = form.split === 'day' || FLOOR_STEPS.includes(Number(form.split)) ? form.split : storyHasDays(story.floors) ? 'day' : String(DEFAULT_STEP);
  return { split, you: form.you !== false, from, to };
}
