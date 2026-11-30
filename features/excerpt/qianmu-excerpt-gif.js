// 书摘成图 · 动图的读与导出 GIF（主线程这一半）。
// 读：按文件结构认出动图（qianmu-excerpt-anim.js），逐帧解码优先用浏览器的 ImageDecoder，没有时 GIF 自己解、APNG 拆帧交给浏览器解；
// 动图 WebP 只能靠 ImageDecoder，没有就只用第一帧（导出时说一声）。
// 导出：整页按图层切成几段——动图下面的一段（含纸、杂色、模板装饰）、动图之间与上面的几段——各画一次（与 PNG 导出同一条 SVG 画法）；
// 每一帧只把动图这一层重画（单独画成透明底图、有效果就逐帧算效果），按它的透明、混合、旋转叠进去，再盖上上面那段。
// 动图上面有混合模式或形状内模糊（它们要读下面的画面）时，退回整页逐帧画（慢，但画法与 PNG 一致）。
// 量化与压缩在后台线程（qianmu-excerpt-gif-worker.js），建不起来就在主线程编。
import {buildPage, pageSvg, svgToCanvas, renderPageCanvas, imageGeometry, pageMaskUrl, blobToDataUrl} from './qianmu-excerpt-render.js';
import {renderLayerContent, effectLayer, contentBox} from './qianmu-excerpt-raster.js';
import {hasEffects, effectsSpread} from './qianmu-excerpt-effects.js';
import {rotatedBounds} from './qianmu-excerpt-shape.js';
import {PAGE_WIDTH} from './qianmu-excerpt-doc.js';
import {readAnimation, decodeGifFrames, apngFrames, planGif, GIF_CAPS} from './qianmu-excerpt-anim.js';
import {createGifCore} from './qianmu-excerpt-gif-core.js';

const aborted = () => new DOMException('已停止', 'AbortError');
const release = canvas => { if (canvas) canvas.width = canvas.height = 0; };
const BACKDROP = new Set(['rect', 'ellipse', 'shape']);
// 后面几段是透明底：不画纸、不画模板在整页上的 ::before／::after。
const BARE_CSS = '.page.qm-bare{background:none!important}.page.qm-bare::before,.page.qm-bare::after{content:none!important;display:none!important}';

export {readAnimation};

// 动图的第一帧存成 PNG（导出 PNG、取色、编辑页的效果图都用它，画面确定）。
export async function stillOf(blob, document) {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    try {
        canvas.width = bitmap.width; canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        return await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('第一帧没画出来')), 'image/png'));
    } finally { bitmap.close?.(); release(canvas); }
}

// ── 逐帧取图 ────────────────────────────────────────────────────────────
// 返回 {kind, count, frame(i) → {source（可画到画布上）, release()}, close()}；这个浏览器解不了返回 null。
// frame 按时间先后要（循环时回到 0）；回头要更早的帧时，GIF／APNG 兜底从头解起。
export async function openFrameSource(blob, info, {view = globalThis, document = view.document} = {}) {
    const Decoder = view.ImageDecoder;
    if (typeof Decoder === 'function') {
        let supported = false;
        try { supported = await Decoder.isTypeSupported(info.mime); }
        catch (error) { console.warn('[千幕] 书摘成图：ImageDecoder 认不出这种图，改用兜底解码', info.mime, error); }
        if (supported) {
            const decoder = new Decoder({data: await blob.arrayBuffer(), type: info.mime});
            try { await decoder.tracks.ready; await decoder.completed; }
            catch (error) { decoder.close(); throw error; }
            const total = decoder.tracks.selectedTrack?.frameCount || 0;
            if (total && total !== info.delays.length) console.warn('[千幕] 书摘成图：动图的帧数与文件里写的不一致，按少的算', total, info.delays.length);
            const count = Math.max(1, Math.min(info.delays.length, total || info.delays.length));
            return {kind: 'decoder', count, async frame(index) {
                const {image} = await decoder.decode({frameIndex: Math.min(index, count - 1), completeFramesOnly: true});
                return {source: image, release: () => image.close()};
            }, close: () => decoder.close()};
        }
    }
    if (info.type === 'gif') return gifFallback(new Uint8Array(await blob.arrayBuffer()), info, document);
    if (info.type === 'apng') return apngFallback(new Uint8Array(await blob.arrayBuffer()), info, document, view);
    return null;
}
function gifFallback(bytes, info, document) {
    const canvas = document.createElement('canvas');
    canvas.width = info.w; canvas.height = info.h;
    const context = canvas.getContext('2d');
    let frames = null, at = -1;
    return {kind: 'gif', count: info.delays.length, async frame(index) {
        if (!frames || index < at) { frames = decodeGifFrames(bytes); at = -1; }
        let data = null;
        while (at < index) { const next = frames.next(); if (next.done) break; data = next.value; at++; }
        if (data) context.putImageData(new ImageData(data, info.w, info.h), 0, 0);
        return {source: canvas, release() {}};
    }, close: () => release(canvas)};
}
function apngFallback(bytes, info, document, view) {
    const list = apngFrames(bytes), canvas = document.createElement('canvas');
    canvas.width = info.w; canvas.height = info.h;
    const context = canvas.getContext('2d');
    let at = -1, undo = null, previous = null;
    async function step(frame, first) {
        // 上一帧放完要做的：1 清掉它那一块，2 回到它画之前。
        if (previous?.dispose === 1 || previous?.dispose === 2 && !undo) context.clearRect(previous.x, previous.y, previous.w, previous.h);
        else if (previous?.dispose === 2 && undo) context.putImageData(undo, 0, 0);
        undo = frame.dispose === 2 && !first ? context.getImageData(0, 0, info.w, info.h) : null;
        const bitmap = await view.createImageBitmap(new view.Blob([frame.png], {type: 'image/png'}));
        try {
            if (frame.blend === 0) context.clearRect(frame.x, frame.y, frame.w, frame.h);
            context.drawImage(bitmap, frame.x, frame.y);
        } finally { bitmap.close?.(); }
        previous = first && frame.dispose === 2 ? {...frame, dispose: 1} : frame;
    }
    return {kind: 'apng', count: Math.max(1, Math.min(list.length, info.delays.length)), async frame(index) {
        if (index < at) { context.clearRect(0, 0, info.w, info.h); at = -1; undo = null; previous = null; }
        while (at < index && at + 1 < list.length) { at++; await step(list[at], at === 0); }
        return {source: canvas, release() {}};
    }, close: () => release(canvas)};
}

// ── 哪几层是动的、怎么切段 ─────────────────────────────────────────────
// page：一页；animated(element) → 这个图层是不是要动。返回 {anims: [下标], base（最下面连着的背景图层数，杂色与模板装饰画在它们上面）,
// fast（能不能按段合成）, reason（不能时为什么）}。
export function gifComposition(page, animated, {omitHidden = true} = {}) {
    const elements = page.elements;
    const visible = element => !(element.hidden && omitHidden);
    const anims = elements.map((element, index) => visible(element) && animated(element) ? index : -1).filter(index => index >= 0);
    let base = 0;
    while (base < elements.length && elements[base].bg) base++;
    if (!anims.length) return {anims, base, fast: false, reason: 'none'};
    const first = anims[0];
    for (let index = first + 1; index < elements.length; index++) {
        const element = elements[index], p = element.props || {};
        if (!visible(element) || anims.includes(index)) continue;
        if (p.blend && p.blend !== 'normal') return {anims, base, fast: false, reason: 'blend'};
        if (BACKDROP.has(element.kind) && p.blur > 0) return {anims, base, fast: false, reason: 'blur'};
    }
    if (base > first && /mix-blend|backdrop/i.test(String(page.decor || ''))) return {anims, base, fast: false, reason: 'decor'};
    return {anims, base, fast: true, reason: ''};
}
// 各段：[from, to)，第一段带纸；杂色与模板装饰在 from ≤ base ≤ to 的那段里（它们画在第 base 个元素之前）。
export function gifRuns(anims, count) {
    const runs = [];
    let from = 0;
    for (const index of anims) { runs.push([from, index]); from = index + 1; }
    runs.push([from, count]);
    return runs;
}
// 会变的那一块（导出像素）：各动图转过以后的外框，加上留边与效果外扩，再放宽 2px。
export function gifRegion(elements, scale, draw, size) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const element of elements) {
        const pad = contentBox(element).pad + effectsSpread(element.props?.effects);
        const box = rotatedBounds({x: element.x - pad, y: element.y - pad, w: element.w + pad * 2, h: element.h + pad * 2}, element.props?.rotate || 0);
        x0 = Math.min(x0, box.x); y0 = Math.min(y0, box.y); x1 = Math.max(x1, box.x + box.w); y1 = Math.max(y1, box.y + box.h);
    }
    const left = Math.max(0, Math.floor(draw.x + x0 * scale) - 2), top = Math.max(0, Math.floor(draw.y + y0 * scale) - 2);
    const right = Math.min(size.width, Math.ceil(draw.x + x1 * scale) + 2), bottom = Math.min(size.height, Math.ceil(draw.y + y1 * scale) + 2);
    return right > left && bottom > top ? {x: left, y: top, w: right - left, h: bottom - top} : {x: 0, y: 0, w: 1, h: 1};
}

// 导出这一页要怎么排：tracks（每个动图的延时）、整张尺寸 out、会变的块 → planGif 的结果加上 region 与 out（已按 factor 缩好）。
// 预算与估大小按各动图自己那一块的面积相加（几张分得很开时，它们中间没动的地方不算），合成时仍按合起来的那一块裁。
export function planPageGif(page, anims, infos, out, caps = GIF_CAPS) {
    const elements = anims.map(index => page.elements[index]);
    const region = gifRegion(elements, out.scale, out.draw, out);
    const areas = elements.map(element => { const own = gifRegion([element], out.scale, out.draw, out); return own.w * own.h; });
    const moving = Math.min(region.w * region.h, areas.reduce((sum, area) => sum + area, 0));
    const plan = planGif(infos.map(info => ({delays: info.delays, bytes: info.bytes, w: info.w, h: info.h})), {width: out.width, height: out.height}, moving, caps, {areas});
    const k = plan.factor;
    const scaled = k >= 1 ? out : {width: plan.width, height: plan.height, scale: out.scale * k, clamped: out.clamped,
        draw: {x: Math.floor(out.draw.x * k), y: Math.floor(out.draw.y * k), w: Math.max(1, Math.floor(out.draw.w * k)), h: Math.max(1, Math.floor(out.draw.h * k))}};
    return {...plan, out: scaled, region: k >= 1 ? region : gifRegion(elements, scaled.scale, scaled.draw, scaled)};
}

// ── 编码：后台线程，建不起来就主线程 ──────────────────────────────────
function createEncoder({width, height, view, maxBytes}) {
    let worker = null, waiting = null, failed = null;
    const settle = (fn, value) => { const job = waiting; waiting = null; job?.[fn](value); };
    try {
        worker = new view.Worker(new URL('./qianmu-excerpt-gif-worker.js', import.meta.url), {type: 'module', name: 'qianmu-excerpt-gif'});
        worker.onmessage = event => {
            const message = event.data || {};
            if (message.type === 'error') settle('reject', Object.assign(new Error(message.message), {code: message.code}));
            else settle('resolve', message);
        };
        worker.onerror = event => {
            event?.preventDefault?.();
            failed = new Error(event?.message || 'GIF 后台线程出错');
            settle('reject', failed);
        };
    } catch (error) { console.warn('[千幕] 书摘成图：GIF 后台线程没建起来，改在主线程编码', error); worker = null; }
    const ask = (message, transfer = []) => {
        if (failed) return Promise.reject(failed);
        return new Promise((resolve, reject) => { waiting = {resolve, reject}; worker.postMessage(message, transfer); });
    };
    let core = null;
    const local = async () => {
        const gifenc = await import('../../vendor/gifenc-1.0.3/gifenc.esm.js');
        core = createGifCore({width, height, maxBytes, gifenc});
    };
    return {
        async start() {
            if (worker) {
                try { await ask({type: 'start', width, height, maxBytes}); return 'worker'; }
                catch (error) { console.warn('[千幕] 书摘成图：GIF 后台线程没起来，改在主线程编码', error); worker.terminate(); worker = null; failed = null; }
            }
            await local();
            return 'main';
        },
        async frame(rect, data, cs) {
            if (!worker) { core.frame(rect, data, cs); return; }
            await ask({type: 'frame', rect, buffer: data.buffer, cs}, [data.buffer]);
        },
        async finish() {
            if (!worker) return core.finish();
            const message = await ask({type: 'finish'});
            return new Uint8Array(message.buffer);
        },
        close() { worker?.terminate(); worker = null; core = null; if (waiting) settle('reject', aborted()); },
    };
}

// ── 画一帧里动图这一层 ────────────────────────────────────────────────
// 帧画成显示大小的一张图（取景后的大小 × 导出比例），交给与导出同一条 SVG 画法单独画这个图层；
// 普通的方框图片（第一帧比对过两种画法一样）直接在画布上画，省掉每帧一次 SVG。
function frameCanvas(document, source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width); canvas.height = Math.max(1, height);
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
}
function directContent(document, element, source, scale) {
    const box = contentBox(element), g = imageGeometry(element.w, element.h, element.image);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(box.W * scale)); canvas.height = Math.max(1, Math.round(box.H * scale));
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.beginPath(); context.rect(box.pad * scale, box.pad * scale, element.w * scale, element.h * scale); context.clip();
    context.drawImage(source, (box.pad + g.left) * scale, (box.pad + g.top) * scale, g.w * scale, g.h * scale);
    return canvas;
}
function meanDiff(a, b) {
    if (a.width !== b.width || a.height !== b.height) return Infinity;
    const x = a.getContext('2d', {willReadFrequently: true}).getImageData(0, 0, a.width, a.height).data;
    const y = b.getContext('2d', {willReadFrequently: true}).getImageData(0, 0, b.width, b.height).data;
    let sum = 0;
    for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]);
    return sum / Math.max(1, x.length);
}
const plainFrame = element => !element.shape && !element.cls && !element.base && !element.bind && element.props?.radius === undefined
    && !(element.props?.fill && element.props.fill !== 'none') && !element.props?.stroke && !(element.props?.strokeWidth > 0);

// 把一张图层图按框的透明、混合、旋转叠到画布上（与编辑页、PNG 导出里框的画法一致）。
function placeLayer(context, element, layer, scale, draw) {
    const p = element.props || {};
    context.save();
    context.globalAlpha = p.opacity ?? 1;
    context.globalCompositeOperation = p.blend && p.blend !== 'normal' ? p.blend : 'source-over';
    context.translate(draw.x + (element.x + element.w / 2) * scale, draw.y + (element.y + element.h / 2) * scale);
    if (p.rotate) context.rotate(p.rotate * Math.PI / 180);
    context.drawImage(layer.canvas, (layer.x - element.w / 2) * scale, (layer.y - element.h / 2) * scale, layer.w * scale, layer.h * scale);
    context.restore();
}

// 导出一页 GIF。host：{document, doc, page, info（排版）, context（PNG 导出那份：data: 图、字体、杂色、已算好的静态效果图 fx）, css, blurRegion,
// anims: [{index, element, info（动图的结构）, source（openFrameSource）}], plan（planPageGif 的结果）, signal, onProgress(已画帧数, 总帧数)}。
// 返回 {blob, frames, bytes, mode: 'fast'|'full', encoder: 'worker'|'main'}。
export async function exportPageGif(host) {
    const {document, doc, page, info, context, css, blurRegion, anims, plan, signal, onProgress} = host;
    const view = document.defaultView, out = plan.out, scale = out.scale, draw = out.draw, frames = plan.timeline.frames;
    const check = () => { if (signal?.aborted) throw aborted(); };
    const composition = gifComposition(page, element => anims.some(item => item.element === element), {omitHidden: true});
    const fast = composition.fast;
    const encoder = createEncoder({width: out.width, height: out.height, view, maxBytes: GIF_CAPS.bytes});
    const canvas = document.createElement('canvas');
    canvas.width = out.width; canvas.height = out.height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const runs = [], owned = [];
    let mask = null;
    try {
        const began = performance.now(), mode = await encoder.start();
        check();
        const pageCtx = {...context, clipPage: false};
        const runOut = {width: draw.w, height: draw.h, draw: {x: 0, y: 0, w: draw.w, h: draw.h}};
        if (fast) {
            // 各段只画一次。第一段带纸（与形状内模糊，它们都在动图下面）；后面的段是透明底。
            for (const [index, [from, to]] of gifRuns(composition.anims, page.elements.length).entries()) {
                const grain = from <= composition.base && composition.base <= to;
                const runDoc = grain ? doc : {...doc, grain: null}, runPage = {...page, elements: page.elements.slice(from, to), decor: grain ? page.decor : ''};
                let drawn;
                if (index === 0) drawn = await renderPageCanvas(document, runDoc, runPage, info, pageCtx, css, {signal, blurRegion, out: runOut});
                else {
                    if (from >= to && !grain) { runs.push(null); continue; }
                    const root = buildPage(document, runDoc, runPage, info, pageCtx);
                    root.querySelector(':scope > .qm-paper')?.remove();
                    root.classList.add('qm-bare'); root.style.setProperty('background', 'none', 'important');
                    drawn = await svgToCanvas(document, pageSvg(document, root, `${css}\n${BARE_CSS}`, PAGE_WIDTH, Math.round(info.h), draw.w, draw.h), draw.w, draw.h, signal);
                }
                owned.push(drawn); runs.push(drawn);
                check();
            }
        }
        // 页面形状：最后整张按形状裁一次（与 PNG 导出里整页的蒙版一样）。
        const maskUrl = doc.pageShape ? pageMaskUrl(doc, Math.round(info.h), context.imageSrc) : '';
        if (maskUrl) { mask = new view.Image(); mask.src = maskUrl; await mask.decode(); }
        // 每个动图：第一帧比一下直接画与 SVG 画法是不是一样，一样就直接画。
        const direct = new Map(), checks = [];
        const layerOf = async (item, source) => {
            const element = item.element;
            let content;
            if (direct.get(element.id)) content = directContent(document, element, source, scale);
            else {
                const g = imageGeometry(element.w, element.h, element.image);
                const still = frameCanvas(document, source, Math.round(g.w * scale), Math.round(g.h * scale));
                let url;
                try { url = still.toDataURL('image/png'); } finally { release(still); }
                const imageSrc = id => id === element.image.id ? url : context.imageSrc(id);
                content = await renderLayerContent(document, doc, element, info, {...context, imageSrc, fx: null}, css, {scale, signal});
                if (!direct.has(element.id)) {
                    let same = false, diff = null;
                    if (plainFrame(element)) {
                        const trial = directContent(document, element, source, scale);
                        try { diff = meanDiff(trial, content); same = diff <= 2; } finally { release(trial); }
                    }
                    direct.set(element.id, same); checks.push(diff === null ? 'svg' : `${same ? 'direct' : 'svg'}:${diff.toFixed(2)}`);
                }
            }
            if (!hasEffects(element)) return {x: -contentBox(element).pad, y: -contentBox(element).pad, w: contentBox(element).W, h: contentBox(element).H, canvas: content};
            try { return await effectLayer(document, content, element, scale, doc.palette); } finally { release(content); }
        };
        // 慢路：整页逐帧画（动图上面有要读底下画面的东西）。动图的帧换进 imageSrc，有效果的动图层逐帧算好放进 fx。
        const fullFrame = async pick => {
            const urls = new Map(), fx = new Map(context.fx || []);
            for (const [i, item] of anims.entries()) {
                const got = await item.source.frame(pick[i]);
                try {
                    const element = item.element, g = imageGeometry(element.w, element.h, element.image);
                    if (hasEffects(element)) {
                        const layer = await layerOf(item, got.source);
                        try { fx.set(element.id, {x: layer.x, y: layer.y, w: layer.w, h: layer.h, src: layer.canvas.toDataURL('image/png')}); } finally { release(layer.canvas); }
                    } else {
                        const still = frameCanvas(document, got.source, Math.round(g.w * Math.max(1, scale)), Math.round(g.h * Math.max(1, scale)));
                        try { urls.set(element.image.id, still.toDataURL('image/png')); } finally { release(still); }
                    }
                } finally { got.release(); }
                check();
            }
            const imageSrc = id => urls.get(id) || context.imageSrc(id);
            const drawn = await renderPageCanvas(document, doc, page, info, {...context, imageSrc, fx, clipPage: true}, css, {signal, blurRegion, out});
            try { ctx.clearRect(0, 0, out.width, out.height); ctx.drawImage(drawn, 0, 0); } finally { release(drawn); }
        };
        const fastFrame = async (pick, rect) => {
            ctx.save();
            if (rect) { ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip(); ctx.clearRect(rect.x, rect.y, rect.w, rect.h); }
            else ctx.clearRect(0, 0, out.width, out.height);
            if (runs[0]) ctx.drawImage(runs[0], draw.x, draw.y, draw.w, draw.h);
            for (const [i, item] of anims.entries()) {
                const got = await item.source.frame(pick[i]);
                let layer;
                try { layer = await layerOf(item, got.source); } finally { got.release(); }
                try { placeLayer(ctx, item.element, layer, scale, draw); } finally { release(layer.canvas); }
                if (runs[i + 1]) ctx.drawImage(runs[i + 1], draw.x, draw.y, draw.w, draw.h);
                check();
            }
            if (mask) { ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(mask, draw.x, draw.y, draw.w, draw.h); }
            ctx.restore();
        };
        const runsMs = Math.round(performance.now() - began);
        const region = fast ? plan.region : {x: 0, y: 0, w: out.width, h: out.height};
        let sent = null;
        for (const [k, frame] of frames.entries()) {
            check();
            const rect = k === 0 ? {x: 0, y: 0, w: out.width, h: out.height} : region;
            if (fast) await fastFrame(frame.pick, k === 0 ? null : rect); else await fullFrame(frame.pick);
            const pixels = ctx.getImageData(rect.x, rect.y, rect.w, rect.h).data;
            if (sent) await sent;
            check();
            sent = encoder.frame(rect, pixels, frame.cs);
            onProgress?.(k + 1, frames.length);
        }
        if (sent) await sent;
        check();
        const bytes = await encoder.finish();
        return {blob: new view.Blob([bytes], {type: 'image/gif'}), frames: frames.length, bytes: bytes.length, mode: fast ? 'fast' : 'full', encoder: mode,
            layers: checks, runsMs, totalMs: Math.round(performance.now() - began)};
    } finally {
        encoder.close();
        for (const item of owned) release(item);
        release(canvas);
        if (mask) mask.removeAttribute('src');
    }
}

// 动图的第一帧 data: 地址（导出 PNG 用）；不是动图就是原图。
export async function exportImageUrl(blob, info, document) {
    return blobToDataUrl(info ? await stillOf(blob, document) : blob);
}
