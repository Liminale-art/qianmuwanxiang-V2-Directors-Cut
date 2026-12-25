// 阅读视图影子根里的三层样式（方案 5.7）：qm-base、qm-book、qm-user。改字号、行距只换 qm-user 这一张表。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readerTypography, typographyCss, baseCss, highlightGroup, highlightCss, highlightPaint } from '../features/reader/qianmu-reader-typography.js';
import { sanitizeBookCss } from '../features/reader/qianmu-reader-css.js';

test('the resolved typography takes the reader settings, clamped, with the old defaults', () => {
  const plain = { letterSpacing: 0, indent: 'book', headAlign: 'book', headSize: 'book', bodyFont: '', quoteFont: '', headFont: '', head: '', css: '', plate: '' };
  assert.deepEqual(readerTypography({}, {}), { fontSize: 19, lineHeight: 1.9, paraSpacing: 1, justify: false, styled: false, comic: false, ...plain });
  assert.deepEqual(readerTypography({ fontSizePx: 26, lineHeight: 2.3, paraSpacing: 1.6, justify: true }, { styled: true }),
    { fontSize: 26, lineHeight: 2.3, paraSpacing: 1.6, justify: true, styled: true, comic: false, ...plain });
  const wild = readerTypography({ fontSizePx: '999;}*{color:red', lineHeight: -4, paraSpacing: 'x' }, { comic: 1 });
  assert.deepEqual([wild.fontSize, wild.lineHeight, wild.paraSpacing, wild.comic], [19, 1, 1, true], 'non-numbers fall back, numbers are clamped');
});

test('old books and TXT get every item from the user, exactly as the old reading page did', () => {
  const css = typographyCss(readerTypography({ fontSizePx: 21, lineHeight: 2, paraSpacing: 0.6, justify: true }, { styled: false }));
  assert.match(css, /^@layer qm-user\{/);
  assert.match(css, /\.qm-book-root\{--qm-fs:21px;--qm-lh:2;--qm-para:0\.6em;\}/);
  assert.match(css, /\.qm-legacy p\{margin:0 0 var\(--qm-para\);text-indent:2em;line-height:var\(--qm-lh\);text-align:justify;\}/);
  assert.doesNotMatch(css, /\.qm-body/, 'no book styles to override');
  assert.match(typographyCss(readerTypography({}, {})), /text-align:left/);
});

test('books with their own styles: user values reach body paragraphs only; headings, quotes, poems and tables keep the book', () => {
  const css = typographyCss(readerTypography({ fontSizePx: 18, lineHeight: 1.7, paraSpacing: 0.8 }, { styled: true }));
  assert.match(css, /\.qm-body\{font-size:var\(--qm-fs\);\}/);
  assert.match(css, /\.qm-body :where\(p, li, dd\):not\(:where\(\.qm-head\)\):not\(:where\(h1, h2, h3, h4, h5, h6, blockquote, pre, table, figure, \.qm-center\) \*\)\{line-height:var\(--qm-lh\);margin-block:0 var\(--qm-para\);\}/);
  const book = css.slice(css.indexOf('.qm-body{'));
  assert.doesNotMatch(book, /text-indent/, 'indentation follows the book');
  assert.doesNotMatch(book, /text-align/, 'alignment follows the book unless justify is on');
  const justified = typographyCss(readerTypography({ justify: true }, { styled: true }));
  assert.match(justified, /:not\(\.qm-al\)\{text-align:justify;text-justify:inter-character;\}/, 'centred and right-aligned paragraphs are left alone');
  assert.match(css, /\.qm-html,\.qm-body,\.qm-body :where\(\*\)\{color:inherit !important;\}/, 'theme ink beats book colours, also inline ones');
  assert.match(css, /\.qm-html,\.qm-body\{background:transparent !important;\}/, 'a page-wide book background does not cover the paper');
  assert.equal((css.match(/!important/g) || []).length, 2, 'only colour and page background are forced');
  assert.match(css, /\.qm-legacy p\{/, 'units that fell back to the projection still look like old books');
});

test('layer order is declared once in the base sheet; the base styles images, notes and old books', () => {
  const css = baseCss();
  assert.ok(css.startsWith('@layer qm-base, qm-book, qm-user;'));
  assert.match(css, /\.qm-book-root\{all:initial;display:block;position:relative;color:inherit;font-family:inherit;font-size:var\(--qm-fs\)/, 'host styles do not leak in, except the inherited ink and reading font');
  assert.match(css, /\[data-qm-note\],\[hidden\]\{display:none !important;\}/, 'referenced note bodies stay hidden until the S5 popup');
  assert.match(css, /img\.qm-sized\{contain:size;contain-intrinsic-size:var\(--qm-w\) var\(--qm-h\);aspect-ratio:var\(--qm-ar\);height:auto;\}/, 'natural sizes are reserved before an image loads');
  assert.match(css, /img\.qm-glyph\{height:1em;width:auto;vertical-align:-0\.12em;\}/, 'an inline glyph image is one character high unless the book sizes it');
  assert.doesNotMatch(css, /qm-comic/, 'comics have their own view (-comic-view.js)');
  assert.match(css, /\.qm-q\{font-family:var\(--qm-quote-ff,inherit\)/, 'the quote font of the font library is carried in by variables');
  assert.match(css, /\.qm-unit\{isolation:isolate;\}/, 'the picture layer stays inside its own unit');
  assert.doesNotMatch(css.replace('.qm-pic-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:-1;', ''), /url\(|@import|position:fixed|z-index/, 'only the highlight picture layer goes below the text');
});

test('highlights are grouped by style and colour; the paint is the same for ::highlight() and the fallback boxes', () => {
  assert.deepEqual(highlightGroup({ hlStyle: 'wavy', color: '#D8A657' }), { style: 'wavy', color: '#d8a657', key: 'wavy-d8a657' });
  assert.deepEqual(highlightGroup({ hlStyle: 'bad"}', color: 'red;}' }), { style: 'mark', color: '#d8a657', key: 'mark-d8a657' }, 'unknown style and colour fall back');
  assert.equal(highlightGroup({ pick: 0 }).key, 'pick');
  const css = highlightCss([{ name: 'qm-hl-1-mark-d8a657', group: highlightGroup({ hlStyle: 'mark', color: '#d8a657' }) }, { name: 'qm-hl-1-underline-123', group: highlightGroup({ hlStyle: 'underline', color: '#123' }) }]);
  assert.match(css, /::highlight\(qm-hl-1-mark-d8a657\)\{background-color:color-mix\(in srgb, #d8a657 32%, transparent\);\}/);
  assert.match(css, /::highlight\(qm-hl-1-underline-123\)\{text-decoration:underline solid #123;text-underline-offset:3px;\}/);
  assert.equal(highlightPaint(highlightGroup({ pick: 1 })).decoration, 'underline dashed var(--sd-muted,#888)');
});

test('at render time a book font-family without an embedded font falls back to the reading font', () => {
  const css = 'p{font-family:serif;text-indent:2em}h1{font-family:"Book Face",serif}.x{font-family:"qmf-abcd1234-f1",serif}';
  const out = sanitizeBookCss(css, { embeddedFontsOnly: true });
  assert.match(out, /p\{text-indent:2em\}/);
  assert.doesNotMatch(out, /h1\{/, 'a rule left with nothing is dropped');
  assert.match(out, /\.x\{font-family:"qmf-abcd1234-f1",serif\}/);
  assert.match(sanitizeBookCss(css), /p\{font-family:serif;text-indent:2em\}/, 'import keeps the book CSS as it was');
});

test('R3 items: letter spacing, indent, heading align and size, reader fonts; nothing is emitted at their defaults', () => {
  const t = readerTypography({ letterSpacing: 0.05, indent: 3, headAlign: 'center', headSize: 1.5, bodyFont: 'kai', quoteFont: 'sans' }, { styled: true });
  assert.deepEqual([t.letterSpacing, t.indent, t.headAlign, t.headSize, t.bodyFont, t.quoteFont], [0.05, 3, 'center', 1.5, 'kai', 'sans']);
  const css = typographyCss(t);
  assert.match(css, /:not\(:where\(h1, h2, h3, h4, h5, h6, blockquote, pre, table, figure, \.qm-center\) \*\)\{letter-spacing:0\.05em;\}/, 'letter spacing on body paragraphs only');
  assert.match(css, /\.qm-book-root:not\(\.qm-measure\) \.qm-body [^{]+:not\(\.qm-al\)\{text-indent:3em;\}/, 'indent skips centred paragraphs and pauses while they are measured');
  assert.match(css, /\.qm-body :where\(h1, h2, h3, h4, h5, h6, \.qm-head\)\{text-align:center;\}/);
  assert.match(css, /\.qm-body :where\(h1, h2, \.qm-head\)\{font-size:calc\(var\(--qm-fs\) \* 1\.5\);\}\.qm-body :where\(h3, h4, h5, h6\)\{font-size:calc\(var\(--qm-fs\) \* 1\.2\);\}/);
  assert.match(css, /\.qm-book-root\{font-family:[^}]*KaiTi[^}]*\}\.qm-html,\.qm-body,\.qm-body :where\(\*\):not\(\.qm-q, \.qm-q \*\)\{font-family:inherit;\}/, 'a picked body font wins over the book’s own fonts; quotes keep theirs');
  assert.match(css, /\.qm-q\{font-family:[^}]*Microsoft YaHei[^}]*\}\.qm-q :where\(\*\)\{font-family:inherit;\}/);
  const lib = typographyCss(readerTypography({ bodyFont: 'lib-1' }, { styled: false }));
  assert.doesNotMatch(lib, /font-family/, 'a library font not yet registered writes nothing (the outer font shows meanwhile)');
  assert.equal((css.match(/!important/g) || []).length, 2);
  const plain = typographyCss(readerTypography({}, { styled: true }));
  assert.doesNotMatch(plain.slice(plain.indexOf('.qm-body{')), /letter-spacing|text-indent|font-family|:where\(h1, h2, \.qm-head\)\{/);
  // 旧书与 TXT：缩进跟随书＝两字；标题一项落在 .qm-title 上
  const legacy = typographyCss(readerTypography({ indent: 0, letterSpacing: 0.1, headAlign: 'start', headSize: 1.2 }, {}));
  assert.match(legacy, /\.qm-legacy p\{margin:0 0 var\(--qm-para\);text-indent:0em;line-height:var\(--qm-lh\);text-align:left;letter-spacing:0\.1em;\}/);
  assert.match(legacy, /\.qm-legacy :is\(\.qm-title,\.qm-head\)\{text-align:start;text-indent:0;font-size:calc\(var\(--qm-fs\) \* 1\.2\);\}/);
  const wild = readerTypography({ indent: 'x;}', headAlign: 'left}', headSize: '9', letterSpacing: '1;' }, {});
  assert.deepEqual([wild.indent, wild.headAlign, wild.headSize, wild.letterSpacing], [2, 'book', 3, 0], 'non-values fall back, numbers are clamped');
});

test('the theme look reaches the user layer: the chapter-head style, and advanced css through the same cleaning as book css', () => {
  const look = { head: 'side', css: '@import "//x/a.css"; .qm-hl-layer{display:none} blockquote{color:#123456;background:url(https://x/y.png)} p{position:fixed}' };
  for (const styled of [true, false]) {
    const css = typographyCss(readerTypography({}, { styled, look }));
    assert.match(css, /qm-title[^}]*\{padding-inline-start/);
    assert.match(css, /blockquote\{[^}]*color:#123456/);
    assert.doesNotMatch(css, /@import|https:|qm-hl-layer|fixed/);
    assert.equal(css.split('{').length, css.split('}').length);
  }
});
