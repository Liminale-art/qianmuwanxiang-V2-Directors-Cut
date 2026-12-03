// 书摘成图 · 笔迹：压感画笔的数据与画法。
// 一个笔迹图层（kind: ink）的 sketch 记着若干笔：每笔是笔刷、颜色、大小、不透明度、是不是橡皮，和一串点（位置＋压感）。
// 画法：沿着点连成的平滑曲线，按笔刷的笔尖一下下盖印（印距随笔尖大小），压感按笔刷的设定改每一下的大小与浓度；
// 一笔先画在自己的一张画布上（有纹理的笔刷再按纸纹挖掉一些），整笔按不透明度叠上去；橡皮是整笔从图层上挖掉。
// 编辑页、缩略图与导出都用这一套画出的位图（编辑页是画布，导出是 data: 图），铺满图层的框。
import {normalizeHex} from './qianmu-excerpt-template.js';
import {rotatePoint} from './qianmu-excerpt-shape.js';

export const INK_LIMITS = Object.freeze({size: Object.freeze({min: 1, max: 200}), strokes: 1500, points: 6000, total: 150_000});
// 内置笔刷。tip：笔尖的样子；spacing：印距（笔尖直径的几分之一）；sizeMin／flowMin：压感最轻时大小／浓度剩几成；
// flow：每一下的浓度；grain：纸纹挖掉多少（0–1）；spin：每一下随机转个角度（有纹理的笔尖不显出重复）。
export const INK_BRUSHES = Object.freeze([
    {key: 'pen', label: '钢笔', tip: 'hard', spacing: 0.05, sizeMin: 0.3, flow: 1, flowMin: 1},
    {key: 'brush', label: '毛笔', tip: 'hard', spacing: 0.04, sizeMin: 0.04, flow: 1, flowMin: 1},
    {key: 'pencil', label: '铅笔', tip: 'pencil', spacing: 0.12, sizeMin: 0.55, flow: 0.5, flowMin: 0.2, grain: 0.55, spin: true},
    {key: 'marker', label: '马克笔', tip: 'chisel', spacing: 0.05, sizeMin: 0.85, flow: 1, flowMin: 1},
    {key: 'crayon', label: '蜡笔', tip: 'crayon', spacing: 0.1, sizeMin: 0.7, flow: 0.85, flowMin: 0.5, grain: 0.8, spin: true},
    {key: 'air', label: '喷枪', tip: 'soft', spacing: 0.06, sizeMin: 0.9, flow: 0.08, flowMin: 0.015},
].map(Object.freeze));
const BRUSH_MAP = new Map(INK_BRUSHES.map(brush => [brush.key, brush]));
export const brushOf = key => BRUSH_MAP.get(key) || INK_BRUSHES[0];
export const INK_EDIT_SCALE = 2;          // 编辑页里笔迹图层的位图：每页面 px 两个像素
const MAX_EDGE = 4096;
const TIP_SIZES = [16, 32, 64, 128, 256];
const GRAIN_TILE = 128, GRAIN_UNITS = 64;   // 纸纹一块 128 像素，铺在 64 个单位（页面 px）上

const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const r1 = value => Math.round(value * 10) / 10 + 0;
const r2 = value => Math.round(value * 100) / 100 + 0;

// ── 数据 ──────────────────────────────────────────────────────────────
// 一笔：b 笔刷、c 颜色、s 大小（单位同 sketch 的坐标）、o 不透明度、e 橡皮、p 点（x, y, 压感 依次排开）。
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
    const stroke = {b: brushOf(raw.b).key, c: normalizeHex(raw.c, '#222222'), s: r2(clamp(raw.s, 0.2, 2000, 8)), o: r2(clamp(raw.o, 0.01, 1, 1)), p: points};
    if (raw.e === 1 || raw.e === true) stroke.e = 1;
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
export const sketchPoints = sketch => (sketch?.strokes || []).reduce((sum, stroke) => sum + stroke.p.length / 3, 0);
// 还能不能往这一层加一笔（笔数、点数都有上限；满了就另起一层）。
export function sketchRoom(sketch, stroke) {
    return (sketch?.strokes.length || 0) < INK_LIMITS.strokes && sketchPoints(sketch) + stroke.p.length / 3 <= INK_LIMITS.total;
}

// 画笔设置（随书摘设置）：现在是画还是擦，画笔与橡皮各自的笔刷、大小、不透明度，画笔的颜色。
export function normalizeBrushSettings(raw) {
    const value = isRecord(raw) ? raw : {};
    const part = (item, fallback) => {
        const source = isRecord(item) ? item : {};
        return {b: brushOf(source.b ?? fallback.b).key, s: Math.round(clamp(source.s, INK_LIMITS.size.min, INK_LIMITS.size.max, fallback.s)), o: r2(clamp(source.o, 0.01, 1, 1))};
    };
    return {mode: value.mode === 'erase' ? 'erase' : 'draw', draw: {...part(value.draw, {b: 'pen', s: 6}), c: normalizeHex(value.draw?.c, '')},
        erase: part(value.erase, {b: 'air', s: 40})};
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
// dab(x, y, 直径, 浓度)：单位同点的坐标。push 一个个点进来（画的时候边画边盖），finish 收尾到最后一点。
export function createStamper(brush, size, dab) {
    let prev = null, mid = null, carry = 0, px = 0, py = 0, pp = 0;
    const diameter = p => size * (brush.sizeMin + (1 - brush.sizeMin) * p);
    const alpha = p => brush.flow * (brush.flowMin + (1 - brush.flowMin) * p);
    const gap = p => Math.max(0.3, brush.spacing * diameter(p));
    const stamp = (x, y, p) => dab(x, y, diameter(p), alpha(p));
    const to = (qx, qy, qp) => {
        let segment = Math.hypot(qx - px, qy - py);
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
let grainCanvas = null, scratch = null;
function drawTipShape(document, tip, size) {
    const canvas = canvasOf(document, size, size), ctx = canvas.getContext('2d'), r = size / 2;
    if (tip === 'soft') {
        const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
        gradient.addColorStop(0, 'rgba(0,0,0,1)'); gradient.addColorStop(0.35, 'rgba(0,0,0,.72)'); gradient.addColorStop(0.7, 'rgba(0,0,0,.22)'); gradient.addColorStop(1, 'rgba(0,0,0,0)');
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
function tipLevels(document, brush) {
    let levels = tipShapes.get(brush.tip);
    if (levels) return levels;
    if (brush.tip === 'pencil' || brush.tip === 'crayon') {
        // 有纹理的笔尖：大的一档画出来，小的逐档减半缩（不让细节一下子缩没了出锯齿）。
        levels = [drawTipShape(document, brush.tip, TIP_SIZES.at(-1))];
        for (let index = TIP_SIZES.length - 2; index >= 0; index--) {
            const size = TIP_SIZES[index], canvas = canvasOf(document, size, size), ctx = canvas.getContext('2d');
            ctx.imageSmoothingQuality = 'high'; ctx.drawImage(levels[0], 0, 0, size, size);
            levels.unshift(canvas);
        }
    } else levels = TIP_SIZES.map(size => drawTipShape(document, brush.tip, size));
    tipShapes.set(brush.tip, levels);
    return levels;
}
function coloredTip(document, brush, color, pixels) {
    const found = TIP_SIZES.findIndex(size => size >= pixels), index = found < 0 ? TIP_SIZES.length - 1 : found;
    const key = `${brush.tip}|${color}|${index}`;
    let canvas = tipColors.get(key);
    if (canvas) return canvas;
    const shape = tipLevels(document, brush)[index];
    canvas = canvasOf(document, shape.width, shape.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(shape, 0, 0); ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (tipColors.size > 160) tipColors.delete(tipColors.keys().next().value);
    tipColors.set(key, canvas);
    return canvas;
}
// 纸纹：几层平滑的随机起伏叠在一起（四周接得上，铺开看不出接缝），透明度就是这一点挖掉多少。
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
function applyGrain(document, ctx, width, height, ox, oy, scale, depth) {
    const pattern = ctx.createPattern(grainTile(document), 'repeat');
    if (!pattern) return;
    const k = scale * GRAIN_UNITS / GRAIN_TILE;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = depth;
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.fillStyle = pattern; ctx.fillRect(-ox / k, -oy / k, width / k, height / k);
    ctx.restore();
}
const seedOf = (x, y) => (Math.round(x * 10) * 73856093 ^ Math.round(y * 10) * 19349663) | 0;
const seedOfStroke = stroke => seedOf(stroke.p[0], stroke.p[1]);
// 在 ctx 上盖印（单位 × scale + 原点 = 像素）。spin 的笔尖每一下按一串定好的随机数转，重画出来一样。
function inkPen(document, ctx, brush, color, size, scale, ox, oy, seed) {
    const random = rng(seed);
    return createStamper(brush, size, (x, y, d, a) => {
        let s = d * scale;
        if (!(s > 0)) return;
        if (s < 1) { a *= s; s = 1; }
        const tip = coloredTip(document, brush, color, s), cx = x * scale + ox, cy = y * scale + oy;
        ctx.globalAlpha = Math.min(1, a);
        if (brush.spin) {
            const angle = random() * Math.PI * 2, c = Math.cos(angle), n = Math.sin(angle);
            ctx.setTransform(c, n, -n, c, cx, cy); ctx.drawImage(tip, -s / 2, -s / 2, s, s); ctx.setTransform(1, 0, 0, 1, 0, 0);
        } else ctx.drawImage(tip, cx - s / 2, cy - s / 2, s, s);
    });
}
function scratchCanvas(document, w, h) {
    if (!scratch || scratch.width < w || scratch.height < h) {
        if (scratch) scratch.width = scratch.height = 0;
        scratch = canvasOf(document, Math.min(MAX_EDGE, Math.max(w, scratch?.width || 0, 256)), Math.min(MAX_EDGE, Math.max(h, scratch?.height || 0, 256)));
    }
    return scratch;
}
// 一笔画到 target 上：单位 × scale + (ox, oy) = target 的像素。先在一张刚够大的草稿上盖完、挖纸纹，再整笔叠上（或挖掉）。
export function drawStroke(document, target, stroke, scale, ox, oy) {
    const brush = brushOf(stroke.b), reach = stroke.s / 2 + 1;
    const box = strokeBounds(stroke.p, reach);
    const bx = Math.max(0, Math.floor(box.minX * scale + ox)), by = Math.max(0, Math.floor(box.minY * scale + oy));
    const bw = Math.min(target.width, Math.ceil(box.maxX * scale + ox)) - bx, bh = Math.min(target.height, Math.ceil(box.maxY * scale + oy)) - by;
    if (bw <= 0 || bh <= 0) return;
    const sheet = scratchCanvas(document, bw, bh), w = Math.min(bw, sheet.width), h = Math.min(bh, sheet.height), ctx = sheet.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.clearRect(0, 0, w, h);
    const pen = inkPen(document, ctx, brush, stroke.e ? '#000000' : stroke.c, stroke.s, scale, ox - bx, oy - by, seedOfStroke(stroke));
    for (let index = 0; index < stroke.p.length; index += 3) pen.push(stroke.p[index], stroke.p[index + 1], stroke.p[index + 2]);
    pen.finish();
    if (brush.grain) applyGrain(document, ctx, w, h, ox - bx, oy - by, scale, brush.grain);
    const out = target.getContext('2d');
    out.save();
    out.globalAlpha = stroke.o; out.globalCompositeOperation = stroke.e ? 'destination-out' : 'source-over';
    out.drawImage(sheet, 0, 0, w, h, bx, by, w, h);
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
    if (scratch) { scratch.width = scratch.height = 0; scratch = null; }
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
export function createLiveStroke(document, {b, c, s, o, e}, {scale, width, height}) {
    const brush = brushOf(b), sheet = canvasOf(document, width, height), ctx = sheet.getContext('2d');
    let pen = null, grained = null;
    return {
        push(x, y, p) { pen ??= inkPen(document, ctx, brush, e ? '#000000' : c, s, scale, 0, 0, seedOf(x, y)); pen.push(x, y, p); },
        finish() { pen?.finish(); },
        compose(out) {
            let source = sheet;
            if (brush.grain) {
                grained ??= canvasOf(document, width, height);
                const g = grained.getContext('2d');
                g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(sheet, 0, 0); g.globalCompositeOperation = 'source-over';
                applyGrain(document, g, width, height, 0, 0, scale, brush.grain);
                source = grained;
            }
            out.save(); out.globalAlpha = o; out.globalCompositeOperation = e ? 'destination-out' : 'source-over'; out.drawImage(source, 0, 0); out.restore();
        },
        dispose() { sheet.width = sheet.height = 0; if (grained) grained.width = grained.height = 0; },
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
