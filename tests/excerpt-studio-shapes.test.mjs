import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExcerptTemplate, excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {createDoc, normalizeDoc, normalizeElement, normalizeProps, normalizeStudioSettings, schemeFromDoc, normalizeScheme, makeContinuationPage,
    DEFAULT_SWATCHES, SWATCH_LIMIT} from '../features/excerpt/qianmu-excerpt-doc.js';
import {layoutDoc, elementCss, svgStroke} from '../features/excerpt/qianmu-excerpt-render.js';
import {shapePoints, shapePath, normalizeShape, maskIdsOf, starInner, normalizeAngle, rotatePoint, rotatedBounds, angleFromCenter, resizeRotated,
    pinchDelta, pinchBox, pinchLine, lineEndsOf} from '../features/excerpt/qianmu-excerpt-shape.js';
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

test('shape and frame fields are validated; bad values fall back instead of breaking the draft', () => {
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'polygon', sides: 200}}).shape, {type: 'polygon', sides: 60});
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'polygon', sides: 1}}).shape, {type: 'polygon', sides: 3});
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'mask', mask: {id: '../x'}}}).shape, {type: 'star', sides: 5}, 'broken mask reference becomes a star');
    assert.deepEqual(normalizeElement({kind: 'shape', shape: {type: 'mask', mask: {id: 'img_abc', w: 20, h: 10}}}).shape, {type: 'mask', mask: {id: 'img_abc', w: 20, h: 10}});
    const frame = normalizeElement({kind: 'image', shape: {type: 'ellipse'}});
    assert.deepEqual(frame.shape, {type: 'ellipse'});
    assert.equal(normalizeElement({kind: 'image', shape: {type: 'mask', mask: {id: 'img_a', w: 1, h: 1}}}).shape, undefined, 'image frames take no masks');
    assert.equal(normalizeElement({kind: 'image', shape: {type: 'rect'}}).shape, undefined, 'a rectangular frame stores nothing');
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

// 假测量：按框宽 / 字号算每行字数（不分禁则）。
function fakeMeasurer() {
    let box = null;
    return {
        prepare(doc, element) { const size = element.props?.size || 20; box = {element, size, lh: size * 1.5, perLine: Math.max(1, Math.floor(element.w / size)), lines: 0}; },
        fill(paragraphs) { box.lines = paragraphs.reduce((sum, text) => sum + Math.max(1, Math.ceil(Array.from(text).length / box.perLine)), 0); },
        fits() { return box.lines * box.lh <= box.element.h; },
        dispose() {},
    };
}
const frameDoc = body => {
    const template = parseExcerptTemplate(`<section data-page="first" data-height="1000">
      <div data-qm="body" style="left:0px;top:0px;width:400px;height:300px"></div>
      <div data-qm="image" style="left:150px;top:60px;width:100px;height:100px"></div>
    </section><section data-page="rest"><div data-qm="body" style="left:0px;top:0px;width:400px;height:600px"></div></section>`).template;
    return createDoc({template, templateId: 'custom:t', body, fields});
};

test('text wrap around images is gone: old drafts that had it open without it and the body is measured as one block', () => {
    const body = Array.from({length: 6}, (_, index) => `${index}` + '字'.repeat(70)).join('\n');
    const doc = frameDoc(body);
    const plain = JSON.stringify(layoutDoc(doc, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(doc)}));
    // 1.59.632–636 的稿：图片框上记着 wrap。
    const stored = JSON.parse(JSON.stringify(doc));
    stored.pages[0].elements[1].wrap = {gap: 10};
    const reopened = normalizeDoc(stored);
    assert.equal('wrap' in reopened.pages[0].elements[1], false, 'the wrap flag is dropped on load');
    const layout = layoutDoc(reopened, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(reopened)});
    for (const page of layout.pages) for (const slice of Object.values(page.slices)) assert.equal(slice.lines, undefined, 'no per-line segments');
    // 与从没开过环绕的稿分得一样（页数、每框的字数）。
    const shape = value => JSON.parse(value).pages.map(page => Object.values(page.slices).map(slice => slice.end - slice.start));
    assert.deepEqual(shape(JSON.stringify(layout)), shape(plain));
    assert.equal(normalizeElement({kind: 'image', wrap: {gap: 3}}).wrap, undefined);
});

test('rotation is a prop: normalised to (-180, 180], written as one CSS transform, kept through storage and schemes', () => {
    assert.deepEqual(normalizeProps({rotate: 190}), {rotate: -170});
    assert.deepEqual(normalizeProps({rotate: -180}), {rotate: 180});
    assert.deepEqual(normalizeProps({rotate: 360}), {}, 'a full turn is no turn');
    assert.deepEqual(normalizeProps({rotate: 'x'}), {});
    assert.deepEqual(normalizeProps({rotate: 12.345}), {rotate: 12.35});
    const css = elementCss({kind: 'rect', id: 'r', x: 0, y: 0, w: 10, h: 10, props: {rotate: 30}});
    assert.match(css, /transform:rotate\(30deg\)/);
    assert.equal((css.match(/transform:/g) || []).length, 1);
    assert.doesNotMatch(elementCss({kind: 'rect', id: 'r', x: 0, y: 0, w: 10, h: 10, props: {}}), /transform/, 'unrotated drafts render as before');
    const doc = frameDoc('正文');
    doc.pages[0].elements[1].props.rotate = -45;
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.equal(reopened.pages[0].elements[1].props.rotate, -45);
    const scheme = normalizeScheme(JSON.parse(JSON.stringify(schemeFromDoc(doc))));
    assert.equal(scheme.first.elements[1].props.rotate, -45, 'schemes and the last layout keep the angle');
});

test('rotation geometry: angle snapping, bounds, the rotate handle and resizing a turned box keep the opposite side still', () => {
    assert.equal(normalizeAngle(44, 15), 45); assert.equal(normalizeAngle(-7, 15), 0); assert.equal(normalizeAngle(185), -175);
    const [x, y] = rotatePoint([10, 0], 90);
    assert.ok(Math.abs(x) < 1e-9 && Math.abs(y - 10) < 1e-9, 'positive angles turn clockwise on screen');
    assert.deepEqual(rotatedBounds({x: 0, y: 0, w: 100, h: 50}, 0), {x: 0, y: 0, w: 100, h: 50});
    const turned = rotatedBounds({x: 0, y: 0, w: 100, h: 50}, 90);
    assert.ok(Math.abs(turned.w - 50) < 1e-9 && Math.abs(turned.h - 100) < 1e-9 && Math.abs(turned.x - 25) < 1e-9);
    const center = {x: 50, y: 50};
    assert.equal(normalizeAngle(angleFromCenter(center, {x: 50, y: 0})), 0, 'handle straight above is 0°');
    assert.equal(normalizeAngle(angleFromCenter(center, {x: 100, y: 50})), 90);
    assert.equal(normalizeAngle(angleFromCenter(center, {x: 0, y: 50})), -90);
    // 转了 90° 的框，拖它的右边手柄（在页面上是下边）往下 20：宽多 20，原来的左边（页面上的上边）不动。
    const east = (box, dx) => { box.w += dx; };
    const o = {x: 0, y: 0, w: 100, h: 50};
    const next = resizeRotated(o, 90, 0, 20, (box, lx) => east(box, lx));
    assert.deepEqual(next, {x: -10, y: 10, w: 120, h: 50});
    const before = rotatedBounds(o, 90), after = rotatedBounds(next, 90);
    assert.ok(Math.abs(before.y - after.y) < 1e-9, 'the far side stays put');
    assert.deepEqual(resizeRotated(o, 0, 20, 0, (box, lx) => east(box, lx)), {x: 0, y: 0, w: 120, h: 50}, 'unturned boxes resize as before');
});

test('two-finger transform: proportional scale around the centre, turn, follow the midpoint; lines move their ends', () => {
    const delta = pinchDelta({x: 0, y: 0}, {x: 100, y: 0}, {x: 0, y: 0}, {x: 0, y: 200});
    assert.equal(delta.scale, 2); assert.equal(delta.turn, 90); assert.deepEqual([delta.dx, delta.dy], [-50, 100]);
    const box = pinchBox({x: 100, y: 100, w: 200, h: 100}, {scale: 1.5, turn: 0, dx: 10, dy: -10});
    assert.deepEqual(box, {x: 60, y: 65, w: 300, h: 150, scale: 1.5}, 'width and height scale together around the moved centre');
    assert.equal(pinchBox({x: 0, y: 0, w: 100, h: 40}, {scale: 0.01, turn: 0, dx: 0, dy: 0}).h, 12, 'never thinner than 12');
    assert.ok(pinchBox({x: 0, y: 0, w: 1000, h: 100}, {scale: 50, turn: 0, dx: 0, dy: 0}).w <= 6000);
    const line = {x: 0, y: 0, w: 100, h: 0, dir: 1};
    const turned = pinchLine(line, {scale: 1, turn: 90, dx: 0, dy: 0});
    const [a, b] = lineEndsOf(turned);
    assert.ok(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - 100) < 1e-6, 'length kept');
    assert.ok(Math.abs(turned.x - 50) < 0.01 && Math.abs(turned.w) < 0.01 && Math.abs(turned.h - 100) < 0.01, 'a flat line turned 90° stands up through its middle');
    const diagonal = pinchLine({x: 0, y: 0, w: 100, h: 100, dir: 1}, {scale: 1, turn: 90, dx: 0, dy: 0});
    assert.equal(diagonal.dir, -1, 'a falling diagonal turned 90° rises');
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

test('text gradients clip to the glyphs', () => {
    const element = {kind: 'body', id: 'e_b', x: 0, y: 0, w: 10, h: 10, props: {color: '#112233', colorGrad: {mode: 'alpha', ends: 'one', angle: 90, stops: [{at: 0, alpha: 1}, {at: 1, alpha: 0}]}}};
    assert.match(elementCss(element), /background-clip:text;color:transparent/);
});

test('mask shapes keep their images: drafts, schemes and the shape library all count as used', () => {
    const doc = frameDoc('正文');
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
