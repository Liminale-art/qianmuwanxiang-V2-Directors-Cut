// 书摘成图 1.59.638 后反馈：模板身份（改过不再变「未命名」）、存成版式的自建模板、恢复模板样式、模板文件导入导出、新建画布、线条外框缩放。
import test from 'node:test';
import assert from 'node:assert/strict';
import {excerptFields, TEMPLATE_STARTER} from '../features/excerpt/qianmu-excerpt-template.js';
import {createDoc, createDocFromScheme, createBlankDoc, normalizeDoc, normalizeScheme, normalizeStudioSettings, normalizeTemplateRecord, schemeFromDoc,
    builtinTemplate, makeContinuationPage} from '../features/excerpt/qianmu-excerpt-doc.js';
import {nextCopyName, stampTemplateRefs, templateStyleOf, restoredProps, packTemplateFile, readTemplateFile, remapSchemeImages, TEMPLATE_FILE_TYPE}
    from '../features/excerpt/qianmu-excerpt-library.js';
import {scaleLineAbout} from '../features/excerpt/qianmu-excerpt-shape.js';
import {layoutDoc} from '../features/excerpt/qianmu-excerpt-render.js';
import {imageIdsOf} from '../features/excerpt/qianmu-excerpt-store.js';

const fields = excerptFields({charName: '沈砚', userName: '阿遥', floor: 42, sentAt: '2023-5-20 @21h 05m 10s 1ms'});
const body = '第一段正文。\n第二段正文。';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 4, 8, 6, 0, 0, 0, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 9, 9, 9, 9]);
const fromBuiltin = (id = 'builtin:centered') => createDoc({template: builtinTemplate(id), templateId: id, body, fields});
// 存成模板：与排版台的「新建模板／覆盖／另存为副本」同一步骤（先定记号，再取版式）。
function saveAsTemplate(doc, name) {
    stampTemplateRefs([...doc.pages, doc.restLayout]);
    const scheme = schemeFromDoc(doc);
    delete scheme.modified; delete scheme.schemeId; scheme.name = name;
    return normalizeTemplateRecord({id: 't_mine', name, scheme, updatedAt: 1});
}

test('copy names add the next free number to the original name', () => {
    const taken = ['素笺 · 居中', '书页 · 竖题'];
    assert.equal(nextCopyName('素笺 · 居中', taken), '素笺 · 居中 2');
    assert.equal(nextCopyName('素笺 · 居中', [...taken, '素笺 · 居中 2']), '素笺 · 居中 3');
    // 副本的副本接着数，不叠成「… 2 2」
    assert.equal(nextCopyName('素笺 · 居中 2', [...taken, '素笺 · 居中 2']), '素笺 · 居中 3');
    assert.equal(nextCopyName('', []), '未命名模板 2');
    const long = '长'.repeat(60), name = nextCopyName(long, []);
    assert.ok(Array.from(name).length <= 40 && name.endsWith(' 2'), name);
});

test('a template keeps its identity: elements carry template refs, and modified / scheme origin survive storage', () => {
    const doc = fromBuiltin();
    assert.equal(doc.name, '素笺 · 居中');
    assert.equal(doc.modified, undefined, 'a fresh doc is not marked modified');
    const refs = doc.pages[0].elements.map(element => element.tpl);
    assert.ok(refs.every(ref => /^f\d+$/.test(ref)), refs.join());
    assert.ok(doc.restLayout.elements.every(element => /^r\d+$/.test(element.tpl)));
    doc.modified = true; doc.schemeId = 's_abc';
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.equal(reopened.name, '素笺 · 居中', 'editing no longer clears the name');
    assert.equal(reopened.modified, true); assert.equal(reopened.schemeId, 's_abc');
    assert.deepEqual(reopened.pages[0].elements.map(element => element.tpl), refs);
    // 坏的值丢掉
    const bad = normalizeDoc({...JSON.parse(JSON.stringify(doc)), modified: 'yes', schemeId: '<x>'});
    assert.equal('modified' in bad, false); assert.equal('schemeId' in bad, false);
    assert.equal(normalizeDoc({...JSON.parse(JSON.stringify(doc)), pages: [{...doc.pages[0], elements: [{...doc.pages[0].elements[0], tpl: 'a b'}]}]}).pages[0].elements[0].tpl, undefined);
    // 「上次的版式」带着来历：下次起稿照样显示模板名与改动标记
    const last = normalizeScheme(JSON.parse(JSON.stringify(schemeFromDoc(doc))));
    const next = createDocFromScheme(last, {body: '另一条', fields});
    assert.equal(next.name, '素笺 · 居中'); assert.equal(next.modified, true); assert.equal(next.templateId, 'builtin:centered');
    // 续页复制的元素留着记号（恢复模板样式也找得到）
    assert.deepEqual(makeContinuationPage(doc).elements.map(element => element.tpl), doc.restLayout.elements.map(element => element.tpl));
});

test('custom templates come in two kinds: HTML source, or a layout saved from the canvas', () => {
    const doc = fromBuiltin();
    const saved = saveAsTemplate(doc, '我的素笺');
    assert.equal(saved.name, '我的素笺');
    assert.equal('modified' in saved.scheme, false, 'a stored template is its own original');
    const state = normalizeStudioSettings({templates: [
        {id: 't_html', source: TEMPLATE_STARTER, group: '诗页', updatedAt: 3},
        {...saved, group: '诗页', scheme: {...saved.scheme, modified: true, schemeId: 's_x'}},
        {id: 't_bad', scheme: {v: 2}},
        {id: 't_none'},
    ]});
    assert.deepEqual(state.templates.map(item => item.id), ['t_html', 't_mine']);
    assert.equal(state.templates[0].source, TEMPLATE_STARTER); assert.equal('scheme' in state.templates[0], false);
    assert.equal(state.templates[1].name, '我的素笺'); assert.equal(state.templates[1].group, '诗页');
    assert.equal('modified' in state.templates[1].scheme, false); assert.equal('schemeId' in state.templates[1].scheme, false);
    assert.equal(normalizeTemplateRecord({scheme: saved.scheme}).name, '我的素笺', 'name falls back to the layout name');
});

test('restore template style: HTML templates clear the overrides, saved layouts bring back their stored style; rotation stays', () => {
    const doc = fromBuiltin();
    const title = doc.pages[0].elements.find(element => element.cls === 'cen-title');
    title.props = {color: '#aa0000', size: 80};
    // HTML 模板：模板里的样子就是类样式，props 清空
    assert.deepEqual(restoredProps({...title.props, rotate: 12}, null), {rotate: 12});
    // 存成模板后再改：恢复到存下的样子
    const record = saveAsTemplate(doc, '我的素笺');
    const again = createDocFromScheme(record.scheme, {body, fields, name: record.name});
    const copy = again.pages[0].elements.find(element => element.cls === 'cen-title');
    copy.props = {color: '#0000ff', size: 30, rotate: -20};
    const style = templateStyleOf(record.scheme, copy.tpl, 'first');
    assert.deepEqual(style, {color: '#aa0000', size: 80});
    assert.deepEqual(restoredProps(copy.props, style), {color: '#aa0000', size: 80, rotate: -20});
    // 自己加的元素（没有记号）与找不到的记号：清掉
    assert.equal(templateStyleOf(record.scheme, undefined), null);
    assert.equal(templateStyleOf(record.scheme, 'k_nothere'), null);
    // 续页上的元素先找续页
    const restRef = record.scheme.rest.elements[0].tpl;
    assert.deepEqual(templateStyleOf(record.scheme, restRef, 'rest'), record.scheme.rest.elements[0].props);
});

test('template refs: missing ones and duplicates within a page get new refs, unique ones stay', () => {
    const layout = {elements: [{tpl: 'f0'}, {tpl: 'f0'}, {}, {tpl: 'f3'}]};
    stampTemplateRefs([layout]);
    const refs = layout.elements.map(element => element.tpl);
    assert.equal(refs[0], 'f0'); assert.equal(refs[3], 'f3');
    assert.equal(new Set(refs).size, 4, refs.join());
    assert.ok(refs.every(ref => /^[\w-]{1,48}$/.test(ref)));
});

test('template file: a saved layout exports with its images and imports with fresh image ids', async () => {
    const doc = fromBuiltin('builtin:pictorial');
    const frame = doc.pages[0].elements.find(element => element.kind === 'image');
    frame.image = {id: 'img_photo1', w: 400, h: 300, cx: 0.5, cy: 0.5, zoom: 1};
    doc.bg = {image: 'img_paper01', opacity: 0.6, w: 800, h: 1200};
    doc.pages[0].elements.push({...structuredClone(frame), id: 'e_mask', kind: 'shape', image: undefined, shape: {type: 'mask', mask: {id: 'img_mask01', w: 50, h: 50}}});
    const record = saveAsTemplate(normalizeDoc(JSON.parse(JSON.stringify(doc))), '画报改');
    const local = new Map([['img_photo1', {blob: new Blob([PNG], {type: 'image/png'}), w: 400, h: 300}], ['img_paper01', {blob: new Blob([JPEG]), w: 800, h: 1200}],
        ['img_mask01', {blob: new Blob([PNG]), w: 50, h: 50}]]);
    const {blob, missing} = await packTemplateFile({name: record.name, group: '海报', scheme: record.scheme}, {getImage: async id => local.get(id) || null});
    assert.equal(missing, 0);
    const text = await blob.text(), payload = JSON.parse(text);
    assert.equal(payload.type, TEMPLATE_FILE_TYPE); assert.equal(payload.version, 1); assert.equal(payload.name, '画报改'); assert.equal(payload.group, '海报');
    assert.deepEqual(payload.images.map(item => item.id).sort(), ['img_mask01', 'img_paper01', 'img_photo1']);

    const read = await readTemplateFile(text);
    assert.equal(read.skipped, 0);
    assert.equal(read.record.name, '画报改'); assert.equal(read.record.group, '海报');
    assert.equal(read.images.length, 3);
    const newIds = new Set(read.images.map(item => item.id));
    assert.ok([...newIds].every(id => /^img_/.test(id) && !local.has(id)), 'image ids are replaced');
    assert.deepEqual(new Set(imageIdsOf(read.record.scheme)), newIds, 'the layout points at the new ids');
    // 类型按文件头认，不认文件里写的
    assert.deepEqual(read.images.map(item => item.blob.type).sort(), ['image/jpeg', 'image/png', 'image/png']);
    // 导回来可以直接起稿
    const reopened = createDocFromScheme(normalizeTemplateRecord({...read.record}).scheme, {body, fields, name: read.record.name});
    assert.ok(reopened.pages[0].elements.some(element => element.kind === 'image' && newIds.has(element.image?.id)));
});

test('template file import treats the file as untrusted', async () => {
    const record = saveAsTemplate(fromBuiltin(), '素笺改');
    const good = JSON.parse(await (await packTemplateFile({name: record.name, scheme: record.scheme}, {getImage: async () => null})).blob.text());
    const reject = async (value, pattern) => assert.rejects(() => readTemplateFile(typeof value === 'string' ? value : JSON.stringify(value)), pattern);
    await reject({...good, type: 'something-else'}, /不是千幕书摘模板文件/);
    await reject({...good, version: 2}, /不是千幕书摘模板文件/);
    await reject({...good, scheme: {v: 1}}, /版式无效/);
    await reject('{"type":"qianmu-excerpt-template","type":"x"}', /重复字段/);
    await reject({...good, images: [{id: '../evil', data: 'AAAA'}]}, /图无效/);
    await reject({...good, images: 'x'}, /图无效/);
    // 图：只收版式里用到的；认不出文件头的不收（图框变空），数量与大小有上限
    const scheme = structuredClone(good.scheme);
    const frame = {...structuredClone(scheme.first.elements[0]), kind: 'image', id: 'e_img', image: {id: 'img_used01', w: 10, h: 10, cx: 0.5, cy: 0.5, zoom: 1}};
    scheme.first.elements.push(frame);
    const html = btoa('<svg onload="alert(1)"></svg>');
    const read = await readTemplateFile(JSON.stringify({...good, scheme, images: [{id: 'img_used01', data: html}, {id: 'img_unused', data: btoa(String.fromCharCode(...PNG))}]}));
    assert.equal(read.images.length, 0, 'svg disguised as an image and unused images are not stored');
    assert.equal(read.skipped, 1);
    assert.equal(read.record.scheme.first.elements.find(element => element.kind === 'image').image, null, 'the frame is left empty');
    await assert.rejects(() => readTemplateFile(JSON.stringify({...good, scheme, images: [{id: 'img_used01', data: btoa(String.fromCharCode(...PNG))}]}),
        {limits: {fileBytes: 1 << 20, images: 4, imageBytes: 8, totalImageBytes: 64}}), /超过读取上限|体积无效/);
    await assert.rejects(() => readTemplateFile(JSON.stringify({...good, images: Array.from({length: 5}, (_, n) => ({id: `img_n${n}`, data: 'AAAA'}))}),
        {limits: {fileBytes: 1 << 20, images: 4, imageBytes: 8, totalImageBytes: 64}}), /超过 4 张/);
    // 样式与装饰照稿件规则清洗：外链去掉
    const dirty = structuredClone(good);
    dirty.scheme.template.css = '.page{background:url(https://example.invalid/x.png)}';
    dirty.scheme.first.decor = '<div onclick="x()"><script>x()</script>纹样</div>';
    const cleaned = await readTemplateFile(JSON.stringify(dirty));
    assert.doesNotMatch(cleaned.record.scheme.template.css, /https?:/);
    assert.doesNotMatch(cleaned.record.scheme.first.decor, /onclick|script/);
    assert.match(cleaned.record.scheme.first.decor, /纹样/);
});

test('template file import also takes an HTML template, and HTML templates export their source', async () => {
    const html = await readTemplateFile(TEMPLATE_STARTER);
    assert.deepEqual(html, {record: {source: TEMPLATE_STARTER}, images: [], skipped: 0});
    await assert.rejects(() => readTemplateFile('<div>没有页面</div>'), /data-page/);
    const {blob} = await packTemplateFile({name: '我的模板', source: TEMPLATE_STARTER}, {getImage: async () => null});
    const back = await readTemplateFile(await blob.text());
    assert.equal(back.record.source, TEMPLATE_STARTER);
    assert.equal(normalizeTemplateRecord(back.record).source, TEMPLATE_STARTER);
});

test('remapping images drops what is missing: empty frame, no mask shape, a mask page shape back to a rectangle', () => {
    const scheme = {pageShape: {type: 'mask', mask: {id: 'img_gone01', w: 9, h: 9}}, first: {elements: [{kind: 'image', image: {id: 'img_keep01'}}, {kind: 'shape', shape: {type: 'mask', mask: {id: 'img_gone02'}}}]}, rest: {elements: []}};
    const next = remapSchemeImages(scheme, new Map([['img_keep01', 'img_new001']]));
    assert.equal(next.pageShape, undefined);
    assert.deepEqual(remapSchemeImages(scheme, new Map([['img_gone01', 'img_new002']])).pageShape.mask.id, 'img_new002');
    assert.deepEqual(next.first.elements, [{kind: 'image', image: {id: 'img_new001'}}]);
    assert.equal(scheme.first.elements.length, 2, 'the input is not changed');
});

test('a blank canvas is one body box on white paper, belongs to no template, and lays out the text', () => {
    const doc = createBlankDoc({body, fields});
    assert.equal(doc.templateId, ''); assert.equal(doc.name, '');
    assert.equal(doc.paper, '#ffffff');
    assert.deepEqual(doc.pages[0].elements.map(element => element.kind), ['body']);
    assert.equal(doc.pages[0].elements[0].tpl, undefined);
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.equal(reopened.name, '');
    // 假测量：一律排得下（只验正文有地方去，不验字形）
    const measurer = {prepare() {}, fill() {}, fits: () => true, dispose() {}};
    const layout = layoutDoc(reopened, {measurer, makePage: () => makeContinuationPage(reopened)});
    assert.equal(layout.pages.length, 1);
    assert.ok(Object.values(layout.pages[0].slices).some(slice => slice.end > slice.start), 'the body text lands in the box');
});

test('line frame handles scale the whole line from the opposite side: length grows, direction and stroke stay', () => {
    const line = {x: 100, y: 200, w: 300, h: 100, dir: -1, props: {strokeWidth: 3}};
    // 右下角手柄往外拖一倍：以左上角为定点（ref 是外接框的右下角）
    const anchor = {x: 100, y: 200}, ref = {x: 400, y: 300};
    const out = scaleLineAbout(line, anchor, ref, {x: 700, y: 400});
    assert.deepEqual(out, {x: 100, y: 200, w: 600, h: 200, dir: -1});
    // 左边中点手柄：以右边中点为定点，只往横向拖也是整条等比
    const half = scaleLineAbout(line, {x: 400, y: 250}, {x: 100, y: 250}, {x: 250, y: 250});
    assert.equal(half.w, 150); assert.equal(half.h, 50); assert.equal(half.x, 250); assert.equal(half.y, 225);
    // 拖过定点不翻转，最短 4
    const tiny = scaleLineAbout(line, anchor, ref, {x: 50, y: 50});
    assert.ok(Math.hypot(tiny.w, tiny.h) >= 3.99 && tiny.w > 0, JSON.stringify(tiny));
    // 横线（高为 0）照样缩放，长度为 0 的线不动
    // 横线拖右上角：指针往右 200、往上一点，ref 跟着挪（外框让出的那圈不算进倍数）
    assert.equal(scaleLineAbout({x: 0, y: 10, w: 200, h: 0}, {x: 0, y: 10}, {x: 200, y: 10}, {x: 400, y: 4}).w, 400);
    assert.deepEqual(scaleLineAbout({x: 5, y: 5, w: 0, h: 0}, {x: 5, y: 5}, {x: 9, y: 9}, {x: 90, y: 90}), {x: 5, y: 5, w: 0, h: 0, dir: 1});
});
