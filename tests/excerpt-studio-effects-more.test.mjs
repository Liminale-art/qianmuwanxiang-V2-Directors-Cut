// 书摘成图 · 效果第二、三组：位图抖动、故障错位、孔版叠印、凹凸、笔触、液态、纹理扭曲。
// 每种效果：一般情形、透明图层、同种子同结果；挪画面的效果另看整块不透明的图层边上不露透明缝。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {nextSeed, SEED_RANGE, EFFECTS, makeImage, normalizeEffects, createEffect, applyEffects, effectsSpread, effectsKey, usesPalette, pixelKernels, seedOf}
    from '../features/excerpt/qianmu-excerpt-effects.js';
import {applyPalette} from '../features/excerpt/qianmu-excerpt-palette.js';

function image(w, h, fill) {
    const out = makeImage(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.data.set(fill(x, y), (y * w + x) * 4);
    return out;
}
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const copy = img => ({width: img.width, height: img.height, data: new Uint8ClampedArray(img.data)});
const run = (type, img, params = {}, ctx = {}) => applyEffects(copy(img), [{...createEffect(type), ...params}], ctx);
const alphas = img => Array.from({length: img.width * img.height}, (_, p) => img.data[p * 4 + 3]);
const minAlpha = img => Math.min(...alphas(img));
// 一张整块不透明的「照片」：渐变底、一块深色圆、一块浅色方块，元素框就是整张图。
const photo = (w = 40, h = 30) => image(w, h, (x, y) => {
    const dark = (x - w * 0.3) ** 2 + (y - h * 0.5) ** 2 < (h * 0.25) ** 2, light = x > w * 0.6 && x < w * 0.85 && y > h * 0.2 && y < h * 0.8;
    return dark ? [30, 30, 40, 255] : light ? [240, 240, 235, 255] : [Math.round(255 * x / w), Math.round(255 * y / h), 160, 255];
});
const fullBox = img => ({box: {x: 0, y: 0, w: img.width, h: img.height}});
// 透明图层：中间一块不透明的色块（像一个字），四周透明。
const glyph = (w = 40, h = 30) => image(w, h, (x, y) => x >= 14 && x < 26 && y >= 10 && y < 20 ? [200, 40, 60, 255] : [0, 0, 0, 0]);
const centroid = img => {
    let sx = 0, sy = 0, sum = 0;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const a = img.data[(y * img.width + x) * 4 + 3]; sx += x * a; sy += y * a; sum += a; }
    return {x: sx / sum, y: sy / sum, sum};
};

test('the new effects are registry entries with Chinese labels and their own icons; ranges are clamped and colours fall back', () => {
    const labels = {dither: '位图抖动', glitch: '故障错位', riso: '孔版叠印', emboss: '凹凸', brush: '笔触', liquid: '液态', warp: '纹理扭曲'};
    for (const [type, label] of Object.entries(labels)) {
        assert.equal(EFFECTS[type].label, label);
        assert.match(EFFECTS[type].icon, /^fx[A-Z]/);
        assert.ok(EFFECTS[type].params.length <= 5, `${type}: few parameters`);
        assert.equal(typeof pixelKernels()[type], 'function', `${type}: the worker finds the kernel by type`);
    }
    const [dither, riso, glitch] = normalizeEffects([{type: 'dither', levels: 99, method: 'spiral'}, {type: 'riso', ink1: 'pink', ink2: '#ABCDEF', refs: {ink1: 'p1', ink2: 'p2'}},
        {type: 'glitch', seed: 0.4}]);
    assert.equal(dither.levels, 8); assert.equal(dither.method, 'bayer');
    assert.equal(riso.ink1, '#ff48b0', 'an ink cannot be empty: back to the default ink');
    assert.equal(riso.ink2, '#abcdef'); assert.deepEqual(riso.refs, {ink1: 'p1', ink2: 'p2'});
    assert.equal(glitch.seed, 1);
    const levels = EFFECTS.dither.params.find(param => param.key === 'levels');
    assert.equal(levels.when({colors: 'mono'}), true); assert.equal(levels.when({colors: 'palette'}), false, 'palette colours have no levels slider');
    assert.equal(EFFECTS.halftone.params.find(param => param.kind === 'color').none, '原色');
    assert.ok(EFFECTS.riso.params.filter(param => param.kind === 'color').every(param => !param.none), 'riso inks have no "original colour" choice');
});

test('dither: ordered and diffused, mono levels keep the average tone; colour levels, palette slots, grain size; the shape is kept', () => {
    const ramp = image(32, 8, x => [x * 8, x * 8, x * 8, 255]);
    const mean = img => alphas(img).reduce((sum, _, p) => sum + img.data[p * 4], 0) / (img.width * img.height);
    for (const method of ['bayer', 'diffuse']) {
        const out = run('dither', ramp, {method, colors: 'mono', levels: 2, size: 1});
        assert.ok(alphas(out).every((_, p) => [0, 255].includes(out.data[p * 4])), `${method}: black and white only`);
        assert.ok(Math.abs(mean(out) - mean(ramp)) < 14, `${method}: the average tone is kept (${mean(out)} vs ${mean(ramp)})`);
        assert.deepEqual(run('dither', ramp, {method, size: 1}).data, out.data, `${method}: deterministic`);
    }
    const four = run('dither', photo(), {colors: 'color', levels: 4, size: 1});
    for (let i = 0; i < four.data.length; i += 4) for (let c = 0; c < 3; c++) assert.ok([0, 85, 170, 255].includes(four.data[i + c]));
    const inks = ['#ff0000', '#0000ff', '#ffffff'];
    const pal = run('dither', photo(), {colors: 'palette', size: 1}, {palette: inks});
    const seen = new Set();
    for (let i = 0; i < pal.data.length; i += 4) seen.add(`#${[0, 1, 2].map(c => pal.data[i + c].toString(16).padStart(2, '0')).join('')}`);
    assert.ok([...seen].every(hex => inks.includes(hex)), `only palette colours (${[...seen]})`);
    assert.deepEqual(run('dither', ramp, {colors: 'palette', size: 1}, {palette: ['#123456']}).data, run('dither', ramp, {colors: 'mono', levels: 2, size: 1}).data,
        'fewer than two slots: black and white');
    const coarse = run('dither', photo(), {size: 2, levels: 3});
    assert.deepEqual(px(coarse, 0, 0), px(coarse, 1, 1), 'a 2 px grain shares one value');
    const shifted = run('dither', photo(), {size: 2, levels: 3}, {origin: {x: 1, y: 1}});
    assert.notDeepEqual(shifted.data, coarse.data, 'the grain starts at the element box');
    // 透明图层：颜色压级，不透明度一点不动。
    const soft = image(16, 16, (x, y) => x < 8 ? [120, 120, 120, 30 + y * 10] : [0, 0, 0, 0]);
    const out = run('dither', soft, {method: 'diffuse', size: 1});
    assert.deepEqual(alphas(out), alphas(soft));
    assert.deepEqual(px(out, 12, 3), [0, 0, 0, 0]);
    assert.ok([0, 255].includes(px(out, 2, 5)[0]));
});

test('dither in palette mode follows the page palette: the cache key includes the palette only when an effect uses it', () => {
    const effects = [{...createEffect('dither'), colors: 'palette'}];
    assert.equal(usesPalette(effects), true);
    assert.notEqual(effectsKey(effects, [{id: 'p1', color: '#ff0000'}, {id: 'p2', color: '#000000'}]), effectsKey(effects, [{id: 'p1', color: '#00ff00'}, {id: 'p2', color: '#000000'}]));
    const mono = [createEffect('dither')];
    assert.equal(usesPalette(mono), false);
    assert.equal(effectsKey(mono, [{id: 'p1', color: '#ff0000'}]), effectsKey(mono, [{id: 'p1', color: '#00ff00'}]), 'palette changes do not recompute other effects');
    assert.equal(effectsKey([{...effects[0], on: false}], [{id: 'p1', color: '#ff0000'}]), '[]');
});

test('glitch: channels split and slices move; opaque rows wrap inside the box with no seams; transparent shapes move with their colour; seeded', () => {
    const src = photo(60, 40);
    assert.deepEqual(run('glitch', src, {amount: 0}).data, src.data);
    const out = run('glitch', src, {amount: 60, slice: 6}, {seed: 5, ...fullBox(src)});
    assert.notDeepEqual(out.data, src.data);
    assert.equal(minAlpha(out), 255, 'an opaque layer stays opaque everywhere in its box');
    assert.deepEqual(run('glitch', src, {amount: 60, slice: 6}, {seed: 5, ...fullBox(src)}).data, out.data, 'same seed, same glitch (editor and export agree)');
    assert.notDeepEqual(run('glitch', src, {amount: 60, slice: 6, seed: 7}, {seed: 5, ...fullBox(src)}).data, out.data, 'another seed (the 换一个 button) gives another one');
    assert.notDeepEqual(run('glitch', src, {amount: 60, slice: 6}, {seed: 6, ...fullBox(src)}).data, out.data, 'another layer, another glitch');
    // 透明图层：一行行左右挪，形状跟着走，远处仍透明；红蓝错开出彩边。
    const text = glyph(80, 30);
    const moved = run('glitch', text, {amount: 100, slice: 2}, {seed: 11, box: {x: 10, y: 5, w: 60, h: 20}});
    assert.equal(px(moved, 0, 0)[3], 0);
    let shiftedRows = 0;
    for (let y = 10; y < 20; y++) if (px(moved, 14, y)[3] === 0 || px(moved, 13, y)[3] > 0) shiftedRows++;
    assert.ok(shiftedRows > 0, 'some rows of the shape moved');
    const fringe = [...Array(80 * 30).keys()].map(p => px(moved, p % 80, Math.floor(p / 80))).filter(([r, g, b, a]) => a && (r !== 200 || g !== 40 || b !== 60));
    assert.ok(fringe.length > 0, 'split channels leave coloured fringes');
    assert.equal(effectsSpread([{...createEffect('glitch'), amount: 50}]), Math.ceil(0.5 * (160 + 16)));
});

test('riso: two inks by optical density, white stays paper, overprint multiplies; misregistration does not open seams; grain is seeded', () => {
    const ink1 = '#ff48b0', ink2 = '#0078bf';
    const multiply = [0xff * 0x00 / 255, 0x48 * 0x78 / 255, 0xb0 * 0xbf / 255].map(Math.round);
    const src = image(30, 10, x => x < 10 ? [0xff, 0x48, 0xb0, 255] : x < 20 ? [255, 255, 255, 255] : [...multiply, 255]);
    const out = run('riso', src, {ink1, ink2, misreg: 0, grain: 0, cover: 100});
    const near = (a, b, tolerance = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
    assert.ok(near(px(out, 4, 4), [0xff, 0x48, 0xb0, 255]), `pure first ink (${px(out, 4, 4)})`);
    assert.equal(px(out, 14, 4)[3], 0, 'white takes no ink');
    assert.ok(near(px(out, 25, 4), [...multiply, 255], 10), `both inks overprint (${px(out, 25, 4)})`);
    assert.ok(run('riso', src, {ink1, ink2, misreg: 0, grain: 0, cover: 50}).data[4 * 4 + 3] < 200, 'less ink, lighter');
    // 错版：整块不透明、满墨的图层，框里没有缝。
    const solid = image(30, 30, () => [0, 0, 0, 255]);
    const shifted = run('riso', solid, {ink1: '#000000', ink2: '#000000', misreg: 6, grain: 0}, {seed: 3, ...fullBox(solid)});
    assert.ok(minAlpha(shifted) > 250, 'misregistered inks still cover the whole box');
    const loose = run('riso', glyph(), {misreg: 6, grain: 0}, {seed: 3});
    const before = centroid(run('riso', glyph(), {misreg: 0, grain: 0}, {seed: 3})), after = centroid(loose);
    const inked = img => alphas(img).filter(a => a > 8).length;
    assert.ok(after.sum > before.sum && inked(loose) > inked(glyph()), 'on a shape the two plates part: the inked area grows');
    // 透明处不上墨；颗粒同种子同结果。
    assert.equal(px(loose, 0, 0)[3], 0);
    const grainy = run('riso', photo(), {grain: 80}, {seed: 9}), again = run('riso', photo(), {grain: 80}, {seed: 9});
    assert.deepEqual(grainy.data, again.data);
    assert.notDeepEqual(run('riso', photo(), {grain: 80}, {seed: 10}).data, grainy.data);
    assert.equal(effectsSpread([{...createEffect('riso'), misreg: 8}]), 4);
});

test('riso inks can reference palette slots like the halftone colour does', () => {
    const doc = {palette: [{id: 'p1', name: '', color: '#ff0000'}, {id: 'p2', name: '', color: '#00ff00'}],
        pages: [{elements: [{props: {effects: normalizeEffects([{type: 'riso', ink1: '#ff0000', ink2: '#00ff00', refs: {ink1: 'p1', ink2: 'p2'}}])}}]}]};
    doc.palette[1].color = '#123456';
    applyPalette(doc);
    const [effect] = doc.pages[0].elements[0].props.effects;
    assert.equal(effect.ink2, '#123456'); assert.equal(effect.ink1, '#ff0000');
});

test('emboss: light from the chosen angle lifts one edge and darkens the other; flat areas and the box edge stay flat; alpha is kept', () => {
    const bump = image(30, 30, (x, y) => x >= 10 && x < 20 && y >= 10 && y < 20 ? [230, 230, 230, 255] : [60, 60, 60, 255]);
    const out = run('emboss', bump, {angle: 135, depth: 60, tone: 'grey'}, fullBox(bump));
    assert.deepEqual(px(out, 2, 2), [128, 128, 128, 255], 'flat: plain grey');
    assert.deepEqual(px(out, 0, 15), [128, 128, 128, 255], 'the box edge does not get a ridge');
    assert.ok(px(out, 10, 15)[0] > 150 && px(out, 19, 15)[0] < 110, `lit from the upper left: left edge bright, right edge dark (${px(out, 10, 15)[0]}, ${px(out, 19, 15)[0]})`);
    const turned = run('emboss', bump, {angle: 315, depth: 60, tone: 'grey'}, fullBox(bump));
    assert.ok(px(turned, 10, 15)[0] < 110, 'the other way round');
    const coloured = run('emboss', bump, {angle: 135, depth: 60, tone: 'color'}, fullBox(bump));
    assert.deepEqual(px(coloured, 2, 2), [60, 60, 60, 255], 'keep colour: flat areas unchanged');
    assert.deepEqual(run('emboss', bump, {depth: 0}).data, bump.data);
    // 透明图层：形状边起棱，透明处不动，不透明度不动。
    const text = glyph();
    const relief = run('emboss', text, {angle: 135, depth: 80, tone: 'color'}, {box: {x: 4, y: 4, w: 32, h: 22}});
    assert.deepEqual(alphas(relief), alphas(text));
    assert.deepEqual(px(relief, 0, 0), [0, 0, 0, 0]);
    assert.ok(px(relief, 14, 15)[0] > 200 && px(relief, 25, 15)[0] < 200, 'the shape gets a bevel from its own outline');
    assert.deepEqual(run('emboss', text, {depth: 80}).data, run('emboss', text, {depth: 80}).data);
});

test('brush: strokes in the source colours cover an opaque layer with no gaps; shapes get painterly edges; seeded; detail adds strokes', () => {
    const two = image(48, 48, x => x < 24 ? [200, 60, 40, 255] : [40, 90, 200, 255]);
    const out = run('brush', two, {size: 8, jitter: 30, detail: 0}, {seed: 1});
    assert.equal(minAlpha(out), 255, 'an opaque layer stays opaque (the original stays underneath)');
    for (let p = 0; p < 48 * 48; p++) {
        const [r, g, b] = [out.data[p * 4], out.data[p * 4 + 1], out.data[p * 4 + 2]];
        const redish = Math.abs(r - 200) + Math.abs(g - 60) + Math.abs(b - 40), blueish = Math.abs(r - 40) + Math.abs(g - 90) + Math.abs(b - 200);
        assert.ok(Math.min(redish, blueish) < 60 || Math.abs(p % 48 - 24) < 8, 'colours come from the layer (mixing only near the border)');
    }
    assert.ok([...Array(48).keys()].some(y => px(out, 22, y)[2] > 120 || px(out, 26, y)[0] > 120), 'strokes cross the border');
    assert.deepEqual(run('brush', two, {size: 8, jitter: 30, detail: 0}, {seed: 1}).data, out.data, 'same seed, same strokes');
    assert.notDeepEqual(run('brush', two, {size: 8, jitter: 30, detail: 0}, {seed: 2}).data, out.data);
    assert.notDeepEqual(run('brush', photo(48, 48), {size: 8, detail: 100}, {seed: 1}).data, run('brush', photo(48, 48), {size: 8, detail: 0}, {seed: 1}).data);
    const text = glyph(60, 40);
    const painted = run('brush', text, {size: 8, detail: 0}, {seed: 4});
    assert.equal(px(painted, 0, 0)[3], 0, 'far away stays clear');
    assert.ok(centroid(painted).sum > centroid(text).sum * 0.9, 'the shape is still there');
    assert.equal(effectsSpread([{...createEffect('brush'), size: 10}]), 12);
});

test('liquid: a swirl that moves colour and alpha together, no seams on opaque layers, seeded, strength 0 does nothing', () => {
    const src = photo(60, 60);
    assert.deepEqual(run('liquid', src, {strength: 0}).data, src.data);
    const out = run('liquid', src, {strength: 20, size: 40}, {seed: 2, ...fullBox(src)});
    assert.notDeepEqual(out.data, src.data);
    assert.equal(minAlpha(out), 255, 'opaque stays opaque inside the box');
    assert.deepEqual(run('liquid', src, {strength: 20, size: 40}, {seed: 2, ...fullBox(src)}).data, out.data);
    assert.notDeepEqual(run('liquid', src, {strength: 20, size: 40, seed: 5}, {seed: 2, ...fullBox(src)}).data, out.data, 'the seed slider stirs differently');
    const text = glyph(60, 50), swirled = run('liquid', text, {strength: 12, size: 30}, {seed: 2});
    assert.notDeepEqual(alphas(swirled), alphas(text), 'the shape moves');
    assert.ok(Math.abs(centroid(swirled).sum - centroid(text).sum) / centroid(text).sum < 0.2, 'a swirl neither grows nor shrinks the shape much');
    assert.equal(px(swirled, 0, 0)[3], 0);
    assert.equal(effectsSpread([{...createEffect('liquid'), strength: 25}]), 25);
});

test('texture warp: noise, waves and ripples displace by a texture; no seams on opaque layers; ripples are still at the centre', () => {
    const src = photo(60, 60);
    const results = {};
    for (const texture of ['noise', 'wave', 'ripple']) {
        assert.deepEqual(run('warp', src, {texture, amount: 0}).data, src.data);
        const out = run('warp', src, {texture, amount: 6, size: 20}, {seed: 3, ...fullBox(src)});
        assert.notDeepEqual(out.data, src.data, texture);
        assert.equal(minAlpha(out), 255, `${texture}: opaque stays opaque`);
        assert.deepEqual(run('warp', src, {texture, amount: 6, size: 20}, {seed: 3, ...fullBox(src)}).data, out.data, `${texture}: deterministic`);
        results[texture] = out;
        const moved = run('warp', glyph(), {texture, amount: 4, size: 12}, {seed: 3});
        assert.equal(px(moved, 0, 0)[3], 0, `${texture}: far away stays clear`);
        assert.notDeepEqual(alphas(moved), alphas(glyph()), `${texture}: the shape moves with its colour`);
    }
    assert.notDeepEqual(results.noise.data, results.wave.data);
    assert.notDeepEqual(results.wave.data, results.ripple.data);
    const ring = run('warp', src, {texture: 'ripple', amount: 6, size: 20}, {seed: 3, box: {x: 10, y: 10, w: 40, h: 40}});
    assert.deepEqual(px(ring, 30, 30), px(src, 30, 30), 'the centre of the box does not move');
    assert.equal(effectsSpread([{...createEffect('warp'), amount: 9}]), 9);
});

test('the kernels run from their own source (as in the worker) and give the same pixels as the main thread', () => {
    const context = vm.createContext({});
    const K = vm.runInContext(`(${pixelKernels.toString()})()`, context);
    const ctx = {scale: 1, origin: {x: 2, y: 2}, seed: seedOf('e_worker'), box: {x: 2, y: 2, w: 36, h: 26}, palette: ['#000000', '#ffffff', '#ff0000']};
    for (const type of ['dither', 'glitch', 'riso', 'emboss', 'brush', 'liquid', 'warp']) {
        const effect = {...createEffect(type), ...(type === 'dither' ? {colors: 'palette'} : {})};
        const main = run(type, photo(), effect, ctx);
        const worker = K[type](copy(photo()), JSON.parse(JSON.stringify(effect)), JSON.parse(JSON.stringify(ctx)));
        assert.deepEqual(Array.from(worker.data), Array.from(main.data), type);
    }
});

test('a small preview (drag) uses the same page-space pattern: the warp field and glitch slices scale with the image', () => {
    const big = photo(80, 80), small = photo(40, 40);
    const at = (img, scale) => run('glitch', img, {amount: 50, slice: 20}, {scale, seed: 1, box: {x: 0, y: 0, w: img.width, h: img.height}});
    const full = at(big, 1), half = at(small, 0.5);
    // 同一页面位置那一行是否被挪动，大图小图一致。
    let agree = 0;
    for (let y = 0; y < 40; y++) agree += (px(full, 40, y * 2).join() !== px(big, 40, y * 2).join()) === (px(half, 20, y).join() !== px(small, 20, y).join()) ? 1 : 0;
    assert.ok(agree >= 34, `rows agree (${agree}/40)`);
});

test('seeds are a number behind a 换一个 button: old 1–99 values keep rendering the same, a new seed is a different random integer', () => {
    const seeded = Object.entries(EFFECTS).filter(([, entry]) => entry.params.some(param => param.key === 'seed'));
    assert.deepEqual(seeded.map(([type]) => type).sort(), ['glitch', 'liquid']);
    for (const [, entry] of seeded) assert.equal(entry.params.find(param => param.key === 'seed').kind, 'seed', 'no slider for the seed');
    const [old, wide, over, broken] = normalizeEffects([{type: 'glitch', seed: 37}, {type: 'liquid', seed: 5321}, {type: 'liquid', seed: 1e9}, {type: 'glitch', seed: 'x'}]);
    assert.equal(old.seed, 37); assert.equal(wide.seed, 5321); assert.equal(over.seed, SEED_RANGE.max); assert.equal(broken.seed, 1);
    const src = makeImage(48, 24, () => [120, 90, 60, 255]);
    for (let x = 0; x < 48; x++) for (let y = 0; y < 24; y++) src.data.set([x * 5, y * 9, 128, 255], (y * 48 + x) * 4);
    const ctx = {seed: 5, box: {x: 0, y: 0, w: 48, h: 24}};
    const stored = normalizeEffects([{type: 'glitch', amount: 60, slice: 6, seed: 37}]);
    assert.deepEqual(applyEffects(src, stored, ctx).data, applyEffects(src, [{type: 'glitch', amount: 60, slice: 6, seed: 37, on: true, id: 'fx_a'}], ctx).data, 'a draft saved with seed 37 still looks the same');
    const sequence = [0.5, 0.5, 0.25];
    let at = 0;
    const random = () => sequence[at++ % sequence.length];
    const first = nextSeed(1, random);
    assert.ok(Number.isInteger(first) && first >= SEED_RANGE.min && first <= SEED_RANGE.max);
    assert.notEqual(nextSeed(first, random), first, 'pressing again never repeats the current seed');
    for (let n = 0; n < 200; n++) { const value = nextSeed(n % 50); assert.ok(value >= 1 && value <= SEED_RANGE.max && value !== n % 50); }
});
