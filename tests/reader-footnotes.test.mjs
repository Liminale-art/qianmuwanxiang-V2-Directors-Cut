// 注释识别（方案 4.3）与 S5 弹窗要防的五类坑。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXml } from './helpers/xml-tree.mjs';
import { sanitizeBookDocument } from '../features/reader/qianmu-reader-sanitize.js';
import { detectFootnotes } from '../features/reader/qianmu-reader-footnotes.js';
import { topBlocks, projectBlocks, blockHeading } from '../features/reader/qianmu-reader-model.js';
import { serializeChildren, makeElement, makeText } from '../features/reader/qianmu-reader-tree.js';
import { POP_CSS } from '../features/reader/qianmu-reader-footnote-pop.js';

const NS = 'xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"';
function docsOf(...bodies) {
  return bodies.map((inner, index) => {
    const body = parseXml(`<html ${NS}><body>${inner}</body></html>`).documentElement.childNodes.find(n => n.localName === 'body');
    const root = sanitizeBookDocument(body, {
      doc: index,
      resolveLink: href => (href.startsWith('#') ? { doc: index, id: href.slice(1) } : /^d(\d+)\.xhtml#(.+)$/.test(href) ? { doc: Number(RegExp.$1), id: RegExp.$2 } : null),
      resolveImage: () => 1,
    }).root;
    return { index, root };
  });
}
const text = doc => projectBlocks(topBlocks(doc.root).blocks).text;

test('epub:type noteref with an aside target: the footnote is hidden from the text and the ref skipped', () => {
  const docs = docsOf('<p>正文<a epub:type="noteref" href="#fn1" id="r1"><sup>1</sup></a>继续。</p><aside epub:type="footnote" id="fn1"><p><a href="#r1">↩</a> 注一。</p></aside>');
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  const [key, note] = Object.entries(result.notes)[0];
  assert.deepEqual({ kind: note.kind, hidden: note.hidden }, { kind: 'footnote', hidden: true });
  assert.equal(result.refs['d0#d0-fn1'], key);
  assert.equal(note.html, '<p>注一。</p>');                   // 回链在弹窗里去掉
  assert.equal(text(docs[0]), '正文继续。');
});

test('Duokan-style image noteref: note from the aside; the same class on a glyph image is never a note', () => {
  const docs = docsOf(`<aside epub:type="footnote" id="footnote-1"><ol class="duokan-footnote-content"><li class="duokan-footnote-item">注文。</li></ol></aside>
    <p>字<sup><a epub:type="noteref" href="#footnote-1"><img src="n.png" alt="注文。" class="epub-footnote"/></a></sup>，字形<img src="g.svg" alt="" class="epub-footnote"/>在此。</p>`);
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  assert.match(Object.values(result.notes)[0].html, /duokan-footnote-item/);
  assert.equal(text(docs[0]), '字，字形在此。');
  assert.match(serializeChildren(docs[0].root), /<img data-qm-img="1" alt="" class="epub-footnote"\/>/);   // 字形图留在正文里
});

test('a noteref whose target is missing falls back to its image alt', () => {
  const docs = docsOf('<p>甲<a epub:type="noteref" href="#gone"><img src="n.png" alt="只在 alt 里的注文"/></a>乙</p>');
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  assert.equal(Object.values(result.notes)[0].html, '<p>只在 alt 里的注文</p>');
  assert.equal(text(docs[0]), '甲乙');
});

test('unmarked [1] links: accepted with a backlink; endnotes stay in the text; stray number links are not notes', () => {
  const docs = docsOf(
    '<p>见<a id="r1" href="d1.xhtml#n1">[1]</a>，又<a href="d1.xhtml#plain">2</a>。</p>',
    '<p id="n1"><a href="d0.xhtml#r1">[1]</a> 尾注一。</p><p id="plain">普通段落，不以注号开头。</p>');
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  const note = Object.values(result.notes)[0];
  assert.equal(note.kind, 'endnote');
  assert.equal(note.hidden, false);
  assert.equal(text(docs[0]), '见，又2。');
  assert.match(text(docs[1]), /尾注一/);                       // 尾注留在正文里，照常计入
  // 注文里的回链不当注号
  assert.equal(serializeChildren(docs[1].root).includes('data-qm-noteref'), false);
});

test('notes in headings, doc-noteref roles and class-marked links are recognised; unreferenced footnotes stay', () => {
  const docs = docsOf(`<h2>标题<a role="doc-noteref" href="#a1">*</a></h2><p>正文<span class="footnote"><a href="#a2">②</a></span>。</p>
    <aside epub:type="footnote" id="a1"><p>甲注。</p></aside><div role="doc-footnote" id="a2">乙注。</div><aside epub:type="footnote" id="a3"><p>无人引用。</p></aside>`);
  const result = detectFootnotes(docs);
  assert.equal(result.count, 2);
  assert.equal(text(docs[0]), '标题\n正文。\n无人引用。');
});

test('mutually pointing anchors: the in-text ref is the noteref, the note side is not', () => {
  const docs = docsOf('<p>正文<a id="r9" href="#n9">9</a>。</p><p><a id="n9" href="#r9">9</a> 注九。</p>');
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  const html = serializeChildren(docs[0].root);
  assert.equal((html.match(/data-qm-noteref/g) || []).length, 1);
  assert.match(html, /<a id="d0-r9" data-qm-link="d0#d0-n9" data-qm-noteref="n1">/);
});

/* ── S5：参照阅读器修过的五类坑 ── */

test('pitfall 1: a noteref inside a heading is recognised; the heading title and projection leave the marker out', () => {
  const docs = docsOf('<h2 id="c1">第一章<a epub:type="noteref" href="#n1" id="r1"><sup>1</sup></a></h2><p>正文。</p><aside epub:type="footnote" id="n1"><p>章名的注。</p></aside>');
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  const { blocks } = topBlocks(docs[0].root);
  assert.equal(blockHeading(blocks[0]).text, '第一章');
  assert.equal(text(docs[0]), '第一章\n正文。');
  assert.match(serializeChildren(docs[0].root), /<h2 id="d0-c1">第一章<a [^>]*data-qm-noteref="n1"/);
});

test('pitfall 2: more than a thousand endnotes, four-digit markers included, each gets its own key', () => {
  const N = 1200;
  const refs = Array.from({ length: N }, (_, i) => `<a id="r${i + 1}" href="d1.xhtml#e${i + 1}">[${i + 1}]</a>`).join('、');
  const notes = Array.from({ length: N }, (_, i) => `<p id="e${i + 1}"><a href="d0.xhtml#r${i + 1}">[${i + 1}]</a> 尾注 ${i + 1}。</p>`).join('');
  const docs = docsOf(`<p>正文${refs}。</p>`, notes);
  const result = detectFootnotes(docs);
  assert.equal(result.count, N);
  assert.equal(new Set(Object.values(result.refs)).size, N);
  const last = result.notes[result.refs[`d1#d1-e${N}`]];
  assert.equal(last.kind, 'endnote');
  assert.match(last.html, new RegExp(`尾注 ${N}。`));
  assert.ok(result.refs['d1#d1-e1000'], 'the 1000th endnote is a note');
  assert.equal(/\[\d+\]/.test(text(docs[0])), false);          // 注号都不进投影
});

test('pitfall 3: an image noteref keeps its image inside the ref (shown as a glyph), the note text comes from the target', () => {
  const docs = docsOf(`<p>卦<sup><a epub:type="noteref" href="#fn-9"><img src="note.png" alt="注释全文" class="epub-footnote"/></a></sup>辞。</p>
    <aside epub:type="footnote" id="fn-9"><ol class="duokan-footnote-content"><li class="duokan-footnote-item" id="fn-9i">图注的正文。</li></ol></aside>`);
  const result = detectFootnotes(docs);
  assert.equal(result.count, 1);
  const html = serializeChildren(docs[0].root);
  assert.match(html, /<a [^>]*data-qm-noteref="n1"[^>]*><img data-qm-img="1"/);
  assert.match(Object.values(result.notes)[0].html, /图注的正文。/);
  assert.equal(text(docs[0]), '卦辞。');
});

test('pitfall 4: line breaks and non-collapsing spaces inside a note survive into the stored note', () => {
  const docs = docsOf('<p>甲<a epub:type="noteref" href="#n4">4</a>乙</p><aside epub:type="footnote" id="n4"><p>　　第一行<br/>第二行&#160;&#160;两格</p></aside>');
  const note = Object.values(detectFootnotes(docs).notes)[0];
  assert.match(note.html, /<br\/>/);
  assert.ok(note.html.includes('　　第一行'), 'full-width indent kept');
  assert.ok(note.html.includes('第二行  两格'), 'non-breaking spaces kept');
  assert.match(POP_CSS, /white-space:pre-wrap/);
});

test('pitfall 5: note text colour follows the theme, above the book layer', () => {
  // 书把注释写死成黑字（在 @layer qm-book 里）；弹窗的规则不进任何层，所以压过它
  assert.equal(/@layer/.test(POP_CSS), false);
  assert.match(POP_CSS, /\.qm-fn,\.qm-fn :where\(\*\)\{color:inherit !important;background:transparent !important;\}/);
});

test('showing referenced notes at the unit end is visual only: the projection does not change', () => {
  const docs = docsOf('<p>正文<a epub:type="noteref" href="#n1">1</a>。</p><aside epub:type="footnote" id="n1"><p>注文。</p></aside>');
  detectFootnotes(docs);
  const before = text(docs[0]);
  const { blocks } = topBlocks(docs[0].root);
  const copy = makeElement('div', [{ name: 'class', value: 'qm-endnotes' }, { name: 'data-qm-ui', value: '' }], [makeElement('p', [], [makeText('注文。')])]);
  assert.equal(projectBlocks([...blocks, [copy]]).text, before);
});

test('plain class="footnote" notes at the end of the same document are tucked away with their rule; a separate notes document stays', () => {
  const docs = docsOf('<p>正文<sup><a href="#fn_1" id="ref_1">[1]</a></sup>，再一处<sup><a href="#fn_2" id="ref_2">[2]</a></sup>。</p><hr class="footnote-separator"/><p class="footnote" id="fn_1"><a href="#ref_1">[1]</a> 甲注。</p><p class="footnote" id="fn_2"><a href="#ref_2">[2]</a> 乙注。</p>');
  const result = detectFootnotes(docs);
  assert.deepEqual(Object.values(result.notes).map(n => [n.kind, n.hidden]), [['footnote', true], ['footnote', true]]);
  assert.equal(text(docs[0]), '正文，再一处。');
  assert.match(serializeChildren(docs[0].root), /<hr[^>]*hidden/);
  const apart = docsOf('<p>见<a id="r1" href="d1.xhtml#n1">[1]</a>。</p>', '<p class="footnote" id="n1"><a href="d0.xhtml#r1">[1]</a> 书末注。</p>');
  assert.equal(Object.values(detectFootnotes(apart).notes)[0].kind, 'endnote');
  assert.match(text(apart[1]), /书末注/);
});
