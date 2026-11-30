// 书摘成图 · 形状几何：矩形、圆、三角、多边形、心形、星形与导入的黑白蒙版。
// 纯计算，不碰 DOM：给出元素框内的路径（画形状、裁图框、羽化蒙版）与外轮廓点；另有图层旋转、双指变换的几何换算。
export const SHAPE_TYPES = Object.freeze(['rect', 'ellipse', 'triangle', 'polygon', 'heart', 'star', 'mask']);
// 图片框可用的形状（蒙版只给形状元素）。
export const FRAME_SHAPES = Object.freeze(['rect', 'ellipse', 'triangle', 'polygon', 'heart', 'star']);
// 「形状」元素（kind: shape）的种类；矩形、圆仍是各自的元素（rect / ellipse），旧稿照旧。
export const FREE_SHAPES = Object.freeze(['triangle', 'polygon', 'heart', 'star', 'mask']);
export const SIDES = Object.freeze({min: 3, max: 60});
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

// ── 页面形状（画布的轮廓）：矩形（不写）、圆角、圆／椭圆、形状菜单里的各种形状或导入的黑白蒙版；形状外透明 ──
export const PAGE_SHAPES = Object.freeze(['rect', 'round', 'ellipse', 'triangle', 'polygon', 'heart', 'star', 'mask']);
export const PAGE_RADIUS = Object.freeze({min: 0, max: 540, value: 72});
export function normalizePageShape(raw) {
    if (!raw || typeof raw !== 'object' || raw.type === 'rect') return null;
    if (raw.type === 'round') return {type: 'round', radius: Math.round(clamp(raw.radius, PAGE_RADIUS.min, PAGE_RADIUS.max, PAGE_RADIUS.value))};
    return normalizeShape(raw, PAGE_SHAPES.filter(type => type !== 'rect' && type !== 'round'));
}
export function roundRectPath(w, h, radius) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    if (!r) return `M0 0H${r2(w)}V${r2(h)}H0Z`;
    return `M${r2(r)} 0H${r2(w - r)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(w)} ${r2(r)}V${r2(h - r)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(w - r)} ${r2(h)}`
        + `H${r2(r)}A${r2(r)} ${r2(r)} 0 0 1 0 ${r2(h - r)}V${r2(r)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(r)} 0Z`;
}
// 页面轮廓的路径（蒙版形状没有路径，返回空串，由蒙版图定形）。
export function pageShapePath(shape, w, h) {
    if (!shape) return '';
    if (shape.type === 'round') return roundRectPath(w, h, shape.radius);
    if (shape.type === 'mask') return '';
    return shapePath(shape, w, h);
}

// 稿里用到的蒙版图（形状元素引用的图片编号）。
export function maskIdsOf(value) {
    const ids = [];
    if (value?.pageShape?.mask?.id) ids.push(value.pageShape.mask.id);
    for (const layout of [...(value?.pages || []), value?.restLayout, value?.first, value?.rest]) {
        for (const element of layout?.elements || []) if (element?.shape?.mask?.id) ids.push(element.shape.mask.id);
    }
    return ids;
}

// ── 图层旋转与双指变换 ─────────────────────────────────────────────────────
// 元素绕自己的中心转（props.rotate，度，与 CSS 的 rotate 同向：正值顺时针）。编辑页与出图用同一条 transform。
const RAD = Math.PI / 180;
// 角度规整到 (-180, 180]；给 snap 时先吸到它的整数倍。
export function normalizeAngle(deg, snap = 0) {
    let value = Number(deg) || 0;
    if (snap > 0) value = Math.round(value / snap) * snap;
    value = ((value + 180) % 360 + 360) % 360 - 180;
    if (value <= -180) value += 360;
    return r2(value) || 0;
}
export function rotatePoint([x, y], deg) {
    const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
    return [x * c - y * s, x * s + y * c];
}
// 转过的框在页面上的外接矩形（吸附、组框、小工具条的位置用它）。
export function rotatedBounds(box, deg) {
    if (!deg) return {x: box.x, y: box.y, w: box.w, h: box.h};
    const c = Math.abs(Math.cos(deg * RAD)), s = Math.abs(Math.sin(deg * RAD));
    const w = box.w * c + box.h * s, h = box.w * s + box.h * c;
    return {x: box.x + box.w / 2 - w / 2, y: box.y + box.h / 2 - h / 2, w, h};
}
// 旋转手柄在框的正上方：指针在中心正上方是 0°，往右转为正。
export function angleFromCenter(center, p) { return Math.atan2(p.y - center.y, p.x - center.x) / RAD + 90; }
// 转过的框拖手柄缩放：把指针位移换到框自己的坐标里，按没转的框改宽高（对边不动），再把中心的挪动转回页面坐标。
// resize(box, dx, dy) 就地改 box 的 x y w h（未旋转时的缩放规则）。
export function resizeRotated(o, deg, dx, dy, resize) {
    const [lx, ly] = rotatePoint([dx, dy], -deg);
    const local = {x: o.x, y: o.y, w: o.w, h: o.h};
    resize(local, lx, ly);
    const [sx, sy] = rotatePoint([local.x + local.w / 2 - (o.x + o.w / 2), local.y + local.h / 2 - (o.y + o.h / 2)], deg);
    return {x: r2(o.x + o.w / 2 + sx - local.w / 2), y: r2(o.y + o.h / 2 + sy - local.h / 2), w: r2(local.w), h: r2(local.h)};
}
// 双指：两指的起点 a0 b0 与现在的 a b → 缩放倍数、转过的角度（度）、两指中点的位移。
export function pinchDelta(a0, b0, a, b) {
    const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y), d = Math.hypot(b.x - a.x, b.y - a.y);
    const turn = normalizeAngle((Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x)) / RAD);
    return {scale: d0 > 0 ? d / d0 : 1, turn, dx: (a.x + b.x - a0.x - b0.x) / 2, dy: (a.y + b.y - a0.y - b0.y) / 2};
}
// 双指等比缩放并转动一个框：绕中心缩放，中心跟着两指中点走（dx dy 换成页面单位后传进来）；最短边不小于 min，最长边不过 max。
export function pinchBox(o, delta, {min = 12, max = 6000} = {}) {
    const short = Math.max(1, Math.min(o.w, o.h)), long = Math.max(1, o.w, o.h);
    const k = Math.min(Math.max(delta.scale, Math.min(1, min / short)), Math.max(1, max / long));
    const w = o.w * k, h = o.h * k, cx = o.x + o.w / 2 + delta.dx, cy = o.y + o.h / 2 + delta.dy;
    return {x: r2(cx - w / 2), y: r2(cy - h / 2), w: r2(w), h: r2(h), scale: k};
}
// 线条的两端（dir -1 是从左下到右上）与反过来由两端定框。
export function lineEndsOf(o) { return o.dir === -1 ? [[o.x, o.y + o.h], [o.x + o.w, o.y]] : [[o.x, o.y], [o.x + o.w, o.y + o.h]]; }
export function lineFromEnds([x1, y1], [x2, y2]) {
    return {x: r2(Math.min(x1, x2)), y: r2(Math.min(y1, y2)), w: r2(Math.abs(x2 - x1)), h: r2(Math.abs(y2 - y1)), dir: (x2 - x1) * (y2 - y1) < 0 ? -1 : 1};
}
// 线条的外框手柄：整条线以对边（对角）为定点等比缩放，长度与方向一起跟着，线宽不变。
// anchor 是定点，ref 是被拖的那个手柄在线条外接框上对应的点，p 是 ref 现在该在的位置（指针减去按下时指针与 ref 的差）：
// 倍数取 p 在「定点→ref」方向上的投影；最短 min、最长 max（页面单位）。
export function scaleLineAbout(o, anchor, ref, p, {min = 4, max = 6000} = {}) {
    const ux = ref.x - anchor.x, uy = ref.y - anchor.y, base = ux * ux + uy * uy;
    const length = Math.hypot(o.w, o.h);
    let k = base > 1e-6 ? ((p.x - anchor.x) * ux + (p.y - anchor.y) * uy) / base : 1;
    if (length > 0) k = Math.min(Math.max(k, min / length), max / length);
    else k = 1;
    return {x: r2(anchor.x + (o.x - anchor.x) * k), y: r2(anchor.y + (o.y - anchor.y) * k), w: r2(o.w * k), h: r2(o.h * k), dir: o.dir === -1 ? -1 : 1};
}
// 线条没有旋转角：双指转动与缩放直接改两端的位置（绕中点）。
export function pinchLine(o, delta, {max = 6000} = {}) {
    const [a, b] = lineEndsOf(o), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    const length = Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])), k = Math.min(delta.scale, max / length);
    const end = ([x, y]) => { const [rx, ry] = rotatePoint([(x - cx) * k, (y - cy) * k], delta.turn); return [cx + delta.dx + rx, cy + delta.dy + ry]; };
    return lineFromEnds(end(a), end(b));
}
