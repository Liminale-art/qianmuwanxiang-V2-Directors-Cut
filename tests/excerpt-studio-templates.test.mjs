// 书摘成图第四批：模板分组、七套新内置模板（两个入口都能用）、新建模板的占位说明、旧稿的锁照原样读。
import test from 'node:test';
import assert from 'node:assert/strict';
import {BUILTIN_TEMPLATES, BUILTIN_GROUP, parseExcerptTemplate, excerptFields, TEMPLATE_GUIDE, TEMPLATE_PLACEHOLDER, TEMPLATE_STARTER, PAGE_WIDTH} from '../features/excerpt/qianmu-excerpt-template.js';
import {createDoc, normalizeDoc, normalizeStudioSettings, normalizeLock, builtinTemplate, pageHeight} from '../features/excerpt/qianmu-excerpt-doc.js';

const NEW_IDS = ['builtin:triptych', 'builtin:cyanotype', 'builtin:column', 'builtin:film', 'builtin:pictorial', 'builtin:centered', 'builtin:hairline'];
const collection = excerptFields({charName: '沈砚', userName: '阿遥', floor: 42, sentAt: '2023-5-20 @21h 05m 10s 1ms'});
const reader = excerptFields({charName: '书友', userName: '阿遥', createdAt: '2026-11-20T10:00:00Z', book: '某书', author: '某人', note: '记一笔'});

test('the seven reference templates are built in, in the 千幕 group, and shown in both entry points', () => {
    assert.equal(BUILTIN_GROUP, '千幕');
    const ids = BUILTIN_TEMPLATES.map(item => item.id);
    for (const id of NEW_IDS) {
        assert.ok(ids.includes(id), id);
        assert.equal(BUILTIN_TEMPLATES.find(item => item.id === id).scope, undefined, `${id} is not limited to one entry point`);
    }
    const names = NEW_IDS.map(id => builtinTemplate(id).name);
    assert.equal(new Set(names).size, names.length, 'distinct names');
});

test('new templates fill in both scopes, leave no raw placeholders, and keep every box on the page', () => {
    for (const id of NEW_IDS) {
        const template = builtinTemplate(id);
        assert.ok(template.rest, `${id} has a continuation page`);
        for (const fields of [collection, reader]) {
            const doc = createDoc({template, templateId: id, body: '正文一段。\n第二段。', fields});
            const height = pageHeight(doc);
            for (const layout of [doc.pages[0], doc.restLayout]) {
                assert.ok(layout.elements.some(item => item.kind === 'body'), `${id} has a body box`);
                for (const element of layout.elements) {
                    assert.ok(element.x >= 0 && element.x + element.w <= PAGE_WIDTH + 0.5, `${id} ${element.kind} inside width`);
                    assert.ok(element.y >= 0 && element.y + element.h <= height + 0.5, `${id} ${element.kind} inside height`);
                    if (element.kind === 'text') assert.doesNotMatch(element.text, /\{\{/, `${id} text resolved: ${element.text}`);
                }
            }
            // 正文框之外至少有一处诗句之类的固定字或占位字段
            assert.ok(doc.pages[0].elements.some(item => item.kind === 'text' && item.text.trim()), id);
        }
    }
});

test('new templates use only fields both entry points have; fixed lines are classical poetry, not reference text', () => {
    const allowed = new Set(['pair', 'date', 'md', 'weekday', 'time']);
    for (const id of NEW_IDS) {
        const source = BUILTIN_TEMPLATES.find(item => item.id === id).source;
        for (const [, name] of source.matchAll(/\{\{\s*([a-z]+)\s*\}\}/g)) assert.ok(allowed.has(name), `${id} uses {{${name}}}`);
        assert.doesNotMatch(source.replace(/\{\{\s*[a-z]+\s*\}\}/g, ''), /data-qm="text"[^>]*>[^<]*[A-Za-z]{3,}/, `${id}: no Latin display text`);
        assert.doesNotMatch(source, /<img|<script|url\(/i);
    }
});

test('film template draws its sprocket holes as fixed decoration that survives sanitizing', () => {
    const template = builtinTemplate('builtin:film');
    assert.equal((template.first.decor.match(/<rect /g) || []).length, 24);
    assert.match(template.first.decor, /^<svg class="film-holes"/);
});

test('template groups: user templates keep a group name; empty or bad names are dropped', () => {
    const state = normalizeStudioSettings({templates: [
        {id: 't1', source: TEMPLATE_STARTER, group: '  诗页  '},
        {id: 't2', source: TEMPLATE_STARTER, group: ''},
        {id: 't3', source: TEMPLATE_STARTER, group: 7},
        {id: 't4', source: TEMPLATE_STARTER, group: '一二三四五六七八九十一二三四五六七八九十多出来'},
        {id: 't5', source: TEMPLATE_STARTER},
    ]});
    assert.deepEqual(state.templates.map(item => item.group ?? null), ['诗页', null, null, '一二三四五六七八九十一二三四五六七八九十', null]);
    // 没分组的旧模板照原样读回（没有多出 group 字段）
    assert.equal('group' in state.templates[4], false);
});

test('a new template starts empty; the grey placeholder carries the syntax guide and a minimal example that parses', () => {
    assert.ok(TEMPLATE_PLACEHOLDER.startsWith(TEMPLATE_GUIDE));
    const example = TEMPLATE_PLACEHOLDER.slice(TEMPLATE_PLACEHOLDER.indexOf('<style>'));
    assert.equal(parseExcerptTemplate(example).ok, true);
    assert.equal(parseExcerptTemplate('').ok, false);
});

test('one lock: old drafts with only position or only style locked still read both flags as stored', () => {
    assert.deepEqual(normalizeLock({pos: true}), {pos: true, style: false});
    assert.deepEqual(normalizeLock({style: true}), {pos: false, style: true});
    const doc = createDoc({template: builtinTemplate('builtin:book'), templateId: 'builtin:book', body: '正文', fields: collection});
    doc.pages[0].elements[0].lock = {pos: false, style: true};
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(reopened.pages[0].elements[0].lock, {pos: false, style: true}, 'stored as is; the studio shows it locked');
});
