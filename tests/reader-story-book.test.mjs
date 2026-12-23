// 故事成书第 1 步：楼层 → 干净正文 → 分章 → 与别的书同一份书记录。内容是中性占位文字。
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectStoryFloors, storyChapters, storyDay, storyFloorXhtml, storyOptions, storyPreview, storyVirtualEpub } from '../features/reader/qianmu-reader-story-book.js';
import { importPreviewMarkup } from '../features/reader/qianmu-reader-import-view.js';
import { parseEpubBook } from '../features/reader/qianmu-reader-epub.js';
import { buildEpubBook } from '../features/reader/qianmu-reader-import.js';
import { createYimuCompanionBridge } from '../qianmu-yimu-companion.js';
import { parseXml, parseXmlOrNull } from './helpers/xml-tree.mjs';

const parseHtml = text => parseXml(String(text).replace(/<!DOCTYPE[^>]*>/i, ''), { html: true });
const clean = html => storyFloorXhtml(parseHtml(`<html><body>${html}</body></html>`).documentElement);
const pause = async () => {};
const say = (mes, extra = {}) => ({ name: '甲', is_user: false, is_system: false, mes, send_date: '2026-03-04T10:00:00', ...extra });
const collect = (chat, tagRules = [{ name: 'thinking', action: 'remove' }]) => collectStoryFloors(chat, { tagRules, format: raw => raw, parseHtml, pause });

test('一层只留文字层的标记：换行成段，斜体加粗与注音留下，样式、按钮、图片、装在代码块里的网页去掉', () => {
  assert.equal(clean('<p>一<br/>二 <em style="color:red">轻</em><b>重</b></p>'), '<p>一</p><p>二 <em>轻</em><strong>重</strong></p>');
  assert.equal(clean('<div class="card"><style>.a{}</style><span>三</span><button>点</button><img src="x"/></div><hr/>'), '<p>三</p>');
  assert.equal(clean('<pre><code>&lt;div&gt;状态&lt;/div&gt;</code></pre><p>四</p>'), '<p>四</p>');
  assert.equal(clean('<p><ruby>山<rt>shan</rt></ruby>&lt;</p>'), '<p><ruby>山<rt>shan</rt></ruby>&lt;</p>');
  assert.equal(clean('<blockquote><p>五</p></blockquote><ul><li>六</li><li> </li></ul>'), '<blockquote><p>五</p></blockquote><ul><li>六</li></ul>');
  assert.equal(clean('<h2>题</h2><hr/><p>七</p>'), '<p><strong>题</strong></p><hr/><p>七</p>');
});

test('ST 各版本的发送时间都认得出日子；认不出的不猜', () => {
  const day = (m, d) => ({ y: 2026, m, d });
  assert.deepEqual(storyDay('2026-03-04T10:00:00'), day(3, 4));
  assert.deepEqual(storyDay('2026-9-28 @12h 01m 02s 3ms'), day(9, 28));
  assert.deepEqual(storyDay('March 4, 2026 10:05pm'), day(3, 4));
  assert.deepEqual(storyDay(new Date(2026, 2, 4, 9).getTime()), day(3, 4));
  for (const bad of ['', undefined, '昨天', 'Foo 4, 2026', '2026-13-40']) assert.equal(storyDay(bad), null, String(bad));
});

test('收楼层：标签规则先过，忆幕藏起来的照收，用户自己隐藏的与清空后的不收，聊天本身不改', async () => {
  const chat = [say('<thinking>想</thinking><p>一</p>'), say('<p>我</p>', { is_user: true, name: '乙' }), say('<p>隐</p>', { is_system: true }),
    say('<p>藏</p>', { is_system: true, extra: { yimu_hidden: true } }), say('<thinking>只有想</thinking>')];
  const before = JSON.stringify(chat), floors = await collect(chat);
  assert.deepEqual(floors.map(floor => [floor.floor, floor.user, floor.text.trim()]), [[1, false, '一'], [2, true, '我'], [4, false, '藏']]);
  assert.equal(JSON.stringify(chat), before);
  const extracted = await collect([say('<p>外</p><content><p>内</p></content>')], [{ name: 'content', action: 'extract' }]);
  assert.equal(extracted[0].text.trim(), '内');
});

test('分章：按日子；同一天太长对半拆；没有时间的跟前一层；跨年带年份；按层数时楼层号对齐', async () => {
  const floors = await collect([say('<p>一</p>', { send_date: '' }), say('<p>二</p>'), say('<p>三</p>', { send_date: '' }), say('<p>四</p>', { send_date: '2026-12-11T01:00:00' })]);
  assert.deepEqual(storyChapters(floors, { split: 'day' }).map(chapter => [chapter.title, chapter.floors.map(floor => floor.floor)]), [['三月四日', [1, 2, 3]], ['十二月十一日', [4]]]);
  const long = [1, 2, 3, 4].map(floor => ({ floor, user: false, day: { y: 2026, m: 10, d: 20 }, chars: 10000, xhtml: '', text: '' }));
  assert.deepEqual(storyChapters(long, { split: 'day' }).map(chapter => [chapter.title, chapter.floors.length]), [['十月二十日（一）', 2], ['十月二十日（二）', 2]]);
  assert.match(storyChapters([long[0], { ...long[1], day: { y: 2027, m: 1, d: 1 } }], { split: 'day' })[1].title, /^二〇二七年一月一日$/);
  assert.deepEqual(storyChapters(long, { split: '10', from: 2, to: 3 }).map(chapter => [chapter.title, chapter.floors.map(floor => floor.floor)]), [['第一章', [2, 3]]]);
  const many = Array.from({ length: 1120 }, (_, index) => ({ ...long[0], floor: index + 1 })), names = storyChapters(many, { split: '10' }).map(chapter => chapter.title);
  assert.deepEqual([names[9], names[19], names[99], names[101], names[111]], ['第十章', '第二十章', '第一百章', '第一百零二章', '第一百一十二章']);
});

test('选项：楼层越界与颠倒都收回来，没有时间时不能按日子；不收我说的话时预览与章节都没有', async () => {
  const floors = await collect([say('<p>一</p>', { send_date: '' }), say('<p>我</p>', { is_user: true, send_date: '' })]);
  const story = { floors, lastFloor: 2, title: '占位', author: '甲 与 乙' };
  assert.deepEqual(storyOptions(story, { from: '9', to: '0', split: 'x' }), { split: '20', you: true, from: 1, to: 2 });
  assert.deepEqual(storyOptions(story, { from: '2', to: '1', split: '10', you: false }), { split: '10', you: false, from: 1, to: 2 });
  const preview = storyPreview(story, storyOptions(story, { you: false }));
  assert.equal(preview.chapterCount, 1); assert.deepEqual(preview.story.sample, [{ user: false, text: '一' }]);
  const html = importPreviewMarkup(preview);
  assert.doesNotMatch(html, /按日子/); assert.match(html, /每 20 层/); assert.doesNotMatch(html, /sd-reader-intake-you" checked/);
  assert.doesNotMatch(importPreviewMarkup({ ...preview, story: undefined }), /sd-reader-intake-split|楼层/, '别的格式不出现这几项');
});

test('成书走现成的管线：目录、正文、样式齐全，单聊不写名字、群聊写', async () => {
  const floors = await collect([say('<p>一 &lt; 二</p>'), say('<p>我说</p>', { is_user: true, name: '乙' })]);
  const parse = group => parseEpubBook(null, { container: storyVirtualEpub(storyChapters(floors, { split: 'day' }), { title: '占位', author: '甲', group }), parseXml: parseXmlOrNull, pause });
  const parsed = await parse(false);
  assert.equal(parsed.kind, 'book'); assert.deepEqual(parsed.toc.map(item => item.label), ['三月四日']);
  const built = await buildEpubBook(parsed, 'bk', { title: '占位', author: '甲', source: { name: 'x' } }, pause);
  assert.match(built.record.chapters.map(chapter => chapter.content).join(''), /^三月四日\n一 < 二\n我说/);
  assert.match(built.docs[0][1].xhtml, /class="st-you"/); assert.match(built.assets[0][1].text, /opacity/);
  assert.match((await parse(true)).chapters.map(chapter => chapter.content).join(''), /甲\n一 < 二\n乙\n我说/);
});

test('这个聊天自己成的书不进「关联伴读」的书单，别的聊天成的照列', async t => {
  const story = { avatar: 'a.png', file: '聊天一', integrity: 'i1' }, owner = {};
  const bridge = createYimuCompanionBridge({ resolveAccount: async () => 'st-user:one', listKeys: async () => ['s::own', 's::other'], readRecord: async () => null,
    getState: () => ({ available: true, owner, story, characters: [{ avatar: 'a.png', name: '甲' }], personas: [{ key: 'p', name: '乙' }],
      coread: owner.coread ||= { companionSessions: [{ scope: 's', avatar: 'a.png', userAvatar: 'p' }], books: [{ id: 'own', title: '自己', story }, { id: 'other', title: '别的', story: { ...story, file: '聊天二', integrity: 'i2' } }] } }) });
  bridge.mount(); t.after(() => bridge.unmount());
  assert.deepEqual((await globalThis[Symbol.for('qianmu.yimu.companion.v1')].list()).items.map(item => item.bookId), ['other']);
});
