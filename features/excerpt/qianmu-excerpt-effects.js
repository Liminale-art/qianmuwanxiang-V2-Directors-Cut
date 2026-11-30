// 书摘成图 · 图层效果：每种效果是登记表里的一项——名字、图标、参数表（属性页按它画控件）、外扩（效果会画到元素框外多远）
// 与一个纯函数 apply(image, params, ctx)。image 是 {width, height, data: Uint8ClampedArray(RGBA，未预乘)}，返回新的或改过的同样形状。
// 编辑页与导出用同一组函数算同一张图层像素，画面才一致；纯计算，不碰 DOM，测试直接喂小块像素。
// ctx：scale（每页面像素对应多少图像像素：导出 1，拖滑杆时的预览更小）、origin（元素框左上在图像里的位置，像素）、seed（按元素编号定的随机种子）、
// box（元素框在图像里的 {x, y, w, h}，像素；挪动画面的效果在框里只从框里取色）、palette（这份稿色板的颜色值，抖动的「色板」用）。
// 以后加效果只要在 EFFECTS 里加一项（像素运算写进 pixelKernels，名字与效果类型相同）。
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
    // ── 第二、三组共用：元素框、取样、位移场 ─────────────────────────────────
    // 元素框在图里占哪几列几行（像素，含两端）；没给框就是整张图。
    function boxOf({width, height}, box) {
        if (!box) return {x0: 0, y0: 0, x1: width - 1, y1: height - 1};
        const x0 = clamp(Math.ceil(box.x - 1e-3), 0, width - 1), y0 = clamp(Math.ceil(box.y - 1e-3), 0, height - 1);
        return {x0, y0, x1: clamp(Math.floor(box.x + box.w + 1e-3) - 1, x0, width - 1), y1: clamp(Math.floor(box.y + box.h + 1e-3) - 1, y0, height - 1)};
    }
    // 在 (sx, sy) 处双线性取色（按不透明度加权，透明处不把颜色染黑），写进 target[o…o+3]；图外当作透明。
    function sampleInto(data, width, height, sx, sy, target, o) {
        const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < 4; k++) {
            const xx = x0 + (k & 1), yy = y0 + (k >> 1);
            const w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
            if (w <= 0 || xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
            const i = (yy * width + xx) * 4, wa = w * data[i + 3];
            r += data[i] * wa; g += data[i + 1] * wa; b += data[i + 2] * wa; a += wa;
        }
        if (a < 0.5) return;
        target[o] = r / a; target[o + 1] = g / a; target[o + 2] = b / a; target[o + 3] = a;
    }
    // 按 locate(x, y, at) 给的源位置重取每一点。框里的点只从框里取（取到框外就贴着框边取）：
    // 整块不透明的图层（图片、背景、矩形）挪动后边上不会露出透明缝；透明图层框边本来就透明，颜色与形状一起挪。
    function remap(image, box, locate) {
        const {width, height, data} = image, out = makeImage(width, height), target = out.data, b = boxOf(image, box), at = new Float64Array(2);
        for (let y = 0; y < height; y++) {
            const rowIn = y >= b.y0 && y <= b.y1;
            for (let x = 0; x < width; x++) {
                locate(x, y, at);
                let sx = at[0], sy = at[1];
                if (rowIn && x >= b.x0 && x <= b.x1) { sx = clamp(sx, b.x0, b.x1); sy = clamp(sy, b.y0, b.y1); }
                sampleInto(data, width, height, sx, sy, target, (y * width + x) * 4);
            }
        }
        return out;
    }
    // 位移场：每隔 step 像素在页面坐标里算一处位移（displace(页面 x, 页面 y, at) → 页面 px），中间双线性插值，再按它重取。
    // 场在页面坐标里定，所以拖滑杆的小图与原大是同一个形状。
    function fieldWarp(image, {scale = 1, origin = {x: 0, y: 0}, box} = {}, step, displace) {
        const {width, height} = image, gw = Math.floor((width - 1) / step) + 2, gh = Math.floor((height - 1) / step) + 2;
        const fx = new Float32Array(gw * gh), fy = new Float32Array(gw * gh), at = new Float64Array(2);
        for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
            displace((gx * step + 0.5 - origin.x) / scale, (gy * step + 0.5 - origin.y) / scale, at);
            fx[gy * gw + gx] = at[0] * scale; fy[gy * gw + gx] = at[1] * scale;
        }
        return remap(image, box, (x, y, out) => {
            const ux = x / step, uy = y / step, ix = ux | 0, iy = uy | 0, tx = ux - ix, ty = uy - iy, i = iy * gw + ix;
            out[0] = x - ((fx[i] * (1 - tx) + fx[i + 1] * tx) * (1 - ty) + (fx[i + gw] * (1 - tx) + fx[i + gw + 1] * tx) * ty);
            out[1] = y - ((fy[i] * (1 - tx) + fy[i + 1] * tx) * (1 - ty) + (fy[i + gw] * (1 - tx) + fy[i + gw + 1] * tx) * ty);
        });
    }
    // 平滑的值噪声（格点随机、三次过渡），与两层叠加的版本；都在 [0, 1]。
    function valueNoise(x, y, seed) {
        const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi, u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
        const a = hash01(xi, yi, seed), b = hash01(xi + 1, yi, seed), c = hash01(xi, yi + 1, seed), d = hash01(xi + 1, yi + 1, seed);
        return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
    }
    const fbm = (x, y, seed) => valueNoise(x, y, seed) * 0.65 + valueNoise(x * 2 + 5.2, y * 2 + 1.3, seed + 1) * 0.35;
    const variantSeed = (seed, variant) => (seed ^ Math.imul(variant | 0, 0x2c1b3c6d)) | 0;
    const validHex = value => /^#[0-9a-f]{6}$/i.test(value || '');

    // 位图抖动：按颗粒分格（格子从元素框左上起），每格的颜色压到几级（或色板里最近的一色），用有序网格或误差扩散补出中间调。
    // 单色：灰度几级；彩色：三个通道各几级；色板：这份稿的色板（ctx.palette，至少两色，不够就按黑白）。形状（不透明度）照原样。
    const BAYER8 = (() => {
        let m = [0], n = 1;
        while (n < 8) {
            const next = new Array(4 * n * n), w = n * 2;
            for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
                const v = m[y * n + x] * 4;
                next[y * w + x] = v; next[y * w + x + n] = v + 2; next[(y + n) * w + x] = v + 3; next[(y + n) * w + x + n] = v + 1;
            }
            m = next; n = w;
        }
        return m.map(v => (v + 0.5) / 64);
    })();
    function dither(image, {method = 'bayer', colors = 'mono', levels = 2, size = 1}, {scale = 1, origin = {x: 0, y: 0}, palette = []} = {}) {
        const {width, height, data} = image, cell = Math.max(1, Math.round(size * scale));
        const inks = colors === 'palette' ? (Array.isArray(palette) ? palette : []).filter(validHex).map(hexRgb) : [];
        const mode = inks.length >= 2 ? 'palette' : colors === 'color' ? 'color' : 'mono';
        const steps = colors === 'palette' ? 1 : Math.round(clamp(levels, 2, 8)) - 1;
        const ox = Math.round(origin.x), oy = Math.round(origin.y);
        const startX = ((ox % cell) + cell) % cell ? ((ox % cell) + cell) % cell - cell : 0, startY = ((oy % cell) + cell) % cell ? ((oy % cell) + cell) % cell - cell : 0;
        const gw = Math.ceil((width - startX) / cell), gh = Math.ceil((height - startY) / cell), cells = gw * gh;
        const phaseX = Math.round((startX - ox) / cell), phaseY = Math.round((startY - oy) / cell);
        const sum = new Float32Array(cells * 3), weight = new Float32Array(cells), count = new Float32Array(cells);
        const column = new Int32Array(width);
        for (let x = 0; x < width; x++) column[x] = Math.floor((x - startX) / cell);
        for (let y = 0; y < height; y++) {
            const row = Math.floor((y - startY) / cell) * gw;
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4, c = row + column[x], a = data[i + 3];
                sum[c * 3] += data[i] * a; sum[c * 3 + 1] += data[i + 1] * a; sum[c * 3 + 2] += data[i + 2] * a; weight[c] += a; count[c]++;
            }
        }
        // 每格的颜色（未预乘），扩散时误差也加在这里。
        const tone = new Float32Array(cells * 3), solid = new Uint8Array(cells);
        for (let c = 0; c < cells; c++) {
            if (weight[c] / Math.max(1, count[c]) < 8) continue;
            solid[c] = 1;
            const r = sum[c * 3] / weight[c], g = sum[c * 3 + 1] / weight[c], b = sum[c * 3 + 2] / weight[c];
            if (mode === 'mono') tone[c * 3] = tone[c * 3 + 1] = tone[c * 3 + 2] = luma(r, g, b) * 255;
            else { tone[c * 3] = r; tone[c * 3 + 1] = g; tone[c * 3 + 2] = b; }
        }
        const nearest = (r, g, b) => {
            let best = 0, bestD = Infinity;
            for (let k = 0; k < inks.length; k++) {
                const dr = r - inks[k][0], dg = g - inks[k][1], db = b - inks[k][2], d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
                if (d < bestD) { bestD = d; best = k; }
            }
            return inks[best];
        };
        const level = (v, t) => clamp(Math.floor(v / 255 * steps + t), 0, steps) / steps * 255;
        const spread = 255 / Math.max(1, Math.sqrt(inks.length) - 0.4);
        const out = new Uint8ClampedArray(cells * 3), diffuse = method === 'diffuse';
        const push = (c, er, eg, eb, k) => { if (!solid[c]) return; tone[c * 3] += er * k; tone[c * 3 + 1] += eg * k; tone[c * 3 + 2] += eb * k; };
        for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
            const c = gy * gw + gx;
            if (!solid[c]) continue;
            const r = tone[c * 3], g = tone[c * 3 + 1], b = tone[c * 3 + 2];
            const t = diffuse ? 0.5 : BAYER8[((((gy + phaseY) % 8) + 8) % 8) * 8 + ((((gx + phaseX) % 8) + 8) % 8)];
            let q0, q1, q2;
            if (mode === 'palette') {
                const ink = diffuse ? nearest(r, g, b) : nearest(r + (t - 0.5) * spread, g + (t - 0.5) * spread, b + (t - 0.5) * spread);
                q0 = ink[0]; q1 = ink[1]; q2 = ink[2];
            } else { q0 = level(r, t); q1 = mode === 'mono' ? q0 : level(g, t); q2 = mode === 'mono' ? q0 : level(b, t); }
            out[c * 3] = q0; out[c * 3 + 1] = q1; out[c * 3 + 2] = q2;
            if (!diffuse) continue;
            const er = r - q0, eg = g - q1, eb = b - q2;
            if (gx + 1 < gw) push(c + 1, er, eg, eb, 7 / 16);
            if (gy + 1 < gh) {
                if (gx > 0) push(c + gw - 1, er, eg, eb, 3 / 16);
                push(c + gw, er, eg, eb, 5 / 16);
                if (gx + 1 < gw) push(c + gw + 1, er, eg, eb, 1 / 16);
            }
        }
        for (let y = 0; y < height; y++) {
            const row = Math.floor((y - startY) / cell) * gw;
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4, c = row + column[x];
                if (!data[i + 3] || !solid[c]) continue;
                data[i] = out[c * 3]; data[i + 1] = out[c * 3 + 1]; data[i + 2] = out[c * 3 + 2];
            }
        }
        return image;
    }
    // 故障错位：红、蓝通道左右错开一点，再按条高把一些横条整条左右挪。条与挪多少按页面坐标和种子定。
    // 一整行在框两端都不透明（图片、背景）时，挪出框的部分从另一头绕回来，不露透明缝；否则（文字）连形状一起挪。
    function glitch(image, {amount, slice, seed: variant = 1}, {scale = 1, origin = {x: 0, y: 0}, seed = 0, box} = {}) {
        const strength = amount / 100;
        if (!(strength > 0)) return image;
        const {width, height, data} = image, out = makeImage(width, height), target = out.data, b = boxOf(image, box), span = b.x1 - b.x0 + 1;
        const key = variantSeed(seed, variant), shift = 120 * strength * scale, split = Math.round(16 * strength * scale), thinSlice = Math.max(1, slice / 5);
        const offsets = [split, 0, -split], tint = [0, 0, 0];
        for (let y = 0; y < height; y++) {
            const py = (y + 0.5 - origin.y) / scale, big = Math.floor(py / slice), thin = Math.floor(py / thinSlice);
            let offset = 0;
            if (hash01(big, 1, key) < 0.32) offset += (hash01(big, 2, key) * 2 - 1) * shift;
            if (hash01(thin, 3, key) < 0.12) offset += (hash01(thin, 4, key) * 2 - 1) * shift / 3;
            offset = Math.round(offset);
            const row = y * width * 4;
            const wrap = y >= b.y0 && y <= b.y1 && data[row + b.x0 * 4 + 3] >= 250 && data[row + b.x1 * 4 + 3] >= 250;
            for (let x = 0; x < width; x++) {
                const o = row + x * 4, inside = x >= b.x0 && x <= b.x1;
                if (wrap && !inside) { target[o] = data[o]; target[o + 1] = data[o + 1]; target[o + 2] = data[o + 2]; target[o + 3] = data[o + 3]; continue; }
                let alpha = 0;
                tint[0] = tint[1] = tint[2] = 0;
                for (let c = 0; c < 3; c++) {
                    let sx = x - offset - offsets[c];
                    if (wrap) sx = b.x0 + (((sx - b.x0) % span) + span) % span;
                    else if (sx < 0 || sx >= width) continue;
                    const i = row + sx * 4, a = data[i + 3];
                    tint[c] = data[i + c] * a; if (a > alpha) alpha = a;
                }
                if (!alpha) continue;
                target[o] = tint[0] / alpha; target[o + 1] = tint[1] / alpha; target[o + 2] = tint[2] / alpha; target[o + 3] = alpha;
            }
        }
        return out;
    }
    // 孔版叠印：把画面拆成两种油墨各上多少——按光学浓度（两墨浓度相加等于这一点的浓度）解一个最小二乘，
    // 再换成每种墨盖住多大面积（这一墨最深的通道在白纸上深浅一样）。两版各自错开一点、带油墨颗粒，再叠印：
    // 只有一墨处是这一墨的颜色，两墨重叠处两色相乘（正片叠底）。白处不上墨（透出下面），图层透明处也不上墨。
    function riso(image, {ink1 = '', ink2 = '', misreg = 0, grain = 0, cover = 100}, {scale = 1, origin = {x: 0, y: 0}, seed = 0, box} = {}) {
        const {width, height, data} = image, n = width * height;
        const c1 = hexRgb(validHex(ink1) ? ink1 : '#ff48b0'), c2 = hexRgb(validHex(ink2) ? ink2 : '#0078bf');
        const density = Array.from({length: 256}, (_, v) => -Math.log(Math.max(v, 3) / 255));
        const d1 = c1.map(v => density[v]), d2 = c2.map(v => density[v]);
        const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        const a11 = dot(d1, d1), a12 = dot(d1, d2), a22 = dot(d2, d2), det = a11 * a22 - a12 * a12, both = a11 + 2 * a12 + a22;
        const apart = det > 1e-4 * Math.max(1e-9, a11 * a22), k = cover / 100;
        const A1 = new Float32Array(n), A2 = new Float32Array(n);
        // 浓度的倍数 → 面积：最深通道 m 透过 c_m^t，面积 (1 − c_m^t) / (1 − c_m)；白墨就按倍数算。
        // 查表（1024 级）：每点不再算指数。
        const toArea = c => {
            const m = Math.max(3, Math.min(...c)) / 255, table = new Float32Array(1025);
            for (let q = 0; q <= 1024; q++) table[q] = m > 0.999 ? q / 1024 : (1 - Math.exp(q / 1024 * Math.log(m))) / (1 - m);
            return t => table[Math.round(t * 1024)];
        };
        const area1 = toArea(c1), area2 = toArea(c2);
        for (let p = 0; p < n; p++) {
            const i = p * 4, alpha = data[i + 3];
            if (!alpha) continue;
            const D0 = density[data[i]], D1 = density[data[i + 1]], D2 = density[data[i + 2]];
            const b1 = d1[0] * D0 + d1[1] * D1 + d1[2] * D2, b2 = d2[0] * D0 + d2[1] * D1 + d2[2] * D2;
            let x1, x2;
            if (apart) {
                x1 = (b1 * a22 - b2 * a12) / det; x2 = (b2 * a11 - b1 * a12) / det;
                if (x1 < 0) { x1 = 0; x2 = a22 ? b2 / a22 : 0; } else if (x2 < 0) { x2 = 0; x1 = a11 ? b1 / a11 : 0; }
            } else { const total = both > 0 ? (b1 + b2) * 2 / both : 0; x1 = Math.min(1, total); x2 = Math.max(0, total - 1); }
            A1[p] = area1(clamp(x1 * k, 0, 1)) * alpha / 255; A2[p] = area2(clamp(x2 * k, 0, 1)) * alpha / 255;
        }
        const theta = hash01(3, 5, seed) * Math.PI * 2, half = misreg * scale / 2, mx = Math.cos(theta) * half, my = Math.sin(theta) * half;
        const b = boxOf(image, box), speck = grain / 100 * 0.9;
        const take = (map, sx, sy) => {
            const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
            let v = 0;
            for (let q = 0; q < 4; q++) {
                const xx = x0 + (q & 1), yy = y0 + (q >> 1), w = (q & 1 ? fx : 1 - fx) * (q >> 1 ? fy : 1 - fy);
                if (w > 0 && xx >= 0 && yy >= 0 && xx < width && yy < height) v += map[yy * width + xx] * w;
            }
            return v;
        };
        const out = makeImage(width, height), target = out.data;
        for (let y = 0; y < height; y++) {
            const gy = Math.floor((y + 0.5 - origin.y) / scale), rowIn = y >= b.y0 && y <= b.y1;
            for (let x = 0; x < width; x++) {
                let x1 = x - mx, y1 = y - my, x2 = x + mx, y2 = y + my;
                if (rowIn && x >= b.x0 && x <= b.x1) {
                    x1 = clamp(x1, b.x0, b.x1); y1 = clamp(y1, b.y0, b.y1); x2 = clamp(x2, b.x0, b.x1); y2 = clamp(y2, b.y0, b.y1);
                }
                let a1 = take(A1, x1, y1), a2 = take(A2, x2, y2);
                if (a1 + a2 <= 0.002) continue;
                if (speck > 0) {
                    const gx = Math.floor((x + 0.5 - origin.x) / scale);
                    a1 = clamp(a1 * (1 + (hash01(gx, gy, seed + 71) - 0.5) * 2 * speck), 0, 1);
                    a2 = clamp(a2 * (1 + (hash01(gx, gy, seed + 83) - 0.5) * 2 * speck), 0, 1);
                }
                const alpha = 1 - (1 - a1) * (1 - a2);
                if (alpha < 0.002) continue;
                const o = (y * width + x) * 4, only1 = a1 * (1 - a2) / alpha, only2 = a2 * (1 - a1) / alpha, both12 = a1 * a2 / alpha;
                for (let c = 0; c < 3; c++) target[o + c] = only1 * c1[c] + only2 * c2[c] + both12 * c1[c] * c2[c] / 255;
                target[o + 3] = alpha * 255;
            }
        }
        return out;
    }
    // 单通道方框模糊（横竖各一遍，边上按最近的值延伸）。
    function boxBlur1(buffer, width, height, radius) {
        if (radius < 1) return buffer;
        const temp = new Float32Array(buffer.length), inv = 1 / (radius * 2 + 1);
        for (let pass = 0; pass < 2; pass++) {
            const src = pass ? temp : buffer, dst = pass ? buffer : temp, lines = pass ? width : height, length = pass ? height : width;
            const step = pass ? width : 1;
            for (let line = 0; line < lines; line++) {
                const base = pass ? line : line * width, at = p => src[base + clamp(p, 0, length - 1) * step];
                let s = 0;
                for (let k = -radius; k <= radius; k++) s += at(k);
                for (let p = 0; p < length; p++) { dst[base + p * step] = s * inv; s += at(p + radius + 1) - at(p - radius); }
            }
        }
        return buffer;
    }
    // 凹凸：把深浅与形状当作高低（不透明处高、亮处更高），按光照角度算明暗。原色：明暗加在原来的颜色上；灰：只留浮雕的灰。
    // 框里的点只看框里的邻居，整块不透明的图层框边不会多出一道棱；形状边（心形、文字）照样起棱。
    function emboss(image, {angle = 135, depth = 50, tone = 'color'}, {scale = 1, box} = {}) {
        const strength = depth / 100;
        if (!(strength > 0)) return image;
        const {width, height, data} = image, n = width * height, H = new Float32Array(n);
        for (let p = 0; p < n; p++) { const i = p * 4; H[p] = data[i + 3] / 255 * (0.5 + 0.5 * luma(data[i], data[i + 1], data[i + 2])); }
        // 一级台阶模糊后坡度约 1/(2r+1)，乘回去：明暗不随图的缩放变。
        const soft = Math.max(1, Math.round(1.5 * scale));
        boxBlur1(H, width, height, soft);
        const b = boxOf(image, box), rad = angle * Math.PI / 180, lx = Math.cos(rad), ly = -Math.sin(rad), gain = strength * 1.6 * (soft * 2 + 1), grey = tone === 'grey';
        for (let y = 0; y < height; y++) {
            const rowIn = y >= b.y0 && y <= b.y1;
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                if (!data[i + 3]) continue;
                const inside = rowIn && x >= b.x0 && x <= b.x1;
                const xl = inside ? Math.max(b.x0, x - 1) : Math.max(0, x - 1), xr = inside ? Math.min(b.x1, x + 1) : Math.min(width - 1, x + 1);
                const yt = (inside ? Math.max(b.y0, y - 1) : Math.max(0, y - 1)) * width, ym = y * width;
                const yb = (inside ? Math.min(b.y1, y + 1) : Math.min(height - 1, y + 1)) * width;
                const gx = (H[yt + xr] + 2 * H[ym + xr] + H[yb + xr] - H[yt + xl] - 2 * H[ym + xl] - H[yb + xl]) / 8;
                const gy = (H[yb + xl] + 2 * H[yb + x] + H[yb + xr] - H[yt + xl] - 2 * H[yt + x] - H[yt + xr]) / 8;
                const shade = clamp(-(gx * lx + gy * ly) * gain, -1, 1);
                if (grey) data[i] = data[i + 1] = data[i + 2] = 128 + shade * 127;
                else { data[i] += shade * 140; data[i + 1] += shade * 140; data[i + 2] += shade * 140; }
            }
        }
        return image;
    }
    // 笔触：先按笔触大小铺一层长条笔触（颜色取笔触中心，方向顺着画面的边、再随机偏一点），
    // 细节大于零时在和原图差得多的地方再补一层小笔触。笔触有几道明暗不同的笔毛。底下垫着原图，不会漏出透明缝。
    function brush(image, {size = 14, jitter = 20, detail = 50}, {scale = 1, origin = {x: 0, y: 0}, seed = 0} = {}) {
        const {width, height} = image, s = size * scale;
        if (!(s >= 1.5)) return image;
        const base = premultiply(image), out = new Float32Array(base), lum = new Float32Array(width * height);
        for (let p = 0; p < lum.length; p++) lum[p] = (base[p * 4] * 0.299 + base[p * 4 + 1] * 0.587 + base[p * 4 + 2] * 0.114) / 255;
        const passes = [{spacing: 0.62, length: 1.5, half: 0.34, need: -1}];
        if (detail > 0) passes.push({spacing: 0.3, length: 0.8, half: 0.18, need: (1 - detail / 100) * 90 + 6});
        const turn = jitter * Math.PI / 180, tones = new Float32Array(8);
        passes.forEach((pass, layer) => {
            const step = Math.max(2.4, size * pass.spacing), salt = seed + layer * 977;
            const i0 = Math.floor(-origin.x / scale / step) - 1, i1 = Math.ceil((width - origin.x) / scale / step) + 1;
            const j0 = Math.floor(-origin.y / scale / step) - 1, j1 = Math.ceil((height - origin.y) / scale / step) + 1;
            // 落笔先后：一条条横带（约 40 px 高）从上往下，带里用一个大素数把格子打乱成一个排列（不用排序；同样的格子总是同样的先后）。
            // 分带是为了一次只碰一小片内存，几十万笔也快；带与带之间只差在交界处谁盖谁，看不出来。
            const cols = i1 - i0 + 1, band = Math.max(1, Math.round(40 / step));
            const half = s * pass.length / 2, radius = Math.max(0.75, s * pass.half), reach = Math.max(1, Math.round(s * pass.length * 0.4));
            for (let top = j0; top <= j1; top += band) {
                const total = cols * Math.min(band, j1 - top + 1), mix = 2654435761 % total, start = Math.floor(hash01(top, i0, salt + 5) * total);
                for (let n = 0; n < total; n++) {
                    const k = ((n + start) % total) * mix % total, i = i0 + k % cols, j = top + Math.floor(k / cols);
                    // 细节层先看格子中心与原图差得多不多，不多就不落笔（省下大半格子的计算）。
                    if (pass.need >= 0) {
                        const tx = Math.floor(origin.x + (i + 0.5) * step * scale), ty = Math.floor(origin.y + (j + 0.5) * step * scale);
                        if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
                        const ti = (ty * width + tx) * 4;
                        if (Math.abs(base[ti] - out[ti]) + Math.abs(base[ti + 1] - out[ti + 1]) + Math.abs(base[ti + 2] - out[ti + 2]) < pass.need) continue;
                    }
                    const cx = origin.x + (i + 0.5 + (hash01(i, j, salt + 11) - 0.5) * 0.9) * step * scale;
                    const cy = origin.y + (j + 0.5 + (hash01(i, j, salt + 17) - 0.5) * 0.9) * step * scale;
                    const sx = Math.floor(cx), sy = Math.floor(cy);
                    if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
                    const si = (sy * width + sx) * 4, sa = base[si + 3];
                    if (sa < 8) continue;
                    const L = (xx, yy) => lum[clamp(yy, 0, height - 1) * width + clamp(xx, 0, width - 1)];
                    const gx = L(sx + reach, sy) - L(sx - reach, sy), gy = L(sx, sy + reach) - L(sx, sy - reach);
                    const theta = (gx * gx + gy * gy > 1e-4 ? Math.atan2(gy, gx) + Math.PI / 2 : Math.PI / 4) + (hash01(i, j, salt + 23) - 0.5) * 2 * turn;
                    const bristle = Math.floor(hash01(i, j, salt + 29) * 4294967296);
                    for (let t = 0; t < 8; t++) tones[t] = 1 + ((bristle >>> (t * 4) & 15) / 15 - 0.5) * 0.16;
                    paintStroke(out, width, height, cx, cy, Math.cos(theta), Math.sin(theta), half, radius, base[si], base[si + 1], base[si + 2], sa, tones);
                }
            }
        });
        return unpremultiply(out, image);
    }
    // 画一笔：沿 (cos, sin) 方向、半长 half、半宽 radius 的圆头长条，抗锯齿，0.92 的不透明度盖在预乘缓冲上。
    function paintStroke(buf, width, height, cx, cy, cos, sin, half, radius, r, g, b, a, tones) {
        // 抗锯齿到离边 0.5 px 为止，所以外接的斜矩形只放宽 0.5。
        const U = half + radius + 0.5, V = radius + 0.5, ext = Math.abs(sin) * U + Math.abs(cos) * V;
        const y0 = Math.max(0, Math.floor(cy - ext)), y1 = Math.min(height - 1, Math.ceil(cy + ext));
        const flatU = Math.abs(cos) < 1e-6, flatV = Math.abs(sin) < 1e-6;
        for (let y = y0; y <= y1; y++) {
            const dy = y + 0.5 - cy;
            // 这一行里 |u| ≤ U 与 |v| ≤ V 各给出一段 x（u、v 对 x 是一次的），取两段的交。
            let lo = -Infinity, hi = Infinity;
            if (flatU) { if (Math.abs(dy * sin) > U) continue; } else {
                const p = cx + (-U - dy * sin) / cos, q = cx + (U - dy * sin) / cos;
                lo = Math.min(p, q); hi = Math.max(p, q);
            }
            if (flatV) { if (Math.abs(dy * cos) > V) continue; } else {
                const p = cx + (dy * cos - V) / sin, q = cx + (dy * cos + V) / sin;
                lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q));
            }
            const xa = Math.max(0, Math.ceil(lo - 0.5)), xb = Math.min(width - 1, Math.floor(hi - 0.5));
            const first = xa + 0.5 - cx, edge = radius + 0.5, bands = 4 / radius;
            let u = first * cos + dy * sin, v = -first * sin + dy * cos, o = (y * width + xa) * 4;
            for (let x = xa; x <= xb; x++, u += cos, v -= sin, o += 4) {
                const du = (u < 0 ? -u : u) - half, dist = du > 0 ? Math.sqrt(du * du + v * v) : v < 0 ? -v : v;
                if (dist >= edge) continue;
                const k = dist <= radius - 0.5 ? 0.92 : (edge - dist) * 0.92, keep = 1 - k;
                let band = (v * bands + 4) | 0;
                if (band < 0) band = 0; else if (band > 7) band = 7;
                const ink = tones[band] * k;
                buf[o] = r * ink + buf[o] * keep; buf[o + 1] = g * ink + buf[o + 1] * keep;
                buf[o + 2] = b * ink + buf[o + 2] * keep; buf[o + 3] = a * k + buf[o + 3] * keep;
            }
        }
    }
    // 液态：顺着一片平滑的旋涡流（噪声的旋度，不挤不散）把画面推几步，像液体被搅过。尺度是旋涡大小，种子换一种搅法。
    function liquid(image, {strength = 30, size = 160, seed: variant = 1}, ctx = {}) {
        const {scale = 1, seed = 0} = ctx;
        if (!(strength * scale >= 0.3)) return image;
        const key = variantSeed(seed, variant), push = strength / size / 4, e = 0.02;
        const flow = (x, y, at) => {
            const gx = (fbm(x + e, y, key) - fbm(x - e, y, key)) / (2 * e), gy = (fbm(x, y + e, key) - fbm(x, y - e, key)) / (2 * e);
            let vx = gy * 1.4, vy = -gx * 1.4;
            const len = Math.hypot(vx, vy);
            if (len > 1) { vx /= len; vy /= len; }
            at[0] = vx; at[1] = vy;
        };
        const v = [0, 0];
        return fieldWarp(image, ctx, Math.max(2, Math.round(size * scale / 8)), (px, py, at) => {
            let qx = px / size, qy = py / size;
            for (let k = 0; k < 4; k++) { flow(qx, qy, v); qx -= v[0] * push; qy -= v[1] * push; }
            at[0] = px - qx * size; at[1] = py - qy * size;
        });
    }
    // 纹理扭曲：按一张程序纹理推开画面——噪声（碎的起伏）、波浪（横竖两道正弦）、涟漪（从元素框中心一圈圈）。
    function warp(image, {texture = 'noise', amount = 12, size = 60}, ctx = {}) {
        const {scale = 1, seed = 0, origin = {x: 0, y: 0}, box} = ctx;
        if (!(amount * scale >= 0.3)) return image;
        const phase1 = hash01(7, 1, seed) * Math.PI * 2, phase2 = hash01(7, 2, seed) * Math.PI * 2, wave = Math.PI * 2 / size;
        const cx = box ? (box.x + box.w / 2 - origin.x) / scale : (image.width / 2 - origin.x) / scale;
        const cy = box ? (box.y + box.h / 2 - origin.y) / scale : (image.height / 2 - origin.y) / scale;
        const shapes = {
            noise: (px, py, at) => {
                at[0] = amount * clamp((fbm(px / size, py / size, seed + 41) - 0.5) * 3, -1, 1);
                at[1] = amount * clamp((fbm(px / size, py / size, seed + 43) - 0.5) * 3, -1, 1);
            },
            wave: (px, py, at) => { at[0] = amount * Math.sin(py * wave + phase1); at[1] = amount * 0.5 * Math.sin(px * wave + phase2); },
            ripple: (px, py, at) => {
                const dx = px - cx, dy = py - cy, r = Math.hypot(dx, dy);
                if (r < 1e-6) { at[0] = at[1] = 0; return; }
                // 中心附近渐弱到零，中心一点不动（否则方向在中心处一下翻转，挤出一个尖）。
                const d = amount * Math.sin(r * wave - phase1) * Math.min(1, r * 2 / size);
                at[0] = d * dx / r; at[1] = d * dy / r;
            },
        };
        return fieldWarp(image, ctx, Math.max(1, Math.round(size * scale / 8)), shapes[texture] || shapes.noise);
    }
    return {makeImage, hash01, gaussianPremultiplied, mosaic, frost, blur, noise, halftone, dither, glitch, riso, emboss, brush, liquid, warp};
}
const K = pixelKernels();
export const {makeImage, hash01, gaussianPremultiplied} = K;
export function seedOf(text) {
    let hash = 2166136261;
    for (const char of String(text ?? '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
    return hash | 0;
}

// ── 登记表 ─────────────────────────────────────────────────────────────────
// 参数：range（滑杆）、choice（分段按钮，options: [[值, 名字]]）、color（颜色，可引用色板；none 给了名字时可选空串，如网点的「原色」）、
// seed（种子：一个整数，面板上是「换一个」按钮，点一下换成另一个随机数；旧稿里 1–99 的值照旧有效，画出来一样）。
// when(effect)：只在这时显示（如抖动选「色板」时不显示色阶）；值照常规整、存着。
// 登记项的 palette(effect)：这一项要用稿的色板（ctx.palette），色板一改就要重算。
const range = (key, label, min, max, value, unit = 'px', step = 1) => Object.freeze({key, label, kind: 'range', min, max, value, unit, step});
const choice = (key, label, options, value) => Object.freeze({key, label, kind: 'choice', options: Object.freeze(options.map(Object.freeze)), value});
const color = (key, label, value, extra = {}) => Object.freeze({key, label, kind: 'color', value, ...extra});
export const SEED_RANGE = Object.freeze({min: 1, max: 9999});
const seedRange = () => Object.freeze({key: 'seed', label: '种子', kind: 'seed', min: SEED_RANGE.min, max: SEED_RANGE.max, value: 1, step: 1});
// 换一个种子：另一个随机整数（不会与现在的相同）。
export function nextSeed(current, random = Math.random) {
    for (let guard = 0; guard < 8; guard++) {
        const next = SEED_RANGE.min + Math.floor(random() * (SEED_RANGE.max - SEED_RANGE.min + 1));
        if (next !== current) return Math.min(SEED_RANGE.max, next);
    }
    return current >= SEED_RANGE.max ? SEED_RANGE.min : (current || 0) + 1;
}
export const EFFECTS = Object.freeze({
    mosaic: Object.freeze({label: '马赛克', icon: 'fxMosaic', params: Object.freeze([range('cell', '格子', 2, 160, 18)]), spread: () => 0, apply: K.mosaic}),
    frost: Object.freeze({label: '毛玻璃', icon: 'fxFrost', params: Object.freeze([range('blur', '模糊', 0, 40, 6), range('grain', '颗粒', 0, 100, 40, '%'), range('warp', '扭曲', 0, 40, 8)]),
        spread: p => p.blur * 3 + p.warp, apply: K.frost}),
    blur: Object.freeze({label: '模糊', icon: 'fxBlur', params: Object.freeze([range('radius', '半径', 0, 60, 8)]), spread: p => p.radius * 3, apply: K.blur}),
    noise: Object.freeze({label: '噪点', icon: 'fxNoise', params: Object.freeze([range('amount', '强度', 0, 100, 30, '%'), range('size', '颗粒', 1, 12, 1),
        Object.freeze({key: 'tone', label: '颜色', kind: 'choice', options: Object.freeze([['mono', '单色'], ['color', '彩色']]), value: 'mono'})]), spread: () => 0, apply: K.noise}),
    halftone: Object.freeze({label: '网点', icon: 'fxHalftone', params: Object.freeze([range('size', '网点', 3, 80, 10), range('angle', '角度', 0, 90, 45, '°'),
        Object.freeze({key: 'shape', label: '形状', kind: 'choice', options: Object.freeze([['dot', '圆点'], ['line', '线']]), value: 'dot'}),
        color('color', '颜色', '#1d1d1f', {none: '原色'})]), spread: p => p.size, apply: K.halftone}),
    // 第二组
    dither: Object.freeze({label: '位图抖动', icon: 'fxDither', params: Object.freeze([choice('method', '方式', [['bayer', '有序'], ['diffuse', '扩散']], 'bayer'),
        choice('colors', '颜色', [['mono', '单色'], ['color', '彩色'], ['palette', '色板']], 'mono'),
        Object.freeze({...range('levels', '色阶', 2, 8, 2, ''), when: p => p.colors !== 'palette'}), range('size', '颗粒', 1, 12, 2)]),
        spread: () => 0, palette: p => p.colors === 'palette', apply: K.dither}),
    // 外扩：横条最多挪 120 px 的强度倍（粗条）加三分之一（细条），红蓝再各错 16 px 的强度倍（与 glitch 里的数一致）。
    glitch: Object.freeze({label: '故障错位', icon: 'fxGlitch', params: Object.freeze([range('amount', '强度', 0, 100, 30, '%'), range('slice', '条高', 4, 200, 24), seedRange()]),
        spread: p => p.amount / 100 * (120 * 4 / 3 + 16), apply: K.glitch}),
    riso: Object.freeze({label: '孔版叠印', icon: 'fxRiso', params: Object.freeze([color('ink1', '墨一', '#ff48b0'), color('ink2', '墨二', '#0078bf'),
        range('misreg', '错版', 0, 24, 3), range('grain', '颗粒', 0, 100, 40, '%'), range('cover', '墨量', 30, 150, 100, '%')]),
        spread: p => p.misreg / 2, apply: K.riso}),
    emboss: Object.freeze({label: '凹凸', icon: 'fxEmboss', params: Object.freeze([range('angle', '光向', 0, 360, 135, '°'), range('depth', '深度', 0, 100, 50, '%'),
        choice('tone', '颜色', [['color', '原色'], ['grey', '灰']], 'color')]), spread: () => 0, apply: K.emboss}),
    // 第三组
    brush: Object.freeze({label: '笔触', icon: 'fxBrush', params: Object.freeze([range('size', '笔触', 6, 60, 14), range('jitter', '乱向', 0, 90, 20, '°'),
        range('detail', '细节', 0, 100, 50, '%')]), spread: p => p.size * 1.2, apply: K.brush}),
    liquid: Object.freeze({label: '液态', icon: 'fxLiquid', params: Object.freeze([range('strength', '强度', 0, 120, 30), range('size', '尺度', 20, 600, 160), seedRange()]),
        spread: p => p.strength, apply: K.liquid}),
    warp: Object.freeze({label: '纹理扭曲', icon: 'fxWarp', params: Object.freeze([choice('texture', '纹理', [['noise', '噪声'], ['wave', '波浪'], ['ripple', '涟漪']], 'noise'),
        range('amount', '强度', 0, 80, 12), range('size', '尺度', 6, 400, 60)]), spread: p => p.amount, apply: K.warp}),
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
        if (param.kind === 'range' || param.kind === 'seed') {
            const number = Number(value);
            effect[param.key] = Number.isFinite(number) ? Math.round(clamp(number, param.min, param.max) / param.step) * param.step : param.value;
        } else if (param.kind === 'choice') effect[param.key] = param.options.some(([key]) => key === value) ? value : param.value;
        else if (param.kind === 'color') {
            effect[param.key] = normalizeHex(value) || (param.none ? '' : param.value);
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
// 色板的颜色值（ctx.palette）：只给用色板的效果。
export const paletteColors = palette => (Array.isArray(palette) ? palette : []).map(slot => normalizeHex(slot?.color)).filter(Boolean);
export const usesPalette = effects => activeEffects(effects).some(effect => EFFECTS[effect.type].palette?.(effect));
// 只含会影响像素的部分（不含编号、开关关着的项），做缓存的键；有效果用色板时并上色板的颜色。
export function effectsKey(effects, palette) {
    const list = activeEffects(effects).map(effect => [effect.type, ...EFFECTS[effect.type].params.map(param => effect[param.key])]);
    if (usesPalette(effects)) list.push(paletteColors(palette));
    return JSON.stringify(list);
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
