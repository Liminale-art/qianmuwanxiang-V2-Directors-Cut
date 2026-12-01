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
// 色卡组：存下来的几组颜色 [{id, name, colors}]（随账户设置走，至多 PALETTE_SET_LIMIT 组）；套到稿上就按顺序换掉色板的格子。
export const PALETTE_SET_LIMIT = 30;
export function normalizePaletteSets(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).filter(isRecord).map(item => {
        const colors = (Array.isArray(item.colors) ? item.colors : []).map(value => normalizeHex(value)).filter(Boolean).slice(0, PALETTE_LIMIT);
        if (!colors.length || typeof item.id !== 'string' || !/^[\w-]{1,48}$/.test(item.id) || seen.has(item.id)) return null;
        seen.add(item.id);
        return {id: item.id, name: (typeof item.name === 'string' ? item.name.trim().slice(0, 20) : '') || '色卡组', colors};
    }).filter(Boolean).slice(0, PALETTE_SET_LIMIT);
}
// 把一组颜色换进稿的色板：第几格换成第几个颜色（格子编号不变，引用它的颜色跟着变）；多出来的格子去掉（引用处留着颜色值），不够就添格子。
export function setPaletteColors(value, colors) {
    const old = normalizePalette(value.palette), next = [];
    for (const color of colors.slice(0, PALETTE_LIMIT)) {
        const slot = old[next.length];
        next.push(slot ? {...slot, color} : {id: nextSlotId([...old, ...next]), name: '', color});
    }
    if (next.length) value.palette = next; else delete value.palette;
    return applyPalette(value);
}
// 稿的色板与这组颜色一样（同样多、同顺序）时，就当是在用这一组。
export const samePaletteColors = (palette, colors) => (palette || []).length === colors.length && colors.every((color, index) => palette[index]?.color === color);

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
