// PDF 导入：行 → 段落、页眉页脚、注释、书签，扫描件与加锁的不收。pdf.js 用假的替身，真文件只在本机试。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pdfLines, pdfBlocks, repeatedLines, pdfToVirtualEpub } from '../features/reader/qianmu-reader-pdf.js';
import { importFormatOf } from '../features/reader/qianmu-reader-import.js';
import { parseFormatBook } from '../features/reader/qianmu-reader-formats.js';
import { importErrorText } from '../features/reader/qianmu-reader-import-flow.js';
import { parseXml } from './helpers/xml-tree.mjs';

const item = (str, x, y, size = 15, width = str.length * size) => ({ str, width, height: size, transform: [size, 0, 0, size, x, y] });
const full = '这一行写满了整整三十个字用来占位它的右边正好到版心的边上没有空';   // 30 多字，右边对齐
const line = (x, y, n = 30) => item(full.slice(0, n), x, y);
const page = (n, items, extra = {}) => ({ n, height: 800, lines: pdfLines(items), ...extra });

test('lines: pieces on one baseline join, a superscript mark stays in its line', () => {
  const lines = pdfLines([item('前半', 80, 700), item('后半', 110, 700), item('[1]', 140, 706, 9, 12), item('下一行', 80, 672)]);
  assert.deepEqual(lines.map(l => l.text), ['前半后半[1]', '下一行']);
});

test('paragraphs: indents and gaps start one, a full last line runs on over the page, larger type is a heading', () => {
  const pages = [
    page(1, [item('第一节', 80, 740, 20), line(110, 700, 28), line(80, 673), line(80, 646, 10), line(110, 619, 28), line(80, 592)]),
    page(2, [line(80, 740), line(80, 713, 8), line(110, 686, 28), line(80, 659, 12)]),
  ];
  const blocks = pdfBlocks(pages);
  assert.deepEqual(blocks.map(b => [b.kind, b.lines.length]), [['h', 1], ['p', 3], ['p', 4], ['p', 2]]);
});

test('running heads and page numbers are dropped, body lines at the edge are not', () => {
  const pages = Array.from({ length: 12 }, (_, i) => page(i + 1, [item('占位书名', 80, 780, 10), line(80, 700), item(`${full.slice(i, i + 12)}`, 80, 673), item(String(i + 1), 300, 30, 10)]));
  const texts = [...repeatedLines(pages)].map(l => l.text);
  assert.equal(texts.length, 24);
  assert.ok(texts.every(t => t === '占位书名' || /^\d+$/.test(t)));
});

function fakePdf(pagesOf, { outline = null, title = '占位书名' } = {}) {
  const OPS = { paintImageXObject: 85, save: 10, restore: 11, transform: 12 };
  const doc = {
    numPages: pagesOf.length, getOutline: async () => outline, getMetadata: async () => ({ info: { Title: title, Author: '甲 & 乙' } }),
    getPageIndex: async ref => ref.num, getDestination: async () => null,
    getPage: async n => ({ view: [0, 0, 612, 800], getTextContent: async () => ({ items: pagesOf[n - 1].items }), getAnnotations: async () => pagesOf[n - 1].links || [], getOperatorList: async () => ({ fnArray: [], argsArray: [] }), cleanup() {} }),
  };
  return { load: async () => ({ cMapUrl: '', lib: { OPS, getDocument: () => ({ promise: Promise.resolve(doc), destroy: async () => {} }) } }), render: async () => null };
}
const options = pdf => ({ parseXml, parseHtml: () => null, rasterizeSvg: async () => null, fontPrefix: 'x', pdf });
const dest = (num, y) => [{ num }, { name: 'XYZ' }, 80, y, 0];

test('a whole book: bookmarks become chapters, a note under the text is a footnote with its mark and hanging second line', async () => {
  const pages = [
    { items: [item('甲章', 80, 740, 20), line(110, 700, 28), line(80, 673, 20), item('[1]', 380, 679, 9, 12), item('[1] 注文占位，', 80, 200, 12), item('第二行。', 96, 183, 12)],
      links: [{ subtype: 'Link', rect: [380, 676, 392, 690], dest: dest(0, 214) }, { subtype: 'Link', rect: [80, 198, 100, 212], dest: dest(0, 700) }] },
    { items: [item('乙章', 80, 740, 20), line(110, 700, 28), line(80, 673, 9)] },
  ];
  const parsed = await parseFormatBook('pdf', new Blob([new Uint8Array(8)]), options(fakePdf(pages, { outline: [{ title: '甲章', dest: dest(0, 765), items: [] }, { title: '乙章', dest: dest(1, 765), items: [] }] })));
  assert.deepEqual(parsed.units.map(u => u.title), ['甲章', '乙章']);
  assert.equal(parsed.meta.author, '甲、乙');
  assert.equal(parsed.chapters[0].content, `甲章\n${full.slice(0, 28)}${full.slice(0, 20)}`);
  const notes = Object.values(parsed.footnotes.notes);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].hidden, true);
  assert.equal(notes[0].html.replace(/<[^>]+>/g, '').trim(), '注文占位，第二行。');
});

test('scanned and locked files are refused with their own words', async () => {
  await assert.rejects(pdfToVirtualEpub(new ArrayBuffer(8), fakePdf([{ items: [] }, { items: [] }])), /PDF_SCANNED/);
  const locked = { load: async () => ({ lib: { getDocument: () => ({ promise: Promise.reject(Object.assign(new Error('x'), { name: 'PasswordException' })), destroy: async () => {} }) } }) };
  await assert.rejects(pdfToVirtualEpub(new ArrayBuffer(8), locked), /PDF_LOCKED/);
  assert.match(importErrorText(new Error('PDF_SCANNED'), 'pdf'), /扫描/);
  assert.equal(importFormatOf('a.pdf', '', new TextEncoder().encode('%PDF-1.4\n'.padEnd(68))), 'pdf');
});

test('the vendored pdf.js files match their record and ship with the release', async () => {
  const root = new URL('../vendor/pdfjs-dist-5.7.284/', import.meta.url), record = JSON.parse(await readFile(new URL('VENDOR.json', root), 'utf8'));
  const release = JSON.parse(await readFile(new URL('../release-files.json', import.meta.url), 'utf8'));
  for (const [name, { bytes, sha256 }] of Object.entries(record.files)) {
    const data = await readFile(new URL(name, root));
    assert.equal(data.length, bytes, name);
    assert.equal(createHash('sha256').update(data).digest('hex'), sha256, name);
    assert.ok(release.files.includes(`vendor/pdfjs-dist-5.7.284/${name}`), name);
  }
});
