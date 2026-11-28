// 注释识别（方案 4.3，识别部分；弹窗在 S5）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXml } from './helpers/xml-tree.mjs';
import { sanitizeBookDocument } from '../features/reader/qianmu-reader-sanitize.js';
import { detectFootnotes } from '../features/reader/qianmu-reader-footnotes.js';
import { topBlocks, projectBlocks } from '../features/reader/qianmu-reader-model.js';
import { serializeChildren } from '../features/reader/qianmu-reader-tree.js';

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
