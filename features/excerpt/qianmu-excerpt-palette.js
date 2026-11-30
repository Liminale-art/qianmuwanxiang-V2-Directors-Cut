// 书摘成图 · 色板：每份稿（以及它存成的方案、模板）带一小组有名字的颜色格子。颜色项可以引用一格（refs），
// 改了这一格，引用它的颜色跟着变。引用旁边照存一份颜色值（引用断了、旧版读它时就是这个颜色），所以画图的代码只认颜色值。
// 纯数据，不碰 DOM。
import {normalizeHex} from './qianmu-excerpt-template.js';

export const PALETTE_LIMIT = 8;
// 元素样式里可以引用色板的纯色项；渐变的色标各自带 ref；效果的颜色参数在效果自己的 refs 里；页面的纸色、文字色在稿的 refs 里。
export const REF_KEYS = Object.freeze(['color', 'fill', 'stroke', 'nameColor']);
export const PAGE_REF_KEYS = Object.freeze(['paper', 'ink']);
const SLOT_ID = /^[\w-]{1,24}$/;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

export function normalizePalette(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).filter(isRecord).map(slot => {
        const color = normalizeHex(slot.color);
        if (!color || typeof slot.id !== 'string' || !SLOT_ID.test(slot.id) || seen.has(slot.id)) return null;
        seen.add(slot.id);
        return {id: slot.id, name: typeof slot.name === 'string' ? slot.name.trim().slice(0, 12) : '', color};
    }).filter(Boolean).slice(0, PALETTE_LIMIT);
}
// 引用表：只留认得的键与像样的格子编号；空的返回 null。
export function normalizeRefs(raw, keys = REF_KEYS) {
    if (!isRecord(raw)) return null;
    const refs = {};
    for (const key of keys) if (typeof raw[key] === 'string' && SLOT_ID.test(raw[key])) refs[key] = raw[key];
    return Object.keys(refs).length ? refs : null;
}
// 新格子的编号：p1、p2……取第一个没用过的。
export function nextSlotId(palette) {
    const used = new Set((palette || []).map(slot => slot.id));
    for (let n = 1; ; n++) if (!used.has(`p${n}`)) return `p${n}`;
}
// 改过的引用表：ref 为空就去掉这一项；整张表空了返回 undefined（样式里不留空对象）。
export function refsWith(refs, key, ref) {
    const next = {...(refs || {})};
    if (ref) next[key] = ref; else delete next[key];
    return Object.keys(next).length ? next : undefined;
}

function layoutsOf(value) { return [...(value?.pages || []), value?.restLayout, value?.first, value?.rest].filter(Boolean); }
// 按色板把所有引用处的颜色值改成那一格现在的颜色；引用了已删掉的格子就去掉引用（颜色值照留）。返回改了几处。
export function applyPalette(value) {
    if (!value) return 0;
    const slots = new Map(normalizePalette(value.palette).map(slot => [slot.id, slot.color]));
    let count = 0;
    const take = (holder, key, ref, drop) => {
        const color = slots.get(ref);
        if (!color) { drop(); return; }
        if (holder[key] !== color) { holder[key] = color; count++; }
    };
    if (value.refs) {
        for (const [key, ref] of Object.entries(value.refs)) take(value, key, ref, () => { delete value.refs[key]; });
        if (!Object.keys(value.refs).length) delete value.refs;
    }
    for (const layout of layoutsOf(value)) for (const element of layout.elements || []) {
        const props = element?.props;
        if (!props) continue;
        if (props.refs) {
            for (const [key, ref] of Object.entries(props.refs)) {
                if (key === 'fill' && props.fill === 'none') { delete props.refs[key]; continue; }
                take(props, key, ref, () => { delete props.refs[key]; });
            }
            if (!Object.keys(props.refs).length) delete props.refs;
        }
        for (const gradKey of ['fillGrad', 'colorGrad', 'strokeGrad']) {
            for (const stop of props[gradKey]?.stops || []) if (stop.ref) take(stop, 'color', stop.ref, () => { delete stop.ref; });
        }
        // 文本框里局部样式的颜色（字色、底色、描边色）。
        for (const run of element.spans || []) {
            if (!run.refs) continue;
            for (const [key, ref] of Object.entries(run.refs)) take(run, key, ref, () => { delete run.refs[key]; });
            if (!Object.keys(run.refs).length) delete run.refs;
        }
        for (const effect of props.effects || []) {
            if (!effect.refs) continue;
            for (const [key, ref] of Object.entries(effect.refs)) take(effect, key, ref, () => { delete effect.refs[key]; });
            if (!Object.keys(effect.refs).length) delete effect.refs;
        }
    }
    return count;
}
