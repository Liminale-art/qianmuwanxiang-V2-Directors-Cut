// 书摘成图 · 笔迹：压感画笔的数据与画法。
// 一个笔迹图层（kind: ink）的 sketch 记着若干笔：每笔是笔刷、颜色、大小、不透明度、是不是橡皮，和一串点（位置＋压感）。
// 画法：沿着点连成的平滑曲线，按笔刷的笔尖一下下盖印（印距随笔尖大小），压感按笔刷的设定改每一下的大小与浓度；
// 一笔先画在自己的一张画布上（有纹理的笔刷再按纸纹挖掉一些），整笔按不透明度叠上去；橡皮是整笔从图层上挖掉。
// 编辑页、缩略图与导出都用这一套画出的位图（编辑页是画布，导出是 data: 图），铺满图层的框。
import {normalizeHex} from './qianmu-excerpt-template.js';
import {rotatePoint} from './qianmu-excerpt-shape.js';

const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const r1 = value => Math.round(value * 10) / 10 + 0;
const r2 = value => Math.round(value * 100) / 100 + 0;
const r3 = value => Math.round(value * 1000) / 1000 + 0;

export const INK_LIMITS = Object.freeze({size: Object.freeze({min: 1, max: 200}), strokes: 1500, points: 6000, total: 150_000});
// 笔刷的画法参数（内置的、导入的都是这一套）。
// tip：笔尖（hard 硬圆、medium 中软圆、soft 软圆、chisel 斜头、pencil 铅笔、crayon 蜡笔、image 一张图）；spacing：印距（笔尖直径的几分之一）；
// sizeMin／flowMin：压感最轻时大小／浓度剩几成；flow：每一下的浓度；grain：纸纹挖掉多少（0–1），grainKind paper 内置纸纹／image 笔刷自带，grainScale 一块纸纹铺多大（页面 px）；
// spin 每一下随机转、scatter 随机转的幅度（0–1 ＝ ±180°）、follow 跟着走向转（-1–1）；jitter 横向抖开（笔尖直径的几倍）、jitterSize／jitterOpacity 每一下大小／浓度随机少几成；
// count 每一下盖几次；dual：第二支笔刷（{spec, ratio}，ratio 是它的大小比主笔刷），沿同一条路径再画一遍叠在上面（各挖各的纸纹）。
const TIPS = new Set(['hard', 'medium', 'soft', 'chisel', 'pencil', 'crayon', 'image']);
export function normalizeBrushSpec(raw, depth = 0) {
    const value = isRecord(raw) ? raw : {};
    const spec = {tip: TIPS.has(value.tip) ? value.tip : 'hard', spacing: r3(clamp(value.spacing, 0.02, 1.5, 0.05)), sizeMin: r3(clamp(value.sizeMin, 0, 1, 1)),
        flow: r3(clamp(value.flow, 0.01, 1, 1)), flowMin: r3(clamp(value.flowMin, 0, 1, 1))};
    for (const [key, min, max] of [['jitter', 0, 2], ['jitterSize', 0, 1], ['jitterOpacity', 0, 1], ['scatter', 0, 1], ['follow', -1, 1]]) {
        const number = r3(clamp(value[key], min, max, 0));
        if (number) spec[key] = number;
    }
    if (value.spin === true) spec.spin = true;
    const count = Math.round(clamp(value.count, 1, 4, 1));
    if (count > 1) spec.count = count;
    const grain = r3(clamp(value.grain, 0, 1, 0));
    if (grain) { spec.grain = grain; spec.grainKind = value.grainKind === 'image' ? 'image' : 'paper'; spec.grainScale = Math.round(clamp(value.grainScale, 16, 2048, 64)); }
    if (depth === 0 && isRecord(value.dual)) spec.dual = {spec: normalizeBrushSpec(value.dual.spec, 1), ratio: r3(clamp(value.dual.ratio, 0.05, 4, 1))};
    return spec;
}
// 内置笔刷。size／opacity：头一回选它时的大小与不透明度。assets：笔尖、纸纹图（assets/brush/ 下），读好以前先用同名圆头。
const BUILTIN = [
    {key: 'pen', label: '钢笔', tip: 'hard', spacing: 0.05, sizeMin: 0.3, flow: 1, flowMin: 1},
    {key: 'brush', label: '毛笔', tip: 'hard', spacing: 0.04, sizeMin: 0.04, flow: 1, flowMin: 1},
    {key: 'pencil', label: '铅笔', tip: 'pencil', spacing: 0.12, sizeMin: 0.55, flow: 0.5, flowMin: 0.2, grain: 0.55, spin: true},
    {key: 'marker', label: '马克笔', tip: 'chisel', spacing: 0.05, sizeMin: 0.85, flow: 1, flowMin: 1},
    {key: 'crayon', label: '蜡笔', tip: 'crayon', spacing: 0.1, sizeMin: 0.7, flow: 0.85, flowMin: 0.5, grain: 0.8, spin: true},
    {key: 'air', label: '喷枪', tip: 'soft', spacing: 0.06, sizeMin: 0.9, flow: 0.08, flowMin: 0.015},
    // 以下四支是用户自己做的笔刷（12-03 给的笔刷文件，按参数换算；文件里引用的软件自带图换成内置的笔尖、纸纹）。
    {key: 'fine', label: '细笔', tip: 'image', spacing: 0.03, sizeMin: 0, flow: 1, flowMin: 0.45, grain: 1, grainKind: 'image', grainScale: 640, size: 4, opacity: 0.61,
        assets: {tip: 'fine-tip.png', grain: 'fine-grain.webp'}},
    {key: 'sketch', label: '打稿', tip: 'pencil', spacing: 0.03, sizeMin: 0, flow: 1, flowMin: 1, grain: 1, grainKind: 'paper', grainScale: 67, size: 5, opacity: 0.99},
    {key: 'rough', label: '粗糙铅笔', tip: 'image', spacing: 0.054, sizeMin: 1, flow: 1, flowMin: 0, jitter: 0.032, jitterSize: 0.289, spin: true, follow: 1,
        grain: 1, grainKind: 'paper', grainScale: 130, size: 10, opacity: 0.98, assets: {tip: 'rough-tip.png'}},
    {key: 'wash', label: '渐变底色', tip: 'image', spacing: 0.049, sizeMin: 0.828, flow: 1, flowMin: 1, jitter: 0.41, jitterSize: 0.035, jitterOpacity: 0.188, scatter: 0.532,
        spin: true, follow: -1, count: 4, grain: 1, grainKind: 'image', grainScale: 202, size: 150, opacity: 0.83, assets: {tip: 'wash-tip.png', grain: 'wash-grain.webp'},
        dual: {ratio: 0.282, spec: {tip: 'image', spacing: 0.062, sizeMin: 0, flow: 1, flowMin: 1, jitter: 0.042, jitterOpacity: 0.824, scatter: 0.056, follow: -0.673, count: 4,
            grain: 0.782, grainKind: 'image', grainScale: 1024}, assets: {tip: 'wash-dual-tip.png', grain: 'wash-dual-grain.webp'}}},
];
// 运行时的笔刷：参数（normalizeBrushSpec）＋ key、label、size、opacity ＋ 笔尖图 tipImage、纸纹图 grainImage（都是透明度图：笔尖 α＝颜料，纸纹 α＝挖掉多少）。
const brushes = new Map(), userKeys = new Set();
function makeBrush(key, label, spec, extra = {}) {
    const brush = {key, label, ...spec, size: extra.size, opacity: extra.opacity, tipImage: extra.tipImage || null, grainImage: extra.grainImage || null};
    if (spec.dual) brush.dual = {key: `${key}#2`, ...spec.dual.spec, ratio: spec.dual.ratio, tipImage: extra.dual?.tipImage || null, grainImage: extra.dual?.grainImage || null};
    return brush;
}
for (const item of BUILTIN) {
    const {key, label, size, opacity, assets, dual, ...rest} = item;
    brushes.set(key, makeBrush(key, label, normalizeBrushSpec({...rest, dual: dual && {spec: dual.spec, ratio: dual.ratio}}), {size, opacity}));
}
export const INK_BRUSHES = Object.freeze(BUILTIN.map(item => Object.freeze({key: item.key, label: item.label})));
export const USER_BRUSH_ID = /^ub_[\w-]{1,40}$/;
export const USER_BRUSH_LIMIT = 30;
export const brushOf = key => brushes.get(key) || brushes.get('pen');
export const hasBrush = key => brushes.has(key);
// 现在可选的笔刷：内置的在前，导入的接在后面。
export const brushList = () => [...brushes.values()].map(brush => ({key: brush.key, label: brush.label, user: userKeys.has(brush.key), size: brush.size, opacity: brush.opacity}));
export const INK_EDIT_SCALE = 2;          // 编辑页里笔迹图层的位图：每页面 px 两个像素
const MAX_EDGE = 4096;
const TIP_SIZES = [16, 32, 64, 128, 256];
const GRAIN_TILE = 128, GRAIN_UNITS = 64;   // 内置纸纹一块 128 像素，默认铺在 64 页面 px 上


// ── 数据 ──────────────────────────────────────────────────────────────
// 一笔：b 笔刷、c 颜色、s 大小（单位同 sketch 的坐标）、o 不透明度、e 橡皮、p 点（x, y, 压感 依次排开）、
// r 随机种子（笔刷的抖开、转角按它取；画的时候与收进图层以后一样）。
export function normalizeStroke(raw) {
    if (!isRecord(raw) || !Array.isArray(raw.p)) return null;
    const points = [];
    const count = Math.min(INK_LIMITS.points, Math.floor(raw.p.length / 3));
    for (let index = 0; index < count; index++) {
        const x = Number(raw.p[index * 3]), y = Number(raw.p[index * 3 + 1]), p = Number(raw.p[index * 3 + 2]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push(r1(clamp(x, -50000, 50000, 0)), r1(clamp(y, -50000, 50000, 0)), r2(clamp(p, 0, 1, 1)));
    }
    if (!points.length) return null;
    const stroke = {b: knownBrush(raw.b) ? raw.b : 'pen', c: normalizeHex(raw.c, '#222222'), s: r2(clamp(raw.s, 0.2, 2000, 8)), o: r2(clamp(raw.o, 0.01, 1, 1)), p: points};
    if (raw.e === 1 || raw.e === true) stroke.e = 1;
    if (Number.isSafeInteger(raw.r)) stroke.r = raw.r | 0;
    return stroke;
}
// sketch：x0 y0 w h 是位图铺满图层框的那一块（在笔画的坐标里）；框缩放后笔画跟着伸缩，坐标不改。
export function normalizeSketch(raw) {
    const value = isRecord(raw) ? raw : {};
    const strokes = [];
    let total = 0;
    for (const item of (Array.isArray(value.strokes) ? value.strokes : []).slice(0, INK_LIMITS.strokes)) {
        const stroke = normalizeStroke(item);
        if (!stroke) continue;
        total += stroke.p.length / 3;
        if (total > INK_LIMITS.total) break;
        strokes.push(stroke);
    }
    return {x0: Math.round(clamp(value.x0, -50000, 50000, 0)), y0: Math.round(clamp(value.y0, -50000, 50000, 0)),
        w: Math.round(clamp(value.w, 1, 20000, 1)), h: Math.round(clamp(value.h, 1, 20000, 1)), strokes};
}
// 认得的笔刷：内置的，或导入的编号（这台设备上没有也留着，画的时候按钢笔代替）。
const knownBrush = key => typeof key === 'string' && (brushes.has(key) && !userKeys.has(key) || USER_BRUSH_ID.test(key));
export const sketchPoints = sketch => (sketch?.strokes || []).reduce((sum, stroke) => sum + stroke.p.length / 3, 0);
// 还能不能往这一层加一笔（笔数、点数都有上限；满了就另起一层）。
export function sketchRoom(sketch, stroke) {
    return (sketch?.strokes.length || 0) < INK_LIMITS.strokes && sketchPoints(sketch) + stroke.p.length / 3 <= INK_LIMITS.total;
}

// 画笔设置（随书摘设置）：现在是画还是擦，画笔与橡皮各自的笔刷、大小、不透明度，画笔的颜色；
// memo：画笔与橡皮各自记着每支笔刷上回用的大小与不透明度（换回那支笔刷时还原）。
export function normalizeBrushSettings(raw) {
    const value = isRecord(raw) ? raw : {};
    const size = (input, fallback) => Math.round(clamp(input, INK_LIMITS.size.min, INK_LIMITS.size.max, fallback));
    const part = (item, fallback) => {
        const source = isRecord(item) ? item : {};
        return {b: knownBrush(source.b) ? source.b : fallback.b, s: size(source.s, fallback.s), o: r2(clamp(source.o, 0.01, 1, 1))};
    };
    const memo = item => Object.fromEntries(Object.entries(isRecord(item) ? item : {}).filter(([key, entry]) => knownBrush(key) && isRecord(entry)).slice(0, 60)
        .map(([key, entry]) => [key, {s: size(entry.s, 6), o: r2(clamp(entry.o, 0.01, 1, 1))}]));
    return {mode: value.mode === 'erase' ? 'erase' : 'draw', draw: {...part(value.draw, {b: 'pen', s: 6}), c: normalizeHex(value.draw?.c, '')},
        erase: part(value.erase, {b: 'air', s: 40}), memo: {draw: memo(value.memo?.draw), erase: memo(value.memo?.erase)}};
}

// ── 把一笔加进图层：算出图层新的框与 sketch ───────────────────────────
// element：已有的笔迹图层（框 x y w h、转角 props.rotate、sketch），没有就是新开一层；stroke 的点与大小按页面 px。
// 新层的笔画坐标就是页面坐标；已有的层先把点换到它自己的坐标里（反着转、按框的伸缩缩回去），框按需要往外扩，原来的笔画在页面上不动。
export function appendStroke(element, stroke) {
    const pad = 2;
    if (!element) {
        const box = strokeBounds(stroke.p, stroke.s / 2 + pad);
        const L = Math.floor(box.minX), T = Math.floor(box.minY), R = Math.ceil(box.maxX), B = Math.ceil(box.maxY);
        return {x: L, y: T, w: R - L, h: B - T, sketch: {x0: L, y0: T, w: R - L, h: B - T, strokes: [stroke]}};
    }
    const sketch = element.sketch, turn = element.props?.rotate || 0;
    const kx = element.w / sketch.w || 1, ky = element.h / sketch.h || 1, k = (kx + ky) / 2;
    const cx = element.x + element.w / 2, cy = element.y + element.h / 2;
    const points = [];
    for (let index = 0; index < stroke.p.length; index += 3) {
        const [lx, ly] = rotatePoint([stroke.p[index] - cx, stroke.p[index + 1] - cy], -turn);
        points.push(r1((lx + element.w / 2) / kx + sketch.x0), r1((ly + element.h / 2) / ky + sketch.y0), stroke.p[index + 2]);
    }
    const local = {...stroke, s: r2(stroke.s / k), p: points};
    const box = strokeBounds(points, local.s / 2 + pad / k);
    const L = Math.floor(Math.min(sketch.x0, box.minX)), T = Math.floor(Math.min(sketch.y0, box.minY));
    const R = Math.ceil(Math.max(sketch.x0 + sketch.w, box.maxX)), B = Math.ceil(Math.max(sketch.y0 + sketch.h, box.maxY));
    const next = {x0: L, y0: T, w: R - L, h: B - T, strokes: [...sketch.strokes, local]};
    if (L === sketch.x0 && T === sketch.y0 && next.w === sketch.w && next.h === sketch.h) return {x: element.x, y: element.y, w: element.w, h: element.h, sketch: next};
    // 框扩了：新框在旧框自己的坐标里从 (L-x0)·kx 起，中心挪了多少再转回页面上。
    const w = r2(next.w * kx), h = r2(next.h * ky);
    const [dx, dy] = rotatePoint([(L - sketch.x0) * kx + w / 2 - element.w / 2, (T - sketch.y0) * ky + h / 2 - element.h / 2], turn);
    return {x: r2(cx + dx - w / 2), y: r2(cy + dy - h / 2), w, h, sketch: next};
}
export function strokeBounds(points, reach = 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let index = 0; index < points.length; index += 3) {
        const x = points[index], y = points[index + 1];
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return {minX: minX - reach, minY: minY - reach, maxX: maxX + reach, maxY: maxY + reach};
}

// ── 沿路径盖印 ────────────────────────────────────────────────────────
// 点连成二次曲线（过相邻两点的中点，以点为控制点），按弧长每隔一个印距盖一下；压感沿曲线插值。
// dab(x, y, 直径, 浓度, 走向弧度)：单位同点的坐标。push 一个个点进来（画的时候边画边盖），finish 收尾到最后一点。
export function createStamper(brush, size, dab) {
    let prev = null, mid = null, carry = 0, px = 0, py = 0, pp = 0, dir = 0;
    const diameter = p => size * (brush.sizeMin + (1 - brush.sizeMin) * p);
    const alpha = p => brush.flow * (brush.flowMin + (1 - brush.flowMin) * p);
    const gap = p => Math.max(0.3, brush.spacing * diameter(p));
    const stamp = (x, y, p) => dab(x, y, diameter(p), alpha(p), dir);
    const to = (qx, qy, qp) => {
        let segment = Math.hypot(qx - px, qy - py);
        if (segment > 0) dir = Math.atan2(qy - py, qx - px);
        let need = gap(pp) - carry;
        while (segment >= need && segment > 0) {
            const u = need / segment;
            px += (qx - px) * u; py += (qy - py) * u; pp += (qp - pp) * u;
            stamp(px, py, pp);
            segment -= need; carry = 0; need = gap(pp);
        }
        carry += segment; px = qx; py = qy; pp = qp;
    };
    const curve = (a, c, b) => {
        const length = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y);
        const parts = Math.max(1, Math.min(512, Math.ceil(length / 1.5)));
        for (let index = 1; index <= parts; index++) {
            const t = index / parts, s = 1 - t;
            to(s * s * a.x + 2 * s * t * c.x + t * t * b.x, s * s * a.y + 2 * s * t * c.y + t * t * b.y, s * s * a.p + 2 * s * t * c.p + t * t * b.p);
        }
    };
    return {
        push(x, y, p) {
            if (!prev) { prev = mid = {x, y, p}; px = x; py = y; pp = p; stamp(x, y, p); return; }
            if (x === prev.x && y === prev.y) { prev.p = p; return; }
            const next = {x: (prev.x + x) / 2, y: (prev.y + y) / 2, p: (prev.p + p) / 2};
            curve(mid, prev, next);
            mid = next; prev = {x, y, p};
        },
        finish() { if (prev && mid && (prev.x !== mid.x || prev.y !== mid.y)) curve(mid, {x: (mid.x + prev.x) / 2, y: (mid.y + prev.y) / 2, p: (mid.p + prev.p) / 2}, prev); },
    };
}

// ── 笔尖与纸纹（画一次，按大小分几档；上色的按颜色记着）──────────────
const rng = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const canvasOf = (document, w, h) => { const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; return canvas; };
const tipShapes = new Map(), tipColors = new Map();
let grainCanvas = null, scratch = null, dualScratch = null;
function drawTipShape(document, tip, size) {
    const canvas = canvasOf(document, size, size), ctx = canvas.getContext('2d'), r = size / 2;
    if (tip === 'soft' || tip === 'medium') {
        const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
        const stops = tip === 'soft' ? [[0, 1], [0.35, 0.72], [0.7, 0.22], [1, 0]] : [[0, 1], [0.6, 0.95], [0.85, 0.45], [1, 0]];
        for (const [at, a] of stops) gradient.addColorStop(at, `rgba(0,0,0,${a})`);
        ctx.fillStyle = gradient; ctx.fillRect(0, 0, size, size);
        return canvas;
    }
    ctx.fillStyle = '#000';
    if (tip === 'chisel') {
        ctx.translate(r, r); ctx.rotate(-35 * Math.PI / 180);
        ctx.beginPath(); ctx.ellipse(0, 0, r * 0.96, r * 0.3, 0, 0, Math.PI * 2); ctx.fill();
        return canvas;
    }
    if (tip === 'hard') { ctx.beginPath(); ctx.arc(r, r, r * 0.96, 0, Math.PI * 2); ctx.fill(); return canvas; }
    // 铅笔：圆里的点浓淡不一；蜡笔：边缘毛糙、里面略有斑驳。从最大的一档画，小的由它缩出来。
    const image = ctx.createImageData(size, size), random = rng(tip === 'pencil' ? 11 : 23);
    const edge = tip === 'crayon' ? Array.from({length: 64}, () => 0.72 + random() * 0.26) : null;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dx = (x + 0.5 - r) / r, dy = (y + 0.5 - r) / r, d = Math.hypot(dx, dy);
        let limit = 0.96;
        if (edge) { const at = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) * 64; const i = Math.floor(at) % 64, f = at - Math.floor(at); limit = edge[i] * (1 - f) + edge[(i + 1) % 64] * f; }
        if (d > limit) continue;
        const soft = Math.min(1, (limit - d) * size / 3);
        const a = tip === 'pencil' ? 0.25 + random() * 0.75 : 0.65 + random() * 0.35;
        image.data[(y * size + x) * 4 + 3] = Math.round(255 * a * soft);
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
}
// 图片笔尖还没读好时，先用中软圆头画（读好以后调用方重画）。
const tipKeyOf = brush => brush.tip === 'image' ? (brush.tipImage ? `img:${brush.key}` : 'medium') : brush.tip;
// 大的一档画出来，小的逐档减半缩（不让细节一下子缩没了出锯齿）。
function halvings(document, top) {
    const levels = [top];
    for (let index = TIP_SIZES.length - 2; index >= 0; index--) {
        const size = TIP_SIZES[index], canvas = canvasOf(document, size, size), ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high'; ctx.drawImage(levels[0], 0, 0, size, size);
        levels.unshift(canvas);
    }
    return levels;
}
function tipLevels(document, brush) {
    const key = tipKeyOf(brush);
    let levels = tipShapes.get(key);
    if (levels) return levels;
    if (key.startsWith('img:')) {
        const top = canvasOf(document, 256, 256), ctx = top.getContext('2d');
        ctx.imageSmoothingQuality = 'high'; ctx.drawImage(brush.tipImage, 0, 0, 256, 256);
        levels = halvings(document, top);
    } else if (key === 'pencil' || key === 'crayon') levels = halvings(document, drawTipShape(document, key, TIP_SIZES.at(-1)));
    else levels = TIP_SIZES.map(size => drawTipShape(document, key, size));
    tipShapes.set(key, levels);
    return levels;
}
function coloredTip(document, brush, color, pixels) {
    const found = TIP_SIZES.findIndex(size => size >= pixels), index = found < 0 ? TIP_SIZES.length - 1 : found;
    const key = `${tipKeyOf(brush)}|${color}|${index}`;
    let canvas = tipColors.get(key);
    if (canvas) return canvas;
    const shape = tipLevels(document, brush)[index];
    canvas = canvasOf(document, shape.width, shape.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(shape, 0, 0); ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (tipColors.size > 200) tipColors.delete(tipColors.keys().next().value);
    tipColors.set(key, canvas);
    return canvas;
}
// 内置纸纹：几层平滑的随机起伏叠在一起（四周接得上，铺开看不出接缝），透明度就是这一点挖掉多少。
function grainTile(document) {
    if (grainCanvas) return grainCanvas;
    const size = GRAIN_TILE, canvas = canvasOf(document, size, size), ctx = canvas.getContext('2d'), image = ctx.createImageData(size, size);
    const random = rng(97), octaves = [[8, 0.45], [16, 0.3], [32, 0.15], [128, 0.1]].map(([cells, weight]) => ({cells, weight, values: Array.from({length: cells * cells}, random)}));
    const smooth = t => t * t * (3 - 2 * t);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let value = 0;
        for (const {cells, weight, values} of octaves) {
            const fx = x / size * cells, fy = y / size * cells, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = smooth(fx - x0), ty = smooth(fy - y0);
            const at = (i, j) => values[((j + cells) % cells) * cells + (i + cells) % cells];
            const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx, bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
            value += (top * (1 - ty) + bottom * ty) * weight;
        }
        image.data[(y * size + x) * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, (value - 0.35) * 2.2)));
    }
    ctx.putImageData(image, 0, 0);
    return (grainCanvas = canvas);
}
// 按纸纹挖掉一些：纸纹铺在笔画坐标上（ox, oy 是坐标原点在这张画布上的位置），随图层走，不随这一笔的位置变。
// 笔刷自带的纸纹（读好了的）一块铺 grainScale 页面 px；内置的默认 64。
function applyGrain(document, ctx, width, height, ox, oy, scale, brush) {
    const own = brush.grainKind === 'image' && brush.grainImage, tile = own ? brush.grainImage : grainTile(document);
    const pattern = ctx.createPattern(tile, 'repeat');
    if (!pattern) return;
    const k = scale * (brush.grainScale || GRAIN_UNITS) / tile.width;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = brush.grain;
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.fillStyle = pattern; ctx.fillRect(-ox / k, -oy / k, width / k, height / k);
    ctx.restore();
}
const seedOf = (x, y) => (Math.round(x * 10) * 73856093 ^ Math.round(y * 10) * 19349663) | 0;
const seedOfStroke = stroke => stroke.r ?? seedOf(stroke.p[0], stroke.p[1]);
// 在 ctx 上盖印（单位 × scale + 原点 = 像素）。随机的几样（转角、抖开、大小与浓度的起伏）按一串定好的随机数取，重画出来一样。
function inkPen(document, ctx, brush, color, size, scale, ox, oy, seed) {
    const random = rng(seed), count = brush.count || 1;
    const turns = brush.spin || brush.scatter || brush.follow;
    return createStamper(brush, size, (x, y, d, a, dir) => {
        for (let n = 0; n < count; n++) {
            let s = d * scale * (brush.jitterSize ? 1 - brush.jitterSize * random() : 1), alpha = a * (brush.jitterOpacity ? 1 - brush.jitterOpacity * random() : 1);
            if (!(s > 0)) continue;
            if (s < 1) { alpha *= s; s = 1; }
            let cx = x * scale + ox, cy = y * scale + oy;
            if (brush.jitter) { const off = (random() * 2 - 1) * brush.jitter * d * scale; cx -= Math.sin(dir) * off; cy += Math.cos(dir) * off; }
            const tip = coloredTip(document, brush, color, s);
            ctx.globalAlpha = Math.min(1, alpha);
            if (turns) {
                const angle = (brush.spin ? random() * Math.PI * 2 : 0) + (brush.follow ? brush.follow * dir : 0) + (brush.scatter ? (random() * 2 - 1) * brush.scatter * Math.PI : 0);
                const c = Math.cos(angle), m = Math.sin(angle);
                ctx.setTransform(c, m, -m, c, cx, cy); ctx.drawImage(tip, -s / 2, -s / 2, s, s); ctx.setTransform(1, 0, 0, 1, 0, 0);
            } else ctx.drawImage(tip, cx - s / 2, cy - s / 2, s, s);
        }
    });
}
function sheetOf(document, current, w, h) {
    if (current && current.width >= w && current.height >= h) return current;
    if (current) current.width = current.height = 0;
    return canvasOf(document, Math.min(MAX_EDGE, Math.max(w, current?.width || 0, 256)), Math.min(MAX_EDGE, Math.max(h, current?.height || 0, 256)));
}
// 一支笔刷在 ctx 的一块（w×h，原点 ox oy）上盖完这一笔、挖纸纹。
function paintPass(document, ctx, brush, stroke, color, size, scale, ox, oy, w, h, seed) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.clearRect(0, 0, w, h);
    const pen = inkPen(document, ctx, brush, color, size, scale, ox, oy, seed);
    for (let index = 0; index < stroke.p.length; index += 3) pen.push(stroke.p[index], stroke.p[index + 1], stroke.p[index + 2]);
    pen.finish();
    if (brush.grain) applyGrain(document, ctx, w, h, ox, oy, scale, brush);
}
// 一笔的够得着的范围（笔尖半径，加上抖开；双笔刷取两支里大的）。
const reachOne = (brush, size) => size / 2 * (1 + (brush.jitter || 0) * 2) + 1;
const reachOf = (brush, size) => Math.max(reachOne(brush, size), brush.dual ? reachOne(brush.dual, size * brush.dual.ratio) : 0);
// 一笔画到 target 上：单位 × scale + (ox, oy) = target 的像素。先在一张刚够大的草稿上盖完、挖纸纹（双笔刷的第二支另画一张叠上去），再整笔叠上（或挖掉）。
export function drawStroke(document, target, stroke, scale, ox, oy) {
    const brush = brushOf(stroke.b), box = strokeBounds(stroke.p, reachOf(brush, stroke.s));
    const bx = Math.max(0, Math.floor(box.minX * scale + ox)), by = Math.max(0, Math.floor(box.minY * scale + oy));
    const bw = Math.min(target.width, Math.ceil(box.maxX * scale + ox)) - bx, bh = Math.min(target.height, Math.ceil(box.maxY * scale + oy)) - by;
    if (bw <= 0 || bh <= 0) return;
    scratch = sheetOf(document, scratch, bw, bh);
    const w = Math.min(bw, scratch.width), h = Math.min(bh, scratch.height), ctx = scratch.getContext('2d'), color = stroke.e ? '#000000' : stroke.c;
    paintPass(document, ctx, brush, stroke, color, stroke.s, scale, ox - bx, oy - by, w, h, seedOfStroke(stroke));
    if (brush.dual) {
        dualScratch = sheetOf(document, dualScratch, w, h);
        paintPass(document, dualScratch.getContext('2d'), brush.dual, stroke, color, stroke.s * brush.dual.ratio, scale, ox - bx, oy - by, w, h, seedOfStroke(stroke) ^ 0x5bd1e995);
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.drawImage(dualScratch, 0, 0, w, h, 0, 0, w, h); ctx.restore();
    }
    const out = target.getContext('2d');
    out.save();
    out.globalAlpha = stroke.o; out.globalCompositeOperation = stroke.e ? 'destination-out' : 'source-over';
    out.drawImage(scratch, 0, 0, w, h, bx, by, w, h);
    out.restore();
}

// ── 整层画成位图 ──────────────────────────────────────────────────────
const strokeKey = stroke => `${stroke.b}|${stroke.c}|${stroke.s}|${stroke.o}|${stroke.e ? 1 : 0}|${stroke.p.length}|${stroke.p[0]}|${stroke.p[1]}|${stroke.p.at(-2)}|${stroke.p.at(-1)}`;
const boxKey = sketch => `${sketch.x0},${sketch.y0},${sketch.w},${sketch.h}`;
const fitScale = (sketch, wanted) => Math.max(0.02, Math.min(wanted, MAX_EDGE / Math.max(sketch.w, sketch.h)));
// scale：每个笔画单位几个像素（长边限在 4096 以内）。
export function renderSketch(document, sketch, scale) {
    const s = fitScale(sketch, scale), canvas = canvasOf(document, Math.max(1, Math.ceil(sketch.w * s)), Math.max(1, Math.ceil(sketch.h * s)));
    for (const stroke of sketch.strokes) drawStroke(document, canvas, stroke, s, -sketch.x0 * s, -sketch.y0 * s);
    return canvas;
}
// 框的伸缩（页面 px / 笔画单位），取两向里大的那个：位图按它画，铺进框里不发虚。
const stretchOf = element => Math.max(element.w / element.sketch.w, element.h / element.sketch.h) || 1;
// 编辑页的位图：每页面 px 两个像素，大图层按面积降一档（2、1.5、1、0.75、0.5），免得一层就占几十 MB。
const EDIT_PIXELS = 4_200_000;
function editScale(element) {
    const k = stretchOf(element), area = element.sketch.w * element.sketch.h;
    for (const step of [2, 1.5, 1, 0.75]) if (area * (step * k) ** 2 <= EDIT_PIXELS) return step * k;
    return 0.5 * k;
}
// 编辑页：每个笔迹图层一张画布，记着画到了哪一笔；只是又加了几笔就接着画，框往外扩（整格挪）时把旧图挪过去再接着画，别的情况整层重画。
const layerCache = new Map();
export function sketchCanvas(document, element) {
    const sketch = element.sketch, scale = fitScale(sketch, editScale(element)), keys = sketch.strokes.map(strokeKey);
    let entry = layerCache.get(element.id);
    const prefix = !!entry && entry.scale === scale && keys.length >= entry.keys.length && entry.keys.every((key, index) => key === keys[index]);
    if (prefix && entry.box !== boxKey(sketch)) {
        const dx = (entry.x0 - sketch.x0) * scale, dy = (entry.y0 - sketch.y0) * scale;
        const fits = Number.isInteger(dx) && Number.isInteger(dy) && dx >= 0 && dy >= 0 && entry.x0 + entry.w <= sketch.x0 + sketch.w && entry.y0 + entry.h <= sketch.y0 + sketch.h;
        if (fits) {
            const canvas = canvasOf(document, Math.max(1, Math.ceil(sketch.w * scale)), Math.max(1, Math.ceil(sketch.h * scale)));
            canvas.getContext('2d').drawImage(entry.canvas, dx, dy);
            entry.canvas.width = entry.canvas.height = 0;
            entry = {...entry, canvas, box: boxKey(sketch), x0: sketch.x0, y0: sketch.y0, w: sketch.w, h: sketch.h};
        } else entry = null;
    } else if (!prefix) entry = null;
    if (!entry) {
        const old = layerCache.get(element.id);
        if (old) old.canvas.width = old.canvas.height = 0;
        const canvas = canvasOf(document, Math.max(1, Math.ceil(sketch.w * scale)), Math.max(1, Math.ceil(sketch.h * scale)));
        entry = {canvas, scale, keys: [], box: boxKey(sketch), x0: sketch.x0, y0: sketch.y0, w: sketch.w, h: sketch.h};
    }
    for (let index = entry.keys.length; index < keys.length; index++) drawStroke(document, entry.canvas, sketch.strokes[index], scale, -sketch.x0 * scale, -sketch.y0 * scale);
    entry.keys = keys;
    layerCache.delete(element.id); layerCache.set(element.id, entry);
    for (const [id, item] of layerCache) { if (layerCache.size <= 24) break; item.canvas.width = item.canvas.height = 0; layerCache.delete(id); }
    return entry.canvas;
}
// 导出、单独画图层（效果）用的 data: 图：按（图层, 比例）记最近的几张，笔画没变就不重画。
const urlCache = new Map();
export function sketchUrl(document, element, scale = INK_EDIT_SCALE) {
    const sketch = element.sketch, s = fitScale(sketch, scale * stretchOf(element)), key = `${element.id}|${s}`;
    const sig = `${boxKey(sketch)}|${sketch.strokes.map(strokeKey).join(';')}`, hit = urlCache.get(key);
    if (hit?.sig === sig) return hit.url;
    const canvas = renderSketch(document, sketch, s);
    let url = '';
    try { url = canvas.toDataURL('image/png'); } finally { canvas.width = canvas.height = 0; }
    urlCache.delete(key); urlCache.set(key, {sig, url});
    while (urlCache.size > 12) urlCache.delete(urlCache.keys().next().value);
    return url;
}
export function dropInkCache(id) {
    const entry = layerCache.get(id);
    if (entry) { entry.canvas.width = entry.canvas.height = 0; layerCache.delete(id); }
    for (const key of [...urlCache.keys()]) if (key.startsWith(`${id}|`)) urlCache.delete(key);
}
export function clearInkCaches() {
    for (const entry of layerCache.values()) entry.canvas.width = entry.canvas.height = 0;
    layerCache.clear(); urlCache.clear();
    for (const sheet of [scratch, dualScratch]) if (sheet) sheet.width = sheet.height = 0;
    scratch = dualScratch = null;
}
const canvasReady = new WeakMap();
function hasCanvas(document) {
    if (!canvasReady.has(document)) {
        let ok = false;
        try { const probe = document.createElement('canvas'); ok = typeof probe.getContext === 'function' && !!probe.getContext('2d'); probe.width = probe.height = 0; }
        catch { ok = false; }   // 没有画布的环境（测试用的假 DOM）：笔迹图层只留空框
        canvasReady.set(document, ok);
    }
    return canvasReady.get(document);
}
// 框里放的那张图：编辑页（shareFx）是缓存的画布本身；缩略图（fxScale）另画一张小的；导出与单独画图层是 data: 图（ctx.inkScale 每页面 px 几个像素）。
export function inkNode(document, element, ctx = {}) {
    if (!element.sketch?.strokes?.length || !hasCanvas(document)) return null;
    try {
        let node;
        if (ctx.shareFx) node = sketchCanvas(document, element);
        else if (ctx.fxScale) {
            const k = Math.min(1, ctx.fxScale), sketch = element.sketch;
            node = canvasOf(document, Math.max(1, Math.round(element.w * k)), Math.max(1, Math.round(element.h * k)));
            const cached = layerCache.get(element.id);
            const fresh = cached && cached.box === boxKey(sketch) && cached.keys.length === sketch.strokes.length && cached.keys.at(-1) === strokeKey(sketch.strokes.at(-1));
            const source = fresh ? cached.canvas : renderSketch(document, sketch, k * stretchOf(element));
            node.getContext('2d').drawImage(source, 0, 0, node.width, node.height);
            if (!fresh) source.width = source.height = 0;
        } else {
            node = document.createElement('img');
            node.setAttribute('src', sketchUrl(document, element, Math.min(4, Math.max(1, ctx.inkScale || INK_EDIT_SCALE))));
            node.setAttribute('alt', '');
        }
        node.setAttribute('class', 'qm-ink-art');
        return node;
    } catch (error) { console.warn('[千幕] 书摘成图：笔迹图层没画出来', element.id, error); return null; }
}

// ── 正在画的一笔（编辑页）：边画边盖在一张页面大小的草稿上，每帧按不透明度叠到实时画布上 ──
// scale：实时画布每页面 px 几个像素；点按页面 px。
export function createLiveStroke(document, {b, c, s, o, e, r}, {scale, width, height}) {
    const brush = brushOf(b), sheet = canvasOf(document, width, height), ctx = sheet.getContext('2d');
    const second = brush.dual ? canvasOf(document, width, height) : null;
    let pen = null, dualPen = null, grained = null, dualCopy = null;
    // 第二支的纸纹每帧在一份副本上挖（草稿上的印是一下下累起来的，纸纹只挖一遍）。
    const dualLayer = () => {
        if (!brush.dual.grain) return second;
        dualCopy ??= canvasOf(document, width, height);
        const g = dualCopy.getContext('2d');
        g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(second, 0, 0); g.globalCompositeOperation = 'source-over';
        applyGrain(document, g, width, height, 0, 0, scale, brush.dual);
        return dualCopy;
    };
    return {
        push(x, y, p) {
            const seed = r ?? seedOf(x, y);
            pen ??= inkPen(document, ctx, brush, e ? '#000000' : c, s, scale, 0, 0, seed);
            if (second) dualPen ??= inkPen(document, second.getContext('2d'), brush.dual, e ? '#000000' : c, s * brush.dual.ratio, scale, 0, 0, seed ^ 0x5bd1e995);
            pen.push(x, y, p); dualPen?.push(x, y, p);
        },
        finish() { pen?.finish(); dualPen?.finish(); },
        compose(out) {
            let source = sheet;
            if (brush.grain || second) {
                grained ??= canvasOf(document, width, height);
                const g = grained.getContext('2d');
                g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(sheet, 0, 0); g.globalCompositeOperation = 'source-over';
                if (brush.grain) applyGrain(document, g, width, height, 0, 0, scale, brush);
                if (second) g.drawImage(dualLayer(), 0, 0);
                source = grained;
            }
            out.save(); out.globalAlpha = o; out.globalCompositeOperation = e ? 'destination-out' : 'source-over'; out.drawImage(source, 0, 0); out.restore();
        },
        dispose() { for (const canvas of [sheet, second, grained, dualCopy]) if (canvas) canvas.width = canvas.height = 0; },
    };
}
// 笔刷格子里的小样：一道 S 形，压感由轻到重再到轻。
export function drawBrushPreview(document, canvas, key, color) {
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height, points = [];
    ctx.clearRect(0, 0, w, h);
    for (let index = 0; index <= 40; index++) {
        const t = index / 40;
        points.push(w * (0.12 + 0.76 * t), h * (0.5 - 0.22 * Math.sin(t * Math.PI * 2)), Math.sin(t * Math.PI));
    }
    drawStroke(document, canvas, {b: key, c: color, s: h * 0.36, o: 1, p: points}, 1, 0, 0);
}

// ── 笔刷的图：内置的从 assets/brush/ 读，导入的由调用方从本机读好给进来 ──────
// 图 → 透明度图：笔尖 α＝亮度（白＝颜料），纸纹 α＝1−亮度（白＝留下颜料、黑＝挖掉）。原图透明的地方当黑。
export function alphaCanvas(document, source, {grain = false} = {}) {
    const w = Math.max(1, source.width), h = Math.max(1, source.height), canvas = canvasOf(document, w, h), ctx = canvas.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(source, 0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h), data = image.data;
    for (let index = 0; index < data.length; index += 4) {
        const lum = (data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114) * data[index + 3] / 255;
        data[index] = data[index + 1] = data[index + 2] = 0;
        data[index + 3] = Math.round(grain ? 255 - lum : lum);
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
}
const assetUrl = file => new URL(`../../assets/brush/${file}`, import.meta.url).href;
async function readBitmap(view, url) {
    const response = await view.fetch(url);
    if (!response.ok) throw new Error(`笔刷图 ${response.status}`);
    return view.createImageBitmap(await response.blob());
}
let assetJob = null;
// 调用方在画笔迹之前等它（没读到的先用中软圆头画，下回再读）。
export function loadInkAssets(view = globalThis) {
    if (assetJob) return assetJob;
    const jobs = [];
    for (const item of BUILTIN) {
        const brush = brushes.get(item.key);
        for (const [target, assets] of [[brush, item.assets], [brush?.dual, item.dual?.assets]]) {
            if (!target || !assets) continue;
            for (const [slot, file] of [['tipImage', assets.tip], ['grainImage', assets.grain]]) {
                if (!file) continue;
                jobs.push(readBitmap(view, assetUrl(file)).then(bitmap => {
                    try { target[slot] = alphaCanvas(view.document, bitmap, {grain: slot === 'grainImage'}); } finally { bitmap.close?.(); }
                }));
            }
        }
    }
    assetJob = Promise.allSettled(jobs).then(results => {
        const failed = results.filter(result => result.status === 'rejected');
        if (failed.length) { console.warn('[千幕] 书摘成图：有几张笔刷图没读到，先用圆头代替', failed.map(result => result.reason)); assetJob = null; }
        resetTips(); clearInkCaches();
        return !failed.length;
    });
    return assetJob;
}
function resetTips() { tipShapes.clear(); tipColors.clear(); }

// 导入的笔刷（存在这台设备上）：settings 里记参数与图的编号，图在书摘的图片库里。
export function normalizeUserBrush(raw) {
    if (!isRecord(raw) || !USER_BRUSH_ID.test(String(raw.id))) return null;
    const image = value => typeof value === 'string' && /^img_[\w-]{1,64}$/.test(value) ? value : null;
    return {id: raw.id, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 20) : '导入的笔刷', spec: normalizeBrushSpec(raw.spec),
        size: Math.round(clamp(raw.size, INK_LIMITS.size.min, INK_LIMITS.size.max, 10)), opacity: r2(clamp(raw.opacity, 0.01, 1, 1)),
        tip: image(raw.tip), grain: image(raw.grain), dualTip: image(raw.dualTip), dualGrain: image(raw.dualGrain)};
}
export function normalizeUserBrushes(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).map(normalizeUserBrush).filter(item => item && !seen.has(item.id) && seen.add(item.id)).slice(0, USER_BRUSH_LIMIT);
}
// 这些笔刷用到的图：[编号, 是不是纸纹]。
export const userBrushImages = records => records.flatMap(record => [[record.tip, false], [record.grain, true], [record.dualTip, false], [record.dualGrain, true]]).filter(([id]) => id);
// 换上这一组导入的笔刷。images：图片编号 → 读好的透明度图（alphaCanvas）。
export function setUserBrushes(records, images = new Map()) {
    for (const key of userKeys) brushes.delete(key);
    userKeys.clear(); resetTips(); clearInkCaches();
    for (const record of records) {
        const brush = makeBrush(record.id, record.name, record.spec, {size: record.size, opacity: record.opacity, tipImage: images.get(record.tip) || null,
            grainImage: images.get(record.grain) || null, dual: {tipImage: images.get(record.dualTip) || null, grainImage: images.get(record.dualGrain) || null}});
        brushes.set(record.id, brush); userKeys.add(record.id);
    }
}
