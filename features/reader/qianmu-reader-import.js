// 伴读新导入（S2）：文件 → 预览 → 书记录 v2 与各附属仓的条目。不写库、不读设置；写库由宿主调 blobstore.writeImportedBook。
// 管线（方案 4.1）：Worker 里 TXT 解码与分章、SHA-256；主线程分片做 DOMParser、净化、识别注释、投影、切单元。
// 书记录 v2 带 chapters（投影，一单元一项），所以旧的阅读器、切片、水位、阅读记录照常可用。
import { parseEpubBook, serializeBookDoc, EPUB_PARSER_VERSION } from './qianmu-reader-epub.js';
import { tocDisplayRows } from './qianmu-reader-units.js';
import { topBlocks, projectBlocks } from './qianmu-reader-model.js';
import { TXT_ENCODING_CHOICES } from './qianmu-reader-txt.js';
import { createSlicer } from './qianmu-reader-tree.js';

export const TXT_PARSER_VERSION = 1;
export const PROJECTION_VERSION = 1;

/** 与 qianmu-reader.js 的 contentSignature 同一算法（FNV-1a + 长度），这里单独一份免得循环引用。 */
export function projectionSignature(chapters) {
  let h = 0x811c9dc5, len = 0;
  for (const chapter of chapters || []) {
    const s = String(chapter?.content || '');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    len += s.length;
  }
  return (h >>> 0).toString(16) + ':' + len;
}

/**
 * 文件该走哪条路：'epub' | 'mobi'（含 AZW3／KF8）| 'fb2' | 'docx' | 'html' | 'md' | 'pdf' | 'txt' | 'legacy'（CBZ 等仍走旧解析）。
 * 按扩展名与类型，再用文件头魔数核对（EPUB 是 zip，MOBI 在第 60 字节有 BOOKMOBI）。
 */
export function importFormatOf(name, type, head) {
  const lower = String(name || '').toLowerCase(), t = String(type || '').toLowerCase();
  const zipMagic = !!head && head[0] === 0x50 && head[1] === 0x4B;
  const mobiMagic = !!head && head.length >= 68 && String.fromCharCode(...head.subarray(60, 68)) === 'BOOKMOBI';
  if ((/\.epub$/.test(lower) || t === 'application/epub+zip') && zipMagic) return 'epub';
  if ((/\.(mobi|azw3?|prc|kf8)$/.test(lower) || t === 'application/x-mobipocket-ebook' || t === 'application/vnd.amazon.ebook') && mobiMagic) return 'mobi';
  if ((/\.pdf$/.test(lower) || t === 'application/pdf') && !!head && String.fromCharCode(...head).includes('%PDF-')) return 'pdf';
  if (/\.fb2(?:\.zip)?$/.test(lower) || t.includes('fictionbook')) return 'fb2';
  if (/\.docx$/.test(lower) || t === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (/\.(html?|xhtml)$/.test(lower) || t === 'text/html' || t === 'application/xhtml+xml') return 'html';
  if (/\.(md|markdown)$/.test(lower) || t === 'text/markdown') return 'md';
  if (/\.(txt|text)$/.test(lower) || t === 'text/plain') return 'txt';
  return 'legacy';
}

// 预览列出全部章节；书里没有标题、也不在目录里的那几页叫「附页」
const rowsOf = record => tocDisplayRows(record).map(row => (row.untoc && row.label === '未加入目录' ? { ...row, label: '附页' } : row));
const tocCount = toc => (toc || []).reduce((s, n) => s + 1 + tocCount(n.children), 0);
export const baseTitle = name => String(name || '').replace(/\.(txt|text|epub|mobi|azw3?|prc|kf8|fb2\.zip|fb2|docx|html?|xhtml|md|markdown|pdf)$/i, '').trim();

/* ---------- TXT ---------- */

/** TXT 预览：Worker 一次算出编码、规整后的投影、各规则章数与前 50 个标题。opts: {encoding, rule, custom, fallbackChars} */
export async function analyzeTxtImport(blob, client, opts = {}) {
  const timeoutMs = opts.custom ? 3000 : 0;
  const analysis = await client.run('txt-analyze', { blob, encoding: opts.encoding || '', rule: opts.rule || 'auto', custom: opts.custom || null, fallbackChars: opts.fallbackChars || 2400 }, { timeoutMs });
  return analysis;
}

/** 只换分章规则（编码不变）：投影不变，单元重切。 */
export async function resplitTxtImport(analysis, client, opts = {}) {
  const timeoutMs = opts.custom ? 3000 : 0;
  const split = await client.run('txt-split', { projection: analysis.projection, rule: opts.rule || 'auto', custom: opts.custom || null, fallbackChars: opts.fallbackChars || 2400 }, { timeoutMs });
  return { ...analysis, ...split };
}

export function txtPreview(analysis, file) {
  const record = { units: analysis.units, toc: analysis.toc, chapters: analysis.units.map(u => ({ title: u.title })) };
  return {
    format: 'txt', title: baseTitle(file?.name) || '未命名书籍', author: '',
    chapterCount: tocCount(analysis.toc) || analysis.units.length, unitCount: analysis.units.length, charCount: analysis.projection.length,
    rows: rowsOf(record), warnings: [],
    txt: { encoding: analysis.encoding, uncertain: analysis.uncertain, rule: analysis.rule, stats: analysis.stats, hierarchy: analysis.hierarchy, encodings: TXT_ENCODING_CHOICES },
  };
}

export function buildTxtBook(analysis, { title, author, source }) {
  const text = analysis.projection;
  const chapters = analysis.units.map(u => ({ title: u.title, content: text.slice(u.start, u.start + u.length) }));
  const record = {
    format: 2, projectionVersion: PROJECTION_VERSION,
    parser: { name: 'txt', version: TXT_PARSER_VERSION },
    meta: { title, author: author || '', lang: '', identifier: '', publisher: '', mode: 'text' },
    source, chapters, sig: projectionSignature(chapters),
    units: analysis.units.map(u => ({ title: u.title, kind: u.kind, start: u.start, length: u.length, parts: [] })),
    spine: [], toc: analysis.toc, tocSource: 'rule', landmarks: [],
    pageProgression: 'ltr', writing: 'horizontal-tb', css: [], fonts: [], images: {}, footnotes: { count: 0 },
    txt: { rule: analysis.rule, wrap: analysis.wrap, encoding: analysis.encoding, overrides: [] },
    comicDescriptions: {},
  };
  return { record, docs: [], assets: [], images: [], cover: null };
}

/* ---------- EPUB ---------- */

export async function analyzeEpubImport(buffer, options) {
  return parseEpubBook(buffer, options);
}

export function epubPreview(parsed, file) {
  return {
    format: 'epub', title: parsed.meta.title || baseTitle(file?.name) || '未命名书籍', author: parsed.meta.author || '',
    chapterCount: tocCount(parsed.toc) || parsed.units.length, unitCount: parsed.units.length,
    charCount: parsed.chapters.reduce((s, c) => s + c.content.length, 0),
    footnotes: parsed.footnotes.count, images: parsed.images.length,
    rows: rowsOf(parsed), warnings: parsed.warnings.slice(0, 8), tocSource: parsed.tocSource,
  };
}

export async function buildEpubBook(parsed, bookId, { title, author, source }, pause = createSlicer()) {
  const images = {};
  for (const img of parsed.images) images[img.n] = { w: img.w, h: img.h, mime: img.mime, href: img.href, bytes: img.blob.size };
  const record = {
    format: 2, projectionVersion: PROJECTION_VERSION,
    parser: parsed.parser || { name: 'epub', version: EPUB_PARSER_VERSION },
    meta: { title, author: author || '', lang: parsed.meta.lang || '', identifier: parsed.meta.identifier || '', publisher: parsed.meta.publisher || '', mode: 'text' },
    source, chapters: parsed.chapters, sig: projectionSignature(parsed.chapters),
    units: parsed.units, spine: parsed.spine, toc: parsed.toc, tocSource: parsed.tocSource, landmarks: parsed.landmarks,
    pageProgression: parsed.pageProgression, writing: parsed.writing,
    css: parsed.css.map(c => c.n), fonts: parsed.fonts.map(f => ({ n: f.n, family: f.family, weight: f.weight, style: f.style })),
    images, footnotes: { count: parsed.footnotes.count },
    comicDescriptions: {},
  };
  const docs = [];
  for (const doc of parsed.docs) {
    const { blocks } = topBlocks(doc.root);
    docs.push([`${bookId}::d${doc.index}`, serializeBookDoc(doc, { blocks: blocks.length, chars: projectBlocks(blocks).text.length })]);
    await pause();
  }
  docs.push([`${bookId}::notes`, { notes: parsed.footnotes.notes, refs: parsed.footnotes.refs }]);
  const assets = [
    ...parsed.css.map(c => [`${bookId}::css::${c.n}`, { text: c.text }]),
    ...parsed.fonts.map(f => [`${bookId}::font::${f.n}`, { blob: f.blob, family: f.family, weight: f.weight, style: f.style, ext: f.ext }]),
  ];
  const imageBlobs = parsed.images.map(img => ({ n: img.n, blob: img.blob }));
  const cover = parsed.cover ? parsed.cover.blob : null;
  return { record, docs, assets, images: imageBlobs, cover };
}

/** 书架条目（coread.books 里的轻元数据）。 */
export function shelfEntryOf(bookId, record, { hasCover, imageCount, addedAt = Date.now() }) {
  const charCount = record.chapters.reduce((s, c) => s + c.content.length, 0);
  return {
    id: bookId, title: record.meta.title, author: record.meta.author || '',
    addedAt, lastReadAt: 0, chapterCount: record.units.length, charCount,
    tags: [], boundChar: '', progress: 0, lastChapterIndex: 0, lastOffset: 0, noteCount: 0, ragEnabled: false,
    hasCover: !!hasCover, imageCount: imageCount || 0, mode: 'text', pageCount: 0,
    fmt: 2, projSig: record.sig, srcSha: String(record.source?.sha256 || '').slice(0, 16), writing: record.writing || 'horizontal-tb',
  };
}
