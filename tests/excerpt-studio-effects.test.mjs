// 书摘成图第二批：图层效果（马赛克、毛玻璃、模糊、噪点、网点）、色板变量、页面形状、背景图层、效果方案。
// 第二、三组效果（抖动、故障错位、孔版叠印、凹凸、笔触、液态、纹理扭曲）在 excerpt-studio-effects-more.test.mjs。
import test from 'node:test';
import assert from 'node:assert/strict';
import {excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {createDoc, createDocFromScheme, normalizeDoc, normalizeScheme, normalizeElement, normalizeProps, normalizeStudioSettings, schemeFromDoc,
    normalizeTemplateRecord, builtinTemplate, makeBackgroundLayer, makeContinuationPage, setRatio, pageHeight} from '../features/excerpt/qianmu-excerpt-doc.js';
import {EFFECTS, EFFECT_TYPES, EFFECT_LIMIT, makeImage, normalizeEffects, createEffect, applyEffects, effectsSpread, effectsKey, hasEffects,
    presetEffects, instantiatePreset, seedOf} from '../features/excerpt/qianmu-excerpt-effects.js';
import {normalizePalette, applyPalette, nextSlotId, refsWith, PALETTE_LIMIT} from '../features/excerpt/qianmu-excerpt-palette.js';
import {normalizePageShape, pageShapePath, roundRectPath, maskIdsOf} from '../features/excerpt/qianmu-excerpt-shape.js';
import {elementCss, pageStyle, pageMaskUrl} from '../features/excerpt/qianmu-excerpt-render.js';
import {contentSignature, contentBox} from '../features/excerpt/qianmu-excerpt-raster.js';
import {packTemplateFile, readTemplateFile, remapSchemeImages, presetIdsOf} from '../features/excerpt/qianmu-excerpt-library.js';
import {imageIdsOf} from '../features/excerpt/qianmu-excerpt-store.js';

const fields = excerptFields({charName: '沈砚', userName: '阿遥', floor: 42});
const fromBuiltin = id => createDoc({template: builtinTemplate(id), templateId: id, body: '一段正文。', fields});
// 小块像素：w×h，fill(x, y) → [r, g, b, a]。
function image(w, h, fill) {
    const out = makeImage(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.data.set(fill(x, y), (y * w + x) * 4);
    return out;
}
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const copy = img => ({width: img.width, height: img.height, data: new Uint8ClampedArray(img.data)});
const run = (type, img, params = {}, ctx = {}) => applyEffects(copy(img), [{...createEffect(type), ...params}], ctx);

test('the registry: every effect is one entry with a label, an icon, a parameter list, a spread and a pure apply', () => {
    assert.deepEqual(EFFECT_TYPES, ['mosaic', 'frost', 'blur', 'noise', 'halftone', 'dither', 'glitch', 'riso', 'emboss', 'brush', 'liquid', 'warp']);
    for (const type of EFFECT_TYPES) {
        const entry = EFFECTS[type];
        assert.equal(typeof entry.label, 'string'); assert.equal(typeof entry.icon, 'string'); assert.equal(typeof entry.apply, 'function');
        assert.ok(entry.params.length >= 1);
        for (const param of entry.params) assert.ok(['range', 'choice', 'color', 'seed'].includes(param.kind), `${type}.${param.key}`);
        const effect = createEffect(type);
        assert.match(effect.id, /^fx_/); assert.equal(effect.on, true);
        assert.ok(Number.isFinite(entry.spread(effect)));
    }
});

test('effects are validated: unknown types dropped, ranges clamped, choices and colours fall back, at most eight', () => {
    const list = normalizeEffects([{type: 'mosaic', cell: 9999}, {type: 'nope'}, {type: 'noise', tone: 'rainbow', amount: -5}, {type: 'halftone', color: 'red', refs: {color: 'p1'}},
        {type: 'halftone', color: '#ABCDEF', refs: {color: 'p1'}, on: false}, 'bad']);
    assert.deepEqual(list.map(item => item.type), ['mosaic', 'noise', 'halftone', 'halftone']);
    assert.equal(list[0].cell, 160);
    assert.equal(list[1].tone, 'mono'); assert.equal(list[1].amount, 0);
    assert.equal(list[2].color, ''); assert.equal(list[2].refs, undefined, 'no colour, no palette reference');
    assert.equal(list[3].color, '#abcdef'); assert.deepEqual(list[3].refs, {color: 'p1'}); assert.equal(list[3].on, false);
    assert.equal(normalizeEffects(Array.from({length: 12}, () => ({type: 'blur'}))).length, EFFECT_LIMIT);
    const twins = normalizeEffects([{id: 'fx_same', type: 'blur'}, {id: 'fx_same', type: 'blur'}]);
    assert.notEqual(twins[0].id, twins[1].id, 'duplicate ids get a new one');
    assert.deepEqual(normalizeProps({effects: []}), {}, 'an empty stack stores nothing');
    assert.equal(normalizeProps({effects: [{type: 'blur'}], fxPreset: 'fp_x'}).fxPreset, 'fp_x');
    assert.equal(normalizeProps({fxPreset: 'fp_x'}).fxPreset, undefined, 'a preset mark without effects is dropped');
});

test('mosaic: every cell becomes the average of its pixels; the grid starts at the element box, not the padded raster', () => {
    const src = image(4, 4, (x, y) => x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]);
    const out = run('mosaic', src, {cell: 4});
    assert.deepEqual(px(out, 0, 0), [128, 0, 128, 255]);
    assert.deepEqual(px(out, 3, 3), [128, 0, 128, 255]);
    const shifted = run('mosaic', src, {cell: 2}, {origin: {x: 1, y: 0}});
    assert.deepEqual(px(shifted, 0, 0), [255, 0, 0, 255], 'first column is its own (partial) cell');
    assert.deepEqual(px(shifted, 1, 0), [128, 0, 128, 255], 'cell 1–2 straddles red and blue');
    // 透明处不把颜色染黑：一半透明的格子颜色仍是红的，只是半透明。
    const half = run('mosaic', image(2, 1, x => x ? [0, 0, 0, 0] : [255, 0, 0, 255]), {cell: 2});
    assert.deepEqual(px(half, 0, 0), [255, 0, 0, 128]);
    // 拖滑杆时的小图：格子按比例缩小。
    const small = run('mosaic', src, {cell: 8}, {scale: 0.25});
    assert.deepEqual(px(small, 0, 0), [255, 0, 0, 255], '8 px at a quarter scale is a 2 px cell');
});

test('blur: a gaussian that spreads into the transparent padding and keeps colours clean at the edge', () => {
    const src = image(21, 1, x => x === 10 ? [0, 200, 0, 255] : [0, 0, 0, 0]);
    const out = run('blur', src, {radius: 2});
    assert.ok(px(out, 10, 0)[3] < 255 && px(out, 10, 0)[3] > 0, 'the peak spreads out');
    assert.ok(px(out, 12, 0)[3] > 0 && px(out, 8, 0)[3] > 0, 'both sides get some');
    assert.equal(px(out, 0, 0)[3], 0, 'far away stays clear');
    assert.ok(Math.abs(px(out, 12, 0)[3] - px(out, 8, 0)[3]) <= 1, 'symmetric');
    assert.deepEqual(px(out, 12, 0).slice(0, 3), [0, 200, 0], 'premultiplied: the spread keeps its colour instead of fading to black');
    assert.deepEqual(run('blur', src, {radius: 0}).data, src.data, 'radius 0 changes nothing');
    assert.equal(effectsSpread([createEffect('blur')]), 24, 'spread is three times the radius');
});

test('noise: deterministic per element seed, cells follow the grain size, transparent pixels untouched, mono moves the three channels together', () => {
    const src = image(8, 8, (x, y) => y < 4 ? [128, 128, 128, 255] : [0, 0, 0, 0]);
    const a = run('noise', src, {amount: 80, size: 2}, {seed: seedOf('e_one')});
    const b = run('noise', src, {amount: 80, size: 2}, {seed: seedOf('e_one')});
    const c = run('noise', src, {amount: 80, size: 2}, {seed: seedOf('e_two')});
    assert.deepEqual(a.data, b.data, 'same element, same noise (editor and export agree)');
    assert.notDeepEqual(a.data, c.data, 'another element gets other noise');
    const [r, g, bl] = px(a, 0, 0);
    assert.ok(r === g && g === bl, 'mono');
    assert.deepEqual(px(a, 0, 0), px(a, 1, 1), 'a 2 px grain shares one value');
    assert.deepEqual(px(a, 3, 6), [0, 0, 0, 0], 'transparent stays transparent');
    const colour = run('noise', src, {amount: 80, tone: 'color'}, {seed: 7});
    assert.ok([0, 1, 2, 3].some(x => { const [rr, gg, bb] = px(colour, x, 0); return rr !== gg || gg !== bb; }), 'colour noise varies the channels');
    assert.deepEqual(run('noise', src, {amount: 0}).data, src.data);
});

test('frost: displaced, blurred and grained, but deterministic; nothing happens outside what blur and warp can reach', () => {
    const src = image(30, 30, (x, y) => x >= 10 && x < 20 && y >= 10 && y < 20 ? [40, 90, 200, 255] : [0, 0, 0, 0]);
    const one = run('frost', src, {blur: 2, grain: 50, warp: 3}, {seed: 3}), two = run('frost', src, {blur: 2, grain: 50, warp: 3}, {seed: 3});
    assert.deepEqual(one.data, two.data);
    assert.notDeepEqual(one.data, src.data);
    assert.equal(px(one, 0, 0)[3], 0, 'corners are beyond blur and warp');
    assert.ok(px(one, 15, 15)[3] > 200, 'the middle stays solid');
    assert.equal(effectsSpread([{...createEffect('frost'), blur: 2, warp: 3}]), 9);
});

test('halftone: ink dots grow with darkness, white makes no dots; without a colour the dots keep the layer colour and follow its opacity', () => {
    const dark = image(40, 40, () => [0, 0, 0, 255]), light = image(40, 40, () => [255, 255, 255, 255]), grey = image(40, 40, () => [180, 180, 180, 255]);
    const ink = {size: 10, angle: 0, color: '#112233'};
    const cover = img => { let sum = 0; for (let i = 3; i < img.data.length; i += 4) sum += img.data[i]; return sum / (img.data.length / 4) / 255; };
    const onDark = run('halftone', dark, ink), onGrey = run('halftone', grey, ink), onLight = run('halftone', light, ink);
    assert.ok(cover(onDark) > 0.9, `dark is almost solid (${cover(onDark)})`);
    assert.ok(cover(onGrey) > 0.1 && cover(onGrey) < cover(onDark), `grey is partial (${cover(onGrey)})`);
    assert.equal(cover(onLight), 0, 'white leaves nothing');
    assert.deepEqual(px(onDark, 15, 15).slice(0, 3), [0x11, 0x22, 0x33], 'dots are the ink colour');
    const red = run('halftone', image(40, 40, () => [220, 30, 30, 128]), {size: 10, angle: 0, color: ''});
    assert.deepEqual(px(red, 15, 15).slice(0, 3), [220, 30, 30], 'no colour: the layer colour');
    assert.ok(px(red, 10, 10)[3] === 0 && px(red, 15, 15)[3] === 255, 'dot centres are solid, cell corners empty at half opacity');
    const lines = run('halftone', grey, {...ink, shape: 'line'});
    assert.ok(cover(lines) > 0.1);
    assert.deepEqual(px(lines, 3, 15), px(lines, 30, 15), 'unrotated lines run horizontally');
    const turned = run('halftone', grey, {...ink, angle: 45});
    assert.notDeepEqual(turned.data, onGrey.data, 'the angle turns the screen');
});

test('effects run top to bottom; switched-off entries are skipped and do not change the cache key', () => {
    const src = image(8, 8, (x, y) => [x * 30, y * 30, 0, 255]);
    const mosaicThenNoise = applyEffects(copy(src), [{...createEffect('mosaic'), cell: 8}, {...createEffect('noise'), amount: 60}], {seed: 1});
    const noiseThenMosaic = applyEffects(copy(src), [{...createEffect('noise'), amount: 60}, {...createEffect('mosaic'), cell: 8}], {seed: 1});
    assert.notDeepEqual(mosaicThenNoise.data, noiseThenMosaic.data);
    const off = [{...createEffect('mosaic'), cell: 8, on: false}];
    assert.deepEqual(applyEffects(copy(src), off).data, src.data);
    assert.equal(effectsKey(off), '[]');
    assert.equal(hasEffects({props: {effects: off}}), false);
    assert.equal(effectsKey([{...createEffect('blur'), id: 'fx_a'}]), effectsKey([{...createEffect('blur'), id: 'fx_b'}]), 'ids are not part of the key');
});

test('the layer content key ignores position, opacity, blend, rotation and effects, but follows what changes pixels', () => {
    const doc = fromBuiltin('builtin:book');
    const element = normalizeElement({kind: 'rect', x: 10, y: 20, w: 100, h: 80, props: {fill: '#ff0000', opacity: 0.5, blend: 'multiply', rotate: 30, effects: [{type: 'blur'}]}});
    const key = contentSignature(element, doc, {slices: {}});
    assert.equal(contentSignature({...element, x: 500, y: 9, props: {...element.props, opacity: 1, blend: 'screen', rotate: 0, effects: [{type: 'noise'}]}}, doc, {slices: {}}), key);
    assert.notEqual(contentSignature({...element, w: 101}, doc, {slices: {}}), key);
    assert.notEqual(contentSignature({...element, props: {...element.props, fill: '#00ff00'}}, doc, {slices: {}}), key);
    assert.ok(contentBox(normalizeElement({kind: 'text', w: 400, h: 80, text: '字'})).pad > contentBox(element).pad, 'text gets room to overflow its box');
});

test('an effected layer is drawn as its raster inside the same box: position, opacity, blend and rotation stay on the box', () => {
    const element = normalizeElement({kind: 'rect', id: 'e_fx', x: 10, y: 20, w: 100, h: 80, props: {fill: '#ff0000', opacity: 0.5, blend: 'multiply', rotate: 30, strokeWidth: 4}});
    const css = elementCss(element, {z: 3, fxHost: true});
    assert.match(css, /left:10px;top:20px;width:100px;height:80px;z-index:3/);
    assert.match(css, /opacity:0\.5/); assert.match(css, /mix-blend-mode:multiply/); assert.match(css, /rotate\(30deg\)/);
    assert.doesNotMatch(css, /background|border/, 'fill and stroke are in the raster, not on the box');
    const blurred = normalizeElement({kind: 'shape', id: 'e_b', w: 100, h: 100, shape: {type: 'heart'}, props: {fill: '#ffffff', blur: 6}});
    assert.match(elementCss(blurred, {fxHost: true}), /backdrop-filter:blur\(6px\)/, 'blur-inside-shape stays on the box (under the raster)');
    assert.match(elementCss(blurred, {fxHost: true, blurImages: new Map([['e_b', 'data:image/png;base64,AA']])}), /background:url\("data:image\/png;base64,AA"\).*!important/);
});

test('palette: slots are validated; references keep a literal colour; changing a slot recolours every reference', () => {
    assert.deepEqual(normalizePalette([{id: 'p1', name: '  主色  ', color: '#F00'}, {id: 'p1', color: '#000000'}, {id: 'bad id', color: '#000000'}, {id: 'p2', color: 'blue'}]),
        [{id: 'p1', name: '主色', color: '#ff0000'}]);
    assert.equal(normalizePalette(Array.from({length: 12}, (_, index) => ({id: `p${index}`, color: '#000000'}))).length, PALETTE_LIMIT);
    assert.equal(nextSlotId([{id: 'p1'}, {id: 'p3'}]), 'p2');
    assert.deepEqual(refsWith({fill: 'p1'}, 'stroke', 'p2'), {fill: 'p1', stroke: 'p2'});
    assert.equal(refsWith({fill: 'p1'}, 'fill', null), undefined);

    const doc = fromBuiltin('builtin:book');
    doc.palette = [{id: 'p1', name: '主色', color: '#aa0000'}, {id: 'p2', name: '', color: '#00aa00'}];
    doc.refs = {paper: 'p2'};
    const shape = normalizeElement({kind: 'rect', props: {fill: '#aa0000', refs: {fill: 'p1', stroke: 'p9', bogus: 'p1'}, stroke: '#123456',
        fillGrad: {stops: [{at: 0, color: '#aa0000', ref: 'p1'}, {at: 1, color: '#ffffff'}]}, effects: [{type: 'halftone', color: '#aa0000', refs: {color: 'p1'}}]}});
    assert.deepEqual(shape.props.refs, {fill: 'p1', stroke: 'p9'}, 'only colour keys are kept');
    doc.pages[0].elements.push(shape);
    doc.palette[0].color = '#0000ff';
    applyPalette(doc);
    assert.equal(shape.props.fill, '#0000ff');
    assert.equal(shape.props.fillGrad.stops[0].color, '#0000ff'); assert.equal(shape.props.fillGrad.stops[1].color, '#ffffff');
    assert.equal(shape.props.effects[0].color, '#0000ff', 'effect colours follow the palette too');
    assert.equal(doc.paper, '#00aa00', 'page colours can reference a slot');
    assert.equal(shape.props.stroke, '#123456', 'a reference to a missing slot leaves the literal colour');
    assert.deepEqual(shape.props.refs, {fill: 'p1'}, 'and is dropped');
    // 存储、方案、模板都带着色板与引用。
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(reopened.palette, doc.palette);
    assert.equal(reopened.pages[0].elements.at(-1).props.refs.fill, 'p1');
    const scheme = normalizeScheme(JSON.parse(JSON.stringify(schemeFromDoc(doc))));
    assert.deepEqual(scheme.palette, doc.palette); assert.deepEqual(scheme.refs, {paper: 'p2'});
    const next = createDocFromScheme(scheme, {body: '另一段', fields});
    assert.equal(next.palette[0].color, '#0000ff');
    assert.equal(next.pages[0].elements.at(-1).props.refs.fill, 'p1');
});

test('literal colours still work as before: no palette, no refs, nothing new in old drafts', () => {
    const doc = fromBuiltin('builtin:book');
    const stored = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.equal('palette' in stored, false); assert.equal('refs' in stored, false); assert.equal('pageShape' in stored, false);
    assert.ok(stored.pages[0].elements.every(element => !element.props.refs && !element.props.effects));
});

test('page shapes: validated, rectangle stores nothing, paths fill the page; templates carry the shape', () => {
    assert.equal(normalizePageShape({type: 'rect'}), null);
    assert.deepEqual(normalizePageShape({type: 'round', radius: 9999}), {type: 'round', radius: 540});
    assert.deepEqual(normalizePageShape({type: 'round'}), {type: 'round', radius: 72});
    assert.deepEqual(normalizePageShape({type: 'star', sides: 99}), {type: 'star', sides: 60});
    assert.equal(normalizePageShape({type: 'mask', mask: {id: '../x'}}), null);
    assert.deepEqual(normalizePageShape({type: 'mask', mask: {id: 'img_m1', w: 10, h: 20}}), {type: 'mask', mask: {id: 'img_m1', w: 10, h: 20}});
    assert.equal(normalizePageShape({type: 'wave'}), null);
    assert.match(roundRectPath(100, 50, 10), /^M10 0H90A10 10 0 0 1 100 10V40/);
    assert.equal(roundRectPath(100, 50, 0), 'M0 0H100V50H0Z');
    assert.match(pageShapePath({type: 'ellipse'}, 1080, 1440), /^M0 720A540 720/);
    assert.equal(pageShapePath({type: 'mask', mask: {id: 'img_m1'}}, 10, 10), '');

    const doc = fromBuiltin('builtin:book');
    assert.doesNotMatch(pageStyle(doc, 100), /transparent/);
    doc.pageShape = {type: 'ellipse'};
    assert.match(pageStyle(doc, 100), /background:transparent/, 'outside the shape the page is transparent');
    assert.match(decodeURIComponent(pageMaskUrl(doc, 1440)), /<path d="M0 720A540 720/);
    doc.pageShape = {type: 'mask', mask: {id: 'img_m1', w: 10, h: 10}};
    assert.equal(pageMaskUrl(doc, 1440, () => 'blob:x'), '', 'a mask has to be a data: image to go into the export');
    assert.equal(pageMaskUrl(doc, 1440, () => 'data:image/png;base64,AA'), 'data:image/png;base64,AA');
    assert.deepEqual(maskIdsOf(doc), ['img_m1']); assert.ok(imageIdsOf(doc).includes('img_m1'));
    const scheme = normalizeScheme(JSON.parse(JSON.stringify(schemeFromDoc(doc))));
    assert.deepEqual(scheme.pageShape, doc.pageShape);
    assert.deepEqual(createDocFromScheme(scheme, {body: '字', fields}).pageShape, doc.pageShape);
    assert.equal(remapSchemeImages(scheme, new Map()).pageShape, undefined, 'a missing mask falls back to a rectangle');
});

test('background image layer: old drafts with a page background open with a bottom layer on every page; the layer is an ordinary image', () => {
    const doc = fromBuiltin('builtin:pictorial');
    const old = {...JSON.parse(JSON.stringify(doc)), bg: {image: 'img_paper01', opacity: 0.6, w: 800, h: 1200}};
    const opened = normalizeDoc(old);
    assert.equal('bg' in opened, false);
    for (const layout of [...opened.pages, opened.restLayout]) {
        const [layer] = layout.elements;
        assert.equal(layer.bg, true); assert.equal(layer.kind, 'image');
        assert.deepEqual({x: layer.x, y: layer.y, w: layer.w, h: layer.h}, {x: 0, y: 0, w: 1080, h: pageHeight(opened)});
        assert.deepEqual(layer.image, {id: 'img_paper01', w: 800, h: 1200, cx: 0.5, cy: 0.5, zoom: 1});
        assert.equal(layer.props.opacity, 0.6);
    }
    assert.equal(normalizeDoc(JSON.parse(JSON.stringify(opened))).pages[0].elements.filter(element => element.bg).length, 1, 'reopening does not add another');
    assert.ok(imageIdsOf(opened).includes('img_paper01'));
    // 续页、换比例都按普通图层走。
    opened.pages.push({...makeContinuationPage(opened), kind: 'rest'});
    assert.equal(opened.pages[1].elements[0].bg, true);
    setRatio(opened, '1:1');
    assert.equal(opened.pages[0].elements[0].h, 1080);
    // 新加的背景图层铺满整页、在最下面、锁着；没有图时（绑定的头像还没取到）不画空框。
    const layer = makeBackgroundLayer({image: 'img_a1', w: 10, h: 10, opacity: 1}, 1440);
    assert.deepEqual(layer.lock, {pos: true, style: true});
    assert.equal(layer.props.opacity, undefined);
    assert.equal(makeBackgroundLayer({bind: {avatar: 'user'}}, 1440).image, null);
    assert.equal(normalizeElement({kind: 'text', bg: true}).bg, undefined, 'only image layers can be the background');
});

test('effect presets: small settings entries without ids or palette references; applying gives fresh ids', () => {
    const effects = normalizeEffects([{type: 'halftone', color: '#112233', refs: {color: 'p1'}}, {type: 'noise', amount: 40}]);
    const stored = presetEffects(effects);
    assert.ok(stored.every(effect => !('id' in effect) && !('refs' in effect)));
    const settings = normalizeStudioSettings({fxPresets: [{id: 'fp_old', name: '旧报纸', effects: stored}, {id: 'fp_old', name: '重复', effects: stored}, {name: '空', effects: []}]});
    assert.equal(settings.fxPresets.length, 2);
    assert.notEqual(settings.fxPresets[1].id, 'fp_old', 'a duplicate id gets a new one');
    assert.equal(settings.fxPresets[0].name, '旧报纸');
    assert.ok(JSON.stringify(settings.fxPresets).length < 1000, 'presets stay small in the account settings');
    const applied = instantiatePreset(settings.fxPresets[0].effects);
    assert.deepEqual(applied.map(effect => effect.type), ['halftone', 'noise']);
    assert.ok(applied.every(effect => /^fx_/.test(effect.id)));
    assert.deepEqual(normalizeStudioSettings(null).fxPresets, []);
});

test('template files carry the effect presets their layers use, and the page shape, palette and effects themselves', async () => {
    const doc = fromBuiltin('builtin:book');
    doc.palette = [{id: 'p1', name: '墨', color: '#222222'}];
    doc.pageShape = {type: 'round', radius: 40};
    const target = doc.pages[0].elements[0];
    target.props.effects = normalizeEffects([{type: 'halftone', size: 12}]); target.props.fxPreset = 'fp_news';
    const record = normalizeTemplateRecord({name: '带效果', scheme: schemeFromDoc(doc)});
    assert.deepEqual([...presetIdsOf(record.scheme)], ['fp_news']);
    const presets = [{id: 'fp_news', name: '旧报纸', effects: presetEffects(target.props.effects)}, {id: 'fp_other', name: '别的', effects: presetEffects(target.props.effects)}];
    const {blob} = await packTemplateFile({name: '带效果', scheme: record.scheme}, {getImage: async () => null, presets});
    const payload = JSON.parse(await blob.text());
    assert.deepEqual(payload.presets.map(item => item.id), ['fp_news'], 'only the presets the template uses travel with it');
    const read = await readTemplateFile(await blob.text());
    assert.deepEqual(read.presets.map(item => item.name), ['旧报纸']);
    assert.deepEqual(read.record.scheme.pageShape, {type: 'round', radius: 40});
    assert.deepEqual(read.record.scheme.palette, doc.palette);
    assert.equal(read.record.scheme.first.elements[0].props.effects[0].size, 12);
    const plain = await packTemplateFile({name: '无', scheme: normalizeTemplateRecord({name: '无', scheme: schemeFromDoc(fromBuiltin('builtin:book'))}).scheme}, {getImage: async () => null, presets});
    assert.equal(JSON.parse(await plain.blob.text()).presets, undefined);
});
