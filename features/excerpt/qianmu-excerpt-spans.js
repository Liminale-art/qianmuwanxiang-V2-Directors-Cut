// 书摘成图 · 文本框里的局部样式：选中几个字改字色、加粗、斜体、底色、着重号、下划线／波浪线、描边，以及字体、字号（12-01）。
// 按字的区间记在元素上（spans: [{s, e, …样式}]，s／e 是在 text 里的位置，左闭右开），不存 HTML；区间互不重叠、按先后排。
// 改字时区间跟着挪：前面插字整体后移，在一段末尾接着打的字沿用这段样式，删掉的字连同样式一起去掉。纯数据（fillRuns 只建节点）。
import {normalizeHex} from './qianmu-excerpt-template.js';

export const SPAN_LIMIT = 200;
export const SPAN_STROKE = Object.freeze({min: 0.5, max: 12, value: 1.5});
export const SPAN_SIZE = Object.freeze({min: 8, max: 400});
const FONT_KEY = /^[\w-]{1,64}$/;
// 可以引用色板格子的几项（字色、底色、描边色）。
export const SPAN_REF_KEYS = Object.freeze(['color', 'bg', 'stroke']);
const DECOS = new Set(['underline', 'wavy']);
const FLAGS = Object.freeze(['bold', 'italic', 'emph']);
const SLOT_ID = /^[\w-]{1,24}$/;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// 一段的样式：只留认得的项，键的先后固定（比较两段是否同样子时直接比 JSON）。
export function normalizeSpanStyle(raw) {
    const style = {};
    if (!isRecord(raw)) return style;
    for (const key of ['color', 'bg', 'stroke']) { const hex = normalizeHex(raw[key]); if (hex) style[key] = hex; }
    if (style.stroke && raw.strokeW !== undefined && Number.isFinite(Number(raw.strokeW))) style.strokeW = Math.round(clamp(Number(raw.strokeW), SPAN_STROKE.min, SPAN_STROKE.max) * 10) / 10;
    for (const key of FLAGS) if (raw[key] === true) style[key] = true;
    if (DECOS.has(raw.deco)) style.deco = raw.deco;
    // 字体存的是字体键（serif／sans／kai 或字体库里那款字体的编号），字号是页面里的像素。
    if (typeof raw.font === 'string' && FONT_KEY.test(raw.font)) style.font = raw.font;
    if (raw.size !== undefined && Number.isFinite(Number(raw.size))) style.size = Math.round(clamp(Number(raw.size), SPAN_SIZE.min, SPAN_SIZE.max));
    if (isRecord(raw.refs)) {
        const refs = {};
        for (const key of SPAN_REF_KEYS) if (style[key] && typeof raw.refs[key] === 'string' && SLOT_ID.test(raw.refs[key])) refs[key] = raw.refs[key];
        if (Object.keys(refs).length) style.refs = refs;
    }
    return style;
}
const styleOf = run => { const {s, e, ...style} = run; return style; };
const styleKey = style => JSON.stringify(normalizeSpanStyle(style));

// 读回与每次改动后：坐标取整、裁到字数以内，空的与没有样式的去掉，重叠的让先出现的那段，相邻且样子一样的并成一段。
export function normalizeSpans(raw, length = Infinity) {
    const max = Number.isFinite(length) ? Math.max(0, Math.floor(length)) : Infinity;
    const list = (Array.isArray(raw) ? raw : []).filter(isRecord).map(run => {
        const s = Math.max(0, Math.floor(Number(run.s))), e = Math.min(max, Math.floor(Number(run.e)));
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
        const style = normalizeSpanStyle(run);
        return Object.keys(style).length ? {s, e, ...style} : null;
    }).filter(Boolean).sort((a, b) => a.s - b.s);
    const out = [];
    for (const run of list) {
        const last = out.at(-1);
        if (last && run.s < last.e) { if (run.e <= last.e) continue; run.s = last.e; }
        if (last && last.e === run.s && styleKey(last) === styleKey(run)) { last.e = run.e; continue; }
        if (out.length >= SPAN_LIMIT) break;
        out.push(run);
    }
    return out;
}

// [a, b) 这一截按现有的段切开，空着的地方补上没有样式的一截：[{s, e, style}]。
function pieces(spans, a, b) {
    const out = [];
    let at = a;
    for (const run of spans) {
        if (run.e <= a || run.s >= b) continue;
        const s = Math.max(a, run.s), e = Math.min(b, run.e);
        if (s > at) out.push({s: at, e: s, style: {}});
        out.push({s, e, style: styleOf(run)});
        at = e;
    }
    if (at < b) out.push({s: at, e: b, style: {}});
    return out;
}
// 落在 [a, b) 以外的部分（一段跨过边界的切成两截）。
function outside(spans, a, b) {
    const out = [];
    for (const run of spans) {
        if (run.s < a) out.push({...run, e: Math.min(run.e, a)});
        if (run.e > b) out.push({...run, s: Math.max(run.s, b)});
    }
    return out;
}

// 给 [a, b) 改样式。patch：{键: 值}，值为 undefined／false／null 时去掉这一项；改了某个颜色却没给 refs 时，这个颜色不再跟着色板格子。
// refs：{color: 格子编号 | null, …}，指定某个颜色引用哪一格（null 是不引用）。
export function applySpanStyle(spans, a, b, patch = {}) {
    const list = normalizeSpans(spans);
    if (!(b > a)) return list;
    const changed = pieces(list, a, b).map(piece => {
        const style = structuredClone(piece.style);
        for (const [key, value] of Object.entries(patch)) {
            if (key === 'refs') continue;
            if (value === undefined || value === false || value === null) delete style[key]; else style[key] = value;
            if (SPAN_REF_KEYS.includes(key) && style.refs) delete style.refs[key];
            if (key === 'stroke' && !style.stroke) delete style.strokeW;
        }
        if (isRecord(patch.refs)) {
            const refs = {...(style.refs || {})};
            for (const [key, ref] of Object.entries(patch.refs)) { if (ref) refs[key] = ref; else delete refs[key]; }
            style.refs = refs;
        }
        if (style.refs && !Object.keys(style.refs).length) delete style.refs;
        return {s: piece.s, e: piece.e, ...style};
    });
    return normalizeSpans([...outside(list, a, b), ...changed]);
}
// 去掉 [a, b) 的局部样式（回到文本框自己的样子）。
export function clearSpanStyle(spans, a, b) {
    const list = normalizeSpans(spans);
    return b > a ? normalizeSpans(outside(list, a, b)) : list;
}
// [a, b) 里每个字都一样的那些样式项（工具条按它亮起按钮）；没有选中字时是空的。
export function spanStyleAt(spans, a, b) {
    if (!(b > a)) return {};
    const list = pieces(normalizeSpans(spans), a, b), common = {};
    const keys = new Set(list.flatMap(piece => Object.keys(piece.style)));
    for (const key of keys) {
        const first = JSON.stringify(list[0].style[key]);
        if (first !== undefined && list.every(piece => JSON.stringify(piece.style[key]) === first)) common[key] = structuredClone(list[0].style[key]);
    }
    return common;
}
// 开关项（加粗、斜体、着重号，以及某一种下划线）：选中的字都已经是这样就去掉，否则全设上。
export function toggleSpanStyle(spans, a, b, key, value = true) {
    const on = JSON.stringify(spanStyleAt(spans, a, b)[key]) === JSON.stringify(value);
    return applySpanStyle(spans, a, b, {[key]: on ? undefined : value});
}

// 改字前后两段字的差别：{at, del, ins}（在 at 处删去 del 个字、放进 ins 个字）。
// caret 是改完以后光标的位置：先按「在光标前打了字」或「在光标处删了字」去对，对不上再取前后都相同的最长部分。
export function diffEdit(before, after, caret = null) {
    const a = String(before ?? ''), b = String(after ?? ''), delta = b.length - a.length;
    if (Number.isInteger(caret) && caret >= 0 && caret <= b.length) {
        if (delta > 0) {
            const at = caret - delta;
            if (at >= 0 && a.slice(0, at) === b.slice(0, at) && a.slice(at) === b.slice(caret)) return {at, del: 0, ins: delta};
        } else if (delta < 0) {
            if (a.slice(0, caret) === b.slice(0, caret) && a.slice(caret - delta) === b.slice(caret)) return {at: caret, del: -delta, ins: 0};
        }
    }
    const max = Math.min(a.length, b.length);
    let p = 0;
    while (p < max && a[p] === b[p]) p++;
    let q = 0;
    while (q < max - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    return {at: p, del: a.length - p - q, ins: b.length - p - q};
}
// 按一次改动挪区间。纯插入：插在一段中间或紧接着它的末尾，这段跟着变长；插在它开头以前，整段后移。
// 替换（删了字又放进字）：放进来的字沿用被删掉的第一个字所在那段；整段落在删掉的范围里就没了。
export function shiftSpans(spans, {at = 0, del = 0, ins = 0} = {}) {
    const end = at + del, delta = ins - del;
    const mapStart = s => s < at || (s === at && del > 0) ? s : s >= end ? s + delta : at + ins;
    const mapEnd = e => e < at ? e : e === at ? (del > 0 ? e : e + ins) : e >= end ? e + delta : at + ins;
    return normalizeSpans((Array.isArray(spans) ? spans : []).map(run => ({...run, s: mapStart(run.s), e: mapEnd(run.e)})));
}
// 字整段换了（绑定字段取到新值、方案套到别的摘录上）：按前后两段字的差别挪区间，裁到新的字数。
export function remapSpans(spans, before, after) {
    const text = String(after ?? '');
    if (!Array.isArray(spans) || !spans.length) return [];
    if (typeof before !== 'string') return normalizeSpans(spans, text.length);
    return normalizeSpans(before === text ? spans : shiftSpans(spans, diffEdit(before, text)), text.length);
}

// 一段的行内样式（编辑页、缩略图与导出同一份）。font(key) 把字体键换成 font-family 的值（换不出就不写字体）。
export function spanCss(style, {font = () => ''} = {}) {
    const parts = [];
    const family = style.font ? font(style.font) : '';
    if (family) parts.push(`font-family:${family}`);
    if (style.size) parts.push(`font-size:${style.size}px`);
    if (style.color) parts.push(`color:${style.color}`, `-webkit-text-fill-color:${style.color}`);
    if (style.bold) parts.push('font-weight:700');
    if (style.italic) parts.push('font-style:italic');
    if (style.bg) parts.push(`background-color:${style.bg}`, '-webkit-box-decoration-break:clone', 'box-decoration-break:clone');
    if (style.emph) parts.push('-webkit-text-emphasis:filled dot', 'text-emphasis:filled dot', '-webkit-text-emphasis-position:under right', 'text-emphasis-position:under right');
    if (style.deco) parts.push('text-decoration-line:underline', `text-decoration-style:${style.deco === 'wavy' ? 'wavy' : 'solid'}`,
        // 同时有着重号时线放到点的下面。
        `text-underline-offset:${style.emph ? '.62em' : '.2em'}`,
        'text-decoration-thickness:.06em', 'text-decoration-skip-ink:none');
    if (style.stroke) parts.push(`-webkit-text-stroke:${style.strokeW ?? SPAN_STROKE.value}px ${style.stroke}`, 'paint-order:stroke fill');
    return parts.join(';');
}
// 把一段字按区间放进框里：没有样式的部分是文字节点，有样式的各是一个 span。
export function fillRuns(document, node, text, spans, options = {}) {
    const value = String(text ?? ''), runs = normalizeSpans(spans, value.length);
    if (!runs.length) { node.textContent = value; return; }
    const parts = [];
    let at = 0;
    for (const run of runs) {
        if (run.s > at) parts.push(document.createTextNode(value.slice(at, run.s)));
        const span = document.createElement('span');
        span.className = 'qm-run';
        span.setAttribute('style', spanCss(run, options));
        span.textContent = value.slice(run.s, run.e);
        parts.push(span);
        at = run.e;
    }
    if (at < value.length) parts.push(document.createTextNode(value.slice(at)));
    node.replaceChildren(...parts);
}
