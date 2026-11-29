// 阅读视图的 DOM ↔ 投影对应（方案 5.2）与渲染路径的安全（3.5）。node 没有 DOMParser：存盘的 XHTML 用 xml-tree 读回，
// 渲染用一个只有 createElement／createTextNode 的小假文档，走的是与浏览器同一组函数：再净化 → topBlocks → 引号 span
// → toDom → mapBlocks（与导入时生成投影的同一个遍历）。夹具用中性占位文字。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXml } from './helpers/xml-tree.mjs';
import { VECTORS } from './helpers/reader-xss-vectors.mjs';
import { sanitizeBookDocument, ALLOWED_ELEMENTS } from '../features/reader/qianmu-reader-sanitize.js';
import { topBlocks, projectBlocks } from '../features/reader/qianmu-reader-model.js';
import { serializeChildren, makeElement, makeText } from '../features/reader/qianmu-reader-tree.js';
import { mapBlocks, legacyUnitTree, remapNodes, wrapQuotes, toDom, offsetToPoint, pointToOffset, rangeSegments } from '../features/reader/qianmu-reader-anchor.js';

/* ── 小假文档：够 toDom 与遍历用（nodeType、localName、attributes、childNodes、parentNode、getAttribute） ── */
class FakeNode {
  constructor(type) { this.nodeType = type; this.childNodes = []; this.parentNode = null; }
  appendChild(child) {
    if (child.nodeType === 11) { for (const c of [...child.childNodes]) this.appendChild(c); child.childNodes = []; return child; }
    child.parentNode = this; this.childNodes.push(child); return child;
  }
}
class FakeElement extends FakeNode {
  constructor(name) { super(1); this.localName = name; this.attributes = []; }
  setAttribute(name, value) { const a = this.attributes.find(x => x.name === name); if (a) a.value = String(value); else this.attributes.push({ name, value: String(value) }); }
  getAttribute(name) { const a = this.attributes.find(x => x.name === name); return a ? a.value : null; }
}
class FakeText extends FakeNode { constructor(data) { super(3); this.data = String(data); } }
const fakeDoc = { createElement: n => new FakeElement(n), createTextNode: d => new FakeText(d), createDocumentFragment: () => new FakeNode(11) };

const XHTML = 'http://www.w3.org/1999/xhtml';
const storedRoot = (xhtml, doc) => sanitizeBookDocument(parseXml(`<body xmlns="${XHTML}">${xhtml}</body>`).documentElement, { doc, mode: 'stored', resolveCssUrl: () => null }).root;

// 渲染一个单元的几段（同 qianmu-reader-view.js 的 buildStyled，只是换成假文档）
function renderParts(parts) {
  const domBlocks = [];
  for (const { root, from, to } of parts) {
    const { blocks } = topBlocks(root);
    const container = fakeDoc.createElement('div');
    for (const block of blocks.slice(from, to ?? blocks.length)) {
      const holder = makeElement('div', [], block.slice());
      wrapQuotes(holder);
      const nodes = [];
      for (const node of holder.childNodes) {
        const dom = toDom(node, fakeDoc);
        if (!dom) continue;
        if (dom.nodeType === 11) nodes.push(...dom.childNodes); else nodes.push(dom);
        container.appendChild(dom);
      }
      domBlocks.push(nodes);
    }
  }
  return mapBlocks(domBlocks);
}
// 导入时那份投影：同一组块，不包引号、不转 DOM
const importedText = parts => projectBlocks(parts.flatMap(({ root, from, to }) => topBlocks(root).blocks.slice(from, to ?? undefined))).text;

const DOC_A = `<h2 id="d0-t">第一章　占位</h2>`
  + `<p>他说：“走吧。”她没有回答。<span class="x">同一句话</span>出现两次，同一句话。</p>`
  + `<p>字形<img data-qm-img="3" alt=""/>夹在句中，<img data-qm-img="4" alt="卦"/>也在。注号<sup><a data-qm-noteref="n1" data-qm-link="d0#d0-fn1">[1]</a></sup>不计字。</p>`
  + `<figure><img data-qm-img="5" alt="远山"/><figcaption>图注文字</figcaption></figure>`
  + `<p><ruby>漢<rt>han</rt>字<rt>zi</rt></ruby>带注音；换<br/>行之后。</p>`
  + `<table><tr><td>甲</td><td>乙</td></tr><tr><td>丙</td><td>丁</td></tr></table>`
  + `<aside data-qm-note="n1" id="d0-fn1"><p>被引用的注释，正文里不显示</p></aside>`
  + `<pre>  原样  保留\n的诗行</pre>`
  + `<p>“开了引号没有关</p><p>«外文引号» 与 「直角」『双直角』＂全角＂ "ascii"</p>`;
const DOC_B = `<div class="wrap"><p>第二个文件的第一段。</p><p>第二段，<em>强调</em>与<strong>加粗</strong>。</p><p>第三段。</p></div>`;

function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const VIRTUAL = /^[\n ]*$/;

function roundTrip(map, label, rand, virtual = VIRTUAL) {
  const text = map.text;
  map.nodes.forEach((node, i) => assert.equal(node.data, text.slice(map.starts[i], map.starts[i] + node.data.length), `${label}: node ${i} sits at its offset`));
  for (let i = 1; i < map.starts.length; i++) assert.ok(map.starts[i] > map.starts[i - 1], `${label}: starts increase`);
  for (let k = 0; k < 200; k++) {
    const off = Math.floor(rand() * (text.length + 1));
    for (const affinity of ['start', 'end']) {
      const p = offsetToPoint(map, off, affinity);
      assert.ok(p, `${label}: point for ${off}`);
      if (p.atom) {
        // 图本身，或隔着虚拟字符紧挨着图（before 表示点在图前）
        const atom = map.atoms.find(a => a.node === p.node), edge = p.before ? atom.start : atom.start + atom.length;
        const between = off < edge ? text.slice(off, edge) : text.slice(edge, off);
        assert.ok((off >= atom.start && off <= atom.start + atom.length) || virtual.test(between), `${label}: picture next to ${off}`);
        continue;
      }
      const back = pointToOffset(map, p.node, p.offset, affinity === 'end');
      if (back === off) continue;
      // 落在虚拟字符（块间换行、单元格间空格、被跳过的注号注音所在处）上：回到相邻节点的边界，中间只隔虚拟字符
      // （单元开头的空白之前没有节点，只能往后落）
      const gap = text.slice(Math.min(back, off), Math.max(back, off));
      if (off >= map.items[0].start) assert.ok(affinity === 'end' ? back < off : back > off, `${label}: ${affinity} snaps toward the ${affinity === 'end' ? 'previous' : 'next'} node (${off}→${back})`);
      assert.match(gap, virtual, `${label}: only virtual characters between ${off} and ${back}: ${JSON.stringify(gap)}`);
    }
  }
}

test('200 random offsets per unit round-trip between the projection and the rendered nodes', () => {
  const a = storedRoot(DOC_A, 0), b = storedRoot(DOC_B, 1);
  const total = topBlocks(a).blocks.length;
  // 一个单元由两个文档拼成（续篇合并），另一个单元是文件中间拆出来的后半
  const units = [[{ root: a, from: 0, to: 4 }], [{ root: a, from: 4, to: total }, { root: b, from: 0 }]];
  const rand = seeded(20261129);
  units.forEach((parts, i) => {
    const map = renderParts(parts);
    assert.equal(map.text, importedText(parts), `unit ${i}: the rendered DOM maps onto exactly the imported projection`);
    roundTrip(map, `unit ${i}`, rand);
  });
});

test('skipped nodes, atoms and element boundaries resolve to sensible offsets', () => {
  const root = storedRoot(DOC_A, 0);
  const map = renderParts([{ root, from: 0 }]);
  const text = map.text;
  assert.doesNotMatch(text, /\[1\]|han|zi|被引用的注释/, 'note markers, ruby text and the referenced note body are not in the projection');
  assert.match(text, /字形夹在句中，卦也在/, 'an inline glyph counts only a one-or-two character alt');
  assert.match(text, /\n〔图：远山〕\n图注文字/, 'a picture standing alone is a line of its own');
  assert.match(text, /甲 乙\n丙 丁/, 'cells on a row are separated by a virtual space');
  assert.match(text, / {2}原样 {2}保留\n的诗行/, 'pre keeps its spaces');
  const atom = map.atoms.find(x => x.length === '〔图：远山〕'.length);
  assert.equal(text.slice(atom.start, atom.start + atom.length), '〔图：远山〕');
  assert.deepEqual(offsetToPoint(map, atom.start + 2), { node: atom.node, offset: 0, atom: true, before: true });
  // 注号里的文字：起点算在它所在之处，终点也是
  const ref = map.spans.keys().next() && [...map.spans.keys()].find(n => n.nodeType === 1 && n.getAttribute?.('data-qm-noteref'));
  const refText = ref.childNodes[0];
  const at = pointToOffset(map, refText, 1, false);
  assert.equal(text.slice(at - 2, at), '注号', 'a point inside a note marker lands right after the word before it');
  // 元素上的点：offset 指向的子节点之前；元素末尾 → 元素内容的末尾
  const firstP = [...map.spans.keys()].find(n => n.nodeType === 1 && n.localName === 'p');
  assert.equal(pointToOffset(map, firstP, 0), text.indexOf('他说'));
  assert.equal(text.slice(pointToOffset(map, firstP, firstP.childNodes.length, true) - 5, pointToOffset(map, firstP, firstP.childNodes.length, true)), '同一句话。');
});

test('quote spans split text nodes without changing a character or breaking the map', () => {
  const root = storedRoot(DOC_A, 0);
  const before = importedText([{ root, from: 0 }]);
  const map = renderParts([{ root, from: 0 }]);
  assert.equal(map.text, before);
  const quotes = map.nodes.filter(n => n.parentNode?.getAttribute?.('class') === 'qm-q').map(n => n.data);
  assert.deepEqual(quotes, ['“走吧。”', '«外文引号»', '「直角」', '『双直角』', '＂全角＂', '"ascii"']);
  assert.ok(!quotes.some(q => q.startsWith('“开了')), 'an unclosed quote is left alone');
  // 再包一遍不会套娃
  const again = renderParts([{ root, from: 0 }]);
  assert.equal(again.nodes.filter(n => n.parentNode?.getAttribute?.('class') === 'qm-q').length, quotes.length);
});

test('a mark paints only its own range: the second copy of the same words, and a mark across blocks', () => {
  const root = storedRoot(DOC_A, 0);
  const map = renderParts([{ root, from: 0 }]);
  const text = map.text, second = text.lastIndexOf('同一句话');
  assert.notEqual(second, text.indexOf('同一句话'));
  const own = rangeSegments(map, second, second + 4);
  assert.deepEqual(own.map(s => s.node.data.slice(s.start, s.end)), ['同一句话']);
  assert.equal(map.starts[map.nodes.indexOf(own[0].node)] + own[0].start, second);
  const from = text.indexOf('她没有'), to = text.indexOf('夹在句中');
  const across = rangeSegments(map, from, to);
  assert.equal(across.filter(s => !s.atom).map(s => s.node.data.slice(s.start, s.end)).join(''), text.slice(from, to).replace(/\n/g, ''));
  const figure = map.atoms.find(a => a.length === 6);
  assert.ok(rangeSegments(map, figure.start - 1, figure.start + figure.length + 1).some(s => s.atom && s.node === figure.node), 'a picture inside the range is included whole');
});

test('old books and TXT: the DOM generated from the projection maps back to it, placeholders and odd spacing included', () => {
  const content = '　　第一段，开头有全角空格。\n\n第二段  里有两个空格。\n⟦img:7⟧\n“引号里的话”和后文。\n\n\n最后一段';
  const { nodes, map } = legacyUnitTree(content, { title: '第一章' });
  const pairs = new Map(), container = fakeDoc.createElement('div');
  for (const node of nodes) container.appendChild(toDom(node, fakeDoc, pairs));
  const dom = remapNodes(map, pairs);
  assert.equal(dom.text, content);
  assert.ok(dom.nodes.every(n => n instanceof FakeText), 'the map now points at the rendered nodes');
  assert.equal(container.childNodes[0].getAttribute('data-qm-ui'), '', 'the old-book title is reader UI, not text');
  roundTrip(dom, 'legacy', seeded(7), /^\s*$/);   // 旧书：行首行尾的空白（含全角空格）只在投影里
  const img = dom.atoms[0];
  assert.equal(content.slice(img.start, img.start + img.length), '⟦img:7⟧');
  assert.equal(img.node.getAttribute('data-qm-img'), '7');
});

test('render path: stored XHTML carrying the public XSS vectors never yields script, handlers, links or foreign markup', () => {
  const importCtx = { doc: 3, resolveLink: href => (href.startsWith('#') ? { doc: 3, id: href.slice(1) } : /^https?:|^mailto:/.test(href) ? { ext: href } : null), resolveImage: src => (/^(?:\.\.\/)?img\/\w+\.(png|jpg|svg)$/.test(src) ? 7 : null), resolveCssUrl: () => null };
  const NS = 'xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:m="http://www.w3.org/1998/Math/MathML"';
  const UI = new Set(['figure', 'h2', 'p', 'span', 'img', 'div']);
  const check = (node, vector) => {
    for (const child of node.childNodes) {
      if (child.nodeType !== 1) continue;
      assert.ok(ALLOWED_ELEMENTS.has(child.localName) || UI.has(child.localName), `element ${child.localName} from ${vector}`);
      for (const a of child.attributes) {
        assert.doesNotMatch(a.name, /^(?:on|href|src|srcset|xlink|formaction|action|data-(?!qm-))/i, `attribute ${a.name} from ${vector}`);
        if (a.name === 'style') assert.doesNotMatch(a.value, /url\(|expression|javascript|fixed|absolute|z-index|behavior|binding/i, vector);
        if (a.name === 'data-qm-img') assert.match(a.value, /^\d+$/);
      }
      check(child, vector);
    }
  };
  for (const vector of VECTORS) {
    // 导入：书的原文 → 净化 → 存盘串；渲染：读回 → 再净化（stored）→ toDom
    const body = parseXml(`<html ${NS}><body>${vector}</body></html>`).documentElement.childNodes.find(n => n.localName === 'body');
    const stored = serializeChildren(sanitizeBookDocument(body, importCtx).root);
    const root = storedRoot(stored, 3);
    const container = fakeDoc.createElement('div');
    for (const node of root.childNodes) { const dom = toDom(node, fakeDoc); if (dom) container.appendChild(dom); }
    check(container, vector);
  }
  // 纵深防御：就算树被换成伪造的，toDom 也只建白名单里的元素与属性
  const forged = makeElement('div', [], [
    makeElement('script', [{ name: 'onclick', value: 'alert(1)' }], [makeText('alert(1)')]),
    makeElement('a', [{ name: 'href', value: 'javascript:alert(1)' }, { name: 'onclick', value: 'x' }, { name: 'data-qm-link', value: 'd1' }], [makeText('链接')]),
    makeElement('img', [{ name: 'src', value: 'http://evil/x.png' }, { name: 'onerror', value: 'x' }, { name: 'data-qm-img', value: '2' }], []),
    makeElement('iframe', [{ name: 'src', value: 'http://evil/' }], [makeText('框')]),
  ]);
  const out = toDom(forged, fakeDoc);
  check({ childNodes: [out] }, 'forged tree');
  const a = out.childNodes.find(n => n.localName === 'a');
  assert.equal(a.getAttribute('href'), null); assert.equal(a.getAttribute('role'), 'link');
  assert.deepEqual(out.childNodes.filter(n => n.nodeType === 3).map(n => n.data), ['alert(1)', '框'], 'disallowed elements keep only their text');
});
