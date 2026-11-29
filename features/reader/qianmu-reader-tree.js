// 伴读新内容模型的最小树：净化器输出、投影遍历、序列化共用。
// 只依赖抽象接口（nodeType、localName、attributes、childNodes、data），所以浏览器 DOM、测试里的小型 XML 树、
// 这里自建的输出树都能走同一套遍历。纯函数，不碰 DOM、不读设置，可在 Worker 与 node 测试里用。

export const ELEMENT = 1, TEXT = 3, CDATA = 4, COMMENT = 8, DOCUMENT = 9;
export const XHTML_NS = 'http://www.w3.org/1999/xhtml';
export const SVG_NS = 'http://www.w3.org/2000/svg';
export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
export const OPS_NS = 'http://www.idpf.org/2007/ops';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';

// 输出树：元素 {nodeType:1, localName, attributes:[{name, value}], childNodes:[]}，文字 {nodeType:3, data}。
export function makeElement(localName, attributes = [], childNodes = []) {
  return { nodeType: ELEMENT, localName, attributes, childNodes };
}
export function makeText(data) { return { nodeType: TEXT, data: String(data) }; }

/** 元素名（小写，不带前缀）。 */
export function nameOf(node) { return String(node?.localName || node?.nodeName || '').toLowerCase().replace(/^.*:/, ''); }

/** 按序取属性列表 [{name, value, localName, namespaceURI}]；NamedNodeMap 与数组都行。 */
export function attrsOf(node) {
  const list = node?.attributes;
  if (!list) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a) out.push({ name: String(a.name ?? a.nodeName ?? ''), value: String(a.value ?? a.nodeValue ?? ''), localName: String(a.localName ?? a.name ?? ''), namespaceURI: a.namespaceURI ?? null });
  }
  return out;
}

/** 按名字取属性值，没有为 null。名字区分前缀（'epub:type' 与 'type' 是两个属性）。 */
export function attrOf(node, name) {
  if (!node || node.nodeType !== ELEMENT) return null;
  if (typeof node.getAttribute === 'function') return node.getAttribute(name);
  for (const a of node.attributes || []) if (a.name === name) return a.value;
  return null;
}

export function setAttr(node, name, value) {
  const list = node.attributes;
  for (const a of list) if (a.name === name) { a.value = String(value); return; }
  list.push({ name, value: String(value) });
}

export function removeAttr(node, name) {
  const i = node.attributes.findIndex(a => a.name === name);
  if (i >= 0) node.attributes.splice(i, 1);
}

export function hasClassWord(node, words) {
  const cls = attrOf(node, 'class');
  if (!cls) return false;
  return cls.split(/\s+/).some(word => words.has(word.toLowerCase()));
}

export function childrenOf(node) {
  const list = node?.childNodes;
  if (!list) return [];
  return Array.isArray(list) ? list : Array.from(list);
}

/** 子树里的全部文字（不管块界）。 */
export function textContentOf(node) {
  if (!node) return '';
  if (node.nodeType === TEXT || node.nodeType === CDATA) return String(node.data ?? node.nodeValue ?? '');
  let out = '';
  for (const child of childrenOf(node)) out += textContentOf(child);
  return out;
}

/** 深度优先遍历元素；visit 返回 false 时不进子树。 */
export function walkElements(node, visit) {
  for (const child of childrenOf(node)) {
    if (child.nodeType !== ELEMENT) continue;
    if (visit(child) === false) continue;
    walkElements(child, visit);
  }
}

// XML 1.0 不允许的字符：除 \t\n\r 外的 C0 控制符、孤立的代理项、U+FFFE/U+FFFF。净化时就去掉，
// 这样存下的 XHTML 一定能被 XML 解析器读回，投影与 DOM 里的字也逐个对得上。
// 不用正则后行断言：旧版 Safari 不认，整个阅读块会因此载入失败。
const XML_INVALID_QUICK = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF￾￿]/;
export function stripXmlInvalid(text) {
  const s = String(text);
  if (!XML_INVALID_QUICK.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xDC00 && d <= 0xDFFF) { out += s[i] + s[i + 1]; i++; }
      continue;
    }
    if ((c >= 0xDC00 && c <= 0xDFFF) || c === 0xFFFE || c === 0xFFFF) continue;
    if (c < 0x20 && c !== 9 && c !== 10 && c !== 13) continue;
    out += s[i];
  }
  return out;
}

// \r 也要写成字符引用：XML 解析读回时会把字面的 \r（含 \r\n）规整成 \n，pre 里的字就与投影对不上了
const escText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
const escAttr = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');
const VOID = new Set(['br', 'hr', 'img', 'col', 'wbr']);

/** 输出树 → XHTML 串（只序列化自建树；属性名、元素名都已由净化器限定）。 */
export function serializeNode(node) {
  if (node.nodeType === TEXT) return escText(node.data);
  if (node.nodeType !== ELEMENT) return '';
  const name = node.localName;
  let out = `<${name}`;
  for (const a of node.attributes) out += ` ${a.name}="${escAttr(a.value)}"`;
  if (VOID.has(name) && !node.childNodes.length) return `${out}/>`;
  out += '>';
  for (const child of node.childNodes) out += serializeNode(child);
  return `${out}</${name}>`;
}

export function serializeChildren(node) {
  let out = '';
  for (const child of node.childNodes) out += serializeNode(child);
  return out;
}

/** 让出主线程：有 scheduler.yield 就用，否则 setTimeout 0。 */
export function yieldToMain() {
  const scheduler = globalThis.scheduler;
  if (scheduler && typeof scheduler.yield === 'function') return scheduler.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}

/** 分片执行器：每片约 sliceMs 毫秒后让出一次。 */
export function createSlicer(sliceMs = 12, now = () => (globalThis.performance?.now?.() ?? Date.now())) {
  let started = now();
  return async () => {
    if (now() - started < sliceMs) return;
    await yieldToMain();
    started = now();
  };
}
