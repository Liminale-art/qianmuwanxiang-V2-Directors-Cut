// 注释识别（方案 4.3），导入时做，结果写进 reader_docs 的 `${bookId}::notes`。只在能确定时认，宁可漏认：
// 注号必须是一个书内链接（a），而且能找到它指向的目标；只有类名、没有链接的图（例如同一个类名也用在正文里的
// 字形小图上）一律不当注释。判定（任一条）：
// 1. a[epub:type~=noteref]、a[role=doc-noteref]；
// 2. a 或其祖先的类名（按词，不按子串）是常见的注释类名；
// 3. 无标记的 a：链接文字形如 [1]、①、注1、*，并且目标带回链、或在注释容器里、或以同一个注号开头且不超过 2000 字。
// 被引用到的 footnote 在正文里隐藏（data-qm-note，不计入投影）；endnote 与没人引用的留在正文。注号本身标 data-qm-noteref。
import { ELEMENT, TEXT, attrOf, setAttr, childrenOf, nameOf, textContentOf, serializeChildren, makeElement, makeText } from './qianmu-reader-tree.js';
import { PROJECTION_BLOCKS } from './qianmu-reader-model.js';
import { normalizeWhitespace } from './qianmu-reader-sanitize.js';

const NOTE_CLASSES = new Set(['duokan-footnote', 'footnote', 'noteref', 'qqreader-footnote', 'fn', 'note-ref', 'zhu']);
const CONTAINER_CLASSES = new Set(['duokan-footnote-item', 'duokan-footnote-content', 'footnotes', 'footnote']);
// 注号文字：[1]、①、注1、*。数字到四位：上千条尾注的书第 1000 条起也要认得出来。
const MARKER = /^(?:\[?\d{1,4}\]?|[①-⑳]|注\d+|\*)$/;
const BACKLINK_TEXT = /^(?:↩|↩︎|返回|回到正文|↑|\^|back)$/i;

const words = (el, name) => String(attrOf(el, name) || '').toLowerCase().split(/\s+/).filter(Boolean);
const typeOf = el => [...words(el, 'data-qm-type'), ...words(el, 'role')];

function indexTrees(docs) {
  const parent = new Map(), byId = new Map(), links = [];
  for (const { index, root } of docs) {
    const walk = node => {
      for (const child of childrenOf(node)) {
        if (child.nodeType !== ELEMENT) continue;
        parent.set(child, node);
        const id = attrOf(child, 'id');
        if (id) byId.set(`d${index}#${id}`, { el: child, doc: index });
        if (nameOf(child) === 'a' && attrOf(child, 'data-qm-link')?.includes('#')) links.push({ el: child, doc: index });
        walk(child);
      }
    };
    walk(root);
  }
  return { parent, byId, links };
}

function ancestors(el, parent, max = 6) {
  const out = [];
  for (let cur = parent.get(el); cur && out.length < max; cur = parent.get(cur)) out.push(cur);
  return out;
}

const isContainer = el => {
  const name = nameOf(el), type = typeOf(el);
  if (name === 'aside') return true;
  if (type.some(t => /^(?:footnote|endnote|rearnote|note|doc-footnote|doc-endnote|footnotes|endnotes|doc-endnotes)$/.test(t))) return true;
  return words(el, 'class').some(w => CONTAINER_CLASSES.has(w));
};

// sameDoc：注文与注号在同一个文档里。只有 footnote 类名、没写 epub:type 的书，注文排在章末的按脚注收起；集中在书末另一个文档里的仍是尾注。
function noteKind(body, parent, sameDoc = false) {
  for (const el of [body, ...ancestors(body, parent, 4)]) {
    const type = typeOf(el);
    if (type.some(t => /^(?:endnote|rearnote|doc-endnote|endnotes|doc-endnotes)$/.test(t))) return 'endnote';
    if (type.some(t => /^(?:footnote|doc-footnote)$/.test(t)) || nameOf(el) === 'aside' || words(el, 'class').some(w => /^duokan-footnote/.test(w))) return 'footnote';
  }
  if (sameDoc && [body, ...ancestors(body, parent, 2)].some(el => words(el, 'class').some(w => w === 'footnote' || w === 'footnotes'))) return 'footnote';
  return 'endnote';
}

// 目标 → 注释体：行内元素往上找到块；块的父容器只包着它一个时连容器一起（多看式 aside>ol>li）。
function noteBody(target, parent) {
  let body = target;
  while (body && !PROJECTION_BLOCKS.has(nameOf(body)) && nameOf(body) !== 'aside' && parent.get(body)) body = parent.get(body);
  for (let i = 0; i < 3; i++) {
    const up = parent.get(body);
    if (!up || nameOf(up) === 'body' || !isContainer(up)) break;
    const elements = childrenOf(up).filter(c => c.nodeType === ELEMENT || (c.nodeType === TEXT && c.data.trim()));
    if (elements.length !== 1) break;
    body = up;
  }
  return body;
}

function cloneTree(node) {
  if (node.nodeType === TEXT) return makeText(node.data);
  return makeElement(node.localName, node.attributes.map(a => ({ ...a })), childrenOf(node).filter(c => c.nodeType === ELEMENT || c.nodeType === TEXT).map(cloneTree));
}

// 弹窗里不要回链：指回注号的 a、「↩」「返回」之类的链接都去掉。
function stripBacklinks(node, refIds) {
  node.childNodes = node.childNodes.filter(child => {
    if (child.nodeType !== ELEMENT) return true;
    if (nameOf(child) === 'a') {
      const link = attrOf(child, 'data-qm-link') || '';
      const target = link.split('#')[1] || '';
      if ((target && refIds.has(target)) || BACKLINK_TEXT.test(textContentOf(child).trim())) return false;
    }
    stripBacklinks(child, refIds);
    return true;
  });
  return node;
}

/**
 * docs: [{ index, root }]（净化后的树，含非 linear 文档）。就地给注号、被隐藏的注释体加标记。
 * 返回 { notes: {key: {html, kind, doc, id, hidden}}, refs: {`d<doc>#<id>`: key}, count }。
 */
export function detectFootnotes(docs) {
  const { parent, byId, links } = indexTrees(docs);
  const notes = {}, refs = {}, bodyKey = new Map(), refIdsOf = new Map();
  let next = 1;
  for (const { el: a, doc } of links) {
    const link = attrOf(a, 'data-qm-link');
    const [docPart, idPart] = link.split('#');
    const target = byId.get(`${docPart}#${idPart}`);
    // 目标也是一个链接（注号与注文互相指着）：目标在它那一段的开头，才是注文那一侧；否则这是注文里的回链
    if (target && nameOf(target.el) === 'a' && attrOf(target.el, 'data-qm-link')) {
      const label = textContentOf(target.el).trim();
      if (!label || !textContentOf(noteBody(target.el, parent)).trimStart().startsWith(label)) continue;
    }
    const type = typeOf(a);
    const byType = type.includes('noteref') || type.includes('doc-noteref');
    const byClass = [a, ...ancestors(a, parent, 3)].some(el => words(el, 'class').some(w => NOTE_CLASSES.has(w)));
    const marker = textContentOf(a).replace(/\s+/g, '');
    let accepted = byType || byClass;
    if (!accepted && target && MARKER.test(marker)) {
      const aid = attrOf(a, 'id');
      const body = noteBody(target.el, parent);
      const backlink = aid && (function hasBack(n) { for (const c of childrenOf(n)) { if (c.nodeType !== ELEMENT) continue; if (nameOf(c) === 'a' && (attrOf(c, 'data-qm-link') || '').endsWith(`#${aid}`)) return true; if (hasBack(c)) return true; } return false; })(body);
      const inContainer = [body, ...ancestors(body, parent, 4)].some(isContainer);
      const text = textContentOf(body).replace(/\s+/g, '');
      const sameMarker = text.length <= 2000 && text.startsWith(marker.replace(/^\[|\]$/g, '')) || text.startsWith(marker);
      accepted = !!(backlink || inContainer || sameMarker);
    }
    if (!accepted) continue;
    if (!target) {
      // 注号有标记却找不到目标：图注号的 alt 当注文（多看式写法 alt 就是注释全文）
      if (!byType) continue;
      const img = (function first(n) { for (const c of childrenOf(n)) { if (c.nodeType !== ELEMENT) continue; if (nameOf(c) === 'img') return c; const f = first(c); if (f) return f; } return null; })(a);
      const alt = img ? String(attrOf(img, 'alt') || '').trim() : '';
      if (!alt) continue;
      const key = `n${next++}`;
      notes[key] = { html: serializeChildren(makeElement('div', [], [makeElement('p', [], [makeText(alt)])])), kind: 'footnote', doc, id: '', hidden: false };
      setAttr(a, 'data-qm-noteref', key);
      continue;
    }
    const body = noteBody(target.el, parent);
    if (body === a || ancestors(a, parent, 64).includes(body)) continue;   // 注号指向自己所在的段落：不是注释
    let key = bodyKey.get(body);
    if (!key) {
      key = `n${next++}`;
      bodyKey.set(body, key);
      const kind = noteKind(body, parent, target.doc === doc);
      notes[key] = { html: '', kind, doc: target.doc, id: idPart, hidden: kind === 'footnote' };
      refIdsOf.set(key, new Set());
    }
    refs[`${docPart}#${idPart}`] = key;
    const aid = attrOf(a, 'id');
    if (aid) refIdsOf.get(key).add(aid);
    setAttr(a, 'data-qm-noteref', key);
  }
  for (const [body, key] of bodyKey) {
    const note = notes[key];
    note.html = serializeChildren(normalizeWhitespace(stripBacklinks(cloneTree(body), refIdsOf.get(key))));
    if (note.hidden) setAttr(body, 'data-qm-note', key);
  }
  // 注文收起后，它前面那条分隔线后面若没有别的内容，也一起收起
  for (const [body, key] of bodyKey) {
    if (!notes[key].hidden) continue;
    const siblings = childrenOf(parent.get(body)).filter(n => n.nodeType === ELEMENT || (n.nodeType === TEXT && n.data.trim()));
    let i = siblings.indexOf(body) - 1;
    while (i >= 0 && siblings[i].nodeType === ELEMENT && attrOf(siblings[i], 'data-qm-note') != null) i--;
    const line = siblings[i];
    if (line?.nodeType === ELEMENT && nameOf(line) === 'hr' && siblings.slice(i + 1).every(n => n.nodeType === ELEMENT && attrOf(n, 'data-qm-note') != null)) setAttr(line, 'hidden', '');
  }
  return { notes, refs, count: Object.keys(notes).length };
}
