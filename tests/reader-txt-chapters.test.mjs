// TXT 分章（方案 4.4）与编码（4.7）。夹具全是中性占位文字。
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitTxtUnits, normalizeTxt, detectTxtEncoding, decodeTxtBytes, analyzeTxtBuffer, sequenceNumber, compileCustomRules, detectTxtWrap } from '../features/reader/qianmu-reader-txt.js';
import { createReaderImportClient } from '../features/reader/qianmu-reader-import-client.js';
import { splitChapters } from '../qianmu-reader.js';
import { buildEpub, parseFixture, xhtml, ncxOf, filler } from './helpers/epub-fixture.mjs';

const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八'];
const body = (seed, lines = 6) => Array.from({ length: lines }, (_, k) => filler(seed * 11 + k, 120)).join('\n');
const titlesOf = r => r.units.filter(u => u.kind === 'toc').map(u => u.title);
const partition = (text, r) => {
  let at = 0;
  for (const u of r.units) { assert.equal(u.start, at); at += u.length; }
  assert.equal(at, text.length);
};

test('a sentence that mentions a chapter is not a title; titles need the whole line', () => {
  const text = normalizeTxt(['第一章 起', body(1), '等到了第三章才知道', body(2), '第二章 承', body(3), '第三章的内容让他很失望，于是……', body(4), '第三章 转', body(5)].join('\n'));
  const r = splitTxtUnits(text);
  assert.deepEqual(titlesOf(r), ['第一章 起', '第二章 承', '第三章 转']);
  partition(text, r);
  // 旧规则会把整行「第三章的内容……」也切成一章（标题后允许 40 个任意字）
  assert.ok(splitChapters(text).some(c => c.title.startsWith('第三章的内容')));
});

test('full-width digits, Chinese numerals with units, and English chapter names', () => {
  assert.equal(sequenceNumber('１２'), 12);
  assert.equal(sequenceNumber('一百零三'), 103);
  assert.equal(sequenceNumber('二十'), 20);
  assert.equal(sequenceNumber('XIV'), 14);
  assert.equal(sequenceNumber('Seven'), 7);
  const wide = normalizeTxt(Array.from({ length: 4 }, (_, i) => `第${String.fromCharCode(0xFF11 + i)}章　题${i}\n${body(i)}`).join('\n'));
  assert.deepEqual(titlesOf(splitTxtUnits(wide)), ['第１章　题0', '第２章　题1', '第３章　题2', '第４章　题3']);
  const words = ['One', 'Two', 'Three', 'Four'];
  const en = normalizeTxt(words.map((w, i) => `Chapter ${w}\n${'lorem ipsum dolor sit amet. '.repeat(30 + i)}`).join('\n'));
  assert.deepEqual(titlesOf(splitTxtUnits(en)), words.map(w => `Chapter ${w}`));
  assert.equal(splitChapters(en).length < 4 || !splitChapters(en).some(c => c.title === 'Chapter One'), true);   // 旧规则只认 Chapter + 数字
});

test('content before the first chapter becomes 扉页, however short', () => {
  const text = normalizeTxt(['短序', '第一章', body(1), '第二章', body(2)].join('\n'));
  const r = splitTxtUnits(text);
  assert.deepEqual(r.units.map(u => [u.kind, u.title]), [['front', '扉页'], ['toc', '第一章'], ['toc', '第二章']]);
  assert.equal(text.slice(r.units[1].start).split('\n')[0], '第一章');
  partition(text, r);
});

test('volumes become a level only with ≥2 volumes and ≥3 chapters each; numbering may restart per volume', () => {
  const parts = [];
  for (let v = 0; v < 3; v++) {
    parts.push(`第${CN[v]}卷 卷名${v}`);
    for (let c = 0; c < 4; c++) parts.push(`第${CN[c]}章 章名${v}-${c}`, body(v * 4 + c));
  }
  const text = normalizeTxt(parts.join('\n'));
  const r = splitTxtUnits(text);
  assert.equal(r.hierarchy, true);
  assert.equal(r.toc.length, 3);
  assert.deepEqual(r.toc[0].children.map(n => n.label), ['第一章 章名0-0', '第二章 章名0-1', '第三章 章名0-2', '第四章 章名0-3']);
  assert.equal(r.units.length, 12);                           // 卷名并进它下面的第一章，不单独成单元
  assert.ok(text.slice(r.units[0].start).startsWith('第一卷 卷名0\n第一章'));
  assert.equal(r.toc[0].children[0].off, '第一卷 卷名0\n'.length);
  partition(text, r);
  const few = normalizeTxt([`第一卷 甲`, '第一章 子', body(1), '第二章 丑', body(2)].join('\n'));
  assert.equal(splitTxtUnits(few).hierarchy, false);
});

test('rules that look like stray mentions (low continuity, short chapters) fall back to length splitting', () => {
  const lines = [];
  for (let i = 0; i < 6; i++) lines.push(`第${CN[(i * 7) % 18]}章`, filler(i, 900));
  const text = normalizeTxt(lines.join('\n'));
  const r = splitTxtUnits(text, { fallbackChars: 2000 });
  assert.equal(r.rule, 'length');
  assert.ok(r.units.every(u => /^第 \d+ 节$/.test(u.title)));
  partition(text, r);
  const stats = r.stats.find(s => s.id === 'chapter');
  assert.equal(stats.count, 6);
  assert.ok(stats.continuity < 0.7);
});

test('custom rules: simple and regex modes; a runaway regex is stopped by the worker timeout', async () => {
  const text = normalizeTxt(['卷首', ...Array.from({ length: 3 }, (_, i) => [`【${i + 1}】`, body(i)]).flat()].join('\n'));
  const simple = splitTxtUnits(text, { rule: 'custom', custom: { mode: 'simple', prefix: '【', number: 'arabic', suffix: '】' } });
  assert.deepEqual(titlesOf(simple), ['【1】', '【2】', '【3】']);
  const regex = splitTxtUnits(text, { rule: 'custom', custom: { mode: 'regex', chapter: '^【\\d+】$' } });
  assert.deepEqual(titlesOf(regex), ['【1】', '【2】', '【3】']);
  assert.throws(() => compileCustomRules({ mode: 'regex', chapter: '(' }));
  // 永不回复的 Worker：3 秒（这里缩成 30 毫秒）后终止并报超时
  let terminated = 0;
  class SilentWorker { postMessage() {} terminate() { terminated++; } }
  const client = createReaderImportClient({ WorkerClass: SilentWorker, url: 'x' });
  await assert.rejects(client.run('txt-split', { projection: text, rule: 'custom', custom: { mode: 'regex', chapter: '^(a+)+$' } }, { timeoutMs: 30 }), /TXT_RULE_TIMEOUT/);
  assert.equal(terminated, 1);
  // 没有 Worker 时同一组函数在主线程跑
  const local = createReaderImportClient({ WorkerClass: null });
  assert.equal(local.usingWorker, false);
  const split = await local.run('txt-split', { projection: text, rule: 'auto' });
  assert.equal(split.units.length >= 1, true);
});

// GB18030 / Big5 编码器：node 只有解码器，这里由解码表反查出编码字节（只覆盖夹具用到的字）。
function encoderFor(encoding) {
  const map = new Map(), dec = new TextDecoder(encoding);
  for (let a = 0x81; a <= 0xFE; a++) for (let b = 0x40; b <= 0xFE; b++) {
    const ch = dec.decode(Uint8Array.of(a, b));
    if (ch.length === 1 && ch !== '�' && !map.has(ch)) map.set(ch, [a, b]);
  }
  return text => Uint8Array.from([...text].flatMap(ch => (ch.charCodeAt(0) < 0x80 ? [ch.charCodeAt(0)] : map.get(ch) || [0x3F])));
}

test('encoding: BOM, strict UTF-8, GB18030 vs Big5 by common characters, and uncertain bytes ask the user', () => {
  const hans = '他们说这个时候我们还没有到家，可是天已经黑了。'.repeat(40);
  const hant = '他們說這個時候我們還沒有到家，可是天已經黑了。'.repeat(40);
  assert.equal(detectTxtEncoding(new TextEncoder().encode(hans)).encoding, 'utf-8');
  assert.equal(detectTxtEncoding(Uint8Array.of(0xEF, 0xBB, 0xBF, 0x41)).bom, 3);
  const gb = detectTxtEncoding(encoderFor('gb18030')(hans));
  assert.equal(gb.encoding, 'gb18030'); assert.equal(gb.uncertain, false);
  const big5 = detectTxtEncoding(encoderFor('big5')(hant));
  assert.equal(big5.encoding, 'big5'); assert.equal(big5.uncertain, false);
  assert.equal(decodeTxtBytes(encoderFor('big5')(hant), 'big5'), hant);
  let seed = 7;
  const noise = Uint8Array.from({ length: 4000 }, () => 0x81 + ((seed = (seed * 1103515245 + 12345) >>> 0) % 0x7E));
  assert.equal(detectTxtEncoding(noise).uncertain, true);
  const le = new Uint8Array(hans.length * 2); for (let i = 0; i < hans.length; i++) { le[i * 2] = hans.charCodeAt(i) & 0xFF; le[i * 2 + 1] = hans.charCodeAt(i) >> 8; }
  const ascii = 'plain ascii text with no bom at all. '.repeat(50);
  const le2 = new Uint8Array(ascii.length * 2); for (let i = 0; i < ascii.length; i++) le2[i * 2] = ascii.charCodeAt(i);
  assert.equal(detectTxtEncoding(le2).encoding, 'utf-16le');
});

test('normalisation: per-line trim incl. full-width spaces, CRLF, blank runs collapsed; hard-wrapped English is detected', () => {
  assert.equal(normalizeTxt('﻿　　第一章\r\n\r\n\r\n　　正文 \r\n\r\n'), '第一章\n\n正文');
  const wrapped = Array.from({ length: 60 }, (_, i) => (i % 3 ? 'continues the sentence with more words here and' : 'The start of a line that is wrapped at a width of').padEnd(64, ' x')).join('\n');
  assert.equal(detectTxtWrap(wrapped), 'reflow');
  assert.equal(detectTxtWrap(normalizeTxt(body(1, 60))), 'line');
});

test('one novel in EPUB and TXT gives the same chapter count, titles and comparable projection lengths', async () => {
  const paras = i => Array.from({ length: 6 }, (_, k) => filler(i * 7 + k, 120));
  const txt = Array.from({ length: 18 }, (_, i) => [`第${CN[i]}章——占位标题${i + 1}`, '', ...paras(i).flatMap(p => [p, ''])].join('\r\n')).join('\r\n');
  const analysis = analyzeTxtBuffer(new TextEncoder().encode(txt));
  const epub = await parseFixture(await buildEpub({
    files: { 'OEBPS/t.html': xhtml(Array.from({ length: 18 }, (_, i) => `<p>第${CN[i]}章——占位标题${i + 1}</p>${paras(i).map(p => `<p>${p}</p>`).join('')}`).join(''), { title: '' }) },
    manifest: [{ id: 't', href: 't.html', type: 'application/xhtml+xml' }], spine: [{ idref: 't' }],
    ncx: ncxOf([{ label: 't', src: 't.html' }]),
  }));
  assert.equal(analysis.units.length, 18);
  assert.equal(epub.toc.length, 18);
  assert.deepEqual(epub.toc.map(n => n.label), titlesOf(analysis));
  const a = analysis.projection.length, b = epub.chapters.reduce((s, c) => s + c.content.length, 0);
  assert.ok(Math.abs(a - b) / a < 0.1, `${a} vs ${b}`);   // 差的只是 TXT 段间的空行
});
