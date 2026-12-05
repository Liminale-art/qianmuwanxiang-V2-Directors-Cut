// 书摘成图 · 画笔：笔画数据的校验、往图层里加一笔时框怎么扩（原来的笔画在页面上不动）、沿路径盖印的间距与压感、画笔设置。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeStroke, normalizeSketch, appendStroke, createStamper, normalizeBrushSettings, sketchRoom, INK_BRUSHES, INK_LIMITS, brushOf}
    from '../features/excerpt/qianmu-excerpt-ink.js';
import {normalizeElement, normalizeStudioSettings, createBlankDoc, schemeFromDoc} from '../features/excerpt/qianmu-excerpt-doc.js';
import {rotatePoint} from '../features/excerpt/qianmu-excerpt-shape.js';

// 笔画坐标里的一点画在页面上的哪里（与 buildElement 铺图、框的旋转一致）。
function toPage(element, x, y) {
    const s = element.sketch, kx = element.w / s.w, ky = element.h / s.h;
    const [dx, dy] = rotatePoint([(x - s.x0) * kx - element.w / 2, (y - s.y0) * ky - element.h / 2], element.props?.rotate || 0);
    return [element.x + element.w / 2 + dx, element.y + element.h / 2 + dy];
}
const near = (actual, expected, label) => { for (let i = 0; i < 2; i++) assert.ok(Math.abs(actual[i] - expected[i]) < 0.2, `${label}: ${actual} ≈ ${expected}`); };

test('笔画校验：取整、压感限在 0–1、坏点丢掉、橡皮记号；sketch 有上限', () => {
    assert.deepEqual(normalizeStroke({b: 'pencil', c: '#ABC', s: 12.345, o: 0.456, e: true, p: [1.26, 2.24, 0.333, 'x', 5, 1, 7, 8, 9]}),
        {b: 'pencil', c: '#aabbcc', s: 12.35, o: 0.46, p: [1.3, 2.2, 0.33, 7, 8, 1], e: 1});
    assert.equal(normalizeStroke({p: []}), null);
    assert.equal(normalizeStroke({b: 'nope', p: [0, 0, 1]}).b, 'pen', '不认得的笔刷按钢笔');
    const sketch = normalizeSketch({x0: 10.4, y0: -3, w: 0, h: 50, strokes: [{p: [0, 0, 1]}, null, {p: 'bad'}]});
    assert.deepEqual([sketch.x0, sketch.y0, sketch.w, sketch.h, sketch.strokes.length], [10, -3, 1, 50, 1]);
    assert.equal(normalizeStroke({p: Array.from({length: (INK_LIMITS.points + 10) * 3}, () => 1)}).p.length, INK_LIMITS.points * 3);
    const full = {strokes: Array.from({length: INK_LIMITS.strokes}, () => ({p: [0, 0, 1]}))};
    assert.equal(sketchRoom(normalizeSketch(full), {p: [0, 0, 1]}), false, '笔数满了另起一层');
    assert.equal(sketchRoom(normalizeSketch({strokes: [{p: [0, 0, 1]}]}), {p: [0, 0, 1]}), true);
});

test('笔迹图层随稿走，不进方案与上次的版式', () => {
    const element = normalizeElement({kind: 'ink', x: 5, y: 6, w: 30, h: 40, sketch: {x0: 5, y0: 6, w: 30, h: 40, strokes: [{b: 'pen', c: '#112233', s: 4, o: 1, p: [10, 10, 0.5]}]}});
    assert.equal(element.kind, 'ink');
    assert.equal(element.sketch.strokes[0].c, '#112233');
    const doc = createBlankDoc({body: '正文'});
    doc.pages[0].elements.push(element);
    assert.ok(!schemeFromDoc(doc).first.elements.some(item => item.kind === 'ink'));
    assert.ok(schemeFromDoc(doc).first.elements.length > 0, '别的元素照旧进方案');
});

test('新开一层：框是这一笔外扩半个笔尖再留一点，笔画坐标就是页面坐标', () => {
    const next = appendStroke(null, {b: 'pen', c: '#000000', s: 10, o: 1, p: [100, 200, 1, 150, 260, 1]});
    assert.deepEqual([next.x, next.y, next.w, next.h], [93, 193, 64, 74]);
    assert.deepEqual([next.sketch.x0, next.sketch.y0, next.sketch.w, next.sketch.h], [93, 193, 64, 74]);
    assert.deepEqual(next.sketch.strokes[0].p, [100, 200, 1, 150, 260, 1]);
});

test('加进已有的一层：框里的不扩；往左上扩时原来的笔画在页面上不动；转过、缩放过的层也一样', () => {
    const first = appendStroke(null, {b: 'pen', c: '#000000', s: 6, o: 1, p: [300, 300, 1, 400, 380, 1]});
    const layer = normalizeElement({kind: 'ink', ...first});
    const inside = appendStroke(layer, {b: 'pen', c: '#000000', s: 2, o: 1, p: [350, 340, 1]});
    assert.deepEqual([inside.x, inside.y, inside.w, inside.h], [layer.x, layer.y, layer.w, layer.h]);
    assert.equal(inside.sketch.strokes.length, 2);
    for (const turn of [0, 30, -115]) for (const stretch of [1, 2]) {
        const base = normalizeElement({kind: 'ink', ...first, props: turn ? {rotate: turn} : {}});
        base.w = first.w * stretch; base.x = first.x - (base.w - first.w) / 2;
        const anchor = toPage(base, 300, 300);
        const grown = {...base, ...appendStroke(base, {b: 'pen', c: '#000000', s: 8, o: 1, p: [anchor[0] - 120, anchor[1] - 90, 1]})};
        near(toPage(grown, 300, 300), anchor, `旧笔画 ${turn}° ×${stretch}`);
        const added = grown.sketch.strokes.at(-1);
        near(toPage(grown, added.p[0], added.p[1]), [anchor[0] - 120, anchor[1] - 90], `新一笔 ${turn}° ×${stretch}`);
        assert.ok(Math.abs(grown.w / grown.sketch.w - stretch) < 0.01, '框的伸缩不变');
        assert.ok(Math.abs(added.s - 8 / ((stretch + 1) / 2)) < 0.02, '大小换到这一层的单位');
    }
});

test('盖印：直线上按印距排开，压感改大小与浓度，单点也盖一下', () => {
    const pen = brushOf('pen'), dabs = [];
    const stamper = createStamper(pen, 20, (x, y, d, a) => dabs.push([x, y, d, a]));
    stamper.push(0, 0, 1); stamper.push(50, 0, 1); stamper.push(100, 0, 1); stamper.finish();
    const step = pen.spacing * 20;
    assert.ok(Math.abs(dabs.length - (100 / step + 1)) <= 2, `印数 ${dabs.length}`);
    assert.ok(dabs.every(([x, y, d, a]) => Math.abs(y) < 1e-9 && Math.abs(d - 20) < 1e-9 && Math.abs(a - 1) < 1e-9));
    assert.ok(dabs.slice(1).every((dab, index) => Math.abs(dab[0] - dabs[index][0] - step) < 0.05), '间距均匀');
    const soft = [], air = brushOf('air');
    const light = createStamper(air, 40, (x, y, d, a) => soft.push([d, a]));
    light.push(0, 0, 0); light.push(40, 0, 1); light.finish();
    assert.ok(soft[0][0] < soft.at(-1)[0] && soft[0][1] < soft.at(-1)[1], '轻处小而淡');
    assert.ok(Math.abs(soft[0][0] - 40 * air.sizeMin) < 1e-9);
    const one = [];
    createStamper(pen, 10, (...args) => one.push(args)).push(5, 5, 0.5);
    assert.equal(one.length, 1);
});

test('画笔设置：默认钢笔／喷枪橡皮，颜色留空跟墨色，大小与不透明度有上下限；随书摘设置', () => {
    assert.deepEqual(normalizeBrushSettings(null), {mode: 'draw', draw: {b: 'pen', s: 6, o: 1, c: ''}, erase: {b: 'air', s: 40, o: 1}, memo: {draw: {}, erase: {}}});
    assert.deepEqual(normalizeBrushSettings({mode: 'erase', draw: {b: 'crayon', s: 999, o: 0, c: '#FF0000'}, erase: {b: 'x', s: 0.2}}),
        {mode: 'erase', draw: {b: 'crayon', s: 200, o: 0.01, c: '#ff0000'}, erase: {b: 'air', s: 1, o: 1}, memo: {draw: {}, erase: {}}});
    assert.equal(normalizeStudioSettings({brush: {mode: 'erase'}}).brush.mode, 'erase');
    assert.deepEqual(INK_BRUSHES.map(brush => brush.key), ['pen', 'brush', 'pencil', 'marker', 'crayon', 'air', 'fine', 'sketch', 'rough']);
});

test('接线：工具条有画笔，画面按下交给画笔，两指缩放时丢掉正画的一笔；新模块进发行清单', () => {
    const studio = readFileSync(new URL('../qianmu-excerpt-studio.js', import.meta.url), 'utf8');
    assert.match(studio, /tools\.append\(selectTool, autoPickToggle, multiTool, handTool, brushTool,/);
    assert.match(studio, /if \(tool === 'brush'\) \{\n\s*commitEditing\(\);\n\s*if \(inkTool\.down\(event\) === 'pan'\) startPan\(event\);/);
    assert.match(studio, /function startGesture\(\) \{\n\s*inkTool\.cancel\(\);/);
    assert.match(studio, /context\.inkScale = Math\.max\(2, out\.scale\);/);
    const release = JSON.parse(readFileSync(new URL('../release-files.json', import.meta.url), 'utf8'));
    for (const file of ['features/excerpt/qianmu-excerpt-ink.js', 'features/excerpt/qianmu-excerpt-ink-tool.js']) assert.ok(release.files.includes(file), file);
});
