// 伴读漫画的书（R4）：导入时读 ComicInfo.xml、阅读方向与各页尺寸；书籍信息里的那几行；设置抽屉里的漫画几行。纯函数。
import { rangeFill } from '../../qianmu-touch-range.js';
import { imageNaturalSize } from './qianmu-reader-media.js';
import { COMIC_GAP_MAX } from './qianmu-reader-comic-layout.js';

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decodeXml = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, t) => t.replace(/&/g, '&amp;'))
  .replace(/<[^>]*>/g, '')
  .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? m;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  })
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const clean = (s, max) => decodeXml(s).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * CBZ 里的 ComicInfo.xml：书名、系列、话数、卷、编剧、简介、右开。认不出时为 null。
 * 返回 { title, series, number, volume, writer, summary, rtl }（没有的项不出现）。
 */
export function parseComicInfo(xml) {
  const text = typeof xml === 'string' ? xml.slice(0, 262144) : '';
  if (!/<ComicInfo\b/i.test(text)) return null;
  const field = (name, max = 200) => {
    const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(text);
    return m ? clean(m[1], max) : '';
  };
  const out = {};
  for (const [key, name, max] of [['title', 'Title'], ['series', 'Series'], ['number', 'Number', 40], ['volume', 'Volume', 40], ['writer', 'Writer'], ['summary', 'Summary', 2000]]) {
    const v = field(name, max);
    if (v) out[key] = v;
  }
  if (/^YesAndRightToLeft$/i.test(field('Manga', 40))) out.rtl = true;
  return Object.keys(out).length ? out : null;
}

/**
 * 漫画导入时另记的几样。parsed：旧解析器的结果（images 带字节；EPUB 有 pageProgression，MOBI 有 pageProgression，
 * CBZ 有 comicInfoXml）。返回：
 *   title、author   书名与作者（ComicInfo 的「系列 话数」优先，其次书里写的，再次文件名）
 *   dir             'rtl'（书声明了右开）或 ''
 *   info            ComicInfo（存在书记录 comicInfo 里，书籍信息里显示）或 null
 *   pages           { s: { n: [w, h] } } 各图尺寸（读文件头，存在书记录 comicPages 里）
 */
export function comicImportExtras(parsed, { fileTitle = '' } = {}) {
  const info = parseComicInfo(parsed?.comicInfoXml);
  const s = {};
  for (const image of parsed?.images || []) {
    const size = image?.bytes?.length ? imageNaturalSize(image.bytes, image.mime) : null;
    if (size && size.w > 0 && size.h > 0 && Number.isInteger(image.n)) s[image.n] = [size.w, size.h];
  }
  const series = info?.series ? [info.series, info.volume ? `第${info.volume}卷` : '', info.number ? `#${info.number}` : ''].filter(Boolean).join(' ') : '';
  const title = series || info?.title || String(parsed?.title || '').trim() || String(fileTitle || '').trim();
  const author = String(parsed?.author || '').trim() || info?.writer || '';
  const dir = parsed?.pageProgression === 'rtl' || info?.rtl ? 'rtl' : '';
  const kept = info ? Object.fromEntries(Object.entries(info).filter(([k]) => k !== 'rtl')) : null;
  return { title, author, dir, info: kept && Object.keys(kept).length ? kept : null, pages: { s } };
}

/** 书籍信息（编辑书籍信息弹窗）里漫画自带的几行；没有 ComicInfo 时为空串。 */
export function comicInfoMarkup(info, esc) {
  if (!info || typeof info !== 'object') return '';
  const rows = [['标题', info.title], ['系列', info.series], ['卷', info.volume], ['话', info.number], ['编剧', info.writer]]
    .filter(([, v]) => typeof v === 'string' && v)
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
  const summary = typeof info.summary === 'string' && info.summary ? `<p class="sd-reader-comicinfo-summary">${esc(info.summary)}</p>` : '';
  return rows || summary ? `<section class="sd-reader-comicinfo"><dl>${rows}</dl>${summary}</section>` : '';
}

/* ── 设置抽屉里的漫画几行（data-act＝comic／comic-range／comic-check，事件在 -settings.js 里交给宿主） ── */

const pressed = on => ` aria-pressed="${on ? 'true' : 'false'}"`;
const seg = (key, opts, current, disabled = false) => `<div class="sd-reader-preset-seg">${opts.map(([v, label]) => {
  const on = String(v) === String(current);
  return `<button type="button" data-act="comic" data-key="${key}" data-v="${v}" data-k="cm-${key}-${v}" class="${on ? 'active' : ''}"${pressed(on)}${disabled ? ' disabled' : ''}>${label}</button>`;
}).join('')}</div>`;
const row = (label, html, cls = '') => `<div class="sd-reader-typo-row${cls}"><span>${label}</span>${html}</div>`;
const range = (key, label, min, max, value) => row(label, `<input type="range" class="qm-range" style="--fill-pct:${rangeFill(min, max, value)}" data-act="comic-range" data-key="${key}" data-k="cm-${key}" min="${min}" max="${max}" step="1" value="${value}" aria-label="${label}"><b data-comic-val="${key}">${value}</b>`);
const check = (key, label, on, disabled = false) => `<label><input type="checkbox" data-act="comic-check" data-key="${key}" data-k="cm-${key}"${on ? ' checked' : ''}${disabled ? ' disabled' : ''}> <span>${label}</span></label>`;

/**
 * st：漫画视图此刻的设置（resolveComicView 的结果，另带 widthNow＝条漫此刻的宽度百分比）。
 * 翻页时：阅读、方向、页面、适应、对齐、间距、错开一页与裁白边；条漫时：阅读、宽度、间距、裁白边。
 */
export function renderComicQuick(st) {
  if (!st) return '';
  const mode = row('阅读', seg('mode', [['paged', '翻页'], ['webtoon', '条漫']], st.mode));
  if (st.mode === 'webtoon') {
    return mode + range('width', '宽度', 50, 100, st.widthNow ?? st.width ?? 100) + range('gap', '间距', 0, COMIC_GAP_MAX, st.gap)
      + `<div class="sd-reader-typo-row sd-reader-typo-checks">${check('crop', '裁白边', st.crop)}</div>`;
  }
  return mode
    + row('方向', seg('dir', [['ltr', '左到右'], ['rtl', '右到左']], st.rtl ? 'rtl' : 'ltr'))
    + row('页面', seg('pages', [['1', '单页'], ['2', '双页']], st.doubleSet ? '2' : '1', !st.wide))
    + row('适应', seg('fit', [['page', '整页'], ['width', '宽'], ['height', '高'], ['orig', '原图']], st.fit))
    + row('对齐', seg('align', [['top', '顶'], ['center', '中'], ['bottom', '底']], st.align))
    + range('gap', '间距', 0, COMIC_GAP_MAX, st.gap)
    + `<div class="sd-reader-typo-row sd-reader-typo-checks">${check('shift', '错开一页', st.shift, !st.double)}${check('crop', '裁白边', st.crop)}</div>`;
}

