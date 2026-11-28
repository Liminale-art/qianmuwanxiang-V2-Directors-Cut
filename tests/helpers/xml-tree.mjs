// 只给测试夹具用的小型严格 XML 解析器：node 测试里没有 DOMParser，净化与遍历都只依赖抽象树接口
// （nodeType、localName、namespaceURI、attributes、childNodes、data），这里按同一接口造树。
// 严格：标签不配对、属性没引号、未知实体都直接抛错（与浏览器 XML 解析器一样拒收坏文档）。
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
// 浏览器读带 XHTML DOCTYPE 的文档时认 HTML 实体；夹具里只用到这几个。
const XHTML_NAMED = { nbsp: ' ', mdash: '—', hellip: '…', copy: '©', ldquo: '“', rdquo: '”' };

function decodeEntities(s, allowHtml) {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (m, body) => {
    if (body[0] === '#') return String.fromCodePoint(body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10));
    if (NAMED[body] != null) return NAMED[body];
    if (allowHtml && XHTML_NAMED[body] != null) return XHTML_NAMED[body];
    throw new Error(`xml-tree: unknown entity &${body};`);
  }).replace(/&(?![#A-Za-z])/g, () => { throw new Error('xml-tree: bare &'); });
}

class Element {
  constructor(qname, ns, parent) {
    this.nodeType = 1; this.nodeName = qname; this.tagName = qname;
    const at = qname.indexOf(':');
    this.prefix = at > 0 ? qname.slice(0, at) : null;
    this.localName = at > 0 ? qname.slice(at + 1) : qname;
    this.namespaceURI = ns; this.attributes = []; this.childNodes = []; this.parentNode = parent;
  }
  getAttribute(name) { const a = this.attributes.find(x => x.name === name); return a ? a.value : null; }
  getAttributeNS(ns, local) { const a = this.attributes.find(x => x.namespaceURI === ns && x.localName === local); return a ? a.value : null; }
  get firstElementChild() { return this.childNodes.find(n => n.nodeType === 1) || null; }
  get textContent() { return this.childNodes.map(n => n.nodeType === 1 ? n.textContent : (n.nodeType === 3 || n.nodeType === 4 ? n.data : '')).join(''); }
  getElementsByTagName(name) {
    const out = [];
    const walk = node => { for (const c of node.childNodes) if (c.nodeType === 1) { if (name === '*' || c.nodeName === name || c.localName === name) out.push(c); walk(c); } };
    walk(this); return out;
  }
}

export function parseXml(source, { html = undefined } = {}) {
  const s = String(source);
  const allowHtml = html ?? /<!DOCTYPE\s+html/i.test(s);
  const doc = { nodeType: 9, childNodes: [], documentElement: null };
  const stack = [{ node: doc, ns: { xml: 'http://www.w3.org/XML/1998/namespace', '': null } }];
  let i = 0;
  const top = () => stack[stack.length - 1];
  const pushText = (text, type = 3) => {
    if (!text) return;
    const parent = top().node;
    if (parent === doc) { if (text.trim()) throw new Error('xml-tree: text outside root'); return; }
    parent.childNodes.push({ nodeType: type, data: text, nodeValue: text, parentNode: parent });
  };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { pushText(decodeEntities(s.slice(i), allowHtml)); break; }
    if (lt > i) pushText(decodeEntities(s.slice(i, lt), allowHtml));
    if (s.startsWith('<?', lt)) { const end = s.indexOf('?>', lt); if (end < 0) throw new Error('xml-tree: bad PI'); i = end + 2; continue; }
    if (s.startsWith('<!--', lt)) { const end = s.indexOf('-->', lt); if (end < 0) throw new Error('xml-tree: bad comment'); top().node.childNodes.push({ nodeType: 8, data: s.slice(lt + 4, end) }); i = end + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const end = s.indexOf(']]>', lt); if (end < 0) throw new Error('xml-tree: bad CDATA'); pushText(s.slice(lt + 9, end), 4); i = end + 3; continue; }
    if (s.startsWith('<!DOCTYPE', lt) || s.startsWith('<!doctype', lt)) {
      let depth = 0, j = lt;
      for (; j < s.length; j++) { if (s[j] === '[') depth++; else if (s[j] === ']') depth--; else if (s[j] === '>' && depth === 0) break; }
      i = j + 1; continue;
    }
    if (s[lt + 1] === '/') {
      const end = s.indexOf('>', lt);
      const name = s.slice(lt + 2, end).trim();
      const frame = stack.pop();
      if (!frame || frame.node === doc || frame.node.nodeName !== name) throw new Error(`xml-tree: mismatched </${name}>`);
      i = end + 1; continue;
    }
    // 开始标签
    const m = /^<([A-Za-z_][\w.\-]*(?::[A-Za-z_][\w.\-]*)?)/.exec(s.slice(lt, lt + 200));
    if (!m) throw new Error(`xml-tree: bad tag at ${lt}`);
    let j = lt + m[0].length;
    const rawAttrs = [];
    for (;;) {
      while (/\s/.test(s[j])) j++;
      if (s[j] === '>' || (s[j] === '/' && s[j + 1] === '>')) break;
      const am = /^([A-Za-z_][\w.\-]*(?::[A-Za-z_][\w.\-]*)?)\s*=\s*("|')/.exec(s.slice(j, j + 300));
      if (!am) throw new Error(`xml-tree: bad attribute at ${j}`);
      const q = am[2], start = j + am[0].length, end = s.indexOf(q, start);
      if (end < 0) throw new Error('xml-tree: unterminated attribute');
      if (s.slice(start, end).includes('<')) throw new Error('xml-tree: < in attribute');
      const value = decodeEntities(s.slice(start, end), allowHtml);
      rawAttrs.push([am[1], value]);
      j = end + 1;
    }
    const selfClose = s[j] === '/';
    i = j + (selfClose ? 2 : 1);
    const ns = { ...top().ns };
    for (const [name, value] of rawAttrs) {
      if (name === 'xmlns') ns[''] = value || null;
      else if (name.startsWith('xmlns:')) ns[name.slice(6)] = value;
    }
    const prefix = m[1].includes(':') ? m[1].split(':')[0] : '';
    if (prefix && !(prefix in ns)) throw new Error(`xml-tree: unbound prefix ${prefix}`);
    const parent = top().node;
    const el = new Element(m[1], ns[prefix] ?? null, parent === doc ? null : parent);
    const seen = new Set();
    for (const [name, value] of rawAttrs) {
      if (seen.has(name)) throw new Error(`xml-tree: duplicate attribute ${name}`);
      seen.add(name);
      const at = name.indexOf(':');
      const aPrefix = at > 0 ? name.slice(0, at) : '';
      const local = at > 0 ? name.slice(at + 1) : name;
      const aNs = name === 'xmlns' || aPrefix === 'xmlns' ? 'http://www.w3.org/2000/xmlns/' : aPrefix ? ns[aPrefix] : null;
      if (aPrefix && aPrefix !== 'xmlns' && aNs === undefined) throw new Error(`xml-tree: unbound attribute prefix ${aPrefix}`);
      el.attributes.push({ name, value, localName: local, prefix: aPrefix || null, namespaceURI: aNs ?? null });
    }
    if (parent === doc) { if (doc.documentElement) throw new Error('xml-tree: two roots'); doc.documentElement = el; }
    parent.childNodes.push(el);
    if (!selfClose) stack.push({ node: el, ns });
  }
  if (stack.length !== 1) throw new Error('xml-tree: unclosed element');
  if (!doc.documentElement) throw new Error('xml-tree: no root');
  doc.getElementsByTagName = name => [...(name === '*' || doc.documentElement.nodeName === name || doc.documentElement.localName === name ? [doc.documentElement] : []), ...doc.documentElement.getElementsByTagName(name)];
  return doc;
}

/** 与 qianmu-reader-epub.js 的 parseXml 回调同一形状：成功返回文档，坏文档返回 null。 */
export function parseXmlOrNull(source) {
  try { return parseXml(source); } catch (_) { return null; }
}
