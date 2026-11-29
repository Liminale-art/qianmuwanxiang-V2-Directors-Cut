// 书内 XHTML／CSS 的重建式白名单净化（方案 3.3）。XSS 向量取自 DOMPurify 公开测试集与 OWASP 速查表里常见的写法，
// 改成 XHTML 合法的形式（XML 解析器拒收坏文档，坏文档在浏览器里走 HTML 解析，那条路的形状用手搭的树复现）；CSS 向量自拟。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXml } from './helpers/xml-tree.mjs';
import { sanitizeBookDocument, sanitizerAllowlist, ALLOWED_ELEMENTS } from '../features/reader/qianmu-reader-sanitize.js';
import { sanitizeBookCss, sanitizeInlineStyle, sanitizeSelector, MAX_CSS_RULES, CSS_LIMITS, createCssBudget } from '../features/reader/qianmu-reader-css.js';
import { serializeChildren, makeElement, makeText } from '../features/reader/qianmu-reader-tree.js';
import { VECTORS } from './helpers/reader-xss-vectors.mjs';

const NS = 'xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:m="http://www.w3.org/1998/Math/MathML"';
const body = inner => parseXml(`<html ${NS}><body>${inner}</body></html>`).documentElement.childNodes.find(n => n.localName === 'body');
const ctx = {
  doc: 3,
  resolveLink: href => (href.startsWith('#') ? { doc: 3, id: href.slice(1) } : /^https?:|^mailto:/.test(href) ? { ext: href } : href.startsWith('c2.xhtml') ? { doc: 2, id: href.split('#')[1] || '' } : null),
  resolveImage: src => (/^(?:\.\.\/)?img\/\w+\.(png|jpg|svg)$/.test(src) ? 7 : null),
  resolveCssUrl: url => (url === 'img/bg.png' ? 'qm-img:7' : null),
};
const clean = inner => serializeChildren(sanitizeBookDocument(body(inner), ctx).root);
// 结构检查：重新解析输出，每个元素都在白名单里，属性名只有允许的那几个；属性值里的文字（已转义）不算标记。
const FORBIDDEN_TAGS = /<(?:script|style|iframe|object|embed|form|input|button|link|meta|base|svg|math|foreignObject|use|animate|set|video|audio|source|textarea|select|frame|applet|template|noscript|marquee|details)\b/i;
const SAFE_ATTRS = new Set(['id', 'class', 'lang', 'dir', 'title', 'alt', 'colspan', 'rowspan', 'start', 'reversed', 'value', 'width', 'height', 'style', 'hidden', 'role',
  'data-qm-type', 'data-qm-link', 'data-qm-ext', 'data-qm-img', 'data-qm-noteref', 'data-qm-note']);
function assertSafe(out, vector) {
  assert.doesNotMatch(out, FORBIDDEN_TAGS, `vector: ${vector}\nout: ${out}`);
  const walk = node => {
    for (const child of node.childNodes) {
      if (child.nodeType !== 1) continue;
      assert.ok(ALLOWED_ELEMENTS.has(child.localName), `element ${child.localName} from ${vector}`);
      for (const a of child.attributes) {
        assert.ok(SAFE_ATTRS.has(a.name), `attribute ${a.name} from ${vector}`);
        if (a.name === 'data-qm-ext') assert.match(a.value, /^(?:https?:|mailto:)/);
        if (a.name === 'data-qm-link') assert.match(a.value, /^d\d+(#d\d+-.+)?$/);
        if (a.name === 'style') assert.doesNotMatch(a.value, /url\((?!qm-img:)|expression|javascript|fixed|absolute|z-index|behavior|binding/i);
      }
      walk(child);
    }
  };
  walk(body(out));
}


test('public XSS vectors come out with no script, handlers, javascript:, external links or foreign markup', () => {
  for (const vector of VECTORS) {
    const out = clean(vector);
    assertSafe(out, vector);
    // 输出是良构 XML，再净化一遍（stored 模式）结果不变
    const again = serializeChildren(sanitizeBookDocument(body(out), { ...ctx, mode: 'stored' }).root);
    assert.equal(again, out, `idempotent: ${vector}`);
  }
});

test('links and images are rewritten to reader-owned attributes; forged reader attributes are dropped', () => {
  assert.equal(clean('<a href="#n1">1</a>'), '<a data-qm-link="d3#d3-n1">1</a>');
  assert.equal(clean('<a href="c2.xhtml#sec">x</a>'), '<a data-qm-link="d2#d2-sec">x</a>');
  assert.equal(clean('<a href="https://example.org/a">x</a>'), '<a data-qm-ext="https://example.org/a">x</a>');
  assert.equal(clean('<a href="#ok" data-qm-noteref="n1" data-qm-link="d9#d9-x">f</a>'), '<a data-qm-link="d3#d3-ok">f</a>');
  assert.equal(clean('<img src="img/a.png" alt="远山"/>'), '<img data-qm-img="7" alt="远山"/>');
  assert.equal(clean('<img src="http://evil/a.png" alt="x"/>后'), '后');
  // svg 里只有一张 image：转成 img；别的内联 svg 只留文字
  assert.equal(clean('<svg:svg width="100%"><svg:image xlink:href="img/cover.jpg"/></svg:svg>'), '<img data-qm-img="7" alt=""/>');
  assert.equal(clean('<svg:svg><svg:text>图中字</svg:text><svg:image xlink:href="img/a.png"/></svg:svg>'), '图中字');
});

test('attribute allowlist: id prefix, class words, lang from xml:lang, doc-* roles, epub:type, numeric sizes only', () => {
  assert.equal(clean('<p id="x" class="qm-center qm-ui a_b c-1 bad! d" data-qm-ui="1" hidden="hidden" xml:lang="zh" dir="rtl" role="doc-footnote button">t</p>'),
    '<p id="d3-x" hidden="hidden" dir="rtl" role="doc-footnote" lang="zh" class="a_b c-1 d">t</p>');
  assert.equal(clean('<div epub:type="footnote noteref">t</div>'), '<div data-qm-type="footnote noteref">t</div>');
  assert.equal(clean('<table><tr><td colspan="2" rowspan="javascript" width="50%" height="20">c</td></tr></table>'), '<table><tr><td colspan="2" height="20">c</td></tr></table>');
  assert.equal(clean('<center>c</center><font size="5" color="#123456">f</font><big>b</big>'),
    '<div class="qm-center">c</div><span style="font-size:1.5em;color:#123456">f</span><span style="font-size:1.2em">b</span>');
  const dup = clean('<p id="a">1</p><p id="a">2</p>');
  assert.equal(dup, '<p id="d3-a">1</p><p>2</p>');
});

test('whitespace is normalised so the DOM text equals the projection (pre, nbsp and full-width spaces kept)', () => {
  assert.equal(clean('<p>  a \n\t b  <b> c </b>  </p>\n  <p> x　 </p><pre>  keep\n  this  </pre>'),
    '<p>a b <b>c</b></p><p> x　</p><pre>  keep\n  this  </pre>');
  assert.equal(clean('<p>a <br/> b</p>'), '<p>a<br/>b</p>');
});

test('node and depth limits flatten the excess into text without losing it', () => {
  let deep = 'core';
  for (let i = 0; i < 80; i++) deep = `<div>${deep}</div>`;
  const deepOut = sanitizeBookDocument(body(deep), ctx);
  assert.match(serializeChildren(deepOut.root), /core/);
  assert.ok(deepOut.warnings.some(w => /嵌套/.test(w)));
  assert.ok((serializeChildren(deepOut.root).match(/<div>/g) || []).length <= 64);
  // 手搭的大树（不经 XML 解析）：超出节点上限的只留文字
  const big = makeElement('body', [], Array.from({ length: 3000 }, (_, i) => makeElement('p', [], [makeText(`段${i}`)])));
  const out = sanitizeBookDocument(big, { ...ctx, limits: { nodes: 1000 } });
  const html = serializeChildren(out.root);
  assert.ok((html.match(/<p>/g) || []).length <= 1000);
  assert.match(html, /段2999/);
  assert.ok(out.warnings.some(w => /节点/.test(w)));
});

test('an HTML-parser-shaped tree (no namespaces, uppercase names) goes through the same allowlist', () => {
  const tree = {
    nodeType: 1, localName: 'body', attributes: [], childNodes: [
      { nodeType: 1, localName: 'IMG', namespaceURI: null, attributes: [{ name: 'src', value: 'img/a.png' }, { name: 'onerror', value: 'alert(1)' }], childNodes: [] },
      { nodeType: 1, localName: 'SCRIPT', namespaceURI: null, attributes: [], childNodes: [{ nodeType: 3, data: 'alert(1)' }] },
      { nodeType: 1, localName: 'svg', namespaceURI: 'http://www.w3.org/2000/svg', attributes: [{ name: 'onload', value: 'alert(1)' }], childNodes: [{ nodeType: 1, localName: 'foreignObject', namespaceURI: 'http://www.w3.org/2000/svg', attributes: [], childNodes: [{ nodeType: 1, localName: 'iframe', namespaceURI: 'http://www.w3.org/1999/xhtml', attributes: [{ name: 'src', value: 'javascript:alert(1)' }], childNodes: [] }] }] },
    ],
  };
  const out = serializeChildren(sanitizeBookDocument(tree, ctx).root);
  assert.equal(out, '<img data-qm-img="7" alt=""/>');
});

const CSS_VECTORS = [
  ['@import url(http://evil/x.css); p{color:red}', 'p{color:red}'],
  ['@import "x.css";', ''],
  ['p{background:url(http://evil/t.png)}', ''],
  ['p{background-image:url("//evil/t.png")}', ''],
  ['p{background-image:url(img/bg.png)}', 'p{background-image:url(qm-img:7)}'],
  ['p{background-image:url("img/bg.png")}', 'p{background-image:url(qm-img:7)}'],
  ['p{list-style-image:url(javascript:alert(1))}', ''],
  ['p{width:expression(alert(1))}', ''],
  ['p{behavior:url(x.htc);-moz-binding:url(x)}', ''],
  ['p{b\\61ckground:url(http://evil/)}', ''],
  ['p{background:u\\72l(http://evil/)}', ''],
  ['p{background:url(http\\3a //evil/)}', ''],
  ['p{background-image:image-set("http://evil/a.png" 1x)}', ''],
  ['p{color:var(--x)}', ''],
  ['p{content:attr(title)}', ''],
  ['p{position:fixed;z-index:9;transform:scale(9);filter:blur(1px);pointer-events:none;color:red}', 'p{color:red}'],
  ['p{position:absolute;top:0}', ''],
  ['p{position:relative;top:1em;left:5em}', 'p{position:relative;top:1em}'],
  ['p{color:red !important}', 'p{color:red}'],
  ['p{font-family:"x</style><script>alert(1)</script>"}', ''],
  ['p::before{content:"「"}p{content:"x"}', 'p::before{content:"「"}'],
  [':host{color:red}::part(x){color:red}p::slotted(a){color:red}', ''],
  ['html{font-size:12px}body .a, :root{margin:0}', '.qm-html{font-size:calc(var(--qm-fs)*0.75)}.qm-body .a, .qm-html{margin-top:0;margin-right:0;margin-bottom:0;margin-left:0}'],
  ['#note1{color:blue}', '[id$="-note1"]{color:blue}'],
  ['p{font-size:1.2rem;height:50vh;margin-left:-5em;text-indent:-2em}', 'p{font-size:calc(var(--qm-fs)*1.2);height:calc(var(--qm-vh)*50);margin-left:-2em;text-indent:-2em}'],
  ['body{margin:0 20%;padding:0 1em}', '.qm-body{margin-top:0;margin-bottom:0;padding-top:0;padding-bottom:0}'],
  ['@media amzn-kf8{p{color:red}}@media screen and (min-width: 600px){p{color:blue}}', '@media screen and (min-width: 600px){p{color:blue}}'],
  ['@page{margin:0}@keyframes k{from{opacity:0}}@namespace epub url(http://www.idpf.org/2007/ops);@font-face{font-family:x;src:url(http://evil/f.ttf)}p{color:red}', 'p{color:red}'],
  ['pre{white-space:pre-wrap}p{white-space:pre}', 'pre{white-space:pre-wrap}'],
  ['p{-webkit-text-emphasis-style:dot;-webkit-writing-mode:vertical-rl;-webkit-transform:none;-epub-text-combine:horizontal}', 'p{text-emphasis-style:dot;writing-mode:vertical-rl;text-combine-upright:all}'],
  ['p{color:red}}</style><img src=x onerror=alert(1)>{color:blue}', 'p{color:red}'],
];

test('CSS vectors: external url, @import, fixed positioning, escapes, unknown functions and !important are removed', () => {
  for (const [input, expected] of CSS_VECTORS) {
    const out = sanitizeBookCss(input, { resolveUrl: url => (url === 'img/bg.png' ? 'qm-img:7' : null) });
    assert.equal(out, expected, `css: ${input}`);
    assert.doesNotMatch(out, /http|javascript|expression|@import|fixed|absolute|z-index|<|!important/i);
    // 再净化一次结果不变（渲染前会再跑一遍；占位 qm-img:n 原样认）
    assert.equal(sanitizeBookCss(out, { resolveUrl: url => (/^qm-img:\d+$/.test(url) ? url : null) }), out, `idempotent: ${input}`);
  }
});

test('CSS limits: overlong selectors and rule floods are cut with a warning', () => {
  const warnings = [];
  const long = `${'.a '.repeat(300)}{color:red}`;
  assert.equal(sanitizeBookCss(long, { warn: w => warnings.push(w) }), '');
  const flood = Array.from({ length: MAX_CSS_RULES + 50 }, (_, i) => `.c${i}{color:red}`).join('');
  const out = sanitizeBookCss(flood, { warn: w => warnings.push(w) });
  assert.equal((out.match(/\{/g) || []).length, MAX_CSS_RULES);
  assert.ok(warnings.some(w => /选择器/.test(w)) && warnings.some(w => /规则/.test(w)));
});

test('inline style attributes use the same declaration allowlist', () => {
  assert.equal(sanitizeInlineStyle('color:red;position:fixed;content:"x";background:url(http://e/)'), 'color:red');
  assert.equal(sanitizeInlineStyle('white-space:pre', 'pre'), 'white-space:pre');
  assert.equal(sanitizeInlineStyle('white-space:pre', 'p'), '');
  assert.equal(sanitizeSelector('p:has(a)'), null);
});

test('negative margins and indents: exponents, math with subtraction or negative factors and unknown units are dropped; the -2em floor holds', () => {
  for (const decl of ['margin-left:-1e5px', 'margin-top:calc(0px - 100000px)', 'margin-top:calc(1px*-99999)', 'text-indent:-1e3em', 'margin-left:-100vmin',
    'margin-left:min(-9999px, 0px)', 'text-indent:clamp(-9999px, 1px, 2px)', 'margin-left:calc(var(--qm-fs)*-999)']) {
    assert.equal(sanitizeBookCss(`p{${decl}}`), '', decl);
    assert.equal(sanitizeInlineStyle(decl), '', `inline ${decl}`);
  }
  assert.equal(sanitizeBookCss('p{margin:-99999px;text-indent:-2em}'), 'p{margin:-2em;text-indent:-2em}');
  // rem 换算出的负值，渲染时再净化照样收
  const out = sanitizeBookCss('p{text-indent:-1.5rem;margin-left:-3rem}');
  assert.equal(out, 'p{text-indent:calc(var(--qm-fs)*-1.5);margin-left:-2em}');
  assert.equal(sanitizeBookCss(out), out);
  assert.equal(sanitizeBookCss('p{margin:0 auto;margin-top:calc(1em + 2px)}'), 'p{margin:0 auto;margin-top:calc(1em + 2px)}');
});

test('unbalanced brackets in a selector or value drop that rule or declaration, and the rest of the sheet survives', () => {
  assert.equal(sanitizeBookCss('p[title{color:red}q{color:blue}'), 'q{color:blue}');
  assert.equal(sanitizeBookCss('p{width:calc(1px}q{color:blue}'), 'q{color:blue}');
  assert.equal(sanitizeBookCss('p{width:calc(1px))}q{color:blue}'), 'q{color:blue}');
  assert.equal(sanitizeBookCss('p:not(.a{color:red}q{color:blue}'), '');
  assert.equal(sanitizeBookCss('@supports ((display:flex){p{color:red}}q{color:blue}'), '', 'an unclosed prelude ends this sheet, never leaks into the next');
  assert.equal(sanitizeSelector('a[title="(["] b'), 'a[title="(["] b', 'brackets inside strings do not count');
});

test('book CSS cannot reach the reader’s own nodes or escape a document’s scope', () => {
  for (const sel of ['.qm-book-root', '.qm-hl-layer', 'div.qm-unit p', '.QM-book-root', '[data-qm-noteref]', 'p[ data-qm-ui]', '::highlight(qm-hl-1-x)',
    '.qm-html ~ *', '.qm-html + .qm-html', 'html ~ p', 'body+p', '.qm-body.x ~ p', ':is(.qm-html) ~ p']) assert.equal(sanitizeSelector(sel), null, sel);
  assert.equal(sanitizeSelector('html > body p'), '.qm-html > .qm-body p');
  assert.equal(sanitizeSelector('.qm-html.qm-d5 p'), '.qm-html.qm-d5 p', 'the scoped form read back at render time');
  assert.equal(sanitizeSelector('.qm-body > p + p'), '.qm-body > p + p');
  assert.equal(sanitizeBookCss(':is(a,b) q, [title="a,b"] p{color:red}', { scope: 'qm-d5' }), '.qm-html.qm-d5 :is(a,b) q,.qm-html.qm-d5 [title="a,b"] p{color:red}', 'only top-level commas split the list');
});

test('CSS budget per book: rules and bytes add up across sheets; an over-budget sheet is dropped whole with a warning', () => {
  const warnings = [], budget = createCssBudget();
  const sheet = Array.from({ length: 4000 }, (_, i) => `.c${i}{color:red}`).join('');
  let kept = 0;
  for (let i = 0; i < 6; i++) kept += (sanitizeBookCss(sheet, { budget, warn: w => warnings.push(w) }).match(/\{/g) || []).length;
  assert.equal(kept, CSS_LIMITS.bookRules);
  assert.ok(warnings.some(w => /全书样式规则/.test(w)));
  const big = `p{color:red}${' '.repeat(CSS_LIMITS.bookBytes)}`;
  assert.equal(sanitizeBookCss(big, { warn: w => warnings.push(w) }), '');
  assert.ok(warnings.some(w => /全书样式超过/.test(w)));
  assert.equal(sanitizeBookCss('p{color:red}', { budget: createCssBudget() }), 'p{color:red}', 'a fresh budget per book');
});

test('pathological values finish fast: no quadratic scan, length caps drop whole values and inline styles', () => {
  // 取五次里最快的一次（热身后、不受全量测试并行时的抢占影响）
  const time = fn => { let best = Infinity; for (let i = 0; i < 5; i++) { const t0 = performance.now(); fn(); best = Math.min(best, performance.now() - t0); } return best; };
  const ident = 'a'.repeat(CSS_LIMITS.value - 10);
  assert.ok(time(() => { for (let i = 0; i < 100; i++) sanitizeInlineStyle(`color:${ident}`); }) < 50, '100 near-limit identifiers');
  assert.ok(time(() => sanitizeInlineStyle(`color:${'a'.repeat(1e6)}`)) < 50, 'an overlong inline style');
  assert.equal(sanitizeInlineStyle(`color:${'a'.repeat(1e6)}`), null);
  assert.equal(sanitizeInlineStyle(Array.from({ length: CSS_LIMITS.inlineDecls + 1 }, () => 'color:red').join(';')), null);
  assert.equal(sanitizeInlineStyle(`color:${'a'.repeat(CSS_LIMITS.value + 1)}`), '');
  const sheet = Array.from({ length: 200 }, (_, i) => `.c${i}{color:${'a'.repeat(1999)};background-color:${'b('.repeat(500)}}`).join('');
  assert.ok(time(() => sanitizeBookCss(sheet)) < 50, 'a sheet of long values');
  const doc = makeElement('body', [], [makeElement('p', [], Array.from({ length: 2000 }, () => makeElement('span', [{ name: 'style', value: `color:${'a'.repeat(1999)}` }], [makeText('x')])))]);
  const warnings = [];
  assert.ok(time(() => warnings.push(...sanitizeBookDocument(doc, { doc: 0 }).warnings)) < 50, '2,000 long inline styles');
});

test('the published allowlist matches what the sanitizer builds', () => {
  const list = sanitizerAllowlist();
  assert.deepEqual(list.elements, [...ALLOWED_ELEMENTS].sort());
  for (const name of ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'link', 'meta', 'base']) assert.ok(!list.elements.includes(name));
});
