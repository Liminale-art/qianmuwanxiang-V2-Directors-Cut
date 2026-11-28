import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExcerptTemplate, excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {createDoc, normalizeDoc, normalizeElement, normalizeProps, normalizeStudioSettings, schemeFromDoc, normalizeScheme, makeContinuationPage,
    DEFAULT_SWATCHES, SWATCH_LIMIT} from '../features/excerpt/qianmu-excerpt-doc.js';
import {layoutDoc, relayoutPage, elementCss, svgStroke} from '../features/excerpt/qianmu-excerpt-render.js';
import {shapePoints, shapePath, bandInterval, rowSegments, wrapObstacles, normalizeShape, maskIdsOf, starInner} from '../features/excerpt/qianmu-excerpt-shape.js';
import {normalizeGradient, expandStops, gradientCss, gradientLine, sampleGradient, dashArray, featherMaskUrl, maskAlpha, alphaBounds, boxBlur} from '../features/excerpt/qianmu-excerpt-paint.js';
import {imageIdsOf} from '../features/excerpt/qianmu-excerpt-store.js';

const fields = excerptFields({charName: '沈砚', userName: '阿遥', floor: 42});

test('old drafts render the same inline style as 1.59.631 (no shape, gradient or dash style fields)', () => {
    // 这几行是 1.59.631 的 elementCss 原样输出。
    const cases = [
        [{kind: 'rect', id: 'a', x: 1, y: 2, w: 30, h: 40, props: {fill: '#ff0000', stroke: '#00ff00', strokeWidth: 3, dash: true, radius: 6}},
            'left:1px;top:2px;width:30px;height:40px;z-index:2;background:#ff0000;border-color:#00ff00;border-style:dashed;border-width:3px;border-style:dashed;border-radius:6px'],
        [{kind: 'ellipse', id: 'b', x: 1, y: 2, w: 30, h: 40, props: {fill: 'none', dash: true}}, 'left:1px;top:2px;width:30px;height:40px;z-index:2;background:transparent;border-style:dashed'],
        [{kind: 'image', id: 'c', x: 1, y: 2, w: 30, h: 40, props: {stroke: '#123456', radius: 8}}, 'left:1px;top:2px;width:30px;height:40px;z-index:2;border-color:#123456;border-style:solid;border-radius:8px'],
        [{kind: 'text', id: 'd', x: 1, y: 2, w: 30, h: 40, props: {color: '#111111', size: 20, opacity: 0.5, blend: 'multiply'}}, 'left:1px;top:2px;width:30px;height:40px;z-index:2;font-size:20px;color:#111111;opacity:0.5;mix-blend-mode:multiply'],
    ];
    for (const [element, css] of cases) {
        assert.equal(elementCss(element, {z: 2}), css, element.kind);
        assert.equal(svgStroke(element), false, `${element.kind} keeps the CSS border`);
    }
    const legacy = normalizeElement({kind: 'image', id: 'e_x', x: 0, y: 0, w: 10, h: 10, props: {dash: true}});
    assert.equal('shape' in legacy, false); assert.equal('wrap' in legacy, false);
    assert.deepEqual(normalizeProps({dash: true, fill: '#ffffff'}), {fill: '#ffffff', dash: true}, 'no new props appear by themselves');
});

test('shape, frame and wrap fields are validated; bad values fall back instead of breaking the draft', () => {
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'polygon', sides: 200}}).shape, {type: 'polygon', sides: 60});
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'polygon', sides: 1}}).shape, {type: 'polygon', sides: 3});
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'mask', mask: {id: '../x'}}}).shape, {type: 'star', sides: 5}, 'broken mask reference becomes a star');
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'mask', mask: {id: 'img_abc', w: 20, h: 10}}}).shape, {type: 'mask', mask: {id: 'img_abc', w: 20, h: 10}});
    const frame = normalizeElement({kind: 'image', shape: {type: 'ellipse'}, wrap: {gap: 9999}});
    assert.deepEqual(frame.shape, {type: 'ellipse'}); assert.deepEqual(frame.wrap, {gap: 200});
    assert.equal(normalizeElement({kind: 'image', shape: {type: 'mask', mask: {id: 'img_a', w: 1, h: 1}}}).shape, undefined, 'image frames take no masks');
    assert.equal(normalizeElement({kind: 'image', shape: {type: 'rect'}}).shape, undefined, 'a rectangular frame stores nothing');
    assert.equal(normalizeElement({kind: 'rect', wrap: {gap: 3}}).wrap, undefined, 'only image frames wrap text');
    assert.equal(normalizeShape({type: 'star'}).sides, 5);
    const props = normalizeProps({dashStyle: 'dot', dashGap: 500, blur: 999, feather: -4, fillGrad: {stops: [{at: 0, color: '#f00'}, {at: 2, color: 'red', alpha: 3}]}, strokeGrad: {stops: [{at: 0}]}});
    assert.deepEqual(props, {dashStyle: 'dot', dashGap: 200, fillGrad: {mode: 'color', ends: 'one', angle: 90, stops: [{at: 0, color: '#ff0000', alpha: 1}, {at: 1, color: '#000000', alpha: 1}]}, blur: 80, feather: 0});
    assert.equal(normalizeProps({dashStyle: 'wavy'}).dashStyle, undefined);
});

test('templates may declare shapes and shaped frames', () => {
    const parsed = parseExcerptTemplate(`<section data-page="first" data-height="1000">
      <div data-qm="shape" data-shape="star" data-sides="7" style="left:0px;top:0px;width:100px;height:100px"></div>
      <div data-qm="image" data-shape="ellipse" style="left:0px;top:200px;width:100px;height:100px"></div>
      <div data-qm="body" style="left:0px;top:400px;width:200px;height:300px"></div></section>`);
    assert.equal(parsed.ok, true);
    const doc = createDoc({template: parsed.template, templateId: 'custom:t', body: '字', fields});
    const [star, frame] = doc.pages[0].elements;
    assert.deepEqual(star.shape, {type: 'star', sides: 7});
    assert.deepEqual(frame.shape, {type: 'ellipse'});
});

test('shape outlines fill their box; polygon sides and star points follow the setting', () => {
    for (const shape of [{type: 'triangle'}, {type: 'polygon', sides: 7}, {type: 'star', sides: 5}, {type: 'heart'}, {type: 'ellipse'}, null]) {
        const points = shapePoints(shape, 200, 100);
        const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        assert.ok(Math.abs(Math.min(...xs)) < 1 && Math.abs(Math.max(...xs) - 200) < 1, `${shape?.type} spans the width`);
        assert.ok(Math.abs(Math.min(...ys)) < 1 && Math.abs(Math.max(...ys) - 100) < 1, `${shape?.type} spans the height`);
        assert.match(shapePath(shape, 200, 100), /^M[\d.]+ [\d.]+.*Z$/);
    }
    assert.equal(shapePoints({type: 'polygon', sides: 9}, 100, 100).length, 9);
    assert.equal(shapePoints({type: 'star', sides: 6}, 100, 100).length, 12);
    assert.ok(Math.abs(starInner(5) - 0.382) < 0.001);
    const inset = shapePoints({type: 'triangle'}, 100, 100, 10);
    assert.ok(inset.every(([x, y]) => x >= 10 - 1e-9 && x <= 90 + 1e-9 && y >= 10 - 1e-9 && y <= 90 + 1e-9), 'strokes stay inside the box');
});

test('a text row loses only the part an image covers, on both sides where there is room', () => {
    const circle = shapePoints({type: 'ellipse'}, 200, 200).map(([x, y]) => [x + 300, y + 100]);
    assert.deepEqual(bandInterval(circle, 0, 50), null, 'rows above the image are untouched');
    const middle = bandInterval(circle, 190, 210);
    assert.ok(middle[0] < 301 && middle[1] > 499, 'the widest row of a circle covers its full width');
    const edge = bandInterval(circle, 100, 110);
    assert.ok(edge[0] > 330 && edge[1] < 470, 'near the top a circle is narrow');
    const segments = rowSegments(800, 190, 210, [{points: circle, gap: 10}], 40);
    assert.equal(segments.length, 2);
    assert.ok(segments[0].x === 0 && segments[0].w < 291 && segments[1].x > 509 && segments[1].x + segments[1].w === 800);
    const narrow = rowSegments(800, 190, 210, [{points: circle.map(([x, y]) => [x - 280, y]), gap: 10}], 40);
    assert.equal(narrow.length, 1, 'a sliver narrower than the minimum is skipped');
    assert.ok(narrow[0].x > 220);
});

// 假测量：按框宽 / 字号算每行字数（不分禁则），也能按行宽排（breakLines）。
function fakeMeasurer() {
    let box = null;
    return {
        prepare(doc, element) { const size = element.props?.size || 20; box = {element, size, lh: size * 1.5, perLine: Math.max(1, Math.floor(element.w / size)), lines: 0}; },
        fill(paragraphs) { box.lines = paragraphs.reduce((sum, text) => sum + Math.max(1, Math.ceil(Array.from(text).length / box.perLine)), 0); },
        fits() { return box.lines * box.lh <= box.element.h; },
        metrics() { return {lh: box.lh, gap: 0, width: box.element.w, height: box.element.h, align: 'justify', size: box.size, indent: 0}; },
        breakLines(text, widths) {
            const ends = [];
            let at = 0;
            for (const width of widths) { at = Math.min(text.length, at + Math.max(1, Math.floor(width / box.size))); ends.push(at); if (at >= text.length) break; }
            return ends;
        },
        dispose() {},
    };
}
const wrapDoc = body => {
    const template = parseExcerptTemplate(`<section data-page="first" data-height="1000">
      <div data-qm="body" style="left:0px;top:0px;width:400px;height:300px"></div>
      <div data-qm="image" style="left:150px;top:60px;width:100px;height:100px"></div>
    </section><section data-page="rest"><div data-qm="body" style="left:0px;top:0px;width:400px;height:600px"></div></section>`).template;
    return createDoc({template, templateId: 'custom:t', body, fields});
};

test('wrapped body boxes flow line by line across the image and lose no text', () => {
    const body = Array.from({length: 6}, (_, index) => `${index}`.repeat(1) + '字'.repeat(70)).join('\n');
    const doc = wrapDoc(body);
    const [box, image] = doc.pages[0].elements;
    const plain = layoutDoc(doc, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(doc)});
    const before = plain.pages[0].slices[box.id];
    assert.equal(before.lines, undefined, 'no wrap: the box is measured as one block');
    image.wrap = {gap: 10};
    const wrapped = layoutDoc(doc, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(doc)});
    const slice = wrapped.pages[0].slices[box.id];
    assert.ok(slice.lines?.length > 0);
    const rows = new Map();
    for (const line of slice.lines) rows.set(line.y, [...(rows.get(line.y) || []), line]);
    const split = [...rows.values()].filter(items => items.length === 2);
    assert.ok(split.length >= 3, 'rows beside the image carry text on both sides');
    for (const [left, right] of split) {
        assert.ok(left.x + left.w <= image.x - 10 + 0.01 && right.x >= image.x + image.w + 10 - 0.01, 'neither segment runs under the image');
        assert.equal(right.start, left.end, 'reading goes left segment, then right segment');
    }
    const text = slice.lines.map(line => body.slice(line.start, line.end)).join('');
    assert.equal(text, body.slice(slice.start, slice.end).replace(/\n/g, ''), 'every character of the slice is placed once');
    assert.ok(slice.end - slice.start < before.end - before.start, 'the image takes room, so less text fits');
    const placed = wrapped.pages.flatMap(page => Object.values(page.slices)).reduce((sum, item) => sum + item.end - item.start, 0);
    assert.ok(placed >= body.length - 6, 'the rest flows to the following pages');
    const lastOfParagraph = slice.lines.filter(line => line.last);
    assert.ok(lastOfParagraph.every(line => !line.j) && slice.lines.some(line => line.j), 'justified rows stretch except the last of a paragraph');
});

test('a hidden or vertical wrap partner and pages without wrap keep the old measuring', () => {
    const doc = wrapDoc('字'.repeat(200));
    const [box, image] = doc.pages[0].elements;
    image.wrap = {gap: 10}; image.hidden = true;
    assert.equal(layoutDoc(doc, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(doc)}).pages[0].slices[box.id].lines, undefined);
    image.hidden = false; box.vertical = true;
    assert.equal(layoutDoc(doc, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(doc)}).pages[0].slices[box.id].lines, undefined);
    assert.equal(wrapObstacles({elements: [image]}).length, 1);
});

test('dragging relayouts only the current page from its own start', () => {
    const doc = wrapDoc(Array.from({length: 8}, () => '字'.repeat(60)).join('\n'));
    const [box, image] = doc.pages[0].elements;
    image.wrap = {gap: 10};
    const measurer = fakeMeasurer();
    const layout = layoutDoc(doc, {measurer, makePage: () => makeContinuationPage(doc)});
    const second = JSON.stringify(layout.pages[1]);
    const before = layout.pages[0].slices[box.id].end;
    image.x = 0; image.w = 400;   // 整行都被占住的几行没有字
    relayoutPage(doc, layout, doc.pages[0].id, {measurer});
    assert.ok(layout.pages[0].slices[box.id].end < before);
    assert.equal(layout.pages[0].slices[box.id].start, 0);
    assert.equal(JSON.stringify(layout.pages[1]), second, 'later pages wait for the drop');
    assert.equal(relayoutPage(doc, layout, 'p_missing', {measurer}), null);
});

test('gradients: mirrored ends, CSS and SVG agree on direction, colour bar sampling', () => {
    const grad = normalizeGradient({mode: 'color', ends: 'both', angle: 90, stops: [{at: 0, color: '#ff0000'}, {at: 1, color: '#0000ff', alpha: 0.5}]});
    assert.deepEqual(expandStops(grad, '#000000').map(stop => stop.at), [0, 0.5, 0.5, 1]);
    assert.equal(gradientCss(grad, '#000'), 'linear-gradient(90deg,rgba(255,0,0,1) 0%,rgba(0,0,255,0.5) 50%,rgba(0,0,255,0.5) 50%,rgba(255,0,0,1) 100%)');
    const alpha = normalizeGradient({mode: 'alpha', stops: [{at: 0, alpha: 1, color: '#ffffff'}, {at: 1, alpha: 0}]});
    assert.match(gradientCss(alpha, '#336699'), /rgba\(51,102,153,1\) 0%,rgba\(51,102,153,0\) 100%/, 'opacity gradients use the base colour');
    assert.deepEqual(gradientLine(90, 200, 50), {x1: 0, y1: 25, x2: 200, y2: 25});
    assert.deepEqual(gradientLine(180, 200, 50), {x1: 100, y1: 0, x2: 100, y2: 50});
    const line = gradientLine(45, 100, 100), length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
    assert.ok(Math.abs(length - 100 * Math.SQRT2) < 0.01, 'diagonal gradient line spans the corners like CSS');
    assert.deepEqual(sampleGradient(grad, 0.5), {color: '#800080', alpha: 0.75});
    assert.equal(normalizeGradient({stops: [{at: 0}]}), null, 'one stop is not a gradient');
});

test('dash styles: square blocks and round dots with the visible gap; legacy dash stays as it was', () => {
    assert.deepEqual(dashArray('dash', 4, 10), {array: '12 10', cap: 'butt'});
    assert.deepEqual(dashArray('dot', 4, 10), {array: '0 14', cap: 'round'});
    assert.deepEqual(dashArray('dot', 4), {array: '0 12', cap: 'round'}, 'default gap is twice the width');
    assert.equal(dashArray('solid', 4, 10), null);
    assert.equal(svgStroke({kind: 'rect', props: {dashStyle: 'dot'}}), true);
    assert.equal(svgStroke({kind: 'rect', props: {dashStyle: 'solid'}}), false);
    assert.match(elementCss({kind: 'rect', x: 0, y: 0, w: 10, h: 10, props: {dashStyle: 'dash', strokeWidth: 2}}), /border-style:none/);
});

test('shape clipping: clip-path for shapes, a mask for blur (the browser blur ignores clip-path) and for feathering', () => {
    const star = {kind: 'shape', id: 'e_s', x: 0, y: 0, w: 100, h: 80, shape: {type: 'star', sides: 5}, props: {}};
    assert.match(elementCss(star), /clip-path:path\('M50 0L/);
    const blurred = elementCss({...star, props: {blur: 10}});
    assert.match(blurred, /backdrop-filter:blur\(10px\)/); assert.match(blurred, /mask-image:url\("data:image\/svg\+xml,/); assert.doesNotMatch(blurred, /clip-path/);
    const exported = elementCss({...star, props: {blur: 10, fill: '#ff0000'}}, {blurImages: new Map([['e_s', 'data:image/png;base64,AA']])});
    assert.doesNotMatch(exported, /backdrop-filter/, 'the export draws the pre-blurred backdrop instead');
    assert.match(exported, /background:linear-gradient\(#ff0000,#ff0000\),url\("data:image\/png;base64,AA"\) 0 0\/100% 100% no-repeat/);
    assert.match(decodeURIComponent(featherMaskUrl({path: 'M0 0Z', w: 10, h: 10, feather: 6})), /feGaussianBlur stdDeviation="2"/);
    assert.doesNotMatch(decodeURIComponent(featherMaskUrl({path: 'M0 0Z', w: 10, h: 10})), /filter/);
    const mask = elementCss({kind: 'shape', id: 'e_m', x: 0, y: 0, w: 10, h: 10, shape: {type: 'mask', mask: {id: 'img_m', w: 1, h: 1}}, props: {}}, {imageSrc: () => 'blob:x'});
    assert.match(mask, /mask-image:url\("blob:x"\)/);
    const frame = elementCss({kind: 'image', id: 'e_i', x: 0, y: 0, w: 10, h: 10, shape: {type: 'ellipse'}, props: {radius: 5}});
    assert.match(frame, /clip-path:path\(/); assert.doesNotMatch(frame, /border-radius/, 'a shaped frame ignores the rectangle radius');
});

test('text gradients clip to the glyphs; wrapped bodies paint them per segment instead', () => {
    const element = {kind: 'body', id: 'e_b', x: 0, y: 0, w: 10, h: 10, props: {color: '#112233', colorGrad: {mode: 'alpha', ends: 'one', angle: 90, stops: [{at: 0, alpha: 1}, {at: 1, alpha: 0}]}}};
    assert.match(elementCss(element), /background-clip:text;color:transparent/);
    assert.doesNotMatch(elementCss(element, {segmented: true}), /background-clip/);
});

test('mask shapes keep their images: drafts, schemes and the shape library all count as used', () => {
    const doc = wrapDoc('正文');
    doc.pages[0].elements.push(normalizeElement({kind: 'shape', shape: {type: 'mask', mask: {id: 'img_mask1', w: 10, h: 10}}}));
    assert.ok(imageIdsOf(doc).includes('img_mask1'));
    assert.deepEqual(maskIdsOf(doc), ['img_mask1']);
    const scheme = normalizeScheme(JSON.parse(JSON.stringify(schemeFromDoc(doc))));
    assert.ok(imageIdsOf(scheme).includes('img_mask1'), 'schemes keep the mask');
    assert.ok(normalizeDoc(JSON.parse(JSON.stringify(doc))).pages[0].elements.some(item => item.shape?.mask?.id === 'img_mask1'));
    assert.deepEqual(imageIdsOf({masks: [{id: 'img_lib', w: 3, h: 4}]}), ['img_lib']);
});

test('studio settings keep palette swatches and the mask library', () => {
    const empty = normalizeStudioSettings(null);
    assert.equal(empty.swatches, null, 'never edited: the default palette applies');
    assert.deepEqual(empty.masks, []);
    assert.ok(DEFAULT_SWATCHES.length > 0);
    const state = normalizeStudioSettings({swatches: ['#FFF', '#ffffff', 'red', '#123456', ...Array(40).fill('#000000')], masks: [{id: 'img_a', w: 2, h: 3}, {id: 'img_a', w: 2, h: 3}, {id: 'bad'}]});
    assert.deepEqual(state.swatches, ['#ffffff', '#123456', '#000000']);
    assert.deepEqual(state.masks, [{id: 'img_a', w: 2, h: 3}]);
    assert.deepEqual(normalizeStudioSettings({swatches: []}).swatches, [], 'an emptied palette stays empty');
    assert.ok(SWATCH_LIMIT >= 16);
});

test('mask import: transparent images use their alpha, otherwise the darker side is the shape; crops to the shape', () => {
    const size = 4, rgba = (fill) => { const data = new Uint8ClampedArray(size * size * 4); for (let i = 0; i < size * size; i++) data.set(fill(i % size, Math.floor(i / size)), i * 4); return data; };
    const darkOnWhite = rgba((x, y) => x >= 1 && x <= 2 && y >= 1 && y <= 2 ? [0, 0, 0, 255] : [255, 255, 255, 255]);
    const alpha = maskAlpha(darkOnWhite, size, size);
    assert.equal(alpha[1 * size + 1], 255); assert.equal(alpha[0], 0);
    assert.deepEqual(alphaBounds(alpha, size, size), {x: 1, y: 1, w: 2, h: 2});
    const whiteOnBlack = rgba((x, y) => x === 3 ? [255, 255, 255, 255] : [0, 0, 0, 255]);
    assert.equal(maskAlpha(whiteOnBlack, size, size)[3], 255);
    const transparent = rgba((x) => x === 0 ? [255, 0, 0, 255] : [0, 0, 0, 0]);
    const viaAlpha = maskAlpha(transparent, size, size);
    assert.equal(viaAlpha[0], 255); assert.equal(viaAlpha[1], 0);
    assert.equal(alphaBounds(new Uint8ClampedArray(16), size, size), null);
});

test('fallback blur (no canvas filter) smooths a hard edge and keeps flat areas flat', () => {
    const width = 20, height = 1, data = new Uint8ClampedArray(width * 4);
    for (let x = 0; x < width; x++) data.set(x < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255], x * 4);
    boxBlur({width, height, data}, 2);
    assert.equal(data[0], 0); assert.equal(data[19 * 4], 255);
    assert.ok(data[9 * 4] > 40 && data[10 * 4] < 215, 'the edge is softened');
});
