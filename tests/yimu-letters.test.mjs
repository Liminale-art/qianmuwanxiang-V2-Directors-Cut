// 来信：提示词并入形迹亲历、设置、哪天该写、存取规则、续接与合并、写信资料的边界、带回正文、信箱绑定与整条写信流程。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDocument, applyOperation, validateDocument, validateSettings, DEFAULTS } from '../yimu/contract.mjs';
import { DEFAULT_PROMPTS, LETTER_NOTE_IDS, letterPrompts, resolvePromptConfig, validatePromptConfig } from '../yimu/prompt-settings.mjs';
import { learnYears } from '../yimu/calendar.mjs';
import { carryLetters, mergeLetters, validateLetters } from '../yimu/letter-contract.mjs';
import { letterInjection, letterMemories, letterRequest, letterSystem, letterText, realLettersDue, storyLetterDue } from '../yimu/letter-core.mjs';
import { letterList } from '../yimu/letter-view.mjs';
import { waitingLetters } from '../yimu/letter-scene.mjs';
import { createApiSettings } from '../yimu/api-settings.mjs';
import { createHost } from '../yimu/host.mjs';
import { createController } from '../yimu/runtime.mjs';
import { createYimuStore } from '../yimu/server-store.mjs';

learnYears(JSON.parse(await fs.readFile(new URL('./fixtures/calendar-years.json', import.meta.url), 'utf8')));
const binding = { avatar: 'Lin.png', file: 'Lin-chat', integrity: 'letter_identity' }, other = { ...binding, file: 'Lin-other', integrity: 'letter_other' }, names = { char: '林夏', user: '阿川' };
let seq = 0;
const apply = (doc, op) => applyOperation(doc, { id: `op_${++seq}`, at: 1000 + seq, ...op }).document;
const fresh = () => ({ ...createDocument(binding), enabled: true });
const day = (title, m, d, more = {}) => ({ kind: 'anniversary', title, when: { cal: 'solar', m, d }, letter: true, ...more });
const pinned = (doc, value) => apply(doc, { type: 'varEdit', entity: '世界', key: '日期', value, floor: 2 });
const letter = (realm, key, more = {}) => ({ realm, key: `${realm}:${key}`, date: '三月四日', days: ['初遇'], text: `信 ${key}`, floor: 5, ...more });

test('三条提示词在「形迹亲历」里；旧配置与预设补一次，删掉后不再长回来；停用即不写', () => {
    assert.deepEqual(DEFAULT_PROMPTS.groups.state.slice(-3).map(item => item.name), ['故事信件', '隔界书简', '未寄之笺']);
    const old = structuredClone(resolvePromptConfig()); delete old.letters;
    const ids = Object.values(LETTER_NOTE_IDS), strip = groups => { groups.state = groups.state.filter(item => !ids.includes(item.id)); };
    old.presets = [{ id: 'mine', name: '我的', groups: structuredClone(old.groups) }]; strip(old.groups); strip(old.presets[0].groups);
    const seeded = validatePromptConfig(old);
    for (const groups of [seeded.groups, seeded.presets[0].groups]) assert.deepEqual(groups.state.slice(-3).map(item => item.id), ids);
    strip(seeded.groups); assert.equal(validatePromptConfig(seeded).groups.state.some(item => ids.includes(item.id)), false);
    assert.equal(letterSystem({ prompts: seeded }, { realm: 'story' }, names), '');
    const system = letterSystem(DEFAULTS, { realm: 'real', unsent: true }, names);
    assert.match(system, /林夏隔着无形边界，借由阿川递向/); assert.match(system, /未曾寄出的私藏文稿/); assert.doesNotMatch(system, /\{\{/);
    const off = structuredClone(resolvePromptConfig()); off.groups.state.find(item => item.id === LETTER_NOTE_IDS.unsent).enabled = false;
    assert.equal(letterSystem({ prompts: off }, { realm: 'story', unsent: true }, names), '', '未寄之笺停用时，不把它写成寄出的信'); assert.ok(letterPrompts({ prompts: off }).story);
});

test('设置：默认关，字数上限默认 800、有上下限，补写最多 30 天', () => {
    assert.deepEqual([DEFAULTS.letters, DEFAULTS.letterChars, DEFAULTS.letterCatchup, DEFAULTS.letterMemory, DEFAULTS.letterEach], [false, 800, 0, false, false]);
    assert.deepEqual(validateSettings({ letters: true, letterChars: 1200, letterCatchup: 0 }), { letters: true, letterChars: 1200, letterCatchup: 0 });
    for (const bad of [{ letterChars: 0 }, { letterChars: 49 }, { letterChars: 5001 }, { letterCatchup: 31 }]) assert.throws(() => validateSettings(bad), /超出范围/);
    assert.throws(() => validateSettings({ letters: 1 }), /开关/);
});

test('故事信件只在故事时钟停在那天时写；没勾来信、写过了、日期认不出都不写；同一天合成一封', () => {
    let doc = apply(fresh(), { type: 'daySet', item: day('初遇', 3, 4) }); doc = apply(doc, { type: 'daySet', item: day('林夏生日', 3, 4, { kind: 'birthday', who: '林夏', unsent: true }) }); doc = apply(doc, { type: 'daySet', item: { ...day('立约', 3, 5), letter: false } });
    assert.equal(storyLetterDue(doc), null); assert.equal(storyLetterDue(pinned(doc, '三月五日')), null); assert.equal(storyLetterDue(pinned(doc, '初春')), null);
    const at = pinned(doc, '三月四日 夜'), due = storyLetterDue(at);
    assert.deepEqual([due.realm, due.date, due.days.map(item => item.title), due.unsent], ['story', '三月四日 夜', ['初遇', '林夏生日'], false], '有一个要寄出就寄出');
    const wrote = apply(at, { type: 'letterAdd', item: { ...letter('story', '1-1-1'), key: due.key } });
    assert.equal(storyLetterDue(wrote), null); assert.equal(storyLetterDue(apply(wrote, { type: 'letterRemove', itemId: wrote.letters.items[0].id })), null, '删掉的不重写');
});

test('隔界书简：当天才写；开了补写才往前看，且不补记下这个日子之前的；周期只算开始那天', () => {
    const now = Date.UTC(2026, 11, 25, 4), before = Date.UTC(2026, 10, 1), records = [{ id: 'a', at: before, ...day('圣诞', 12, 25) }, { id: 'b', at: before, ...day('冬至', 12, 22) }, { id: 'c', at: Date.UTC(2026, 11, 24), ...day('旧事', 12, 23) }, { id: 'd', at: before, kind: 'period', title: '周期', when: { cal: 'solar', y: 2026, m: 12, d: 24 }, cycle: 28, length: 5, letter: true }];
    const book = { zone: 'Asia/Shanghai', days: { records } }, titles = options => realLettersDue(book, { now, ...options }).map(item => item.days.map(day => day.title).join());
    assert.deepEqual(titles(), ['圣诞']); assert.deepEqual(titles({ catchup: 5 }), ['冬至', '周期', '圣诞']); assert.deepEqual(titles({ catchup: 5, done: ['real:2026-12-22'] }), ['周期', '圣诞']);
    assert.equal(realLettersDue(book, { now })[0].date, '2026年12月25日（农历冬月十七）');
});

test('存、拆、删、钉：一天一封，只算第一次拆；续接与合并各守规矩；清空记忆一并清掉', () => {
    let doc = apply(fresh(), { type: 'letterAdd', item: letter('story', '2026-3-4') }); doc = apply(doc, { type: 'letterAdd', item: letter('real', '2026-12-25', { floor: 40 }) });
    assert.throws(() => apply(doc, { type: 'letterAdd', item: letter('story', '2026-3-4') }), /已经写过/); assert.throws(() => apply(doc, { type: 'letterAdd', item: letter('story', '1-1-1', { key: 'real:1-1-1' }) }), /不符/);
    const id = doc.letters.items[0].id; doc = apply(doc, { type: 'letterOpen', itemId: id, floor: 9 }); doc = apply(doc, { type: 'letterOpen', itemId: id, floor: 30 }); assert.equal(doc.letters.items[0].openedFloor, 9);
    doc = apply(doc, { type: 'letterPin', pin: true }); validateDocument(doc);
    const early = carryLetters(doc.letters, 7); assert.deepEqual([early.items.map(item => item.realm), early.items[0].openedAt, early.pin], [['story', 'real'], undefined, undefined]);
    assert.deepEqual(carryLetters(doc.letters, 3).done, ['real:2026-12-25'], '续接点之后才写的故事信件不带，那天可以重写');
    const merged = mergeLetters({ items: [doc.letters.items[1]], done: ['real:2026-12-25'] }, doc.letters); assert.equal(merged.items.length, 2); assert.equal(merged.pin, undefined);
    assert.throws(() => validateLetters({ items: [{ ...doc.letters.items[0], text: ' ' }] }), /正文/);
    assert.equal(apply(doc, { type: 'purge', scope: 'all', keepManual: true, expectedRevision: doc.revision }).letters, undefined);
});

test('写信资料：带字数上限与落款；故事信件读不到隔界书简；放不下先减最早的记忆', () => {
    const letters = { items: [{ ...letter('story', '1-1-1'), id: 's', at: 1, openedAt: 2, openedFloor: 6, text: '旧故事信' }, { ...letter('story', '1-1-2'), id: 'u', at: 1, text: '没拆的信' }, { ...letter('real', '2026-1-1'), id: 'r', at: 1, text: '旧书简' }], done: [] };
    const entries = [1, 2, 3].map(n => ({ id: `e${n}`, kind: 'summary', status: 'active', title: `第${n}段`, text: `经过${n}`.repeat(50), source: { start: n, end: n } }));
    const stage = { id: 'st', kind: 'stage', status: 'active', title: '阶段', text: '前两段', source: { parents: [{ id: 'e1' }, { id: 'e2' }] } };
    assert.deepEqual(letterMemories({ entries: [...entries, stage], entryOrder: ['st', 'e3'] }, ['e3']).map(item => item.title), ['阶段']);
    const base = { document: { ...fresh(), entries, letters }, snapshot: { messages: [{ name: '林夏', mes: '<think>暗想</think>灯还亮着。' }] }, settings: { ...DEFAULTS, letterChars: 600 }, names, card: { description: '守灯人' } };
    const due = realm => ({ realm, date: '三月四日', days: [{ title: '初遇' }] }), story = letterRequest({ ...base, due: due('story') });
    for (const part of [/守灯人/, /灯还亮着/, /旧故事信/, /落款日期：三月四日/, /全文不超过 600 字/]) assert.match(story, part);
    assert.doesNotMatch(story, /旧书简|没拆的信|暗想/); assert.doesNotMatch(letterRequest({ ...base, due: due('real') }), /旧书简/);
    assert.match(letterRequest({ ...base, due: due('real'), settings: { ...base.settings, letterMemory: true } }), /旧书简/);
    const small = letterRequest({ ...base, due: due('story'), fits: text => !text.includes('第1段') }); assert.match(small, /第3段/);
    assert.throws(() => letterRequest({ ...base, due: due('story'), fits: () => false }), /容量/);
    assert.equal(letterText('<think>想</think>\n```\n阿川：\n见信好。\n```'), '阿川：\n见信好。');
});

test('带回正文的只有拆开的故事信件；重新生成到拆信之前就不带', () => {
    const items = [{ ...letter('story', '1-1-1'), text: '拆过的', openedAt: 1, openedFloor: 6 }, { ...letter('story', '1-1-2'), text: '没拆的' }, { ...letter('story', '1-1-3'), text: '没寄的', unsent: true, openedAt: 1, openedFloor: 6 }, { ...letter('real', '1-1-4'), text: '书简', openedAt: 1, openedFloor: 6 }];
    const text = letterInjection({ letters: { items } }, names, 8);
    assert.match(text, /拆过的/); assert.doesNotMatch(text, /没拆的|没寄的|书简/); assert.equal(letterInjection({ letters: { items } }, names, 5), '');
});

/** 真的存储与控制器，只有模型是假的。 */
async function chain(t, { book = [], defaults = {}, selected = [binding], reply = '阿川：\n见信好。\n林夏' } = {}) {
    const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'yimu-letters-test-')), account = path.join(root, 'data', 'alpha'), chats = path.join(account, 'chats');
    await fs.mkdir(path.join(chats, 'Lin'), { recursive: true });
    const messages = Array.from({ length: 6 }, (_, i) => ({ name: i % 2 ? '林夏' : '阿川', is_user: i % 2 === 0, is_system: false, mes: `第${i}层` }));
    for (const item of [binding, other]) await fs.writeFile(path.join(chats, 'Lin', `${item.file}.jsonl`), [{ chat_metadata: { integrity: item.integrity } }, ...messages].map(row => JSON.stringify(row)).join('\n'));
    const request = { user: { profile: { handle: 'alpha' }, directories: { root: account, chats } } }, store = createYimuStore({ hostCwd: root }), calls = [], notices = [];
    const api = { health: async () => ({}), read: value => store.read(request, value), change: (value, op) => store.change(request, value, op), defaults: op => store.defaults(request, op), days: op => store.days(request, op), letters: avatar => store.letters(request, avatar), calendar: years => store.calendar(request, years) };
    for (const item of [binding, other]) { const { document } = await store.read(request, item); await store.change(request, item, { id: `on_${item.integrity}`, type: 'enable', enabled: true, range: { start: 1, end: 6, total: 6 }, expectedRevision: document.configRevision }); }
    for (const target of selected) await store.change(request, target, { id: 'select_' + target.integrity, type: 'letterPin', pin: true, at: 1 });
    const saved = (await store.defaults(request)).defaults; await store.defaults(request, { id: 'set', type: 'defaults', values: { letters: true, ...defaults }, expectedRevision: saved.revision });
    for (const [index, item] of book.entries()) await store.days(request, { id: `day_${index}`, type: 'daySet', at: Date.now(), item });
    let open = binding, answer = reply;
    const host = { snapshot: async () => ({ binding: structuredClone(open), messages: structuredClone(messages), name: '林夏', userName: '阿川', maxContext: 32000, maxResponse: 1000 }), profiles: () => [], clear() {}, subscribe: () => () => {},
        generate: async (prompt, options) => { calls.push({ prompt, options }); if (answer instanceof Error) throw answer; return typeof answer === 'function' ? answer() : answer; } };
    const controller = createController({ host, api, onNotice: message => notices.push(message), vectorSyncDelayMs: null, roundStore: null });
    t.after(async () => { controller.destroy(); await fs.rm(root, { recursive: true, force: true }); });
    const until = async check => { for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); } assert.fail('没有等到'); };
    const letters = async (value = binding) => (await store.read(request, value)).document.letters?.items || [];
    return { controller, calls, notices, letters, until, store, request, api, open: value => { open = value; }, answer: value => { answer = value; } };
}
const today = () => { const now = new Date(); return [now.getMonth() + 1, now.getDate()]; };

test('打开聊天那天正是写信日：写一封、存进这个聊天，再打开或换聊天都不重写；拆开后信箱里不再是未拆', async t => {
    const f = await chain(t, { book: [day('相识', ...today())], defaults: { letterChars: 300 } });
    await f.controller.refresh(); await f.until(async () => (await f.letters()).length === 1); await f.until(() => f.controller.state.letterWork.writing === false);
    assert.match(f.calls[0].options.systemPrompt, /隔着无形边界/); assert.match(f.calls[0].prompt, /不超过 300 字/); assert.deepEqual(f.notices, [], '来信由小信封告知，不另弹提示');
    await f.controller.refresh(); f.open(other); await f.controller.refresh(); await new Promise(resolve => setTimeout(resolve, 150)); assert.equal(f.calls.length, 1); assert.equal((await f.letters(other)).length, 0);
    await f.controller.action('letterLoad');
    const [sealed] = letterList(f.controller.state); assert.deepEqual([sealed.here, sealed.openedAt], [undefined, undefined]);
    await f.controller.action('letterOpen', { itemId: sealed.id, binding: sealed.binding }); assert.equal(typeof letterList(f.controller.state)[0].openedAt, 'number'); assert.equal((await f.letters())[0].openedFloor, 6);
    assert.equal(letterList(f.controller.state, '见信').length, 1);
});

test('现实来信按 ST 现有聊天列出，缺失的验收副本不占位置，同名重建不可沿用旧选择', async t => {
    const f = await chain(t, { selected: [other] });
    const folder = path.join(f.request.user.directories.chats, 'Lin');
    const file = name => path.join(folder, name + '.jsonl');
    const header = integrity => JSON.stringify({ chat_metadata: { integrity } }) + '\n';
    for (const name of ['一', '二', '三', '四', '五-忆幕验收']) await fs.writeFile(file(name), header(name) + '{"mes":"未启用聊天原文"}');
    for (const i of [1, 2]) {
        const target = { ...binding, file: '临时-' + i + '-忆幕验收', integrity: 'fixture-' + i };
        await fs.writeFile(file(target.file), header(target.integrity) + '{"mes":"旧副本"}');
        await f.api.change(target, { id: 'enable_' + i, type: 'enable', enabled: true, expectedRevision: 0, range: { start: 1, end: 1, total: 1 } });
        await fs.unlink(file(target.file));
    }
    const box = await f.api.letters(binding.avatar);
    assert.equal(box.chats.length, 7);
    assert.deepEqual(box.chats.filter(c => c.disabled).map(c => c.file).sort(), ['一', '二', '三', '四', '五-忆幕验收'].sort());
    assert.equal(box.chats.find(c => c.binding?.file === other.file).pin, true);
    assert.doesNotMatch(JSON.stringify(box), /临时-|未启用聊天原文|旧副本/);
    await assert.rejects(f.api.letters('../Lin.png'), /角色无效/);
    await fs.writeFile(file(other.file), header('recreated'));
    const replaced = (await f.api.letters(binding.avatar)).chats.find(c => c.file === other.file);
    assert.ok(replaced.disabled && !replaced.pin && !replaced.binding);
    await assert.rejects(f.api.change(other, { id: 'stale', type: 'letterPin', expectedPin: true, pin: false, at: 2 }), /身份已变化/);
    await fs.unlink(file(other.file));
    assert.equal((await f.api.letters(binding.avatar)).chats.length, 6);
    assert.equal(f.calls.length, 0);
});

test('现实信只给同角色勾选的聊天，未勾选时旧版全开设置不能触发，选两条各写一次', async t => {
    const f = await chain(t, { book: [day('相识', ...today())], defaults: { letterEach: true }, selected: [] });
    await f.controller.refresh();
    await f.controller.action('letterLoad');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(f.calls.length, 0);
    assert.equal(f.controller.state.letterBox.chats.length, 2, '从未收过信的聊天也可指定');
    await assert.rejects(f.controller.action('letterPin', { pin: true, binding: { ...other, avatar: 'unrelated.png' } }), /角色/);
    await f.controller.action('letterPin', { pin: true, binding: other });
    await f.controller.refresh(); await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(f.calls.length, 0, '不替别的聊天写信');
    await f.controller.action('letterPin', { pin: true, binding });
    await f.controller.refresh(); await f.until(async () => (await f.letters()).length === 1);
    await f.until(() => !f.controller.state.letterWork.writing);
    f.open(other); await f.controller.refresh(); await f.until(async () => (await f.letters(other)).length === 1);
    await f.until(() => !f.controller.state.letterWork.writing);
    await f.controller.refresh(); await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(f.calls.length, 2);
    await f.controller.action('letterPin', { pin: false, binding });
    assert.equal((await f.letters()).length, 1);
    assert.equal(f.controller.state.letterBox.chats.filter(chat => chat.pin).length, 1);
});

test('没写成只提示一次、不自动重发，点重写才再写；开关关着或没勾来信时一次请求都没有', async t => {
    const f = await chain(t, { book: [day('相识', ...today())], reply: new Error('连接断了') });
    await f.controller.refresh(); await f.until(() => f.controller.state.letterWork.failed && !f.controller.state.letterWork.writing);
    await f.controller.refresh(); await new Promise(resolve => setTimeout(resolve, 150)); assert.equal(f.calls.length, 1); assert.deepEqual(f.notices, ['信没有写成：连接断了']);
    f.answer('阿川：见信好。'); await f.controller.action('letterRetry', {}); await f.until(async () => (await f.letters()).length === 1);
    for (const options of [{ book: [day('相识', ...today())], defaults: { letters: false } }, { book: [{ ...day('相识', ...today()), letter: false }] }]) { const idle = await chain(t, options); await idle.controller.refresh(); await new Promise(resolve => setTimeout(resolve, 150)); assert.equal(idle.calls.length, 0); }
});

test('小信封：只为没拆、寄出的信落下；别的聊天的故事信件不落，隔界书简落；收起过的不再落', () => {
    const own = [{ ...letter('story', '1-1-1'), id: 'a', at: 1 }, { ...letter('story', '1-1-2'), id: 'b', at: 2, unsent: true }, { ...letter('real', '1-1-3'), id: 'c', at: 3, openedAt: 4, openedFloor: 1 }];
    const box = { avatar: binding.avatar, items: [{ ...letter('story', '1-1-4'), id: 'd', at: 4, binding: other }, { ...letter('real', '1-1-5'), id: 'e', at: 5, binding: other }] };
    const state = { snapshot: { binding }, document: { letters: { items: own } }, letterBox: box };
    assert.deepEqual(waitingLetters(state).map(item => item.id), ['e', 'a']); assert.deepEqual(waitingLetters(state, new Set(['e'])).map(item => item.id), ['a']); assert.deepEqual(waitingLetters({}), []);
});

test('信件 API 自成一份：改它不动整理连接；写信走它，整理走原来的', async () => {
    const sent = [], ctx = { mainApi: 'openai', extensionSettings: { yimu: { showShortcut: true } }, saveSettingsDebounced: async () => {}, getRequestHeaders: () => ({}), chatCompletionSettings: { openai_max_context: 32000, openai_max_tokens: 1000 } };
    const fetcher = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ choices: [{ message: { content: '见信好。' }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } }); };
    const summary = createApiSettings({ getContext: () => ctx, fetchImpl: fetcher }), letters = createApiSettings({ getContext: () => ctx, fetchImpl: fetcher, slot: 'letterApi' });
    assert.equal(letters.effectiveConnection().mode, 'st', '默认跟随 ST 当前 API');
    await letters.update({ mode: 'external', apiUrl: 'https://letters.example/v1', apiKey: 'letter-key', model: 'letter-model' });
    assert.equal(summary.read().mode, 'inherit'); assert.equal(ctx.extensionSettings.yimu.api, undefined); assert.equal(ctx.extensionSettings.yimu.showShortcut, true); assert.equal(ctx.extensionSettings.yimu.letterApi.model, 'letter-model');
    const host = createHost({ getContext: () => ctx, fetcher });
    assert.equal(host.letterConnection().model, 'letter-model'); assert.equal(await host.generateLetter('写信', { connection: host.letterConnection(), systemPrompt: '规则' }), '见信好。');
    assert.equal(sent[0].model, 'letter-model'); assert.deepEqual(sent[0].messages.map(item => item.content), ['规则', '写信']);
});
