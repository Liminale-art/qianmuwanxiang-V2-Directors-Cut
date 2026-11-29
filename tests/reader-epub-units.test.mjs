// 新导入的 EPUB 单元与目录（方案 2.5、4.2；第 12 节真书结构用中性夹具复现）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEpub, parseFixture, xhtml, ncxOf, navOf, pngOf, svgOf, filler } from './helpers/epub-fixture.mjs';
import { tocDisplayRows } from '../features/reader/qianmu-reader-units.js';
import { createProjection } from '../features/reader/qianmu-reader-model.js';

const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八'];
const item = (id, href, type = 'application/xhtml+xml', props) => ({ id, href, type, props });
const flatLabels = nodes => nodes.flatMap(n => [n.label, ...flatLabels(n.children)]);

function assertPartition(parsed) {
  // 单元首尾相接；投影就是 chapters 依次排开
  let start = 0;
  parsed.units.forEach((u, i) => { assert.equal(u.start, start, `unit ${i} start`); assert.equal(u.length, parsed.chapters[i].content.length); start += u.length; });
  assert.equal(createProjection(parsed.chapters).total, start);
}

test('§12 case 1: a TOC of file names is invalid; chapters come from title rules over plain <p> blocks', async () => {
  const chapter = i => `<p>第${CN[i]}章——占位标题${i + 1}</p>` + Array.from({ length: 6 }, (_, k) => `<p>${filler(i * 7 + k, 120)}</p>`).join('');
  const big = Array.from({ length: 16 }, (_, i) => chapter(i)).join('');
  const tail = Array.from({ length: 4 }, (_, k) => `<p>${filler(k, 100)}</p>`).join('') + chapter(16) + chapter(17);
  const buffer = await buildEpub({
    files: {
      'OEBPS/cover1.html': xhtml('<img src="Image00000.png" style="width:100%;height:100%;"/>', { title: 'Cover' }),
      'OEBPS/text00000.html': xhtml(big, { title: '' }),
      'OEBPS/text00001.html': xhtml(tail, { title: '' }),
      'OEBPS/Image00000.png': pngOf(600, 800),
    },
    manifest: [item('id_1', 'cover1.html'), item('id_2', 'text00000.html'), item('id_3', 'text00001.html'), item('cover-image', 'Image00000.png', 'image/png')],
    spine: [{ idref: 'id_1' }, { idref: 'id_2' }, { idref: 'id_3' }],
    ncx: ncxOf([{ label: 'cover1', src: 'cover1.html' }, { label: 'text00000', src: 'text00000.html' }, { label: 'text00001', src: 'text00001.html' }]),
    metadata: '<meta name="cover" content="cover-image"/>',
    guide: '<reference type="cover" title="Cover" href="cover1.html"/>',
  });
  const parsed = await parseFixture(buffer);
  assert.equal(parsed.kind, 'book');
  assert.equal(parsed.tocSource, 'rule');
  assert.equal(parsed.toc.length, 18);
  assert.equal(parsed.toc[0].label, '第一章——占位标题1');
  assert.equal(parsed.toc[17].label, '第十八章——占位标题18');
  assert.deepEqual(parsed.units.map(u => u.kind), ['cover', ...Array(18).fill('toc')]);
  // 第十六章跨两个文件：续到第二个文件的头四段
  const u16 = parsed.units[16];
  assert.equal(u16.parts.length, 2);
  assert.deepEqual(u16.parts[1], { doc: 2, from: 0, to: 4 });
  // 标题行计入投影，在单元第一行
  assert.ok(parsed.chapters[1].content.startsWith('第一章——占位标题1\n'));
  assert.equal(parsed.toc.every(n => n.off === 0), true);
  assert.ok(parsed.warnings.some(w => /目录/.test(w)));
  assertPartition(parsed);
});

test('§12 case 2/3: image noterefs are notes, the same class on a glyph image is not; inline glyphs stay inline and count no chars', async () => {
  const body = `<div class="calibre3">
    <aside epub:type="footnote" id="footnote-1-1"><ol class="duokan-footnote-content"><li class="duokan-footnote-item">注文占位甲。</li></ol></aside>
    <p class="c7"><span>正文开头<sup class="c31"><a epub:type="noteref" href="#footnote-1-1"> <img src="../images/note.png" alt="注文占位甲。" zy-footnote="注文占位甲。" class="epub-footnote"/></a></sup>。接着是正文。</span></p>
    <p class="c7">一整横（ <img src="../images/g0.svg" alt="" class="c16"/>）为占位，断开的横（ <img src="../images/g1.svg" alt="" class="c17"/>）为占位。</p>
    <p class="c7">字形看这里 <img src="../images/g2.svg" alt="" class="epub-footnote"/>，就像占位。</p>
    <p class="c7"><img src="../images/fig.png" alt="远山占位" class="c1"/></p>
  </div>`;
  const css = '.c16 { height: auto; width: 10px; } .c17 { height:auto; width:13px } .epub-footnote { height: auto; width: 11px; } .c31 { font-size: 0.75em; vertical-align: super; position: fixed; z-index: 9; }';
  const buffer = await buildEpub({
    opfDir: '',
    files: {
      'EPUB/xhtml/chapter1.xhtml': xhtml(body, { head: '<link rel="stylesheet" type="text/css" href="../../stylesheet.css"/>' }),
      'stylesheet.css': css,
      'EPUB/images/note.png': pngOf(24, 24), 'EPUB/images/fig.png': pngOf(900, 600),
      'EPUB/images/g0.svg': svgOf(65, 87), 'EPUB/images/g1.svg': svgOf(70, 87), 'EPUB/images/g2.svg': svgOf(75, 126),
    },
    manifest: [item('chapter1.xhtml', 'EPUB/xhtml/chapter1.xhtml')],
    spine: [{ idref: 'chapter1.xhtml' }],
    ncx: ncxOf([{ label: '前言 占位', src: 'EPUB/xhtml/chapter1.xhtml' }]),
  });
  const parsed = await parseFixture(buffer);
  assert.equal(parsed.footnotes.count, 1);
  const note = Object.values(parsed.footnotes.notes)[0];
  assert.equal(note.kind, 'footnote');
  assert.equal(note.hidden, true);
  assert.match(note.html, /注文占位甲。/);
  const text = parsed.chapters[0].content;
  // 被引用的脚注体与注号都不进投影；行内字形图不计字；独立的图计〔图：alt〕
  assert.equal(text, '正文开头。接着是正文。\n一整横（ ）为占位，断开的横（ ）为占位。\n字形看这里 ，就像占位。\n〔图：远山占位〕');
  assert.deepEqual(parsed.units[0].figs, [parsed.images.find(i => /fig\.png$/.test(i.href)).n]);
  // 字形图的尺寸样式留在书的 CSS 里（S3 用）；fixed／z-index 去掉
  const sheet = parsed.css.map(c => c.text).join('');
  assert.match(sheet, /\.c16\{height:auto;width:10px\}/);
  assert.match(sheet, /\.epub-footnote\{height:auto;width:11px\}/);
  assert.doesNotMatch(sheet, /fixed|z-index/);
  // 图的自然尺寸来自文件头（SVG 的 pt 换成像素）；SVG 存成 PNG，尺寸仍记自然尺寸
  const g0 = parsed.images.find(i => /g0\.svg$/.test(i.href));
  assert.deepEqual([g0.w, g0.h], [87, 116]);
  assert.equal(g0.blob.type, 'image/png');
  assert.deepEqual(parsed.images.find(i => /fig\.png$/.test(i.href)).w, 900);
  assertPartition(parsed);
});

test('§12 case 4/5: untitled extras never use <title>; a calibre-style flat NCX with one file per chapter and a titlepage', async () => {
  const docs = {
    'OEBPS/titlepage.xhtml': xhtml('<div><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" height="100%" viewBox="0 0 10 10"><image width="10" height="10" xlink:href="cover.png"/></svg></div>', { title: 'Cover' }),
    'OEBPS/c0.xhtml': xhtml(`<p>${filler(1, 80)}</p>`, { title: '占位书名' }),
    'OEBPS/c1.xhtml': xhtml(`<h2>第一篇</h2><p>${filler(2, 200)}</p>`, { title: '占位书名' }),
    'OEBPS/c1b.xhtml': xhtml(`<p>${filler(3, 200)}</p>`, { title: '未知' }),
    'OEBPS/c2.xhtml': xhtml(`<h2>第二篇</h2><p>${filler(4, 200)}</p>`, { title: '未知' }),
    'OEBPS/extra.xhtml': xhtml(`<h3>附带的一页</h3><p>${filler(5, 50)}</p>`, { title: '未知' }),
    'OEBPS/cover.png': pngOf(1200, 1600),
  };
  const buffer = await buildEpub({
    files: docs,
    manifest: [item('titlepage', 'titlepage.xhtml'), item('c0', 'c0.xhtml'), item('c1', 'c1.xhtml'), item('c1b', 'c1b.xhtml'), item('c2', 'c2.xhtml'), item('extra', 'extra.xhtml'), item('cover', 'cover.png', 'image/png')],
    spine: [{ idref: 'titlepage' }, { idref: 'c0' }, { idref: 'c1' }, { idref: 'c1b' }, { idref: 'c2' }, { idref: 'extra' }],
    ncx: ncxOf([{ label: '第一篇', src: 'c1.xhtml' }, { label: '第二篇', src: 'c2.xhtml' }]),
    metadata: '<meta name="cover" content="cover"/>',
    guide: '<reference type="cover" title="Cover" href="titlepage.xhtml"/>',
  });
  const parsed = await parseFixture(buffer);
  assert.equal(parsed.tocSource, 'ncx');
  assert.deepEqual(parsed.units.map(u => [u.kind, u.title]), [['cover', '封面'], ['front', '扉页'], ['toc', '第一篇'], ['toc', '第二篇'], ['untoc', '附带的一页']]);
  assert.ok(parsed.units.every(u => u.title !== '未知' && u.title !== '占位书名'));
  // 续篇（没有目录项、开头不是标题）并进上一单元
  assert.equal(parsed.units[2].parts.length, 2);
  assert.ok(parsed.cover);
  const rows = tocDisplayRows(parsed);
  assert.deepEqual(rows.map(r => [r.label, r.untoc]), [['封面', true], ['扉页', true], ['第一篇', false], ['第二篇', false], ['附带的一页', true]]);
  assertPartition(parsed);
});

test('nav tree keeps levels; %20 paths resolve; linear=no is not a unit; landmarks map to units', async () => {
  const buffer = await buildEpub({
    files: {
      'OEBPS/Text/part one.xhtml': xhtml(`<h1 id="p1">第一部</h1><p>${filler(1, 100)}</p><h2 id="s1">第一节</h2><p>${filler(2, 100)}</p><h2 id="s2">第二节</h2><p>${filler(3, 100)}</p>`),
      'OEBPS/Text/notes.xhtml': xhtml(`<p id="n1">附注占位。</p>`),
      'OEBPS/Text/b.xhtml': xhtml(`<h1>第二部</h1><p>${filler(4, 100)}</p>`),
    },
    manifest: [item('a', 'Text/part%20one.xhtml'), item('n', 'Text/notes.xhtml'), item('b', 'Text/b.xhtml')],
    spine: [{ idref: 'a' }, { idref: 'n', linear: false }, { idref: 'b' }],
    nav: navOf([{ label: '第一部', href: 'Text/part%20one.xhtml', children: [{ label: '第一节', href: 'Text/part%20one.xhtml#s1' }, { label: '第二节', href: 'Text/part%20one.xhtml#s2' }] }, { label: '第二部', href: 'Text/b.xhtml' }],
      [{ type: 'bodymatter', label: '正文', href: 'Text/part%20one.xhtml' }]),
  });
  const parsed = await parseFixture(buffer);
  assert.equal(parsed.tocSource, 'nav');
  assert.deepEqual(flatLabels(parsed.toc), ['第一部', '第一节', '第二节', '第二部']);
  assert.equal(parsed.toc[0].children.length, 2);
  assert.equal(parsed.units.length, 2);                         // linear=no 的附注不成单元
  assert.equal(parsed.spine.find(s => s.linear === false).doc, 1);
  // 更深层的小节只进目录、不拆；off 是锚点在单元投影里的起点
  const unit0 = parsed.chapters[0].content;
  assert.equal(unit0.slice(parsed.toc[0].children[0].off).split('\n')[0], '第一节');
  assert.equal(unit0.slice(parsed.toc[0].children[1].off).split('\n')[0], '第二节');
  assert.deepEqual(parsed.landmarks, [{ type: 'bodymatter', label: '正文', unit: 0, off: 0 }]);
  assertPartition(parsed);
});

test('two same-level TOC entries in one file split it at their anchors; a missing anchor only affects that file', async () => {
  const buffer = await buildEpub({
    files: {
      'OEBPS/a.xhtml': xhtml(`<p>${filler(1, 60)}</p><h2 id="c1">第一章</h2><p>${filler(2, 100)}</p><h2 id="c2">第二章</h2><p>${filler(3, 100)}</p>`),
      'OEBPS/b.xhtml': xhtml(`<h2 id="c3">第三章</h2><p>${filler(4, 100)}</p><h2 id="c4">第四章</h2><p>${filler(5, 100)}</p>`),
    },
    manifest: [item('a', 'a.xhtml'), item('b', 'b.xhtml')],
    spine: [{ idref: 'a' }, { idref: 'b' }],
    ncx: ncxOf([{ label: '第一章', src: 'a.xhtml#c1' }, { label: '第二章', src: 'a.xhtml#c2' }, { label: '第三章', src: 'b.xhtml#c3' }, { label: '第四章', src: 'b.xhtml#missing' }]),
  });
  const parsed = await parseFixture(buffer);
  assert.deepEqual(parsed.units.map(u => u.title), ['第一章', '第二章', '第三章']);
  assert.deepEqual(parsed.units[0].parts, [{ doc: 0, from: 0, to: 3 }]);   // 开头那段并进第一章
  assert.deepEqual(parsed.units[1].parts, [{ doc: 0, from: 3, to: 5 }]);
  assert.equal(parsed.toc[3].broken, true);
  assert.equal(parsed.toc[3].unit, 2);
  assert.equal(parsed.toc[3].off, 0);
  assert.ok(!parsed.toc[2].broken);
  assertPartition(parsed);
});

test('an untitled copyright page before the first TOC entry is front matter, not a mis-split chapter', async () => {
  const buffer = await buildEpub({
    files: {
      'OEBPS/copy.xhtml': xhtml('<p>占位出版社</p><p>版次占位</p>', { title: '占位书名' }),
      'OEBPS/pre.xhtml': xhtml(`<p>${filler(1, 300)}</p>`, { title: '占位书名' }),
      'OEBPS/c1.xhtml': xhtml(`<h1>第一章</h1><p>${filler(2, 300)}</p>`),
    },
    manifest: [item('copy', 'copy.xhtml'), item('pre', 'pre.xhtml'), item('c1', 'c1.xhtml')],
    spine: [{ idref: 'copy' }, { idref: 'pre' }, { idref: 'c1' }],
    ncx: ncxOf([{ label: '第一章', src: 'c1.xhtml' }]),
    guide: '<reference type="copyright-page" title="x" href="copy.xhtml"/>',
  });
  const parsed = await parseFixture(buffer);
  assert.deepEqual(parsed.units.map(u => [u.kind, u.title]), [['front', '版权页'], ['front', '扉页'], ['toc', '第一章']]);
});

test('no TOC at all: a tree is generated from h1–h3', async () => {
  const buffer = await buildEpub({
    files: {
      'OEBPS/a.xhtml': xhtml(`<h1>上卷</h1><h2>第一回</h2><p>${filler(1, 100)}</p><h2>第二回</h2><p>${filler(2, 100)}</p>`),
      'OEBPS/b.xhtml': xhtml(`<h1>下卷</h1><p>${filler(3, 100)}</p>`),
    },
    manifest: [item('a', 'a.xhtml'), item('b', 'b.xhtml')],
    spine: [{ idref: 'a' }, { idref: 'b' }],
  });
  const parsed = await parseFixture(buffer);
  assert.equal(parsed.tocSource, 'headings');
  assert.deepEqual(flatLabels(parsed.toc), ['上卷', '第一回', '第二回', '下卷']);
  assert.equal(parsed.toc[0].children.length, 2);
  assert.deepEqual(parsed.units.map(u => u.title), ['上卷', '下卷']);
});

test('an image-only EPUB is handed to the comic path', async () => {
  const pages = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`OEBPS/p${i}.xhtml`, xhtml(`<div><img src="p${i}.png" alt=""/></div>`)]));
  const pngs = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`OEBPS/p${i}.png`, pngOf(800, 1200)]));
  const buffer = await buildEpub({
    files: { ...pages, ...pngs },
    manifest: Array.from({ length: 5 }, (_, i) => item(`p${i}`, `p${i}.xhtml`)),
    spine: Array.from({ length: 5 }, (_, i) => ({ idref: `p${i}` })),
  });
  assert.deepEqual(await parseFixture(buffer), { kind: 'comic' });
});

test('DRM-encrypted content is refused; IDPF font obfuscation is undone', async () => {
  const font = new Uint8Array(2000).map((_, i) => i % 251);
  const buffer = await buildEpub({
    files: {
      'OEBPS/a.xhtml': xhtml('<p>正文占位。</p>', { head: '<style>@font-face{font-family:"BookFace";src:url(f.ttf)}p{font-family:"BookFace",serif}</style>' }),
      'OEBPS/f.ttf': font,
      'META-INF/encryption.xml': '<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/f.ttf"/></enc:CipherData></enc:EncryptedData></encryption>',
    },
    manifest: [item('a', 'a.xhtml'), item('f', 'f.ttf', 'font/ttf')],
    spine: [{ idref: 'a' }],
  });
  const parsed = await parseFixture(buffer, { fontPrefix: 'qmf-test' });
  assert.equal(parsed.fonts.length, 1);
  assert.equal(parsed.fonts[0].family, 'qmf-test-f1');
  assert.notDeepEqual(parsed.fonts[0].bytes.subarray(0, 16), font.subarray(0, 16));     // 前 1040 字节异或过
  assert.deepEqual(parsed.fonts[0].bytes.subarray(1040), font.subarray(1040));
  assert.match(parsed.css[0].text, /font-family:"qmf-test-f1",serif/);
  const drm = await buildEpub({
    files: { 'OEBPS/a.xhtml': xhtml('<p>x</p>'), 'META-INF/encryption.xml': '<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/a.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>' },
    manifest: [item('a', 'a.xhtml')], spine: [{ idref: 'a' }],
  });
  await assert.rejects(parseFixture(drm), /EPUB_DRM/);
});

test('the old parser reproduces the §12 TOC bugs on the same structures (baseline for the new rules)', async () => {
  const { parseEpub } = await import('../qianmu-reader.js');
  const chapter = i => `<p>第${CN[i]}章——占位标题${i + 1}</p><p>${filler(i, 700)}</p>`;
  const fileNames = await buildEpub({
    files: { 'OEBPS/cover1.html': xhtml('<img src="c.png"/>', { title: 'Cover' }), 'OEBPS/text00000.html': xhtml(Array.from({ length: 3 }, (_, i) => chapter(i)).join(''), { title: '' }), 'OEBPS/text00001.html': xhtml(chapter(3), { title: '' }), 'OEBPS/c.png': pngOf(10, 10) },
    manifest: [item('id_1', 'cover1.html'), item('id_2', 'text00000.html'), item('id_3', 'text00001.html'), item('c', 'c.png', 'image/png')],
    spine: [{ idref: 'id_1' }, { idref: 'id_2' }, { idref: 'id_3' }],
    ncx: ncxOf([{ label: 'cover1', src: 'cover1.html' }, { label: 'text00000', src: 'text00000.html' }, { label: 'text00001', src: 'text00001.html' }]),
  });
  const old = await parseEpub(fileNames);
  assert.ok(old.chapters.some(c => c.title === 'text00000'));          // 旧：章名是文件名、四章挤成两章
  const fresh = await parseFixture(fileNames);
  assert.deepEqual(fresh.toc.map(n => n.label), [0, 1, 2, 3].map(i => `第${CN[i]}章——占位标题${i + 1}`));
  const untitled = await buildEpub({
    files: { 'OEBPS/a.xhtml': xhtml(`<h2>第一篇</h2><p>${filler(1, 100)}</p>`), 'OEBPS/x.xhtml': xhtml(`<p>${filler(2, 100)}</p>`, { title: '未知' }), 'OEBPS/b.xhtml': xhtml(`<h2>第二篇</h2><p>${filler(3, 100)}</p>`) },
    manifest: [item('a', 'a.xhtml'), item('x', 'x.xhtml'), item('b', 'b.xhtml')],
    spine: [{ idref: 'a' }, { idref: 'x' }, { idref: 'b' }],
    ncx: ncxOf([{ label: '第一篇', src: 'a.xhtml' }, { label: '第二篇', src: 'b.xhtml' }]),
  });
  assert.ok((await parseEpub(untitled)).chapters.some(c => c.title === '未知'));   // 旧：拿 <title> 当章名
  assert.ok((await parseFixture(untitled)).units.every(u => u.title !== '未知'));
});
