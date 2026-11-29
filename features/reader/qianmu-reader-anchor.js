// 伴读阅读视图里 DOM 与投影的对应（方案 5.2）。纯函数，只走抽象树接口（nodeType、localName、attributes、childNodes、data），
// 浏览器 DOM 与测试里的小型树走同一条路。
//
// · 新书：渲染出的块交给 projectBlocks（导入时生成投影的同一个遍历），遍历时记下每个文本节点的起点，所以映射表与投影逐字一致。
// · 旧书、TXT、漫画：由投影生成树（每行一个 p，⟦img:n⟧ 行一个 figure），生成时就记下每个文本节点的起点。
// 映射表 map = { text, nodes: [文本节点], starts: [起点], atoms: [{node, start, length}], spans: Map<节点, [起, 止]> }。
// 不变式：nodes[i] 的文字 === text.slice(starts[i], starts[i] + 长度)；起点严格递增；节点之间的空隙只有虚拟字符。
import { ELEMENT, TEXT, CDATA, makeElement, makeText, nameOf, attrsOf, childrenOf } from './qianmu-reader-tree.js';
import { projectBlocks, isProjectionSkipped } from './qianmu-reader-model.js';
import { ALLOWED_ELEMENTS } from './qianmu-reader-sanitize.js';

const isText = node => node && (node.nodeType === TEXT || node.nodeType === CDATA);
const dataOf = node => String(node?.data ?? node?.nodeValue ?? '');

function finishMap(text, entries, atoms, spans) {
  entries.sort((a, b) => a[1] - b[1]);
  const nodes = entries.map(e => e[0]), starts = entries.map(e => e[1]);
  const index = new Map(nodes.map((node, i) => [node, i]));
  return withItems({ text, nodes, starts, atoms: atoms.sort((a, b) => a.start - b.start), spans, index });
}
// 文本节点与计了字的图合成一列（按起点排），位置换算与视图量位置都按它走。
function withItems(map) {
  const items = map.nodes.map((node, i) => ({ node, start: map.starts[i], length: dataOf(node).length, atom: false }));
  for (const a of map.atoms) items.push({ node: a.node, start: a.start, length: a.length, atom: true });
  map.items = items.sort((a, b) => a.start - b.start || (a.atom ? 1 : -1));
  return map;
}

/** 新书：渲染出的块 → 映射表（同 projectBlocks 的遍历）。 */
export function mapBlocks(blocks) {
  const entries = [], atoms = [], spans = new Map(), images = [];
  const projected = projectBlocks(blocks, {
    text: (node, start) => { entries.push([node, start]); spans.set(node, [start, start + dataOf(node).length]); },
    atom: (node, start, length) => atoms.push({ node, start, length }),
    image: (node, solo) => images.push({ node, solo }),
    span: (node, enter, exit) => spans.set(node, [enter, exit]),
  });
  const map = finishMap(projected.text, entries, atoms, spans);
  map.images = images;
  return map;
}

/* ---------- 引号：包一层 span，字体库的「引用」字体才落得到；不改文字 ---------- */

export const READER_QUOTE_RE = /"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|「[^」\n]*」|『[^』\n]*』|＂[^＂\n]*＂/g;

/** 一段文字里引号括起的区间 [[from, to]]。 */
export function readerQuoteRanges(text) {
  const ranges = [];
  for (const match of String(text).matchAll(READER_QUOTE_RE)) ranges.push([match.index, match.index + match[0].length]);
  return ranges;
}

// 一段文字切成 [文字节点 | span.qm-q>文字]，只拆不改。
function quotePieces(data) {
  const ranges = readerQuoteRanges(data);
  if (!ranges.length) return null;
  const out = [];
  let cursor = 0;
  for (const [a, b] of ranges) {
    if (a > cursor) out.push(makeText(data.slice(cursor, a)));
    out.push(makeElement('span', [{ name: 'class', value: 'qm-q' }], [makeText(data.slice(a, b))]));
    cursor = b;
  }
  if (cursor < data.length) out.push(makeText(data.slice(cursor)));
  return out;
}

/** 抽象树里的文字按引号拆开（pre、被跳过的节点里不拆）。返回同一个树（就地改）。 */
export function wrapQuotes(node) {
  const kids = node?.childNodes;
  if (!Array.isArray(kids)) return node;
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    if (child.nodeType === TEXT) {
      const pieces = quotePieces(child.data);
      if (pieces) { kids.splice(i, 1, ...pieces); i += pieces.length - 1; }
      continue;
    }
    if (child.nodeType === ELEMENT && nameOf(child) !== 'pre' && !isProjectionSkipped(child) && !(nameOf(child) === 'span' && attrsOf(child).some(a => a.name === 'class' && a.value === 'qm-q'))) wrapQuotes(child);
  }
  return node;
}

/* ---------- 旧书、TXT、漫画：由投影生成树 ---------- */

const LEGACY_IMG = /^⟦img:(\d+)⟧$/;
const FIG_LINE = /^〔图(?:：[^\n]*)?〕$/;

/**
 * 一个单元的投影文字 → 抽象树（顶层节点数组）与映射表。每个非空行一个 p（行首行尾空白不进 DOM，仍在投影里）；
 * ⟦img:n⟧ 行一个 figure（占位整体对应这张图）；figs 给出时〔图〕行按顺序对应新 TXT／EPUB 退路里的图。
 * title：旧书在前面加一个不计字的标题（data-qm-ui）。
 */
export function legacyUnitTree(content, { title = '', figs = null } = {}) {
  const text = String(content || '');
  const top = [], entries = [], atoms = [], spans = new Map(), images = [];
  if (title) top.push(makeElement('h2', [{ name: 'class', value: 'qm-title' }, { name: 'data-qm-ui', value: '' }], [makeText(title)]));
  let lineStart = 0, fig = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim(), off = lineStart + (line.length - line.trimStart().length);
    lineStart += line.length + 1;
    if (!trimmed) continue;
    const img = LEGACY_IMG.exec(trimmed);
    const figN = !img && figs && fig < figs.length && FIG_LINE.test(trimmed) ? figs[fig++] : null;
    if (img || figN != null) {
      const el = makeElement('img', [{ name: 'data-qm-img', value: String(img ? img[1] : figN) }, { name: 'alt', value: '' }], []);
      const figure = makeElement('figure', [{ name: 'class', value: 'qm-fig' }], [el]);
      top.push(figure);
      atoms.push({ node: el, start: off, length: trimmed.length });
      images.push({ node: el, solo: true });
      spans.set(el, [off, off + trimmed.length]); spans.set(figure, [off, off + trimmed.length]);
      continue;
    }
    const p = makeElement('p', [], []);
    const pieces = quotePieces(trimmed) || [makeText(trimmed)];
    let at = off;
    for (const piece of pieces) {
      p.childNodes.push(piece);
      const textNode = piece.nodeType === TEXT ? piece : piece.childNodes[0];
      entries.push([textNode, at]);
      spans.set(textNode, [at, at + textNode.data.length]);
      if (piece !== textNode) spans.set(piece, [at, at + textNode.data.length]);
      at += textNode.data.length;
    }
    spans.set(p, [off, off + trimmed.length]);
    top.push(p);
  }
  if (!top.some(n => n.localName !== 'h2')) top.push(makeElement('p', [{ name: 'class', value: 'qm-blank' }, { name: 'data-qm-ui', value: '' }], [makeText('（本章无正文）')]));
  const map = finishMap(text, entries, atoms, spans);
  map.images = images;
  return { nodes: top, map };
}

/** 映射表里的节点换成另一棵树里的对应节点（抽象树 → DOM 之后用）。 */
export function remapNodes(map, pairs) {
  const swap = node => pairs.get(node) || node;
  const nodes = map.nodes.map(swap);
  const spans = new Map();
  for (const [node, span] of map.spans) spans.set(swap(node), span);
  return withItems({ ...map, nodes, index: new Map(nodes.map((node, i) => [node, i])), atoms: map.atoms.map(a => ({ ...a, node: swap(a.node) })),
    images: (map.images || []).map(i => ({ ...i, node: swap(i.node) })), spans });
}

/* ---------- 位置换算 ---------- */

const lengthOf = node => dataOf(node).length;

// 最后一个起点 ≤ off 的节点下标（没有为 -1）。
function nodeAtOrBefore(map, off) {
  let lo = 0, hi = map.starts.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (map.starts[mid] <= off) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  return found;
}

const pointOf = (item, at) => (item.atom ? { node: item.node, offset: 0, atom: true, before: at < item.start + item.length } : { node: item.node, offset: at - item.start });

/**
 * 投影偏移 → DOM 点 {node, offset}。落在节点之间的虚拟字符上：affinity 'end' 取前一项的末尾（默认），
 * 'start' 取后一项的开头。落在计了字的图上（或紧挨它）时返回 {node: 图, atom: true, before: 是否在图前}。
 */
export function offsetToPoint(map, off, affinity = 'end') {
  const items = map.items, n = items.length;
  if (!n) return null;
  const target = Math.max(0, Math.min(map.text.length, Math.floor(Number(off) || 0)));
  let lo = 0, hi = n - 1, i = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (items[mid].start <= target) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  if (i < 0) return pointOf(items[0], items[0].start);
  const item = items[i];
  if (target <= item.start + item.length) return pointOf(item, target);
  if (affinity === 'start' && i + 1 < n) return pointOf(items[i + 1], items[i + 1].start);
  return pointOf(item, item.start + item.length);
}

// 一个 DOM 点在映射表里没记的节点上：往上找有记录的祖先（被跳过的注音、注号里）。
function spanOf(map, node) {
  for (let cur = node, guard = 0; cur && guard < 200; cur = cur.parentNode, guard++) {
    const span = map.spans.get(cur);
    if (span) return span;
  }
  return null;
}

/**
 * DOM 点 → 投影偏移。atEnd：选区终点（落在元素边界时取前面内容的末尾）。换不出时返回 null。
 * 文本节点：起点加偏移；元素：offset 指向的子节点之前（或元素末尾）。
 */
export function pointToOffset(map, node, offset, atEnd = false) {
  if (!node) return null;
  if (isText(node)) {
    const i = map.index.get(node);
    if (i != null) return map.starts[i] + Math.max(0, Math.min(lengthOf(node), Number(offset) || 0));
    const span = spanOf(map, node);
    return span ? (atEnd ? span[1] : span[0]) : null;
  }
  const kids = childrenOf(node);
  for (let k = Math.max(0, Number(offset) || 0); k < kids.length; k++) {
    const span = map.spans.get(kids[k]);
    if (span) return span[0];
  }
  const own = spanOf(map, node);
  if (own) return own[1];
  return null;
}

/** [from, to) 里的文本片段 [{node, start, end}]（节点内偏移）与整张落在里面的图。 */
export function rangeSegments(map, from, to) {
  const a = Math.max(0, from), b = Math.min(map.text.length, to);
  const out = [];
  if (b <= a) return out;
  for (let i = Math.max(0, nodeAtOrBefore(map, a)); i < map.nodes.length && map.starts[i] < b; i++) {
    const s = map.starts[i], len = lengthOf(map.nodes[i]);
    const x = Math.max(a, s), y = Math.min(b, s + len);
    if (y > x) out.push({ node: map.nodes[i], start: x - s, end: y - s });
  }
  for (const atom of map.atoms) if (atom.start >= a && atom.start + atom.length <= b) out.push({ node: atom.node, atom: true });
  return out;
}

/* ---------- 抽象树 → DOM（只建白名单里的元素与属性） ---------- */

const UI_ELEMENTS = new Set(['figure', 'h2', 'p', 'span', 'img', 'div']);
const ATTR_OK = /^(?:id|class|lang|dir|title|alt|colspan|rowspan|start|reversed|value|width|height|style|hidden|role|data-qm-(?:type|link|ext|img|noteref|note|ui))$/;

/**
 * 净化器输出的树（或 legacyUnitTree 生成的树）→ 真实节点。doc 只要 createElement、createTextNode。
 * 元素名与属性名再过一道白名单（纵深防御，不信任输入）；不在白名单里的元素只留里面的内容。
 * pairs：抽象节点 → 新节点。a 元素不带 href，书内链接、外链改成 role=link。
 */
export function toDom(node, doc, pairs = null) {
  if (isText(node)) {
    const t = doc.createTextNode(dataOf(node));
    pairs?.set(node, t);
    return t;
  }
  if (node.nodeType !== ELEMENT) return null;
  const name = nameOf(node);
  if (!ALLOWED_ELEMENTS.has(name) && !UI_ELEMENTS.has(name)) {
    const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : null;
    if (!frag) return null;
    for (const child of childrenOf(node)) { const c = toDom(child, doc, pairs); if (c) frag.appendChild(c); }
    return frag;
  }
  const el = doc.createElement(name);
  for (const a of attrsOf(node)) if (ATTR_OK.test(a.name)) el.setAttribute(a.name, a.value);
  if (name === 'a' && (attrsOf(node).some(a => a.name === 'data-qm-link' || a.name === 'data-qm-ext'))) { el.setAttribute('role', 'link'); el.setAttribute('tabindex', '0'); }
  pairs?.set(node, el);
  for (const child of childrenOf(node)) { const c = toDom(child, doc, pairs); if (c) el.appendChild(c); }
  return el;
}
