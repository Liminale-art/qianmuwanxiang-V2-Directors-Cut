import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASTIME_BUILTIN, CUSTOM_CARD_RULE, normalizePastimeConfig, pastimeConfigChanged, addPastimeItem, updatePastimeConfig,
  pastimeItemOn, pastimePoolEmpty, pastimeCustomDrawable, customCardGuide, splitPastimeReply, pastimeCardFromJson, pastimeCustomCard, pastimeFrameDocument,
} from '../features/creative/qianmu-creative-pastime.js';
import { selectCreativeOptions } from '../features/creative/qianmu-creative-runtime.js';
import { creativeSectionGuidance, CREATIVE_GUIDES } from '../features/creative/qianmu-creative-prompts.js';
import { createCreativeSchema, validateCreativePlan } from '../features/creative/qianmu-creative-contract.js';

test('the config keeps known switches once, in order, and tidies custom items without losing their text', () => {
  const config = normalizePastimeConfig({ off: ['moments', 'nope', 'moments', 'forum'], custom: [
    { id: 'a b"<>', name: '  我的   卡  ', requirement: '写一封信', format: '  信纸  ', on: false },
    { id: 'ab', name: '重复的 id' }, { name: '没有 id' }, 'not an object',
    { id: 'c', name: '名'.repeat(40), requirement: '长'.repeat(30000) },
  ] });
  assert.deepEqual(config.off, ['moments', 'forum']);
  assert.deepEqual(config.custom.map(item => [item.id, item.name, item.on]), [['ab', '我的 卡', false], ['c', '名'.repeat(24), true]]);
  assert.equal(config.custom[0].format, '  信纸  ', 'requirement and format keep their own layout');
  assert.equal(config.custom[1].requirement.length, 20000);
  assert.deepEqual(normalizePastimeConfig(null), { off: [], custom: [] });
  assert.equal(pastimeConfigChanged(undefined), 0);
  assert.equal(pastimeConfigChanged(config), 4);
  const many = normalizePastimeConfig({ custom: Array.from({ length: 30 }, (_, i) => ({ id: `x${i}` })) });
  assert.equal(many.custom.length, 24);
});

test('new blank cards get a free name and start switched on; editing and removing touch only that card', () => {
  let config = addPastimeItem({}, 'p1');
  config = addPastimeItem(config, 'p2');
  assert.deepEqual(config.custom.map(item => [item.id, item.name, item.on, item.requirement]), [['p1', '空白卡板', true, ''], ['p2', '空白卡板 2', true, '']]);
  config = updatePastimeConfig(config, { custom: 'p1', name: '' });
  assert.equal(config.custom[0].name, '空白卡板', 'an emptied name falls back to the default');
  assert.equal(addPastimeItem(config, 'p3').custom[2].name, '空白卡板 3');
  config = updatePastimeConfig(config, { custom: 'p2', requirement: '写<b>菜单</b>', format: '三栏', on: false });
  assert.deepEqual(config.custom[1], { id: 'p2', name: '空白卡板 2', requirement: '写<b>菜单</b>', format: '三栏', on: false });
  assert.deepEqual(config.custom[0], { id: 'p1', name: '空白卡板', requirement: '', format: '', on: true });
  assert.deepEqual(updatePastimeConfig(config, { custom: 'p1', remove: true }).custom.map(item => item.id), ['p2']);
  assert.deepEqual(updatePastimeConfig(config, { custom: 'missing', on: false }), config);
  const full = normalizePastimeConfig({ custom: Array.from({ length: 24 }, (_, i) => ({ id: `x${i}` })) });
  assert.equal(addPastimeItem(full, 'over').custom.length, 24);
});

test('built-in switches turn off and back on, and the off list follows the card order', () => {
  let config = updatePastimeConfig({}, { item: 'vignette', on: false });
  config = updatePastimeConfig(config, { item: 'forum', on: false });
  assert.deepEqual(config.off, ['forum', 'vignette']);
  assert.equal(pastimeItemOn(config, 'forum'), false);
  assert.equal(pastimeItemOn(config, 'moments'), true);
  config = updatePastimeConfig(config, { item: 'forum', on: true });
  assert.deepEqual(config.off, ['vignette']);
  assert.deepEqual(updatePastimeConfig(config, { item: 'unknown', on: false }), config);
  assert.deepEqual(PASTIME_BUILTIN, ['forum', 'phone_chat', 'moments', 'microblog', 'fourth_wall', 'vignette']);
  assert.equal(pastimePoolEmpty({}), false);
  assert.equal(pastimePoolEmpty({ off: [...PASTIME_BUILTIN] }), true);
  assert.equal(pastimePoolEmpty({ off: [...PASTIME_BUILTIN], custom: [{ id: 'p1', requirement: '  ' }] }), true, 'a blank card with no requirement is never drawn');
  assert.equal(pastimePoolEmpty({ off: [...PASTIME_BUILTIN], custom: [{ id: 'p1', requirement: '写' }] }), false);
});

test('a custom card is drawable only when switched on and given a requirement; its guide ends with the fixed rule', () => {
  assert.equal(pastimeCustomDrawable({ on: true, requirement: '  ' }), false);
  assert.equal(pastimeCustomDrawable({ on: false, requirement: '写' }), false);
  assert.equal(pastimeCustomDrawable({ requirement: '写' }), true);
  assert.equal(customCardGuide({ requirement: ' 写一张菜单 ', format: '' }), `写一张菜单\n\n${CUSTOM_CARD_RULE}`);
  assert.equal(customCardGuide({ requirement: '写一张菜单', format: '两列\n价目' }), `写一张菜单\n\n格式：\n两列\n价目\n\n${CUSTOM_CARD_RULE}`);
  assert.match(CUSTOM_CARD_RULE, /<qianmu-card> 与 <\/qianmu-card>/);
  assert.match(CUSTOM_CARD_RULE, /不写 <script>/);
});

const JSON_TEXT = '{"story_status":[{"horizon":"near","title":"甲","content":"带 } 与 { 的字"}],"quests":[]}';
const CARD = '<style>.menu { color: #333 } p{margin:0}</style><div class="menu"><p>汤</p></div>';

test('the reply splits into the JSON and the card whatever the order, markers or wrapping', () => {
  assert.deepEqual(splitPastimeReply(`${JSON_TEXT}${CARD}`, { custom: false }), { json: `${JSON_TEXT}${CARD}`, card: null }, 'no custom card: untouched');
  const cases = [
    [`${JSON_TEXT}\n<qianmu-card>\n${CARD}\n</qianmu-card>`, 'marker after the JSON'],
    [`<QIANMU-CARD class="x">${CARD}</qianmu-card >\n${JSON_TEXT}`, 'marker first, any case and attributes'],
    [`${JSON_TEXT}\n\n${CARD}`, 'no marker, card after the JSON with CSS braces'],
    [`${CARD}\n${JSON_TEXT}`, 'no marker, card before the JSON'],
    ['```json\n' + JSON_TEXT + '\n```\n```html\n' + CARD + '\n```', 'both fenced, no marker'],
    [`${JSON_TEXT}\n<qianmu-card>\`\`\`html\n${CARD}\n\`\`\`</qianmu-card>`, 'fence inside the marker'],
  ];
  for (const [raw, label] of cases) {
    const reply = splitPastimeReply(raw, { custom: true, json: true });
    assert.equal(JSON.parse(reply.json.replace(/```\w*/g, '')).story_status[0].content, '带 } 与 { 的字', label);
    assert.deepEqual(reply.card, { html: CARD }, label);
  }
});

test('nothing is cut: an unclosed marker keeps the rest, plain text stays text, a missing card is null', () => {
  const open = splitPastimeReply(`${JSON_TEXT}\n<qianmu-card>${CARD}<p>写到一半`, { custom: true });
  assert.equal(open.json.trim(), JSON_TEXT);
  assert.deepEqual(open.card, { html: `${CARD}<p>写到一半` });
  assert.deepEqual(splitPastimeReply(`${JSON_TEXT}\n今日菜单：清汤。`, { custom: true }).card, { text: '今日菜单：清汤。' });
  assert.equal(splitPastimeReply(JSON_TEXT, { custom: true }).card, null);
  assert.equal(splitPastimeReply(`${JSON_TEXT}<qianmu-card> </qianmu-card>`, { custom: true }).card, null);
  assert.deepEqual(splitPastimeReply(`  ${CARD}  `, { custom: true, json: false }), { json: '', card: { html: CARD } });
  assert.deepEqual(splitPastimeReply(`<qianmu-card>${CARD}</qianmu-card>`, { custom: true, json: false }), { json: '', card: { html: CARD } });
});

test('a card the model put inside the JSON is still taken; the saved card carries which item it came from', () => {
  assert.deepEqual(pastimeCardFromJson(CARD), { html: CARD });
  assert.deepEqual(pastimeCardFromJson({ type: 'custom', content: '纯文字' }), { text: '纯文字' });
  assert.deepEqual(pastimeCardFromJson({ html: ' ', text: CARD }), { html: CARD });
  assert.equal(pastimeCardFromJson({ title: '只有标题' }), null);
  assert.equal(pastimeCardFromJson(null), null);
  assert.deepEqual(pastimeCustomCard({ id: 'p1', name: '菜单' }, { html: CARD }), { type: 'custom', item: 'p1', name: '菜单', html: CARD });
  assert.deepEqual(pastimeCustomCard({ id: 'p1', name: '' }, { text: '字' }), { type: 'custom', item: 'p1', name: '空白卡板', text: '字' });
  assert.equal(pastimeCustomCard({ id: 'p1' }, null), null);
});

test('the frame document adds a base style once, into the head the card already has or a new one', () => {
  const plain = pastimeFrameDocument('<p>字</p>');
  assert.match(plain, /^<!doctype html><html><head><meta charset="utf-8">.*<\/head><body><p>字<\/p><\/body><\/html>$/);
  const withHead = pastimeFrameDocument('<html><head><title>t</title></head><body>b</body></html>');
  assert.match(withHead, /^<html><head><meta charset="utf-8">[^]*<title>t<\/title>/);
  assert.equal(withHead.match(/<head/g).length, 1);
  assert.match(pastimeFrameDocument('<html lang="zh"><body>b</body></html>'), /^<html lang="zh"><head><meta charset="utf-8">/);
});

const input = { sourceText: '这个世界使用手机。', narrativeText: '店主陈青收起当晚未寄出的信。', characterName: '陈青', personaNames: ['访客'] };
const withPastime = pastime => ({ promptOverrides: { guides: {}, pastime } });
const menu = { id: 'p1', name: '菜单', requirement: '写今晚的菜单', format: '两列', on: true };

test('switched-off entries leave the pool; one left is fixed with no draw; none left means no card this run', () => {
  let calls = 0;
  const random = () => { calls++; return .99; };
  const allOff = withPastime({ off: [...PASTIME_BUILTIN] });
  const none = selectCreativeOptions(allOff, { ...input, random });
  assert.equal(none.interludeEnabled, false); assert.equal(none.interludeType, null); assert.equal(calls, 0);
  assert.doesNotMatch(creativeSectionGuidance(none), /### 幕间拾趣/);
  const only = selectCreativeOptions(withPastime({ off: PASTIME_BUILTIN.filter(id => id !== 'moments') }), { ...input, random });
  assert.equal(only.interludeType, 'phone'); assert.equal(only.phoneViewType, 'moments'); assert.equal(calls, 0);
  const noChat = new Set();
  for (let i = 0; i < 5; i++) {
    const value = selectCreativeOptions(withPastime({ off: ['phone_chat'] }), { ...input, random: () => (i + .5) / 5 });
    noChat.add([value.interludeType, value.phoneViewType].filter(Boolean).join('/'));
  }
  assert.deepEqual([...noChat], ['forum', 'phone/moments', 'phone/microblog', 'fourth_wall', 'vignette'], 'one switch covers direct and group chat');
  // 准入不变：开着的条目这一次不满足（没有手机、没有正文）照样不抽
  const gated = selectCreativeOptions(withPastime({ off: ['forum', 'fourth_wall', 'vignette'] }), { sourceText: '旧时客栈', random });
  assert.equal(gated.interludeEnabled, false);
});

test('a blank card with a requirement takes one equal slot with no admission rule; the run carries its frozen text', () => {
  const settings = withPastime({ custom: [menu, { id: 'p2', name: '空的', requirement: ' ', on: true }, { id: 'p3', name: '关着', requirement: '写', on: false }] });
  const seen = new Map();
  for (let i = 0; i < 8; i++) {
    const value = selectCreativeOptions(settings, { ...input, random: () => (i + .5) / 8 });
    seen.set(value.interludeType, (seen.get(value.interludeType) || 0) + 1);
    if (value.interludeType === 'custom') {
      assert.deepEqual(value.customItem, { id: 'p1', name: '菜单', requirement: '写今晚的菜单', format: '两列' });
      assert.ok(Object.isFrozen(value.customItem));
    } else assert.equal(Object.hasOwn(value, 'customItem'), false);
  }
  assert.equal(seen.get('custom'), 1, 'seven built-in leaves plus one drawable blank card');
  const alone = selectCreativeOptions(withPastime({ off: [...PASTIME_BUILTIN], custom: [menu] }), { sourceText: '旧时客栈', random: () => { throw new Error('no draw'); } });
  assert.equal(alone.interludeType, 'custom');
  assert.equal(selectCreativeOptions({ ...settings, interludeEnabled: false }, input).interludeEnabled, false);
});

test('the request for a blank card carries its own guide in place of the plain-text rules, and the JSON shape leaves it out', () => {
  const options = selectCreativeOptions(withPastime({ off: [...PASTIME_BUILTIN], custom: [menu] }), input);
  const guide = creativeSectionGuidance(options);
  assert.ok(guide.includes(`### 幕间拾趣：菜单\n\n写今晚的菜单\n\n格式：\n两列\n\n${CUSTOM_CARD_RULE}`));
  assert.ok(!guide.includes(CREATIVE_GUIDES.interlude), 'the built-in 幕间拾趣 guide asks for plain text, so it stays out');
  const schema = createCreativeSchema(options), start = schema.indexOf('{\n');
  const shape = JSON.parse(schema.slice(start, schema.indexOf('\n\n', start)));
  assert.equal(Object.hasOwn(shape, 'interlude'), false);
  assert.ok(Object.hasOwn(shape, 'parallel_scene'));
  assert.match(schema, /幕间拾趣 this run is the user's custom card: leave it out of the JSON\. After the JSON object, write the card as HTML inside <qianmu-card> and <\/qianmu-card>/);
  assert.doesNotMatch(schema, /Do not generate legacy theater\/content cards/);
  const forum = createCreativeSchema({ interludeType: 'forum' });
  assert.doesNotMatch(forum, /qianmu-card/);
  assert.match(forum, /All generated fields are plain text, never HTML\. Do not generate legacy theater\/content cards\./);
});

test('a blank card counts once it has content; a missing one is reported as such', () => {
  const options = { interludeType: 'custom', customItem: menu, parallelSceneEnabled: false };
  const issue = plan => validateCreativePlan(plan, options).find(item => item.field === 'interlude')?.reason || '';
  assert.equal(issue({ interlude: { type: 'custom', item: 'p1', name: '菜单', html: '<p>汤</p>' } }), '');
  assert.equal(issue({ interlude: { type: 'custom', item: 'p1', name: '菜单', text: '汤' } }), '');
  assert.equal(issue({ interlude: null }), '自定义拾趣没有交回内容');
  assert.equal(issue({ interlude: { type: 'forum', title: '借道', posts: [] } }), '自定义拾趣没有交回内容');
  assert.equal(issue({ interlude: { type: 'custom', html: ' ' } }), '自定义拾趣没有交回内容');
});
