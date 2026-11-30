// 书摘成图 · 动图：认出 GIF／APNG／动图 WebP（只读文件结构，不解码），给导出 GIF 排时间轴、定上限，以及没有 ImageDecoder 时的 GIF 解码与 APNG 拆帧。
// 不碰 DOM，Worker 与测试里都能用。图的类型先由 safeImageBlob 按文件头认过（只会是位图）；这里只多看一步「是不是动的、每帧多久」。

// 存图的上限：动图原样存（不重新编码），超过就按静图存（第一帧）。
// 16MB 与模板文件里每张图的上限相同（存成模板、导出模板文件时动图照样带得走）；边长与静图一样 2560。
export const ANIM_LIMITS = Object.freeze({bytes: 16 * 1048576, edge: 2560, frames: 4000});

// 导出 GIF 的上限（每一项超了都先说明再缩，不悄悄截断）：
// maxMs 一次循环最长 15 秒；minDelay 40ms（每秒至多 25 帧，GIF 的延时单位是 10ms，再快浏览器也放不出）；
// slowDelay 100ms：画面太大时先把帧率降到每秒 10 帧，还不够再按比例缩小；maxFrames 一张至多 300 帧（每秒 25 帧时 12 秒）；
// frameArea 每帧至多 210 万像素（1080 × 1920 的整页）；pixelFrames 会变的那一块 × 帧数至多 1.2 亿像素（合成与编码的工作量，低配手机约一两分钟）；
// targetBytes 估出来的文件至多 24MB（多数聊天与社交平台收得下；照原动图的压缩比估）；
// bytes：编出来超过 96MB 就停（内存保护），提示把尺寸调小。
export const GIF_CAPS = Object.freeze({maxMs: 15000, minDelay: 40, slowDelay: 100, maxFrames: 300, frameArea: 2_100_000, pixelFrames: 120_000_000,
    targetBytes: 24 * 1048576, bytes: 96 * 1048576});

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
const u16le = (bytes, at) => bytes[at] | bytes[at + 1] << 8;
const u24le = (bytes, at) => bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16;
const u32be = (bytes, at) => (bytes[at] << 24 | bytes[at + 1] << 16 | bytes[at + 2] << 8 | bytes[at + 3]) >>> 0;
const u32le = (bytes, at) => (bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24) >>> 0;

// 浏览器的放法：一帧写着 ≤10ms 的按 100ms 放（各家都这样，免得闪烁广告）。编辑页里看到的就是这个速度，导出照它。
export const frameDelay = ms => (Number.isFinite(ms) && ms > 10 ? Math.round(ms) : 100);

// GIF：数图像块、取每帧前面那个图形控制扩展里的延时（单位 10ms）。frames 只数到 ANIM_LIMITS.frames 为止。
function gifInfo(bytes) {
    if (bytes.length < 13 || !/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return null;
    const w = u16le(bytes, 6), h = u16le(bytes, 8), packed = bytes[10];
    let at = 13 + (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0), delay = 0, loops = 1;
    const delays = [];
    const skipBlocks = () => { while (at < bytes.length) { const size = bytes[at++]; if (!size) return true; at += size; } return false; };
    while (at < bytes.length && delays.length < ANIM_LIMITS.frames) {
        const tag = bytes[at++];
        if (tag === 0x3B) break;
        if (tag === 0x21) {
            const label = bytes[at++];
            if (label === 0xF9 && bytes[at] === 4 && at + 5 < bytes.length) delay = u16le(bytes, at + 2) * 10;
            else if (label === 0xFF && bytes[at] === 11 && ascii(bytes, at + 1, at + 12) === 'NETSCAPE2.0' && bytes[at + 12] === 3 && bytes[at + 13] === 1) loops = u16le(bytes, at + 14) || 0;
            if (!skipBlocks()) break;
        } else if (tag === 0x2C) {
            if (at + 9 > bytes.length) break;
            const local = bytes[at + 8];
            at += 9 + (local & 0x80 ? 3 * (1 << ((local & 7) + 1)) : 0) + 1;   // 描述符、局部色表、LZW 起始码长
            if (!skipBlocks()) { delays.push(delay); break; }                    // 截断的最后一帧也算（浏览器照样显示能读出的部分）
            delays.push(delay); delay = 0;
        } else break;   // 认不出的块：后面的不再信
    }
    return {type: 'gif', mime: 'image/gif', w, h, delays, loops};
}

// APNG：acTL 在第一个 IDAT 之前才是动图；每个 fcTL 是一帧（延时 = 分子 / 分母 秒，分母 0 当 100）。
function apngInfo(bytes) {
    if (bytes.length < 33 || bytes[0] !== 0x89 || ascii(bytes, 1, 4) !== 'PNG') return null;
    let at = 8, w = 0, h = 0, animated = false, loops = 1;
    const delays = [];
    while (at + 12 <= bytes.length && delays.length < ANIM_LIMITS.frames) {
        const length = u32be(bytes, at), type = ascii(bytes, at + 4, at + 8), data = at + 8;
        if (data + length + 4 > bytes.length) break;
        if (type === 'IHDR') { w = u32be(bytes, data); h = u32be(bytes, data + 4); }
        else if (type === 'acTL') { animated = true; loops = u32be(bytes, data + 4); }
        else if (type === 'IDAT' && !animated) return {type: 'png', mime: 'image/png', w, h, delays: [], loops: 1};
        else if (type === 'fcTL' && animated && length >= 26) {
            const num = bytes[data + 20] << 8 | bytes[data + 21], den = bytes[data + 22] << 8 | bytes[data + 23] || 100;
            delays.push(Math.round(num * 1000 / den));
        } else if (type === 'IEND') break;
        at = data + length + 4;
    }
    return {type: animated ? 'apng' : 'png', mime: 'image/png', w, h, delays: animated ? delays : [], loops};
}

// 动图 WebP：VP8X 的动画位 + ANIM + 若干 ANMF（每帧延时 24 位毫秒）。
function webpInfo(bytes) {
    if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 12) !== 'WEBP' || ascii(bytes, 12, 16) !== 'VP8X') return null;
    const flags = bytes[20], w = 1 + u24le(bytes, 24), h = 1 + u24le(bytes, 27);
    if (!(flags & 0x02)) return {type: 'webp', mime: 'image/webp', w, h, delays: [], loops: 1};
    let at = 12, loops = 0;
    const delays = [];
    while (at + 8 <= bytes.length && delays.length < ANIM_LIMITS.frames) {
        const type = ascii(bytes, at, at + 4), size = u32le(bytes, at + 4), data = at + 8;
        if (type === 'ANIM' && size >= 6 && data + 6 <= bytes.length) loops = u16le(bytes, data + 4);
        else if (type === 'ANMF' && size >= 16 && data + 16 <= bytes.length) delays.push(u24le(bytes, data + 12));
        at = data + size + (size & 1);
    }
    return {type: 'webp', mime: 'image/webp', w, h, delays, loops};
}

// 字节 → {type: 'gif'|'apng'|'webp', mime, w, h（第一帧／画布尺寸）, delays: [毫秒, 原样], loops（0 = 一直循环）}；
// 不是动图（只有一帧、PNG 没有 acTL、WebP 没有动画位）或结构读不通时返回 null。
export function animationInfo(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 13) return null;
    let info = null;
    try { info = gifInfo(bytes) || apngInfo(bytes) || webpInfo(bytes); }
    catch (error) { if (!(error instanceof RangeError)) throw error; return null; }
    if (!info || info.delays.length < 2 || !(info.w > 0 && info.h > 0)) return null;
    return Object.freeze({...info, bytes: bytes.length, delays: Object.freeze(info.delays)});
}
export const loopMs = info => info.delays.reduce((sum, ms) => sum + frameDelay(ms), 0);
// 一张已按文件头认过的图（safeImageBlob 之后，类型可信）是不是动图：先看开头一段，像的话再整份读进来数帧与延时。
const HEAD_BYTES = 256 * 1024;
export async function readAnimation(blob) {
    if (!blob || !/^image\/(?:gif|png|webp)$/.test(blob.type) || !(blob.size > 0)) return null;
    const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
    if (!looksAnimated(head)) return null;
    return animationInfo(blob.size <= HEAD_BYTES ? head : new Uint8Array(await blob.arrayBuffer()));
}
// 只看文件开头一段（几百 KB）：可能是动图才值得把整份读进来数帧。GIF 一律要细看（静的 GIF 也不大）。
export function looksAnimated(head) {
    if (!(head instanceof Uint8Array) || head.length < 13) return false;
    if (/^GIF8[79]a$/.test(ascii(head, 0, 6))) return true;
    try {
        const png = apngInfo(head);
        if (png) return png.type === 'apng';
        const webp = webpInfo(head);
        return !!webp && !!(head[20] & 0x02);
    } catch (error) { if (!(error instanceof RangeError)) throw error; return false; }
}

// ── 时间轴 ──────────────────────────────────────────────────────────────
// tracks：[{delays}]（页上每个动图一条）。几张动图一起动：一张时取它的一次循环；几张时取各自循环的最小公倍数（不超过上限），
// 否则取最长的那张（短的在里面接着循环）。帧的分界是所有动图换帧的时刻，相距不足 minDelay 的并掉；帧太多时再放宽 minDelay。
// 返回 {total（毫秒）, truncated（超过 maxMs 截到 maxMs）, minDelay（实际用的）, frames: [{at, cs（延时，10ms 为单位）, pick: [每条动图这一帧显示第几帧]}]}。
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
function startsOf(delays) {
    const starts = [];
    let sum = 0;
    for (const ms of delays) { starts.push(sum); sum += frameDelay(ms); }
    return {starts, length: sum};
}
function frameAt(starts, length, at) {
    const t = at % length;
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= t) lo = mid; else hi = mid - 1; }
    return lo;
}
export function planTimeline(tracks, caps = GIF_CAPS, {minDelay = caps.minDelay} = {}) {
    const loops = tracks.map(track => startsOf(track.delays));
    if (!loops.length || loops.some(loop => !(loop.length > 0))) return {total: 0, truncated: false, minDelay, frames: []};
    let total = loops[0].length;
    if (loops.length > 1) {
        const tens = loops.map(loop => Math.max(1, Math.round(loop.length / 10)));
        let lcm = tens[0];
        for (const value of tens.slice(1)) { lcm = lcm / gcd(lcm, value) * value; if (lcm * 10 > caps.maxMs) break; }
        total = lcm * 10 <= caps.maxMs ? lcm * 10 : Math.max(...loops.map(loop => loop.length));
    }
    const truncated = total > caps.maxMs;
    if (truncated) total = caps.maxMs;
    const marks = new Set([0]);
    for (const loop of loops) {
        for (let base = 0; base < total; base += loop.length) for (const start of loop.starts) { if (base + start < total) marks.add(base + start); else break; }
    }
    const sorted = [...marks].sort((a, b) => a - b);
    let gap = Math.max(10, minDelay), kept;
    for (;;) {
        kept = [];
        for (const at of sorted) if (!kept.length || at - kept[kept.length - 1] >= gap) kept.push(at);
        if (kept.length > 1 && total - kept[kept.length - 1] < gap) kept.pop();
        if (kept.length <= caps.maxFrames) break;
        gap = Math.max(gap + 10, Math.ceil(total / caps.maxFrames / 10) * 10);
    }
    const cs = ms => Math.round(ms / 10);
    const frames = kept.map((at, index) => ({at, cs: Math.max(2, cs(index + 1 < kept.length ? kept[index + 1] : total) - cs(at)),
        pick: loops.map(loop => frameAt(loop.starts, loop.length, at))}));
    return {total, truncated, minDelay: gap, frames};
}

// 导出 GIF 的安排：timeline 同上；size：{width, height}（整张导出的像素）；region：会变的那一块在导出尺寸下的面积（像素）。
// 先按上限排时间轴；会变的部分 × 帧数超了，先把帧率降到 slowDelay，还超就整张按比例缩（factor）；整帧面积也有上限。
// 返回 {timeline, factor（≤ 1）, notes: [给用户看的几句], width, height, estimate（大约字节数）}。
// 估大小：第一帧整页，之后每帧只算各动图自己那一块（areas，导出像素），每像素的字节数照原动图文件的压缩比（tracks[i].bytes），没有就按 0.6。
export function planGif(tracks, size, region, caps = GIF_CAPS, {areas = null} = {}) {
    const full = size.width * size.height;
    const perPixel = track => track.bytes > 0 && track.w > 0 && track.h > 0 ? Math.min(0.8, Math.max(0.03, track.bytes / (track.w * track.h * Math.max(1, track.delays.length)))) : 0.6;
    const moving = tracks.reduce((sum, track, index) => sum + (areas?.[index] ?? region / tracks.length) * perPixel(track) * 1.6, 0);
    // k：面积的缩放（factor²）。字节与工作量都大致跟面积成正比。
    const bytesOf = (count, k) => full * k * 0.3 + count * (moving * k + full * k / 1500 + 900) + 1024;
    const workOf = count => count * region;
    let timeline = planTimeline(tracks, caps);
    const over = plan => workOf(plan.frames.length) > caps.pixelFrames || bytesOf(plan.frames.length, 1) > caps.targetBytes;
    if (over(timeline) && timeline.minDelay < caps.slowDelay) {
        // 先降帧率：按超出的比例放宽帧间隔，至多到 slowDelay。
        const ratio = Math.max(workOf(timeline.frames.length) / caps.pixelFrames, bytesOf(timeline.frames.length, 1) / caps.targetBytes);
        const wanted = Math.ceil(timeline.minDelay * ratio / 10) * 10;
        timeline = planTimeline(tracks, caps, {minDelay: Math.min(caps.slowDelay, Math.max(timeline.minDelay + 10, wanted))});
    }
    const count = Math.max(1, timeline.frames.length);
    const factor = Math.min(1, Math.sqrt(caps.frameArea / Math.max(1, full)), Math.sqrt(caps.pixelFrames / Math.max(1, workOf(count))),
        Math.sqrt(caps.targetBytes / Math.max(1, bytesOf(count, 1))));
    const width = Math.max(1, Math.floor(size.width * factor)), height = Math.max(1, Math.floor(size.height * factor));
    const notes = [];
    if (timeline.truncated) notes.push(`动图超过 ${caps.maxMs / 1000} 秒，只导出前 ${caps.maxMs / 1000} 秒`);
    if (timeline.minDelay > caps.minDelay) notes.push(`帧率降到每秒 ${Math.max(1, Math.round(1000 / timeline.minDelay))} 帧`);
    if (factor < 1) notes.push(`动图按比例缩到 ${width} × ${height}`);
    return {timeline, factor, notes, width, height, estimate: Math.round(bytesOf(count, factor * factor))};
}

// ── 没有 ImageDecoder 时：GIF 自己解（LZW 与处置方式），APNG 拆成一帧一张的 PNG 交给浏览器解 ──
function lzwDecode(bytes, at, minSize, out, count) {
    // 先把数据子块拼成一段，再按变长码解。
    const chunks = [];
    let total = 0;
    while (at < bytes.length) { const size = bytes[at++]; if (!size) break; chunks.push(bytes.subarray(at, at + size)); total += size; at += size; }
    const data = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
    const clear = 1 << minSize, end = clear + 1;
    const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
    let size = minSize + 1, mask = (1 << size) - 1, next = end + 1, old = -1, first = 0, bits = 0, acc = 0, pos = 0, written = 0;
    for (let i = 0; i < clear; i++) suffix[i] = i;
    while (written < count) {
        while (bits < size && pos < data.length) { acc |= data[pos++] << bits; bits += 8; }
        if (bits < size) break;
        const code = acc & mask; acc >>>= size; bits -= size;
        if (code === clear) { size = minSize + 1; mask = (1 << size) - 1; next = end + 1; old = -1; continue; }
        if (code === end) break;
        if (old < 0) { out[written++] = suffix[code]; old = code; first = code; continue; }
        let top = 0, current = code;
        if (current >= next) { stack[top++] = first; current = old; }
        while (current > end) { stack[top++] = suffix[current]; current = prefix[current]; }
        first = suffix[current]; stack[top++] = first;
        while (top && written < count) out[written++] = stack[--top];
        if (next < 4096) { prefix[next] = old; suffix[next] = first; next++; if (next === mask + 1 && size < 12) { size++; mask = (1 << size) - 1; } }
        old = code;
    }
    return {at, written};
}

// 逐帧解 GIF：返回一个迭代器，每次给整张画布的 RGBA（同一块内存，下一次会被改写；要留就复制）。
export function* decodeGifFrames(bytes) {
    const info = gifInfo(bytes);
    if (!info) throw new TypeError('不是 GIF');
    const {w, h} = info, packed = bytes[10];
    const global = packed & 0x80 ? bytes.subarray(13, 13 + 3 * (1 << ((packed & 7) + 1))) : null;
    const canvas = new Uint8ClampedArray(w * h * 4);
    let at = 13 + (global ? global.length : 0), gce = {dispose: 0, transparent: -1}, saved = null;
    while (at < bytes.length) {
        const tag = bytes[at++];
        if (tag === 0x3B) return;
        if (tag === 0x21) {
            const label = bytes[at++];
            if (label === 0xF9 && bytes[at] === 4) { const flags = bytes[at + 1]; gce = {dispose: flags >> 2 & 7, transparent: flags & 1 ? bytes[at + 4] : -1}; }
            while (at < bytes.length) { const size = bytes[at++]; if (!size) break; at += size; }
            continue;
        }
        if (tag !== 0x2C || at + 9 > bytes.length) return;
        const x = u16le(bytes, at), y = u16le(bytes, at + 2), fw = u16le(bytes, at + 4), fh = u16le(bytes, at + 6), flags = bytes[at + 8];
        at += 9;
        let table = global;
        if (flags & 0x80) { const length = 3 * (1 << ((flags & 7) + 1)); table = bytes.subarray(at, at + length); at += length; }
        const minSize = bytes[at++];
        const pixels = new Uint8Array(fw * fh);
        ({at} = lzwDecode(bytes, at, Math.min(11, Math.max(2, minSize)), pixels, fw * fh));
        if (gce.dispose === 3) saved = canvas.slice();
        // 隔行存的图：行的先后按四遍（0,8,16… / 4,12… / 2,6… / 1,3…）。
        const rows = flags & 0x40 ? [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([start, step]) => { const list = []; for (let r = start; r < fh; r += step) list.push(r); return list; }) : null;
        for (let r = 0; r < fh; r++) {
            const row = rows ? rows[r] : r, py = y + row;
            if (py >= h) continue;
            for (let c = 0; c < fw; c++) {
                const px = x + c;
                if (px >= w) continue;
                const index = pixels[r * fw + c];
                if (index === gce.transparent || !table || index * 3 + 2 >= table.length) continue;
                const o = (py * w + px) * 4;
                canvas[o] = table[index * 3]; canvas[o + 1] = table[index * 3 + 1]; canvas[o + 2] = table[index * 3 + 2]; canvas[o + 3] = 255;
            }
        }
        yield canvas;
        if (gce.dispose === 2) for (let r = y; r < Math.min(h, y + fh); r++) canvas.fill(0, (r * w + x) * 4, (r * w + Math.min(w, x + fw)) * 4);
        else if (gce.dispose === 3 && saved) canvas.set(saved);
        gce = {dispose: 0, transparent: -1};
    }
}

// CRC-32（PNG 块校验）。
let crcTable = null;
function crc32(bytes, from, to) {
    if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ c >>> 1 : c >>> 1; crcTable[n] = c >>> 0; } }
    let c = 0xFFFFFFFF;
    for (let i = from; i < to; i++) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ c >>> 8;
    return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
    const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
    return out;
}
const SHARED_CHUNKS = new Set(['PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT']);
// APNG → 每帧 {png（一张只含这一帧的 PNG 字节）, x, y, w, h, dispose（0 不动／1 清成透明／2 回到上一帧）, blend（0 覆盖／1 叠上）}。
export function apngFrames(bytes) {
    const frames = [], shared = [];
    let at = 8, ihdr = null, current = null;
    const close = () => { if (current?.data.length) frames.push(current); current = null; };
    while (at + 12 <= bytes.length) {
        const length = u32be(bytes, at), type = ascii(bytes, at + 4, at + 8), data = at + 8;
        if (data + length + 4 > bytes.length) break;
        const body = bytes.subarray(data, data + length);
        if (type === 'IHDR') ihdr = body.slice();
        else if (type === 'fcTL' && length >= 26) {
            close();
            current = {w: u32be(body, 4), h: u32be(body, 8), x: u32be(body, 12), y: u32be(body, 16), dispose: body[24], blend: body[25], data: []};
        } else if (type === 'IDAT' && current) current.data.push(body);
        else if (type === 'fdAT' && current) current.data.push(body.subarray(4));
        else if (type === 'IEND') break;
        else if (SHARED_CHUNKS.has(type)) shared.push(bytes.subarray(at, data + length + 4));   // 色板、透明色、色彩空间：每帧都要带上
        at = data + length + 4;
    }
    close();
    if (!ihdr) return [];
    const signature = bytes.subarray(0, 8), end = chunk('IEND', new Uint8Array(0));
    return frames.map(frame => {
        const head = ihdr.slice(), view = new DataView(head.buffer);
        view.setUint32(0, frame.w); view.setUint32(4, frame.h);
        const parts = [signature, chunk('IHDR', head), ...shared, ...frame.data.map(part => chunk('IDAT', part)), end];
        const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        let offset = 0;
        for (const part of parts) { png.set(part, offset); offset += part.length; }
        return {png, x: frame.x, y: frame.y, w: frame.w, h: frame.h, dispose: frame.dispose, blend: frame.blend};
    });
}
