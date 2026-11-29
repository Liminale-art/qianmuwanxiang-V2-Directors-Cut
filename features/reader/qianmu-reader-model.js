// 伴读的坐标底座：一本书的「纯文字投影」与全局字符位。
//
// 投影就是 chapters[].content 依次排开；全局位 = 前面各章 content 长度之和 + 章内偏移。这把尺子与旧的
// computeVisibleWindow（qianmu-storyboard-utils.js）一字不差，记忆切片 coveredFrom/To、provenance.readTo、
// 阅读记录、忆幕 confirmedReadTo 都用它，所以旧书的坐标不变。区别只在于：这里打开书时算一次前缀和，
// 之后按需切片，不再每存一次读位就把全书拼成一个字符串。
// 纯函数，不碰 DOM、不读设置。
//
// 新书（S2 起）：投影由 projectBlocks 从净化后的文档树推出（方案 2.4 的六条规则）；导入时生成投影与日后渲染时
// 建映射表用的是同一个遍历，所以两边逐字一致。树只走抽象接口（nodeType、localName、attributes、childNodes、data）。
import { ELEMENT, TEXT, CDATA, nameOf, attrOf, childrenOf } from './qianmu-reader-tree.js';

const textOf = chapter => String(chapter?.content || '');   // 与 computeVisibleWindow 同一取法（0、null 都当空）

/* ---------- 新书的投影 ---------- */

// 规则 2：这些块之间插一个虚拟换行。
export const PROJECTION_BLOCKS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd', 'blockquote', 'pre', 'figure', 'figcaption',
  'tr', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'caption', 'hr', 'body']);
const WRAPPERS = new Set(['div', 'section', 'article', 'main', 'body']);
const SKIPPED = new Set(['rt', 'rp']);
const HEADINGS = new Set(['h1', 'h2', 'h3']);
const IMAGE_TOKEN = '〔图〕';
export const IMAGE_LINE = /^〔图(?:：[^\n]*)?〕$/;

const isText = node => node && (node.nodeType === TEXT || node.nodeType === CDATA);
const dataOf = node => String(node.data ?? node.nodeValue ?? '');

/** 投影里不出现的节点：注音、被隐藏的脚注体、注号、hidden、千幕自己的界面节点。 */
export function isProjectionSkipped(node) {
  if (!node || node.nodeType !== ELEMENT) return false;
  if (SKIPPED.has(nameOf(node))) return true;
  return attrOf(node, 'data-qm-noteref') != null || attrOf(node, 'data-qm-note') != null
    || attrOf(node, 'hidden') != null || attrOf(node, 'data-qm-ui') != null;
}

/** 有意义的 alt：不空、不是文件名或「封面」「图片」之类的泛称、不超过 40 字。 */
export function meaningfulAlt(alt) {
  const s = String(alt || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 40) return '';
  if (/\.(?:jpe?g|png|gif|svg|webp|bmp|avif)$/i.test(s) || /^[\w-]*\d+[\w-]*$/.test(s)) return '';
  if (/^(?:cover(?: image)?|image|img|picture|pic|photo|figure|插图|图片|图像|封面|配图)$/i.test(s)) return '';
  return s;
}

/**
 * 文档的顶层块：从根开始，只有一个子元素的包装层（div、section、article、main）一路往下钻，
 * 到第一层有多个子节点的容器为止；它的子节点里块元素各成一块，相邻的行内节点（文字、span、图）合成一块。
 * 返回 { chain: [钻过的包装元素], blocks: [[节点…]] }。拆单元（parts.from/to）按这里的下标。
 */
export function topBlocks(root) {
  const chain = [];
  let container = root;
  for (let guard = 0; guard < 32; guard++) {
    const kids = childrenOf(container).filter(n => !(isText(n) && !dataOf(n).trim()));
    if (kids.length !== 1 || kids[0].nodeType !== ELEMENT || !WRAPPERS.has(nameOf(kids[0])) || isProjectionSkipped(kids[0])) break;
    container = kids[0];
    chain.push(container);
  }
  const blocks = [];
  let inline = null;
  for (const node of childrenOf(container)) {
    if (isText(node)) { if (!dataOf(node)) continue; (inline ||= []).push(node); continue; }
    if (node.nodeType !== ELEMENT) continue;
    if (PROJECTION_BLOCKS.has(nameOf(node))) { if (inline) { blocks.push(inline); inline = null; } blocks.push([node]); }
    else (inline ||= []).push(node);
  }
  if (inline) blocks.push(inline);
  return { chain, blocks };
}

// 块里只有一张图、没有字（被跳过的节点不算）：这张图独立成块。结果按节点缓存。
function soloImageOf(nodes, cache) {
  const key = nodes.length === 1 ? nodes[0] : null;
  if (key && cache.has(key)) return cache.get(key);
  let images = 0, text = false;
  const scan = list => {
    for (const n of list) {
      if (text || images > 1) return;
      if (isText(n)) { if (dataOf(n).trim()) text = true; continue; }
      if (n.nodeType !== ELEMENT || isProjectionSkipped(n)) continue;
      if (nameOf(n) === 'img') { images++; continue; }
      scan(childrenOf(n));
    }
  };
  scan(nodes);
  const solo = images === 1 && !text;
  if (key) cache.set(key, solo);
  return solo;
}

/**
 * 投影一组块（方案 2.4）。blocks 是 topBlocks 的块（每块一个节点数组）。
 * 返回 { text, ids: Map<id, 偏移>, blockStarts: [每块起点], figs: [独立成块的图号，按出现顺序] }。
 * 虚拟字符：块与块之间一个 \n（不重复、首尾不加）；br 一个 \n；同一行的单元格之间一个空格。
 * hooks（渲染时建映射表用，导入时不传；传不传投影都一样）：
 *   text(node, start)            每个计入的文本节点与它在投影里的起点
 *   atom(node, start, length)    计了字的图（〔图〕、alt）
 *   image(node, solo)            每张图（solo：独立成块）
 *   span(node, enter, exit)      每个元素（含被跳过的）内容的起止
 */
export function projectBlocks(blocks, hooks = null) {
  let out = '', pendingBreak = false, pendingCell = false;
  const ids = new Map(), blockStarts = [], figs = [];
  const soloCache = new WeakMap();
  const nextPos = () => out.length + (pendingBreak && out.length && !out.endsWith('\n') ? 1 : 0) + (!pendingBreak && pendingCell && out.length ? 1 : 0);
  const emit = text => {
    if (!text) return -1;
    if (pendingBreak && out.length && !out.endsWith('\n')) out += '\n';
    else if (!pendingBreak && pendingCell && out.length) out += ' ';
    pendingBreak = false; pendingCell = false;
    const at = out.length;
    out += text;
    return at;
  };
  const brk = () => { if (out.length) pendingBreak = true; pendingCell = false; };
  const image = (node, solo) => {
    const n = Number(attrOf(node, 'data-qm-img')) || 0;
    const alt = attrOf(node, 'alt') || '';
    hooks?.image?.(node, !!solo);
    let token = '';
    if (solo) {
      token = meaningfulAlt(alt) ? `〔图：${meaningfulAlt(alt)}〕` : IMAGE_TOKEN;
      brk(); const at = emit(token); brk();
      if (n) figs.push(n);
      hooks?.atom?.(node, at, token.length);
      return;
    }
    const a = alt.replace(/\s+/g, '');
    if (a && a.length <= 2) { const at = emit(a); hooks?.atom?.(node, at, a.length); }   // 生僻字图：alt 是一两个字时计入
  };
  const walk = (nodes, solo) => {
    for (const node of nodes) {
      if (isText(node)) { const at = emit(dataOf(node)); if (at >= 0) hooks?.text?.(node, at); continue; }
      if (node.nodeType !== ELEMENT) continue;
      if (isProjectionSkipped(node)) { if (hooks?.span) { const at = nextPos(); hooks.span(node, at, at); } continue; }
      const name = nameOf(node);
      const id = attrOf(node, 'id');
      const enter = nextPos();
      if (id && !ids.has(id)) ids.set(id, enter);
      if (name === 'br') { if (out.length) { out += '\n'; pendingBreak = false; pendingCell = false; } hooks?.span?.(node, enter, out.length); continue; }
      if (name === 'img') { image(node, solo); hooks?.span?.(node, enter, out.length); continue; }
      if (name === 'figure') { brk(); const inner = nextPos(); walk(childrenOf(node), true); hooks?.span?.(node, inner, out.length); brk(); continue; }
      if (PROJECTION_BLOCKS.has(name)) {
        brk();
        const inner = nextPos();
        walk(childrenOf(node), solo || soloImageOf([node], soloCache));
        if (name === 'tr') pendingCell = false;
        hooks?.span?.(node, inner, out.length);
        brk();
        continue;
      }
      walk(childrenOf(node), solo);
      hooks?.span?.(node, enter, out.length);
      if (name === 'td' || name === 'th') { if (!pendingBreak) pendingCell = true; }
    }
  };
  for (const block of blocks) {
    brk();
    blockStarts.push(nextPos());
    walk(block, soloImageOf(block, soloCache));
  }
  return { text: out, ids, blockStarts, figs };
}

/** 一个块的类别：标题（h1–h3，或 epub:type／role 为 chapter、title）供续篇判断与按标题生成目录。 */
export function blockHeading(nodes) {
  for (const node of nodes) {
    if (isText(node)) { if (dataOf(node).trim()) return null; continue; }
    if (node.nodeType !== ELEMENT || isProjectionSkipped(node)) continue;
    const name = nameOf(node);
    if (HEADINGS.has(name)) return { level: Number(name[1]), text: plainText([node]) };
    const type = `${attrOf(node, 'data-qm-type') || ''} ${attrOf(node, 'role') || ''}`;
    if (/\b(?:chapter|title|doc-chapter|doc-title)\b/.test(type) && PROJECTION_BLOCKS.has(name)) return { level: 2, text: plainText([node]) };
    // 往里找第一个有字的子孙：路上遇到标题就算
    const inner = blockHeading(childrenOf(node));
    if (inner) return inner;
    if (plainText([node]).trim()) return null;
  }
  return null;
}

/** 一组节点的投影文字压成一行（标题、目录项用）。 */
export function plainText(nodes) {
  return projectBlocks([nodes]).text.replace(/\s+/g, ' ').trim();
}

/** 旧书（只有 chapters）的单元：一章一单元，start 是前缀和。 */
export function legacyUnits(chapters) {
  const list = Array.isArray(chapters) ? chapters : [];
  let start = 0;
  return list.map(chapter => {
    const length = textOf(chapter).length, unit = { title: String(chapter?.title || ''), kind: 'toc', start, length };
    start += length;
    return unit;
  });
}

/**
 * 打开书时建一次：{ chapters, starts, total, slice(from, to), unitAt(pos) }。
 * slice 只拼与区间相交的单元，结果与「全书拼接后 slice」相同；unitAt 与 chapterIndexAtOffset 同一规则
 * （落在空章上时取后面第一个有字的章，越过末尾取最后一章，没有章时为 null）。
 */
export function createProjection(chapters) {
  const list = Array.isArray(chapters) ? chapters : [];
  const bodies = list.map(textOf), count = bodies.length;
  const starts = new Int32Array(count), ends = new Int32Array(count);
  let total = 0;
  for (let i = 0; i < count; i++) { starts[i] = total; total += bodies[i].length; ends[i] = total; }
  // 第一个 end > pos 的章（ends 单调不减）
  const firstEndAfter = pos => {
    let lo = 0, hi = count - 1, found = count - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ends[mid] > pos) { found = mid; hi = mid - 1; } else lo = mid + 1; }
    return found;
  };
  const clamp = value => Math.max(0, Math.min(total, Math.floor(Number(value) || 0)));
  return Object.freeze({
    chapters: list, starts, total,
    lengthOf: index => (index >= 0 && index < count ? bodies[index].length : 0),
    unitAt(pos) {
      if (!count) return null;
      return firstEndAfter(Math.max(0, Number(pos) || 0));
    },
    slice(from, to) {
      const a = clamp(from), b = clamp(to);
      if (b <= a) return '';
      let out = '';
      for (let i = firstEndAfter(a); i < count && starts[i] < b; i++) {
        out += bodies[i].slice(Math.max(0, a - starts[i]), Math.min(bodies[i].length, b - starts[i]));
      }
      return out;
    },
  });
}

/** 章内偏移由滚动比例折算（旧口径：round(本章长度 × 比例)）。 */
export function offsetFromRatio(length, ratio) {
  return Math.round(Math.max(0, Number(length) || 0) * Math.max(0, Math.min(1, Number(ratio) || 0)));
}

/** 第 chapterIndex 章、章内 offset 处的全局位；章号与偏移都夹到有效范围。 */
export function positionAt(projection, chapterIndex, offset) {
  const count = projection?.starts?.length || 0;
  if (!count) return 0;
  const ci = Math.max(0, Math.min(Math.floor(Number(chapterIndex) || 0), count - 1));
  const off = Math.max(0, Math.min(projection.lengthOf(ci), Math.round(Number(offset) || 0)));
  return projection.starts[ci] + off;
}

/**
 * 读到 readTo 为止、往前 percent%（占全书，最多 cap 字）的可见正文；起点往后对齐到最近的句界。
 * 与 computeVisibleWindow 的输出逐字段相同（readTo 取它算出的 readPos 时），只是不拼全书。
 */
export function visibleWindowAt(projection, readTo, percent, cap) {
  const total = projection?.total || 0;
  const readPos = Math.max(0, Math.min(total, Number(readTo) || 0));
  const pct = Math.max(1, Math.min(100, Number(percent) || 15));
  const limit = Math.max(200, Number(cap) || 6000);
  const windowChars = Math.min(Math.ceil((pct / 100) * (total || 1)), limit);
  let start = Math.max(0, readPos - windowChars);
  if (start > 0) {
    const m = projection.slice(start, Math.min(readPos, start + 200)).search(/[。！？…\n」』】）\)]/);
    if (m >= 0) start = Math.min(readPos, start + m + 1);
  }
  return { visibleText: projection ? projection.slice(start, readPos) : '', readPos, totalLen: total, windowChars, start };
}
