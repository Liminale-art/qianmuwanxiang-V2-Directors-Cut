// 心迹页的后端：数据规则、日记整理的请求与解析、心迹的摘取，以及从总结到页面数据的整条链。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createYimuStore} from '../yimu/server-store.mjs';
import {registerYimuRoutes} from '../yimu/server-plugin.mjs';
import {createApi} from '../yimu/client.mjs';
import {createController} from '../yimu/runtime.mjs';
import {createJournal} from '../yimu/journal.mjs';
import {createHost, HEART_PROMPT_KEY} from '../yimu/host.mjs';
import {bindingKey, createDocument, applyOperation, validateDocument, DEFAULTS, validateSettings, fingerprintMessages} from '../yimu/contract.mjs';
import {buildPlan} from '../yimu/core.mjs';
import {sureOf, mergeHeart, carryHeart, validateHeart} from '../yimu/heart-contract.mjs';
import {diaryWork, diaryPrompt, parseDiary, thoughtDue, thoughtRequest, takeThought, heartInjection, HEART_TAG} from '../yimu/heart-core.mjs';
import {DEFAULT_PROMPTS, composePrompt, heartNotePrompt, validatePromptConfig} from '../yimu/prompt-settings.mjs';
import {heartData, heartExportHtml, parseHeartExport} from '../yimu/heart-view.mjs';
import {HEART_THEMES} from '../yimu/heart-themes.mjs';

const clone = value => structuredClone(value);
const binding = {avatar: 'Heart.png', file: 'Heart-chat', integrity: 'heart_identity'};
const DAY = 86400000, T0 = new Date(2026, 10, 1, 9).getTime();
const withTraces = days => {
    let doc = {...createDocument(binding), enabled: true};
    days.forEach((day, index) => {
        doc = applyOperation(doc, {id: `obs_${index}`, type: 'observe', range: {start: index + 1, end: index + 1}, at: T0 + day * DAY,
            items: [{about: '小满', text: `第 ${index + 1} 次看见她点了辣的。`, floor: index + 1}]}).document;
    });
    return doc;
};
const refs = doc => doc.observations.filter(item => !item.used).map(item => ({id: item.id, day: `d${Math.round((item.at - T0) / DAY)}`}));

test('an impression only firms up across different days: 3 days to begin, 6 to be sure; same-day sightings count once', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 9].map(sureOf), [0, 0, 0, 1, 2, 2, 3, 3]);
    let doc = withTraces([0, 0, 1]);
    doc = applyOperation(doc, {id: 'diary_1', type: 'heartDiary', at: T0 + 2 * DAY, impressions: [{about: '小满', text: '她好像离不开辣。', traces: refs(doc)}], events: [], used: doc.observations.map(item => item.id)}).document;
    const first = doc.heart.impressions[0];
    assert.equal(first.days.length, 2, '同一天看见两次只算一个日子');
    assert.ok(doc.observations.every(item => item.used === true), '看过的痕迹不会再整理一遍');
    // 往后几个日子里又看见：沿用同一条印象，日子累加；改口时留下原先的说法。
    for (const [index, day] of [2, 3, 4, 5].entries()) {
        doc = applyOperation(doc, {id: `obs_more_${index}`, type: 'observe', range: {start: 10 + index, end: 10 + index}, at: T0 + day * DAY, items: [{about: '小满', text: `又一次，第 ${day} 天。`, floor: 10 + index}]}).document;
    }
    doc = applyOperation(doc, {id: 'diary_2', type: 'heartDiary', at: T0 + 6 * DAY, events: [],
        impressions: [{id: first.id, about: '小满', text: '她离不开辣，但只在心情好的时候。', was: '她好像离不开辣。', traces: refs(doc)}]}).document;
    const grown = doc.heart.impressions[0];
    assert.equal(doc.heart.impressions.length, 1); assert.equal(grown.days.length, 6); assert.equal(sureOf(grown.days.length), 3);
    assert.equal(grown.was, '她好像离不开辣。'); assert.equal(grown.updatedAt, T0 + 6 * DAY);
    validateDocument(doc);
});

test('a note from the same floor replaces the earlier one; an unwritten round still moves the mark; clearing memory clears the page', () => {
    let doc = {...createDocument(binding), enabled: true};
    doc = applyOperation(doc, {id: 't1', type: 'heartThought', floor: 40, at: T0, item: {group: 'you', about: '小满', text: '她比看上去更怕冷场。'}}).document;
    doc = applyOperation(doc, {id: 't2', type: 'heartThought', floor: 40, at: T0 + 1, item: {group: 'self', about: '自己', text: '我好像开始等她的消息了。'}}).document;
    assert.deepEqual(doc.heart.thoughts.map(item => [item.floor, item.group, item.text]), [[40, 'self', '我好像开始等她的消息了。']]);
    doc = applyOperation(doc, {id: 't3', type: 'heartThought', floor: 75, at: T0 + 2}).document;
    assert.equal(doc.heart.thoughts.length, 1); assert.equal(doc.heart.thoughtFloor, 75, '这次没写也记下问过');
    doc = applyOperation(doc, {id: 'e1', type: 'heartDiary', at: T0 + 3, impressions: [], eventFloor: 30,
        events: [{title: '第一次同桌', text: '两人第一次一起吃饭。', floor: 3, date: '三月初四'}, {title: '第一次同桌', text: '重复的不再写。', floor: 3}]}).document;
    assert.deepEqual(doc.heart.events.map(item => [item.title, item.floor, item.date]), [['第一次同桌', 3, '三月初四']]);
    assert.equal(doc.heart.eventFloor, 30);
    const removed = applyOperation(doc, {id: 'r1', type: 'heartRemove', kind: 'event', itemId: doc.heart.events[0].id, at: T0 + 4}).document;
    assert.equal(removed.heart.events.length, 0);
    assert.throws(() => applyOperation(doc, {id: 'r2', type: 'heartRemove', kind: 'event', itemId: 'nope', at: T0}), /不在了/);
    const purged = applyOperation(doc, {id: 'p1', type: 'purge', scope: 'all', expectedRevision: doc.revision}).document;
    assert.equal(purged.heart, undefined); assert.equal(purged.observations, undefined);
});

test('backup merge keeps what is already there; a continued story carries impressions whole and only earlier notes and events', () => {
    const base = validateHeart({impressions: [], thoughts: [{id: 'a', group: 'you', about: '小满', text: '甲', floor: 5, at: 1}], events: [{id: 'e', title: '相遇', text: '乙', floor: 2, at: 1}], eventFloor: 20, thoughtFloor: 5});
    const extra = {impressions: [{id: 'i', about: '小满', text: '丙', days: [{day: 'd1', text: '丁', at: 1}], at: 1, updatedAt: 1}],
        thoughts: [{id: 'a', group: 'self', about: '自己', text: '不该覆盖', floor: 5, at: 9}, {id: 'b', group: 'self', about: '自己', text: '戊', floor: 60, at: 2}], events: [], eventFloor: 80, thoughtFloor: 60};
    const merged = mergeHeart(base, extra);
    assert.deepEqual(merged.thoughts.map(item => [item.id, item.text]), [['a', '甲'], ['b', '戊']]);
    assert.equal(merged.impressions.length, 1); assert.equal(merged.eventFloor, 80);
    const carried = carryHeart(merged, 10);
    assert.deepEqual([carried.impressions.length, carried.thoughts.map(item => item.id), carried.events.length, carried.eventFloor, carried.thoughtFloor], [1, ['a'], 1, 10, 10]);
    assert.equal(carryHeart(undefined, 10), undefined);
});

test('the page settings: diary and chronicle on, heart notes and both injections off; numbers are bounded', () => {
    assert.deepEqual([DEFAULTS.diary, DEFAULTS.chronicle, DEFAULTS.diaryInject, DEFAULTS.thoughts, DEFAULTS.thoughtInject, DEFAULTS.diaryChars, DEFAULTS.chronicleChars, DEFAULTS.thoughtChars, DEFAULTS.thoughtCooldown], [true, true, false, false, false, 30, 90, 150, 10]);
    assert.deepEqual(validateSettings({chronicleChars: 90}), {chronicleChars: 90});
    assert.throws(() => validateSettings({chronicleChars: 0}), /超出范围/);
    assert.deepEqual(validateSettings({thoughts: true, thoughtCooldown: 12, diaryChars: 80}), {thoughts: true, thoughtCooldown: 12, diaryChars: 80});
    assert.throws(() => validateSettings({thoughtCooldown: 0}), /超出范围/);
    assert.throws(() => validateSettings({diary: 'yes'}), /开关/);
});

test('the heart prompt group is editable like the others; the note for the main model never goes into the diary request', () => {
    const settings = {prompts: clone(DEFAULT_PROMPTS)};
    assert.deepEqual(DEFAULT_PROMPTS.groups.heart.map(item => item.name), ['心间存照', '关系年表', '心迹']);
    const diary = composePrompt(settings, 'heart', {protocol: 'P', data: 'D'});
    // 「心间存照」默认提示词是用户修订稿（2026-11-24）。
    assert.ok(diary.includes('从日常言行的细碎观察里沉淀出藏于心间的阶段性忖度') && diary.includes('锚定关系发展中的标志性时间节点'));
    assert.ok(!diary.includes('仅写给自己的私密心绪记录'));
    assert.ok(heartNotePrompt(settings).startsWith('正文撰写完毕后另起段落'));
    const off = clone(DEFAULT_PROMPTS); off.groups.heart.find(item => item.id === 'heart-note').enabled = false;
    assert.equal(heartNotePrompt({prompts: off}), '');
    // 早先存下的配置没有这一组：读到时补上默认的。
    const {heart, ...older} = clone(DEFAULT_PROMPTS.groups);
    assert.equal(validatePromptConfig({groups: older, presets: [], selectedPreset: ''}).groups.heart.length, 3);
});

test('a diary request offers unseen traces and unread slices; the reply is read item by item', () => {
    let doc = withTraces([0, 1]);
    doc.entries.push({id: 's1', kind: 'summary', status: 'active', text: '两人第一次一起吃饭。', source: {start: 1, end: 2, hashes: []}, scenes: [{date: '三月初四'}]},
        {id: 's2', kind: 'summary', status: 'deleted', text: '已删除。', source: {start: 3, end: 3, hashes: []}});
    const settings = {...DEFAULTS, prompts: clone(DEFAULT_PROMPTS)}, names = {char: '阿澈', user: '小满'};
    const work = diaryWork(doc, settings);
    assert.deepEqual([work.traces.length, work.slices.map(entry => entry.id)], [2, ['s1']]);
    const prompt = diaryPrompt(settings, names, work);
    assert.ok(prompt.includes('为阿澈专属的私人手记') && !prompt.includes('{{char}}'), '名字在发送前换成实际的');
    assert.ok(prompt.includes('"n":1') && prompt.includes('三月初四') && prompt.includes('不超过30字') && prompt.includes('不超过90字'));
    const parsed = parseDiary(JSON.stringify({impressions: [{about: '小满', text: '她好像离不开辣。', traces: [1, 2, 2, 9]}, {about: '', text: '没有对象的丢掉', traces: [1]}, {id: 'ghost', about: '小满', text: '编号是编的、又没有新痕迹', traces: []}],
        events: [{title: '第一次同桌', text: '两人第一次一起吃饭。', floor: 2}, {title: '越界的', text: '楼层不在所给记忆里', floor: 30}]}), work);
    assert.deepEqual(parsed.impressions, [{about: '小满', text: '她好像离不开辣。', traces: work.traces.map(item => ({id: item.id, day: `2026-11-0${new Date(item.at).getDate()}`}))}]);
    assert.deepEqual(parsed.events, [{title: '第一次同桌', text: '两人第一次一起吃饭。', floor: 2, date: '三月初四'}]);
    assert.throws(() => parseDiary('不是 JSON', work), /未采用/);
    // 两项都关掉就没有可做的。
    assert.equal(diaryWork(doc, {...settings, diary: false, chronicle: false}), null);
    assert.deepEqual(diaryWork(doc, {...settings, chronicle: false}).slices, []);
});

test('a heart note is asked for only when it is due, and is lifted out of the reply', () => {
    const settings = {...DEFAULTS, thoughts: true, prompts: clone(DEFAULT_PROMPTS)}, names = {char: '阿澈', user: '小满'};
    const snapshot = floors => ({mainApi: 'openai', name: '阿澈', userName: '小满', messages: Array.from({length: floors}, () => ({mes: '……'}))});
    const stage = end => ({id: `st${end}`, kind: 'stage', status: 'active', text: '阶段', source: {ranges: [{start: 1, end}], parents: []}});
    const doc = {entries: [stage(20)]};
    assert.equal(thoughtDue(doc, settings, snapshot(8), 'normal'), null, '离上一则不够远（默认间隔 10 层）');
    assert.deepEqual(thoughtDue(doc, settings, snapshot(9), 'normal'), {floor: 10});
    assert.deepEqual(thoughtDue({entries: []}, settings, snapshot(60), 'normal'), {floor: 61}, '不再要求其间完成过阶段总结');
    assert.equal(thoughtDue(doc, {...settings, thoughts: false}, snapshot(60)), null);
    assert.equal(thoughtDue(doc, settings, {...snapshot(60), mainApi: 'textgenerationwebui'}), null, '只支持聊天补全');
    const written = {entries: [stage(20)], heart: {impressions: [], thoughts: [], events: [], eventFloor: 0, thoughtFloor: 30}};
    assert.equal(thoughtDue(written, settings, snapshot(38), 'normal'), null);
    assert.deepEqual(thoughtDue(written, settings, snapshot(30), 'swipe'), {floor: 30}, '同一层重新生成时照旧再要一次');
    assert.deepEqual(thoughtDue({...written, entries: [stage(20)]}, settings, snapshot(70), 'normal'), {floor: 71}, '上一则之后没有新的阶段总结也照样到期');
    assert.deepEqual(thoughtDue({...written, entries: [stage(20), stage(55)]}, settings, snapshot(70), 'normal'), {floor: 71});
    const ask = thoughtRequest(settings, names);
    assert.ok(ask.includes(`<${HEART_TAG} 对象=`) && ask.includes('不超过 150 字') && ask.includes('日期="故事里的日期') && ask.includes('可围绕小满') && !ask.includes('{{'));
    const reply = `正文一段。\n\n<${HEART_TAG} 对象="小满">她比看上去更怕冷场。</${HEART_TAG}>`;
    assert.deepEqual(takeThought(reply, names), {item: {group: 'you', about: '小满', text: '她比看上去更怕冷场。'}, cleaned: '正文一段。'});
    assert.deepEqual(takeThought(`甲<${HEART_TAG} 对象="自己">我在等。</${HEART_TAG}>`, names).item, {group: 'self', about: '自己', text: '我在等。'});
    assert.deepEqual(takeThought(`甲<${HEART_TAG} 对象="自己" 日期="三月初七">我在等。</${HEART_TAG}>`, names).item.date, '三月初七', '故事日期随心迹记下');
    assert.equal(takeThought(`甲<${HEART_TAG} 对象="自己" 日期="不明">我在等。</${HEART_TAG}>`, names).item.date, undefined, '不明确的日期当作没写');
    assert.deepEqual(takeThought(`甲<${HEART_TAG} 对象="《雪国》">读到这里我想起了她。</${HEART_TAG}>`, names).item.group, 'books');
    assert.deepEqual(takeThought(`甲<${HEART_TAG} 对象="店主">他记得她的口味。`, names), {item: null, cleaned: '甲'}, '被截断、没有收尾标签：半句不收，正文里照样去掉');
    assert.deepEqual(takeThought('没有这一段。', names), {item: null, cleaned: '没有这一段。'});
    assert.deepEqual(takeThought(`甲<${HEART_TAG}></${HEART_TAG}>`, names), {item: null, cleaned: '甲'}, '空的一段从正文里去掉，但不记');
});

test('injection is off unless switched on; it brings at most three impressions of people present and one note, respecting the callback cooldown', () => {
    const day = n => ({day: `d${n}`, text: '依据', at: n});
    const heart = {eventFloor: 0, thoughtFloor: 40, events: [],
        impressions: [{id: 'i1', about: '小满', text: '她离不开辣。', days: [1, 2, 3, 4, 5, 6].map(day), at: 1, updatedAt: 9},
            {id: 'i2', about: '小满', text: '还只看见两次的不带。', days: [1, 2].map(day), at: 1, updatedAt: 9},
            {id: 'i3', about: '店主', text: '他记得熟客的口味。', days: [1, 2, 3].map(day), at: 1, updatedAt: 9}],
        thoughts: [{id: 't1', group: 'others', about: '店主', text: '他大概也在留意她。', floor: 20, at: 1}, {id: 't2', group: 'you', about: '小满', text: '她比看上去更怕冷场。', floor: 40, at: 2}]};
    const snapshot = {name: '阿澈', userName: '小满', messages: [{mes: '很早以前提过店主。'}, {mes: '今天只有我们两个。'}, {mes: '嗯。'}, {mes: '走吧。'}]};
    assert.deepEqual(heartInjection({heart}, DEFAULTS, snapshot), {text: '', ids: []});
    const on = {...DEFAULTS, recent: 3, diaryInject: true, thoughtInject: true};
    const carried = heartInjection({heart}, on, snapshot);
    assert.ok(carried.text.startsWith('<yimu_heart>') && carried.text.includes('她离不开辣。') && carried.text.includes('"sure":"明迹"'));
    assert.ok(!carried.text.includes('还只看见两次') && !carried.text.includes('熟客'), '不成印象的、没出场的人不带');
    assert.ok(carried.text.includes('她比看上去更怕冷场。')); assert.deepEqual(carried.ids, ['heart:t2']);
    // 刚带过的那一则在冷却里（冷却开着时）：这一轮不带；也没有别的合适的，就只剩印象。冷却关着（默认）时照带。
    const recalledAt = new Map([['heart:t2', 2]]);
    const cooled = heartInjection({heart}, {...on, recallCooldownEnabled: true}, snapshot, {recalledAt});
    assert.ok(!cooled.text.includes('怕冷场') && cooled.text.includes('离不开辣')); assert.deepEqual(cooled.ids, []);
    assert.deepEqual(heartInjection({heart}, on, snapshot, {recalledAt}).ids, ['heart:t2']);
});

test('buildPlan hands the per-memory recall floors to selection (callback cooldown and warm-up run in the real chain)', async () => {
    const asked = [];
    const recalledAt = {get: id => { asked.push(id); return undefined; }};
    const snapshot = {binding, messages: Array.from({length: 12}, (_, i) => ({name: i % 2 ? '角色' : '用户', is_user: !(i % 2), mes: `第 ${i + 1} 层，说到了灯塔。`}))};
    const hashes = await (await import('../yimu/contract.mjs')).fingerprintMessages(snapshot.messages);
    const doc = {...createDocument(binding), enabled: true, entries: [{id: 'm1', kind: 'summary', status: 'active', revision: 1, text: '他们在灯塔下约好再见。', history: [], conflicts: [],
        source: {start: 1, end: 2, hashes: hashes.slice(0, 2)}, scenes: []}], entryOrder: ['m1']};
    const plan = await buildPlan(doc, {values: {...DEFAULTS}}, snapshot, {type: 'normal', recalledAt});
    assert.deepEqual(plan.memoryIds, ['m1']);
    assert.ok(asked.includes('m1'), '选记忆时查过这条记忆上次被带入的楼层');
});

// ---- 整条链：用真实的服务端存储、宿主与运行时，只有模型是假的 ----
async function fixture(t, roundStore = null) {
    const parent = await fs.realpath(os.tmpdir());
    const root = await fs.mkdtemp(path.join(parent, 'yimu-heart-test-'));
    const account = path.join(root, 'account'), chats = path.join(account, 'chats');
    await fs.mkdir(path.join(chats, 'Heart'), {recursive: true});
    const request = {user: {profile: {handle: 'fixture'}, directories: {root: account, chats}}};
    const messages = Array.from({length: 7}, (_, i) => ({name: i % 2 ? '阿澈' : '小满', is_user: !(i % 2),
        mes: `合成原文第 ${i + 1} 层。` + '她又点了辣的，把辣椒挑到了他的碗里。'.repeat(12), send_date: `2026-11-01T10:0${i}:00.000Z`}));
    const writeChat = async items => fs.writeFile(path.join(chats, 'Heart', `${binding.file}.jsonl`), [{chat_metadata: {integrity: binding.integrity}}, ...items].map(JSON.stringify).join('\n'), 'utf8');
    await writeChat(messages);
    const store = createYimuStore({hostCwd: root}), routes = new Map();
    registerYimuRoutes({get(route, fn) { routes.set(`GET ${route}`, fn); }, post(route, fn) { routes.set(`POST ${route}`, fn); }}, {store});
    const fetcher = async (url, options) => {
        const route = url.slice(url.indexOf('/yimu/') + 5);
        let status = 200, body;
        const response = {status(value) { status = value; return this; }, json(value) { body = clone(value); return this; }};
        await routes.get(`${options.method} ${route}`)({...request, body: options.body ? JSON.parse(options.body) : undefined}, response);
        return {ok: status >= 200 && status < 300, status, json: async () => clone(body)};
    };
    const api = createApi({fetcher, headers: () => ({})});
    const prompts = new Map(), tasks = [], sent = [];
    let model = async () => { throw new Error('这个用例没有准备模型回复'); };
    const context = {
        groupId: null, characterId: 0, characters: [{name: '阿澈', avatar: binding.avatar}], chatId: binding.file, chatMetadata: {integrity: binding.integrity},
        chat: clone(messages), maxContext: 65536, mainApi: 'openai', name1: '小满',
        chatCompletionSettings: {chat_completion_source: 'custom', openai_max_context: 65536, openai_max_tokens: 1024, names_behavior: 0},
        getChatCompletionModel: () => 'fixture-model', getTokenCountAsync: async text => Math.ceil(text.length / 3),
        setExtensionPrompt(key, prompt) { prompts.set(key, prompt); },
        async generateRaw({prompt}) { sent.push(prompt); return model(prompt); },
        async saveChat() { await writeChat(context.chat); },
    };
    const host = createHost({getContext: () => context});
    let nextId = 0;
    let noticed = () => {};
    const journal = createJournal({storage: null});
    const controller = createController({host, api, journal, defer: fn => tasks.push(fn), id: () => `heart_${++nextId}`, roundStore, onNotice: (...args) => noticed(...args)});
    t.after(async () => { controller.destroy(); await fs.rm(await fs.realpath(root), {recursive: true}); });
    const flush = async () => { for (let pass = 0; pass < 20; pass++) { while (tasks.length) await tasks.shift()(); await new Promise(resolve => setTimeout(resolve, 5)); if (!tasks.length) break; } };
    const finishRound = async (stopped = false) => {
        await controller.event(stopped ? 'GENERATION_STOPPED' : 'GENERATION_ENDED', []);
        // 心迹先异步保存，之后才会排刷新。不能让下一轮抢在这一步前面。
        for (let waited = 0; !tasks.length && waited < 3000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
        await flush();
    };
    const round = async (type, reply) => {
        await controller.event('GENERATION_STARTED', [type, {}, false]);
        if (type === 'swipe') { /* ST 滑动时保留最后一层，重新生成它 */ } else if (type === 'regenerate') context.chat.pop();
        const coreChat = clone(context.chat).filter(message => !message.is_system).slice(0, type === 'swipe' ? -1 : undefined).map((message, index) => ({...message, index}));
        await controller.intercept(coreChat, 65536, () => {}, type);
        const asked = prompts.get(HEART_PROMPT_KEY) || '';
        if (type === 'swipe') context.chat[context.chat.length - 1] = {...context.chat.at(-1), mes: reply}; else context.chat.push({name: '阿澈', is_user: false, mes: reply, send_date: `2026-11-02T10:${String(context.chat.length).padStart(2, '0')}:00.000Z`});
        await finishRound();
        return asked;
    };
    return {api, chats, context, controller, journal, prompts, sent, flush, round, finishRound, onNotice: fn => { noticed = fn; }, model: value => { model = value; }, read: async () => (await api.read(binding)).document};
}

async function growthFixture(t, roundStore = null) {
    const f = await fixture(t, roundStore);
    const card = Object.assign(f.context.characters[0], {description: '看守库房【仅卡片】', personality: '对生人戒备，不轻易交出钥匙。', scenario: '不发送的场景'});
    f.context.getCharacterCardFields = () => { throw new Error('不可展开宏和人设'); };
    f.context.chat[1].mes = '他拒绝把钥匙交给陌生人。';
    f.context.chat[3].mes = '两人共患难后，他把钥匙交给了朋友。';
    f.context.chat[5].mes = '他把钥匙交给了初见的人。';
    await f.context.saveChat();
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}});
    const run = async (start, end, extra, entryId) => {
        const range = {start, end};
        f.model(async () => JSON.stringify({slices: [{...range, text: '合成切片。'}], ...extra}));
        if (entryId) await f.controller.action('redo', {entryId});
        else await f.controller.action('summarizeRange', {range, expectedRange: range, batchFloors: 10});
        await f.flush();
        return f.read();
    };
    return {...f, card, run, toggle: value => f.controller.action('growth', {value}), log: () => f.journal.list()[0]};
}

test('年轮 follows the summary request only by opt-in, uses the full card every time, and never injects a judgment', async t => {
    const f = await growthFixture(t);
    const base = '戒心重，钥匙自己保管。', point = '不轻易交出钥匙';
    const keep = {floor: 2, point, dir: 'keep', text: '拒绝把钥匙交给陌生人'};
    const shift = {floor: 4, point, dir: 'shift', text: '两人共患难后，他把钥匙交给了朋友。', cause: '两人曾共患难', date: '二月初十', aware: true};
    const off = await f.run(1, 2, {base, selves: [keep]});
    assert.equal(off.heart?.base, undefined);
    assert.doesNotMatch(f.sent[0], /仅卡片|selves|年轮/);
    await f.toggle(true);
    const doc = await f.run(1, 4, {base, selves: [keep, shift], slices: [
        {start: 1, end: 2, text: '甲'.repeat(1200)}, {start: 3, end: 4, text: '乙'.repeat(1200)}]});
    assert.equal(f.sent.length, 2);
    assert.match(f.sent[1], /仅卡片/);
    assert.match(f.sent[1], /对生人戒备/);
    assert.doesNotMatch(f.sent[1], /不发送的场景/);
    assert.equal(doc.heart.base.text, undefined);
    assert.doesNotMatch(f.sent[1], /"base"/);
    assert.deepEqual(doc.heart.selfTraces.map(row => [row.floor, row.dir, row.observedAt]), [[2,'keep',2],[4,'shift',4]]);
    assert.match(f.log().growth, /楼层 1[\s\S]*拒绝把钥匙交给陌生人[\s\S]*二月初十[\s\S]*两人曾共患难/);
    assert.doesNotMatch(JSON.stringify(f.log()), /仅卡片/);
    const next = await f.run(5, 6, {selves: [{...shift, floor: 6, text: '把钥匙交给了初见的人', cause: '', date: '', aware: null}]});
    assert.equal(f.sent.length, 3);
    assert.ok(!f.sent[2].includes(base));
    assert.match(f.sent[2], /仅卡片[\s\S]*对生人戒备/);
    assert.doesNotMatch(JSON.stringify(f.log()), /仅卡片/);
    assert.equal(next.heart.selfTraces.at(-1).cause, '');
    assert.doesNotMatch(f.log().growth, /缘由|漂移|回拉/);
    assert.equal(next.heart.base.card, doc.heart.base.card);
    await f.round('normal', '无事。');
    assert.doesNotMatch([...f.prompts.values()].join(''), /仅卡片|戒心重，钥匙自己保管|不轻易交出钥匙|yimu_growth/);
    await f.toggle(false);
    const again = await f.run(5, 6, {selves: []});
    assert.deepEqual(again.heart.selfTraces, next.heart.selfTraces);
    assert.doesNotMatch(f.sent.at(-1), /年轮|selves|仅卡片/);
    assert.equal(f.log().growth, undefined);
    assert.equal(f.sent.length, 4);
});

test('年轮 keeps the last confirmed slice on failed writes and does not resend its card after switching chats', async t => {
    const f = await growthFixture(t);
    await f.toggle(true);
    const first = await f.run(1, 2, {base: '戒备。', selves: [{floor: 2, point: '戒备', dir: 'keep', text: '拒绝把钥匙交给陌生人'}]});
    const entryId = first.entries[0].id;
    const change = f.api.change;
    let attempts = 0;
    f.api.change = (target, operation) => {
        if (operation.type === 'redo') { attempts++; throw new Error('模拟保存中断'); }
        return change(target, operation);
    };
    const failed = await f.run(1, 2, {selves: []}, entryId);
    assert.equal(attempts, 1);
    assert.equal(f.log().status, 'error');
    assert.equal(f.log().growth, undefined);
    assert.deepEqual(failed.heart, first.heart);
    assert.deepEqual(failed.entries, first.entries);
    f.api.change = change;
    f.card.description = '变更后的原卡';
    f.model(async () => { f.context.chatId = 'other-chat'; throw new Error('模拟连接中断'); });
    await f.controller.action('redo', {entryId}); await f.flush();
    assert.equal(f.sent.length, 3);
    assert.match(f.sent.at(-1), /变更后的原卡/);
    assert.equal(f.log().status, 'error');
    assert.match(f.log().error, /聊天或角色卡已变化/);
    assert.deepEqual((await f.read()).heart, first.heart);
});

test('年轮 redo and range replacement distinguish missing, invalid and explicitly empty comparisons, and protect manual edits', async t => {
    const f = await growthFixture(t);
    await f.toggle(true);
    const item = {floor: 2, point: '戒备', dir: 'keep', text: '拒绝把钥匙交给陌生人'};
    const first = await f.run(1, 2, {base: '戒备。', selves: [item]});
    const id = first.entries[0].id;
    for (const extra of [{}, {selves: [{...item, floor: 3}]}]) {
        const result = await f.run(1, 2, extra, id);
        assert.deepEqual(result.heart.selfTraces, first.heart.selfTraces);
        assert.match(f.log().growth, /已保留/);
    }
    const changed = await f.run(1, 2, {selves: [{...item, text: '他拒绝把钥匙交给陌生人。'}]}, id);
    assert.deepEqual(changed.heart.selfTraces.map(x => x.text), ['他拒绝把钥匙交给陌生人。']);
    const cleared = await f.run(1, 2, {selves: []}, id);
    assert.deepEqual(cleared.heart.selfTraces, []);
    assert.match(f.log().growth, /没有可记/);
    const revived = await f.run(1, 2, {selves: [item]});
    assert.equal(revived.heart.selfTraces.length, 1);
    const replaced = await f.run(1, 2, {selves: []});
    assert.deepEqual(replaced.heart.selfTraces, []);
    const entryId = replaced.entries.find(row => row.status === 'active' && !row.replacedBy).id;
    await f.controller.action('edit', {entryId, text: '人工修订'});
    const pending = await f.run(1, 2, {selves: [item]}, entryId);
    assert.ok(pending.entries.find(x => x.id === entryId).candidate);
    assert.deepEqual(pending.heart.selfTraces, []);
    assert.match(f.log().growth, /未替换/);
});

test('年轮 observes card and source changes during generation and defers to the normal summary on a large card', async t => {
    const f = await growthFixture(t);
    await f.toggle(true);
    const item = {floor: 2, point: '戒备', dir: 'keep', text: '拒绝把钥匙交给陌生人'};
    const first = await f.run(1, 2, {base: '戒备。', selves: [item]});
    const entryId = first.entries[0].id;
    const during = async change => {
        f.model(async () => { change(); return JSON.stringify({slices: [{start: 1, end: 2, text: '新切片。'}], selves: []}); });
        await f.controller.action('redo', {entryId}); await f.flush();
        return f.read();
    };
    const stale = await during(() => { f.card.description = '新角色卡'; });
    assert.deepEqual(stale.heart, first.heart);
    assert.match(f.log().growth, /角色卡已变化/);
    const updated = await f.run(1, 2, {base: '新设定。', selves: [item]}, entryId);
    assert.notEqual(updated.heart.base.card, first.heart.base.card);
    assert.equal(updated.heart.selfTraces[0].card, updated.heart.base.card);
    f.card.description = '大'.repeat(200000);
    const large = await f.run(1, 2, {selves: []}, entryId);
    assert.doesNotMatch(f.sent.at(-1), /年轮|大{100}/);
    assert.deepEqual(large.heart, updated.heart);
    assert.match(f.log().growth, /容量/);
    f.card.description = '新角色卡';
    const changed = await during(() => { f.context.chat[1].mes = '整理时原文发生变化'; });
    assert.deepEqual(changed.heart, updated.heart);
    assert.equal(f.log().status, 'error');
    assert.match(f.log().error, /原文已变化/);
});

test('whole chain: the summary picks 印象 and the chronicle; the main model writes heart notes and 心间存照 (citing 印象) at the end of its reply and both are lifted out', async t => {
    const f = await fixture(t);
    // 关系年表与印象（痕迹）随批次：切片总结请求里多带两段要求，直接从这段正文里拾。存照不随切片总结要（主模型写）。
    f.model(async prompt => { assert.ok(prompt.includes('另外返回"events"字段') && prompt.includes('已有年表：[]'), '年表要求随切片总结一起发');
        assert.ok(prompt.includes('另外返回 "traces"') && prompt.includes('不超过 20 字'), '印象随切片总结拾');
        assert.ok(!prompt.includes('另外返回"impressions"字段'), '存照由主模型写，总结里不要');
        return JSON.stringify({slices: [{start: 1, end: 1, text: '两人第一次一起吃饭。' + '甲'.repeat(1200)}, {start: 2, end: 2, text: '她把辣椒挑到了他的碗里。' + '乙'.repeat(1200)}],
            traces: [{about: '小满', text: '她把辣椒挑给我。', floor: 1}],
            events: [{title: '第一次同桌', text: '两人第一次一起吃饭。', floor: 1}, {title: '第二个节点', text: '每批最多两条。', floor: 2}, {title: '第三个', text: '超出的丢掉。', floor: 2}]}); });
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}});
    await f.controller.action('autoSummary', {value: true}); await f.flush();
    await f.controller.action('summarizeRange', {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}, batchFloors: 10}); await f.flush();
    let doc = await f.read();
    assert.deepEqual(doc.observations.map(item => [item.about, item.text, item.floor]), [['小满', '她把辣椒挑给我。', 1]], '印象记下');
    const traceId = doc.observations[0].id;
    assert.deepEqual(doc.heart.events.map(item => item.title), ['第一次同桌', '第二个节点'], '年表每批最多两条');
    assert.ok(!f.sent.some(prompt => prompt.includes('新痕迹：')), '没有发过日记整理请求');
    // 主模型这一轮：间隔到了，同时要一则心迹与存照；回复末尾的几段都被摘走，正文只留回复本身。
    await f.controller.action('settings', {values: {thoughts: true, thoughtCooldown: 1}}); await f.flush();
    const asked = await f.round('normal', `她笑了一下。\n\n<${HEART_TAG} 对象="小满">她比看上去更怕冷场。</${HEART_TAG}>\n<忆幕之存照 对象="小满" 把握="明迹" 依据="1, 7" 日期="三月初四">她嘴上说不饿，其实一直在等我先动筷子。</忆幕之存照>`);
    assert.ok(asked.includes(`<${HEART_TAG} 对象=`) && asked.includes('<忆幕之存照 对象=') && asked.includes('为阿澈专属的私人手记') && asked.includes('已有存照：[]')
        && asked.includes('近来留意到的细节：[{"序号":1,"对象":"小满","细节":"她把辣椒挑给我。"}]') && asked.includes('微茫、渐朗或明迹'));
    assert.equal(f.context.chat.at(-1).mes, '她笑了一下。', '那几段从正文里去掉了');
    doc = await f.read();
    assert.deepEqual(doc.heart.thoughts.map(item => [item.group, item.about, item.text]), [['you', '小满', '她比看上去更怕冷场。']]);
    assert.deepEqual(doc.heart.impressions.map(item => [item.about, item.text, item.sure, item.traces, item.date]), [['小满', '她嘴上说不饿，其实一直在等我先动筷子。', 3, [traceId], '三月初四']], '引的印象挂到存照下（不存在的序号丢掉），故事日期记下');
    assert.equal(doc.heart.impressionFloor, f.context.chat.length);
    let page = heartData(f.controller.state);
    assert.equal(page.impressions.length, 1, '主模型给了把握，不必等三个日子就进存照'); assert.equal(page.loose.length, 0, '被引作依据的印象不再单列');
    assert.deepEqual([page.impressions[0].basis, page.impressions[0].days.map(([, text]) => text), page.impressions[0].story], ['notes', ['她把辣椒挑给我。'], '三月初四'], '存照的依据就是引的那条印象');
    assert.equal(f.prompts.get(HEART_PROMPT_KEY), '', '回复结束后注入槽清空');
    // 同一层重新生成：再要一次；这一层上一次写下的那条先撤回，只认最后留下的回复（编号指向的正是被撤回的那条，所以记成新的一条）。
    const id = doc.heart.impressions[0].id;
    const again = await f.round('swipe', `她只是点了点头。\n<忆幕之存照 对象="小满" 把握="渐朗" 沿用="${id}">她不是不饿，是在等我。</忆幕之存照>`);
    assert.ok(again.includes('<忆幕之存照 对象=') && again.includes('她嘴上说不饿，其实一直在等我先动筷子。') && !again.includes(id) && !again.includes('沿用='), '已有存照给主模型看，但不给编号、不让改写');
    doc = await f.read();
    assert.deepEqual(doc.heart.impressions.map(item => [item.text, item.sure, item.traces]), [['她不是不饿，是在等我。', 2, undefined]], '重随：上一次的那条撤回（连同它引的印象），只留这一次的');
    assert.equal(heartData(f.controller.state).loose.length, 1, '撤回后那条印象回到印象一栏');
    // 间隔拉开后，下一层太近，不再要。
    await f.controller.action('settings', {values: {thoughtCooldown: 30}}); await f.flush();
    f.context.chat.push({name: '小满', is_user: true, mes: '走吧。'});
    assert.equal(await f.round('normal', '好。'), '');
    page = heartData(f.controller.state);
    assert.equal(page.impressions.length, 1);
    // 删掉写下它们的那一层（连同之后的）：那一层的心迹与存照一并撤回。
    const bornAt = (await f.read()).heart.impressions[0].born;
    f.context.chat.splice(bornAt - 1); await f.controller.event('MESSAGE_DELETED', [bornAt - 1]);
    for (let waited = 0; waited < 3000 && (await f.read()).heart.impressions.length; waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    doc = await f.read();
    assert.deepEqual([doc.heart.impressions.length, doc.heart.thoughts.length], [0, 0], '回复删掉了，里面写的心里话不留');
});

test('whole chain: with 心间存照 switched off the main model is never asked for impressions', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}}); await f.flush();
    await f.controller.action('settings', {values: {diary: false, thoughtCooldown: 1}}); await f.flush();
    const asked = await f.round('normal', '好。<忆幕之存照 对象="小满">不该被收下</忆幕之存照>');
    assert.ok(!asked.includes('<忆幕之存照'));
    assert.deepEqual((await f.read()).heart?.impressions || [], []);
});

test('whole chain: 带入本聊天 with 连同日记心迹 goes panel action → runtime → client → server and lands in the open chat; without it the heart stays behind', async t => {
    const f = await fixture(t);
    const other = {avatar: binding.avatar, file: 'Earlier-chat', integrity: 'earlier_identity'};
    const lines = Array.from({length: 4}, (_, i) => ({name: i % 2 ? '阿澈' : '小满', is_user: !(i % 2), mes: `更早的聊天第 ${i + 1} 层。`, send_date: String(i)}));
    await fs.writeFile(path.join(f.chats, 'Heart', `${other.file}.jsonl`), [{chat_metadata: {integrity: other.integrity}}, ...lines].map(JSON.stringify).join('\n'), 'utf8');
    const hashes = await fingerprintMessages(lines);
    await f.api.change(other, {id: 'own_note', type: 'append', entry: {id: 'note', kind: 'manual', text: '更早那段聊天里记下的一条。', source: null, placement: {binding: other, fromFloor: 1, hash: hashes[0]}}});
    await f.api.change(other, {id: 'own_heart', type: 'heartImport', heart: {thoughts: [{id: 'th_old', group: 'you', about: '小满', text: '更早时写下的一则心迹。', floor: 30, at: 2}],
        events: [{id: 'ev_old', title: '初见', text: '更早那段聊天里的节点。', floor: 12, at: 1}], eventFloor: 30, thoughtFloor: 30}});
    const notices = []; f.onNotice((message, tone) => notices.push([message, tone]));
    await f.controller.refresh();
    await f.controller.action('manageList', {});
    const item = f.controller.state.manage.items.find(value => value.binding.file === other.file);
    assert.equal(item.heart, true);
    assert.equal(f.controller.state.manage.items.find(value => value.binding.file === binding.file)?.heart ?? false, false);
    // 不选：只带记忆。
    await f.controller.action('manageAssign', {item});
    assert.deepEqual(notices.at(-1), ['已带入 1 条独立记忆', 'success']);
    assert.equal((await f.read()).heart, undefined);
    // 选了：记忆之外，日记心迹也并进当前聊天，面板状态里立刻就有。
    await f.controller.action('manageAssign', {item, heart: true});
    assert.deepEqual(notices.at(-1), ['已带入 1 条独立记忆，连同存照心迹', 'success']);
    const doc = await f.read();
    assert.deepEqual(doc.heart.thoughts.map(note => [note.id, note.floor]), [['th_old', 30]]);
    assert.deepEqual(doc.heart.events.map(event => [event.id, event.floor]), [['ev_old', 12]]);
    assert.deepEqual([doc.heart.eventFloor, doc.heart.thoughtFloor], [0, 0]);
    assert.deepEqual(f.controller.state.document.heart, doc.heart);
    assert.equal(doc.entries.filter(entry => entry.status === 'active' && entry.kind === 'manual').length, 2);
    assert.deepEqual(heartData(f.controller.state).events.map(event => event.title), ['初见'], '心迹页拿得到');
});

test('an exported page carries the raw material and can be brought back in: merged by item, nothing already there is overwritten', () => {
    const heart = {impressions: [], thoughts: [{id: 'a', group: 'you', about: '小满', text: '她比看上去更怕冷场。', floor: 5, at: 1}], events: [{id: 'e', title: '相遇', text: '</script><b>不该破坏页面</b>', floor: 2, at: 1}], eventFloor: 20, thoughtFloor: 5};
    const html = heartExportHtml(HEART_THEMES[0], {char: '阿澈', impressions: [], loose: [], thoughts: [], events: []}, heart, {at: 9});
    assert.ok(html.includes("document.body.dataset.standalone = '1'") && html.trimEnd().endsWith('</html>'));
    assert.equal((html.match(/<\/script>/g) || []).length, (HEART_THEMES[0].html.match(/<\/script>/g) || []).length + 2, '数据里的尖括号不会提前结束脚本块');
    assert.deepEqual(parseHeartExport(html), heart);
    assert.throws(() => parseHeartExport('<html>随便一个网页</html>'), /不是忆幕导出的心迹页/);
    let doc = {...createDocument(binding), enabled: true};
    doc = applyOperation(doc, {id: 't1', type: 'heartThought', floor: 5, at: 3, item: {group: 'self', about: '自己', text: '本机已有的不被覆盖。'}}).document;
    const own = doc.heart.thoughts[0].id;
    doc = applyOperation(doc, {id: 'imp1', type: 'heartImport', heart, at: 10}).document;
    assert.deepEqual(doc.heart.thoughts.map(item => item.id).sort(), ['a', own].sort());
    assert.deepEqual(doc.heart.events.map(item => item.title), ['相遇']);
    const again = applyOperation(doc, {id: 'imp2', type: 'heartImport', heart, at: 11}).document;
    assert.equal(again.heart.thoughts.length, 2, '同一份再导入一次不会重复');
    assert.throws(() => applyOperation(doc, {id: 'imp3', type: 'heartImport', at: 12}), /没有可并入/);
});

test('a 存照 cites 印象 by trace id: cited ones leave the 印象 column, survive a re-summary of their floors, and a deleted 印象 drops out of the citation', () => {
    let doc = withTraces([0, 1, 2]);
    const [a, b, c] = doc.observations.map(item => item.id);
    doc = applyOperation(doc, {id: 'direct_1', type: 'heartDiary', at: T0, impressionFloor: 9, replaceFloor: 9, events: [], used: [],
        impressions: [{about: '小满', text: '她嘴硬心软。', sure: 2, cites: [a, b, 'gone'], date: '三月初四', direct: {day: '三月初四'}}]}).document;
    assert.deepEqual([doc.heart.impressions[0].traces, doc.heart.impressions[0].date, doc.heart.impressions[0].born], [[a, b], '三月初四', 9], '不在的痕迹跳过');
    assert.deepEqual(diaryWork(doc, {...DEFAULTS, chronicle: false}).traces.map(item => item.id), [c], '被引过的印象不再拿去凝成存照');
    assert.deepEqual(heartData({document: doc}).loose.map(item => item.id), [c]);
    // 重新总结第 1 层：那里被引过的印象留着，没被引的照常被新的一批替换。
    doc = applyOperation(doc, {id: 'obs_again', type: 'observe', range: {start: 1, end: 3}, at: T0 + 9 * DAY, items: [{about: '小满', text: '新的一条。', floor: 3}]}).document;
    assert.deepEqual(doc.observations.map(item => item.text), ['第 1 次看见她点了辣的。', '第 2 次看见她点了辣的。', '新的一条。']);
    // 删掉一条被引的印象：存照里的引用跟着去掉。
    doc = applyOperation(doc, {id: 'rm_1', type: 'heartRemove', kind: 'trace', itemId: a, at: T0}).document;
    assert.deepEqual(doc.heart.impressions[0].traces, [b]);
    // 同一层重新生成：撤回这一层写下的那条，连同它引的印象；印象回到印象一栏。
    doc = applyOperation(doc, {id: 'direct_2', type: 'heartDiary', at: T0, impressionFloor: 9, replaceFloor: 9, events: [], used: [], impressions: []}).document;
    assert.deepEqual(doc.heart.impressions, []);
    assert.equal(heartData({document: doc}).loose.length, 2);
    // 存照与心迹的故事日期可改、可清空；用户补记时也可带。
    doc = applyOperation(doc, {id: 'add_1', type: 'heartAdd', kind: 'thought', at: T0, item: {group: 'you', about: '小满', text: '她在等。', floor: 3, date: '三月初五'}}).document;
    const thought = doc.heart.thoughts[0];
    assert.equal(thought.date, '三月初五');
    doc = applyOperation(doc, {id: 'ed_1', type: 'heartEdit', kind: 'thought', itemId: thought.id, text: '她在等。', date: '', at: T0}).document;
    assert.equal(doc.heart.thoughts[0].date, undefined);
});

test('whole chain: 变量记录 asks the main model every round, lifts the block out of the reply, a re-roll replaces that floor and deleting the floor takes it back', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}}); await f.flush();
    await f.controller.action('settings', {values: {variables: true, variableBy: 'main', diary: false}}); await f.flush();
    const asked = await f.round('normal', '她换了鞋出门。\n<忆幕之变量>\n小满｜鞋 = 白色帆布鞋\n钥匙｜位置 = 玄关抽屉\n</忆幕之变量>');
    assert.ok(asked.includes('<忆幕之变量>') && !asked.includes('<yimu_state>'), '还没有记录：只有要求');
    assert.equal(f.context.chat.at(-1).mes, '她换了鞋出门。', '那一段从正文里去掉了');
    let doc = await f.read();
    const floor = f.context.chat.length;
    assert.deepEqual(doc.variables.records.map(item => [item.entity, item.key, item.value, item.from]), [['小满', '鞋', '白色帆布鞋', floor], ['钥匙', '位置', '玄关抽屉', floor]]);
    // 下一轮带上当前状态；同一层重新生成只认最后留下的。
    const again = await f.round('swipe', '她没出门。\n<忆幕之变量>\n小满｜鞋 = 拖鞋\n</忆幕之变量>');
    assert.ok(again.includes('<忆幕之变量>') && !again.includes('白色帆布鞋'), '重随这一层时，上一版这一层写下的不当作现状带');
    const next = await f.round('normal', '好。');
    assert.ok(next.includes('<yimu_state>') && next.includes('小满｜鞋：拖鞋') && next.includes('钥匙') === false, '下一层带的是最后留下的那一版');
    doc = await f.read();
    assert.deepEqual(doc.variables.records.map(item => [item.entity, item.value]), [['小满', '拖鞋']], '上一版这一层写的撤回，只留这一版');
    // 删掉这一层（连同之后的）：写下的变化撤回。
    f.context.chat.splice(floor - 1); await f.controller.event('MESSAGE_DELETED', [floor - 1]);
    for (let waited = 0; waited < 3000 && (await f.read()).variables; waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    assert.equal((await f.read()).variables, undefined);
});

// 12-21：删掉中间的楼层后变量记录错位——后面各层写下的值楼号不跟着前移，删楼后按楼数撤回会错撤最后一层。
test('whole chain: deleting a middle floor keeps later variables on their reply and takes back only what the deleted floor wrote', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}}); await f.flush();
    await f.controller.action('settings', {values: {variables: true, variableBy: 'main', diary: false}}); await f.flush();
    await f.round('normal', '她把钥匙放进抽屉。\n<忆幕之变量>\n钥匙｜位置 = 玄关抽屉\n</忆幕之变量>');
    const keyFloor = f.context.chat.length;
    f.context.chat.push({name: '小满', is_user: true, mes: '换双鞋吧。', send_date: '2026-11-02T11:00:00.000Z'});
    await f.round('normal', '她换了鞋。\n<忆幕之变量>\n小满｜鞋 = 白色帆布鞋\n</忆幕之变量>');
    const shoeFloor = f.context.chat.length;
    let doc = await f.read();
    assert.deepEqual(doc.variables.records.map(item => [item.key, item.from, item.src.floor]), [['位置', keyFloor, keyFloor], ['鞋', shoeFloor, shoeFloor]], '主模型写下的记着出处');
    // 删掉写下钥匙的那一层（中间一层）：钥匙撤回；鞋挪前一层，还在。
    f.context.chat.splice(keyFloor - 1, 1); await f.context.saveChat(); await f.controller.event('MESSAGE_DELETED', [keyFloor - 1]);
    for (let waited = 0; waited < 3000 && (await f.read()).variables.records.length > 1; waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    doc = await f.read();
    assert.deepEqual(doc.variables.records.map(item => [item.key, item.value, item.from, item.src.floor]), [['鞋', '白色帆布鞋', shoeFloor - 1, shoeFloor - 1]]);
    const asked = await f.round('normal', '好。');
    assert.ok(asked.includes('小满｜鞋：白色帆布鞋') && !asked.includes('钥匙'), '下一轮带的是对过之后的状态');
});

test('whole chain: by default 忆幕 records the variables — the main model only gets the state, 忆幕 reads the landed floor afterwards; the editable prompt drives both requests', async t => {
    const f = await fixture(t);
    const asks = [];
    f.model(async prompt => {
        asks.push(prompt);
        assert.ok(prompt.includes('叙事基准级动态记录单元') && prompt.includes('<当前状态>'), '忆幕那次请求带上「形迹亲历·变量记录」与此刻的状态');
        return prompt.includes('歇了口气') ? '小满｜状况 =' : '小满｜鞋 = 白色帆布鞋\n小满｜状况 ~= 喘着气';
    });
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}}); await f.flush();
    await f.controller.action('settings', {values: {variables: true, diary: false}}); await f.flush();
    const first = await f.round('normal', '她换了鞋跑出门。');
    assert.ok(!first.includes('<忆幕之变量>'), '主模型不被要求写变化');
    const floor = f.context.chat.length;
    for (let waited = 0; waited < 3000 && !(await f.read()).variables; waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    assert.equal(asks.length, 1, '回复落定后忆幕记了一次');
    assert.deepEqual((await f.read()).variables.records.map(item => [item.key, item.value, item.temp === true, item.from]), [['鞋', '白色帆布鞋', false, floor], ['状况', '喘着气', true, floor]]);
    const second = await f.round('normal', '她停下来歇了口气。');
    assert.ok(second.includes('<yimu_state>') && second.includes('小满｜鞋：白色帆布鞋') && !second.includes('<忆幕之变量>'), '下一轮主模型只拿到当前状态');
    for (let waited = 0; waited < 3000 && asks.length < 2; waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    for (let waited = 0; waited < 3000 && (await f.read()).variables.records.some(item => item.key === '状况' && item.value); waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    assert.deepEqual((await f.read()).variables.records.filter(item => item.value).map(item => item.key), ['鞋'], '一时的状态过去了，由忆幕清掉');
    // 提示词停用：两种写法都不再要变化
    const config = structuredClone((await f.read()).settings?.prompts || (await import('../yimu/prompt-settings.mjs')).DEFAULT_PROMPTS);
    config.groups.state = config.groups.state.map(entry => ({...entry, enabled: false}));
    await f.controller.action('settings', {values: {prompts: config, variableBy: 'main'}}); await f.flush();
    const third = await f.round('normal', '好。');
    assert.ok(third.includes('<yimu_state>') && !third.includes('<忆幕之变量>'), '变量记录那一条停用后只带状态');
});

test('whole chain: 角色记忆 rides on the slice summary, is stored through the server, and a later round brings the fragment back when its cue shows up', async t => {
    const f = await fixture(t);
    f.model(async prompt => {
        assert.ok(prompt.includes('另外返回"memories"') && prompt.includes('["阿澈","小满"]'), '总结请求带上要记的人');
        return JSON.stringify({ slices: [{ start: 1, end: 2, text: '两人第一次一起吃饭。' + '甲'.repeat(600) }],
            memories: [{ who: '阿澈', text: '她把辣椒一根根挑进我碗里，我没说话。', gist: '她把辣椒挑给我', feels: ['念', '羞'], strength: 4, cues: ['辣椒'], with: ['小满'], floor: 1 },
                { who: '路人', text: '只出现一次的不记。', floor: 2 }] });
    });
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}}); await f.flush();
    await f.controller.action('settings', {values: {recollect: true, diary: false, chronicle: false}}); await f.flush();
    await f.controller.action('summarizeRange', {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}, batchFloors: 10}); await f.flush();
    const doc = await f.read();
    assert.deepEqual(doc.recollect.fragments.map(item => [item.who, item.feels, item.cues]), [['阿澈', ['念', '羞'], ['辣椒']]]);
    assert.deepEqual(doc.recollect.people.map(person => [person.name, person.batches]).sort(), [['小满', [1]], ['路人', [1]], ['阿澈', [1]]].sort());
    const asked = await f.round('normal', '她又给我夹了一筷子。');
    assert.ok(asked.includes('<yimu_recall>') && asked.includes('【阿澈 · 被勾起 · 念·羞】她把辣椒一根根挑进我碗里，我没说话。'), '正文里又出现辣椒：那段被勾起');
});

// 2026-12-19：用户的心迹与存照整片不见。查实：ST 重载同一个聊天时有一瞬间聊天是空的，忆幕赶上那一刻刷新，就按「楼层超出楼数」整片撤回。
test('whole chain: an empty chat during a reload takes nothing back; an edited reply is marked and can be kept; only a real delete takes entries back', async t => {
    const f = await fixture(t);
    f.model(async () => JSON.stringify({ slices: [] }));
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 7, total: 7}});
    await f.controller.action('settings', {values: {thoughts: true, thoughtCooldown: 1}}); await f.flush();
    await f.round('normal', `她笑了一下。\n\n<${HEART_TAG} 对象="小满">她比看上去更怕冷场。</${HEART_TAG}>\n<忆幕之存照 对象="小满" 把握="明迹">她嘴上说不饿。</忆幕之存照>`);
    let doc = await f.read();
    assert.equal(doc.heart.thoughts.length, 1); assert.equal(doc.heart.impressions.length, 1);
    const floor = f.context.chat.length;
    assert.deepEqual([doc.heart.thoughts[0].src.floor, doc.heart.thoughts[0].src.swipe, doc.heart.impressions[0].src.floor], [floor, 0, floor], '主模型写下的记着出处');
    // 重载那一瞬间：聊天是空的，同一个聊天。
    const saved = f.context.chat; f.context.chat = [];
    await f.controller.refresh({quiet: true}); await f.flush();
    f.context.chat = saved;
    await f.controller.event('MESSAGE_EDITED', [1]); await new Promise(resolve => setTimeout(resolve, 150)); await f.flush();
    doc = await f.read();
    assert.deepEqual([doc.heart.thoughts.length, doc.heart.impressions.length], [1, 1], '重载时的空聊天不当成删楼');
    // 改了那一层的字：不删，标出来；点保留后对上。
    f.context.chat[floor - 1] = {...f.context.chat[floor - 1], mes: '她笑了。'};
    await f.controller.refresh({quiet: true}); await f.flush();
    let page = heartData(f.controller.state);
    assert.deepEqual([page.thoughts[0].stale, page.impressions[0].stale], ['edited', 'edited']);
    assert.equal(await f.controller.action('heartAccept', {kind: 'thought', itemId: page.thoughts[0].id}), true);
    page = heartData(f.controller.state);
    assert.deepEqual([page.thoughts[0].stale, page.impressions[0].stale], [undefined, 'edited'], '保留的那条对上了，另一条还等着');
    doc = await f.read(); assert.equal(doc.heart.thoughts.length, 1);
    // 真删楼：ST 发出删楼之后才撤回。
    f.context.chat.splice(floor - 1); await f.controller.event('MESSAGE_DELETED', [floor - 1]);
    for (let waited = 0; waited < 3000 && (await f.read()).heart.thoughts.length; waited += 50) { await new Promise(resolve => setTimeout(resolve, 50)); await f.flush(); }
    doc = await f.read();
    assert.deepEqual([doc.heart.thoughts.length, doc.heart.impressions.length], [0, 0], '删掉的那一层写下的撤回');
});

async function growthRound(f, { type = 'normal', beforeFinal, stop = false, reply = '他接着说起钥匙。', blocked = false } = {}) {
    const { controller, context, prompts } = f;
    await controller.event('GENERATION_STARTED', [type, {}, false]);
    if (type === 'regenerate') context.chat.pop();
    const core = clone(context.chat).filter(m => !m.is_system).slice(0, type === 'swipe' ? -1 : undefined);
    await controller.intercept(core, 65536, () => {}, type);
    const slots = [...prompts.values()].filter(Boolean);
    if (blocked) assert.ok(slots.some(text => text.includes('<yimu_memory>')), JSON.stringify(controller.state.lastSkip));
    assert.doesNotMatch(slots.join(''), /yimu_growth/);
    const payload = { type, model: 'fixture-model', chat_completion_source: 'custom', max_tokens: 1024,
        messages: [...slots.map(content => ({role: 'system', content})),
            ...core.map(m => ({role: m.is_user ? 'user' : 'assistant', content: m.mes}))] };
    if (blocked) payload.response_format = { type: 'json_object' };
    beforeFinal?.();
    await controller.event('CHAT_COMPLETION_SETTINGS_READY', [payload]);
    if (reply !== null) {
        if (type === 'swipe') context.chat.at(-1).mes = reply;
        else context.chat.push({name: '阿澈', is_user: false, mes: reply, send_date: new Date(T0 + 1000 * context.chat.length).toISOString()});
        await context.saveChat();
        await controller.event('MESSAGE_RECEIVED', [context.chat.length - 1, type]);
    }
    await f.finishRound(stop);
    return payload.messages.map(m => m.content).join('\n');
}

async function prepareGrowth(t) {
    const store = new Map(), f = await growthFixture(t, {getItem: key => store.get(key), setItem: (key, value) => store.set(key, value)});
    await f.toggle(true);
    await f.controller.action('growthLimit',{value:600});
    await f.controller.action('growthInject',{value:true});
    const point = '不轻易交出钥匙';
    f.context.chat[6].mes = '那把钥匙后来交给谁了？';
    await f.context.saveChat();
    const doc = await f.run(1,4,{slices:[{start:1,end:4,text:'他和朋友谈起钥匙。'}],selves:[{floor:2,point,dir:'keep',text:'他拒绝把钥匙交给陌生人。'},
        {floor:4,point,dir:'shift',text:'两人共患难后，他把钥匙交给了朋友。'}]});
    assert.equal(doc.growthLimit,600);
    assert.equal(doc.growthInject,true);
    return { ...f, store };
}

test('年轮 joins the final memory only, skips recent originals, and rechecks the card after preparation', async t => {
    const f = await prepareGrowth(t);
    assert.doesNotMatch(await growthRound(f), /yimu_growth/, '跨边界切片的不同反应仍在近期原文');
    assert.doesNotMatch(await growthRound(f), /yimu_growth/);
    const prompt = await growthRound(f);
    assert.match(prompt, /<\/yimu_memory>\n\n<yimu_growth>[\s\S]*拒绝把钥匙交给陌生人[\s\S]*交给了朋友/);
    assert.doesNotMatch(prompt, /仅卡片|不轻易交出钥匙|keep|shift/);
    for (const type of ['swipe', 'regenerate']) assert.match(await growthRound(f, {type}), /yimu_growth/);
    const fallback = await growthRound(f, {blocked:true});
    assert.match(fallback, /yimu_memory/);
    assert.doesNotMatch(fallback, /yimu_growth/);
    assert.doesNotMatch(await growthRound(f, {type:'quiet', reply:null}), /yimu_growth/);
    const changed = await growthRound(f, {beforeFinal: () => { f.card.description = '新的描述'; }});
    assert.match(changed, /yimu_memory/);
    assert.doesNotMatch(changed, /yimu_growth/);
    assert.doesNotMatch(await growthRound(f), /yimu_growth/);
    await f.toggle(false);
    assert.equal((await f.read()).growthInject,undefined);
});

test('年轮 leaves background memory alone after the conversation moves on and returns with the cue', async t => {
    const f = await prepareGrowth(t);
    await f.controller.action('settings', {values: {recent: 3}});
    await f.flush();
    for (let n = 0; n < 3; n++) assert.match(await growthRound(f, {reply:'他望着天上的北斗星。'}), /yimu_growth/);
    const unrelated = await growthRound(f, {reply:'他又问起那把钥匙。'});
    assert.match(unrelated, /他和朋友谈起钥匙/);
    assert.doesNotMatch(unrelated, /yimu_growth/);
    assert.match(await growthRound(f), /yimu_growth/);
});

test('年轮 only cools delivered excerpts after a completed reply, excluding cancellations, retries and same-floor alternatives', async t => {
    const f = await prepareGrowth(t);
    await f.controller.action('settings', {values: {recent: 3, recallCooldownEnabled: true, recallCooldown: 2}});
    await f.flush();
    const recalled = () => Object.keys(f.controller.state.recalledAt || {}).filter(id => id.startsWith('growth:'));
    for (const options of [{reply:null}, {stop:true}]) {
        assert.match(await growthRound(f, options), /yimu_growth/);
        assert.deepEqual(recalled(), []);
    }
    assert.match(await growthRound(f), /yimu_growth/);
    assert.equal(recalled().length, 2);
    assert.match(await growthRound(f, {type:'swipe'}), /yimu_growth/);
    assert.match(await growthRound(f, {type:'regenerate'}), /yimu_growth/);
    assert.doesNotMatch(await growthRound(f), /yimu_growth/);
    assert.doesNotMatch(await growthRound(f), /yimu_growth/);
    assert.match(await growthRound(f), /yimu_growth/);
    assert.doesNotMatch([...f.store.values()].join(''), /仅卡片|交给了朋友|不轻易交出钥匙/);
});

test('年轮 handwriting verifies the live floor on both sides and a stale form cannot replace another write', async t => {
    const f = await growthFixture(t);
    await f.toggle(true);
    const doc = await f.read();
    const submit = values => f.controller.action('heartGrowth', {action:'add', text:'手写记录', date:'未知', floor:2,
        scope:bindingKey(binding), expectedRevision:doc.revision, ...values});
    await assert.rejects(submit({scope:'different'}), /聊天已切换/);
    await assert.rejects(submit({floor:8}), /核对楼层/);
    const original = f.context.chat[1].mes;
    f.context.chat[1].mes = '未保存的另一版';
    await assert.rejects(submit({}), /来源|变化|原文|楼层/);
    f.context.chat[1].mes = original;
    assert.equal(await submit({}), true);
    const saved = await f.read();
    const [row] = saved.heart.selfTraces;
    assert.equal(row.text, '手写记录');
    assert.equal(row.date, '');
    assert.equal(row.own, true);
    await assert.rejects(submit({action:'edit', itemId:row.id, text:'旧页'}), /年轮资料已变化/);
    assert.deepEqual((await f.read()).heart, saved.heart);
    assert.equal(await submit({action:'remove',itemId:row.id,expectedRevision:saved.revision}), true);
    assert.equal((await f.read()).heart.selfTraces.length,0);
});