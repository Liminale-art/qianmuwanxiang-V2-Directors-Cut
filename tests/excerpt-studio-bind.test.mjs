// 书摘成图 11-30 一批：插入摘录（来源、按段挑选、出处）、绑定元素（头像框、绑定字段，模板带着绑定走）、图片来源（链接）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {createDoc, createBlankDoc, createDocFromScheme, normalizeDoc, normalizeElement, normalizeScheme, normalizeTemplateRecord, schemeFromDoc, builtinTemplate, makeBackgroundLayer}
    from '../features/excerpt/qianmu-excerpt-doc.js';
import {normalizeOrigin, normalizeTextBind, normalizeAvatarBind, refreshTextBindings, originsOf, avatarTarget, avatarImageId, unbindImages, originLabel, bindToken}
    from '../features/excerpt/qianmu-excerpt-bind.js';
import {packTemplateFile, readTemplateFile, stampTemplateRefs} from '../features/excerpt/qianmu-excerpt-library.js';
import {imageIdsOf} from '../features/excerpt/qianmu-excerpt-store.js';
import {collectionExcerptSource, collectionOrigin, readerExcerptInput, excerptParagraphs} from '../features/excerpt/qianmu-excerpt-sources.js';
import {fetchImageLink, avatarUrls, createStAvatarHost} from '../features/excerpt/qianmu-excerpt-host.js';
import {textCollectionParagraphRanges} from '../features/text-collection/qianmu-text-collection-markup.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 4, 8, 6, 0, 0, 0, 1, 2, 3]);
const mainFields = excerptFields({charName: '沈砚', userName: '阿遥', floor: 42, sentAt: '2023-5-20 @21h 05m 10s 1ms'});
const inserted = normalizeOrigin({id: 'item-2', kind: 'collection', title: '另一段话', char: '林舟', user: '阿遥', avatar: 'linzhou.png', floor: 7, sentAt: '2024-1-2 @08h 00m 00s 0ms'});
const readerNote = normalizeOrigin({id: 'note_1', kind: 'reader', char: '书友', user: '阿遥', book: '某书', author: '某人', chapter: '第三章 雨夜', sentAt: '2026-11-20T10:00:00Z'});

function blankWith(elements, fields = mainFields) {
    const doc = createBlankDoc({body: '正文一段。', fields});
    doc.pages[0].elements.push(...elements.map(item => normalizeElement(item)));
    return doc;
}
const boundText = (field, extra = {}) => ({kind: 'text', x: 100, y: 100, w: 400, h: 60, text: '', src: bindToken(field), bind: {field, ...extra}});

test('origins and bindings are normalized as optional fields; bad values are dropped, not guessed', () => {
    assert.deepEqual(inserted, {id: 'item-2', kind: 'collection', title: '另一段话', char: '林舟', user: '阿遥', sentAt: '2024-1-2 @08h 00m 00s 0ms', avatar: 'linzhou.png', floor: 7});
    assert.equal(normalizeOrigin({id: 'bad id with spaces'}), null);
    assert.equal(normalizeOrigin({id: 'ok', avatar: '../secret.png'}).avatar, undefined, 'avatar file names never carry paths');
    assert.deepEqual(normalizeTextBind({field: 'chapter', from: 'note_1'}), {field: 'chapter', from: 'note_1'});
    assert.equal(normalizeTextBind({field: 'note'}), null, 'only the offered fields can be bound');
    assert.deepEqual(normalizeAvatarBind({avatar: 'pick', file: 'a.png', name: '某角色'}), {avatar: 'pick', file: 'a.png', name: '某角色'});
    assert.equal(normalizeAvatarBind({avatar: 'pick'}), null, 'a picked avatar needs its file');
    assert.deepEqual(normalizeAvatarBind({avatar: 'user', from: 'x'}), {avatar: 'user'});
    const text = normalizeElement({kind: 'text', text: '一段', bind: {field: 'char'}, origins: [inserted, {id: 'item-2'}, {nope: 1}]});
    assert.deepEqual(text.bind, {field: 'char'});
    assert.equal(text.origins.length, 1, 'duplicate and invalid origins are dropped');
    const frame = normalizeElement({kind: 'image', bind: {avatar: 'char', from: 'item-2'}, image: {id: 'img_av_char_x', w: 10, h: 10}});
    assert.deepEqual(frame.bind, {avatar: 'char', from: 'item-2'});
    const plain = normalizeElement({kind: 'text', text: '字'});
    assert.equal('bind' in plain || 'origins' in plain, false, 'elements without bindings stay as before');
    // 旧稿的背景图（页面属性 bg）打开后是每页最下面的背景图层，绑定跟着过去。
    const doc = normalizeDoc({...createBlankDoc({body: '正文', fields: mainFields}), bg: {image: '', opacity: 1, bind: {avatar: 'user'}}});
    assert.equal('bg' in doc, false);
    for (const layout of [doc.pages[0], doc.restLayout]) {
        assert.equal(layout.elements[0].bg, true);
        assert.deepEqual(layout.elements[0].bind, {avatar: 'user'});
    }
});

test('bound text fields show the value of their source; a missing value leaves an empty box instead of hiding it', () => {
    const doc = blankWith([boundText('char'), boundText('floor'), boundText('book'), boundText('char', {from: 'item-2'}),
        {kind: 'text', x: 0, y: 0, w: 300, h: 60, text: '收', origins: [inserted]}]);
    refreshTextBindings(doc);
    const texts = doc.pages[0].elements.filter(item => item.kind === 'text').map(item => item.text);
    assert.deepEqual(texts, ['沈砚', '42', '', '林舟', '收']);
    assert.equal(originsOf(doc).get('item-2').char, '林舟');
    // 插入的那段被删了：跟着它的字段回到原摘录
    doc.pages[0].elements.pop();
    refreshTextBindings(doc);
    assert.equal(doc.pages[0].elements.filter(item => item.kind === 'text')[3].text, '沈砚');
    const reader = blankWith([boundText('chapter', {from: 'note_1'}), {kind: 'text', text: '摘', origins: [readerNote]}]);
    refreshTextBindings(reader);
    assert.equal(reader.pages[0].elements[1].text, '第三章 雨夜');
});

test('a template carries its bindings: applied to another excerpt it fills in the new values and keeps empty bound boxes', () => {
    const doc = blankWith([boundText('char'), boundText('date'), boundText('book'),
        {kind: 'image', x: 400, y: 400, w: 200, h: 200, shape: {type: 'ellipse'}, bind: {avatar: 'char'}, image: {id: 'img_av_char_old', w: 100, h: 100, cx: 0.3, cy: 0.5, zoom: 1.5}}]);
    doc.pages[0].elements.unshift(makeBackgroundLayer({bind: {avatar: 'user'}}, 1440));
    refreshTextBindings(doc);
    stampTemplateRefs([...doc.pages, doc.restLayout]);
    const scheme = schemeFromDoc(doc);
    const record = normalizeTemplateRecord({id: 't_bound', name: '带绑定', scheme, updatedAt: 1});
    const stored = record.scheme.first.elements;
    assert.equal(stored[2].text, undefined, 'a bound field is stored as a binding, not as literal text');
    assert.deepEqual(stored[2].bind, {field: 'char'});
    assert.deepEqual(stored[5].bind, {avatar: 'char'});
    assert.equal(stored[0].bg, true);
    assert.deepEqual(stored[0].bind, {avatar: 'user'});
    const other = excerptFields({charName: '林舟', userName: '小满', createdAt: '2025-03-04T09:00:00Z'});
    const next = createDocFromScheme(record.scheme, {body: '另一条正文', fields: other});
    refreshTextBindings(next);
    const texts = next.pages[0].elements.filter(item => item.kind === 'text').map(item => item.text);
    assert.deepEqual(texts, ['林舟', '2025年3月4日', ''], 'new values; the empty book field is kept as an empty box');
    assert.equal(next.pages[0].elements[5].image.cx, 0.3, 'the in-frame position of a bound avatar is kept');
});

test('exported template files carry bindings but never embed bound avatars; plain images are still packed', async () => {
    const doc = blankWith([{kind: 'image', x: 0, y: 0, w: 200, h: 200, bind: {avatar: 'pick', file: 'linzhou.png', name: '林舟'}, image: {id: 'img_av_char_abc', w: 4, h: 4}},
        {kind: 'image', x: 300, y: 0, w: 200, h: 200, image: {id: 'img_photo1', w: 4, h: 4}}]);
    doc.pages[0].elements.unshift(makeBackgroundLayer({image: 'img_av_user_q', w: 4, h: 4, bind: {avatar: 'user'}}, 1440));
    stampTemplateRefs([...doc.pages, doc.restLayout]);
    const scheme = schemeFromDoc(doc);
    const asked = [];
    const local = new Map(['img_av_char_abc', 'img_photo1', 'img_av_user_q'].map(id => [id, {blob: new Blob([PNG], {type: 'image/png'}), w: 4, h: 4}]));
    const {blob, missing} = await packTemplateFile({name: '带头像', scheme}, {getImage: async id => { asked.push(id); return local.get(id) || null; }});
    const payload = JSON.parse(await blob.text());
    assert.equal(missing, 0);
    assert.deepEqual(asked, ['img_photo1'], 'only the plain image is read for packing');
    assert.deepEqual(payload.images.map(item => item.id), ['img_photo1']);
    assert.equal(payload.scheme.first.elements[2].image, null);
    assert.deepEqual(payload.scheme.first.elements[2].bind, {avatar: 'pick', file: 'linzhou.png', name: '林舟'});
    assert.equal(payload.scheme.first.elements[0].image, null, 'a bound background layer is not packed either');
    assert.deepEqual(scheme.first.elements[2].image.id, 'img_av_char_abc', 'packing does not change the local template');
    const read = await readTemplateFile(await blob.text());
    assert.deepEqual(read.record.scheme.first.elements[2].bind, {avatar: 'pick', file: 'linzhou.png', name: '林舟'});
    assert.deepEqual(read.record.scheme.first.elements[0].bind, {avatar: 'user'});
    assert.equal(read.images.length, 1);
    assert.deepEqual(imageIdsOf(unbindImages(scheme)).length, 1);
});

test('avatar targets: the excerpt character (inserted piece first), the persona, or a picked character; missing ones resolve to nothing', () => {
    const main = normalizeOrigin({id: 'item-1', char: '沈砚'});
    const origins = new Map([[inserted.id, inserted]]);
    const charFile = origin => origin.char === '沈砚' ? 'shenyan.png' : '';
    assert.deepEqual(avatarTarget({avatar: 'char'}, {main, charFile}), {kind: 'char', file: 'shenyan.png'});
    assert.deepEqual(avatarTarget({avatar: 'char', from: 'item-2'}, {main, origins, charFile}), {kind: 'char', file: 'linzhou.png'});
    assert.deepEqual(avatarTarget({avatar: 'char', from: 'gone'}, {main, origins, charFile}), {kind: 'char', file: 'shenyan.png'}, 'a removed piece falls back to the excerpt');
    assert.deepEqual(avatarTarget({avatar: 'user'}, {persona: 'me.png'}), {kind: 'user', file: 'me.png'});
    assert.equal(avatarTarget({avatar: 'user'}, {persona: ''}), null);
    assert.deepEqual(avatarTarget({avatar: 'pick', file: 'x.png'}, {}), {kind: 'char', file: 'x.png'});
    assert.equal(avatarTarget({avatar: 'char'}, {main: normalizeOrigin({id: 'r', char: '无卡角色'}), charFile}), null);
    const id = avatarImageId({kind: 'char', file: 'shenyan.png'});
    assert.match(id, /^img_[\w-]{1,64}$/);
    assert.equal(id, avatarImageId({kind: 'char', file: 'shenyan.png'}), 'the same avatar always gets the same image id');
    assert.notEqual(id, avatarImageId({kind: 'user', file: 'shenyan.png'}));
    assert.deepEqual(avatarUrls({kind: 'char', file: 'a b.png'}), ['/characters/a%20b.png', '/thumbnail?type=avatar&file=a%20b.png']);
    assert.deepEqual(avatarUrls({kind: 'user', file: 'me.png'}), ['/User%20Avatars/me.png', '/thumbnail?type=persona&file=me.png']);
    assert.equal(originLabel(inserted), '林舟 #7：另一段话');
    assert.equal(originLabel(readerNote), '某书 · 第三章 雨夜');
});

test('the ST avatar host lists characters once each and finds a character by the excerpt name', async () => {
    const context = {characters: [{name: '沈砚', avatar: 'shenyan.png'}, {name: '林舟', avatar: 'linzhou.png'}, {name: '沈砚', avatar: 'shenyan.png'}, {name: '', avatar: 'x.png'}],
        name1: '阿遥', powerUserSettings: {personas: {'me.png': '阿遥'}}};
    const fetched = [];
    const host = createStAvatarHost({getContext: () => context, document: null, fetch: async url => {
        fetched.push(url);
        return url.startsWith('/characters/') ? {ok: false, status: 404} : {ok: true, blob: async () => new Blob([PNG])};
    }});
    assert.deepEqual(host.characters(), [{name: '沈砚', file: 'shenyan.png'}, {name: '林舟', file: 'linzhou.png'}]);
    assert.equal(host.charFile({char: '林舟'}), 'linzhou.png');
    const blob = await host.image({kind: 'char', file: 'linzhou.png'});
    assert.equal(blob.type, 'image/png');
    assert.deepEqual(fetched, ['/characters/linzhou.png', '/thumbnail?type=avatar&file=linzhou.png'], 'the thumbnail is the fallback when the full image is missing');
});

const collectionState = {loaded: true, version: 2, items: [
    {id: 'item-1', text: '第一段。\n\n第二段。\n\n第三段。', charName: '沈砚', userName: '阿遥', createdAt: '2026-11-01T08:00:00Z', updatedAt: '', source: {chatId: 'chat-a', messageId: '["沈砚","2026-11-01T08:00:00Z"]'}},
    {id: 'item-2', text: '雨下了一整夜。', charName: '林舟', userName: '阿遥', createdAt: '2026-11-02T08:00:00Z', updatedAt: '', source: {chatId: 'chat-b', messageId: '["林舟","2026-11-02T08:00:00Z"]'}},
], organization: {folders: [{id: 'f1', name: '雨'}], entries: [{itemId: 'item-2', folderId: 'f1', tags: []}]}};

test('the collection source reuses the collection filter (search, folders) and splits paragraphs like 选段', async () => {
    const context = {chat: [{name: '甲'}, {name: '林舟', is_user: false, original_avatar: 'group-linzhou.png'}], characters: [{name: '沈砚', avatar: 'shenyan.png'}], groupId: 'g1'};
    const source = collectionExcerptSource({read: () => ({state: collectionState, locate: value => value?.chatId === 'chat-b' ? 1 : null}), context: () => context});
    assert.equal(source.label, '收藏');
    const data = await source.load();
    assert.deepEqual(data.folders, [{id: 'f1', name: '雨'}]);
    const all = data.list('', null);
    assert.deepEqual(all.map(item => item.id), ['item-1', 'item-2']);
    assert.deepEqual(all[0].paragraphs, ['第一段。', '第二段。', '第三段。']);
    assert.deepEqual(data.list('', 'f1').map(item => item.id), ['item-2']);
    assert.deepEqual(data.list('雨下').map(item => item.id), ['item-2']);
    // 群聊里那一层是谁说的、头像是谁的，按那一层取；不在当前聊天的按收藏时的角色名找角色卡
    assert.equal(all[1].origin.avatar, 'group-linzhou.png');
    assert.equal(all[1].origin.floor, 1);
    assert.equal(all[1].origin.chat, 'chat-b');
    assert.equal(all[0].origin.avatar, 'shenyan.png');
    assert.equal(all[0].origin.sentAt, '2026-11-01T08:00:00Z');
    await assert.rejects(() => collectionExcerptSource({read: async () => null}).load());
    const solo = collectionOrigin(collectionState.items[0], {floor: 0, context: {chat: [{name: '沈砚'}], characters: [{name: '别人', avatar: 'other.png'}], characterId: 0}});
    assert.equal(solo.avatar, 'other.png', 'a solo chat floor takes the open character card');
});

test('the reader input offers the collection, this book\'s highlights and notes, and the highlight\'s own origin', async () => {
    const notes = [
        {id: 'note_1', kind: 'highlight', text: '雨落在窗上。\n\n灯还亮着。', annotation: '想起那年。', ch: 2, at: Date.parse('2026-11-20T10:00:00Z')},
        {id: 'note_2', kind: 'highlight', text: '只划了线。', annotation: '', ch: 0, at: 0},
        {id: 'mark_1', kind: 'bookmark', text: '书签'},
    ];
    const ctx = {book: '某书', author: '某人', char: '书友', user: '阿遥', avatar: 'friend.png', chapterTitle: index => ['序', '第一章', '第三章 雨夜'][index] || ''};
    const input = readerExcerptInput(notes[0], notes, ctx, async () => ({state: collectionState, locate: () => null}));
    assert.deepEqual(input.sources.map(source => source.label), ['收藏', '划线', '笔记']);
    assert.equal(input.origin.chapter, '第三章 雨夜');
    assert.equal(input.origin.avatar, 'friend.png');
    const marks = await input.sources[1].load(), annotated = await input.sources[2].load();
    assert.deepEqual(marks.list().map(item => item.id), ['note_1', 'note_2']);
    assert.deepEqual(marks.list()[0].paragraphs, ['雨落在窗上。', '灯还亮着。']);
    assert.deepEqual(annotated.list().map(item => item.paragraphs), [['想起那年。']]);
    assert.deepEqual(marks.list('灯').map(item => item.id), ['note_1']);
    assert.equal((await input.sources[0].load()).list().length, 2);
    assert.equal(readerExcerptInput(notes[0], notes, ctx).sources.length, 2, 'without collection access only the book is offered');
});

test('paragraph splitting is the one the collection 选段 uses', () => {
    const text = '  第一段\n\n\n第二段\n  \n第三段  ';
    assert.deepEqual(textCollectionParagraphRanges(text).map(range => text.slice(range.start, range.end)), ['  第一段', '第二段', '第三段  ']);
    assert.deepEqual(excerptParagraphs(text), ['第一段', '第二段', '第三段']);
    assert.deepEqual(excerptParagraphs(''), []);
});

test('link images: http(s) only, fetched by the browser, checked by file header; a blocked link says so', async () => {
    const ok = await fetchImageLink('/thumbnail?type=avatar&file=a.png', {base: 'http://127.0.0.1:8123/', fetch: async (url, options) => {
        assert.equal(url, 'http://127.0.0.1:8123/thumbnail?type=avatar&file=a.png');
        assert.equal(options.credentials, 'same-origin');
        return {ok: true, headers: new Map([['content-length', String(PNG.length)]]), blob: async () => new Blob([PNG])};
    }});
    assert.equal(ok.type, 'image/png');
    await assert.rejects(() => fetchImageLink('javascript:alert(1)', {base: 'http://127.0.0.1:8123/', fetch: async () => assert.fail('never fetched')}), {code: 'link_invalid'});
    await assert.rejects(() => fetchImageLink('data:image/png;base64,AAAA', {base: 'http://127.0.0.1:8123/', fetch: async () => assert.fail('never fetched')}), {code: 'link_invalid'});
    const blocked = await fetchImageLink('https://elsewhere.invalid/a.png', {fetch: async () => { throw new TypeError('Failed to fetch'); }}).catch(error => error);
    assert.equal(blocked.code, 'link_blocked');
    assert.match(blocked.message, /不允许/);
    await assert.rejects(() => fetchImageLink('https://elsewhere.invalid/a.png', {fetch: async () => ({ok: false, status: 404})}), {code: 'link_status'});
    await assert.rejects(() => fetchImageLink('https://elsewhere.invalid/page', {fetch: async () => ({ok: true, headers: new Map(), blob: async () => new Blob(['<html>'])})}), {code: 'link_type'});
});

test('the chapter placeholder resolves in templates written by hand', () => {
    const fields = excerptFields({charName: '书友', book: '某书', chapter: '第三章 雨夜'});
    assert.equal(fields.chapter, '第三章 雨夜');
    const doc = createDoc({template: builtinTemplate('builtin:coread'), templateId: 'builtin:coread', body: '一段', fields});
    assert.ok(doc.pages.length === 1);
    const scheme = normalizeScheme(schemeFromDoc(blankWith([{kind: 'text', x: 0, y: 0, w: 200, h: 40, text: '', src: '《{{book}}》{{chapter}}'}], fields)));
    const next = createDocFromScheme(scheme, {body: '一段', fields});
    assert.equal(next.pages[0].elements.find(item => item.kind === 'text').text, '《某书》第三章 雨夜');
});
