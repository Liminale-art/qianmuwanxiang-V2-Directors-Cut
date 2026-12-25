// 故事成书第 1 步：楼层 → 干净正文 → 分章 → 与别的书同一份书记录。内容是中性占位文字。
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectStoryFloors, normalizeStoryMarks, splitStoryMarks, storyChapters, storyDay, storyFloorXhtml, storyOptions, storyPreview, storySplits, storyVirtualEpub } from '../features/reader/qianmu-reader-story-book.js';
import { floorMedia, storyPicsUsed } from '../features/reader/qianmu-reader-story-book.js';
import { fetchStoryPictures } from '../features/reader/qianmu-reader-story-pictures.js';
import { makeElement, setAttr } from '../features/reader/qianmu-reader-tree.js';
import { storyPageMarkup, storyPreviewMarkup, storyStatsText, storyTocMarkup } from '../features/reader/qianmu-reader-story-view.js';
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
  assert.deepEqual(storyOptions(story, { from: '2', to: '1', split: 'custom', step: '10', you: false }), { split: '10', you: false, from: 1, to: 2 });
  for (const [step, want] of [['', '20'], ['abc', '20'], ['3', '5'], ['35.9', '35'], ['999', '200']]) assert.equal(storyOptions(story, { split: 'custom', step }).split, want, `自定义 ${step}`);
  const preview = storyPreview(story, storyOptions(story, { you: false }));
  assert.equal(preview.chapterCount, 1); assert.deepEqual(preview.sample, [{ user: false, xhtml: '<p>一</p>' }]);
  const html = storyPageMarkup({ title: '占<位', author: '', you: '乙<', options: storyOptions(story, { you: false }), range: { min: 5, max: 200, fallback: 20 }, last: 2, splits: storySplits(story), marks: [{ start: '<a>', end: '', action: 'keep' }, { start: 'b', end: '', action: 'remove' }], preview });
  assert.doesNotMatch(html, /按日期|data-name="split"/, '没有日期时只剩每章层数');
  assert.match(html, /sd-reader-story-steps"><input[^>]*min="5" max="200" value="" placeholder="20"/);
  assert.match(html, /<b>乙&lt;<\/b>之言<\/span>/); assert.match(html, /data-value="0" aria-pressed="true">不收/); assert.match(html, /合订成书/);
  assert.match(html, /value="占&lt;位"/); assert.match(html, /value="&lt;a&gt;"[^]*data-action="keep" title="保留"[^]*value="b"[^]*data-action="remove" title="排除"/);
  assert.match(html, /1 章 · 2 字/); assert.doesNotMatch(html, /sd-reader-intake/);
  assert.deepEqual(storySplits({ floors: [{ day: { y: 2026, m: 1, d: 1 } }] }), [['day', '按日期'], ['custom', '自定义']]);
});

test('状态栏：只填起始的尖括号名按成对标签认，起止都填的照字面认最近一对，只填别的起始到行尾；屏蔽的去掉，保留的成小笺', async () => {
  const marks = [{ start: 'status', action: 'keep' }, { start: '【笺开始】', end: '【笺结束】' }, { start: ':::np', end: ':::', action: 'keep' }, { start: '# 行内' }];
  const raw = '前\n<status>a\nb</status>中【笺开始】\n左「x」\n【笺结束】后 :::np 1|2 ::: 尾\n# 行内 xx\n完';
  assert.deepEqual(splitStoryMarks(raw, marks), [{ text: '前\n' }, { note: 'a\nb' }, { text: '中' }, { text: '后 ' }, { note: ' 1|2 ' }, { text: ' 尾\n' }, { text: '\n完' }]);
  assert.deepEqual(splitStoryMarks(raw, []), [{ text: raw }]); assert.deepEqual(splitStoryMarks('<status>x</status>', [{ start: '<status>' }]), []);
  assert.deepEqual(normalizeStoryMarks([{ start: ' a ', end: 1, action: 'x' }, null, 'b']), [{ start: 'a', end: '1', action: 'remove' }]);
  const chat = [say('<p>一</p>\n<status>晴 &amp; <b>三点</b>|周日 # 河边</status>\n<p>二</p>'), say('<status>只有状态</status>')];
  const kept = await collectStoryFloors(chat, { tagRules: [], marks: [{ start: '<status>', action: 'keep' }], format: raw => raw, parseHtml, pause });
  assert.equal(kept[0].xhtml, '<p>一</p><div class="st-note"><p>晴 &amp;amp; 三点 · 周日</p><p>河边</p></div><p>二</p>'); assert.equal(kept[0].note, true); assert.equal(kept.length, 2);
  const dropped = await collectStoryFloors(chat, { tagRules: [], marks: [{ start: '<status>' }], format: raw => raw, parseHtml, pause });
  assert.deepEqual(dropped.map(floor => floor.xhtml), ['<p>一</p><p>二</p>'], '只有状态栏的楼层屏蔽后不成层');
  const floors = Array.from({ length: 45 }, (_, index) => ({ floor: index + 1, user: false, day: null, chars: 1, xhtml: `<p>${index + 1}</p>`, text: '' })), options = { split: '20', from: 1, to: 45 };
  const first = storyPreview({ floors }, options), last = storyPreview({ floors }, options, 99);
  assert.equal(first.sample.length, 20, '整章都在，不只开头两层');
  assert.deepEqual([last.at, last.sample.length, last.rows.map(row => row.chars)], [2, 5, [20, 20, 5]]);
  assert.match(storyTocMarkup(last), /data-chapter="2" aria-current="true"/);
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

test('按阶段分章：默认就按阶段；漏掉的几层跟前一章，开头自成一章，末尾是待续；没标题的写第几章；章名可改，清空就回原名', () => {
  const floors = Array.from({ length: 12 }, (_, index) => ({ floor: index + 1, user: false, day: { y: 2026, m: 1, d: 1 }, chars: 1, xhtml: '<p>一</p>', text: '' }));
  const story = { floors, lastFloor: 12, stages: [{ title: '初见', start: 3, end: 5 }, { title: '', start: 8, end: 9 }] };
  const shape = options => storyChapters(floors, options).map(chapter => [chapter.title, chapter.floors.map(floor => floor.floor)]);
  assert.deepEqual(shape(storyOptions(story)), [['第一章', [1, 2]], ['初见', [3, 4, 5, 6, 7]], ['第三章', [8, 9]], ['待续', [10, 11, 12]]]);
  assert.deepEqual(shape(storyOptions(story, { from: 4, to: 8 })), [['初见', [4, 5, 6, 7]], ['第二章', [8]]]);
  assert.deepEqual(storySplits(story).map(([key]) => key), ['stage', 'day', 'custom']);
  assert.equal(storyOptions(story, { split: 'day' }).split, 'day'); assert.equal(storyOptions(story, { split: 'custom' }).split, '20');
  assert.equal(storyOptions({ ...story, stages: [] }, { split: 'stage' }).split, 'day', '没有阶段时按日子');
  const renamed = storyPreview(story, storyOptions(story, { titles: { s3: ' 雨夜 ', tail: '  ' } }), 1);
  assert.deepEqual(renamed.rows.map(row => row.title), ['第一章', '雨夜', '第三章', '待续']);
  assert.match(storyPreviewMarkup(renamed), /data-key="s3" value="雨夜" placeholder="初见"/);
  for (const split of ['day', 'custom']) { const keys = storyChapters(floors, storyOptions(story, { split, step: '5' })).map(chapter => chapter.key); assert.equal(new Set(keys).size, keys.length); }
});

test('楼层里的图：插在段落间的、正文里的、附带的都收；不收时书与从前一样；取不到的略过；只发图的楼层不收画图用的词', async () => {
  const docOf = html => { const doc = parseHtml(html); doc.createElement = name => { const el = makeElement(name); el.setAttribute = (key, value) => setAttr(el, key, value); return el; }; return doc; };
  const media = (items, extra = {}) => ({ extra: { media: items, ...extra } });
  assert.deepEqual(floorMedia(media([{ url: 'a', type: 'image' }, { url: 'v', type: 'video' }, { url: 'b' }])), ['a', 'b']);
  assert.deepEqual(floorMedia(media([{ url: 'a' }, { url: 'b' }], { media_index: 1, media_display: 'gallery' })), ['b']);
  const chat = [say('<p>一</p><p>二<img src="/mid.png"/>三</p><img src="javascript:x"/>', { is_user: true }), say('画图用的词', { is_system: true, ...media([{ url: '/only.png' }], { inline_image: false }) }), say('<p>四</p>')];
  const pics = [], place = (root, img) => { const find = node => node.localName === 'body' ? node : (node.childNodes || []).map(find).find(Boolean); find(root).childNodes.splice(1, 0, img); return true; };
  const pictures = (message, index) => ({ placed: index ? [] : [{ src: '/shot.png', place }, { src: '/lost.png', place: () => false }], after: floorMedia(message) });
  const floors = await collectStoryFloors(chat, { tagRules: [], format: raw => raw, parseHtml: docOf, pause, pics, pictures });
  assert.deepEqual(pics, ['/shot.png', '/mid.png', '/lost.png', '/only.png']);
  assert.deepEqual(floors.map(floor => [floor.floor, floor.chars > 0]), [[1, true], [2, false], [3, true]]);
  const story = { floors, pics, lastFloor: 3 }, on = storyOptions(story, { split: 'custom', pics: true }), off = storyOptions(story, { split: 'custom' });
  const shown = storyPreview(story, on), hidden = storyPreview(story, off);
  assert.deepEqual(shown.sample.map(part => [part.user, /img src="([^"]+)"/.exec(part.xhtml)?.[1] || part.xhtml]), [[true, '<p>一</p>'], [false, '/shot.png'], [true, '<p>二</p>'], [false, '/mid.png'], [true, '<p>三</p>'], [false, '/lost.png'], [false, '/only.png'], [false, '<p>四</p>']]);
  assert.equal(storyStatsText(shown), `1 章 · ${hidden.charCount} 字 · 4 图`); assert.doesNotMatch(storyStatsText(hidden), /图/);
  assert.deepEqual(hidden.sample.map(part => part.xhtml), ['<p>一</p><p>二</p><p>三</p>', '<p>四</p>']);
  const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0]), chapters = storyChapters(floors, on);
  const art = await fetchStoryPictures(storyPicsUsed(chapters), pics, { fetch: async src => (src === '/lost.png' ? new Response('', { status: 404 }) : new Response(src === '/only.png' ? '<html>' : png)) });
  assert.deepEqual([[...art.pics.keys()].sort(), art.missed], [[0, 1], 2]);
  const parsed = await parseEpubBook(null, { container: storyVirtualEpub(chapters, { title: '占位', pics: art.pics }), parseXml: parseXmlOrNull, pause });
  assert.equal(parsed.kind, 'book'); assert.equal(parsed.images.length, 2);
  const plainBook = await parseEpubBook(null, { container: storyVirtualEpub(storyChapters(floors, off), { title: '占位' }), parseXml: parseXmlOrNull, pause });
  assert.equal(plainBook.images.length, 0); assert.doesNotMatch(plainBook.chapters.map(chapter => chapter.content).join(''), /画图用的词/);
});

test('这个聊天自己成的书不进「关联伴读」的书单，别的聊天成的照列', async t => {
  const story = { avatar: 'a.png', file: '聊天一', integrity: 'i1' }, owner = {};
  const bridge = createYimuCompanionBridge({ resolveAccount: async () => 'st-user:one', listKeys: async () => ['s::own', 's::other'], readRecord: async () => null,
    getState: () => ({ available: true, owner, story, characters: [{ avatar: 'a.png', name: '甲' }], personas: [{ key: 'p', name: '乙' }],
      coread: owner.coread ||= { companionSessions: [{ scope: 's', avatar: 'a.png', userAvatar: 'p' }], books: [{ id: 'own', title: '自己', story }, { id: 'other', title: '别的', story: { ...story, file: '聊天二', integrity: 'i2' } }] } }) });
  bridge.mount(); t.after(() => bridge.unmount());
  assert.deepEqual((await globalThis[Symbol.for('qianmu.yimu.companion.v1')].list()).items.map(item => item.bookId), ['other']);
});
