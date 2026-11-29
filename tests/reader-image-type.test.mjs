// 伴读导入与渲染的安全边界：图的类型只看文件头（SVG 转 PNG、认不出的不收、显示前重新封）、解压预算、
// 存盘再读回的一致性（\r、空 id、内联样式里的书内图）、目录行的数字。夹具一律是中性占位内容。
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlobWriter, TextReader, ZipWriter } from '../vendor/zip-js-2.24.0/index-native.min.js';
import { buildEpub, parseFixture, xhtml, pngOf, fakeRasterizeSvg } from './helpers/epub-fixture.mjs';
import { parseXml } from './helpers/xml-tree.mjs';
import { sniffImageType, safeImageBlob, looksLikeSvg, imageNaturalSize, RASTER_IMAGE_TYPES } from '../features/reader/qianmu-reader-media.js';
import { openZipIndex } from '../features/reader/qianmu-reader-zip.js';
import { serializeBookDoc } from '../features/reader/qianmu-reader-epub.js';
import { sanitizeBookDocument } from '../features/reader/qianmu-reader-sanitize.js';
import { serializeChildren } from '../features/reader/qianmu-reader-tree.js';
import { topBlocks, projectBlocks } from '../features/reader/qianmu-reader-model.js';
import { renderReaderTocRows } from '../features/reader/qianmu-reader-stage-view.js';
import { parseComicArchive } from '../qianmu-reader.js';

const enc = s => new TextEncoder().encode(s);
const SCRIPTED_SVG = '<?xml version="1.0"?><!-- c --><svg xmlns="http://www.w3.org/2000/svg" width="12" height="16"><script>parent.alert(1)</script><rect width="12" height="16"/></svg>';
const HTML_PAGE = '<!doctype html><title>x</title><script>parent.alert(1)</script>';
const JPEG = Uint8Array.of(0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0);
const item = (id, href, type = 'application/xhtml+xml') => ({ id, href, type });

test('image type comes from the bytes only: SVG, HTML and unknown bytes are not an image type, whatever the name says', () => {
  assert.equal(sniffImageType(pngOf(2, 3)), 'image/png');
  assert.equal(sniffImageType(JPEG), 'image/jpeg');
  assert.equal(sniffImageType(enc('GIF89a......')), 'image/gif');
  assert.equal(sniffImageType(enc('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImageType(Uint8Array.of(0, 0, 0, 0x1C, ...enc('ftypavif'), 0, 0)), 'image/avif');
  assert.equal(sniffImageType(Uint8Array.of(0x42, 0x4D, ...new Array(30).fill(0))), 'image/bmp');
  assert.equal(sniffImageType(enc(SCRIPTED_SVG), 'cover.svg'), '', 'the old extension argument is ignored');
  assert.equal(sniffImageType(enc(HTML_PAGE), 'a.png'), '');
  assert.equal(sniffImageType(Uint8Array.of(0xFF, 0xD8, 0x3C, 0x73)), '', 'two bytes of a JPEG marker are not enough');
  assert.ok(looksLikeSvg(enc(SCRIPTED_SVG)));
  assert.ok(looksLikeSvg(enc('﻿<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x"><svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>')));
  assert.ok(!looksLikeSvg(enc(HTML_PAGE)));
  const bmp = Uint8Array.of(0x42, 0x4D, ...new Array(30).fill(0)); new DataView(bmp.buffer).setInt32(18, 40, true); new DataView(bmp.buffer).setInt32(22, -30, true);
  assert.deepEqual(imageNaturalSize(bmp), { w: 40, h: 30 });
});

test('safeImageBlob re-wraps every stored blob with a raster type from its bytes; SVG, HTML and empty blobs give null', async () => {
  const relabelled = await safeImageBlob(new Blob([pngOf(4, 4)], { type: 'text/html' }));
  assert.equal(relabelled.type, 'image/png');
  assert.equal(relabelled.size, pngOf(4, 4).length);
  assert.equal((await safeImageBlob(new Blob([pngOf(4, 4)], { type: 'image/svg+xml' }))).type, 'image/png');
  assert.equal(await safeImageBlob(new Blob([SCRIPTED_SVG], { type: 'image/svg+xml' })), null);
  assert.equal(await safeImageBlob(new Blob([SCRIPTED_SVG], { type: 'image/png' })), null, 'an SVG relabelled as PNG is not displayed');
  assert.equal(await safeImageBlob(new Blob([HTML_PAGE], { type: 'image/jpeg' })), null);
  assert.equal(await safeImageBlob(new Blob([])), null);
  assert.equal(await safeImageBlob(null), null);
  assert.equal(await safeImageBlob({ size: 3 }), null);
});

async function imageBook(images, manifestImages) {
  const body = images.map(([href], i) => `<p>图${i}<img src="${href}" alt=""/></p>`).join('');
  return buildEpub({
    files: { 'OEBPS/c1.xhtml': xhtml(body), ...Object.fromEntries(images.map(([href, bytes]) => [`OEBPS/${href}`, bytes])) },
    manifest: [item('c1', 'c1.xhtml'), ...manifestImages],
    spine: [{ idref: 'c1' }],
  });
}

test('EPUB import: a scripted SVG is rasterised to PNG, an HTML file posing as an image is dropped, the manifest type is never used', async () => {
  const buffer = await imageBook([['img/a.svg', enc(SCRIPTED_SVG)], ['img/b.png', enc(HTML_PAGE)], ['img/c.jpg', pngOf(30, 20)]],
    [item('a', 'img/a.svg', 'image/svg+xml'), item('b', 'img/b.png', 'image/png'), item('c', 'img/c.jpg', 'text/html')]);
  const calls = [];
  const parsed = await parseFixture(buffer, { rasterizeSvg: fakeRasterizeSvg(calls) });
  assert.equal(calls.length, 1, 'only the SVG goes to the rasteriser');
  assert.match(new TextDecoder().decode(calls[0]), /<script>/);
  const byHref = Object.fromEntries(parsed.images.map(i => [i.href.split('/').pop(), i]));
  assert.deepEqual(Object.keys(byHref).sort(), ['a.svg', 'c.jpg']);
  assert.equal(byHref['a.svg'].blob.type, 'image/png'); assert.deepEqual([byHref['a.svg'].w, byHref['a.svg'].h], [12, 16]);
  assert.equal(byHref['c.jpg'].blob.type, 'image/png'); assert.equal(byHref['c.jpg'].mime, 'image/png');
  for (const image of parsed.images) assert.ok(RASTER_IMAGE_TYPES.includes(image.blob.type), image.href);
  assert.ok(parsed.warnings.some(w => /1 张图认不出格式/.test(w)), parsed.warnings.join('|'));
});

test('EPUB import without a rasteriser (or when it fails) drops the SVG with a warning instead of storing it', async () => {
  const buffer = await imageBook([['img/a.svg', enc(SCRIPTED_SVG)]], [item('a', 'img/a.svg', 'image/svg+xml')]);
  for (const rasterizeSvg of [null, async () => { throw new Error('SVG_RASTER_FAILED'); }]) {
    const warn = console.warn; console.warn = () => {};
    let parsed;
    try { parsed = await parseFixture(buffer, { rasterizeSvg }); } finally { console.warn = warn; }
    assert.deepEqual(parsed.images, []);
    assert.ok(parsed.warnings.some(w => /1 张矢量图无法转换/.test(w)));
  }
});

test('an SVG cover is rasterised too; the cover blob is never an SVG', async () => {
  const buffer = await buildEpub({
    files: { 'OEBPS/c1.xhtml': xhtml('<p>正文</p>'), 'OEBPS/cover.svg': enc(SCRIPTED_SVG) },
    manifest: [item('c1', 'c1.xhtml'), { id: 'cover', href: 'cover.svg', type: 'image/svg+xml', props: 'cover-image' }],
    spine: [{ idref: 'c1' }],
  });
  const parsed = await parseFixture(buffer);
  assert.equal(parsed.cover.blob.type, 'image/png');
  assert.equal(parsed.cover.mime, 'image/png');
});

test('legacy CBZ path: pages are typed by their bytes; an SVG or HTML page named .png is skipped', async () => {
  const files = { '1.png': pngOf(5, 5), '2.png': enc(SCRIPTED_SVG), '3.jpg': enc(HTML_PAGE), '4.jpg': JPEG };
  const zip = { files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { async: async () => bytes }])) };
  const parsed = await parseComicArchive(new ArrayBuffer(0), class { static async loadAsync() { return zip; } });
  assert.deepEqual(parsed.images.map(i => [i.name, i.mime]), [['1.png', 'image/png'], ['4.jpg', 'image/jpeg']]);
});

async function zipOf(entries) {
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false });
  for (const [name, text] of entries) await writer.add(name, new TextReader(text));
  return new Uint8Array(await (await writer.close()).arrayBuffer());
}

test('zip budgets: a per-entry and a total decompressed limit are enforced while inflating, even when the directory lies about the size', async () => {
  const MB = 1048576;
  const bytes = await zipOf([['a.xhtml', ' '.repeat(3 * MB)], ['b.xhtml', 'x'.repeat(600 * 1024)], ['c.xhtml', 'y'.repeat(600 * 1024)]]);
  assert.ok(bytes.length < 64 * 1024, 'the fixture is a small, highly compressed file');
  await assert.rejects(openZipIndex(bytes, { entryBytes: MB }).read('a.xhtml'), /EPUB_TOO_LARGE/);
  // 改小中央目录里记的解压大小：只能靠边解边数拦住
  const lying = bytes.slice(), dv = new DataView(lying.buffer);
  for (let p = 0; p + 46 <= lying.length; p++) if (dv.getUint32(p, true) === 0x02014b50) dv.setUint32(p + 24, 10, true);
  const zip = openZipIndex(lying, { entryBytes: MB });
  assert.equal(zip.size('a.xhtml'), 10);
  await assert.rejects(zip.read('a.xhtml'), /EPUB_TOO_LARGE/);
  await assert.rejects(openZipIndex(bytes).read('a.xhtml', { maxBytes: MB }), /EPUB_TOO_LARGE/, 'the caller’s per-file cap');
  const total = openZipIndex(bytes, { totalBytes: MB });
  assert.equal((await total.read('b.xhtml')).length, 600 * 1024);
  await assert.rejects(total.read('c.xhtml'), /EPUB_TOO_LARGE/, 'the running total counts every read');
  assert.equal((await openZipIndex(bytes).read('a.xhtml')).length, 3 * MB, 'the default budget is generous');
});

test('EPUB import fails with EPUB_TOO_LARGE when a document inflates past its budget', async () => {
  const buffer = await buildEpub({ files: { 'OEBPS/c1.xhtml': xhtml(`<p>${'甲'.repeat(400000)}</p>`) }, manifest: [item('c1', 'c1.xhtml')], spine: [{ idref: 'c1' }] });
  await assert.rejects(parseFixture(buffer, { zipLimits: { entryBytes: 512 * 1024 } }), /EPUB_TOO_LARGE/);
  assert.equal((await parseFixture(buffer)).chapters[0].content.length, 400000);
});

test('a carriage return in <pre> survives storing and reading back, so the stored projection still matches', async () => {
  const buffer = await buildEpub({ files: { 'OEBPS/c1.xhtml': xhtml('<pre>甲&#13;乙&#13;\n丙</pre><p id="">丁</p>') }, manifest: [item('c1', 'c1.xhtml')], spine: [{ idref: 'c1' }] });
  const parsed = await parseFixture(buffer);
  assert.match(parsed.chapters[0].content, /甲\r乙\r\n丙/);
  const stored = serializeBookDoc(parsed.docs[0]).xhtml;
  assert.doesNotMatch(stored, /\r/, 'no literal carriage return reaches the stored XHTML');
  assert.match(stored, /&#13;/);
  assert.doesNotMatch(stored, /id=/, 'an empty id is not kept as a bare prefix');
  // 渲染时：XML 解析器把字面的 \r 规整成 \n（这里照做一遍），再净化，投影与导入时逐字相同
  const reread = parseXml(`<body xmlns="http://www.w3.org/1999/xhtml">${stored.replace(/\r\n?/g, '\n')}</body>`).documentElement;
  const { root } = sanitizeBookDocument(reread, { doc: 0, mode: 'stored' });
  assert.equal(projectBlocks(topBlocks(root).blocks).text, parsed.chapters[0].content);
  assert.equal(serializeChildren(root), stored);
});

test('stored mode keeps an inline background url(qm-img:n) when the render-time resolver accepts the placeholder', () => {
  const body = parseXml('<body xmlns="http://www.w3.org/1999/xhtml"><p style="background-image:url(qm-img:7);color:red">x</p><p style="background:url(http://e/x)">y</p></body>').documentElement;
  const render = sanitizeBookDocument(body, { doc: 0, mode: 'stored', resolveCssUrl: u => (/^qm-img:\d+$/.test(u) ? u : null) });
  assert.equal(serializeChildren(render.root), '<p style="background-image:url(qm-img:7);color:red">x</p><p>y</p>');
});

test('TOC rows from a stored record put only integers into data-ch and data-off', () => {
  const rows = [{ unit: '"><img src=x onerror=alert(1)>', off: '1" onclick="x', depth: 1, label: '<b>章</b>' }, { unit: 3, off: 12.7, depth: 0, label: '二' }];
  const html = renderReaderTocRows(rows, 3, s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`));
  assert.doesNotMatch(html, /<img|onerror|onclick/);
  assert.match(html, /data-ch="0" data-off="0"/);
  assert.match(html, /data-ch="3" data-off="12"/);
});
