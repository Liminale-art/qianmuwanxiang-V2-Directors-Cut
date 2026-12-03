// 书摘成图 · 着色：渐变（颜色／透明度，单边／双端）、线型（实线、方块虚线、圆点虚线与间隙）、羽化蒙版、导入的黑白蒙版、
// 形状内模糊在出图时的合成。编辑页与导出用同一套写法（CSS 渐变、SVG 渐变、data: 蒙版），画面才一致。
import {normalizeHex} from './qianmu-excerpt-template.js';

// wave 波浪线只给线条用（框的描边不认，按实线画）。
export const DASH_STYLES = Object.freeze(['solid', 'dash', 'dot', 'wave']);
// 波浪线：密度＝每 100px 几个波（1–30，默认 6），波高跟粗细走。
export const WAVE_DENSITY = Object.freeze({min: 1, max: 30, value: 6});
// 从 (x1,y1) 到 (x2,y2) 的波浪路径：每半个波一段二次曲线，峰谷交替，两端落在线上。
export function wavePath(x1, y1, x2, y2, width = 1.5, density = WAVE_DENSITY.value) {
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (!(length > 0)) return `M${r3(x1)} ${r3(y1)}`;
    const per = Math.min(WAVE_DENSITY.max, Math.max(WAVE_DENSITY.min, Number(density) || WAVE_DENSITY.value));
    const halves = Math.min(4000, Math.max(1, Math.round(length / (100 / per) * 2)));
    const step = length / halves, amp = 2 + width * 1.2;
    const ux = (x2 - x1) / length, uy = (y2 - y1) / length, nx = -uy, ny = ux;
    const at = (t, off) => `${r3(x1 + ux * t + nx * off)} ${r3(y1 + uy * t + ny * off)}`;
    let d = `M${at(0, 0)}`;
    for (let index = 0; index < halves; index++) d += `Q${at(step * (index + 0.5), (index % 2 ? 1 : -1) * amp * 2)} ${at(step * (index + 1), 0)}`;
    return d;
}
export const GRADIENT_STOPS = Object.freeze({min: 2, max: 8});
export const BLUR_LIMITS = Object.freeze({blur: 80, feather: 300});
const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const r3 = value => Math.round(value * 1000) / 1000 + 0;   // + 0：不出 -0

// 渐变：mode color 每个色标自带颜色；alpha 只用色标的透明度，颜色跟着这一项的纯色走。ends both 是双端（以中线对称）。
// angle 与 CSS linear-gradient 的角度一致（0 朝上，顺时针）。
export function normalizeGradient(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.stops)) return null;
    // ref：这个色标引用的色板格子（颜色值照存一份）。
    const stops = raw.stops.slice(0, GRADIENT_STOPS.max).filter(stop => stop && typeof stop === 'object').map(stop => ({
        at: r3(clamp(stop.at, 0, 1, 0)), color: normalizeHex(stop.color, '#000000'), alpha: r3(clamp(stop.alpha, 0, 1, 1)),
        ...(typeof stop.ref === 'string' && /^[\w-]{1,24}$/.test(stop.ref) ? {ref: stop.ref} : {}),
    })).sort((a, b) => a.at - b.at);
    if (stops.length < GRADIENT_STOPS.min) return null;
    return {mode: raw.mode === 'alpha' ? 'alpha' : 'color', ends: raw.ends === 'both' ? 'both' : 'one', angle: Math.round(clamp(raw.angle, 0, 360, 90)), stops};
}

function rgb(hex) { const raw = normalizeHex(hex, '#222222').slice(1); return [0, 2, 4].map(at => Number.parseInt(raw.slice(at, at + 2), 16)); }
// 展开后的色标（双端时对称到另一半），颜色已换成 rgba。
export function expandStops(grad, base) {
    const color = stop => { const [r, g, b] = rgb(grad.mode === 'alpha' ? base : stop.color); return `rgba(${r},${g},${b},${stop.alpha})`; };
    const stops = grad.stops.map(stop => ({at: stop.at, color: color(stop), alpha: stop.alpha, hex: grad.mode === 'alpha' ? normalizeHex(base, '#222222') : stop.color}));
    if (grad.ends !== 'both') return stops;
    return [...stops.map(stop => ({...stop, at: r3(stop.at / 2)})), ...[...stops].reverse().map(stop => ({...stop, at: r3(1 - stop.at / 2)}))];
}
export function gradientCss(grad, base) {
    return `linear-gradient(${grad.angle}deg,${expandStops(grad, base).map(stop => `${stop.color} ${r3(stop.at * 100)}%`).join(',')})`;
}
// CSS 渐变线换到 SVG 的用户坐标（宽 w、高 h 的框里），两边画出来方向、长度相同。
export function gradientLine(angle, w, h) {
    const rad = angle * Math.PI / 180, dx = Math.sin(rad), dy = -Math.cos(rad);
    const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2, cx = w / 2, cy = h / 2;
    return {x1: r3(cx - dx * half), y1: r3(cy - dy * half), x2: r3(cx + dx * half), y2: r3(cy + dy * half)};
}
export function svgGradient(document, id, grad, base, w, h) {
    const NS = 'http://www.w3.org/2000/svg';
    const node = document.createElementNS(NS, 'linearGradient');
    const line = gradientLine(grad.angle, w, h);
    node.setAttribute('id', id); node.setAttribute('gradientUnits', 'userSpaceOnUse');
    for (const [key, value] of Object.entries(line)) node.setAttribute(key, String(value));
    for (const stop of expandStops(grad, base)) {
        const item = document.createElementNS(NS, 'stop');
        item.setAttribute('offset', String(stop.at)); item.setAttribute('stop-color', stop.hex); item.setAttribute('stop-opacity', String(stop.alpha));
        node.append(item);
    }
    return node;
}
// 色条上点一下加色标：取那一处插出来的颜色与透明度。
export function sampleGradient(grad, at) {
    const stops = grad.stops;
    if (at <= stops[0].at) return {color: stops[0].color, alpha: stops[0].alpha};
    const last = stops[stops.length - 1];
    if (at >= last.at) return {color: last.color, alpha: last.alpha};
    const next = stops.findIndex(stop => stop.at >= at), a = stops[next - 1], b = stops[next];
    const t = b.at > a.at ? (at - a.at) / (b.at - a.at) : 0;
    const mix = rgb(a.color).map((value, index) => Math.round(value + (rgb(b.color)[index] - value) * t));
    return {color: `#${mix.map(value => value.toString(16).padStart(2, '0')).join('')}`, alpha: r3(a.alpha + (b.alpha - a.alpha) * t)};
}

// 线型：方块虚线是平头的短段，圆点是圆头的零长段；gap 是两段之间看得见的空隙（px），没给时按粗细的两倍。
export function dashArray(style, width, gap) {
    const space = Number.isFinite(gap) ? gap : width * 2;
    if (style === 'dash') return {array: `${r3(width * 3)} ${r3(space)}`, cap: 'butt'};
    if (style === 'dot') return {array: `0 ${r3(space + width)}`, cap: 'round'};
    return null;
}

// 羽化：把形状（路径或蒙版图）模糊一遍做成 CSS 蒙版，边缘在框里渐隐。maskSrc 须是 data: 地址（SVG 图里读不到别的地址）。
// feather 为 0 时就是一张不模糊的形状蒙版：形状内模糊不羽化时用它代替 clip-path（浏览器的 backdrop-filter 不跟 clip-path 裁，只认蒙版）。
export function featherMaskUrl({path = '', maskSrc = '', w, h, feather = 0, inset = 0}) {
    const filter = feather > 0 ? ' filter="url(#f)"' : '';
    const body = path ? `<path d="${path}" fill="#fff"${filter}/>`
        : `<image href="${maskSrc}" x="${inset}" y="${inset}" width="${Math.max(0, w - inset * 2)}" height="${Math.max(0, h - inset * 2)}" preserveAspectRatio="none"${filter}/>`;
    const defs = feather > 0 ? `<filter id="f" filterUnits="userSpaceOnUse" x="${-w}" y="${-h}" width="${w * 3}" height="${h * 3}"><feGaussianBlur stdDeviation="${r3(feather / 3)}"/></filter>` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs}${body}</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// ── 导入黑白蒙版 ───────────────────────────────────────────────────────────
// 有透明底的图按透明度取形；没有时看四边：四边亮就是白底黑形，四边暗就是黑底白形。裁到形状的外接框，长边不超过 1024。
export const MASK_EDGE = 1024;
export function maskAlpha(data, width, height) {
    const count = width * height, alpha = new Uint8ClampedArray(count);
    let transparent = 0;
    for (let index = 0; index < count; index++) if (data[index * 4 + 3] < 250) transparent++;
    if (transparent > count * 0.02) {
        for (let index = 0; index < count; index++) alpha[index] = data[index * 4 + 3];
        return alpha;
    }
    const luma = index => (data[index * 4] * 0.299 + data[index * 4 + 1] * 0.587 + data[index * 4 + 2] * 0.114);
    let edge = 0, edges = 0;
    for (let x = 0; x < width; x++) { edge += luma(x) + luma((height - 1) * width + x); edges += 2; }
    for (let y = 0; y < height; y++) { edge += luma(y * width) + luma(y * width + width - 1); edges += 2; }
    const darkShape = edge / edges > 127;
    for (let index = 0; index < count; index++) { const value = luma(index); alpha[index] = darkShape ? 255 - value : value; }
    return alpha;
}
export function alphaBounds(alpha, width, height, threshold = 16) {
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (alpha[y * width + x] <= threshold) continue;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return maxX < 0 ? null : {x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1};
}
export async function prepareMask(file, {document = globalThis.document} = {}) {
    if (!file || !/^image\//.test(file.type || '')) throw new Error('请选择图片文件');
    if (file.size > 40 * 1024 * 1024) throw new Error('图片超过 40MB');
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    try {
        const scale = Math.min(1, MASK_EDGE / Math.max(bitmap.width, bitmap.height, 1));
        const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d', {willReadFrequently: true});
        context.drawImage(bitmap, 0, 0, width, height);
        const image = context.getImageData(0, 0, width, height);
        const alpha = maskAlpha(image.data, width, height), box = alphaBounds(alpha, width, height);
        if (!box) throw new Error('这张图里没有能当形状的部分');
        const out = context.createImageData(box.w, box.h);
        for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) out.data[(y * box.w + x) * 4 + 3] = alpha[(y + box.y) * width + x + box.x];
        canvas.width = box.w; canvas.height = box.h;
        context.putImageData(out, 0, 0);
        const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('蒙版处理失败')), 'image/png'));
        return {blob, w: box.w, h: box.h};
    } finally { bitmap.close?.(); canvas.width = canvas.height = 0; }
}

// ── 形状内模糊的出图合成 ───────────────────────────────────────────────────
// SVG 图里画不出 backdrop-filter，出图时先画出这一层以下的画面，取元素框那一块、四边镜像补边（与浏览器编辑页的做法一致）后模糊，
// 再作为这个元素的底图放回去；裁形、羽化、透明、混合仍由同一套 CSS 处理。
export function canvasFilterWorks(context) {
    try { context.filter = 'blur(1px)'; const ok = context.filter === 'blur(1px)'; context.filter = 'none'; return ok; }
    catch (error) { console.warn('[千幕] 画布不支持滤镜，改用逐点模糊', error); return false; }
}
// 没有画布滤镜的浏览器：三次方框模糊近似高斯（σ = radius）。
export function boxBlur(image, radius) {
    const {width, height, data} = image;
    const size = Math.max(1, Math.round(Math.sqrt(12 * radius * radius / 3 + 1)));
    const half = Math.floor(size / 2), temp = new Float32Array(data.length);
    const pass = (from, to, horizontal) => {
        const lines = horizontal ? height : width, length = horizontal ? width : height;
        for (let line = 0; line < lines; line++) {
            const at = position => (horizontal ? line * width + position : position * width + line) * 4;
            for (let channel = 0; channel < 4; channel++) {
                let sum = 0;
                for (let k = -half; k <= half; k++) sum += from[at(Math.min(length - 1, Math.max(0, k))) + channel];
                for (let position = 0; position < length; position++) {
                    to[at(position) + channel] = sum / (half * 2 + 1);
                    sum += from[at(Math.min(length - 1, position + half + 1)) + channel] - from[at(Math.max(0, position - half)) + channel];
                }
            }
        }
    };
    for (let round = 0; round < 3; round++) { pass(data, temp, true); pass(temp, data, false); }
    return image;
}
export function blurRegion(document, source, box, radius) {
    const W = Math.max(1, Math.round(box.w)), H = Math.max(1, Math.round(box.h)), X = Math.round(box.x), Y = Math.round(box.y);
    const crop = document.createElement('canvas'), work = document.createElement('canvas'), out = document.createElement('canvas');
    try {
        crop.width = W; crop.height = H;
        crop.getContext('2d').drawImage(source, X, Y, W, H, 0, 0, W, H);
        const pad = Math.min(Math.ceil(radius * 3), Math.max(W, H));
        work.width = W + pad * 2; work.height = H + pad * 2;
        const context = work.getContext('2d');
        for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
            context.setTransform(dx ? -1 : 1, 0, 0, dy ? -1 : 1, dx === -1 ? pad : dx === 1 ? pad + W * 2 : pad, dy === -1 ? pad : dy === 1 ? pad + H * 2 : pad);
            context.drawImage(crop, 0, 0);
        }
        context.setTransform(1, 0, 0, 1, 0, 0);
        out.width = W; out.height = H;
        const target = out.getContext('2d', {willReadFrequently: true});
        if (radius > 0 && canvasFilterWorks(target)) { target.filter = `blur(${radius}px)`; target.drawImage(work, -pad, -pad); target.filter = 'none'; }
        else {
            const image = context.getImageData(0, 0, work.width, work.height);
            if (radius > 0) boxBlur(image, radius);
            context.putImageData(image, 0, 0);
            target.drawImage(work, -pad, -pad);
        }
        return out.toDataURL('image/png');
    } finally { crop.width = crop.height = work.width = work.height = out.width = out.height = 0; }
}
