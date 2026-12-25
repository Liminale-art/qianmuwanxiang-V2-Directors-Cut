// 阅读视图影子根里的样式（方案 5.7）：三层 @layer qm-base, qm-book, qm-user。
// qm-base 是千幕的底子（版心、图片规则、注号、旧书与漫画的样子）；qm-book 是书的 CSS（已净化）；qm-user 是用户覆盖，
// 改字号、行距只换 qm-user 这一张表。纯函数，只出 CSS 串，不碰 DOM、不读设置。

import { PAGE_NOTES_CSS } from './qianmu-reader-page-notes.js';
import { readerFontStack } from './qianmu-reader-fonts.js';
import { headStyleCss, headPlateCss } from './qianmu-reader-theme-look.js';
import { sanitizeBookCss } from './qianmu-reader-css.js';

const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

const HEAD_ALIGNS = new Set(['start', 'center']);
const pick = (v, ok, d) => (ok(v) ? v : d);
/**
 * 当前生效的排版值。R3 的设置面板先按「排版生效范围」算出用户值（resolveReaderType），再从这里过一遍。
 * book：{ styled, comic, look }，styled＝新书有自己的样式；look＝主题的外观（版头与正文样式进用户层）。
 * indent：'book'（跟随书；旧书与 TXT 是两字）或 0–4 字；headAlign：'book'｜start｜center；headSize：'book' 或正文字号的倍数。
 */
export function readerTypography(coread = {}, book = {}) {
  const indent = coread.indent, headSize = Number(coread.headSize);
  return {
    fontSize: clamp(coread.fontSizePx, 10, 40, 19),
    lineHeight: clamp(coread.lineHeight, 1, 3.2, 1.9),
    paraSpacing: clamp(coread.paraSpacing, 0, 4, 1),
    letterSpacing: clamp(coread.letterSpacing, -0.1, 0.5, 0),
    indent: indent === 'book' || indent === undefined || indent === null || indent === '' ? 'book' : clamp(indent, 0, 4, 2),
    justify: !!coread.justify,
    headAlign: pick(coread.headAlign, v => HEAD_ALIGNS.has(v), 'book'),
    headSize: coread.headSize !== 'book' && coread.headSize != null && Number.isFinite(headSize) ? clamp(headSize, 1, 3, 1.5) : 'book',
    bodyFont: typeof coread.bodyFont === 'string' ? coread.bodyFont : '',
    quoteFont: typeof coread.quoteFont === 'string' ? coread.quoteFont : '',
    headFont: typeof coread.headFont === 'string' ? coread.headFont : '',
    styled: !!book.styled,
    comic: !!book.comic,
    head: book.look?.head || '',
    css: book.look?.css || '',
    plate: headPlateCss(book.look),
  };
}

// .qm-head：书里没用标题标签、只写成一段的章名（书视图认出来的）。
// 正文段落：不在标题、引用、诗（pre）、表格、图注、居中块里的 p、li、dd。
const BODY_PARAS = ':where(p, li, dd):not(:where(.qm-head)):not(:where(h1, h2, h3, h4, h5, h6, blockquote, pre, table, figure, .qm-center) *)';
// 认居中、靠右的段落（.qm-al）时根节点临时带上 .qm-measure，两端对齐与缩进先不作用，量到的是书自己的对齐
const UNMEASURED = '.qm-book-root:not(.qm-measure)';
/** 要不要认出书里居中、靠右的段落（两端对齐、缩进都不作用在它们上面）。 */
export const needsAligned = t => !!t && (!!t.justify || t.indent !== 'book');

/**
 * 阅读页选了字体（用户 2026-12-02）：正文选了一款就用它，书里自带的字体也让开（引用照旧）；引用选了一款，引号里的字用它。
 * 跟随千幕（空）时不写：外层的字体（字体库或界面字体）照常传进来，书自带的字体照常用。字体库的字体还没注册好时也先不写。
 */
function fontCss(t) {
  const body = readerFontStack(t.bodyFont), quote = readerFontStack(t.quoteFont), head = readerFontStack(t.headFont);
  return (body ? `.qm-book-root{font-family:${body};}.qm-html,.qm-body,.qm-body :where(*):not(.qm-q, .qm-q *){font-family:inherit;}` : '')
    + (quote ? `.qm-q{font-family:${quote};}.qm-q :where(*){font-family:inherit;}` : '')
    + (head ? ['.qm-legacy :is(.qm-title,.qm-head)', '.qm-body :is(h1,h2,h3,h4,h5,h6,.qm-head)'].map(at => `${at}{font-family:${head};}${at} :where(*){font-family:inherit;}`).join('') : '');
}

// 主题的版头与正文样式。正文样式可能来自别人的主题文件，与书的样式过同一道净化：没有外链，够不着千幕自己的节点。
let cleaned = { from: '', css: '' };
function themeCss(t) {
  if (t.css && cleaned.from !== t.css) cleaned = { from: t.css, css: sanitizeBookCss(t.css) };
  return headStyleCss(t.head) + (t.plate || '') + (t.css ? cleaned.css : '');
}

/** 用户覆盖层（qm-user）。 */
export function typographyCss(t) {
  const fs = `${clamp(t.fontSize, 10, 40, 19)}px`, lh = String(clamp(t.lineHeight, 1, 3.2, 1.9)), para = `${clamp(t.paraSpacing, 0, 4, 1)}em`;
  const ls = clamp(t.letterSpacing, -0.1, 0.5, 0), indent = t.indent === undefined || t.indent === 'book' ? 'book' : clamp(t.indent, 0, 4, 2);
  const headAlign = HEAD_ALIGNS.has(t.headAlign) ? t.headAlign : '', headSize = typeof t.headSize === 'number' ? clamp(t.headSize, 1, 3, 1.5) : 0;
  const vars = `.qm-book-root{--qm-fs:${fs};--qm-lh:${lh};--qm-para:${para};}`;
  // 旧书、TXT 与新书里排不出原样的单元（.qm-legacy）：没有书的样式，每一项直接用用户值（与从前的阅读页相同）
  const legacy = `.qm-legacy p{margin:0 0 var(--qm-para);text-indent:${indent === 'book' ? 2 : indent}em;line-height:var(--qm-lh);text-align:${t.justify ? 'justify' : 'left'};${ls ? `letter-spacing:${ls}em;` : ''}}`
    + (headAlign || headSize ? `.qm-legacy :is(.qm-title,.qm-head){${headAlign ? `text-align:${headAlign};text-indent:0;` : ''}${headSize ? `font-size:calc(var(--qm-fs) * ${headSize});` : ''}}` : '');
  if (!t.styled) return `@layer qm-user{${vars}${legacy}${fontCss(t)}${themeCss(t)}}`;
  return `@layer qm-user{${vars}${legacy}`
    + '.qm-body{font-size:var(--qm-fs);}'
    + `.qm-body ${BODY_PARAS}{line-height:var(--qm-lh);margin-block:0 var(--qm-para);}`
    + (ls ? `.qm-body ${BODY_PARAS}{letter-spacing:${ls}em;}` : '')
    + (t.justify ? `${UNMEASURED} .qm-body ${BODY_PARAS}:not(.qm-al){text-align:justify;text-justify:inter-character;}` : '')
    + (indent !== 'book' ? `${UNMEASURED} .qm-body ${BODY_PARAS}:not(.qm-al){text-indent:${indent}em;}` : '')
    + (headAlign ? `.qm-body :where(h1, h2, h3, h4, h5, h6, .qm-head){text-align:${headAlign};}.qm-body .qm-head{text-indent:0;}` : '')
    + (headSize ? `.qm-body :where(h1, h2, .qm-head){font-size:calc(var(--qm-fs) * ${headSize});}.qm-body :where(h3, h4, h5, h6){font-size:calc(var(--qm-fs) * ${Math.max(1, Math.round(headSize * 80) / 100)});}` : '')
    + fontCss(t)
    // 正文用主题字色；书给整页铺的底色不要（深色配色下会成一块白）
    + '.qm-html,.qm-body,.qm-body :where(*){color:inherit !important;}'
    + '.qm-html,.qm-body{background:transparent !important;}'
    + themeCss(t)
    + '}';
}

/** 千幕底子（qm-base），连同层的先后次序。 */
export function baseCss() {
  return '@layer qm-base, qm-book, qm-user;'
    + '@layer qm-base{'
    + ':host{display:block;}'
    + '.qm-book-root{all:initial;display:block;position:relative;color:inherit;font-family:inherit;font-size:var(--qm-fs);line-height:var(--qm-lh);overflow-wrap:break-word;-webkit-text-size-adjust:100%;text-size-adjust:100%;}'
    + '.qm-unit{display:block;}'
    + '[data-qm-note],[hidden]{display:none !important;}'
    + '[data-qm-noteref]{cursor:pointer;}'
    + 'a[role=link]{color:var(--sd-accent,currentColor);cursor:pointer;text-decoration:none;}'
    + 'img{max-width:100%;}'
    + 'img.qm-sized{contain:size;contain-intrinsic-size:var(--qm-w) var(--qm-h);aspect-ratio:var(--qm-ar);height:auto;}'
    + 'img.qm-solo{display:block;margin:0 auto;object-fit:contain;max-height:calc(var(--qm-vh,8px)*85);}'
    + 'img.qm-glyph{height:1em;width:auto;vertical-align:-0.12em;}'
    + '.qm-cover img{width:100%;max-height:none;}'
    + '.qm-legacy .qm-title{font-size:1.3em;font-weight:600;margin:0 0 1.2em;line-height:1.4;}'
    + '.qm-legacy .qm-blank{color:var(--sd-muted,inherit);font-style:italic;text-indent:0;}'
    + '.qm-fig{margin:1.4em 0;text-align:center;text-indent:0;}'
    + '.qm-legacy .qm-fig img{border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,.14);max-height:calc(var(--qm-vh,8px)*78);}'
    + '.qm-q{font-family:var(--qm-quote-ff,inherit);font-weight:var(--qm-quote-fw,inherit);font-style:var(--qm-quote-fst,inherit);}'
    + '.qm-hl-layer{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;}'
    + '.qm-hl-box{position:absolute;pointer-events:none;border-radius:2px;}'
    + '.qm-unit{isolation:isolate;}.qm-scroll>.qm-unit{position:relative;}'
    + '.qm-pic-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:-1;pointer-events:none;}.qm-hl-pic{position:absolute;box-sizing:border-box;}'
    + '.qm-end{display:block;height:0;margin:0;padding:0;}'
    + '.qm-endnotes{display:block;margin-top:2.4em;padding-top:.8em;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent);font-size:.9em;}'    // 滚动：单元依次往下排，章与章之间空出一段
    + '.qm-scroll>.qm-unit+.qm-unit{margin-top:3em;}'
    // 分页（方案 5.4）：页框只露一栏；单元是多栏容器，栏宽＝页宽（竖排是页高），多出的栏沿行内方向排，翻页只改 transform。
    // 藏着的相邻单元 visibility:hidden，排完再 content-visibility:hidden 冻住（改字号时不跟着重排）。
    + '.qm-paged{overflow:hidden;overflow:clip;overflow-clip-margin:12px;}'
    + '.qm-paged>.qm-unit{position:absolute;left:0;top:0;box-sizing:border-box;width:var(--qm-page-w);height:var(--qm-page-h);column-width:var(--qm-col-w);column-gap:var(--qm-gap);column-fill:auto;}'
    + '.qm-paged>.qm-unit:not(.qm-off){will-change:transform;}'
    + '.qm-paged>.qm-unit.qm-off{visibility:hidden;pointer-events:none;}'
    + '.qm-paged>.qm-unit.qm-frozen{content-visibility:hidden;}'
    + '.qm-paged :is(figure,.qm-fig,img.qm-solo){break-inside:avoid;}'
    + '.qm-paged .qm-cover img{width:auto;max-width:100%;max-height:var(--qm-page-h);}'
    + PAGE_NOTES_CSS
    + '}';
}

export const HIGHLIGHT_STYLES = new Set(['mark', 'wavy', 'underline']);
const hexOf = c => (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(c || '')) ? String(c).toLowerCase() : '');

/** 一条划线落到哪一组（样式×颜色）。pick：旧划线待挑的位置，只画虚线。 */
export function highlightGroup(mark, fallbackColor = '#d8a657') {
  if (Number.isInteger(mark?.pick)) return { style: 'pick', color: '' , key: 'pick' };
  if (mark?.rule && mark.pic) return { style: 'pic', color: hexOf(mark.color), key: `rule-${mark.rule}`, order: mark.rule };   // 底图另画（-hl-pics.js），这里只管字色
  if (mark?.rule) { const color = hexOf(mark.color); return { style: mark.hlStyle, color: color || 'var(--sd-accent,#d8a657)', key: `rule-${mark.rule}`, order: mark.rule }; }   // 高亮规则：排在用户划线下面，后面的规则盖住前面的
  if (mark?.name) return { style: 'name', color: '', key: 'name' };   // 人物名（R5）：点了看人物卡，只画细点线
  const style = HIGHLIGHT_STYLES.has(mark?.hlStyle) ? mark.hlStyle : 'mark';
  const color = hexOf(mark?.color) || hexOf(fallbackColor) || '#d8a657';
  return { style, color, key: `${style}-${color.slice(1)}` };
}

/** 一组划线的画法（::highlight() 与退路色块共用）。 */
export function highlightPaint(group) {
  if (group.style === 'pick') return { decoration: 'underline dashed var(--sd-muted,#888)', background: '' };
  if (group.style === 'name') return { decoration: 'underline dotted var(--sd-muted,#888)', background: '' };
  if (group.style === 'color' || group.style === 'pic') return { decoration: '', background: '', color: group.color };
  if (group.style === 'wavy') return { decoration: `underline wavy ${group.color}`, background: '' };
  if (group.style === 'underline') return { decoration: `underline solid ${group.color}`, background: '' };
  return { decoration: '', background: `color-mix(in srgb, ${group.color} 32%, transparent)` };
}

/** ::highlight() 规则（写进影子根）。names：组 key → 注册名。 */
export function highlightCss(groups) {
  let css = '';
  for (const { name, group } of groups) {
    const paint = highlightPaint(group);
    css += `::highlight(${name}){${paint.color ? `color:${paint.color};` : ''}${paint.background ? `background-color:${paint.background};` : ''}${paint.decoration ? `text-decoration:${paint.decoration};text-underline-offset:3px;` : ''}}`;
  }
  return css;
}
