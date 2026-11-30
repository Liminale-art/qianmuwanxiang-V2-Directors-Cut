// 书摘成图 · 图层效果：每种效果是登记表里的一项——名字、图标、参数表（属性页按它画控件）、外扩（效果会画到元素框外多远）
// 与一个纯函数 apply(image, params, ctx)。image 是 {width, height, data: Uint8ClampedArray(RGBA，未预乘)}，返回新的或改过的同样形状。
// 编辑页与导出用同一组函数算同一张图层像素，画面才一致；纯计算，不碰 DOM，测试直接喂小块像素。
// ctx：scale（每页面像素对应多少图像像素：导出 1，拖滑杆时的预览更小）、origin（元素框左上在图像里的位置，像素）、seed（按元素编号定的随机种子）。
// 以后加效果（抖动、故障错位、孔版叠印、凹凸……）只要在 EFFECTS 里加一项。
import {normalizeHex} from './qianmu-excerpt-template.js';

export const EFFECT_LIMIT = 8;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

// ── 像素运算 ───────────────────────────────────────────────────────────────
// 全部放在一个不引用外面任何名字的函数里：编辑页把它的源码原样放进一个后台线程（Worker）里跑，主线程不卡；
// 没有后台线程时在主线程跑同一份。两边是同一段代码，算出来的像素一样。
export function pixelKernels() {
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    function makeImage(width, height) {
        return {width, height, data: new Uint8ClampedArray(Math.max(0, width * height * 4))};
    }
    // 按坐标与种子取一个 [0, 1) 的数：同一处总是同一个数（编辑页与导出、每次重画都一样）。
    function hash01(x, y, seed = 0) {
        let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
        h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
        h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
    const hexRgb = hex => { const raw = hex.slice(1); return [0, 2, 4].map(at => Number.parseInt(raw.slice(at, at + 2), 16)); };
    // 预乘：取平均（模糊、马赛克）时透明处的颜色不会把边缘染黑。
    function premultiply({data}) {
        const out = new Float32Array(data.length);
        for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3] / 255;
            out[i] = data[i] * a; out[i + 1] = data[i + 1] * a; out[i + 2] = data[i + 2] * a; out[i + 3] = data[i + 3];
        }
        return out;
    }
    function unpremultiply(buffer, image) {
        const {data} = image;
        for (let i = 0; i < data.length; i += 4) {
            const a = buffer[i + 3];
            if (a < 0.5) { data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0; continue; }
            const k = 255 / a;
            data[i] = buffer[i] * k; data[i + 1] = buffer[i + 1] * k; data[i + 2] = buffer[i + 2] * k; data[i + 3] = a;
        }
        return image;
    }
    // 方框模糊的一遍（横或竖），框外当作透明。
    function boxPass(src, dst, width, height, radius, horizontal) {
        const lines = horizontal ? height : width, length = horizontal ? width : height;
        const step = horizontal ? 4 : width * 4, inv = 1 / (radius * 2 + 1);
        for (let line = 0; line < lines; line++) {
            const base = horizontal ? line * width * 4 : line * 4;
            let r = 0, g = 0, b = 0, a = 0;
            for (let k = 0; k <= radius && k < length; k++) { const i = base + k * step; r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; }
            for (let p = 0; p < length; p++) {
                const o = base + p * step;
                dst[o] = r * inv; dst[o + 1] = g * inv; dst[o + 2] = b * inv; dst[o + 3] = a * inv;
                const add = p + radius + 1, sub = p - radius;
                if (add < length) { const i = base + add * step; r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; }
                if (sub >= 0) { const i = base + sub * step; r -= src[i]; g -= src[i + 1]; b -= src[i + 2]; a -= src[i + 3]; }
            }
        }
    }
    // 三遍方框模糊近似高斯（σ 为像素）。就地改预乘缓冲。
    function gaussianPremultiplied(buffer, width, height, sigma) {
        if (!(sigma >= 0.3) || !width || !height) return buffer;
        const ideal = Math.sqrt(12 * sigma * sigma / 3 + 1);
        let lower = Math.floor(ideal); if (lower % 2 === 0) lower--;
        const upper = lower + 2, m = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
        const temp = new Float32Array(buffer.length);
        for (let pass = 0; pass < 3; pass++) {
            const radius = ((pass < m ? lower : upper) - 1) / 2;
            if (radius < 1) continue;
            boxPass(buffer, temp, width, height, radius, true);
            boxPass(temp, buffer, width, height, radius, false);
        }
        return buffer;
    }
    const luma = (r, g, b) => (r * 0.299 + g * 0.587 + b * 0.114) / 255;

    // ── 各效果 ─────────────────────────────────────────────────────────────────
    function mosaic(image, {cell}, {scale = 1, origin = {x: 0, y: 0}} = {}) {
        const {width, height, data} = image, size = Math.max(1, Math.round(cell * scale));
        if (size <= 1) return image;
        const ox = ((Math.round(origin.x) % size) + size) % size, oy = ((Math.round(origin.y) % size) + size) % size;
        for (let y0 = oy ? oy - size : 0; y0 < height; y0 += size) {
            const ya = Math.max(0, y0), yb = Math.min(height, y0 + size);
            for (let x0 = ox ? ox - size : 0; x0 < width; x0 += size) {
                const xa = Math.max(0, x0), xb = Math.min(width, x0 + size);
                let r = 0, g = 0, b = 0, a = 0;
                for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
                    const i = (y * width + x) * 4, alpha = data[i + 3];
                    r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha; a += alpha;
                }
                const count = (yb - ya) * (xb - xa), alpha = a / count;
                const cr = a ? r / a : 0, cg = a ? g / a : 0, cb = a ? b / a : 0;
                for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
                    const i = (y * width + x) * 4;
                    data[i] = cr; data[i + 1] = cg; data[i + 2] = cb; data[i + 3] = alpha;
                }
            }
        }
        return image;
    }
    function blur(image, {radius}, {scale = 1} = {}) {
        const sigma = radius * scale;
        if (!(sigma >= 0.3)) return image;
        return unpremultiply(gaussianPremultiplied(premultiply(image), image.width, image.height, sigma), image);
    }
    // 噪点：按颗粒大小（页面 px）分格，每格一个随机深浅；单色三个通道一起变，彩色各变各的。透明处不加。
    function noise(image, {amount, size = 1, tone = 'mono'}, {scale = 1, origin = {x: 0, y: 0}, seed = 0} = {}) {
        const {width, height, data} = image, cell = Math.max(1, size * scale), strength = amount / 100 * 170;
        if (!(strength > 0)) return image;
        const color = tone === 'color';
        for (let y = 0; y < height; y++) {
            const cy = Math.floor((y + 0.5 - origin.y) / cell);
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                if (!data[i + 3]) continue;
                const cx = Math.floor((x + 0.5 - origin.x) / cell);
                if (color) {
                    data[i] += (hash01(cx, cy, seed) - 0.5) * strength;
                    data[i + 1] += (hash01(cx, cy, seed + 101) - 0.5) * strength;
                    data[i + 2] += (hash01(cx, cy, seed + 202) - 0.5) * strength;
                } else {
                    const delta = (hash01(cx, cy, seed) - 0.5) * strength;
                    data[i] += delta; data[i + 1] += delta; data[i + 2] += delta;
                }
            }
        }
        return image;
    }
    // 毛玻璃：每个点从附近随机一处取色（扭曲），再模糊，最后撒一层细颗粒。
    function frost(image, {blur: amount, grain, warp}, ctx = {}) {
        const {scale = 1, seed = 0} = ctx, reach = warp * scale;
        let out = image;
        if (reach >= 0.5) {
            const {width, height, data} = image;
            out = makeImage(width, height);
            const target = out.data;
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                const sx = Math.round(x + (hash01(x, y, seed + 7) - 0.5) * 2 * reach), sy = Math.round(y + (hash01(x, y, seed + 13) - 0.5) * 2 * reach);
                if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
                const from = (sy * width + sx) * 4, to = (y * width + x) * 4;
                target[to] = data[from]; target[to + 1] = data[from + 1]; target[to + 2] = data[from + 2]; target[to + 3] = data[from + 3];
            }
        }
        out = blur(out, {radius: amount}, ctx);
        return grain > 0 ? noise(out, {amount: grain * 0.35, size: 1 / scale, tone: 'mono'}, {...ctx, seed: seed + 29}) : out;
    }
    // 网点半调：按角度转过的方格，每格一个点（或一段线），大小随这一格的深浅。
    // 指定了颜色：按深浅出这种颜色的网点（浅处点小、白处没有），像印刷；颜色为空（原色）：点用这一格本来的颜色，大小随不透明度。
    function halftone(image, {size, angle, shape = 'dot', color = ''}, {scale = 1, origin = {x: 0, y: 0}} = {}) {
        const {width, height} = image, cell = Math.max(2, size * scale);
        const tone = premultiply(image);
        gaussianPremultiplied(tone, width, height, cell * 0.35);
        const out = makeImage(width, height), target = out.data;
        const ink = /^#[0-9a-f]{6}$/i.test(color || '') ? hexRgb(color) : null;
        const rad = angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad), reach = cell * Math.SQRT1_2;
        for (let y = 0; y < height; y++) {
            const py = y + 0.5 - origin.y;
            for (let x = 0; x < width; x++) {
                const px = x + 0.5 - origin.x;
                const u = px * cos + py * sin, v = -px * sin + py * cos;
                const cu = (Math.floor(u / cell) + 0.5) * cell, cv = (Math.floor(v / cell) + 0.5) * cell;
                const sx = Math.floor(cu * cos - cv * sin + origin.x), sy = Math.floor(cu * sin + cv * cos + origin.y);
                if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
                const s = (sy * width + sx) * 4, a = tone[s + 3];
                if (a < 1) continue;
                const r = tone[s] * 255 / a, g = tone[s + 1] * 255 / a, b = tone[s + 2] * 255 / a;
                const t = ink ? a / 255 * (1 - luma(r, g, b)) : a / 255;
                if (t <= 0.004) continue;
                const cover = shape === 'line'
                    ? clamp(cell * t / 2 - Math.abs(v - cv) + 0.5, 0, 1)
                    : clamp(reach * Math.sqrt(t) - Math.hypot(u - cu, v - cv) + 0.5, 0, 1);
                if (cover <= 0) continue;
                const o = (y * width + x) * 4;
                if (ink) { target[o] = ink[0]; target[o + 1] = ink[1]; target[o + 2] = ink[2]; }
                else { target[o] = r; target[o + 1] = g; target[o + 2] = b; }
                target[o + 3] = cover * 255;
            }
        }
        return out;
    }
    return {makeImage, hash01, gaussianPremultiplied, mosaic, frost, blur, noise, halftone};
}
const K = pixelKernels();
export const {makeImage, hash01, gaussianPremultiplied} = K;
export function seedOf(text) {
    let hash = 2166136261;
    for (const char of String(text ?? '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
    return hash | 0;
}

// ── 登记表 ─────────────────────────────────────────────────────────────────
// 参数：range（滑杆）、choice（分段按钮，options: [[值, 名字]]）、color（颜色，空串表示「原色」，可引用色板）。
const range = (key, label, min, max, value, unit = 'px', step = 1) => Object.freeze({key, label, kind: 'range', min, max, value, unit, step});
export const EFFECTS = Object.freeze({
    mosaic: Object.freeze({label: '马赛克', icon: 'fxMosaic', params: Object.freeze([range('cell', '格子', 2, 160, 18)]), spread: () => 0, apply: K.mosaic}),
    frost: Object.freeze({label: '毛玻璃', icon: 'fxFrost', params: Object.freeze([range('blur', '模糊', 0, 40, 6), range('grain', '颗粒', 0, 100, 40, '%'), range('warp', '扭曲', 0, 40, 8)]),
        spread: p => p.blur * 3 + p.warp, apply: K.frost}),
    blur: Object.freeze({label: '模糊', icon: 'fxBlur', params: Object.freeze([range('radius', '半径', 0, 60, 8)]), spread: p => p.radius * 3, apply: K.blur}),
    noise: Object.freeze({label: '噪点', icon: 'fxNoise', params: Object.freeze([range('amount', '强度', 0, 100, 30, '%'), range('size', '颗粒', 1, 12, 1),
        Object.freeze({key: 'tone', label: '颜色', kind: 'choice', options: Object.freeze([['mono', '单色'], ['color', '彩色']]), value: 'mono'})]), spread: () => 0, apply: K.noise}),
    halftone: Object.freeze({label: '网点', icon: 'fxHalftone', params: Object.freeze([range('size', '网点', 3, 80, 10), range('angle', '角度', 0, 90, 45, '°'),
        Object.freeze({key: 'shape', label: '形状', kind: 'choice', options: Object.freeze([['dot', '圆点'], ['line', '线']]), value: 'dot'}),
        Object.freeze({key: 'color', label: '颜色', kind: 'color', value: '#1d1d1f'})]), spread: p => p.size, apply: K.halftone}),
});
export const EFFECT_TYPES = Object.freeze(Object.keys(EFFECTS));
const EFFECT_ID = /^fx_[\w-]{1,24}$/, REF_ID = /^[\w-]{1,24}$/;
const newEffectId = () => `fx_${globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 10) || Math.random().toString(36).slice(2, 12)}`;

// 一项效果：{id, type, on, ...参数, refs?}。参数按登记表规整，坏了的回到默认值；refs 是颜色参数引用的色板格子。
export function normalizeEffect(raw) {
    if (!isRecord(raw) || !EFFECTS[raw.type]) return null;
    const entry = EFFECTS[raw.type];
    const effect = {id: typeof raw.id === 'string' && EFFECT_ID.test(raw.id) ? raw.id : newEffectId(), type: raw.type, on: raw.on !== false};
    const refs = {};
    for (const param of entry.params) {
        const value = raw[param.key];
        if (param.kind === 'range') {
            const number = Number(value);
            effect[param.key] = Number.isFinite(number) ? Math.round(clamp(number, param.min, param.max) / param.step) * param.step : param.value;
        } else if (param.kind === 'choice') effect[param.key] = param.options.some(([key]) => key === value) ? value : param.value;
        else if (param.kind === 'color') {
            effect[param.key] = normalizeHex(value);
            const ref = raw.refs?.[param.key];
            if (effect[param.key] && typeof ref === 'string' && REF_ID.test(ref)) refs[param.key] = ref;
        }
    }
    if (Object.keys(refs).length) effect.refs = refs;
    return effect;
}
export function normalizeEffects(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).slice(0, EFFECT_LIMIT).map(normalizeEffect).filter(effect => {
        if (!effect) return false;
        if (seen.has(effect.id)) effect.id = newEffectId();
        seen.add(effect.id);
        return true;
    });
}
export function createEffect(type) {
    const entry = EFFECTS[type];
    if (!entry) return null;
    return normalizeEffect({type, ...Object.fromEntries(entry.params.map(param => [param.key, param.value]))});
}
export const activeEffects = effects => (Array.isArray(effects) ? effects : []).filter(effect => effect?.on !== false && EFFECTS[effect.type]);
export const hasEffects = element => activeEffects(element?.props?.effects).length > 0;
// 效果会画到元素框外多远（页面 px）：渲染图层时四边各留这么多。
export function effectsSpread(effects) {
    return Math.ceil(activeEffects(effects).reduce((sum, effect) => sum + Math.max(0, EFFECTS[effect.type].spread(effect) || 0), 0));
}
// 只含会影响像素的部分（不含编号、开关关着的项），做缓存的键。
export function effectsKey(effects) {
    return JSON.stringify(activeEffects(effects).map(effect => [effect.type, ...EFFECTS[effect.type].params.map(param => effect[param.key])]));
}
export function applyEffects(image, effects, ctx = {}) {
    let out = image;
    for (const effect of activeEffects(effects)) out = EFFECTS[effect.type].apply(out, effect, ctx) || out;
    return out;
}
// 存为效果方案：去掉编号与色板引用（方案在别的稿里用，那里的色板不一样），套用时再给新编号。
export function presetEffects(effects) {
    return normalizeEffects(effects).map(({id, refs, ...rest}) => rest);
}
export function instantiatePreset(effects) {
    return normalizeEffects((Array.isArray(effects) ? effects : []).map(effect => ({...effect, id: undefined})));
}
