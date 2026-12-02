// 新导入的书记录 v2、附属仓条目与书架条目（方案 2.2、2.3、2.6）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTxtBook, buildEpubBook, shelfEntryOf, projectionSignature, txtPreview, epubPreview, importFormatOf } from '../features/reader/qianmu-reader-import.js';
import { analyzeTxtBuffer } from '../features/reader/qianmu-reader-txt.js';
import { tocDisplayRows } from '../features/reader/qianmu-reader-units.js';
import { contentSignature } from '../qianmu-reader.js';
import { createProjection } from '../features/reader/qianmu-reader-model.js';
import { buildEpub, parseFixture, xhtml, navOf, pngOf, filler } from './helpers/epub-fixture.mjs';
import { parseXml } from './helpers/xml-tree.mjs';
import { sanitizeBookDocument } from '../features/reader/qianmu-reader-sanitize.js';
import { serializeChildren } from '../features/reader/qianmu-reader-tree.js';

const source = { name: 'x', type: 'text/plain', size: 1, sha256: 'f'.repeat(64) };

test('the projection signature is the same function as contentSignature over the joined projection', () => {
  const chapters = [{ content: '第一章\n甲' }, { content: '' }, { content: '乙丙' }];
  assert.equal(projectionSignature(chapters), contentSignature(chapters.map(c => c.content).join('')));
});

test('a TXT book record v2: chapters are the units of the projection; old consumers see chapters as before', () => {
  const text = ['短序', '第一章 甲', filler(1, 900), '第二章 乙', filler(2, 900)].join('\n');
  const analysis = analyzeTxtBuffer(new TextEncoder().encode(text));
  const { record, docs, assets, images } = buildTxtBook(analysis, { title: '占位', author: '', source });
  assert.equal(record.format, 2);
  assert.equal('fullText' in record, false, 'S6: new records no longer carry an empty fullText');
  assert.deepEqual(record.chapters.map(c => c.title), ['扉页', '第一章 甲', '第二章 乙']);
  assert.equal(record.chapters.map(c => c.content).join(''), analysis.projection);
  assert.deepEqual(record.units.map(u => u.start), [...createProjection(record.chapters).starts]);
  assert.deepEqual(record.txt, { rule: 'chapter', wrap: 'line', encoding: 'utf-8', overrides: [] });
  assert.deepEqual([docs, assets, images], [[], [], []]);
  const meta = shelfEntryOf('b1', record, { hasCover: false, imageCount: 0, addedAt: 5 });
  assert.equal(meta.fmt, 2); assert.equal(meta.chapterCount, 3); assert.equal(meta.charCount, analysis.projection.length);
  assert.equal(meta.srcSha, 'f'.repeat(16)); assert.equal(meta.projSig, record.sig);
  assert.equal(txtPreview(analysis, { name: '占位.txt' }).title, '占位');
});

test('an EPUB record v2 with docs, notes, css and image blobs; stored XHTML re-sanitizes to itself', async () => {
  const parsed = await parseFixture(await buildEpub({
    files: {
      'OEBPS/a.xhtml': xhtml(`<h1>第一章</h1><p class="k">${filler(1, 80)}<a epub:type="noteref" href="#n">1</a></p><aside epub:type="footnote" id="n"><p>注。</p></aside><p><img src="i.png" alt="远山占位"/></p>`, { head: '<style>.k{color:#333}</style>' }),
      'OEBPS/i.png': pngOf(30, 20),
    },
    manifest: [{ id: 'a', href: 'a.xhtml', type: 'application/xhtml+xml' }, { id: 'i', href: 'i.png', type: 'image/png' }],
    spine: [{ idref: 'a' }], nav: navOf([{ label: '第一章', href: 'a.xhtml' }]),
  }));
  const built = await buildEpubBook(parsed, 'bk', { title: '占位', author: '甲', source }, async () => {});
  assert.deepEqual(built.docs.map(([k]) => k), ['bk::d0', 'bk::notes']);
  assert.deepEqual(built.assets.map(([k]) => k), ['bk::css::1']);
  assert.equal(built.images.length, 1);
  assert.equal(built.images[0].blob.type, 'image/png');
  assert.deepEqual(built.record.images[1], { w: 30, h: 20, mime: 'image/png', href: 'OEBPS/i.png', bytes: built.images[0].blob.size });
  assert.equal(built.record.footnotes.count, 1);
  assert.equal(built.record.chapters[0].content, `第一章\n${filler(1, 80)}\n〔图：远山占位〕`);
  const stored = built.docs[0][1];
  assert.ok(stored.blocks >= 3 && stored.chars > 0);
  const body = parseXml(`<body xmlns="http://www.w3.org/1999/xhtml">${stored.xhtml}</body>`).documentElement;
  assert.equal(serializeChildren(sanitizeBookDocument(body, { doc: 0, mode: 'stored' }).root), stored.xhtml);
  assert.equal(epubPreview(parsed, {}).footnotes, 1);
});

test('format routing and the TOC rows for old books', () => {
  assert.equal(importFormatOf('a.epub', '', Uint8Array.of(0x50, 0x4B)), 'epub');
  assert.equal(importFormatOf('a.epub', '', Uint8Array.of(0x25, 0x50)), 'legacy');
  assert.equal(importFormatOf('a.TXT', ''), 'txt');
  assert.equal(importFormatOf('a.mobi', ''), 'legacy');
  assert.deepEqual(tocDisplayRows({ chapters: [{ title: '甲' }, { title: '' }] }).map(r => r.label), ['甲', '第 2 节']);
});
