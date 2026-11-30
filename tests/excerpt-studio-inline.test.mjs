import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSpans, applySpanStyle, clearSpanStyle, toggleSpanStyle, spanStyleAt, diffEdit, shiftSpans, remapSpans, spanCss, SPAN_LIMIT}
    from '../features/excerpt/qianmu-excerpt-spans.js';
import {createDoc, createDocFromScheme, schemeFromDoc, normalizeDoc, normalizeScheme, normalizeElement} from '../features/excerpt/qianmu-excerpt-doc.js';
import {parseExcerptTemplate, excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {refreshTextBindings} from '../features/excerpt/qianmu-excerpt-bind.js';
import {applyPalette} from '../features/excerpt/qianmu-excerpt-palette.js';

const plain = spans => spans.map(({s, e, ...style}) => [s, e, style]);

test('span model: clamps, drops empty or unstyled runs, resolves overlaps and merges equal neighbours', () => {
    const spans = normalizeSpans([
        {s: 4, e: 2, bold: true}, {s: 0, e: 3, bold: true}, {s: 3, e: 5, bold: true}, {s: 4, e: 9, italic: true},
        {s: 6, e: 8, deco: 'nope'}, {s: 7, e: 40, color: '#ABCDEF', refs: {color: 'p1', bg: 'p2'}},
    ], 10);
    assert.deepEqual(plain(spans), [[0, 5, {bold: true}], [5, 9, {italic: true}], [9, 10, {color: '#abcdef', refs: {color: 'p1'}}]]);
    assert.equal(normalizeSpans(Array.from({length: SPAN_LIMIT + 20}, (_, at) => ({s: at * 2, e: at * 2 + 1, bold: true}))).length, SPAN_LIMIT);
    assert.deepEqual(normalizeSpans('<b>not html</b>'), []);
});

test('applying, toggling and clearing styles over a selection splits and re-merges runs', () => {
    let spans = applySpanStyle([], 2, 6, {bold: true});
    assert.deepEqual(plain(spans), [[2, 6, {bold: true}]]);
    spans = applySpanStyle(spans, 4, 8, {color: '#ff0000'});
    assert.deepEqual(plain(spans), [[2, 4, {bold: true}], [4, 6, {color: '#ff0000', bold: true}], [6, 8, {color: '#ff0000'}]]);
    // 选区里有一部分没加粗：先全设上；再点一次全去掉。
    spans = toggleSpanStyle(spans, 2, 8, 'bold');
    assert.deepEqual(plain(spans), [[2, 4, {bold: true}], [4, 8, {color: '#ff0000', bold: true}]]);
    spans = toggleSpanStyle(spans, 2, 8, 'bold');
    assert.deepEqual(plain(spans), [[4, 8, {color: '#ff0000'}]]);
    // 下划线与波浪线是同一项的两种值。
    spans = toggleSpanStyle(spans, 0, 3, 'deco', 'underline');
    spans = toggleSpanStyle(spans, 0, 3, 'deco', 'wavy');
    assert.equal(spanStyleAt(spans, 0, 3).deco, 'wavy');
    // 颜色引用色板格子；改成不引用的颜色时引用去掉。
    spans = applySpanStyle(spans, 4, 6, {color: '#00ff00', refs: {color: 'p1'}});
    assert.deepEqual(spanStyleAt(spans, 4, 6).refs, {color: 'p1'});
    spans = applySpanStyle(spans, 4, 5, {color: '#0000ff'});
    assert.equal(spanStyleAt(spans, 4, 5).refs, undefined);
    assert.deepEqual(spanStyleAt(spans, 4, 8), {});
    // 描边去掉时粗细一起去掉；清除只动选中的那一截。
    spans = applySpanStyle(spans, 0, 8, {stroke: '#111111', strokeW: 2});
    spans = applySpanStyle(spans, 0, 8, {stroke: undefined});
    assert.ok(spans.every(run => run.strokeW === undefined));
    spans = clearSpanStyle(spans, 1, 7);
    assert.deepEqual(plain(spans), [[0, 1, {deco: 'wavy'}], [7, 8, {color: '#ff0000'}]]);
});

test('edit diff uses the caret to place typing and deletion among repeated characters', () => {
    assert.deepEqual(diffEdit('aab', 'aaab', 2), {at: 1, del: 0, ins: 1});
    assert.deepEqual(diffEdit('aab', 'aaab'), {at: 2, del: 0, ins: 1});
    assert.deepEqual(diffEdit('aaab', 'aab', 1), {at: 1, del: 1, ins: 0});
    assert.deepEqual(diffEdit('春江花月夜', '春水花月夜', 2), {at: 1, del: 1, ins: 1});
    assert.deepEqual(diffEdit('一二三', '一二三'), {at: 3, del: 0, ins: 0});
});

test('ranges shift on edits: typing inside or at the end extends, before shifts, deletion trims, replacement inherits', () => {
    const base = [{s: 2, e: 5, bold: true}];
    assert.deepEqual(plain(shiftSpans(base, {at: 3, ins: 2})), [[2, 7, {bold: true}]], 'typing inside');
    assert.deepEqual(plain(shiftSpans(base, {at: 5, ins: 2})), [[2, 7, {bold: true}]], 'typing at the end carries the style on');
    assert.deepEqual(plain(shiftSpans(base, {at: 2, ins: 2})), [[4, 7, {bold: true}]], 'typing at the start pushes it');
    assert.deepEqual(plain(shiftSpans(base, {at: 0, ins: 1})), [[3, 6, {bold: true}]]);
    assert.deepEqual(plain(shiftSpans(base, {at: 9, ins: 3})), [[2, 5, {bold: true}]], 'typing after it leaves it');
    assert.deepEqual(plain(shiftSpans(base, {at: 1, del: 2})), [[1, 3, {bold: true}]], 'deleting across the start trims it');
    assert.deepEqual(plain(shiftSpans(base, {at: 4, del: 3})), [[2, 4, {bold: true}]], 'deleting across the end trims it');
    assert.deepEqual(shiftSpans(base, {at: 1, del: 6}), [], 'deleting all of it removes it');
    assert.deepEqual(plain(shiftSpans(base, {at: 2, del: 3, ins: 1})), [[2, 3, {bold: true}]], 'retyping over it keeps the style');
    assert.deepEqual(plain(shiftSpans(base, {at: 3, del: 4, ins: 2})), [[2, 5, {bold: true}]], 'replacement starting inside inherits');
    // 一串真实的改字：在加粗的「江」后面接着打、在前面插一个字、删掉加粗前一个字。
    let text = '春江花月', spans = [{s: 1, e: 2, bold: true}];
    const type = next => { spans = shiftSpans(spans, diffEdit(text, next)); text = next; };
    type('春江水花月'); assert.equal(text.slice(spans[0].s, spans[0].e), '江水');
    type('早春江水花月'); assert.equal(text.slice(spans[0].s, spans[0].e), '江水');
    type('早江水花月'); assert.equal(text.slice(spans[0].s, spans[0].e), '江水');
});

test('remapping follows a whole-text style onto a new value and keeps partial styles on the unchanged part', () => {
    assert.deepEqual(plain(remapSpans([{s: 0, e: 2, bold: true}], '林舟', '苏禾远')), [[0, 3, {bold: true}]]);
    assert.deepEqual(plain(remapSpans([{s: 0, e: 2, color: '#ff0000'}], '共读 · 林舟', '共读 · 苏禾')), [[0, 2, {color: '#ff0000'}]]);
    assert.deepEqual(plain(remapSpans([{s: 0, e: 9, bold: true}], null, '短')), [[0, 1, {bold: true}]]);
});

test('span css covers every style the toolbar offers', () => {
    const css = spanCss({color: '#ff0000', bold: true, italic: true, bg: '#ffff00', emph: true, deco: 'wavy', stroke: '#000000', strokeW: 2});
    for (const part of ['color:#ff0000', '-webkit-text-fill-color:#ff0000', 'font-weight:700', 'font-style:italic', 'background-color:#ffff00', 'text-emphasis:filled dot',
        'text-emphasis-position:under right', 'text-decoration-style:wavy', '-webkit-text-stroke:2px #000000']) assert.ok(css.includes(part), part);
});

const template = parseExcerptTemplate(`<section data-page="first" data-height="1000">
  <div data-qm="text" style="left:0px;top:0px;width:400px;height:40px">{{char}}</div>
  <div data-qm="body" style="left:0px;top:100px;width:200px;height:300px"></div>
</section>`).template;
const fieldsOf = name => excerptFields({charName: name, userName: '我'});

test('documents keep inline styles; schemes carry them across a field value change', () => {
    const doc = createDoc({template, templateId: 'custom:t', body: '正文', fields: fieldsOf('林舟')});
    const title = doc.pages[0].elements[0];
    assert.equal(title.text, '林舟');
    title.spans = [{s: 0, e: 2, bold: true, color: '#aa0000'}];
    const reread = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(plain(reread.pages[0].elements[0].spans), [[0, 2, {color: '#aa0000', bold: true}]]);
    // 方案：跟着字段走的文本框不存字，存下样式所对应的那段字。
    const scheme = normalizeScheme(JSON.parse(JSON.stringify(schemeFromDoc(doc))));
    const saved = scheme.first.elements[0];
    assert.equal(saved.text, undefined);
    assert.equal(saved.spanText, '林舟');
    const next = createDocFromScheme(scheme, {body: '别的', fields: fieldsOf('苏禾远')});
    const moved = next.pages[0].elements[0];
    assert.equal(moved.text, '苏禾远');
    assert.deepEqual(plain(moved.spans), [[0, 3, {color: '#aa0000', bold: true}]]);
    assert.equal(moved.spanText, undefined);
    // 写死的字：照原样带着字与样式。
    const fixed = normalizeElement({kind: 'text', x: 0, y: 0, w: 100, h: 40, text: '题记', src: null, spans: [{s: 1, e: 2, emph: true}]});
    assert.deepEqual(plain(fixed.spans), [[1, 2, {emph: true}]]);
    assert.equal(fixed.spanText, undefined);
});

test('bound text boxes move their inline styles to the new value; palette slots recolour span colours', () => {
    const doc = createDoc({template, templateId: 'custom:t', body: '正文', fields: fieldsOf('林舟')});
    const title = doc.pages[0].elements[0];
    title.bind = {field: 'char'};
    title.spans = [{s: 0, e: 2, bg: '#ffee00', refs: {bg: 'p1'}}];
    doc.fields = fieldsOf('苏禾远');
    refreshTextBindings(doc);
    assert.equal(title.text, '苏禾远');
    assert.deepEqual(plain(title.spans), [[0, 3, {bg: '#ffee00', refs: {bg: 'p1'}}]]);
    doc.palette = [{id: 'p1', name: '', color: '#123456'}];
    applyPalette(doc);
    assert.equal(title.spans[0].bg, '#123456');
    doc.palette = [];
    applyPalette(doc);
    assert.equal(title.spans[0].bg, '#123456');
    assert.equal(title.spans[0].refs, undefined, 'a deleted slot leaves the colour and drops the link');
});
