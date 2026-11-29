// 书内 XHTML 的重建式白名单净化（方案 3.3）：遍历解析得到的树，对允许的元素新建同名元素，逐个校验后才复制属性，
// 其余节点丢掉、只留里面的文字。从不把书里的串交给 innerHTML；输出是自建树，序列化后存进 reader_docs，渲染前再净化一遍。
// 只依赖抽象树接口，浏览器 DOM 与测试用的小型 XML 树走同一条路。
import { ELEMENT, TEXT, CDATA, XHTML_NS, SVG_NS, MATHML_NS, OPS_NS, XLINK_NS, XML_NS,
  makeElement, makeText, nameOf, attrsOf, childrenOf, stripXmlInvalid } from './qianmu-reader-tree.js';
import { sanitizeInlineStyle } from './qianmu-reader-css.js';

export const SANITIZE_LIMITS = Object.freeze({ nodes: 200000, depth: 64 });

// 允许的元素（同名重建）。
export const ALLOWED_ELEMENTS = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'nav', 'aside', 'p', 'span', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's', 'del', 'ins', 'sub', 'sup', 'small', 'mark',
  'q', 'cite', 'abbr', 'dfn', 'kbd', 'samp', 'var', 'bdi', 'bdo', 'ruby', 'rb', 'rt', 'rp', 'rtc', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'col', 'colgroup', 'figure', 'figcaption', 'img', 'a']);
// 改名：center → div.qm-center；font、big → span（尺寸、颜色转成内联样式）。
const RENAMED = { center: 'div', font: 'span', big: 'span', tt: 'code', strike: 's', acronym: 'abbr' };
// 连内容一起丢（style 先交给调用方收进书的样式）。
export const DROPPED_WITH_CONTENT = new Set(['script', 'style', 'link', 'meta', 'base', 'noscript', 'template', 'title', 'head', 'param', 'source', 'track', 'xml', 'math-annotation']);
// 丢掉标签、只留里面的文字（子元素也只取文字）。
export const TEXT_ONLY = new Set(['video', 'audio', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'canvas', 'option', 'optgroup', 'label', 'fieldset', 'legend', 'map', 'area', 'frame', 'frameset', 'applet', 'marquee', 'dialog', 'details', 'summary', 'output', 'meter', 'progress', 'datalist', 'portal', 'slot']);

// 千幕自己写的 data-qm-*：导入时书里同名属性一律丢（书不能伪造注号、链接）；读回存盘内容再净化时按格式校验后保留。
const OWN_DATA = {
  'data-qm-link': /^d\d+(?:#d\d+-[\p{L}\p{N}_.:-]{1,200})?$/u,
  'data-qm-ext': /^(?:https?:\/\/|mailto:)[^\s"<>]{1,2000}$/i,
  'data-qm-img': /^\d{1,6}$/,
  'data-qm-type': /^[a-z][a-z0-9-]{0,40}(?: [a-z][a-z0-9-]{0,40}){0,7}$/,
  'data-qm-noteref': /^n\d{1,6}$/,
  'data-qm-note': /^n\d{1,6}$/,
};
const ID_RE = /^d\d+-[\p{L}\p{N}_.:-]{1,200}$/u;
const SIZE_ON = new Set(['img', 'td', 'th', 'col']);
const FONT_SIZES = { 1: '0.63em', 2: '0.82em', 3: '1em', 4: '1.13em', 5: '1.5em', 6: '2em', 7: '3em' };

/** 书里的 id → 安全字符集（链接解析用同一个函数，两边对得上）。 */
export function safeId(raw) {
  const s = String(raw || '').trim().slice(0, 200);
  return s.replace(/[^\p{L}\p{N}_.:-]/gu, '_');
}
export const prefixedId = (doc, raw) => `d${doc}-${safeId(raw)}`;

function cleanText(value, max = 2000) {
  return stripXmlInvalid(String(value)).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max);
}
function classWords(value, keep = []) {
  const words = [];
  for (const word of String(value || '').split(/\s+/)) {
    if (/^[A-Za-z0-9_-]{1,64}$/.test(word) && !words.includes(word) && !/^qm-/i.test(word)) words.push(word);
    if (words.length >= 16) break;
  }
  return [...keep, ...words].join(' ');
}
function typeWords(value) {
  return String(value || '').toLowerCase().split(/\s+/).filter(w => /^[a-z][a-z0-9-]{0,40}$/.test(w)).slice(0, 8).join(' ');
}
const isXhtml = ns => ns == null || ns === '' || ns === XHTML_NS;

/**
 * 净化一个文档的 <body>（或任意根）。返回 { root: 自建的 body 元素, warnings, styles: [body 里 <style> 的文字], ids: Set }。
 * ctx:
 *   doc            第几个 spine 文档（id 前缀 d<doc>-）
 *   mode           'import'（书的原文）| 'stored'（读回自己存的 XHTML 再净化）
 *   resolveLink(href) → { doc, id? } | { ext } | null    只在 import 模式用
 *   resolveImage(src) → n | null                        只在 import 模式用
 *   resolveCssUrl(url) → 'qm-img:n' | null              内联样式里的 url
 *   limits         { nodes, depth }
 */
function* sanitizeSteps(source, ctx = {}) {
  const mode = ctx.mode === 'stored' ? 'stored' : 'import';
  const doc = Number(ctx.doc) || 0;
  const limits = { ...SANITIZE_LIMITS, ...(ctx.limits || {}) };
  const warnings = [], styles = [], ids = new Set();
  let nodes = 0, overNodes = false, overDepth = false, overStyles = 0;
  const root = makeElement('body', [], []);

  const appendText = (parent, data) => {
    const text = stripXmlInvalid(data);
    if (!text) return;
    const last = parent.childNodes[parent.childNodes.length - 1];
    if (last && last.nodeType === TEXT) { last.data += text; return; }
    if (nodes >= limits.nodes) {
      // 节点超限后不再新建节点：文字并进最近的文字节点，内容不丢
      overNodes = true;
      const tail = findLastText(parent);
      if (tail) { tail.data += text; return; }
    }
    nodes++;
    parent.childNodes.push(makeText(text));
  };
  const appendTextOnly = (parent, node) => {
    for (const child of childrenOf(node)) {
      if (child.nodeType === TEXT || child.nodeType === CDATA) appendText(parent, child.data ?? child.nodeValue ?? '');
      else if (child.nodeType === ELEMENT && !DROPPED_WITH_CONTENT.has(nameOf(child))) appendTextOnly(parent, child);
    }
  };

  const buildAttrs = (src, name, outName, extraClass) => {
    const out = [];
    let cls = extraClass ? [extraClass] : [];
    let style = '';
    let lang = '';
    for (const a of attrsOf(src)) {
      const an = a.name, local = String(a.localName || an).toLowerCase(), v = a.value;
      const ns = a.namespaceURI;
      if (an === 'xml:lang' || (ns === XML_NS && local === 'lang') || (an === 'lang' && !lang)) {
        if (/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/.test(v.trim())) lang = v.trim();
        continue;
      }
      if (an === 'epub:type' || (ns === OPS_NS && local === 'type')) {
        if (mode === 'import') { const words = typeWords(v); if (words) out.push({ name: 'data-qm-type', value: words }); }
        continue;
      }
      switch (an) {
        case 'id': {
          // 空 id 不收（以前会成 d3-，读回再净化时又被丢掉，两次结果不一致）
          if (mode === 'import') { const id = safeId(v) ? prefixedId(doc, v) : ''; if (id && !ids.has(id)) { ids.add(id); out.push({ name: 'id', value: id }); } }
          else if (ID_RE.test(v) && !ids.has(v)) { ids.add(v); out.push({ name: 'id', value: v }); }
          break;
        }
        case 'class': {
          const words = String(v).split(/\s+/);
          if (mode === 'stored' && words.includes('qm-center')) cls.push('qm-center');
          cls = classWords(v, cls).split(' ').filter(Boolean);
          break;
        }
        case 'dir': if (/^(ltr|rtl|auto)$/i.test(v.trim())) out.push({ name: 'dir', value: v.trim().toLowerCase() }); break;
        case 'title': case 'alt': { const text = cleanText(v); if (text || an === 'alt') out.push({ name: an, value: text }); break; }
        case 'colspan': case 'rowspan':
          if ((outName === 'td' || outName === 'th') && /^\d{1,3}$/.test(v.trim()) && Number(v) >= 1) out.push({ name: an, value: String(Number(v)) });
          break;
        case 'start': if (outName === 'ol' && /^-?\d{1,6}$/.test(v.trim())) out.push({ name: an, value: String(Number(v)) }); break;
        case 'value': if (outName === 'li' && /^-?\d{1,6}$/.test(v.trim())) out.push({ name: an, value: String(Number(v)) }); break;
        case 'reversed': if (outName === 'ol') out.push({ name: 'reversed', value: 'reversed' }); break;
        case 'hidden': out.push({ name: 'hidden', value: 'hidden' }); break;
        case 'width': case 'height':
          if (SIZE_ON.has(outName) && /^\d{1,5}$/.test(v.trim())) out.push({ name: an, value: String(Number(v)) });
          break;
        case 'style': style = sanitizeInlineStyle(v, outName, ctx.resolveCssUrl); if (style == null) { overStyles++; style = ''; } break;
        case 'role': {
          const words = String(v).toLowerCase().split(/\s+/).filter(w => /^doc-[a-z]{1,30}$/.test(w)).slice(0, 4).join(' ');
          if (words) out.push({ name: 'role', value: words });
          break;
        }
        case 'href': {
          if (mode !== 'import' || outName !== 'a') break;
          const target = typeof ctx.resolveLink === 'function' ? ctx.resolveLink(v) : null;
          if (target && Number.isInteger(target.doc)) {
            out.push({ name: 'data-qm-link', value: target.id ? `d${target.doc}#${prefixedId(target.doc, target.id)}` : `d${target.doc}` });
          } else if (target && typeof target.ext === 'string' && OWN_DATA['data-qm-ext'].test(target.ext)) {
            out.push({ name: 'data-qm-ext', value: target.ext });
          }
          break;
        }
        default:
          if (mode === 'stored' && an !== 'data-qm-img' && OWN_DATA[an] && OWN_DATA[an].test(v)) out.push({ name: an, value: v });
          // on*、srcset、xlink:*、formaction、data-*、zy-* 等其余属性一律不收
      }
    }
    if (name === 'font') {
      // <font size color face>：尺寸、颜色转成内联样式
      const size = attrsOf(src).find(a => a.name === 'size')?.value?.trim();
      const color = attrsOf(src).find(a => a.name === 'color')?.value?.trim();
      const extra = [];
      if (size && FONT_SIZES[size]) extra.push(`font-size:${FONT_SIZES[size]}`);
      if (color && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i.test(color)) extra.push(`color:${color}`);
      if (extra.length) style = [style, ...extra].filter(Boolean).join(';');
    } else if (name === 'big') style = [style, 'font-size:1.2em'].filter(Boolean).join(';');
    if (lang) out.push({ name: 'lang', value: lang });
    if (cls.length) out.push({ name: 'class', value: [...new Set(cls)].join(' ') });
    if (style) out.push({ name: 'style', value: style });
    return out;
  };

  const imageAttr = (src, outName) => {
    if (mode === 'stored') {
      const v = attrsOf(src).find(a => a.name === 'data-qm-img')?.value;
      return v && OWN_DATA['data-qm-img'].test(v) ? v : null;
    }
    let ref = null;
    for (const a of attrsOf(src)) {
      if (outName === 'img' && a.name === 'src') ref = a.value;
      else if (outName === 'svg-image' && (a.name === 'xlink:href' || (a.namespaceURI === XLINK_NS && a.localName === 'href') || a.name === 'href')) ref = a.value;
    }
    if (!ref || typeof ctx.resolveImage !== 'function') return null;
    const n = ctx.resolveImage(ref.trim());
    return Number.isInteger(n) && n > 0 ? String(n) : null;
  };

  let sinceYield = 0;
  const visit = function* (node, parent, depth) {
    for (const child of childrenOf(node)) {
      if (++sinceYield >= 400) { sinceYield = 0; yield; }
      if (child.nodeType === TEXT || child.nodeType === CDATA) { appendText(parent, child.data ?? child.nodeValue ?? ''); continue; }
      if (child.nodeType !== ELEMENT) continue;
      const ns = child.namespaceURI ?? null;
      const name = nameOf(child);
      if (DROPPED_WITH_CONTENT.has(name)) {
        if (name === 'style' && mode === 'import' && isXhtml(ns)) styles.push(childrenOf(child).map(n => n.data ?? n.nodeValue ?? '').join(''));
        continue;
      }
      if (ns === SVG_NS || name === 'svg') {
        // 只有一张 <image> 的 svg（常见的封面写法）转成 img；其余内联 SVG 只留文字
        if (name === 'svg') {
          const images = [];
          const scan = n => { for (const c of childrenOf(n)) if (c.nodeType === ELEMENT) { if (nameOf(c) === 'image') images.push(c); else scan(c); } };
          scan(child);
          const textLen = (function texts(n) { let t = ''; for (const c of childrenOf(n)) { if (c.nodeType === TEXT || c.nodeType === CDATA) t += c.data ?? ''; else if (c.nodeType === ELEMENT && !DROPPED_WITH_CONTENT.has(nameOf(c))) t += texts(c); } return t; })(child).trim().length;
          if (images.length === 1 && !textLen && mode === 'import') {
            const n = imageAttr(images[0], 'svg-image');
            if (n) { nodes++; parent.childNodes.push(makeElement('img', [{ name: 'data-qm-img', value: n }, { name: 'alt', value: '' }], [])); }
            continue;
          }
        }
        appendTextOnly(parent, child);
        continue;
      }
      if (ns === MATHML_NS || name === 'math') { appendTextOnly(parent, child); continue; }
      if (ns === OPS_NS) {
        // epub:switch 只取 epub:default；epub:case 丢
        if (name === 'switch') { for (const c of childrenOf(child)) if (c.nodeType === ELEMENT && nameOf(c) === 'default') yield* visit(c, parent, depth); }
        else if (name !== 'case') yield* visit(child, parent, depth);
        continue;
      }
      if (!isXhtml(ns)) { yield* visit(child, parent, depth); continue; }
      if (TEXT_ONLY.has(name)) { appendTextOnly(parent, child); continue; }
      let outName = RENAMED[name] || name;
      if (!ALLOWED_ELEMENTS.has(outName)) { yield* visit(child, parent, depth); continue; }   // 认不得的元素：去掉标签，内容照常
      if (depth >= limits.depth || nodes >= limits.nodes) {
        // 超深或超量：不再建元素，内容并进上层（文字不丢）
        if (depth >= limits.depth) overDepth = true; else overNodes = true;
        yield* visit(child, parent, depth);
        continue;
      }
      let imgN = null;
      if (outName === 'img') { imgN = imageAttr(child, 'img'); if (!imgN) continue; }   // 书外的图、找不到的图：整个不要
      const attrs = buildAttrs(child, name, outName, name === 'center' ? 'qm-center' : '');
      if (imgN) {
        attrs.unshift({ name: 'data-qm-img', value: imgN });
        if (!attrs.some(a => a.name === 'alt')) attrs.push({ name: 'alt', value: '' });
      }
      const el = makeElement(outName, attrs, []);
      nodes++;
      parent.childNodes.push(el);
      if (outName === 'img' || outName === 'br' || outName === 'hr' || outName === 'col') continue;
      yield* visit(child, el, depth + 1);
    }
  };

  yield* visit(source, root, 0);
  normalizeWhitespace(root);
  if (overNodes) warnings.push(`有文档超过 ${limits.nodes} 个节点，多出的部分只保留了文字`);
  if (overDepth) warnings.push(`有文档嵌套超过 ${limits.depth} 层，更深的部分只保留了文字`);
  if (overStyles) warnings.push('有元素的内联样式过长，未收');
  return { root, warnings, styles, ids };
}

/** 同步净化（渲染前再净化、测试用）。 */
export function sanitizeBookDocument(source, ctx = {}) {
  const steps = sanitizeSteps(source, ctx);
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}

/** 分片净化：每处理约 400 个节点问一次 pause()（导入时传 createSlicer()，让出主线程）。 */
export async function sanitizeBookDocumentAsync(source, ctx = {}, pause = async () => {}) {
  const steps = sanitizeSteps(source, ctx);
  for (;;) { const step = steps.next(); if (step.done) return step.value; await pause(); }
}

function findLastText(node) {
  for (let i = node.childNodes.length - 1; i >= 0; i--) {
    const c = node.childNodes[i];
    if (c.nodeType === TEXT) return c;
    if (c.nodeType === ELEMENT) { const t = findLastText(c); if (t) return t; }
  }
  return null;
}

// 块元素：投影在它们之间插虚拟换行，空白规整也以它们为界。
export const BLOCK_ELEMENTS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd', 'blockquote', 'pre', 'figure', 'figcaption',
  'tr', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'caption', 'hr', 'body', 'td', 'th']);

/**
 * 空白规整（方案 3.3）：pre 以外，文字里成串的 ASCII 空白压成一个空格，块首块尾与 br 两侧的空白去掉；
 * &nbsp;、全角空格不动。规整后 DOM 里看到的字与投影逐字相同。
 */
export function normalizeWhitespace(root) {
  let atStart = true, spaceBefore = false, last = null;
  const boundary = () => {
    if (last) last.data = last.data.replace(/ $/, '');
    last = null; atStart = true; spaceBefore = false;
  };
  const walk = (node, inPre) => {
    for (const child of node.childNodes) {
      if (child.nodeType === TEXT) {
        if (inPre) { if (child.data) { atStart = false; spaceBefore = false; last = null; } continue; }
        let t = child.data.replace(/[ \t\n\r\f]+/g, ' ');
        if (atStart || spaceBefore) t = t.replace(/^ /, '');
        child.data = t;
        if (t) { atStart = false; spaceBefore = t.endsWith(' '); last = spaceBefore ? child : null; }
        continue;
      }
      if (child.nodeType !== ELEMENT) continue;
      const name = child.localName;
      const block = BLOCK_ELEMENTS.has(name);
      if (block || name === 'br') boundary();
      if (name === 'img') { atStart = false; spaceBefore = false; last = null; continue; }
      walk(child, inPre || name === 'pre');
      if (block) boundary();
    }
  };
  walk(root, false);
  boundary();
  const prune = node => {
    node.childNodes = node.childNodes.filter(c => c.nodeType !== TEXT || c.data.length > 0);
    for (const c of node.childNodes) if (c.nodeType === ELEMENT) prune(c);
  };
  prune(root);
  return root;
}

/** 汇总白名单，供审阅与报告（只读）。 */
export function sanitizerAllowlist() {
  return {
    elements: [...ALLOWED_ELEMENTS].sort(),
    renamed: { ...RENAMED },
    droppedWithContent: [...DROPPED_WITH_CONTENT].sort(),
    textOnly: [...TEXT_ONLY].sort(),
    attributes: ['id (加 d<文档>- 前缀)', 'class (仅 [A-Za-z0-9_-]，≤16 个，qm- 开头的丢)', 'lang (由 xml:lang/lang)', 'dir', 'title', 'alt', 'colspan/rowspan (td/th)', 'start/reversed (ol)', 'value (li)',
      'width/height (仅 img/td/th/col，纯数字)', 'style (逐条过 CSS 白名单)', 'hidden', 'role (仅 doc-*)', 'epub:type → data-qm-type',
      'a@href → data-qm-link / data-qm-ext (http/https/mailto)', 'img@src、svg image@xlink:href → data-qm-img'],
    ownData: Object.keys(OWN_DATA),
  };
}
