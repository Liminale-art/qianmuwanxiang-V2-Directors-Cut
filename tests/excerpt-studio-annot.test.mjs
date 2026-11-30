// 书摘成图 R6：「批注」元素——伴读里有批注的划线成对入图（原文与批注），旁批／脚注／便签三种样式；方案只记位置与样式。
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAnnots, normalizeElement, createDoc, createDocFromScheme, schemeFromDoc, ANNOT_LOOKS, builtinTemplate} from '../features/excerpt/qianmu-excerpt-doc.js';
import {buildElement} from '../features/excerpt/qianmu-excerpt-render.js';
import {parseExcerptTemplate, ELEMENT_KINDS} from '../features/excerpt/qianmu-excerpt-template.js';
import {readerExcerptInput} from '../features/excerpt/qianmu-excerpt-sources.js';

// 够 buildElement 用的最小文档：元素记类名、数据、子节点与文字。
function fakeDocument() {
    const make = tag => ({ tagName: tag.toUpperCase(), className: '', dataset: {}, attrs: {}, childNodes: [], textContent: '',
        classList: { add() {} }, setAttribute(key, value) { this.attrs[key] = String(value); }, append(...nodes) { this.childNodes.push(...nodes); } });
    return { createElement: make, createElementNS: (ns, tag) => make(tag) };
}
const texts = node => node.childNodes.flatMap(child => child.childNodes.length ? [`${child.className}:${child.textContent}`, ...texts(child)] : [`${child.className}:${child.textContent}`]);

test('annotations keep only items with a note, at most 20, and the element defaults to 旁批', () => {
    const items = normalizeAnnots([{ id: 'n1', quote: '春水碧于天', note: '想起江南' }, { id: 'n2', quote: '只有划线', note: '  ' }, 'junk', ...Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, quote: 'q', note: `批${i}` }))]);
    assert.equal(items.length, 20); assert.deepEqual(items[0], { id: 'n1', quote: '春水碧于天', note: '想起江南' });
    assert.ok(!items.some(item => item.id === 'n2'), '没有批注的划线不收');
    const element = normalizeElement({ kind: 'annot', x: 0, y: 0, w: 600, h: 300, notes: items.slice(0, 2), look: 'nope' });
    assert.deepEqual([element.look, element.notes.length, element.vertical], ['margin', 2, false]);
    assert.deepEqual(ANNOT_LOOKS, ['margin', 'foot', 'sticky']);
    assert.ok(ELEMENT_KINDS.includes('annot'));
});

test('rendering: 旁批 and 便签 pair each quote with its note; 脚注 numbers the quotes and lists the notes under a rule', () => {
    const doc = createDoc({ template: builtinTemplate('builtin:coread'), templateId: 'builtin:coread', body: '正文', fields: {} });
    const notes = [{ id: 'a', quote: '春水碧于天', note: '想起江南' }, { id: 'b', quote: '画船听雨眠', note: '' }, { id: 'c', quote: '', note: '只有批注' }].filter(item => item.note);
    const draw = look => buildElement(fakeDocument(), doc, doc.pages[0], normalizeElement({ kind: 'annot', x: 0, y: 0, w: 600, h: 300, notes, look }), null, { families: new Map() }, 3);
    const margin = draw('margin');
    assert.match(margin.className, /qm-annot is-margin/);
    assert.deepEqual(texts(margin), ['qm-ann:', 'qm-quote:春水碧于天', 'qm-note:想起江南', 'qm-ann:', 'qm-note:只有批注'], '没有原文的只放批注');
    assert.match(draw('sticky').className, /is-sticky/);
    const foot = draw('foot');
    assert.deepEqual(texts(foot).filter(line => !line.startsWith('qm-ann')), ['qm-quote:春水碧于天', 'qm-ref:1', 'qm-foot:', 'qm-note:1 想起江南', 'qm-note:2 只有批注']);
    const one = buildElement(fakeDocument(), doc, doc.pages[0], normalizeElement({ kind: 'annot', x: 0, y: 0, w: 600, h: 300, notes: notes.slice(0, 1), look: 'foot' }), null, { families: new Map() }, 3);
    assert.ok(texts(one).includes('qm-ref:※') && texts(one).includes('qm-note:※ 想起江南'), '只有一条时用 ※');
});

test('a scheme keeps the position and look but not the notes; a new doc from it gets the notes it is given (or drops the element)', () => {
    const doc = createDoc({ template: builtinTemplate('builtin:coread'), templateId: 'builtin:coread', body: '正文', fields: {} });
    doc.pages[0].elements.push(normalizeElement({ kind: 'annot', x: 10, y: 20, w: 600, h: 300, look: 'sticky', notes: [{ id: 'a', quote: '春水', note: '江南' }] }));
    const scheme = schemeFromDoc(doc), saved = scheme.first.elements.find(item => item.kind === 'annot');
    assert.deepEqual([saved.look, saved.notes], ['sticky', []]);
    const next = createDocFromScheme(scheme, { body: '别的正文', fields: {}, notes: [{ id: 'b', quote: '画船', note: '听雨' }] });
    assert.deepEqual(next.pages[0].elements.find(item => item.kind === 'annot').notes, [{ id: 'b', quote: '画船', note: '听雨' }]);
    assert.equal(createDocFromScheme(scheme, { body: '别的正文', fields: {} }).pages[0].elements.some(item => item.kind === 'annot'), false, '没有批注可放：这个元素不出现');
    // 模板里写 data-qm="annot"，可带 data-look。
    const parsed = parseExcerptTemplate('<style>.n{}</style><section data-page="first" data-name="测" data-height="1440"><div data-qm="body" style="left:0;top:0;width:900px;height:600px"></div><div data-qm="annot" data-look="foot" class="n" style="left:0;top:700px;width:900px;height:300px"></div></section>');
    assert.equal(parsed.template.first.elements.find(item => item.kind === 'annot')?.look, 'foot');
});

test('from the reader: the book\'s annotated highlights become the choices, and the opened one is the default', () => {
    const notes = [{ id: 'h1', kind: 'highlight', text: '春水碧于天', annotation: '想起江南', ch: 0 }, { id: 'h2', kind: 'highlight', text: '只划线', ch: 0 },
        { id: 'b1', kind: 'bookmark', text: '', annotation: '书签不算', ch: 1 }, { id: 'h3', kind: 'highlight', text: '画船听雨眠', annotation: '雨', ch: 1 }];
    const input = readerExcerptInput(notes[0], notes, { book: '词选', char: '书友', user: '我' });
    assert.deepEqual(input.annotations, [{ id: 'h1', quote: '春水碧于天', note: '想起江南' }, { id: 'h3', quote: '画船听雨眠', note: '雨' }]);
    assert.equal(input.annotation, 'h1');
});
