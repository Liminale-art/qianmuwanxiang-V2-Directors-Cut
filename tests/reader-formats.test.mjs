// 新格式（S6，方案 4.5、4.6）：DOCX、HTML、Markdown、FB2、MOBI 都转成内存 EPUB 走同一条解析——同一个净化器、注释、单元、
// 投影、图片规则（类型只看文件头）。夹具一律在测试里现场生成，内容是中性占位文字。KF8（AZW3）与 fb2.js 本身要真浏览器，
// 只在本地 ST 上验；这里的 FB2 用与 fb2.js 输出同形的节文档测适配器。
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } from '../vendor/zip-js-2.24.0/index-native.min.js';
import { parseXmlOrNull, parseXml } from './helpers/xml-tree.mjs';
import { pngOf } from './helpers/epub-fixture.mjs';
import { installMobiDom, buildMobi, serializeTree } from './helpers/mobi-fixture.mjs';
import { parseFormatBook } from '../features/reader/qianmu-reader-formats.js';
import { docxKind } from '../features/reader/qianmu-reader-docx.js';
import { assertReadableMobi } from '../features/reader/qianmu-reader-mobi.js';
import { importFormatOf, buildEpubBook } from '../features/reader/qianmu-reader-import.js';
import { createMemoryContainer } from '../features/reader/qianmu-reader-zip.js';

const parseHtml = text => { try { return parseXml(String(text).replace(/<!DOCTYPE[^>]*>/i, ''), { html: true }); } catch (_) { return null; } };
const opts = { parseXml: parseXmlOrNull, parseHtml, serialize: serializeTree, fontPrefix: 'qmf-test' };
const fileOf = (data, name, type = '') => new File([data], name, { type });
const b64 = bytes => Buffer.from(bytes).toString('base64');
const body = n => `这是第${n}段占位正文，用来凑足长度。`.repeat(8);

async function zipOf(files) {
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false });
  for (const [name, content] of Object.entries(files)) await writer.add(name, typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content));
  return (await writer.close()).arrayBuffer();
}

test('format detection by extension, type and magic bytes', () => {
  const mobiHead = new Uint8Array(68); mobiHead.set(new TextEncoder().encode('BOOKMOBI'), 60);
  assert.equal(importFormatOf('a.azw3', '', mobiHead), 'mobi');
  assert.equal(importFormatOf('a.mobi', '', new Uint8Array(68)), 'legacy', 'a .mobi without the PDB magic is not a MOBI');
  assert.equal(importFormatOf('a.fb2.zip', ''), 'fb2');
  assert.equal(importFormatOf('a.docx', ''), 'docx');
  assert.equal(importFormatOf('a.HTM', ''), 'html');
  assert.equal(importFormatOf('a.markdown', ''), 'md');
  assert.equal(importFormatOf('a.cbz', ''), 'legacy');
  assert.equal(docxKind(Uint8Array.of(0xD0, 0xCF, 0x11, 0xE0)), 'encrypted');
});

test('memory container behaves like a zip index', async () => {
  const c = createMemoryContainer([['A/b.xhtml', '<x/>'], ['r1.img', Uint8Array.of(1, 2)]]);
  assert.equal(c.has('a/B.XHTML'), true);
  assert.equal(new TextDecoder().decode(await c.read('A/b.xhtml')), '<x/>');
  await assert.rejects(c.read('r1.img', { maxBytes: 1 }), /EPUB_TOO_LARGE/);
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const p = (text, { style = '', run = '' } = {}) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r>${run}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

test('DOCX: headings split units, inline marks, lists, tables, images, footnotes', async () => {
  const document = `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>
    ${p('占位书名', { style: 'Title' })}
    ${p('第一章 开端', { style: 'Heading1' })}
    <w:p><w:r><w:t>${body(1)}</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>加粗的字</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>列表一</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>列表二</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>乙</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    ${p('1.1 小节', { style: 'Heading2' })}
    <w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><wp:docPr id="1" name="图片 1" descr="示意图"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
    ${p('第二章 中段', { style: 'Heading1' })}
    <w:p><w:r><w:t>${body(2)}</w:t></w:r><w:del><w:r><w:delText>删掉的字</w:delText></w:r></w:del></w:p>
    <w:sectPr/></w:body></w:document>`;
  const styles = `<?xml version="1.0"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>`;
  const numbering = `<?xml version="1.0"?><w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  const footnotes = `<?xml version="1.0"?><w:footnotes ${W}><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t> 这是一条脚注。</w:t></w:r></w:p></w:footnote></w:footnotes>`;
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg" Type="image" Target="media/image1.png"/></Relationships>`;
  const core = `<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>占位文档</dc:title><dc:creator>占位作者</dc:creator></cp:coreProperties>`;
  const buffer = await zipOf({ '[Content_Types].xml': '<Types/>', 'word/document.xml': document, 'word/styles.xml': styles, 'word/numbering.xml': numbering, 'word/footnotes.xml': footnotes, 'word/_rels/document.xml.rels': rels, 'word/media/image1.png': pngOf(100, 50), 'docProps/core.xml': core });
  const parsed = await parseFormatBook('docx', fileOf(buffer, 'a.docx'), opts);
  assert.equal(parsed.kind, 'book');
  assert.deepEqual(parsed.parser, { name: 'docx', version: 1 });
  assert.equal(parsed.meta.title, '占位文档');
  assert.equal(parsed.meta.author, '占位作者');
  assert.deepEqual(parsed.units.map(u => u.title), ['占位书名', '第一章 开端', '第二章 中段']);
  assert.equal(parsed.toc[1].children[0].label, '1.1 小节');
  const text = parsed.chapters.map(c => c.content).join('');
  assert.match(text, /加粗的字/);
  assert.match(text, /列表一\n列表二/);
  assert.match(text, /〔图：示意图〕/);
  assert.doesNotMatch(text, /删掉的字|这是一条脚注/, 'deleted revisions and referenced footnotes stay out of the projection');
  assert.equal(parsed.footnotes.count, 1);
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.images[0].mime, 'image/png');
  assert.equal(parsed.images[0].w, 100);
  const { record } = await buildEpubBook(parsed, 'book-x', { title: '占位', author: '', source: null });
  assert.deepEqual(record.parser, { name: 'docx', version: 1 });
  await assert.rejects(parseFormatBook('docx', fileOf(Uint8Array.of(0xD0, 0xCF, 0x11, 0xE0, 0, 0), 'b.docx'), opts), /DOCX_ENCRYPTED/);
});

test('HTML: one document cut at its headings; inline styles kept, scripts and external styles dropped; data: images by magic bytes', async () => {
  const html = `<!DOCTYPE html><html lang="zh"><head><title>占位网页</title><style>p{text-indent:2em}</style><link rel="stylesheet" href="x.css"/></head><body>
    <h1>占位书名</h1><p>扉页文字</p><h2>第一章</h2><p>${body(1)}</p><p><img src="data:image/png;base64,${b64(pngOf(8, 8))}" alt="x"/></p>
    <h2>第二章</h2><p>${body(2)}</p><script>alert(1)</script><p><img src="data:image/png;base64,${b64(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))}"/></p></body></html>`;
  const parsed = await parseFormatBook('html', fileOf(html, 'a.html', 'text/html'), opts);
  assert.equal(parsed.meta.title, '占位网页');
  assert.equal(parsed.tocSource, 'headings');
  assert.deepEqual(parsed.units.map(u => u.title), ['占位书名', '第一章', '第二章']);
  assert.ok(parsed.css.some(c => /text-indent:2em/.test(c.text)));
  assert.doesNotMatch(parsed.chapters.map(c => c.content).join(''), /alert/);
  assert.equal(parsed.images.length, 1, 'an SVG declared as PNG is not taken as an image (no rasteriser in this test)');
  assert.equal(parsed.images[0].mime, 'image/png');
  assert.ok(parsed.warnings.every(w => !/d0\.xhtml/.test(w)));
});

test('Markdown goes through the same HTML path', async () => {
  const markdown = text => text.split('\n').filter(Boolean).map(line => (/^## /.test(line) ? `<h2>${line.slice(3)}</h2>` : /^# /.test(line) ? `<h1>${line.slice(2)}</h1>` : `<p>${line}</p>`)).join('');
  const md = `# 占位书名\n\n## 第一章\n\n${body(1)}\n\n## 第二章\n\n${body(2)}\n`;
  const parsed = await parseFormatBook('md', fileOf(md, 'a.md'), { ...opts, markdown });
  assert.equal(parsed.meta.title, '占位书名');
  assert.deepEqual(parsed.units.map(u => u.title), ['占位书名', '第一章', '第二章']);
  assert.deepEqual(parsed.parser, { name: 'md', version: 1 });
  await assert.rejects(parseFormatBook('md', fileOf(md, 'a.md'), opts), /MD_UNAVAILABLE/);
});

test('FB2 adapter: sections become documents, notes body is non-linear, binary images become resources, TOC anchors are kept', async () => {
  const X = 'xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"';
  const docs = [
    `<html ${X}><head><link href="blob:fake" rel="stylesheet"/></head><body><section class="section"><header class="title" data-foliate-id="0"><h1 class="p">第一章</h1></header><p class="p">${body(1)}<a href="#n1" epub:type="noteref" class="a">1</a></p><img src="data:image/png;base64,${b64(pngOf(4, 6))}"/></section></body></html>`,
    `<html ${X}><head/><body><section class="section"><header class="title" data-foliate-id="0"><h1 class="p">第二章</h1></header><p class="p">${body(2)}</p></section></body></html>`,
    `<html ${X}><head/><body class="notesBodyType"><section id="n1" class="section"><header class="title"><h1 class="p">1</h1></header><p class="p">注释的文字。</p></section></body></html>`,
  ];
  const makeFB2 = async () => ({
    metadata: { title: '占位书名', author: [{ name: '占位作者' }], language: 'zh', identifier: 'id-1' },
    sections: docs.map((d, i) => ({ createDocument: () => parseXml(d), linear: i === 2 ? 'no' : undefined })),
    toc: [{ label: '第一章', href: '0', subitems: [{ label: '第一章', href: '0#0' }] }, { label: '第二章', href: '1' }],
    getCover: () => null,
  });
  const parsed = await parseFormatBook('fb2', fileOf('<FictionBook/>', 'a.fb2'), { ...opts, makeFB2 });
  assert.equal(parsed.meta.author, '占位作者');
  assert.deepEqual(parsed.units.map(u => u.title), ['第一章', '第二章']);
  assert.equal(parsed.footnotes.count, 1);
  assert.doesNotMatch(parsed.chapters.map(c => c.content).join(''), /注释的文字/);
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.toc[0].children.length, 1);
  assert.deepEqual(parsed.parser, { name: 'fb2', version: 1 });
});

test('MOBI (MOBI6): sections at page breaks, recindex images, filepos links; DRM refused', async () => {
  const restore = installMobiDom();
  try {
    const sections = [
      `<h2>第一章 开端</h2><p>${body(1)}</p><p><img recindex="00001"/></p><p><a filepos="{{t}}">跳到第二章</a></p>`,
      `<h2>第二章 中段</h2><p>${body(2)}</p>`,
      `<h2>第三章 结尾</h2><p>${body(3)}</p>`,
    ];
    const buffer = buildMobi({ sections, images: [pngOf(30, 20)], targets: { t: '<h2>第二章' } });
    const parsed = await parseFormatBook('mobi', fileOf(buffer, 'a.mobi'), opts);
    assert.equal(parsed.kind, 'book');
    assert.deepEqual(parsed.parser, { name: 'mobi', version: 1 });
    assert.equal(parsed.meta.title, '占位书名');
    assert.equal(parsed.meta.author, '占位作者');
    assert.deepEqual(parsed.units.map(u => u.title), ['第一章 开端', '第二章 中段', '第三章 结尾']);
    assert.equal(parsed.images.length, 1);
    assert.equal(parsed.images[0].w, 30);
    assert.match(parsed.chapters[1].content, /^第二章 中段\n这是第2段/);
    await assert.rejects(parseFormatBook('mobi', fileOf(buildMobi({ sections, drm: true }), 'b.mobi'), opts), /MOBI_DRM/);
    await assert.rejects(assertReadableMobi(fileOf(new Uint8Array(100), 'c.mobi')), /MOBI_UNSUPPORTED/);
  } finally { restore(); }
});
