// 书摘成图 · 图层效果的像素：把一个图层单独画成一张透明底的图（与导出同一条 SVG 画法），再交给 qianmu-excerpt-effects.js 的效果逐个算。
// 编辑页与导出用同一组函数、同一个比例，得到的是同一张图；编辑页按（图层内容, 效果参数）缓存，拖滑杆时先算一张小图，松手再算原大。
// 画好的效果图放回图层的框里（buildPage 的 ctx.fx），框照旧管位置、层级、透明、混合与旋转。
import {buildElement, pageSvg, svgToCanvas} from './qianmu-excerpt-render.js';
import {redactTerms, redactArtReady} from './qianmu-excerpt-redact.js';
import {applyEffects, activeEffects, effectsSpread, effectsKey, seedOf, hasEffects, pixelKernels, usesPalette, paletteColors} from './qianmu-excerpt-effects.js';

// 单独画一个图层时：页面不画纸、不裁形；图层自己的透明、混合与旋转不画进去（它们在框上，叠到页面时才起作用）。
const SOLO_CSS = '.page.qm-solo{background:none!important;overflow:hidden!important;-webkit-mask-image:none!important;mask-image:none!important}'
    + '.page.qm-solo::before,.page.qm-solo::after{content:none!important;display:none!important}'
    + '.qm-solo-el{opacity:1!important;mix-blend-mode:normal!important;transform:none!important}';
const MAX_EDGE = 4096;               // 一张图层图的长边上限（像素），超出就按比例缩小算
const DRAFT_PIXELS = {start: 120_000, min: 24_000, max: 300_000, targetMs: 40};   // 拖滑杆时的小图：按上一张算了多久调大小，尽量 40ms 内出一张
const TEXT_KINDS = new Set(['text', 'body', 'dialog', 'annot']);
const release = canvas => { if (canvas) canvas.width = canvas.height = 0; };

// 图层内容画多大：元素框四周留一圈（文字可能溢出框、线条有粗细），不含效果的外扩（效果另加，内容图不必因此重画）。
export function contentBox(element) {
    const p = element.props || {};
    let pad = 4;
    if (element.kind === 'line') pad += Math.ceil((p.strokeWidth ?? 1.5) * 2);
    if (TEXT_KINDS.has(element.kind)) pad += Math.max(24, Math.round(Math.max(element.w, element.h) * 0.25));
    return {pad, W: Math.ceil(Math.max(1, element.w) + pad * 2), H: Math.ceil(Math.max(1, element.h) + pad * 2)};
}
export const fullScale = box => Math.min(1, MAX_EDGE / Math.max(box.W, box.H));

// 影响图层像素、又不在元素本身里的东西由调用方并进 key（模板样式、字体、图片是否就绪）；位置、透明、混合、旋转与效果不算。
export function contentSignature(element, doc, info) {
    const {x, y, hidden, lock, tpl, ...rest} = element;
    const {rotate, opacity, blend, effects, fxPreset, refs, ...props} = element.props || {};
    const slice = element.kind === 'body' ? info?.slices?.[element.id] : null;
    // 打码规则改了，带字的图层要重画（规则里是遮哪些词、怎么遮）。
    const redact = doc.redact && TEXT_KINDS.has(element.kind) ? redactTerms(doc).map(item => item.term).concat(doc.redact.look, doc.redact.variant || '', doc.redact.image?.id || '', redactArtReady(doc)) : null;
    return JSON.stringify([rest.kind, {...rest, props}, doc.ink, doc.paper, slice ? doc.body.slice(slice.start, slice.end) : null, redact]);
}

// 把一个图层单独画成透明底的画布（scale：每页面 px 几个像素）。ctx 同 buildPage（字体、data: 图片）；css 是导出用的那份样式。
export async function renderLayerContent(document, doc, element, info, ctx, css, {scale = 1, signal} = {}) {
    const box = contentBox(element);
    const root = document.createElement('div');
    root.className = 'page qm-solo';
    root.setAttribute('style', `--paper:${doc.paper};--ink:${doc.ink};width:${box.W}px;height:${box.H}px`);
    const copy = {...element, x: box.pad, y: box.pad, hidden: false, cls: `${element.cls || ''} qm-solo-el`.trim()};
    root.append(buildElement(document, doc, {elements: [copy]}, copy, info, {...ctx, fx: null}, 1));
    const markup = pageSvg(document, root, `${css}\n${SOLO_CSS}`, box.W, box.H);
    return svgToCanvas(document, markup, Math.max(1, Math.round(box.W * scale)), Math.max(1, Math.round(box.H * scale)), signal, TEXT_KINDS.has(element.kind) ? 120 : 0);
}

// ── 后台线程：像素运算（pixelKernels 的源码原样）放进一个 Worker，主线程只管画；建不起来或出错就在主线程算同一份 ──
let worker = null, workerFailed = false, jobSeq = 0;
const pending = new Map();
function fxWorker(view) {
    if (worker || workerFailed || typeof view?.Worker !== 'function') return worker;
    try {
        const source = `const K = (${pixelKernels.toString()})();
self.onmessage = event => {
    const {job, width, height, buffer, effects, ctx} = event.data;
    try {
        let image = {width, height, data: new Uint8ClampedArray(buffer)};
        for (const effect of effects) image = K[effect.type](image, effect, ctx) || image;
        self.postMessage({job, buffer: image.data.buffer}, [image.data.buffer]);
    } catch (error) { self.postMessage({job, error: String(error && error.message || error)}); }
};`;
        worker = new view.Worker(view.URL.createObjectURL(new view.Blob([source], {type: 'text/javascript'})));
        worker.onmessage = event => {
            const job = pending.get(event.data.job);
            if (!job) return;
            pending.delete(event.data.job);
            if (event.data.error) job.reject(new Error(event.data.error)); else job.resolve(event.data.buffer);
        };
        worker.onerror = event => {
            console.warn('[千幕] 书摘成图：效果的后台线程出错，改在主线程算', event?.message || event);
            workerFailed = true; worker?.terminate(); worker = null;
            for (const job of pending.values()) job.reject(new Error('后台线程出错'));
            pending.clear();
        };
    } catch (error) { console.warn('[千幕] 书摘成图：效果的后台线程没建起来，改在主线程算', error); workerFailed = true; worker = null; }
    return worker;
}
export function disposeFxWorker() { worker?.terminate(); worker = null; for (const job of pending.values()) job.reject(new DOMException('已停止', 'AbortError')); pending.clear(); }
// 算效果：有后台线程就交给它（图像的内存转过去，不复制），否则在主线程。结果与主线程算的同一份代码、同样的像素。
async function computeEffects(view, image, effects, ctx) {
    const thread = fxWorker(view);
    if (!thread) return applyEffects(image, effects, ctx);
    const job = ++jobSeq, list = activeEffects(effects).map(effect => ({...effect}));
    const buffer = await new Promise((resolve, reject) => {
        pending.set(job, {resolve, reject});
        thread.postMessage({job, width: image.width, height: image.height, buffer: image.data.buffer, effects: list, ctx}, [image.data.buffer]);
    });
    return {width: image.width, height: image.height, data: new Uint8ClampedArray(buffer)};
}

// 内容图 → 效果图：四周再留出效果的外扩，按 scale 算。palette：稿的色板（用色板的效果要）。返回 {x, y, w, h（页面 px，相对元素框左上）, canvas}。
export async function effectLayer(document, content, element, scale, palette) {
    const box = contentBox(element), spread = effectsSpread(element.props?.effects);
    const pad = box.pad + spread, W = box.W + spread * 2, H = box.H + spread * 2;
    const width = Math.max(1, Math.round(W * scale)), height = Math.max(1, Math.round(H * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    context.drawImage(content, Math.round(spread * scale), Math.round(spread * scale), Math.round(box.W * scale), Math.round(box.H * scale));
    const view = document.defaultView, ctx = {scale, origin: {x: pad * scale, y: pad * scale}, seed: seedOf(element.id),
        box: {x: pad * scale, y: pad * scale, w: element.w * scale, h: element.h * scale}};
    if (usesPalette(element.props.effects)) ctx.palette = paletteColors(palette);
    let out;
    try { out = await computeEffects(view, {width, height, data: context.getImageData(0, 0, width, height).data}, element.props.effects, ctx); }
    catch (error) {
        if (error?.name === 'AbortError') { canvas.width = canvas.height = 0; throw error; }
        console.warn('[千幕] 书摘成图：后台线程没算出这层效果，改在主线程算', element.id, error);
        out = applyEffects({width, height, data: context.getImageData(0, 0, width, height).data}, element.props.effects, ctx);
    }
    context.putImageData(new view.ImageData(out.data, width, height), 0, 0);
    return {x: -pad, y: -pad, w: W, h: H, canvas};
}

// 导出（与取色）用：这一页上有效果的图层各算一张原大的效果图，返回 元素 id → {x, y, w, h, src(data: PNG)}，交给 buildPage 的 ctx.fx。
// scale：每页面 px 算几个像素（放大导出时大于 1；长边仍限在 MAX_EDGE 以内）。
export async function pageFxMap(document, doc, page, info, ctx, css, {signal, scale: wanted = 1} = {}) {
    const map = new Map();
    for (const element of page.elements) {
        if (!hasEffects(element) || element.hidden && ctx.omitHidden) continue;
        const box = contentBox(element), scale = Math.min(Math.max(1, wanted), MAX_EDGE / Math.max(box.W, box.H));
        const content = await renderLayerContent(document, doc, element, info, ctx, css, {scale, signal});
        let layer = null;
        // 效果图放回框里按页面 px 摆，图本身可以比页面 px 大（放大导出时更细）。
        try {
            layer = await effectLayer(document, content, element, scale, doc.palette);
            map.set(element.id, {x: layer.x, y: layer.y, w: layer.w, h: layer.h, src: layer.canvas.toDataURL('image/png')});
        } finally { release(content); release(layer?.canvas); }
    }
    return map;
}

// 编辑页的效果图缓存。prepare(element, doc, info) → {ctx, css, key}：单独画这个图层要的字体与 data: 图片，key 是它们（与模板样式）的记号。
// onReady(id)：这个图层的效果图换了（调用方重画它的框）。同一图层同时只算一张，算的时候又来的请求只留最新的一个。
export function createLayerFx({document, prepare, onReady}) {
    const entries = new Map(), contents = new Map(), jobs = new Map();
    let draftPixels = DRAFT_PIXELS.start;
    async function compute({doc, element, info, draft}) {
        const id = element.id, prepared = await prepare(element, doc, info);
        const contentKey = `${prepared.key}|${contentSignature(element, doc, info)}`;
        const box = contentBox(element), full = fullScale(box);
        let content = contents.get(id);
        if (!content || content.key !== contentKey) {
            const canvas = await renderLayerContent(document, doc, element, info, prepared.ctx, prepared.css, {scale: full});
            release(content?.canvas);
            content = {key: contentKey, canvas, scale: full};
            contents.set(id, content);
        }
        const spread = effectsSpread(element.props.effects);
        const scale = draft ? Math.min(full, Math.sqrt(draftPixels / ((box.W + spread * 2) * (box.H + spread * 2)))) : full;
        const fxKey = effectsKey(element.props.effects, doc.palette), old = entries.get(id);
        if (old && old.contentKey === contentKey && old.fxKey === fxKey && old.scale === scale) return;
        const began = performance.now();
        const layer = await effectLayer(document, content.canvas, element, scale, doc.palette);
        if (draft) draftPixels = Math.round(Math.min(DRAFT_PIXELS.max, Math.max(DRAFT_PIXELS.min, draftPixels * DRAFT_PIXELS.targetMs / Math.max(1, performance.now() - began))));
        entries.set(id, {...layer, contentKey, fxKey, scale, draft});
        onReady?.(id);
        if (old?.canvas && old.canvas !== layer.canvas) release(old.canvas);
    }
    async function run(request) {
        const id = request.element.id, job = {next: null};
        jobs.set(id, job);
        try { await compute(request); }
        catch (error) { if (error?.name !== 'AbortError') console.warn('[千幕] 书摘成图：图层效果没算出来', id, error); }
        jobs.delete(id);
        if (job.next) void run(job.next);
    }
    return {
        // 现成的效果图（可能还是上一次的；没有就是 undefined，调用方照原样画这个图层）。
        get: id => entries.get(id),
        // 要这个图层的效果图跟上现在的样子。draft：先算一张小图（拖滑杆时）。
        request(doc, element, info, {draft = false} = {}) {
            if (!hasEffects(element)) { this.drop(element.id); return; }
            const request = {doc, element: structuredClone(element), info, draft};
            const job = jobs.get(element.id);
            if (job) job.next = request; else void run(request);
        },
        drop(id) { release(entries.get(id)?.canvas); release(contents.get(id)?.canvas); entries.delete(id); contents.delete(id); },
        clear() { for (const id of [...new Set([...entries.keys(), ...contents.keys()])]) this.drop(id); },
    };
}
