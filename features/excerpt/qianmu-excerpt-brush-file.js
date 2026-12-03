// 书摘成图 · 笔刷文件：读 Procreate 的 .brush／.brushset（zip：Brush.archive 参数、Shape.png 笔尖、Grain.png 纸纹，双笔刷在 Sub01/ 里）。
// Brush.archive 是二进制 plist（NSKeyedArchiver）；这里只取画法用得上的几项，按千幕的笔刷引擎换算（近似，不是一一对应）。
// 引用 Procreate 自带图（bundledShapePath 等）的笔刷，文件里没有那张图，按名字换成内置的圆头、纸纹。
// 纯计算部分（plist、换算）不碰 DOM；读 zip 与把图做成笔尖、纸纹在 readBrushFile／bakeBrushImages 里（要浏览器）。

const MAGIC = 'bplist00';
// ── 二进制 plist ──────────────────────────────────────────────────────
// 返回顶层对象：字典是普通对象，UID 是 {uid: n}，数据是 Uint8Array，日期是 Date。
export function parseBinaryPlist(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (data.length < 40 || String.fromCharCode(...data.subarray(0, 8)) !== MAGIC) throw new Error('不是二进制 plist');
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength), end = data.length - 32;
    const uint = (at, size) => { let value = 0; for (let index = 0; index < size; index++) value = value * 256 + data[at + index]; return value; };
    const offsetSize = data[end + 6], refSize = data[end + 7], count = uint(end + 8, 8), top = uint(end + 16, 8), table = uint(end + 24, 8);
    if (!offsetSize || !refSize || count > 1_000_000 || table + count * offsetSize > end) throw new Error('plist 目录坏了');
    const offsets = Array.from({length: count}, (_, index) => uint(table + index * offsetSize, offsetSize));
    const cache = new Map(), active = new Set();
    function length(at, low) {
        if (low !== 0xf) return {n: low, at: at + 1};
        const marker = data[at + 1], size = 1 << (marker & 0xf);
        if (marker >> 4 !== 1) throw new Error('plist 长度坏了');
        return {n: uint(at + 2, size), at: at + 2 + size};
    }
    function object(ref) {
        if (ref >= count) throw new Error('plist 引用越界');
        if (cache.has(ref)) return cache.get(ref);
        if (active.has(ref)) throw new Error('plist 引用成环');
        active.add(ref);
        const at = offsets[ref], marker = data[at], high = marker >> 4, low = marker & 0xf;
        let value;
        if (high === 0) value = low === 8 ? false : low === 9 ? true : null;
        else if (high === 1) { const size = 1 << low; value = size === 8 ? Number(view.getBigInt64(at + 1)) : uint(at + 1, size); }
        else if (high === 2) value = low === 2 ? view.getFloat32(at + 1) : view.getFloat64(at + 1);
        else if (high === 3) value = new Date(Date.UTC(2001, 0, 1) + view.getFloat64(at + 1) * 1000);
        else if (high === 4) { const {n, at: from} = length(at, low); value = data.slice(from, from + n); }
        else if (high === 5) { const {n, at: from} = length(at, low); value = String.fromCharCode(...data.subarray(from, from + n)); }
        else if (high === 6) { const {n, at: from} = length(at, low); let text = ''; for (let index = 0; index < n; index++) text += String.fromCharCode(view.getUint16(from + index * 2)); value = text; }
        else if (high === 8) value = {uid: uint(at + 1, low + 1)};
        else if (high === 0xa || high === 0xc) { const {n, at: from} = length(at, low); value = Array.from({length: n}, (_, index) => object(uint(from + index * refSize, refSize))); }
        else if (high === 0xd) {
            const {n, at: from} = length(at, low); value = {};
            for (let index = 0; index < n; index++) value[String(object(uint(from + index * refSize, refSize)))] = object(uint(from + (n + index) * refSize, refSize));
        } else throw new Error(`plist 不认得的类型 ${marker}`);
        active.delete(ref); cache.set(ref, value);
        return value;
    }
    return object(top);
}
// NSKeyedArchiver：从 $top.root 起，get(key) 取出根对象的一项（UID 换成对象，NSString 换成字，'$null' 是 null）。
export function keyedRoot(plist) {
    const objects = plist?.$objects, root = plist?.$top?.root;
    if (!Array.isArray(objects) || !root || typeof root.uid !== 'number') throw new Error('不是笔刷参数');
    const resolve = value => {
        if (value && typeof value === 'object' && typeof value.uid === 'number') value = objects[value.uid];
        if (value === '$null') return null;
        if (value && typeof value === 'object' && typeof value['NS.string'] === 'string') return value['NS.string'];
        return value;
    };
    const node = resolve(root);
    if (!node || typeof node !== 'object') throw new Error('不是笔刷参数');
    return key => resolve(node[key]);
}

// ── 换算成千幕的笔刷 ──────────────────────────────────────────────────
const num = (value, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const r3 = value => Math.round(value * 1000) / 1000 + 0;
// Procreate 自带图的名字 → 内置笔尖／纸纹。
function bundledTip(path) {
    const name = String(path || '').toLowerCase();
    if (!name) return null;
    if (name.includes('soft') || name.includes('airbrush')) return 'soft';
    if (name.includes('medium')) return 'medium';
    if (name.includes('hard') || name.includes('round')) return 'hard';
    return 'pencil';
}
const bundledGrain = path => { const name = String(path || '').toLowerCase(); return name && !name.includes('blank'); };
// get：keyedRoot 给的取值函数；hasShape／hasGrain：文件里带没带笔尖、纸纹图。返回 {spec, size, opacity, shapeInverted, grainTone}。
export function procreateSpec(get, {hasShape = false, hasGrain = false} = {}) {
    const tip = hasShape ? 'image' : bundledTip(get('bundledShapePath')) || 'medium';
    const grainImage = hasGrain, grainPaper = !hasGrain && bundledGrain(get('bundledGrainPath'));
    const spec = {
        tip,
        spacing: r3(clamp(0.03 + num(get('plotSpacing')) * 2.5, 0.02, 1.5)),
        sizeMin: r3(1 - clamp(num(get('dynamicsPressureSize')), 0, 1)),
        flow: r3(clamp(num(get('dynamicsGlazedFlow'), 1), 0.02, 1)),
        flowMin: r3(1 - clamp(num(get('dynamicsPressureOpacity')), 0, 1)),
        jitter: r3(clamp(num(get('plotJitter')), 0, 2)),
        jitterSize: r3(clamp(num(get('dynamicsJitterSize')), 0, 1)),
        jitterOpacity: r3(clamp(num(get('dynamicsJitterOpacity')), 0, 1)),
        scatter: r3(clamp(num(get('shapeScatter')), 0, 1)),
        spin: get('shapeRandomise') === true,
        follow: r3(clamp(num(get('shapeRotation')), -1, 1)),
        count: Math.round(clamp(1 + num(get('shapeCount')) * 15, 1, 8)),
    };
    const depth = grainImage || grainPaper ? r3(clamp(num(get('grainDepth'), 1), 0, 1)) : 0;
    // 自带的纸纹图一块按 textureScale 铺；换成内置纸纹的铺得细些（内置纸纹起伏大，铺大了成斑块）。
    if (depth > 0) { spec.grain = depth; spec.grainKind = grainImage ? 'image' : 'paper'; spec.grainScale = grainImage ? Math.round(clamp(num(get('textureScale'), 1) * 160, 48, 1024)) : Math.round(clamp(num(get('textureScale'), 1) * 48, 24, 256)); }
    const min = num(get('minSize')), max = num(get('maxSize'), 1), at = clamp(num(get('paintSize'), 0.5), 0, 1);
    return {
        spec,
        size: Math.round(clamp((min + (max - min) * at) * 60, 1, 200)),
        opacity: r3(clamp(num(get('paintOpacity'), 1), 0.01, 1)),
        shapeInverted: get('shapeInverted') === true,
        grainTone: {inverted: get('textureInverted') === true, brightness: num(get('textureBrightness')), contrast: num(get('textureContrast'))},
        name: typeof get('name') === 'string' ? get('name').trim().slice(0, 20) : '',
    };
}
// 一个笔刷目录（zip 里的前缀）：主笔刷与 Sub01（双笔刷的第二支）。entries：路径 → 读出字节的函数。
export async function readBrushFolder(prefix, entries) {
    const bytes = path => entries.get(prefix + path)?.();
    const archive = await bytes('Brush.archive');
    if (!archive) return null;
    const shape = await bytes('Shape.png') || null, grain = await bytes('Grain.png') || null;
    const main = procreateSpec(keyedRoot(parseBinaryPlist(archive)), {hasShape: !!shape, hasGrain: !!grain});
    let dual = null;
    const subArchive = await bytes('Sub01/Brush.archive');
    if (subArchive) {
        const subShape = await bytes('Sub01/Shape.png') || null, subGrain = await bytes('Sub01/Grain.png') || null;
        const sub = procreateSpec(keyedRoot(parseBinaryPlist(subArchive)), {hasShape: !!subShape, hasGrain: !!subGrain});
        dual = {...sub, shape: subShape, grain: subGrain, ratio: r3(clamp(sub.size / Math.max(1, main.size), 0.1, 4))};
    }
    return {...main, shape, grain, dual};
}
// 读 .brush（一个笔刷）或 .brushset（几个笔刷各在一个目录里）。zip：zip-js 模块（调用方按需载入）。返回笔刷列表（图是 PNG 字节）。
export async function readBrushFile(file, zip, {limit = 24} = {}) {
    const reader = new zip.ZipReader(new zip.BlobReader(file), {useWebWorkers: false});
    try {
        const entries = new Map();
        let total = 0;
        for (const entry of await reader.getEntries()) {
            if (entry.directory || !/(^|\/)(Sub01\/)?(Brush\.archive|Shape\.png|Grain\.png)$/.test(entry.filename) || /\/Reset\//.test(entry.filename)) continue;
            total += entry.uncompressedSize || 0;
            if (total > 80 * 1024 * 1024) throw new Error('笔刷文件太大');
            entries.set(entry.filename, () => entry.getData(new zip.Uint8ArrayWriter(), {useWebWorkers: false}));
        }
        const prefixes = [...new Set([...entries.keys()].map(path => path.match(/^(.*?)(Sub01\/)?Brush\.archive$/)?.[1]).filter(value => value !== undefined && value !== null))]
            .filter(prefix => !prefix.endsWith('Sub01/')).slice(0, limit);
        const brushes = [];
        for (const prefix of prefixes) { const brush = await readBrushFolder(prefix, entries); if (brush) brushes.push(brush); }
        return brushes;
    } finally { await reader.close(); }
}

// ── 图做成千幕的笔尖、纸纹（浏览器）────────────────────────────────────
// 笔尖：按亮度（原图透明处当黑；shapeInverted 先反过来）裁到有颜料的一块、居中成方，缩到 256 灰度图（白＝颜料）；
// 返回裁下的边长占原图的比例（笔刷大小按它缩，画出来与原来一样大）。纸纹：缩到 512，按反相、亮度、对比度调好（白＝留下颜料）。
const TIP_EDGE = 256, GRAIN_EDGE = 512, DECODE_EDGE = 2048;
async function decodePng(view, bytes) {
    const probe = await view.createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    const edge = Math.max(probe.width, probe.height);
    if (edge <= DECODE_EDGE) return probe;
    const k = DECODE_EDGE / edge, w = Math.max(1, Math.round(probe.width * k)), h = Math.max(1, Math.round(probe.height * k));
    try { return await view.createImageBitmap(probe, {resizeWidth: w, resizeHeight: h, resizeQuality: 'high'}); } finally { probe.close?.(); }
}
function grayPixels(document, bitmap, w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bitmap, 0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h), values = new Float32Array(w * h);
    for (let index = 0; index < values.length; index++) {
        const at = index * 4;
        values[index] = (image.data[at] * 0.299 + image.data[at + 1] * 0.587 + image.data[at + 2] * 0.114) / 255;
    }
    return {canvas, ctx, image, values};
}
const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('笔刷图没存成')), 'image/png'));
function writeGray(sheet, values) {
    const data = sheet.image.data;
    for (let index = 0; index < values.length; index++) { const v = Math.round(values[index] * 255); data[index * 4] = data[index * 4 + 1] = data[index * 4 + 2] = v; data[index * 4 + 3] = 255; }
    sheet.ctx.putImageData(sheet.image, 0, 0);
}
async function bakeTip(view, bytes, inverted) {
    const bitmap = await decodePng(view, bytes);
    try {
        const w = bitmap.width, h = bitmap.height, sheet = grayPixels(view.document, bitmap, w, h);
        let minX = w, minY = h, maxX = -1, maxY = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const index = y * w + x;
            if (inverted) sheet.values[index] = 1 - sheet.values[index];
            if (sheet.values[index] > 8 / 255) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
        }
        writeGray(sheet, sheet.values);
        if (maxX < 0) { minX = minY = 0; maxX = w - 1; maxY = h - 1; }
        const cx = (minX + maxX + 1) / 2, cy = (minY + maxY + 1) / 2, half = Math.max(maxX + 1 - minX, maxY + 1 - minY) / 2 * 1.06;
        const out = view.document.createElement('canvas');
        out.width = out.height = TIP_EDGE;
        const ctx = out.getContext('2d');
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, TIP_EDGE, TIP_EDGE);
        ctx.imageSmoothingQuality = 'high';
        const k = TIP_EDGE / (half * 2);
        ctx.drawImage(sheet.canvas, (half - cx) * k, (half - cy) * k, w * k, h * k);
        sheet.canvas.width = sheet.canvas.height = 0;
        return {blob: await toBlob(out), w: TIP_EDGE, h: TIP_EDGE, ratio: Math.min(4, half * 2 / Math.max(w, h))};
    } finally { bitmap.close?.(); }
}
async function bakeGrain(view, bytes, tone) {
    const bitmap = await decodePng(view, bytes);
    try {
        const sheet = grayPixels(view.document, bitmap, GRAIN_EDGE, GRAIN_EDGE), contrast = 1 + (tone?.contrast || 0), lift = (tone?.brightness || 0) * 0.5;
        for (let index = 0; index < sheet.values.length; index++) {
            const v = tone?.inverted ? 1 - sheet.values[index] : sheet.values[index];
            sheet.values[index] = Math.min(1, Math.max(0, (v - 0.5) * contrast + 0.5 + lift));
        }
        writeGray(sheet, sheet.values);
        return {blob: await toBlob(sheet.canvas), w: GRAIN_EDGE, h: GRAIN_EDGE};
    } finally { bitmap.close?.(); }
}
// readBrushFile 给的一支笔刷 → {tip, grain, dualTip, dualGrain}（各是 {blob, w, h} 或 null）与按笔尖裁切换算过的 size、dual ratio。
export async function bakeBrushImages(view, brush) {
    const tip = brush.shape ? await bakeTip(view, brush.shape, brush.shapeInverted) : null;
    const grain = brush.grain && brush.spec.grainKind === 'image' ? await bakeGrain(view, brush.grain, brush.grainTone) : null;
    const dual = brush.dual;
    const dualTip = dual?.shape ? await bakeTip(view, dual.shape, dual.shapeInverted) : null;
    const dualGrain = dual?.grain && dual.spec.grainKind === 'image' ? await bakeGrain(view, dual.grain, dual.grainTone) : null;
    const size = Math.max(1, Math.min(200, Math.round(brush.size * (tip?.ratio ?? 1))));
    const ratio = dual ? Math.min(4, Math.max(0.1, dual.ratio * (dualTip?.ratio ?? 1) / (tip?.ratio ?? 1))) : null;
    return {tip, grain, dualTip, dualGrain, size, ratio};
}
