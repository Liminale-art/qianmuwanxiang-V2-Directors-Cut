// 伴读阅读页的书籍正文跟字体库的「正文」「引用」走；其余排版归伴读自己。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fontScopeCss } from '../features/font/qianmu-font-runtime.js';

// S3：旧书与 TXT 由投影生成树（legacyUnitTree），划线不再包 <mark>，按偏移交给 Highlight API（rangeSegments 给出要画的片段）。
import { legacyUnitTree, rangeSegments } from '../features/reader/qianmu-reader-anchor.js';
import { serializeNode } from '../features/reader/qianmu-reader-tree.js';
const html = text => legacyUnitTree(text).nodes.map(serializeNode).join('');
const plain = markup => markup.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('quoted speech in the book text is wrapped for the quote font without changing a single character', () => {
    const text = '她说：“走吧。”然后停下。\n「等等」他喊，『别走』。\n没有引号的一段 <b>。\n"plain" and «guillemets» and ＂全角＂';
    const out = html(text);
    assert.equal(plain(out), text.replace(/\n/g, ''));
    assert.match(out, /<p>她说：<span class="qm-q">“走吧。”<\/span>然后停下。<\/p>/);
    assert.match(out, /<p><span class="qm-q">「等等」<\/span>他喊，<span class="qm-q">『别走』<\/span>。<\/p>/);
    assert.match(out, /<p>没有引号的一段 &lt;b&gt;。<\/p>/, 'no quotes: untouched, still escaped');
    assert.match(out, /<span class="qm-q">"plain"<\/span> and <span class="qm-q">«guillemets»<\/span> and <span class="qm-q">＂全角＂<\/span>/);
    assert.equal(html('他说：“没说完'), '<p>他说：“没说完</p>', 'an unclosed quote is left alone');
    const { map } = legacyUnitTree(text);
    map.nodes.forEach((node, i) => assert.equal(node.data, text.slice(map.starts[i], map.starts[i] + node.data.length), 'every text node sits at its projection offset'));
});

test('one line is one paragraph even when the chapter has a blank line somewhere', () => {
    const text = '第一行。\n第二行。\n\n第三行。\n　　第四行有缩进。';
    const { nodes, map } = legacyUnitTree(text);
    assert.deepEqual(nodes.map(n => plain(serializeNode(n))), ['第一行。', '第二行。', '第三行。', '第四行有缩进。'], 'each line its own paragraph, the blank line only separates');
    assert.deepEqual(map.starts, [0, 5, 11, 18], 'each paragraph starts where its line starts (leading full-width spaces stay in the projection only)');
    const fig = legacyUnitTree('图前\n⟦img:3⟧\n图后');
    assert.match(fig.nodes.map(serializeNode).join(''), /<p>图前<\/p><figure class="qm-fig"><img data-qm-img="3" alt=""\/><\/figure><p>图后<\/p>/);
    assert.deepEqual(fig.map.atoms.map(a => [a.start, a.length]), [[3, 7]], 'the placeholder maps to the picture as a whole');
    assert.match(html('旧标题之后'), /^<p>/, 'no title unless one is asked for');
    assert.match(legacyUnitTree('正文', { title: '第一章' }).nodes.map(serializeNode).join(''), /^<h2 class="qm-title" data-qm-ui="">第一章<\/h2><p>正文<\/p>$/, 'old books get an uncounted title');
});

test('a highlight lights only the occurrence it was made on, not every copy of the same words', () => {
    const text = '同一句话。\n中间一行。\n同一句话。';
    const second = text.lastIndexOf('同一句话');
    const { map } = legacyUnitTree(text);
    const parts = rangeSegments(map, second, second + 4);
    assert.equal(parts.length, 1, 'only one occurrence is painted');
    assert.equal(parts[0].node.data.slice(parts[0].start, parts[0].end), '同一句话');
    assert.equal(map.starts[map.nodes.indexOf(parts[0].node)], 12);
    // 跨段的一条划线：两段各画一截（段与段之间的换行只在投影里）
    const across = rangeSegments(map, 2, 8).map(p => p.node.data.slice(p.start, p.end));
    assert.deepEqual(across, ['句话。', '中间']);
});

test('the font library body and quote fonts reach the reader article; sizes and spacing are not touched', () => {
    const body = fontScopeCss('body', 'QianmuFont_61', { weight: '500', style: 'normal' }), quote = fontScopeCss('quote', 'QianmuFont_62', { weight: '400', style: 'italic' });
    assert.match(body, /\.sd-reader-article, \.sd-reader-article :is\(h2, p, mark, span\) \{ font-family:"QianmuFont_61"[^}]*!important; font-weight:500 !important; font-style:normal !important; \}/);
    assert.match(quote, /\.sd-reader-article \.sd-reader-q, \.sd-reader-article \.sd-reader-q \* \{ font-family:"QianmuFont_62"[^}]*!important; font-weight:400 !important; font-style:italic !important; \}/);
    for (const css of [body, quote]) {
        const reader = css.split('\n').filter(line => line.includes('.sd-reader-')).join('\n');
        assert.doesNotMatch(reader, /font-size|line-height|letter-spacing|margin|text-indent/, 'typography other than the face stays with the reader');
    }
    assert.equal(fontScopeCss('st', 'QianmuFont_63').includes('.sd-reader-article'), false, 'the interface font does not reach the book text');
});

test('a font from the library loads even though its registered name is about three times as long as its id', async () => {
    const { loadReaderFont, readerFontStack, isFontKey } = await import('../features/reader/qianmu-reader-fonts.js');
    const id = `f_${'0a1b2c3d'.repeat(4)}`, family = `qianmu-font-${[...id].map(ch => ch.charCodeAt(0).toString(16)).join('-')}`;
    assert.ok(family.length > 80);
    assert.equal(await loadReaderFont(id, { family: async () => family }), true);
    assert.ok(readerFontStack(id).startsWith(`"${family}",`));
    assert.equal(isFontKey('x'.repeat(81)), false);
    assert.equal(await loadReaderFont('f_bad', { family: async () => 'a"; } body {' }), false, '不像字体名的不收');
});
