// S2 新书进整包 v6：docs/、footnotes.json、css/、fonts/、source/ 随书走；预检拦坏条目；排版文档解析不了的书整本跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoreadPackage, readCoreadPackageFile, applyCoreadPackageData, createCoreadImportProgress } from '../features/reader/qianmu-reader-package.js';
import { buildZip, readZipDirectory, zipEntryBlob } from '../features/storage/qianmu-storage-transfer.js';
import { parseXmlOrNull } from './helpers/xml-tree.mjs';

const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const v2Record = () => ({
  format: 2, projectionVersion: 1, parser: { name: 'epub', version: 1 },
  meta: { title: '占位书', author: '占位作者', lang: 'zh', identifier: 'urn:uuid:x', publisher: '占位社', mode: 'text' },
  chapters: [{ title: '第一章', content: '第一章\n正文。' }], fullText: '', sig: 's:7',
  units: [{ title: '第一章', kind: 'toc', start: 0, length: 7, parts: [{ doc: 0, from: 0, to: 2 }] }],
  toc: [{ label: '第一章', unit: 0, off: 0, depth: 0, children: [] }], tocSource: 'nav', css: [1], fonts: [{ n: 1, family: 'qmf-x-f1', weight: 'normal', style: 'normal' }],
  images: {}, footnotes: { count: 1 }, comicDescriptions: {},
});
function source() {
  const docs = [
    { key: 'v2::d0', value: { href: 'a.xhtml', lang: 'zh', dir: '', htmlClass: '', bodyClass: 'b', xhtml: '<h1>第一章</h1><p>正文<a data-qm-link="d0#d0-n" data-qm-noteref="n1">1</a>。</p>', blocks: 2, chars: 7 } },
    { key: 'v2::notes', value: { notes: { n1: { html: '<p>注。</p>', kind: 'footnote', doc: 0, id: 'd0-n', hidden: true } }, refs: { 'd0#d0-n': 'n1' } } },
  ];
  const assets = [
    { key: 'v2::css::1', value: { text: '.b{color:red}' } },
    { key: 'v2::font::1', value: { blob: new Blob(['font-bytes'], { type: 'font/ttf' }), family: 'qmf-x-f1', weight: 'normal', style: 'normal', ext: 'ttf' } },
  ];
  const src = { blob: new Blob(['epub-bytes'], { type: 'application/epub+zip' }), name: '占位/书.epub', type: 'application/epub+zip', size: 10, sha256: 'ab'.repeat(32), importedAt: 5 };
  return {
    getBook: async id => (id === 'v2' ? v2Record() : { fullText: 'old', chapters: [{ title: 'a', content: 'old' }], sig: 'o' }),
    getCover: async () => undefined,
    listReaderChatKeys: async () => [], listReaderImages: async () => [], listReaderVectorKeys: async () => [],
    listAudio: async () => [], listRetLog: async () => [], getReaderNotes: async () => undefined,
    listDocs: async id => (id === 'v2' ? docs : []), listAssets: async id => (id === 'v2' ? assets : []), getSource: async id => (id === 'v2' ? src : undefined),
  };
}
function sink() {
  const stores = { books: new Map(), docs: new Map(), assets: new Map(), sources: new Map() };
  const order = [];
  const writer = {
    putBookWithCover: async (id, record) => { order.push(`book:${id}`); stores.books.set(id, structuredClone(record)); },
    putReaderDoc: async (key, value) => { order.push(`doc:${key}`); stores.docs.set(key, value); },
    putReaderAsset: async (key, value) => { order.push(`asset:${key}`); stores.assets.set(key, value); },
    putReaderSource: async (key, value) => { order.push(`source:${key}`); stores.sources.set(key, value); },
    putReaderChat: async () => {}, putReaderImageByKey: async () => {}, putReaderVectors: async () => {},
    bulkPutAudio: async () => ({ added: 0, skipped: 0, failed: 0 }), pushRetLog: async () => {}, putReaderNotes: async () => {},
  };
  return { stores, order, writer };
}
const checkXhtml = xhtml => !!parseXmlOrNull(`<body xmlns="http://www.w3.org/1999/xhtml">${xhtml}</body>`);
const restore = async (blob, target, opts = {}) => {
  const coread = { books: [] }, warnings = [];
  const data = await readCoreadPackageFile(new File([blob], 'p.zip'));
  const progress = await applyCoreadPackageData(data, { blobStore: target.writer, coread: () => coread, isPlainObject: plain, base64ToBlob: () => null, warn: (...a) => warnings.push(a), checkXhtml, ...opts });
  return { coread, progress, warnings };
};
const metas = [{ id: 'v2', title: '占位书', author: '占位作者', fmt: 2 }, { id: 'old', title: '旧书' }];

test('a v2 book exports docs, footnotes, css, fonts and its source file, and restores them before the book record', async () => {
  const pack = await buildCoreadPackage({ bookMetas: metas, prefs: {}, blobStore: source() });
  const names = (await readZipDirectory(pack.blob)).map(e => e.name);
  for (const name of ['books/1/docs/0.xhtml', 'books/1/footnotes.json', 'books/1/css/1.css', 'books/1/fonts/1.ttf', 'books/1/source/占位_书.epub']) assert.ok(names.includes(name), name);
  assert.ok(!names.some(n => n.startsWith('books/2/docs')));
  const target = sink();
  const { coread, progress, warnings } = await restore(pack.blob, target);
  assert.deepEqual(warnings, []);
  assert.equal(progress.ok, 2);
  assert.equal(target.stores.docs.get('v2::d0').xhtml, '<h1>第一章</h1><p>正文<a data-qm-link="d0#d0-n" data-qm-noteref="n1">1</a>。</p>');
  assert.equal(target.stores.docs.get('v2::d0').blocks, 2);
  assert.deepEqual(target.stores.docs.get('v2::notes').refs, { 'd0#d0-n': 'n1' });
  assert.equal(target.stores.assets.get('v2::css::1').text, '.b{color:red}');
  assert.equal(await target.stores.assets.get('v2::font::1').blob.text(), 'font-bytes');
  assert.equal(target.stores.assets.get('v2::font::1').family, 'qmf-x-f1');
  const restoredSource = target.stores.sources.get('v2');
  assert.equal(await restoredSource.blob.text(), 'epub-bytes');
  assert.equal(restoredSource.name, '占位/书.epub');
  assert.equal(restoredSource.sha256, 'ab'.repeat(32));
  // 附属条目先于书记录
  const bookAt = target.order.indexOf('book:v2');
  assert.ok(target.order.slice(0, bookAt).includes('source:v2') && target.order.slice(0, bookAt).includes('doc:v2::d0'));
  // 新书的书记录保留自己的 meta（语言、出版方），chapters 原样
  const record = target.stores.books.get('v2');
  assert.equal(record.format, 2);
  assert.equal('fullText' in record, false, 'S6: the empty fullText of a new book is not carried any more');
  assert.equal([...target.stores.books.values()].find(item => item.format !== 2)?.fullText, 'old', 'an old book keeps its full text');
  assert.equal(record.meta.publisher, '占位社');
  assert.deepEqual(record.chapters, v2Record().chapters);
  assert.deepEqual(coread.books.map(b => b.id).sort(), ['old', 'v2']);
});

test('a v2 book whose stored XHTML does not parse is skipped whole; the other books restore', async () => {
  const bad = source();
  const docs = await bad.listDocs('v2');
  docs[0].value.xhtml = '<p>unclosed';
  const pack = await buildCoreadPackage({ bookMetas: metas, prefs: {}, blobStore: bad });
  const target = sink();
  const { coread, progress } = await restore(pack.blob, target);
  assert.equal(progress.failed, 1);
  assert.equal(target.stores.books.has('v2'), false);
  assert.deepEqual(coread.books.map(b => b.id), ['old']);
});

test('preflight rejects a package whose new-book entries are missing, duplicated or mistyped', async () => {
  const pack = await buildCoreadPackage({ bookMetas: metas.slice(0, 1), prefs: {}, blobStore: source() });
  const entries = await readZipDirectory(pack.blob);
  const files = [];
  for (const entry of entries) files.push({ name: entry.name, blob: await zipEntryBlob(pack.blob, entry) });
  const index = JSON.parse(await files.find(f => f.name === 'books/1/index.json').blob.text());
  const variants = [
    ['docs', { ...index, docs: [...index.docs, index.docs[0]] }],
    ['fonts', { ...index, fonts: [{ ...index.fonts[0], mime: 'text/html' }] }],
    ['source', { ...index, source: { ...index.source, file: 'books/1/source/missing.epub' } }],
    ['footnotes', { ...index, footnotes: 'books/1/none.json' }],
  ];
  for (const [label, changed] of variants) {
    const blob = await buildZip(files.map(f => (f.name === 'books/1/index.json' ? { name: f.name, blob: new Blob([JSON.stringify(changed)]) } : f)));
    await assert.rejects(readCoreadPackageFile(new File([blob], 'p.zip')), /未写入内容/, label);
  }
});

test('outlines and character cards (R5, `${bookId}::ai`) go into the package with their book and come back, also for an old-format book', async () => {
  const src = source();
  const ai = { v: 1, outlines: { 0: { sig: '7:x', from: 0, to: 7, points: ['要点'], at: 1 } }, book: null, people: { scannedTo: 7, list: [{ id: 'p1', name: '甲', first: 0, snaps: [] }] }, updatedAt: 2 };
  const docs = await src.listDocs('v2');
  src.listDocs = async id => (id === 'v2' ? [...docs, { key: 'v2::ai', value: ai }] : id === 'old' ? [{ key: 'old::ai', value: { ...ai, outlines: {} } }] : []);
  const pack = await buildCoreadPackage({ bookMetas: metas, prefs: {}, blobStore: src });
  const names = (await readZipDirectory(pack.blob)).map(e => e.name);
  assert.ok(names.includes('books/1/ai.json') && names.includes('books/2/ai.json'));
  const target = sink();
  const { warnings } = await restore(pack.blob, target);
  assert.deepEqual(warnings, []);
  assert.deepEqual(target.stores.docs.get('v2::ai'), ai);
  assert.deepEqual(target.stores.docs.get('old::ai').people.list.map(p => p.name), ['甲']);
});
