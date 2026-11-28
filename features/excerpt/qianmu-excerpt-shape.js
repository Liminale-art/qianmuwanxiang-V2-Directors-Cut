// 书摘成图 · 形状几何：矩形、圆、三角、多边形、心形、星形与导入的黑白蒙版。
// 纯计算，不碰 DOM：给出元素框内的路径（画形状、裁图框、羽化蒙版）与外轮廓点（正文环绕时逐行算让开的范围）。
export const SHAPE_TYPES = Object.freeze(['rect', 'ellipse', 'triangle', 'polygon', 'heart', 'star', 'mask']);
// 图片框可用的形状（蒙版只给形状元素）。
export const FRAME_SHAPES = Object.freeze(['rect', 'ellipse', 'triangle', 'polygon', 'heart', 'star']);
// 「形状」元素（kind: shape）的种类；矩形、圆仍是各自的元素（rect / ellipse），旧稿照旧。
export const FREE_SHAPES = Object.freeze(['triangle', 'polygon', 'heart', 'star', 'mask']);
export const SIDES = Object.freeze({min: 3, max: 60});
export const WRAP_GAP = Object.freeze({min: 0, max: 200, initial: 16});
const DEFAULT_SIDES = {polygon: 6, star: 5, triangle: 3};
const IMAGE_ID = /^img_[\w-]{1,64}$/;
const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const r2 = value => Math.round(value * 100) / 100;

// allowed：这个元素可用的种类。返回 null 表示「矩形」（图片框不写 shape 就是矩形）。
export function normalizeShape(raw, allowed = SHAPE_TYPES) {
    if (!raw || typeof raw !== 'object' || !allowed.includes(raw.type)) return null;
    const shape = {type: raw.type};
    if (raw.type === 'polygon' || raw.type === 'star') shape.sides = Math.round(clamp(raw.sides, SIDES.min, SIDES.max, DEFAULT_SIDES[raw.type]));
    if (raw.type === 'mask') {
        const mask = raw.mask;
        if (!mask || typeof mask.id !== 'string' || !IMAGE_ID.test(mask.id)) return null;
        shape.mask = {id: mask.id, w: Math.round(clamp(mask.w, 1, 20000, 1)), h: Math.round(clamp(mask.h, 1, 20000, 1))};
    }
    return shape;
}

export function normalizeWrap(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {gap: Math.round(clamp(raw.gap, WRAP_GAP.min, WRAP_GAP.max, WRAP_GAP.initial))};
}

// 一圈点（单位圆上），再按点集的外接框铺满元素框。
function regular(count, startDeg = -90, radii = [1]) {
    const points = [];
    for (let index = 0; index < count * radii.length; index++) {
        const angle = (startDeg + index * 360 / (count * radii.length)) * Math.PI / 180, radius = radii[index % radii.length];
        points.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
    }
    return points;
}
function fitTo(points, x, y, w, h) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [px, py] of points) { minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py); }
    const sx = maxX > minX ? w / (maxX - minX) : 0, sy = maxY > minY ? h / (maxY - minY) : 0;
    return points.map(([px, py]) => [x + (px - minX) * sx, y + (py - minY) * sy]);
}
export function starInner(sides) { return Math.max(0.35, Math.cos(2 * Math.PI / sides) / Math.cos(Math.PI / sides)); }
// 心形：单位框里的四段三次曲线，尖端在底边正中。
const HEART = [[0.5, 1], [[0.2, 0.78], [0, 0.52], [0, 0.3]], [[0, 0.13], [0.13, 0], [0.28, 0]], [[0.39, 0], [0.47, 0.07], [0.5, 0.18]],
    [[0.53, 0.07], [0.61, 0], [0.72, 0]], [[0.87, 0], [1, 0.13], [1, 0.3]], [[1, 0.52], [0.8, 0.78], [0.5, 1]]];
function cubic(a, b, c, d, t) { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; }

// 元素框（宽 w、高 h）里的外轮廓，inset 是向里收的距离（描边画在框内、羽化留出渐隐）。
export function shapePoints(shape, w, h, inset = 0) {
    const type = shape?.type || 'rect';
    const x = inset, y = inset, W = Math.max(0, w - inset * 2), H = Math.max(0, h - inset * 2);
    if (type === 'ellipse') return Array.from({length: 72}, (_, index) => {
        const angle = index / 72 * Math.PI * 2;
        return [x + W / 2 + Math.cos(angle) * W / 2, y + H / 2 + Math.sin(angle) * H / 2];
    });
    if (type === 'triangle') return fitTo(regular(3), x, y, W, H);
    if (type === 'polygon') return fitTo(regular(shape.sides || 6), x, y, W, H);
    if (type === 'star') { const sides = shape.sides || 5; return fitTo(regular(sides, -90, [1, starInner(sides)]), x, y, W, H); }
    if (type === 'heart') {
        const points = [];
        let from = HEART[0];
        for (const [c1, c2, to] of HEART.slice(1)) {
            for (let step = 1; step <= 12; step++) {
                const t = step / 12;
                points.push([cubic(from[0], c1[0], c2[0], to[0], t), cubic(from[1], c1[1], c2[1], to[1], t)]);
            }
            from = to;
        }
        return points.map(([px, py]) => [x + px * W, y + py * H]);
    }
    return [[x, y], [x + W, y], [x + W, y + H], [x, y + H]];
}

// SVG 路径（px，相对元素框左上）。圆与心形用曲线，其余是折线。
export function shapePath(shape, w, h, inset = 0) {
    const type = shape?.type || 'rect';
    const x = inset, y = inset, W = Math.max(0, w - inset * 2), H = Math.max(0, h - inset * 2);
    if (type === 'ellipse') {
        const rx = W / 2, ry = H / 2, cx = x + rx, cy = y + ry;
        return `M${r2(cx - rx)} ${r2(cy)}A${r2(rx)} ${r2(ry)} 0 1 0 ${r2(cx + rx)} ${r2(cy)}A${r2(rx)} ${r2(ry)} 0 1 0 ${r2(cx - rx)} ${r2(cy)}Z`;
    }
    if (type === 'heart') {
        const p = ([px, py]) => `${r2(x + px * W)} ${r2(y + py * H)}`;
        return `M${p(HEART[0])}${HEART.slice(1).map(([c1, c2, to]) => `C${p(c1)} ${p(c2)} ${p(to)}`).join('')}Z`;
    }
    return `M${shapePoints(shape, w, h, inset).map(([px, py]) => `${r2(px)} ${r2(py)}`).join('L')}Z`;
}

// 一条水平带 [ya, yb] 与多边形相交部分的左右范围；不相交返回 null。
export function bandInterval(points, ya, yb) {
    let min = Infinity, max = -Infinity;
    const take = x => { if (x < min) min = x; if (x > max) max = x; };
    for (let index = 0; index < points.length; index++) {
        const [x1, y1] = points[index], [x2, y2] = points[(index + 1) % points.length];
        if (y1 >= ya && y1 <= yb) take(x1);
        if ((y1 < ya) !== (y2 < ya) && y1 !== y2) take(x1 + (x2 - x1) * (ya - y1) / (y2 - y1));
        if ((y1 < yb) !== (y2 < yb) && y1 !== y2) take(x1 + (x2 - x1) * (yb - y1) / (y2 - y1));
    }
    return min <= max ? [min, max] : null;
}

// 一行（框内 y 从 ya 到 yb）去掉被图片占住的范围后剩下的几段，窄于 minWidth 的不要。
// obstacles：[{points（框内坐标）, gap}]。
export function rowSegments(width, ya, yb, obstacles, minWidth = 0) {
    const cuts = [];
    for (const obstacle of obstacles) {
        const range = bandInterval(obstacle.points, ya - obstacle.gap, yb + obstacle.gap);
        if (range) cuts.push([range[0] - obstacle.gap, range[1] + obstacle.gap]);
    }
    cuts.sort((a, b) => a[0] - b[0]);
    const segments = [];
    let at = 0;
    for (const [a, b] of cuts) {
        if (a > at && Math.min(a, width) - at >= minWidth) segments.push({x: r2(at), w: r2(Math.min(a, width) - at)});
        at = Math.max(at, b);
        if (at >= width) break;
    }
    if (width - at >= minWidth) segments.push({x: r2(at), w: r2(width - at)});
    return segments;
}

// 一页上让正文环绕的图片框（可见、开了环绕），给出页面坐标的外轮廓与外接框（已含间距）。
export function wrapObstacles(page) {
    const out = [];
    for (const element of page?.elements || []) {
        if (element.kind !== 'image' || !element.wrap || element.hidden) continue;
        const gap = element.wrap.gap ?? WRAP_GAP.initial;
        const points = shapePoints(element.shape, element.w, element.h).map(([x, y]) => [x + element.x, y + element.y]);
        out.push({id: element.id, gap, points, box: {x: element.x - gap, y: element.y - gap, w: element.w + gap * 2, h: element.h + gap * 2}});
    }
    return out;
}
export function boxesOverlap(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }

// 稿里用到的蒙版图（形状元素引用的图片编号）。
export function maskIdsOf(value) {
    const ids = [];
    for (const layout of [...(value?.pages || []), value?.restLayout, value?.first, value?.rest]) {
        for (const element of layout?.elements || []) if (element?.shape?.mask?.id) ids.push(element.shape.mask.id);
    }
    return ids;
}
