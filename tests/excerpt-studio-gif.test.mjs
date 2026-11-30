// 书摘成图 · 动图：文件结构认动图、时间轴与上限、GIF 编码（透明一位、只写变的部分、清屏）、兜底解码、分段合成的判断、图库取图。
import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync, inflateSync} from 'node:zlib';
import * as gifenc from '../vendor/gifenc-1.0.3/gifenc.esm.js';
import {animationInfo, looksAnimated, readAnimation, frameDelay, loopMs, planTimeline, planGif, decodeGifFrames, apngFrames, GIF_CAPS, ANIM_LIMITS}
    from '../features/excerpt/qianmu-excerpt-anim.js';
import {createGifCore} from '../features/excerpt/qianmu-excerpt-gif-core.js';
import {gifComposition, gifRuns, gifRegion, planPageGif} from '../features/excerpt/qianmu-excerpt-gif.js';
import {safeImageBlob, sniffImageType} from '../features/reader/qianmu-reader-media.js';
import {fetchGalleryImage} from '../features/excerpt/qianmu-excerpt-host.js';
import {normalizeExportChoice} from '../features/excerpt/qianmu-excerpt-export.js';

// ── 测试用的小图 ──
// 解码器每帧给同一块内存：取一帧就复制一份。
const framesOf = bytes => { const list = []; for (const frame of decodeGifFrames(bytes)) list.push([...frame]); return list; };
function solid(w, h, rgba) { const data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) data.set(rgba, i * 4); return data; }
function gifOf(frames, {w = 8, h = 6, delays = frames.map(() => 100)} = {}) {
    const core = createGifCore({width: w, height: h, gifenc});
    frames.forEach((data, index) => core.frame({x: 0, y: 0, w, h}, data, delays[index] / 10));
    return core.finish();
}
const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ c >>> 1 : c >>> 1; return c >>> 0; });
const crc = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = crcTable[(c ^ b) & 0xFF] ^ c >>> 8; return (c ^ 0xFFFFFFFF) >>> 0; };
function pngChunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}
const u32 = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
// 2×2 RGBA 的 APNG：两帧，第二帧只改右下角一个 1×1 的块。
function apngOf({animated = true, delays = [[1, 10], [3, 20]]} = {}) {
    const ihdr = Buffer.concat([u32(2, 2), Buffer.from([8, 6, 0, 0, 0])]);
    const raw = rows => deflateSync(Buffer.from(rows.flatMap(row => [0, ...row])));
    const full = raw([[255, 0, 0, 255, 255, 0, 0, 255], [255, 0, 0, 255, 255, 0, 0, 255]]), patch = raw([[0, 0, 255, 255]]);
    const fctl = (seq, w, h, x, y, [num, den]) => Buffer.concat([u32(seq, w, h, x, y), Buffer.from([num >> 8, num & 255, den >> 8, den & 255, 0, 0])]);
    const parts = [Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), pngChunk('IHDR', ihdr)];
    if (animated) parts.push(pngChunk('acTL', u32(2, 0)), pngChunk('fcTL', fctl(0, 2, 2, 0, 0, delays[0])));
    parts.push(pngChunk('IDAT', full));
    if (animated) parts.push(pngChunk('fcTL', fctl(1, 1, 1, 1, 1, delays[1])), pngChunk('fdAT', Buffer.concat([u32(2), patch])));
    parts.push(pngChunk('IEND', Buffer.alloc(0)));
    return new Uint8Array(Buffer.concat(parts));
}
// 动图 WebP 的外壳（VP8X 动画位、ANIM、两个 ANMF）：只测结构，不含真的图像数据。
function webpOf({animated = true, durations = [80, 120]} = {}) {
    const chunk = (type, data) => { const pad = data.length & 1; const b = Buffer.alloc(8 + data.length + pad); b.write(type, 0, 'latin1'); b.writeUInt32LE(data.length, 4); Buffer.from(data).copy(b, 8); return b; };
    const u24 = v => [v & 255, v >> 8 & 255, v >> 16 & 255];
    const vp8x = chunk('VP8X', Buffer.from([animated ? 0x12 : 0x10, 0, 0, 0, ...u24(39), ...u24(29)]));
    const frames = durations.map(ms => chunk('ANMF', Buffer.from([...u24(0), ...u24(0), ...u24(39), ...u24(29), ...u24(ms), 0])));
    const body = Buffer.concat([Buffer.from('WEBP'), vp8x, ...(animated ? [chunk('ANIM', Buffer.from([0, 0, 0, 0, 0, 0])), ...frames] : [])]);
    const head = Buffer.alloc(8); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length, 4);
    return new Uint8Array(Buffer.concat([head, body]));
}

test('animated GIF, APNG and animated WebP are recognised from their structure; stills and broken files are not', () => {
    const red = solid(8, 6, [255, 0, 0, 255]), blue = solid(8, 6, [0, 0, 255, 255]);
    const gif = animationInfo(gifOf([red, blue, red], {delays: [100, 50, 200]}));
    assert.equal(gif.type, 'gif'); assert.equal(gif.mime, 'image/gif');
    assert.deepEqual([gif.w, gif.h, [...gif.delays], gif.loops], [8, 6, [100, 50, 200], 0]);
    assert.equal(animationInfo(gifOf([red])), null, 'a one-frame GIF is a still');
    const apng = animationInfo(apngOf());
    assert.deepEqual([apng.type, apng.mime, apng.w, apng.h, [...apng.delays]], ['apng', 'image/png', 2, 2, [100, 150]]);
    assert.equal(animationInfo(apngOf({animated: false})), null, 'a PNG without acTL is a still');
    const webp = animationInfo(webpOf());
    assert.deepEqual([webp.type, webp.mime, webp.w, webp.h, [...webp.delays]], ['webp', 'image/webp', 40, 30, [80, 120]]);
    assert.equal(animationInfo(webpOf({animated: false})), null);
    // 截断、乱码、空的：不抛错，认不出就是 null（截断的 GIF 认出能读到的帧）。
    const cut = gifOf([red, blue, red]);
    assert.ok(animationInfo(cut.subarray(0, cut.length - 30))?.delays.length >= 2);
    for (const bytes of [new Uint8Array(0), new Uint8Array(40), apngOf().subarray(0, 40), webpOf().subarray(0, 31), new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')])
        assert.equal(animationInfo(bytes), null);
    assert.equal(animationInfo('GIF89a'), null);
    assert.equal(looksAnimated(apngOf().subarray(0, 120)), true, 'acTL sits near the start of the file');
    assert.equal(looksAnimated(apngOf({animated: false})), false);
    assert.equal(looksAnimated(webpOf().subarray(0, 32)), true);
});

test('the type gate is unchanged: animated files keep raster types from their bytes, anything else is still refused', async () => {
    assert.equal(sniffImageType(apngOf()), 'image/png');
    assert.equal(sniffImageType(webpOf()), 'image/webp');
    const gif = gifOf([solid(8, 6, [1, 2, 3, 255]), solid(8, 6, [9, 9, 9, 255])]);
    assert.equal((await safeImageBlob(new Blob([gif], {type: 'text/html'}))).type, 'image/gif');
    assert.equal((await safeImageBlob(new Blob([apngOf()], {type: 'image/apng'}))).type, 'image/png');
    assert.equal(await safeImageBlob(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'], {type: 'image/gif'})), null);
    // readAnimation 只看可信类型；类型是 image/jpeg 的不去数帧。
    assert.equal((await readAnimation(await safeImageBlob(new Blob([gif])))).delays.length, 2);
    assert.equal(await readAnimation(new Blob([gif], {type: 'image/jpeg'})), null);
    assert.equal(await readAnimation(new Blob([apngOf({animated: false})], {type: 'image/png'})), null);
    assert.ok(ANIM_LIMITS.bytes === 16 * 1048576 && ANIM_LIMITS.edge === 2560);
});

test('frame timing follows the browser: ≤10ms frames play at 100ms', () => {
    assert.deepEqual([0, 10, 11, 40, 1000].map(frameDelay), [100, 100, 11, 40, 1000]);
    assert.equal(loopMs({delays: [0, 50, 10]}), 250);
});

test('timeline: one animation loops once; several share their least common multiple; boundaries merge below the minimum delay', () => {
    const one = planTimeline([{delays: [100, 100, 300]}]);
    assert.equal(one.total, 500); assert.equal(one.truncated, false);
    assert.deepEqual(one.frames.map(f => [f.at, f.cs, f.pick[0]]), [[0, 10, 0], [100, 10, 1], [200, 30, 2]]);
    const two = planTimeline([{delays: [100, 100, 100]}, {delays: [70, 70]}]);
    assert.equal(two.total, 2100, 'lcm(300, 140)');
    assert.equal(two.frames.reduce((sum, f) => sum + f.cs, 0) * 10, 2100, 'delays add up to the loop exactly');
    assert.ok(two.frames.every((f, i, all) => i === 0 || f.at - all[i - 1].at >= GIF_CAPS.minDelay));
    // 70 与 100 的倍数在 200、210 相差 10ms：并成一帧，显示的是 200 那一刻的两张。
    const at200 = two.frames.find(f => f.at === 200);
    assert.deepEqual(at200.pick, [2, 0]);
    assert.ok(!two.frames.some(f => f.at === 210));
    // 互质的长循环：最小公倍数超过 15 秒就取最长的那条。
    const coprime = planTimeline([{delays: [1370]}, {delays: [1630, 1630]}]);
    assert.equal(coprime.total, 3260);
    // 一张超过 15 秒：截到 15 秒并标出来。
    const long = planTimeline([{delays: Array(40).fill(500)}]);
    assert.equal(long.total, 15000); assert.equal(long.truncated, true); assert.equal(long.frames.length, 30);
    // 太快：20ms 一帧的 GIF 按 40ms 合并；帧太多时再放宽到 ≤300 帧。
    const fast = planTimeline([{delays: Array(100).fill(20)}]);
    assert.equal(fast.frames.length, 50); assert.ok(fast.frames.every(f => f.cs === 4));
    const many = planTimeline([{delays: Array(700).fill(20)}]);
    assert.ok(many.frames.length <= GIF_CAPS.maxFrames && many.minDelay > GIF_CAPS.minDelay);
    assert.equal(many.frames.reduce((sum, f) => sum + f.cs, 0), 1400);
});

test('GIF plan: over budget first drops to ten frames a second, then scales; every adjustment is stated', () => {
    const sticker = planGif([{delays: Array(20).fill(100)}], {width: 1080, height: 1440}, 300 * 300);
    assert.deepEqual([sticker.factor, sticker.notes, sticker.width], [1, [], 1080]);
    const page = planGif([{delays: Array(120).fill(40)}], {width: 1080, height: 1920}, 1080 * 1920);
    assert.equal(page.timeline.minDelay, GIF_CAPS.slowDelay);
    assert.ok(page.factor < 1 && page.width < 1080);
    assert.ok(page.timeline.frames.length * 1080 * 1920 * page.factor ** 2 <= GIF_CAPS.pixelFrames * 1.001);
    assert.deepEqual(page.notes, ['帧率降到每秒 10 帧', `动图按比例缩到 ${page.width} × ${page.height}`]);
    // 长图：整帧面积先限住。
    const tall = planGif([{delays: [100, 100]}], {width: 1080, height: 6000}, 200 * 200);
    assert.ok(tall.width * tall.height <= GIF_CAPS.frameArea && tall.notes.length === 1);
    // 压得很小的贴纸（每像素 0.03 字节）：240 帧也不降帧率；同样大小、照片一样难压的就要缩。
    const stickers = [1, 2, 3].map(() => ({delays: Array(240).fill(40), bytes: 3000, w: 100, h: 100}));
    const light = planGif(stickers, {width: 1080, height: 1920}, 3 * 90000, GIF_CAPS, {areas: [90000, 90000, 90000]});
    assert.deepEqual([light.notes, light.timeline.frames.length], [[], 240]);
    assert.ok(light.estimate < GIF_CAPS.targetBytes);
    const photos = stickers.map(track => ({...track, bytes: 100 * 100 * 240 * 0.7}));
    const heavy = planGif(photos, {width: 1080, height: 1920}, 3 * 90000, GIF_CAPS, {areas: [90000, 90000, 90000]});
    assert.ok(heavy.notes.length && heavy.estimate <= GIF_CAPS.targetBytes * 1.01);
    const capped = planGif([{delays: Array(40).fill(500)}], {width: 400, height: 400}, 100);
    assert.deepEqual(capped.notes, ['动图超过 15 秒，只导出前 15 秒']);
    assert.ok(capped.estimate > 0);
});

test('encoder: first frame full, later frames only what changed; 1-bit transparency; unchanged frames add to the previous delay', () => {
    const w = 8, h = 6, core = createGifCore({width: w, height: h, gifenc});
    const base = solid(w, h, [200, 180, 40, 255]);
    for (let i = 0; i < w; i++) base[i * 4 + 3] = 0;            // 第一行透明
    base[(1 * w + 0) * 4 + 3] = 140;                           // ≥128 当不透明
    base[(1 * w + 1) * 4 + 3] = 100;                           // <128 当透明
    core.frame({x: 0, y: 0, w, h}, base, 10);
    core.frame({x: 2, y: 2, w: 2, h: 2}, solid(2, 2, [0, 0, 255, 255]), 10);
    core.frame({x: 2, y: 2, w: 2, h: 2}, solid(2, 2, [0, 0, 255, 255]), 10);   // 没变：并进上一帧
    core.frame({x: 2, y: 2, w: 2, h: 2}, solid(2, 2, [0, 255, 0, 255]), 20);
    assert.equal(core.frames, 3);
    const bytes = core.finish(), info = animationInfo(bytes);
    assert.deepEqual([...info.delays], [100, 200, 200]);
    const frames = framesOf(bytes);
    assert.equal(frames.length, 3);
    const at = (frame, x, y) => frame.slice((y * w + x) * 4, (y * w + x) * 4 + 4);
    assert.equal(at(frames[0], 3, 0)[3], 0, 'transparent row');
    assert.equal(at(frames[0], 0, 1)[3], 255, 'alpha 140 → opaque');
    assert.equal(at(frames[0], 1, 1)[3], 0, 'alpha 100 → transparent');
    assert.deepEqual(at(frames[1], 2, 2), [0, 0, 255, 255]);
    assert.deepEqual(at(frames[2], 3, 3), [0, 255, 0, 255]);
    assert.deepEqual(at(frames[2], 6, 4), at(frames[0], 6, 4), 'the static part shows through');
    assert.ok(Math.abs(at(frames[0], 6, 4)[0] - 200) <= 8);
});

test('encoder: a pixel that turns transparent clears the previous frame and rewrites the whole picture', () => {
    const w = 6, h = 4, core = createGifCore({width: w, height: h, gifenc});
    const first = solid(w, h, [0, 0, 0, 0]);
    for (let x = 0; x < 3; x++) first.set([255, 0, 0, 255], (1 * w + x) * 4);
    core.frame({x: 0, y: 0, w, h}, first, 10);
    const moved = solid(4, 1, [0, 0, 0, 0]); moved.set([255, 0, 0, 255], 12);     // 那一条挪开：x 0–2 变透明，x 3 变红
    core.frame({x: 0, y: 1, w: 4, h: 1}, moved, 10);
    const frames = framesOf(core.finish());
    const alpha = (frame, x, y) => frame[(y * w + x) * 4 + 3];
    assert.deepEqual([0, 1, 2, 3].map(x => alpha(frames[1], x, 1)), [0, 0, 0, 255]);
    assert.ok([0, 1, 2, 3, 4, 5].every(x => alpha(frames[1], x, 0) === 0));
    assert.throws(() => createGifCore({width: 0, height: 4, gifenc}), RangeError);
    const big = createGifCore({width: 64, height: 64, gifenc, maxBytes: 200});
    const noise = new Uint8ClampedArray(64 * 64 * 4).map((_, i) => i % 4 === 3 ? 255 : (i * 2654435761) >>> 24);
    big.frame({x: 0, y: 0, w: 64, h: 64}, noise, 10);
    assert.throws(() => big.frame({x: 0, y: 0, w: 64, h: 64}, noise.map((v, i) => i % 4 === 3 ? 255 : 255 - v), 10), error => error.code === 'gif_too_large');
    const fresh = createGifCore({width: 4, height: 4, gifenc});
    assert.throws(() => fresh.frame({x: 1, y: 0, w: 2, h: 2}, solid(2, 2, [1, 1, 1, 255]), 10), RangeError, 'the first frame must be whole');
});

test('fallback GIF decoder: interlace flag, disposal to background and to previous', () => {
    // 手写一张 2×2 的 GIF：两帧，第一帧「放完清掉」，第二帧只画左上一个点。
    const lzw = indices => {   // 码长 2+1，每次清表（简单但合法）
        const codes = [4, ...indices.flatMap(i => [i, 4]), 5];
        let acc = 0, bits = 0; const out = [];
        for (const code of codes) { acc |= code << bits; bits += 3; while (bits >= 8) { out.push(acc & 255); acc >>= 8; bits -= 8; } }
        if (bits) out.push(acc & 255);
        return [2, out.length, ...out, 0];
    };
    const bytes = new Uint8Array([...new TextEncoder().encode('GIF89a'), 2, 0, 2, 0, 0x81, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9,
        0x21, 0xF9, 4, 0x08, 10, 0, 255, 0, 0x2C, 0, 0, 0, 0, 2, 0, 2, 0, 0x40, ...lzw([0, 1, 2, 0]),
        0x21, 0xF9, 4, 0x01, 10, 0, 3, 0, 0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0, ...lzw([1]), 0x3B]);
    const frames = framesOf(bytes);
    assert.equal(frames.length, 2);
    // 隔行：第 0 行先、第 1 行后（2 行图只有这两行）。
    assert.deepEqual(frames[0].slice(0, 8), [255, 0, 0, 255, 0, 255, 0, 255]);
    assert.deepEqual(frames[0].slice(8, 16), [0, 0, 255, 255, 255, 0, 0, 255]);
    // 第一帧放完清成透明，第二帧只有左上一点。
    assert.deepEqual(frames[1].slice(0, 4), [0, 255, 0, 255]);
    assert.deepEqual(frames[1].slice(4, 16), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test('APNG fallback splits frames into standalone PNGs with their offsets and valid checksums', () => {
    const list = apngFrames(apngOf());
    assert.equal(list.length, 2);
    assert.deepEqual(list.map(f => [f.x, f.y, f.w, f.h]), [[0, 0, 2, 2], [1, 1, 1, 1]]);
    for (const frame of list) {
        const png = Buffer.from(frame.png);
        assert.equal(sniffImageType(frame.png), 'image/png');
        let at = 8; const types = [];
        while (at < png.length) {
            const length = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8);
            assert.equal(png.readUInt32BE(at + 8 + length), crc(png.subarray(at + 4, at + 8 + length)), `${type} checksum`);
            types.push(type); at += 12 + length;
        }
        assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
        assert.equal(png.readUInt32BE(16), frame.w);
    }
    assert.deepEqual([...inflateSync(Buffer.from(list[1].png.subarray(41, 41 + Buffer.from(list[1].png).readUInt32BE(33))))], [0, 0, 0, 255, 255]);
});

test('composition: animated layers split the page into static runs; blends or backdrop blur above them fall back to whole-page frames', () => {
    const el = (id, extra = {}) => ({id, kind: 'image', x: 100, y: 100, w: 200, h: 100, image: {id: `img_${id}`, w: 10, h: 10}, props: {}, ...extra});
    const anim = new Set(['img_b', 'img_d']);
    const animated = element => anim.has(element.image?.id);
    const page = {elements: [el('a', {bg: true}), el('b'), {id: 'c', kind: 'text', x: 0, y: 0, w: 10, h: 10, props: {blend: 'normal'}}, el('d', {props: {blend: 'multiply', rotate: 30}}), el('e', {hidden: true})]};
    const comp = gifComposition(page, animated);
    assert.deepEqual([comp.anims, comp.base, comp.fast], [[1, 3], 1, true], 'a blend on the animated layer itself is fine');
    assert.deepEqual(gifRuns(comp.anims, page.elements.length), [[0, 1], [2, 3], [4, 5]]);
    const blended = {elements: [...page.elements.slice(0, 4), {id: 'f', kind: 'text', x: 0, y: 0, w: 1, h: 1, props: {blend: 'screen'}}]};
    assert.deepEqual([gifComposition(blended, animated).fast, gifComposition(blended, animated).reason], [false, 'blend']);
    const blurred = {elements: [el('b'), {id: 's', kind: 'shape', x: 0, y: 0, w: 1, h: 1, props: {blur: 6}}]};
    assert.equal(gifComposition(blurred, animated).reason, 'blur');
    const below = {elements: [{id: 's', kind: 'rect', x: 0, y: 0, w: 1, h: 1, props: {blur: 6, blend: 'multiply'}}, el('b')]};
    assert.equal(gifComposition(below, animated).fast, true, 'things under the animation are drawn once');
    assert.equal(gifComposition({elements: [el('b', {hidden: true})]}, animated).anims.length, 0, 'hidden animated layers do not move');
    const decor = {elements: [el('b', {bg: true})], decor: '<div style="mix-blend-mode:multiply"></div>'};
    assert.equal(gifComposition(decor, animated).reason, 'decor');
    // 会变的块：转过的框、留边、导出比例与偏移，夹在画面里。
    const region = gifRegion([el('b', {props: {rotate: 90}})], 0.5, {x: 10, y: 0}, {width: 540, height: 720});
    assert.ok(region.x <= 10 + 150 * 0.5 - 2 && region.w >= 100 * 0.5 && region.h >= 200 * 0.5);
    const edge = gifRegion([el('b', {x: -500})], 1, {x: 0, y: 0}, {width: 540, height: 720});
    assert.ok(edge.x === 0 && edge.w >= 1);
    // 整页的动图背景：超了预算按比例缩，会变的块跟着缩。
    const full = {elements: [el('a', {bg: true, x: 0, y: 0, w: 1080, h: 1920})]};
    const plan = planPageGif(full, [0], [{delays: Array(90).fill(40)}], {width: 1080, height: 1920, scale: 1, draw: {x: 0, y: 0, w: 1080, h: 1920}});
    assert.ok(plan.factor < 1 && plan.out.width === plan.width && plan.out.draw.w === plan.width);
    assert.ok(plan.region.w <= plan.out.width && plan.region.h <= plan.out.height);
});

test('gallery images: ST paths, data: and blob: addresses are read and re-typed; non-images are refused', async () => {
    const gif = gifOf([solid(8, 6, [1, 2, 3, 255]), solid(8, 6, [4, 5, 6, 255])]);
    const calls = [];
    const fetch = async (url, options) => { calls.push([url, options?.credentials]); return {ok: true, status: 200, headers: {get: () => null}, blob: async () => new Blob([gif], {type: 'application/octet-stream'})}; };
    const fromSt = await fetchGalleryImage('/user/images/a/b.gif', {fetch, base: 'http://127.0.0.1:8000/'});
    assert.equal(fromSt.type, 'image/gif');
    assert.deepEqual(calls[0], ['http://127.0.0.1:8000/user/images/a/b.gif', 'same-origin']);
    assert.equal((await fetchGalleryImage('data:image/gif;base64,AAAA', {fetch})).type, 'image/gif');
    assert.equal(calls[1][0], 'data:image/gif;base64,AAAA');
    const svg = async () => ({ok: true, headers: {get: () => null}, blob: async () => new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'])});
    await assert.rejects(fetchGalleryImage('blob:http://x/1', {fetch: svg}), error => error.code === 'link_type');
    await assert.rejects(fetchGalleryImage('blob:http://x/2', {fetch: async () => { throw new TypeError('gone'); }}), error => error.code === 'gallery_missing');
    await assert.rejects(fetchGalleryImage('javascript:alert(1)', {fetch}), error => error.code === 'link_invalid');
});

test('export choice remembers the format; anything but gif is png', () => {
    assert.equal(normalizeExportChoice({format: 'gif'}).format, 'gif');
    assert.equal(normalizeExportChoice({format: 'webp'}).format, 'png');
    assert.equal(normalizeExportChoice(null).format, 'png');
});
