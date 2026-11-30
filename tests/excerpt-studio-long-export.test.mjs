import test from 'node:test';
import assert from 'node:assert/strict';
import {createDoc, normalizeDoc, setRatio, pageHeight, makeContinuationPage, makeBackgroundLayer, RATIOS, PAGE_BREAK, MAX_PAGE_HEIGHT} from '../features/excerpt/qianmu-excerpt-doc.js';
import {parseExcerptTemplate, excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {layoutDoc} from '../features/excerpt/qianmu-excerpt-render.js';
import {growElements, longPageHeight, stretchBackgrounds, LONG_MARGIN} from '../features/excerpt/qianmu-excerpt-long.js';
import {normalizeExportChoice, choiceSize, editExportWidth, editExportHeight, toggleExportLock, pickExportPreset, exportGeometry, canvasLimits, estimatePngBytes, formatBytes}
    from '../features/excerpt/qianmu-excerpt-export.js';

// 假测量：每行字数 = 框宽 / 字号，行高 = 字号 × 1.5；need 是放下现在这些字要多高。只验长图的排法，不代表真实字形。
function fakeMeasurer() {
    let box = null, lines = 0;
    const size = element => element.props?.size || 20;
    return {
        prepare(doc, element) {
            box = {element, perLine: Math.max(1, Math.floor(element.w / size(element))), line: size(element) * 1.5};
            lines = element.kind === 'text' ? element.text.split('\n').reduce((sum, text) => sum + Math.max(1, Math.ceil(Array.from(text).length / box.perLine)), 0) : 0;
        },
        fill(paragraphs) { lines = paragraphs.reduce((sum, text) => sum + Math.max(1, Math.ceil(Array.from(text).length / box.perLine)), 0); },
        fits() { return lines * box.line <= box.element.h; },
        need() { return lines * box.line; },
        dispose() {},
    };
}
const template = parseExcerptTemplate(`<section data-page="first" data-height="1000">
  <div data-qm="text" style="left:0px;top:80px;width:400px;height:40px">{{char}}</div>
  <div data-qm="body" style="left:0px;top:200px;width:200px;height:300px"></div>
  <div data-qm="text" style="left:0px;top:600px;width:400px;height:40px">尾注</div>
</section><section data-page="rest"><div data-qm="body" style="left:0px;top:0px;width:200px;height:600px"></div></section>`).template;
const longDoc = body => {
    const doc = createDoc({template, templateId: 'custom:t', body, fields: excerptFields({charName: '林舟'})});
    setRatio(doc, 'long');
    return doc;
};
const layout = doc => layoutDoc(doc, {measurer: fakeMeasurer(), makePage: () => makeContinuationPage(doc)});

test('long page is a ratio option; switching in keeps positions, switching out scales the long page into the new height', () => {
    assert.ok(RATIOS.some(ratio => ratio.key === 'long' && ratio.label === '长图'));
    const doc = createDoc({template, templateId: 'custom:t', body: '字', fields: {}});
    const ys = () => doc.pages[0].elements.map(element => element.y);
    const before = ys();
    assert.equal(setRatio(doc, 'long'), true);
    assert.deepEqual(ys(), before);
    assert.equal(doc.pages[0].h, 1000, 'remembers the old page height for background stretching');
    doc.pages[0].h = 2880;      // 排过以后长成了 2880 高
    const body = doc.pages[0].elements.find(element => element.kind === 'body');
    body.h = 2000;
    assert.equal(setRatio(doc, '3:4'), true);
    assert.deepEqual(ys(), before.map(y => Math.round(y * 1440 / 2880 * 100) / 100));
    assert.equal(body.h, 1000, 'the grown body box goes back inside the page so the text paginates');
    assert.equal(doc.pages[0].h, undefined);
});

test('long page: the body box takes the whole text and grows, boxes below move down, the page fits the content', () => {
    const doc = longDoc('字'.repeat(100));     // 每行 10 字 → 10 行 × 30 = 300（正好原高）
    let result = layout(doc);
    assert.equal(doc.pages.length, 1);
    const [title, body, footer] = doc.pages[0].elements;
    assert.equal(body.h, 300);
    assert.equal(title.h, 30, 'text boxes fit their text too (40 → 30, what is below moves up 10)');
    assert.equal(body.y, 190);
    const gap = () => footer.y - (body.y + body.h);
    assert.equal(gap(), 100);
    assert.equal(result.pages[0].h, footer.y + 30 + 80, 'bottom margin equals the top margin of the highest element');
    assert.deepEqual(result.pages[0].slices[body.id], {start: 0, end: 100});
    // 正文加长：正文框长高，尾注往下挪同样的距离，页高跟着长。
    doc.body = '字'.repeat(400);
    result = layout(doc);
    assert.equal(body.h, 1200);
    assert.equal(gap(), 100);
    assert.equal(result.pages[0].h, footer.y + 30 + 80);
    assert.equal(doc.pages[0].h, result.pages[0].h);
    // 再排一次不会越挪越远；正文变短时尾注跟着往上回。
    const settled = footer.y;
    result = layout(doc);
    assert.equal(footer.y, settled);
    doc.body = '字'.repeat(50);
    result = layout(doc);
    assert.equal(body.h, 150);
    assert.equal(gap(), 100);
    assert.equal(result.pages[0].h, footer.y + 30 + 80);
    assert.equal(normalizeDoc(JSON.parse(JSON.stringify(doc))).pages[0].h, result.pages[0].h);
    assert.equal(pageHeight(doc), result.pages[0].h);
});

test('long page: manual page breaks still start a new page; text over the canvas limit flows on to a continuation page', () => {
    const doc = longDoc(`${'字'.repeat(30)}${PAGE_BREAK}${'字'.repeat(20)}`);
    const result = layout(doc);
    assert.equal(doc.pages.length, 2);
    assert.equal(result.pages[1].breakBefore, 30);
    const huge = longDoc('字'.repeat(10 * 400));   // 400 行 × 30 = 12000：放得下
    layout(huge);
    assert.equal(huge.pages.length, 1);
    const over = longDoc('字'.repeat(10 * 700));   // 21000 高：超过长图上限，多出的排到续页
    const flowed = layout(over);
    assert.ok(over.pages.length >= 2);
    assert.ok(flowed.pages.every(page => page.h <= MAX_PAGE_HEIGHT));
    assert.equal(flowed.remaining, 0);
});

test('long page geometry helpers: growth pushes what is below, margins clamp, full-page backgrounds stretch', () => {
    const elements = [
        {id: 'a', kind: 'text', x: 0, y: 100, w: 100, h: 50, props: {}},
        {id: 'b', kind: 'rect', x: 0, y: 150, w: 100, h: 50, props: {}},
        {id: 'c', kind: 'rect', x: 200, y: 120, w: 100, h: 50, props: {}},
        {id: 'd', kind: 'text', x: 0, y: 300, w: 100, h: 50, props: {}},
    ];
    growElements(elements, new Map([['a', 150], ['d', 20]]));
    assert.deepEqual(elements.map(element => [element.y, element.h]), [[100, 150], [250, 50], [120, 50], [400, 20]]);
    assert.equal(longPageHeight(elements), 420 + 100);
    assert.equal(longPageHeight([{id: 'x', kind: 'rect', x: 0, y: 2, w: 10, h: 10, props: {}}], {min: 0}), 12 + LONG_MARGIN.min);
    assert.equal(longPageHeight([{id: 'x', kind: 'rect', x: 0, y: 900, w: 10, h: 10, props: {}}], {min: 0}), 910 + LONG_MARGIN.max);
    assert.equal(longPageHeight([{id: 'x', kind: 'rect', hidden: true, x: 0, y: 900, w: 10, h: 10, props: {}}], {min: 0}), LONG_MARGIN.fallback * 2);
    const bg = makeBackgroundLayer({}, 1000), moved = {...makeBackgroundLayer({}, 1000), y: 200, h: 300};
    stretchBackgrounds([bg, moved], 1000, 2400);
    assert.equal(bg.h, 2400);
    assert.equal(moved.h, 300, 'a background the user moved off the page edges keeps its size');
});

test('long page with a background layer: the layer follows the page height', () => {
    const doc = longDoc('字'.repeat(400));
    doc.pages[0].elements.unshift(makeBackgroundLayer({}, 1000));
    const result = layout(doc);
    assert.equal(doc.pages[0].elements[0].h, result.pages[0].h);
});

test('export size: presets fill the numbers, the lock keeps the page ratio, editing a number switches to custom', () => {
    const W = 1080, H = 1440;
    const start = normalizeExportChoice(null);
    assert.deepEqual(start, {preset: '1', w: 0, h: 0, lock: true, format: 'png'});
    assert.deepEqual(choiceSize(start, W, H), {w: 1080, h: 1440, lock: true});
    assert.deepEqual(choiceSize(pickExportPreset(start, '3', W, H), W, H), {w: 3240, h: 4320, lock: true});
    let choice = editExportWidth(pickExportPreset(start, '2', W, H), 1500, W, H);
    assert.deepEqual(choice, {preset: 'custom', w: 1500, h: 2000, lock: true});
    choice = editExportHeight(choice, 1000, W, H);
    assert.deepEqual(choice, {preset: 'custom', w: 750, h: 1000, lock: true});
    choice = toggleExportLock(choice, W, H);
    choice = editExportHeight(choice, 750, W, H);
    assert.deepEqual(choice, {preset: 'custom', w: 750, h: 750, lock: false});
    // 解开锁：页面按比例放进框里、居中，留出的边透明。
    const fitted = exportGeometry(choice, W, H);
    assert.deepEqual([fitted.width, fitted.height], [750, 750]);
    assert.deepEqual(fitted.draw, {x: 93, y: 0, w: 563, h: 750});
    // 锁回去：高按宽重算。
    assert.deepEqual(toggleExportLock(choice, W, H), {preset: 'custom', w: 750, h: 1000, lock: true});
    assert.deepEqual(pickExportPreset(choice, 'custom', W, H), {preset: 'custom', w: 750, h: 750, lock: false});
    assert.equal(normalizeExportChoice({preset: 'x', w: -3, h: 'a', lock: false}).preset, '1');
});

test('export size: long pages only take a width; sizes over the canvas limit shrink in proportion', () => {
    const long = choiceSize({preset: 'custom', w: 2160, h: 500, lock: false}, 1080, 9000, {long: true});
    assert.deepEqual(long, {w: 2160, h: 18000, lock: true});
    const limits = {side: 16384, area: 67_108_864};
    const tall = exportGeometry({preset: '3', w: 0, h: 0, lock: true}, 1080, 15000, {long: true, limits});
    assert.equal(tall.clamped, true);
    assert.ok(tall.height <= limits.side && tall.width * tall.height <= limits.area);
    assert.ok(Math.abs(tall.width / tall.height - 1080 / 15000) < 0.001, 'keeps the ratio');
    assert.deepEqual(tall.draw, {x: 0, y: 0, w: tall.width, h: tall.height});
    const area = exportGeometry({preset: 'custom', w: 9000, h: 12000, lock: true}, 1080, 1440, {limits: {side: 16384, area: 16_777_216}});
    assert.equal(area.clamped, true);
    assert.ok(area.width * area.height <= 16_777_216);
    assert.equal(exportGeometry({preset: '2', w: 0, h: 0, lock: true}, 1080, 1440, {limits}).clamped, false);
    assert.deepEqual(canvasLimits({navigator: {userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'}}), {side: 16384, area: 16_777_216});
    assert.ok(estimatePngBytes(2160, 2880, {grain: 40}) > estimatePngBytes(2160, 2880));
    assert.equal(formatBytes(3.4 * 1048576), '约 3.4 MB');
    assert.equal(formatBytes(800 * 1024), '约 800 KB');
});
