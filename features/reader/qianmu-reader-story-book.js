// 故事成书：当前聊天的楼层 → 书（用户 12-16 定：只收正文，能当纯小说读）。
// 楼层先过「正文收藏」的标签规则、再走 ST 自己的格式化，最后只留文字层的标记；分章后拼成内存 EPUB，
// 交给 parseEpubBook，之后与别的书完全一样。本模块不读设置、不碰界面，宿主注入格式化与规则。
// 状态栏（12-23 定）：不重放聊天里的美化——同一个聊天各楼层的状态栏与样式可以不同。按「起始…结束」认出整块，
// 屏蔽，或留成书里统一的一种小笺（只有文字，横排竖排都照排）。
import { applyTextCollectionTagRules } from '../text-collection/qianmu-text-collection-markup.js';
import { attrOf, childrenOf, createSlicer, nameOf, stripXmlInvalid, textContentOf, TEXT, CDATA, ELEMENT } from './qianmu-reader-tree.js';
import { buildVirtualEpub, docHref, esc, xhtmlDocument } from './qianmu-reader-virtual-epub.js';

export const STORY_PARSER_VERSION = 1;
export const STORY_TAG = '故事';
const DAY_CHAPTER_MAX = 30000;      // 一天写得特别多时再按楼层拆
const DEFAULT_STEP = 20;
export const STORY_STEP_RANGE = Object.freeze({ min: 5, max: 200, fallback: DEFAULT_STEP });   // 自定义每章层数；不填按默认
export const STORY_MARK_LIMIT = 12;
export const STORY_NAME_MAX = 60;   // 改过的章名
const MARK_TEXT_MAX = 80;
const TAG_NAME = /^<?([A-Za-z_][\w.:-]{0,63})>?$/;
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 存下来的样子：[{ start, end, action: 'remove' | 'keep' }]。空的起始留给正在填的界面，应用时略过。 */
export function normalizeStoryMarks(value) {
  return (Array.isArray(value) ? value : []).filter(rule => rule && typeof rule === 'object').slice(0, STORY_MARK_LIMIT)
    .map(rule => ({ start: String(rule.start ?? '').trim().slice(0, MARK_TEXT_MAX), end: String(rule.end ?? '').trim().slice(0, MARK_TEXT_MAX), action: rule.action === 'keep' ? 'keep' : 'remove' }));
}
// 只填起始：<名字> 或名字 → 成对的尖括号标签；别的 → 到这一行结束。两头都填 → 照字面找最近的一对。
function markPattern(rule) {
  if (!rule.start) return null;
  const tag = !rule.end && TAG_NAME.exec(rule.start);
  if (tag) return new RegExp(`<${escapeRe(tag[1])}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRe(tag[1])}\\s*>`, 'gi');
  return new RegExp(`${escapeRe(rule.start)}(${rule.end ? '[\\s\\S]*?' : '[^\\n]*'})${escapeRe(rule.end)}`, 'g');
}
/** 楼层原文 → [{ text } | { note }]：屏蔽的整块去掉，保留的整块成 note（里面的文字）。 */
export function splitStoryMarks(raw, marks) {
  const value = String(raw ?? ''), rules = normalizeStoryMarks(marks).map(rule => ({ action: rule.action, pattern: markPattern(rule) })).filter(rule => rule.pattern);
  if (!rules.length) return value ? [{ text: value }] : [];
  const parts = [];
  let at = 0;
  for (;;) {
    let best = null;
    for (const rule of rules) {
      rule.pattern.lastIndex = at;
      const match = rule.pattern.exec(value);
      if (match && match[0] && (!best || match.index < best.match.index)) best = { match, rule };
    }
    if (!best) break;
    if (best.match.index > at) parts.push({ text: value.slice(at, best.match.index) });
    if (best.rule.action === 'keep') parts.push({ note: best.match[1] });
    at = best.match.index + best.match[0].length;
  }
  if (at < value.length) parts.push({ text: value.slice(at) });
  return parts.filter(part => (part.text ?? part.note).trim());
}
// 小笺：去掉里面的标签；状态栏常用「#」隔开各栏、用竖线隔开同一栏里的几项——前者断行，后者写成间隔号
const noteXhtml = note => {
  const rows = stripXmlInvalid(String(note).replace(/<[^>]*>/g, '')).split(/\r?\n|\s+#\s+/).map(row => row.replace(/\s*[|｜]\s*/g, ' · ').trim()).filter(Boolean);
  return rows.length ? `<div class="st-note">${rows.map(row => `<p>${esc(row)}</p>`).join('')}</div>` : '';
};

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

// 图在楼层正文里先占一个位（总在最外一层），成书或预览时才换成图；不收图就整个去掉
const PIC = /<div class="st-pic" data-pic="(\d+)"><\/div>/g;
const picMark = n => `<div class="st-pic" data-pic="${n}"></div>`;
const withoutPics = xhtml => xhtml.replace(PIC, '');

function inline(node) {
  if (isText(node)) return esc(stripXmlInvalid(textOf(node)));
  if (node.nodeType !== ELEMENT) return '';
  const name = nameOf(node);
  if (DROPPED.has(name)) return '';
  if (name === 'br') return '<br/>';
  const inner = childrenOf(node).map(inline).join('');
  return INLINE[name] && inner ? `<${INLINE[name]}>${inner}</${INLINE[name]}>` : inner;
}
const containsBlock = (node, pics) => childrenOf(node).some(child => child.nodeType === ELEMENT && (pics && nameOf(child) === 'img' || !DROPPED.has(nameOf(child)) && (BLOCKS.has(nameOf(child)) || containsBlock(child, pics))));

/** 格式化后的一层（解析好的根节点）→ 干净的 XHTML 片段。聊天里一行就是一段，段内换行拆成段。image(img) → 图的编号，null 为不要；不给就不收图。 */
export function storyFloorXhtml(root, image = null) {
  const out = [];
  let line = '';
  const flush = () => { if (hasWords(line)) out.push(`<p>${line.trim()}</p>`); line = ''; };
  const walk = node => {
    for (const child of childrenOf(node)) {
      if (isText(child)) { line += inline(child); continue; }
      if (child.nodeType !== ELEMENT) continue;
      const name = nameOf(child);
      if (image && name === 'img') { const n = image(child); if (n != null) { flush(); out.push(picMark(n)); } continue; }
      if (DROPPED.has(name)) continue;
      if (name === 'br') { flush(); continue; }
      if (!BLOCKS.has(name) && !containsBlock(child, !!image)) { line += inline(child); continue; }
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
        const inner = out.splice(at).join(''), words = withoutPics(inner);
        if (words) out.push(`<blockquote>${words}</blockquote>`);
        out.push(...inner.match(PIC) || []);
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

const PIC_SRC = /^(?:https?:|blob:|data:image\/|\/|\.{0,2}\/|(?![a-z][a-z\d+.-]*:)[^\s])/i;
/** 楼层附带的图，照聊天里看得见的取：列表全要，图集只要翻到的那一张。 */
export function floorMedia(message, display = 'list') {
  const extra = message?.extra || {}, list = (Array.isArray(extra.media) ? extra.media : []);
  const at = Number(extra.media_index), shown = (extra.media_display || display) === 'gallery' ? list.slice(at >= 0 && at < list.length ? at : 0).slice(0, 1) : list;
  return shown.filter(item => item && (!item.type || item.type === 'image') && typeof item.url === 'string' && item.url).map(item => item.url);
}

/**
 * 聊天楼层 → [{ floor（从 1 数）, user, name, day, xhtml, chars, text }]。空层、用户自己隐藏的楼层不收；忆幕藏起来的照收。
 * format(raw, message, index) → HTML 串；parseHtml(html) → Document。
 * pictures(message, index) → { placed: [{ src, place(root, img) → 放没放进 }], after: [src] }：插在段落间的图与跟在楼层后的图；pics 收下各图的地址，正文里只留编号。
 */
export async function collectStoryFloors(chat, { tagRules, marks, format, parseHtml, pictures = null, pics = [], pause = createSlicer(), onProgress = () => {} }) {
  const known = new Map(pics.map((src, n) => [src, n]));
  const picOf = src => {
    if (!src || !PIC_SRC.test(src)) return null;
    if (!known.has(src)) known.set(src, pics.push(src) - 1);
    return known.get(src);
  };
  const image = pictures ? node => picOf(attrOf(node, 'src')) : null;
  const floors = [], list = [...chat];
  for (let index = 0; index < list.length; index++) {
    const message = list[index];
    // 只发一张图的楼层：聊天里不显示它的文字（那是画图用的词），书里也只收图；它常被标成不发给模型，不算用户隐藏的
    const imageOnly = message?.extra?.inline_image === false && Array.isArray(message.extra.media) && message.extra.media.length > 0;
    if (message && typeof message.mes === 'string' && (message.is_system !== true || message.extra?.yimu_hidden === true || imageOnly)) {
      const found = pictures?.(message, index) || {}, waiting = [...found.placed || []];
      // 标签规则先过，再认状态栏；剩下的每一段各自走 ST 的格式化
      let xhtml = '', note = false;
      for (const part of imageOnly ? [] : splitStoryMarks(applyTextCollectionTagRules(message.mes, tagRules), marks)) {
        if (part.note != null) { const block = noteXhtml(part.note); xhtml += block; note ||= !!block; continue; }
        const html = format(part.text, message, index);
        const doc = html ? parseHtml(`<!DOCTYPE html><html><head><title></title></head><body>${html}</body></html>`) : null;
        const root = doc && (doc.body || doc.documentElement);
        if (!root) continue;
        for (const pic of [...waiting]) {
          const img = doc.createElement('img');
          img.setAttribute('src', pic.src);
          if (pic.place(root, img)) waiting.splice(waiting.indexOf(pic), 1);
        }
        xhtml += storyFloorXhtml(root, image);
      }
      // 段落对不上的图（那一段被规则去掉了）放到这一层末尾
      for (const src of [...waiting.map(pic => pic.src), ...found.after || []]) { const n = picOf(src); if (n != null) xhtml += picMark(n); }
      if (xhtml) {
        const text = plain(xhtml.replace(/<\/(?:p|li)>/g, '\n'));
        floors.push({ floor: index + 1, user: message.is_user === true, name: String(message.name || ''), day: storyDay(message.send_date), xhtml, chars: text.length, text, ...(note ? { note } : {}) });
      }
    }
    onProgress({ done: index + 1, total: list.length });
    await pause();
  }
  return floors;
}

export const storyHasDays = floors => floors.some(floor => floor.day);

/**
 * options: { split: 'stage' | 'day' | 每章层数, stages: [{title, start, end}], you: 收不收用户说的话, pics: 收不收图, from, to, titles: {章的 key: 改过的章名} }
 * → [{ key, name（没改时的章名）, title, floors }]
 */
export function storyChapters(floors, options = {}) {
  const from = Number(options.from) || 1, to = Number(options.to) || Infinity;
  const kept = floors.filter(floor => floor.floor >= from && floor.floor <= to && (options.you !== false || !floor.user) && (options.pics || floor.chars > 0));
  if (!kept.length) return [];
  return (options.split === 'stage' && options.stages?.length ? byStage(kept, options.stages) : byDayOrStep(kept, options, from))
    .map(({ key, title, floors: group }) => ({ key, name: title, title: String(options.titles?.[key] || '').trim() || title, floors: group }));
}
// 一个阶段一章；阶段之间漏掉的几层跟着前一章，第一个阶段之前的自成一章，最后一个阶段之后的是「待续」
function byStage(kept, stages) {
  const last = stages[stages.length - 1], groups = new Map();
  for (const floor of kept) {
    const stage = floor.floor > last.end ? null : stages.filter(item => item.start <= floor.floor).pop();
    const key = floor.floor > last.end ? 'tail' : stage ? `s${stage.start}` : 'lead';
    if (!groups.has(key)) groups.set(key, { key, title: key === 'tail' ? '待续' : stage?.title || '', floors: [] });
    groups.get(key).floors.push(floor);
  }
  return [...groups.values()].map((group, index) => ({ ...group, title: group.title || `第${chapterNo(index + 1)}章` }));
}
function byDayOrStep(kept, options, from) {
  if (options.split !== 'day' || !storyHasDays(kept)) {
    const step = Number(options.split) > 0 ? Number(options.split) : DEFAULT_STEP, groups = new Map();
    for (const floor of kept) {
      const at = Math.floor((floor.floor - from) / step);
      if (!groups.has(at)) groups.set(at, []);
      groups.get(at).push(floor);
    }
    return [...groups].map(([at, group], index) => ({ key: `n${from}-${step}-${at}`, title: `第${chapterNo(index + 1)}章`, floors: group }));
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
    const key = `d${dayKey(day)}-${group[0].floor}`;
    if (parts < 2) return [{ key, title, floors: group }];
    const split = Array.from({ length: parts }, () => []);
    let seen = 0;
    for (const floor of group) { split[Math.min(parts - 1, Math.floor(seen / total * parts))].push(floor); seen += floor.chars; }
    return split.filter(part => part.length).map((part, index) => ({ key: `${key}-${index}`, title: `${title}（${cn(index + 1)}）`, floors: part }));
  });
}

const CSS = '.st-you{opacity:.68;margin-top:1em;margin-bottom:1em;padding-inline-start:1.5em}.st-name{font-weight:600;margin-top:1.2em}'
  + '.st-pic{margin:1.2em 0;text-align:center;text-indent:0}.st-pic img{max-width:100%}'
  + '.st-note{font-size:.86em;opacity:.62;text-align:center;letter-spacing:.04em;margin-block:1.4em}.st-note p{text-indent:0;margin:.2em 0}';

/** 一层 → 前后相接的几块 { user, xhtml }：图单独成块，不跟着「我的话」缩进变淡。figure(n) → 图的标记，取不到给空串；不给就是不收图。 */
export function storyFloorParts(floor, figure = null) {
  if (!figure) { const xhtml = withoutPics(floor.xhtml); return xhtml ? [{ user: floor.user, xhtml }] : []; }
  return floor.xhtml.split(PIC).map((piece, index) => (index % 2 ? { user: false, xhtml: figure(Number(piece)) } : { user: floor.user, xhtml: piece })).filter(part => part.xhtml);
}
/** 这些章里用到的图的编号，按出现的先后，不重复。 */
export const storyPicsUsed = chapters => [...new Set(chapters.flatMap(chapter => chapter.floors.flatMap(floor => [...floor.xhtml.matchAll(PIC)].map(match => Number(match[1])))))];

/** 章 → 内存 EPUB（一章一个文档、目录、封面图）。pics：取到的图 Map(编号 → 字节)，不收图时不给。 */
export function storyVirtualEpub(chapters, { title = '', author = '', group = false, cover = null, pics = null } = {}) {
  const figure = pics ? n => (pics.has(n) ? `<figure class="st-pic"><img src="pic${n}.img" alt=""/></figure>` : '') : null;
  const floorXhtml = floor => {
    const parts = storyFloorParts(floor, figure);
    return `${group && floor.name && parts.length && floor.chars ? `<p class="st-name">${esc(stripXmlInvalid(floor.name))}</p>` : ''}${parts.map(part => `<div class="${part.user ? 'st-you' : 'st-floor'}">${part.xhtml}</div>`).join('')}`;
  };
  const head = '<link rel="stylesheet" type="text/css" href="story.css"/>';
  const docs = chapters.map(chapter => ({ xhtml: xhtmlDocument(`<h1>${esc(stripXmlInvalid(chapter.title))}</h1>${chapter.floors.map(floorXhtml).join('')}`, { head }) }));
  const resources = [{ href: 'story.css', data: CSS, type: 'text/css' }];
  if (cover?.data?.length) resources.push({ href: 'cover.img', data: cover.data, type: cover.type || 'image/png' });
  for (const [n, data] of pics || []) resources.push({ href: `pic${n}.img`, data });
  return buildVirtualEpub({ meta: { title, author }, docs, resources, toc: chapters.map((chapter, index) => ({ label: stripXmlInvalid(chapter.title), href: docHref(index), children: [] })),
    cover: cover?.data?.length ? 'cover.img' : '' });
}

/** 成书页要的那一份：章数、字数、全部章目，与正看着的那一章的完整正文（at 越界时收回来）。 */
export function storyPreview(story, options, at = 0) {
  const chapters = storyChapters(story.floors, options), charsOf = chapter => chapter.floors.reduce((sum, floor) => sum + floor.chars, 0);
  const rows = chapters.map(chapter => ({ key: chapter.key, name: chapter.name, title: chapter.title, chars: charsOf(chapter) }));
  const figure = options.pics ? n => (story.pics?.[n] ? `<figure class="st-pic"><img src="${esc(story.pics[n])}" alt="" loading="lazy"/></figure>` : '') : null;
  const index = Math.max(0, Math.min(chapters.length - 1, Math.trunc(Number(at)) || 0));
  return {
    chapterCount: chapters.length, charCount: rows.reduce((sum, row) => sum + row.chars, 0), rows, at: index, ...(options.pics ? { picCount: storyPicsUsed(chapters).length } : {}),
    sample: (chapters[index]?.floors || []).flatMap(floor => storyFloorParts(floor, figure)),
  };
}

export function storyOptions(story, form = {}) {
  const floorOf = (value, fallback) => { const n = Math.trunc(Number(value)); return n >= 1 && n <= story.lastFloor ? n : fallback; };
  let from = floorOf(form.from, 1), to = floorOf(form.to, story.lastFloor);
  if (from > to) [from, to] = [to, from];
  // 自定义：5–200 层，越界收回来，不填或填的不是数按默认
  const custom = () => { const n = Math.trunc(Number(form.step)); return String(n >= 1 ? Math.max(STORY_STEP_RANGE.min, Math.min(STORY_STEP_RANGE.max, n)) : DEFAULT_STEP); };
  // 没选过：有忆幕的阶段按阶段，没有按日子，都没有按层数
  const staged = story.stages?.length > 0 && !['day', 'custom'].includes(form.split);
  const split = staged ? 'stage' : form.split !== 'custom' && storyHasDays(story.floors) ? 'day' : custom();
  const titles = Object.fromEntries(Object.entries(form.titles || {}).map(([key, name]) => [key, String(name).trim().slice(0, STORY_NAME_MAX)]).filter(([, name]) => name));
  return { split, you: form.you !== false, from, to, ...(staged ? { stages: story.stages } : {}), ...(form.pics ? { pics: true } : {}), ...(Object.keys(titles).length ? { titles } : {}) };
}
export const storySplits = story => [...(story.stages?.length ? [['stage', '按阶段']] : []), ...(storyHasDays(story.floors) ? [['day', '按日期']] : []), ['custom', '自定义']];
