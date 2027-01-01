import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createYimuStore} from '../yimu/server-store.mjs';
import {registerYimuRoutes} from '../yimu/server-plugin.mjs';
import {createApi} from '../yimu/client.mjs';
import {createController} from '../yimu/runtime.mjs';
import {createHost, MEMORY_PROMPT_KEY} from '../yimu/host.mjs';
import {effectiveSettings, fingerprintMessages} from '../yimu/contract.mjs';
import {summaryCoverage, summaryPrompt, planManualRange} from '../yimu/core.mjs';
import {summaryRequestBudget} from '../yimu/budget.mjs';
import {seedLegacyDefaults} from './helpers/yimu-legacy-defaults.mjs';
import {createJournal} from '../yimu/journal.mjs';

const clone = value => structuredClone(value);
const binding = {avatar: 'Integration.png', file: 'Synthetic-chat', integrity: 'integration_identity'};
const messages = Array.from({length: 7}, (_, i) => ({name: i % 2 ? '角色' : '用户', is_user: !(i % 2),
    mes: `合成原文第 ${i + 1} 层。` + '只有已告知的事实才是角色所知。重要经历保留，未告知的秘密不推定知情。'.repeat(20), send_date: `2026-10-25T10:0${i}:00.000Z`}));
// 夹具的口径（0.8.69 起）：7 层的合成聊天，未总结楼层攒够 7 层就自动总结，一次总结到「总层数 − 3」即第 1–4 层；
// 正文保留 3 层，所以这条切片不越过保留区边界，下一轮就注入并替换第 1–4 层原文。之后要再攒 7 层才会自动再动。
const AUTO_SETTINGS = Object.freeze({recent: 3, triggerFloors: 7});
const deferredValue = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return {promise, resolve, reject};
};

async function fixture(t, {legacyDefaults = true, nativeHide = false, hostChat = false} = {}) {
    const parent = await fs.realpath(os.tmpdir());
    const root = await fs.mkdtemp(path.join(parent, 'yimu-integration-test-'));
    const account = path.join(root, 'account');
    const chats = path.join(account, 'chats');
    await fs.mkdir(path.join(chats, 'Integration'), {recursive: true});
    const request = {user: {profile: {handle: 'fixture'}, directories: {root: account, chats}}};
    const writeChat = async (items = messages, identity = binding.integrity, name = binding.file) => fs.writeFile(
        path.join(chats, 'Integration', `${name}.jsonl`), [{chat_metadata: {integrity: identity}}, ...items].map(JSON.stringify).join('\n'), 'utf8');
    await writeChat();
    if (legacyDefaults) await seedLegacyDefaults(account, AUTO_SETTINGS);
    const store = createYimuStore({hostCwd: root});
    const routes = new Map(), faults = {loseChangeReply: false, failRead: false, delayChangeReply: null, delayReadReply: null};
    registerYimuRoutes({get(route, fn) { routes.set(`GET ${route}`, fn); }, post(route, fn) { routes.set(`POST ${route}`, fn); }}, {store});
    const fetcher = async (url, options) => {
        const route = url.slice(url.indexOf('/yimu/') + 5); // 「/read」「/manage/list」这类完整子路径
        seen.push(route);
        if (route === '/read' && faults.failRead) throw new Error('合成读取故障');
        let status = 200, body;
        const response = {status(value) { status = value; return this; }, json(value) { body = clone(value); return this; }};
        await routes.get(`${options.method} ${route}`)({...request, body: options.body ? JSON.parse(options.body) : undefined}, response);
        const delayed = route === '/change' ? faults.delayChangeReply : route === '/read' ? faults.delayReadReply : route === '/defaults' && options.method === 'POST' ? faults.delayDefaultsReply : null;
        if (delayed) {
            if (route === '/change') faults.delayChangeReply = null; else if (route === '/read') faults.delayReadReply = null; else faults.delayDefaultsReply = null;
            delayed.started.resolve(); await delayed.release.promise;
        }
        if (route === '/change' && faults.loseChangeReply) { faults.loseChangeReply = false; throw new Error('合成回执丢失'); }
        if (route === '/defaults' && options.method === 'POST' && faults.loseDefaultsReply) { faults.loseDefaultsReply = false; throw new Error('合成默认设置回执丢失'); }
        return {ok: status >= 200 && status < 300, status, json: async () => clone(body)};
    };
    const api = createApi({fetcher, headers: () => ({'X-CSRF-Token': 'synthetic-only'})});
    const prompts = new Map(), tasks = [], seen = [];
    let generated = 0, model = async prompt => {
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        assert.ok(match, 'fixture model receives a bounded original range');
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: '已确认的合成经历。秘密仍只有实际得知的人知晓。'}]});
    };
    const context = {
        groupId: null, characterId: 0, characters: [{name: 'Integration', avatar: binding.avatar}],
        chatId: binding.file, chatMetadata: {integrity: binding.integrity}, chat: clone(messages), maxContext: 65536,
        mainApi: 'openai', name1: '用户',
        chatCompletionSettings: {chat_completion_source: 'custom', openai_max_context: 65536, openai_max_tokens: 1024, names_behavior: 0},
        getChatCompletionModel: () => 'fixture-model', getTokenCountAsync: async text => Math.ceil(text.length / 3),
        setExtensionPrompt(key, prompt) { prompts.set(key, prompt); },
        async generateRaw({prompt}) { generated++; return model(prompt); },
    };
    // 原生隐藏走 ST 的 saveChat：只有专门验证隐藏的用例才接上，其余用例保持聊天不被改动。
    if (nativeHide) context.saveChat = async () => { await writeChat(context.chat); };
    // 跟随 ST 的聊天补全连接：ST 给出官方请求参数工厂时，忆幕照它取连接设置、自己发请求（不走 generateRaw）。
    // 合成工厂多塞一条消息，验证忆幕只发自己的两条；合成渠道连同思考与用量一起回。
    const hostRequests = [];
    if (hostChat) context.ChatCompletionService = {async presetToGeneratePayload(settings, preset, overrides) {
        return {...overrides, chat_completion_source: settings.chat_completion_source, max_tokens: settings.openai_max_tokens, messages: [...overrides.messages, {role: 'system', content: '工厂自带的内容'}]};
    }};
    const hostFetch = async (url, options) => {
        assert.equal(url, '/api/backends/chat-completions/generate');
        const body = JSON.parse(options.body); hostRequests.push(body);
        const content = await model(body.messages.at(-1).content);
        return new Response(JSON.stringify({choices: [{message: {content, reasoning_content: '合成思考'}, finish_reason: 'stop'}],
            usage: {prompt_tokens: 321, completion_tokens: 54, completion_tokens_details: {reasoning_tokens: 12}}}), {headers: {'content-type': 'application/json'}});
    };
    const host = createHost({getContext: () => context, ...(hostChat ? {fetcher: hostFetch} : {})});
    let nextId = 0;
    const notices = [];
    const journal = createJournal({storage: null});
    const controller = createController({host, api, defer: fn => tasks.push(fn), id: () => `fixture_${++nextId}`, journal,
        onNotice: (message, tone) => notices.push({message, tone})});
    t.after(async () => {
        controller.destroy();
        const real = await fs.realpath(root);
        assert.equal(path.dirname(real), parent);
        assert.match(path.basename(real), /^yimu-integration-test-/);
        await fs.rm(real, {recursive: true});
    });
    const flush = async () => { while (tasks.length) await tasks.shift()(); };
    const enable = async () => {
        await controller.refresh();
        await controller.action('enable', {enabled: true, range: {start: 1, end: context.chat.length, total: context.chat.length}});
        await controller.action('autoSummary', {value: true});
    };
    const inject = async ({finish = true, transform = null} = {}) => {
        await controller.event('GENERATION_STARTED', ['normal', {}, false]);
        const coreChat = clone(context.chat).filter(message => !message.is_system).map((message, index) => ({...message, index}));
        await controller.intercept(coreChat, 65536, () => {}, 'normal');
        const payload = {type: 'normal', model: 'fixture-model', chat_completion_source: 'custom', max_tokens: 1024,
            messages: [{role: 'system', content: '合成角色设定'}, ...coreChat.map(message => ({role: message.is_user ? 'user' : 'assistant', content: message.mes}))]};
        if (transform) transform(payload);
        const originalPayload = clone(payload);
        await controller.event('GENERATE_AFTER_DATA', [{prompt: payload.messages}, false]);
        if (finish) await controller.event('CHAT_COMPLETION_SETTINGS_READY', [payload]);
        const prompt = payload.messages.find(message => message.content.includes('<yimu_memory>'))?.content || '';
        return {coreChat, prompt, payload, originalPayload};
    };
    return {root, account, chats, request, writeChat, store, api, faults, context, host, controller, tasks, flush, enable, inject, seen, journal, hostRequests,
        prompts, notices, model: value => { model = value; }, generated: () => generated};
}

test('single-chat loop: explicit enable, fixture summary, durable save, next prompt, manual edit, and off', async t => {
    const f = await fixture(t);
    await f.enable();
    assert.equal(f.controller.state.document.enabled, true);
    assert.equal(f.generated(), 0, 'enabling does not block on model completion');
    await f.flush();
    assert.equal(f.generated(), 1);
    const saved = (await f.api.read(binding)).document;
    assert.equal(saved.entries.length, 1);
    assert.deepEqual([saved.entries[0].source.start, saved.entries[0].source.end], [1, 4], 'seven floors: summarized up to the three newest ones');
    const {coreChat, prompt, payload} = await f.inject();
    assert.ok(prompt.includes(saved.entries[0].text));
    assert.equal(coreChat.length, messages.length, 'interception retains the original core chat');
    assert.deepEqual(f.controller.state.lastUsed.removedFloors, [1, 2, 3, 4]);
    assert.deepEqual(payload.messages.filter(message => message.role !== 'system').map(message => message.content), messages.slice(4).map(message => message.mes));
    assert.equal(f.controller.state.lastUsed.entries.length, 1);
    await f.controller.action('edit', {entryId: saved.entries[0].id, text: '人工确认的合成修订，不允许自动覆盖。'});
    assert.equal((await f.api.read(binding)).document.entries[0].edited, true);
    assert.ok((await f.inject()).prompt.includes('人工确认的合成修订'));
    await f.controller.action('enable', {enabled: false});
    assert.equal((await f.api.read(binding)).document.enabled, false);
    assert.equal((await f.api.read(binding)).document.entries.length, 1);
    assert.equal((await f.inject()).prompt, '');
});

test('lost save acknowledgement is checked once and never repeats the completed mutation', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    f.faults.loseChangeReply = true;
    assert.equal(await f.controller.action('manual', {text: '保存成功但回执丢失的人工补充'}), true);
    const read = await f.api.read(binding);
    assert.equal(read.document.entries.length, 1);
    assert.equal(read.document.revision, 1);
    assert.equal(f.controller.state.document.entries.length, 1);
});

test('server source unavailability preserves stored memory but does not inject or call the fixture model', async t => {
    const f = await fixture(t);
    await f.enable();
    await f.flush();
    await fs.unlink(path.join(f.chats, 'Integration', `${binding.file}.jsonl`));
    await f.controller.refresh();
    assert.equal(f.controller.state.sourceAvailable, false);
    assert.equal(f.controller.state.document.entries.length, 1);
    await f.controller.start({force: true});
    assert.equal(f.generated(), 1);
    assert.equal((await f.inject()).prompt, '');
});

test('late fixture generation after disabling cannot append memory or resume another job', async t => {
    const f = await fixture(t);
    const answer = deferredValue(), started = deferredValue();
    f.model(async () => { started.resolve(); return answer.promise; });
    await f.enable();
    const job = f.flush();
    await started.promise;
    await f.controller.action('enable', {enabled: false});
    answer.resolve(JSON.stringify({slices: [{start: 1, end: 4, text: '不应被迟到采纳'}]}));
    await job;
    const saved = await f.api.read(binding);
    assert.equal(saved.document.enabled, false);
    assert.equal(saved.document.entries.length, 0);
    assert.equal(f.prompts.get(MEMORY_PROMPT_KEY), '');
});

test('cross-device disable is reread before injection instead of trusting the browser cache', async t => {
    const f = await fixture(t);
    await f.enable();
    await f.flush();
    const old = (await f.api.read(binding)).document;
    await f.store.change(f.request, binding, {id: 'remote_off', type: 'enable', enabled: false, expectedRevision: old.configRevision});
    assert.equal(f.controller.state.document.enabled, true, 'fixture starts with stale browser state');
    assert.equal((await f.inject()).prompt, '');
    assert.equal(f.controller.state.document.enabled, false);
});

test('a partial global settings edit preserves earlier connection and preference choices', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('settings', {global: true, values: {profileId: 'chosen_profile', model: 'chosen_model', preference: '关注关系改变'}});
    await f.controller.action('settings', {global: true, values: {recent: 9}});
    const defaults = (await f.api.read(binding)).defaults;
    assert.equal(defaults.values.recent, 9);
    assert.equal(defaults.values.profileId, 'chosen_profile');
    assert.equal(defaults.values.model, 'chosen_model');
    assert.equal(defaults.values.preference, '关注关系改变');
});

test('API failures display factual backend messages rather than internal error codes', async () => {
    const api = createApi({fetcher: async () => ({ok: false, status: 409, json: async () => ({error: 'yimu_source_changed', message: '对应聊天原文已改变，未采用整理结果'})})});
    await assert.rejects(api.read(binding), /对应聊天原文已改变/);
});

test('a save acknowledgement arriving after switching chats cannot leave the new chat busy or claim its save succeeded', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    const delayed = {started: deferredValue(), release: deferredValue()};
    f.faults.delayChangeReply = delayed;
    const saving = f.controller.action('manual', {text: '只属于旧聊天的修改'});
    await delayed.started.promise;
    const next = {...binding, file: 'Second-chat', integrity: 'second_identity'};
    await f.writeChat(messages, next.integrity, next.file);
    f.context.chatId = next.file; f.context.chatMetadata.integrity = next.integrity;
    await f.controller.refresh();
    delayed.release.resolve();
    await saving;
    assert.equal(f.controller.state.snapshot.binding.file, next.file);
    assert.equal(f.controller.state.document.entries.length, 0);
    assert.equal(f.controller.state.busy, false);
    assert.notEqual(f.controller.state.status, '已保存');
    assert.equal((await f.api.read(binding)).document.entries.length, 1);
});

test('a slow old refresh cannot replace a newer confirmed save in the same chat', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    const delayed = {started: deferredValue(), release: deferredValue()};
    f.faults.delayReadReply = delayed;
    const refreshing = f.controller.refresh({quiet: true});
    await delayed.started.promise;
    await f.controller.action('manual', {text: '刷新在途时已保存的新内容'});
    assert.equal(f.controller.state.document.entries.length, 1);
    delayed.release.resolve();
    await refreshing;
    assert.equal(f.controller.state.document.entries.length, 1);
    assert.equal(f.controller.state.document.entries[0].text, '刷新在途时已保存的新内容');
});

test('stale browser originals cannot reactivate a disk-invalidated slice while an unaffected slice remains usable', async t => {
    const f = await fixture(t);
    // 两片都写得足够长（超过字数上限的一半），才不会被碎片合并并成一片。
    f.model(async () => JSON.stringify({slices: [
        {start: 1, end: 1, text: '旧第一层记忆应停止使用。' + '甲'.repeat(1200)},
        {start: 2, end: 4, text: '第二层记忆仍有效。' + '乙'.repeat(1200)},
    ]}));
    await f.enable(); await f.flush();
    assert.deepEqual(f.controller.state.document.entries.map(entry => [entry.source.start, entry.source.end]), [[1, 1], [2, 4]]);
    await f.writeChat([{...messages[0], mes: '由另一设备修改了第一层，浏览器仍未重读聊天'}, ...messages.slice(1)]);
    assert.equal(f.context.chat[0].mes, messages[0].mes, 'browser fixture intentionally retains its old original');
    const injected = await f.inject();
    assert.ok(injected.prompt.includes('第二层记忆仍有效'));
    // A changed source is a quiet review state, not an injection stop: the
    // stored memory remains usable until the user chooses to repair it.
    assert.ok(injected.prompt.includes('旧第一层记忆应停止使用'));
    const stored = (await f.api.read(binding)).document;
    assert.equal(stored.entries[0].status, 'invalid');
    assert.equal(stored.entries[1].status, 'active');
});

test('remote defaults changes while the fixture model is running discard the old-policy result', async t => {
    const f = await fixture(t);
    const answer = deferredValue(), started = deferredValue();
    f.model(async () => { started.resolve(); return answer.promise; });
    await f.enable();
    const job = f.flush();
    await started.promise;
    const prior = (await f.api.read(binding)).defaults;
    await f.store.defaults(f.request, {id: 'remote_policy_change', expectedRevision: prior.revision, values: {...prior.values, preference: '新的人工整理偏好'}});
    answer.resolve(JSON.stringify({slices: [{start: 1, end: 4, text: '不应接受旧整理策略的迟到输出'}]}));
    await job;
    assert.equal((await f.api.read(binding)).document.entries.length, 0);
    assert.match(f.controller.state.error, /设置|策略|默认/);
});

test('ST rename still transfers memory when its new chat name is loaded before CHAT_RENAMED fires', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('manual', {text: '改名前保留的人工记忆'});
    const renamed = {...binding, file: 'Renamed-before-event'};
    await fs.rename(path.join(f.chats, 'Integration', `${binding.file}.jsonl`), path.join(f.chats, 'Integration', `${renamed.file}.jsonl`));
    f.context.chatId = renamed.file;
    await f.controller.refresh();
    assert.equal(f.controller.state.snapshot.binding.file, renamed.file);
    assert.equal(f.controller.state.document.entries.length, 0, 'the new path initially has no independent memory document');
    await f.controller.event('CHAT_RENAMED', [{oldFileName: binding.file, newFileName: renamed.file, avatarId: binding.avatar}]);
    await f.controller.refresh();
    assert.equal(f.controller.state.document.entries[0].text, '改名前保留的人工记忆');
    assert.deepEqual(f.controller.state.document.binding, renamed);
    const retained = await f.api.read(binding);
    assert.deepEqual(retained.document.movedTo, renamed);
    assert.equal(retained.document.entries[0].text, '改名前保留的人工记忆');
    assert.equal(retained.sourceAvailable, false);
});

test('leaving the loaded single chat for a group or home page clears its visible memory state', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('manual', {text: '不能残留在首页或群聊中的角色资料'});
    for (const destination of ['group', 'home']) {
        f.context.groupId = null; f.context.characterId = 0;
        await f.controller.refresh();
        assert.equal(f.controller.state.document.entries.length, 1);
        if (destination === 'group') f.context.groupId = 'synthetic_group';
        else f.context.characterId = undefined;
        await f.controller.refresh();
        assert.equal(f.controller.state.snapshot, null);
        assert.equal(f.controller.state.document, null);
        assert.ok(f.controller.state.defaults, 'homepage retains only account defaults, never a previous chat document');
        assert.equal(f.controller.state.lastUsed, null);
        assert.equal(f.controller.state.sourceAvailable, false);
        assert.equal(f.prompts.get(MEMORY_PROMPT_KEY), '');
    }
    assert.equal((await f.api.read(binding)).document.entries.length, 1, 'navigation never deletes saved memories');
});

test('latest-request diagnostics require the complete final memory payload and retain an immutable used snapshot', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    await f.inject();
    assert.equal(f.controller.state.lastUsed.entries.length, 1);
    const second = await f.inject({finish: false});
    assert.equal(f.controller.state.lastUsed, null, 'new foreground generation clears the preceding request record');
    const unsupported = {messages: [{role: 'user', content: '最终请求不包含忆幕资料'}]};
    await f.controller.event('CHAT_COMPLETION_SETTINGS_READY', [unsupported]);
    assert.equal(f.controller.state.lastUsed, null);
    await f.controller.event('GENERATE_AFTER_DATA', [{prompt: '文本模式请求没有可验证边界'}]);
    assert.equal(f.controller.state.lastUsed, null, 'truncated or candidate-only content is not complete prompt proof');
    await f.controller.event('CHAT_COMPLETION_SETTINGS_READY', [second.payload]);
    assert.equal(f.controller.state.lastUsed, null, 'text-mode fallback expires the prepared session');
    await f.inject();
    const used = clone(f.controller.state.lastUsed);
    assert.equal(used.entries.length, 1);
    await f.controller.action('edit', {entryId: used.entries[0].id, text: '请求组装之后的新修订'});
    assert.equal(f.controller.state.document.entries[0].text, '请求组装之后的新修订');
    assert.deepEqual(f.controller.state.lastUsed, used, 'diagnostics keep the actual earlier request snapshot, not the latest edited row');
});

test('skip diagnostics record why a round fell back and clear on the next successful injection', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    await f.inject();
    assert.ok(f.controller.state.lastUsed, 'baseline injection applies');
    assert.equal(f.controller.state.lastSkip, null, 'a successful round carries no skip reason');
    // 最终请求带了不受支持的结构化字段 → applyPrepared 回退，必须记录原因且不写 lastUsed。
    const blocked = await f.inject({transform: payload => { payload.response_format = {type: 'json_object'}; }});
    assert.equal(f.controller.state.lastUsed, null, 'blocked round injects nothing');
    assert.ok(f.controller.state.lastSkip, 'blocked round records a diagnostic reason');
    assert.equal(f.controller.state.lastSkip.reason, 'unsupported-tools-or-schema');
    assert.ok(blocked.prompt === '' || !blocked.prompt.includes('<yimu_memory>'), 'blocked round leaves ST original context');
    // 下一轮正常注入应清掉上一轮的回退原因。
    await f.inject();
    assert.ok(f.controller.state.lastUsed, 'recovery round injects again');
    assert.equal(f.controller.state.lastSkip, null, 'a later success clears the stale skip reason');
});

test('a round whose source replacement cannot be prepared still carries memory through the 保底 slot', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    await f.inject();
    assert.ok(f.controller.state.lastUsed, 'baseline round injects inline');
    const round = async type => {
        await f.controller.event('GENERATION_STARTED', [type, {}, false]);
        const coreChat = clone(f.context.chat).filter(message => !message.is_system).map((message, index) => ({...message, index}));
        await f.controller.intercept(coreChat, 65536, () => {}, type);
        return f.prompts.get(MEMORY_PROMPT_KEY) || '';
    };
    // 续写：不做原文替换，但记忆仍附在请求里，并如实记下原因。
    assert.ok((await round('continue')).includes('<yimu_memory>'), 'a continue round still carries the memory block');
    assert.equal(f.controller.state.lastSkip.reason, 'unsupported-generation');
    assert.equal(f.controller.state.lastSkip.offered, true);
    // 后台静默生成不附加记忆。
    assert.equal(await round('quiet'), '', 'a quiet generation gets no memory');
    assert.equal(f.controller.state.lastSkip.offered, false);
    await f.controller.event('GENERATION_ENDED', []);
    await f.inject();
    assert.ok(f.controller.state.lastUsed, 'the next normal round injects inline again');
});

test('the refresh queued by the just-sent user message runs before the round is prepared, not after it', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]);
    await f.controller.event('MESSAGE_SENT', [f.context.chat.length - 1]);
    const coreChat = clone(f.context.chat).filter(message => !message.is_system).map((message, index) => ({...message, index}));
    await f.controller.intercept(coreChat, 65536, () => {}, 'normal');
    assert.ok((f.prompts.get(MEMORY_PROMPT_KEY) || '').includes('<yimu_memory>'), 'the round is prepared on the refreshed state');
    // 等过原先的延迟：不应再有一次迟到的刷新把本轮准备好的记忆清掉。
    await new Promise(resolve => setTimeout(resolve, 160));
    const payload = {type: 'normal', model: 'fixture-model', chat_completion_source: 'custom', max_tokens: 1024,
        messages: [{role: 'system', content: '合成角色设定'}, ...coreChat.map(message => ({role: message.is_user ? 'user' : 'assistant', content: message.mes}))]};
    await f.controller.event('CHAT_COMPLETION_SETTINGS_READY', [payload]);
    assert.ok(f.controller.state.lastUsed, 'the inline rewrite still applies');
    assert.ok(payload.messages.some(message => message.content.includes('<yimu_memory>')));
});

test('保底 injection slot still delivers memory when the surgical rewrite cannot run', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    // A normal round primes the persistent slot and does the surgical inline rewrite.
    await f.inject();
    assert.ok(f.controller.state.lastUsed, 'baseline round injects inline');
    // Now the final request blocks the surgical rewrite (structured output field).
    const blocked = await f.inject({transform: payload => { payload.response_format = {type: 'json_object'}; }});
    assert.equal(f.controller.state.lastUsed, null, 'blocked round cannot do the inline source replacement');
    assert.ok(f.controller.state.lastSkip, 'blocked round records a diagnostic reason');
    assert.equal(f.controller.state.lastSkip.reason, 'unsupported-tools-or-schema');
    // 保底: memory was written to the persistent injection slot during intercept, so ST
    // bakes it into this very request — the diagnostic marks it offered and the UI says
    // memory still reached the model instead of a full revert. The surgical path did not run,
    // so no old floor is hidden — exactly the "附加记忆、未隐藏旧楼" state.
    assert.equal(f.controller.state.lastSkip.offered, true, 'blocked round still offered the 保底 memory');
    const slot = f.prompts.get(MEMORY_PROMPT_KEY);
    assert.ok(slot && slot.includes('<yimu_memory>'), 'the 保底 slot carries the memory block for this round');
    // The fixture builds its payload directly (no ST assembly), so its own payload is left
    // untouched; the slot is the contract ST would bake. A recovery round clears the skip.
    assert.ok(blocked.prompt === '' || !blocked.prompt.includes('<yimu_memory>'));
    await f.inject();
    assert.ok(f.controller.state.lastUsed, 'recovery round injects inline again');
    assert.equal(f.controller.state.lastSkip, null, 'a later success clears the stale skip reason');
});

test('the 保底 slot is primed every eligible round, so a late fallback always has memory to deliver', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    // Even on a fully successful round the slot is primed during intercept (ST bakes it,
    // the success path then strips the baked copy and inserts the authoritative inline block).
    // Priming unconditionally is what guarantees a late capability fallback still delivers memory.
    await f.inject();
    const primed = f.prompts.get(MEMORY_PROMPT_KEY);
    assert.ok(primed && primed.includes('<yimu_memory>'), 'intercept primes the 保底 slot for the round');
    assert.ok(f.controller.state.lastUsed, 'the success path still did the inline rewrite');
    assert.equal(f.controller.state.lastSkip, null);
});

test('insufficient final-request capacity leaves every original message and latest-use diagnostics untouched', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    f.context.chatCompletionSettings.openai_max_context = 1100;
    const result = await f.inject();
    assert.deepEqual(result.payload, result.originalPayload);
    assert.equal(result.prompt, '');
    assert.equal(f.controller.state.lastUsed, null);
    assert.deepEqual(f.context.chat, messages);
});

test('disabling after interception expires the prepared final payload without removing source text', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    const result = await f.inject({finish: false});
    await f.controller.action('enable', {enabled: false});
    await f.controller.event('CHAT_COMPLETION_SETTINGS_READY', [result.payload]);
    assert.deepEqual(result.payload, result.originalPayload);
    assert.equal(f.controller.state.lastUsed, null);
});

test('fine summaries become a durable stage and the next actual request substitutes it only for covered old floors', async t => {
    const f = await fixture(t);
    f.model(async () => JSON.stringify({slices: [
        // 细切片的用词不与最近几层正文相交：正文没问到阶段里的细节，所以用阶段（细节顶替自 2026-11-24 起始终生效，不再有开关可关）。
        {start: 1, end: 2, text: '前两层里的初次相遇。' + '甲'.repeat(1200)},
        {start: 3, end: 4, text: '后两层形成了尚未履行的约定。' + '乙'.repeat(1200)},
    ]}));
    await f.enable(); await f.flush();
    f.model(async () => JSON.stringify({text: '相遇之后形成了尚未履行的约定。'}));
    await f.controller.action('stage', {start: 1, end: 4}); await f.flush();
    const saved = (await f.api.read(binding)).document;
    assert.equal(saved.entries.filter(entry => entry.kind === 'summary').length, 2);
    const stage = saved.entries.find(entry => entry.kind === 'stage');
    assert.ok(stage);
    const result = await f.inject();
    assert.ok(result.prompt.includes(stage.text));
    assert.ok(!result.prompt.includes(saved.entries[0].text));
    assert.deepEqual(f.controller.state.lastUsed.entries.map(entry => entry.id), [stage.id]);
    assert.deepEqual(f.controller.state.lastUsed.removedFloors, [1, 2, 3, 4]);
    assert.deepEqual(result.payload.messages.filter(message => message.role !== 'system').map(message => message.content), messages.slice(4).map(message => message.mes));
    assert.deepEqual(f.context.chat, messages, 'original ST chat is never replaced or mutated');
});

async function manualReady(f) {
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true});
    await f.flush();
}
async function manualRange(f, start, end, expectedRange = {start, end}, batchFloors) {
    await f.controller.action('summarizeRange', {range: {start, end}, expectedRange, ...(batchFloors ? {batchFloors} : {})});
    await f.flush();
}

test('manual-only range works without enabling automatic work and stored memory still joins the next request', async t => {
    const f = await fixture(t); await manualReady(f);
    assert.equal(f.generated(), 0);
    assert.equal(f.controller.state.document.autoSummary, false);
    await manualRange(f, 1, 2);
    const saved = (await f.api.read(binding)).document;
    assert.equal(f.generated(), 1); assert.equal(saved.autoSummary, false); assert.equal(saved.enabled, true);
    assert.deepEqual(saved.entries.map(e => [e.source.start, e.source.end]), [[1, 2]]);
    assert.equal(saved.initialRange, null, 'manual work does not silently choose initial history');
    const result = await f.inject();
    assert.ok(result.prompt.includes(saved.entries[0].text));
    assert.deepEqual(f.controller.state.lastUsed.removedFloors, [1, 2]);
    assert.deepEqual(result.payload.messages.filter(message => message.role !== 'system').map(message => message.content), messages.slice(2).map(message => message.mes));
    await f.controller.start(); assert.equal(f.generated(), 1, 'background work stays off');
});

test('master-off rejects manual/auto/history model jobs instead of silently turning memory on', async t => {
    const f = await fixture(t); await f.controller.refresh();
    for (const [action, payload] of [
        ['autoSummary', {value: true}], ['summarizeRange', {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}}],
        ['history', {range: {start: 1, end: 7, total: 7}}], ['summarize', {}],
    ]) await assert.rejects(f.controller.action(action, payload), /先启用/);
    await f.flush(); assert.equal(f.generated(), 0); assert.equal(f.controller.state.document.enabled, false);
});

test('history confirmation fills only selected old floors with auto off and cancellation stays dismissed after reload', async t => {
    const f = await fixture(t); await manualReady(f);
    await f.controller.action('history', {range: {start: 1, end: 6, total: 7}}); await f.flush();
    assert.equal(f.generated(), 1); assert.equal(f.controller.state.document.autoSummary, false);
    assert.deepEqual(f.controller.state.document.entries.map(e => [e.source.start, e.source.end]), [[1, 4]], 'the three newest originals remain untouched');
    const partial = await fixture(t); await manualReady(partial);
    await partial.controller.action('history', {range: {start: 1, end: 3, total: 7}}); await partial.flush();
    assert.deepEqual(partial.controller.state.document.entries.map(e => [e.source.start, e.source.end]), [[1, 3]], 'only the selected old floors are filled');
    const other = await fixture(t); await manualReady(other);
    await other.controller.action('history', {range: {start: 1, end: 0, total: 7}}); await other.flush();
    await other.controller.refresh();
    assert.deepEqual(other.controller.state.document.initialRange, {start: 1, end: 0, total: 7});
    assert.equal(other.generated(), 0);
    await manualRange(other, 1, 2); assert.equal(other.generated(), 1, 'cancelled initial history remains available through explicit manual work');
});

test('history containing only recent originals finishes with a factual state rather than a permanent pending label', async t => {
    const f = await fixture(t); f.context.chat = clone(messages.slice(0, 3));
    await f.writeChat(f.context.chat); await manualReady(f);
    await f.controller.action('history', {range: {start: 1, end: 3, total: 3}}); await f.flush();
    assert.equal(f.generated(), 0); assert.equal(f.controller.state.document.entries.length, 0);
    assert.equal(f.controller.state.status, '所选楼层保留为近期原文，暂不整理');
});

test('hidden original floors are summarized without unhiding them and only actual visible prompt rows are removed', async t => {
    const f = await fixture(t); f.context.chat[0].is_system = true;
    await f.writeChat(f.context.chat); await manualReady(f);
    const original = clone(f.context.chat);
    await manualRange(f, 1, 2);
    assert.equal(f.generated(), 1); assert.equal(f.controller.state.document.entries.length, 1);
    assert.deepEqual(f.context.chat, original);
    const result = await f.inject();
    assert.ok(result.prompt.includes(f.controller.state.document.entries[0].text));
    assert.deepEqual(f.controller.state.lastUsed.removedFloors, [2]);
    assert.deepEqual(result.payload.messages.filter(message => message.role !== 'system').map(message => message.content), messages.slice(2).map(message => message.mes));
});

test('re-summarizing floors that Yimu itself has natively hidden works: hiding never invalidates the slices or blocks the next batch', async t => {
    const f = await fixture(t, {nativeHide: true}); await manualReady(f);
    await manualRange(f, 1, 2);
    // 保留 5 层、共 7 层：总结完成后 1–2 层被原生隐藏并落盘。
    assert.deepEqual(f.context.chat.map(message => Boolean(message.is_system)), [true, true, false, false, false, false, false]);
    await f.controller.refresh(); await f.flush();
    const kept = f.controller.state.document.entries.filter(entry => entry.status !== 'deleted');
    assert.equal(kept.length, 1); assert.equal(kept[0].status, 'active', '隐藏之后切片来源仍然成立，不被判失效');
    assert.deepEqual(f.controller.state.invalidSourceIds, []);
    // 用户的原始情形：对已总结（且已被隐藏）的范围再手动总结一次，不应被「记忆已变化」拦下。
    const before = f.generated();
    await manualRange(f, 1, 2);
    assert.equal(f.controller.state.error, '');
    assert.equal(f.generated(), before + 1);
    const active = f.controller.state.document.entries.filter(entry => entry.status === 'active');
    assert.equal(active.length, 1); assert.deepEqual([active[0].source.start, active[0].source.end], [1, 2]);
    assert.notEqual(active[0].id, kept[0].id, '旧切片被新切片替换');
    // 多批连续：第二批开始时第一批的楼层刚被隐藏，同样不受影响。
    await manualRange(f, 1, 2, {start: 1, end: 2}, 1);
    assert.equal(f.controller.state.error, '');
    assert.equal(f.generated(), before + 2, '已有的 1–2 层切片不会被截成两半：每批 1 层也整条重做，一次请求');
});

test('one manual batch that returns several slices replaces every old one-floor slice in the batch (the user-reported failure)', async t => {
    const f = await fixture(t); await manualReady(f);
    // 先造出「一层一片」的旧记忆：1–5 层各一条。
    await manualRange(f, 1, 5, {start: 1, end: 5}, 1);
    assert.equal(f.controller.state.document.entries.filter(entry => entry.status === 'active').length, 5);
    // 再对 1–5 层整批重做，模型按场景切成两片（1–3、4–5）——正常且应当成功的情形。
    f.model(async prompt => {
        const m = prompt.match(/完整覆盖第(\d+)至(\d+)层/); assert.deepEqual([m[1], m[2]], ['1', '5']);
        return JSON.stringify({slices: [{start: 1, end: 3, text: '前三层合成一段经历，篇幅足够不被当作碎片。'.repeat(60)}, {start: 4, end: 5, text: '后两层是另一段经历，篇幅同样足够。'.repeat(60)}]});
    });
    const before = f.generated();
    await manualRange(f, 1, 5, {start: 1, end: 5}, 10);
    assert.equal(f.controller.state.error, '', '不应再报「此范围内的记忆已变化」');
    assert.equal(f.generated(), before + 1, '每批 10 层 → 五层只发一次请求');
    const entries = f.controller.state.document.entries;
    assert.deepEqual(entries.filter(entry => entry.status === 'active').map(entry => [entry.source.start, entry.source.end]).sort(), [[1, 3], [4, 5]]);
    assert.equal(entries.filter(entry => entry.replacedBy).length, 5, '五条旧切片全部留痕归档');
    // 归档留痕不挡以后的再次总结。
    await manualRange(f, 1, 5, {start: 1, end: 5}, 10);
    assert.equal(f.controller.state.error, '');
    assert.equal(f.controller.state.document.entries.filter(entry => entry.status === 'active').length, 2);
});

test('the generation path waits for one read only: no service probe before a reply, and nothing is sent to the tokenizer', async t => {
    const f = await fixture(t); await f.enable(); await f.flush();
    // 用户两次发言通常隔一分钟以上：「刚确认过服务就跳过探测」的窗口早已过期。
    const realNow = Date.now; Date.now = () => realNow() + 10 * 60 * 1000; t.after(() => { Date.now = realNow; });
    const counted = []; f.context.getTokenCountAsync = async text => { counted.push(text.length); return Math.ceil(text.length / 3); };
    f.seen.length = 0;
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]);
    const coreChat = clone(f.context.chat).filter(message => !message.is_system).map((message, index) => ({...message, index}));
    await f.controller.intercept(coreChat, 65536, () => {}, 'normal');
    assert.deepEqual(f.seen, ['/read'], '生成前只有一次读取，没有额外的服务探测');
    // 本轮请求发送统计已去掉（2026-12-01）：请求装配完与回复结束后都不再把整份请求送去分词。
    const chat = [{role: 'system', content: '合成设定'}, ...coreChat.map(message => ({role: message.is_user ? 'user' : 'assistant', content: message.mes}))];
    await f.controller.event('CHAT_COMPLETION_PROMPT_READY', [{chat, dryRun: false}]);
    await f.controller.event('GENERATION_ENDED', []);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(counted, []); assert.equal('requestSize' in f.controller.state, false);
});

test('every summary batch leaves one journal entry: what was sent, what came back, how long, why it failed', async t => {
    const f = await fixture(t); await manualReady(f);
    await manualRange(f, 1, 4, {start: 1, end: 4}, 2);
    const batches = f.journal.list().filter(item => item.kind === 'summary').reverse();
    assert.deepEqual(batches.map(item => [item.status, item.range.start, item.range.end, item.manual, item.batch]), [['success', 1, 2, true, '1/2'], ['success', 3, 4, true, '2/2']]);
    assert.match(batches[0].raw, /"slices"/, '模型原始返回留在日志里');
    assert.deepEqual(batches[0].slices.map(slice => [slice.start, slice.end]), [[1, 2]]);
    assert.ok(Number.isFinite(batches[0].durationMs));
    assert.equal(batches[0].chat, binding.file);
    assert.match(batches[0].request, /来源有效的上文锚点：[\s\S]*原文：/, '保留整理资料');
    assert.doesNotMatch(batches[0].request, /\[system\]|\[user\]|忆幕身份锚定/, '日志只展示整理输入');
    assert.ok(batches[0].requestTokens > 0 && batches[0].responseTokens > 0, '发送与返回各有 token 估算');
    // 生成不再进日志：日志只记整理。
    await f.inject(); await f.controller.event('GENERATION_ENDED', []);
    assert.ok(f.journal.list().every(item => ['summary', 'stage'].includes(item.kind)));
    // 失败的一批：记下原因，状态是失败而不是一直「进行中」。
    f.model(async () => { throw new Error('合成模型故障'); });
    await manualRange(f, 5, 5);
    const failed = f.journal.list().find(item => item.kind === 'summary' && item.status === 'error');
    assert.ok(failed, '失败的批次有记录'); assert.match(failed.error, /合成模型故障/); assert.deepEqual([failed.range.start, failed.range.end], [5, 5]);
    assert.ok(!f.journal.list().some(item => item.status === 'loading'), '没有任何条目停在进行中');
    assert.ok(!JSON.stringify(f.journal.list()).includes('synthetic-only'), '日志不含请求头里的凭据');
});

test('following ST\'s chat completion connection, Yimu sends its own two messages and the journal separates visible input from the system message and reports usage', async t => {
    const f = await fixture(t, {hostChat: true}); await manualReady(f);
    await manualRange(f, 1, 2);
    assert.equal(f.generated(), 0, '不走 generateRaw（它会触发 ST 的全局提示词与请求参数钩子）');
    assert.equal(f.hostRequests.length, 1);
    const [sent] = f.hostRequests;
    assert.deepEqual(sent.messages.map(message => message.role), ['system', 'user'], '工厂自带的消息不发');
    assert.equal(sent.stream, false); assert.equal(sent.max_tokens, 1024, '长度、采样照 ST 的设置');
    const [entry] = f.journal.list().filter(item => item.kind === 'summary');
    assert.equal(entry.status, 'success');
    assert.match(sent.messages[0].content, /^【忆幕身份锚定】/);
    assert.match(sent.messages[1].content, /输出一个JSON对象/);
    assert.doesNotMatch(entry.request, /输出一个JSON对象|完整覆盖第1至2层/);
    assert.equal(entry.request.split('原文：').at(-1), sent.messages[1].content.split('原文：').at(-1));
    assert.equal(entry.reasoning, '合成思考');
    assert.deepEqual(entry.usage, {input: 321, output: 54, reasoning: 12});
    assert.equal(f.controller.state.document.entries.filter(item => item.status === 'active').length, 1);
});

test('clearing the current chat empties Yimu\'s memory, keeps the chat text, and gives back the floors Yimu had hidden', async t => {
    const f = await fixture(t, {nativeHide: true}); await manualReady(f);
    await manualRange(f, 1, 2);
    assert.deepEqual(f.context.chat.map(message => Boolean(message.is_system)).slice(0, 3), [true, true, false]);
    const original = f.context.chat.map(message => message.mes);
    await f.controller.action('purge', {scope: 'all'}); await f.flush();
    assert.deepEqual(f.controller.state.document.entries, []);
    assert.equal(f.controller.state.document.enabled, true, '清空不等于停用');
    assert.ok(f.context.chat.every(message => !message.is_system), '忆幕藏起的楼层全部还原');
    assert.ok(f.context.chat.every(message => message.extra?.yimu_hidden !== true));
    assert.deepEqual(f.context.chat.map(message => message.mes), original, '聊天原文一字未动');
    assert.equal((await f.api.read(binding)).document.entries.length, 0, '服务端也已清空');
    // 清完可以直接重新总结。
    await manualRange(f, 1, 2);
    assert.equal(f.controller.state.document.entries.filter(entry => entry.status === 'active').length, 1);
    await assert.rejects(f.controller.action('purge', {scope: 'floors'}), /清理范围无效/);
});

test('the account file list comes through the controller, and the open chat cannot be deleted from that list', async t => {
    const f = await fixture(t); await manualReady(f); await manualRange(f, 1, 2);
    await f.controller.action('manageList', {});
    const items = f.controller.state.manage.items;
    assert.equal(items.length, 1); assert.equal(items[0].binding.file, binding.file); assert.equal(items[0].slices, 1); assert.equal(items[0].sourceExists, true);
    await assert.rejects(f.controller.action('manageDelete', {items}), /当前打开的聊天请用上方的清理/);
    assert.equal((await f.api.read(binding)).document.entries.length, 1, '没有被删');
    // 清本机记录：上一轮注入记录没了，服务端的记忆不动。
    await f.inject(); await f.controller.event('GENERATION_ENDED', []);
    assert.ok(f.controller.state.lastUsed);
    await f.controller.action('clearLocal', {});
    assert.equal(f.controller.state.lastUsed, null);
    assert.equal((await f.api.read(binding)).document.entries.length, 1);
});

test('manual partial overlap requires visible expanded bounds, replaces whole automatic slices and preserves outside memory', async t => {
    const f = await fixture(t); await manualReady(f);
    await manualRange(f, 1, 3); await manualRange(f, 4, 5); await manualRange(f, 6, 7);
    const before = clone(f.controller.state.document.entries), count = f.generated();
    await assert.rejects(f.controller.action('summarizeRange', {range: {start: 2, end: 4}, expectedRange: {start: 2, end: 4}}), /0—4/);
    assert.equal(f.generated(), count);
    f.model(async prompt => {
        const m = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        return JSON.stringify({slices: [{start: Number(m[1]), end: Number(m[2]), text: '明确重整后的完整切片。'}]});
    });
    await manualRange(f, 2, 4, {start: 1, end: 5});
    const after = f.controller.state.document.entries;
    // 一次请求重做 1–5 整段；这一范围内的两条自动切片被替换，范围外的 6—7 原样保留。
    assert.equal(f.generated(), count + 1);
    const active = after.filter(e => e.status === 'active' && e.source.start <= 5 && e.source.end >= 1);
    assert.equal(active.length, 1);
    assert.deepEqual([active[0].source.start, active[0].source.end], [1, 5]);
    assert.equal(active[0].text, '明确重整后的完整切片。');
    assert.equal(after.filter(e => e.status === 'deleted' && e.replacedBy).length, 2);
    assert.deepEqual(after.find(e => e.id === before[2].id), before[2], '范围外的记忆一字未动');
});

test('manual overwrite keeps hand revisions as the active version and stores the generated result for a choice', async t => {
    const f = await fixture(t); await manualReady(f); await manualRange(f, 1, 2);
    const entry = f.controller.state.document.entries[0];
    await f.controller.action('edit', {entryId: entry.id, text: '用户修订：两人仍有隔阂，并未和解。'});
    await manualRange(f, 1, 2);
    const saved = f.controller.state.document.entries[0];
    assert.equal(saved.text, '用户修订：两人仍有隔阂，并未和解。');
    assert.equal(saved.edited, true); assert.ok(saved.candidate?.text); assert.equal(saved.status, 'active');
});

test('manual range respects deletion/exclusion choices rather than resurrecting them', async t => {
    const f = await fixture(t); await manualReady(f); await manualRange(f, 1, 2);
    const entry = f.controller.state.document.entries[0], before = f.generated();
    await f.controller.action('entry', {entryId: entry.id, action: 'delete'});
    await assert.rejects(f.controller.action('summarizeRange', {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}}), /已删除/);
    await f.flush(); assert.equal(f.generated(), before); assert.equal(f.controller.state.document.entries[0].status, 'deleted');
});

test('failed manual re-summary retries three times, then leaves the existing slice intact', async t => {
    const f = await fixture(t); await manualReady(f); await manualRange(f, 1, 2);
    const before = clone(f.controller.state.document.entries);
    f.model(async () => { throw new Error('synthetic model failure'); });
    await manualRange(f, 1, 2);
    assert.deepEqual(f.controller.state.document.entries, before);
    assert.match(f.controller.state.error, /synthetic model failure/);
    assert.equal(f.generated(), 5, 'the initial attempt plus three retries follows the bounded retry policy');
    assert.match(f.notices.find(item => item.tone === 'warning')?.message || '', /本次切片总结失败，发起重试：synthetic model failure/);
    assert.equal(f.notices.at(-1).tone, 'error');
    assert.match(f.notices.at(-1).message, /本次总结重试3次均失败：synthetic model failure/);
    const count = f.generated(); await f.controller.start(); assert.equal(f.generated(), count);
});

test('a transient summary failure retries in the background and reports the saved range once', async t => {
    const f = await fixture(t); let attempts = 0;
    f.model(async () => {
        attempts += 1;
        if (attempts <= 3) throw new Error('临时服务故障');
        return JSON.stringify({slices: [{start: 1, end: 4, text: '重试后保存的合成经历。'}]});
    });
    await f.enable(); await f.flush();
    assert.equal(attempts, 4);
    assert.equal((await f.api.read(binding)).document.entries.length, 1);
    assert.equal(f.notices.filter(item => item.tone === 'success' && /已存至记忆/.test(item.message)).length, 1);
    assert.match(f.notices.at(-1).message, /本次总结已存至记忆，总结范围：0–3/);
});

test('ST prompt-only regexes do not change Yimu summary sources or floor replacement', async t => {
    const f = await fixture(t), seen = [];
    f.context.chat = f.context.chat.map((message, i) => ({...message, mes: `完整正文${i + 1}。${message.mes}<摘要>楼层${i + 1}摘要</摘要>`}));
    await f.writeChat(f.context.chat);
    f.model(async prompt => {
        seen.push(prompt); const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: '正则隔离下保存的合成经历。'}]});
    });
    await f.enable(); await f.flush();
    assert.ok(seen.length >= 1); assert.ok(seen[0].includes('完整正文1。'), 'summary reads the raw floor, not the regexed prompt text');
    const coverage = summaryCoverage(f.controller.state.document, f.context.chat, effectiveSettings(f.controller.state.document, f.controller.state.defaults));
    // The user's preset: /[\s\S]*?<摘要>([\s\S]*?)<\/摘要>[\s\S]*/ -> $1, promptOnly, minDepth 4.
    const regex = /[\s\S]*?<摘要>([\s\S]*?)<\/摘要>[\s\S]*/gm, total = f.context.chat.length;
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]);
    const coreChat = clone(f.context.chat).map((message, index) => ({...message, index,
        mes: total - 1 - index >= 4 ? message.mes.replace(regex, '$1') : message.mes}));
    await f.controller.intercept(coreChat, 65536, () => {}, 'normal');
    const payload = {type: 'normal', model: 'fixture-model', chat_completion_source: 'custom', max_tokens: 1024,
        messages: [{role: 'system', content: '合成角色设定'}, ...coreChat.map(message => ({role: message.is_user ? 'user' : 'assistant', content: message.mes}))]};
    await f.controller.event('GENERATE_AFTER_DATA', [{prompt: payload.messages}, false]);
    await f.controller.event('CHAT_COMPLETION_SETTINGS_READY', [payload]);
    const covered = f.controller.state.document.entries.flatMap(entry => Array.from({length: entry.source.end - entry.source.start + 1}, (_, i) => entry.source.start + i));
    assert.deepEqual(f.controller.state.lastUsed.removedFloors, covered);
    assert.ok(payload.messages.some(message => message.content.includes('<yimu_memory>')));
    assert.ok(!payload.messages.some(message => message.content === '楼层1摘要'), 'summarized regexed floors are replaced, not duplicated');
    assert.equal(coverage.organizedFloors, covered.length);
});

test('a failed automatic round waits for a new floor, then resumes automatic summary', async t => {
    const f = await fixture(t); let failing = true, attempts = 0;
    f.model(async prompt => {
        attempts += 1;
        if (failing) throw new Error('合成持续故障');
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: '恢复后的合成经历。'}]});
    });
    await f.enable(); await f.flush();
    const afterFailure = attempts; assert.ok(afterFailure > 0); assert.match(f.controller.state.error, /合成持续故障/);
    await f.controller.event('GENERATION_ENDED'); await f.flush();
    assert.equal(attempts, afterFailure, 'same floor count does not loop on a failed automatic round');
    failing = false;
    f.context.chat.push({name: '角色', is_user: false, mes: '新的楼层推进了剧情。', send_date: 'after-failure'});
    await f.writeChat(f.context.chat);
    await f.controller.event('GENERATION_ENDED'); await f.flush();
    assert.ok(attempts > afterFailure, 'a new floor re-arms automatic summary after a failure');
    assert.ok((await f.api.read(binding)).document.entries.length >= 1);
});

test('manual range batches continuously until complete without using or removing recent originals early', async t => {
    const f = await fixture(t);
    f.context.chat = f.context.chat.map((message, i) => ({...message, mes: `第${i + 1}层` + '原文'.repeat(140)}));
    await f.writeChat(f.context.chat); await manualReady(f);
    // Batches follow the manual card's floor count; the automatic trigger plays no part.
    await f.controller.action('settings', {values: {trigger: 1000000}}); await f.flush();
    await manualRange(f, 1, 7, undefined, 1);
    assert.equal(f.generated(), 7);
    assert.deepEqual(f.controller.state.document.entries.map(e => [e.source.start, e.source.end]), Array.from({length: 7}, (_, i) => [i + 1, i + 1]));
    const result = await f.inject();
    // 保留 3 层：第 5–7 层虽然也已总结，原文照旧留在请求里，它们的切片这一轮不注入。
    // 保留区之外有第 1–4 层四条切片；与近期正文无关时只带最近的两条作背景（第 3、4 层），所以替换的是这两层。
    assert.deepEqual(f.controller.state.lastUsed.removedFloors, [3, 4]);
    assert.deepEqual(f.controller.state.lastUsed.entries.map(entry => entry.source.start), [3, 4]);
    assert.deepEqual(result.payload.messages.slice(-3).map(message => message.content), f.context.chat.slice(-3).map(message => message.mes));
});

test('manual summary shows batch progress, pauses after the current batch and keeps saved batches', async t => {
    const f = await fixture(t); await manualReady(f);
    const firstStarted = deferredValue(), release = deferredValue(); let calls = 0;
    f.model(async prompt => {
        calls += 1;
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        if (calls === 1) { firstStarted.resolve(); await release.promise; }
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: `合成经历第${match[1]}至${match[2]}层。`}]});
    });
    await f.controller.action('summarizeRange', {range: {start: 1, end: 6}, expectedRange: {start: 1, end: 6}, batchFloors: 2});
    const job = f.flush();
    await firstStarted.promise;
    assert.deepEqual(f.controller.state.manualJob, {done: 0, total: 3, pausing: false});
    assert.match(f.controller.state.status, /第 1／3 批/);
    assert.equal(await f.controller.action('pauseManual', {}), true);
    assert.equal(f.controller.state.manualJob.pausing, true);
    assert.equal(await f.controller.action('pauseManual', {}), false, 'a second pause request is a no-op');
    release.resolve(); await job;
    const saved = (await f.api.read(binding)).document;
    assert.deepEqual(saved.entries.map(entry => [entry.source.start, entry.source.end]), [[1, 2]], 'the running batch finishes and is saved');
    assert.equal(calls, 1); assert.equal(f.controller.state.manualJob, null); assert.equal(f.controller.state.failedWork, null);
    assert.match(f.controller.state.status, /已暂停：完成 1／3 批；剩余第 2—5 层/);
    // Continuing is an ordinary manual run over the remaining floors.
    await manualRange(f, 3, 6, undefined, 2);
    assert.deepEqual((await f.api.read(binding)).document.entries.map(entry => [entry.source.start, entry.source.end]), [[1, 2], [3, 4], [5, 6]]);
    assert.equal(f.controller.state.status, '本轮整理已完成');
    assert.equal(await f.controller.action('pauseManual', {}), false, 'nothing to pause once idle');
});

test('a failed manual batch retries with the same floors per batch', async t => {
    const f = await fixture(t); await manualReady(f); let failing = true;
    f.model(async prompt => {
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        if (failing && Number(match[1]) === 3) throw new Error('合成批次故障');
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: `合成经历第${match[1]}至${match[2]}层。`}]});
    });
    await manualRange(f, 1, 6, undefined, 2);
    assert.deepEqual(f.controller.state.failedWork.range, {start: 3, end: 4});
    assert.equal(f.controller.state.failedWork.batchFloors, 2);
    failing = false;
    await f.controller.action('retry'); await f.flush();
    assert.deepEqual((await f.api.read(binding)).document.entries.map(entry => [entry.source.start, entry.source.end]), [[1, 2], [3, 4]]);
});

test('stopping a redo preserves the chat switch and original slice, discards late output and requires an explicit new attempt', async t => {
    const f = await fixture(t); await f.enable(); await f.flush();
    const entry = clone(f.controller.state.document.entries[0]);
    const answer = deferredValue(), started = deferredValue();
    f.model(async () => { started.resolve(); return answer.promise; });
    await f.controller.action('redo', {entryId: entry.id});
    const running = f.tasks.shift()(); await started.promise;
    assert.equal(f.controller.state.activeEntryId, entry.id); assert.equal(f.controller.state.busy, true);
    assert.equal(await f.controller.action('stop', {entryId: entry.id}), true);
    assert.equal(f.controller.state.busy, false); assert.equal(f.controller.state.document.enabled, true);
    assert.equal(f.controller.state.document.autoSummary, true); assert.equal(f.controller.state.failedWork, null);
    answer.resolve(JSON.stringify({slices: [{start: 1, end: 4, text: '停止后返回的结果不能保存'}]}));
    await running; await f.flush(); await f.controller.start(); await f.controller.startStage();
    assert.deepEqual((await f.api.read(binding)).document.entries[0], entry);
    assert.equal(f.generated(), 2, 'no background restart or retry after stop');
    assert.equal(f.controller.state.error, '');
    f.model(async () => JSON.stringify({slices: [{start: 1, end: 4, text: '用户再次明确开始的新版'}]}));
    await f.controller.action('redo', {entryId: entry.id}); await f.flush();
    assert.equal(f.generated(), 3); assert.equal(f.controller.state.document.entries[0].text, '用户再次明确开始的新版');
});

test('a threshold needing multiple admitted batches keeps its frozen range despite new arriving floors', async t => {
    const f = await fixture(t);
    // 自动总结的起点定在第 8 层（相当于在「超出 80 层」的提示里选了否），之前的 7 层不自动整理。
    // 共 13 层：最新 3 层是重 roll 保护，第 8–10 层够得着；起点之后只有 6 层、不到触发楼层数（7），走 token 口径：
    // 第 8、9 两层累计到 600 即触发，这一轮的终点冻结在第 9 层。
    f.context.chat.push(...Array.from({length: 6}, (_, index) => ({name: '角色', mes: '文'.repeat(300), send_date: `later-${index}`})));
    await f.writeChat(f.context.chat); await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 8, end: 13, total: 13}});
    await f.controller.action('autoSummary', {value: true});
    await f.controller.action('settings', {values: {recent: 1, trigger: 600}});
    const settings = effectiveSettings(f.controller.state.document, f.controller.state.defaults);
    const contextTokens = summaryRequestBudget(summaryPrompt(f.context.chat, {start: 8, end: 8}, settings)) + 356;
    f.host.summaryConnection = () => ({mode: 'external', contextTokens, maxTokens: 256});
    const seen = [], started = deferredValue(), release = deferredValue();
    f.host.generate = async prompt => {
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/), start = Number(match[1]), end = Number(match[2]);
        seen.push([start, end]); if (seen.length === 1) { started.resolve(); await release.promise; }
        return JSON.stringify({slices: [{start, end, text: '本批有据经历'}]});
    };
    const running = f.controller.start(); await started.promise;
    f.context.chat.push({name: '角色', mes: '新'.repeat(300), send_date: 'arrived-1'}, {name: '角色', mes: '新'.repeat(300), send_date: 'arrived-2'});
    await f.writeChat(f.context.chat); release.resolve(); await running;
    assert.deepEqual(seen, [[8, 8], [9, 9]]);
    assert.deepEqual(f.controller.state.document.entries.map(entry => [entry.source.start, entry.source.end]), [[8, 8], [9, 9]]);
});

test('homepage prompts use read-only defaults, confirm a lost write receipt and reject a stale concurrent save', async t => {
    const f = await fixture(t, {legacyDefaults: false}); f.context.characterId = undefined; await f.controller.refresh();
    assert.equal(f.controller.state.document, null); assert.equal(f.controller.state.defaults.revision, 0);
    assert.deepEqual(await fs.readdir(path.join(f.account, '.yimu')), [], 'opening the homepage creates no chat or settings file');
    const prompts = clone(f.controller.state.defaults.values.prompts); prompts.groups.summary[0].text += '\n合成的用户偏好。';
    f.faults.loseDefaultsReply = true;
    assert.equal(await f.controller.action('settings', {global: true, expectedRevision: 0, values: {prompts}}), true);
    assert.equal(f.controller.state.defaults.revision, 1); assert.equal(f.controller.state.error, '');
    assert.deepEqual(f.controller.state.defaults.values.prompts, prompts);
    await assert.rejects(f.controller.action('settings', {global: true, expectedRevision: 0, values: {trigger: 9999}}));
    assert.equal((await f.api.defaults()).defaults.values.trigger, 50000);
    assert.deepEqual((await fs.readdir(path.join(f.account, '.yimu'))).filter(file => file !== 'defaults.json'), []);
});

test('a late homepage save cannot clear a newly opened chat error or overwrite its visible defaults', async t => {
    const f = await fixture(t); f.context.characterId = undefined; await f.controller.refresh();
    const delayed = {started: deferredValue(), release: deferredValue()}; f.faults.delayDefaultsReply = delayed;
    const saving = f.controller.action('settings', {global: true, expectedRevision: 0, values: {trigger: 9999}});
    await delayed.started.promise; f.context.characterId = 0; await f.controller.refresh();
    await assert.rejects(f.controller.action('stage', {start: 1, end: 2}), /启用忆幕/);
    const error = f.controller.state.error, defaults = clone(f.controller.state.defaults);
    delayed.release.resolve(); await saving;
    assert.equal(f.controller.state.error, error); assert.deepEqual(f.controller.state.defaults, defaults);
});

test('a defaults GET started without a chat cannot downgrade the next chat defaults or continue its old save', async t => {
    const f = await fixture(t); f.context.characterId = undefined;
    const readDefaults = f.api.defaults, started = deferredValue(), release = deferredValue(); let posts = 0;
    f.api.defaults = async operation => {
        if (operation) posts++;
        const result = await readDefaults(operation);
        if (!operation) { started.resolve(); await release.promise; }
        return result;
    };
    const saving = f.controller.action('settings', {global: true, values: {trigger: 9999}});
    await started.promise;
    for (let revision = 0; revision < 7; revision++) await readDefaults({id: `remote_defaults_${revision}`, expectedRevision: revision, values: {trigger: 10000 + revision}});
    f.context.characterId = 0; await f.controller.refresh();
    assert.equal(f.controller.state.defaults.revision, 7);
    release.resolve(); await assert.rejects(saving, /页面已变化/);
    assert.equal(f.controller.state.defaults.revision, 7); assert.equal(f.controller.state.defaults.values.trigger, 10006);
    assert.equal(posts, 0);
});

for (const mode of ['automatic', 'manual']) test(`${mode} Chinese summary batches pass the real ST 16k host admission without any network call`, async t => {
    const f = await fixture(t);
    f.context.chat = Array.from({length: 18}, (_, index) => ({name: '合成角色', mes: `第${index + 1}层` + '文'.repeat(1000), send_date: `long-${index}`}));
    f.context.chatCompletionSettings.openai_max_context = 16384; f.context.chatCompletionSettings.openai_max_tokens = 2048;
    await f.writeChat(f.context.chat);
    const prompts = [];
    f.model(async prompt => {
        prompts.push(prompt); const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: '对应范围的合成经历'}]});
    });
    if (mode === 'automatic') { await f.enable(); await f.flush(); }
    else { await manualReady(f); await manualRange(f, 1, 18); }
    assert.ok(prompts.length > 1, 'normal Chinese histories must be split before host admission, not rejected wholesale');
    assert.ok(prompts.every(prompt => summaryRequestBudget(prompt) + 2048 <= 16384));
    assert.equal(f.controller.state.error, '');
    const covered = f.controller.state.document.entries.flatMap(entry => Array.from({length: entry.source.end - entry.source.start + 1}, (_, index) => entry.source.start + index));
    // 自动：18 层总结到「总层数 − 3」即第 15 层为止；手动：所选范围全部。
    assert.deepEqual(covered, Array.from({length: mode === 'automatic' ? 15 : 18}, (_, index) => index + 1));
});

test('automatic Chinese stages pass the real ST host budget while preserving the latest ten fine slices', async t => {
    const f = await fixture(t);
    f.context.chat = Array.from({length: 21}, (_, index) => ({name: '角色', mes: `合成原文${index + 1}`, send_date: `stage-${index}`}));
    f.context.chatCompletionSettings.openai_max_context = 8192; f.context.chatCompletionSettings.openai_max_tokens = 2048;
    await f.writeChat(f.context.chat); await f.enable();
    await f.controller.action('settings', {values: {stageAuto: true, stageBasis: 'tokens', stageThreshold: 1000}});
    const doc = f.controller.state.document, hashes = await fingerprintMessages(f.context.chat);
    for (let floor = 1; floor <= 16; floor++) await f.api.change(binding, {id: `stage_seed_${floor}`, type: 'append', expectedEpoch: doc.epoch,
        entry: {id: `stage_fine_${floor}`, kind: 'summary', text: '已'.repeat(1000), source: {start: floor, end: floor, hashes: [hashes[floor - 1]]}}});
    await f.controller.refresh(); const prompts = [];
    f.model(async prompt => { prompts.push(prompt); return JSON.stringify({text: '此范围的有据阶段经历'}); });
    await f.controller.startStage();
    assert.ok(prompts.length > 1); assert.ok(prompts.every(prompt => summaryRequestBudget(prompt) + 2048 <= 8192));
    assert.equal(f.controller.state.error, '');
    const refs = f.controller.state.document.entries.filter(entry => entry.kind === 'stage').flatMap(entry => entry.source.parents.map(ref => ref.id));
    assert.deepEqual(refs, Array.from({length: 6}, (_, index) => `stage_fine_${index + 1}`));
});

test('independent summary connection supplies its own safe context instead of inheriting a small ST window', async t => {
    const f = await fixture(t); await manualReady(f);
    const connection = {mode: 'external', profileId: '', model: 'synthetic-external', contextTokens: 32768, maxTokens: 2048, revision: 1};
    f.context.maxContext = 512;
    f.host.summaryConnection = () => connection;
    const calls = [];
    f.host.generate = async (prompt, options) => { calls.push(options); return JSON.stringify({slices: [{start: 1, end: 2, text: '独立连接范围验证。'}]}); };
    await manualRange(f, 1, 2);
    assert.equal(calls.length, 1); assert.deepEqual(calls[0].connection, connection);
    f.host.summaryConnection = () => ({...connection, contextTokens: 0});
    await assert.rejects(() => manualRange(f, 1, 2), /上下文/);
    assert.equal(calls.length, 1); assert.match(f.controller.state.error, /上下文/);
});

for (const queued of ['summarizeRange', 'summarize', 'history', 'redo', 'stage', 'autoSummary', 'enable', 'settings', 'refreshAuto', 'generationEnd']) {
    test(`queued ${queued} stays bound to the clicked chat and never starts in a newly opened chat`, async t => {
        const f = await fixture(t); await manualReady(f);
        await manualRange(f, 1, 1); await manualRange(f, 2, 2);
        const original = clone(f.controller.state.document), otherBinding = {...binding, file: 'Other-chat', integrity: 'other_chat_identity'};
        const otherMessages = [...clone(messages), ...clone(messages.slice(0, 6))];
        await f.writeChat(otherMessages, otherBinding.integrity, otherBinding.file);
        let other = (await f.api.change(otherBinding, {id: 'other_enable', type: 'enable', enabled: true, expectedRevision: 0,
            range: {start: 1, end: otherMessages.length, total: otherMessages.length}})).document;
        other = (await f.api.change(otherBinding, {id: 'other_auto', type: 'autoSummary', value: true, expectedRevision: other.configRevision})).document;
        for (const entry of original.entries) other = (await f.api.change(otherBinding, {id: `other_${entry.id}`, type: 'append', expectedEpoch: other.epoch,
            entry: {id: entry.id, kind: 'summary', text: entry.text, source: clone(entry.source)}})).document;
        const payloads = {
            summarizeRange: {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}}, summarize: {},
            history: {range: {start: 1, end: 7, total: 7}}, redo: {entryId: original.entries[0].id}, stage: {start: 1, end: 2},
            autoSummary: {value: true}, enable: {enabled: true}, settings: {values: {preference: '新的整理偏好'}},
        };
        const beforeCalls = f.generated();
        if (queued === 'refreshAuto') await f.controller.refresh({auto: true});
        else if (queued === 'generationEnd') await f.controller.event('GENERATION_ENDED');
        else await f.controller.action(queued, payloads[queued]);
        assert.ok(f.tasks.length, 'the action has actually queued work');
        f.context.chatId = otherBinding.file; f.context.chatMetadata.integrity = otherBinding.integrity; f.context.chat = otherMessages;
        await f.controller.refresh(); await f.flush();
        assert.equal(f.generated(), beforeCalls, 'neither the old job nor a replacement job may start after the chat switch');
        assert.deepEqual((await f.api.read(otherBinding)).document, other);
    });
}

test('queued manual work also checks the live host identity when no chat-change event or refresh has arrived yet', async t => {
    const f = await fixture(t); await manualReady(f);
    await f.controller.action('summarizeRange', {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}});
    f.context.chatId = 'not-yet-refreshed';
    await f.flush();
    assert.equal(f.generated(), 0); assert.equal((await f.api.read(binding)).document.entries.length, 0);
});

test('starting a new generation expires a queued manual task even when the chat identity stays the same', async t => {
    const f = await fixture(t); await manualReady(f);
    await f.controller.action('summarizeRange', {range: {start: 1, end: 2}, expectedRange: {start: 1, end: 2}});
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]); await f.controller.settled(); await f.flush();
    assert.equal(f.generated(), 0); assert.equal((await f.api.read(binding)).document.entries.length, 0);
});

test('an action awaiting a host snapshot cannot apply its old-chat settings to the next chat', async t => {
    const f = await fixture(t); await f.controller.refresh();
    const originalSnapshot = f.host.snapshot;
    let release, entered;
    const ready = new Promise(resolve => { entered = resolve; }), gate = new Promise(resolve => { release = resolve; });
    f.host.snapshot = async () => { f.host.snapshot = originalSnapshot; entered(); await gate; return originalSnapshot(); };
    const rejected = assert.rejects(f.controller.action('settings', { values: { recent: 3 }, expectedRevision: 0 }), /当前聊天已变化/);
    await ready;
    const other = { ...binding, file: 'Other-action-chat', integrity: 'other_action_identity' };
    await f.writeChat(messages, other.integrity, other.file);
    f.context.chatId = other.file; f.context.chatMetadata.integrity = other.integrity;
    await f.controller.refresh(); release(); await rejected;
    assert.deepEqual((await f.api.read(other)).document.settings, {});
    assert.deepEqual((await f.api.read(binding)).document.settings, {}); assert.equal(f.generated(), 0);
});

test('failed stage work retries the same stage rather than starting a new fine-summary model call', async t => {
    const f = await fixture(t); await manualReady(f);
    await manualRange(f, 1, 1); await manualRange(f, 2, 2);
    f.model(async () => { throw Error('合成阶段网络中断'); });
    await f.controller.action('stage', { start: 1, end: 2, expectedRange: { start: 1, end: 2 } }); await f.flush();
    assert.equal(f.controller.state.failedWork.kind, 'stage');
    const before = f.generated();
    f.model(async prompt => { assert.match(prompt, /阶段摘要/); assert.doesNotMatch(prompt, /完整覆盖第/); return JSON.stringify({text:'阶段已整理。'}); });
    await f.controller.action('retry'); await f.flush();
    assert.equal(f.generated(), before + 1); assert.equal(f.controller.state.error, ''); assert.equal(f.controller.state.failedWork, null);
    assert.equal(f.controller.state.document.entries.filter(entry => entry.kind === 'stage').length, 1);
});

test('a read failure after a completed stage never labels the already saved stage as failed work', async t => {
    const f = await fixture(t); await manualReady(f);
    await manualRange(f, 1, 1); await manualRange(f, 2, 2);
    f.model(async () => JSON.stringify({text:'已保存阶段。'}));
    const read = f.api.read, change = f.api.change;
    f.api.change = async (source, operation) => { const result = await change(source, operation); if (operation.entry?.kind === 'stage') f.api.read = async () => { throw Error('合成后续读取失败'); }; return result; };
    await f.controller.startStage({ force: true });
    assert.match(f.controller.state.error, /后续读取失败/); assert.equal(f.controller.state.failedWork, null);
    f.api.read = read;
    assert.equal((await f.api.read(binding)).document.entries.filter(entry => entry.kind === 'stage').length, 1);
    await assert.rejects(f.controller.action('retry'), /没有待重试/);
});

test('custom slices save a real insertion point and moved narrative order reaches the final request', async t => {
    const f = await fixture(t); await manualReady(f);
    f.model(async prompt => { const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/); return JSON.stringify({slices:[{start:Number(match[1]),end:Number(match[2]),text:`独立片段${match[1]}的经历。`}]}); });
    await manualRange(f, 1, 1); await manualRange(f, 2, 2);
    const [one,two] = f.controller.state.document.entries;
    await f.controller.action('manual', { text: '用户确认的独立自定义片。', afterId: one.id });
    const custom = f.controller.state.document.entries.find(entry => entry.kind === 'manual');
    assert.equal(custom.placement.fromFloor, 1); assert.equal(custom.source, null);
    await f.controller.action('reorder', { entryOrder: [two.id, custom.id, one.id], movedId: custom.id, expectedRevision: f.controller.state.document.revision });
    assert.equal(f.controller.state.document.entries.find(entry => entry.id === custom.id).placement.fromFloor, 2);
    const result = await f.inject();
    assert.ok(result.prompt.includes('用户确认的独立自定义片。'));
    assert.ok(result.prompt.indexOf('独立片段2') < result.prompt.indexOf('用户确认的独立自定义片。'));
    assert.ok(result.prompt.indexOf('用户确认的独立自定义片。') < result.prompt.indexOf('独立片段1'));
    assert.deepEqual(f.controller.state.document.entries.find(entry => entry.id === one.id).source, one.source);
});

test('a reply settled without GENERATION_ENDED triggers auto summary only after ST saved the new floors', async t => {
    const f = await fixture(t); let attempts = 0;
    f.model(async prompt => {
        attempts += 1;
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: '合成经历。'}]});
    });
    await f.enable(); await f.flush();
    assert.ok(f.notices.some(item => /已达自动总结触发值/.test(item.message)), 'first automatic round after enable is announced');
    await f.controller.action('settings', {values: {trigger: 256}}); await f.flush();
    const before = attempts;
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]);
    for (let i = 0; i < 8; i++) f.context.chat.push({name: i % 2 ? '用户' : '角色', is_user: i % 2 === 1, mes: '剧情推进'.repeat(60), send_date: `later-${i}`});
    // Theme hid #mes_stop: ST never emits GENERATION_ENDED, only unblocks input.
    await f.controller.event('GENERATION_SETTLED'); await f.flush();
    assert.equal(attempts, before, 'no round starts while the chat file still lacks the new floors');
    assert.equal(f.controller.state.error, '');
    await f.writeChat(f.context.chat);
    await f.controller.refresh({quiet: true, auto: true}); await f.flush();
    assert.ok(attempts > before, 'saved floors start the automatic round');
    const saved = (await f.api.read(binding)).document.entries.filter(entry => entry.kind === 'summary');
    assert.ok(saved.some(entry => entry.source.start === 8));
});

test('re-entering a chat retries a failed automatic round once and announces it', async t => {
    const f = await fixture(t); let failing = true, attempts = 0;
    f.model(async prompt => {
        attempts += 1;
        if (failing) throw new Error('合成故障');
        const match = prompt.match(/完整覆盖第(\d+)至(\d+)层/);
        return JSON.stringify({slices: [{start: Number(match[1]), end: Number(match[2]), text: '恢复。'}]});
    });
    await f.enable(); await f.flush();
    const afterFailure = attempts; f.notices.length = 0;
    failing = false;
    await f.controller.event('CHAT_CHANGED'); await new Promise(resolve => setTimeout(resolve, 120)); await f.flush();
    assert.ok(attempts > afterFailure, 'chat entry clears the failed-round lock');
    assert.ok(f.notices.some(item => /已达自动总结触发值/.test(item.message)));
});

// ST 保存聊天时整份替换聊天文件；服务端核对若恰好跨在这次保存上，会把来源报成不可用。
test('a source check that collides with a chat save is retried once, so the round still injects and hides old floors', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    const read = f.api.read; let reads = 0, collide = 0;
    f.api.read = async binding => { reads++; const data = await read(binding); if (collide > 0) { collide--; return {...data, sourceAvailable: false}; } return data; };
    collide = 1;
    const before = reads, round = await f.inject();
    assert.ok(reads - before >= 2, 'the unverified read is followed by a second read');
    assert.equal(f.controller.state.sourceAvailable, true, 'one collision does not mark the source unavailable');
    assert.ok(round.prompt.includes('<yimu_memory>'), 'memory reaches the request');
    assert.ok(f.controller.state.lastUsed?.sourceReplacement, 'summarised floors are replaced in the request');
    assert.equal(f.controller.state.lastSkip, null);
});

test('a source that stays unverified uses no memory this round and says why; the next verified round recovers', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    const read = f.api.read; let broken = true;
    f.api.read = async binding => { const data = await read(binding); return broken ? {...data, sourceAvailable: false} : data; };
    const blocked = await f.inject();
    assert.equal(blocked.prompt, '');
    assert.equal(f.prompts.get(MEMORY_PROMPT_KEY), '', 'no fallback copy is left in the injection slot');
    assert.equal(f.controller.state.lastUsed, null);
    assert.deepEqual({stage: f.controller.state.lastSkip?.stage, reason: f.controller.state.lastSkip?.reason}, {stage: 'refresh', reason: 'source-unverified'});
    assert.equal(f.controller.state.document.entries.length, 1, 'stored memory is untouched');
    broken = false;
    const recovered = await f.inject();
    assert.ok(recovered.prompt.includes('<yimu_memory>'));
    assert.equal(f.controller.state.lastSkip, null);
});

test('a pre-generation read stuck behind the chat save is replaced by a clean second read; if both are slow the last verified memory still rides, rerolls too', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    const core = () => clone(f.context.chat).filter(message => !message.is_system).map((message, index) => ({...message, index}));
    // 第一种：只有回合开头发出的那次读取被卡住，补发的那次很快回来——本轮用的是新读到的记忆。
    const hedged = createController({host: f.host, api: f.api, defer: fn => f.tasks.push(fn), interceptWaitMs: 600});
    t.after(() => hedged.destroy());
    await hedged.refresh();
    const stuck = {started: deferredValue(), release: deferredValue()};
    f.faults.delayReadReply = stuck;
    const before = f.seen.filter(route => route === '/read').length;
    await hedged.event('GENERATION_STARTED', ['normal', {}, false]);
    await hedged.intercept(core(), 65536, () => {}, 'normal');
    assert.equal(f.seen.filter(route => route === '/read').length, before + 2, '补发了一次读取');
    assert.equal(hedged.state.lastSkip, null);
    assert.ok(String(f.prompts.get(MEMORY_PROMPT_KEY) || '').includes('<yimu_memory>'));
    stuck.release.resolve(); await new Promise(resolve => setTimeout(resolve, 20));
    await hedged.event('GENERATION_ENDED', []);
    // 第二种：两次都回不来——沿用上一次已核对的记忆，重新生成也一样。
    const gate = deferredValue(); let stalled = false;
    const read = f.api.read, api = {...f.api, read: async binding => { if (stalled) await gate.promise; return read(binding); }};
    const slow = createController({host: f.host, api, defer: fn => f.tasks.push(fn), interceptWaitMs: 30});
    t.after(() => slow.destroy());
    await slow.refresh();
    assert.ok(slow.state.document.entries.length > 0, 'the fixture has memory to carry');
    stalled = true;
    for (const type of ['normal', 'regenerate']) {
        await slow.event('GENERATION_STARTED', [type, {}, false]);
        await slow.intercept(core(), 65536, () => {}, type);
        assert.equal(slow.state.lastSkip, null, `${type}: a slow read alone is not a reason to drop memory`);
        assert.ok(String(f.prompts.get(MEMORY_PROMPT_KEY) || '').includes('<yimu_memory>'), `${type}: memory rides along`);
        await slow.event('GENERATION_ENDED', []);
    }
    gate.resolve(); await new Promise(resolve => setTimeout(resolve, 20));
});

test('a slow pre-generation read with nothing verified yet on this device keeps the original context and records a timeout', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    // 上一次读到的结果没通过原文核对：没有可以放心沿用的记忆；随后在途的与补发的读取都回不来。
    const gate = deferredValue(); let broken = true, stalled = false;
    const read = f.api.read;
    const api = {...f.api, read: async binding => { if (stalled) await gate.promise; const data = await read(binding); return broken ? {...data, sourceAvailable: false} : data; }};
    const slow = createController({host: f.host, api, defer: fn => f.tasks.push(fn), interceptWaitMs: 30, sourceRetryMs: 1});
    t.after(() => slow.destroy());
    await slow.refresh();
    assert.equal(slow.state.sourceAvailable, false);
    broken = false; stalled = true;
    await slow.event('GENERATION_STARTED', ['normal', {}, false]);
    const coreChat = clone(f.context.chat).map((message, index) => ({...message, index}));
    await slow.intercept(coreChat, 65536, () => {}, 'normal');
    assert.deepEqual({stage: slow.state.lastSkip?.stage, reason: slow.state.lastSkip?.reason}, {stage: 'refresh', reason: 'refresh-timeout'});
    assert.equal(f.prompts.get(MEMORY_PROMPT_KEY), '');
    gate.resolve();
    await new Promise(resolve => setTimeout(resolve, 20));
});

test('the last round shown in 记忆调阅 survives a restart: kept per chat on this device without any memory text', async t => {
    const saved = new Map(), previous = globalThis.localStorage;
    globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    t.after(() => { if (previous === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous; });
    const f = await fixture(t);
    await f.enable(); await f.flush();
    await f.inject();
    const used = f.controller.state.lastUsed;
    assert.ok(used, 'the round injected');
    assert.equal(saved.size, 1);
    assert.doesNotMatch([...saved.values()][0], /"text"/, 'only ids and figures are kept, never memory text');
    // 重开：新的控制器读到同一聊天，恢复上一轮记录并带上时间。
    const second = createController({ host: f.host, api: f.api });
    t.after(() => second.destroy());
    await second.refresh();
    assert.ok(second.state.lastUsed?.restoredAt > 0);
    assert.deepEqual(second.state.lastUsed.memoryIds, used.entries.map(entry => entry.id));
    assert.deepEqual(second.state.lastUsed.removedFloors, used.removedFloors);
    const before = [...saved.values()][0];
    await second.refresh();
    assert.equal([...saved.values()][0], before, 'a restored record is not written back as if it were new');
});

test('a manual summary never does nothing silently: a stale generating flag is cleared, a real one is explained', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    const total = f.context.chat.length, range = { start: 1, end: 2 };
    // ST 报告「没有在生成」：过期的标记被清掉，手动总结照常开始。
    f.host.busyGenerating = () => false;
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]);
    const entriesBefore = f.controller.state.document.entries.length;
    const expected = planManualRange(f.controller.state.document, f.context.chat, { inputCapacity: 100000 }, range, { batchFloors: 20 }).range;
    assert.equal(await f.controller.action('summarizeRange', { range: expected, expectedRange: expected, batchFloors: 20 }), true);
    await f.flush();
    assert.ok(f.controller.state.document.entries.length >= entriesBefore, 'the run was accepted');
    // ST 确实在生成：给出原因，而不是没反应。
    f.host.busyGenerating = () => true;
    await f.controller.event('GENERATION_STARTED', ['normal', {}, false]);
    await assert.rejects(f.controller.action('summarizeRange', { range: expected, expectedRange: expected, batchFloors: 20 }), /正在生成回复/);
    assert.ok(total > 2);
});

test('when automatic summary does not run because the threshold is not reached, nothing is logged: the journal only records summaries', async t => {
    const f = await fixture(t);
    await f.controller.refresh();
    await f.controller.action('enable', {enabled: true, range: {start: 1, end: 0, total: 0}});
    await f.controller.action('settings', {values: {trigger: 900000, triggerFloors: 50, recent: 1}});
    await f.controller.action('autoSummary', {value: true});
    await f.flush();
    assert.equal(f.generated(), 0, '没到触发值，不整理');
    assert.deepEqual(f.journal.list(), []);
    await f.controller.start(); await f.flush();
    assert.deepEqual(f.journal.list(), []);
});

test('every setting edited inside a chat becomes the account default and nothing stays in that chat; a failed global save is reported, not kept as a chat setting', async t => {
    // 用户 2026-11-24：忆幕的设置都是账户全局的，不分聊天。
    const f = await fixture(t);
    await f.controller.refresh();
    const rules = {stripComments: true, blockedTags: ['status'], includedTags: ['content']};
    assert.equal(await f.controller.action('settings', {values: {sliceChars: 1234, stageThreshold: 4321, contextRules: rules, maxSlices: 7}}), true);
    let read = await f.api.read(binding);
    assert.equal(read.defaults.values.sliceChars, 1234); assert.equal(read.defaults.values.stageThreshold, 4321);
    assert.deepEqual(read.defaults.values.contextRules, rules);
    assert.equal(read.defaults.values.maxSlices, 7, 'formerly per-chat settings are account defaults too');
    assert.deepEqual(read.document.settings, {}, 'nothing is left in the chat');
    assert.equal(f.controller.state.defaults.values.sliceChars, 1234);
    assert.equal(f.controller.state.document.settings.sliceChars, undefined);
    assert.equal(effectiveSettings(read.document, read.defaults).maxSlices, 7);
    // 「恢复默认」传到全局：那一项回到内置默认，其它全局项不动。
    assert.equal(await f.controller.action('settings', {values: {sliceChars: null}}), true);
    read = await f.api.read(binding);
    assert.equal(read.defaults.values.sliceChars, 2000); assert.equal(read.defaults.values.stageThreshold, 4321);
    // 全局存不成时如实报错：聊天里的值不生效，不能当作改好了。
    const defaults = f.api.defaults; f.api.defaults = async operation => { if (operation) throw new Error('offline'); return defaults(); };
    await f.controller.action('settings', {values: {stageChars: 2222}});
    assert.equal(f.controller.state.error, '设置没有存成，请重试'); assert.equal(f.controller.state.errorPage, 'settings');
    f.api.defaults = defaults; read = await f.api.read(binding);
    assert.equal(read.defaults.values.stageChars, 3000);
    assert.equal(effectiveSettings(read.document, read.defaults).stageChars, 3000, 'the chat-only value does not take effect');
    // 下一次保存：只把这次改动的存到全局，聊天里残留的旧值全部清掉（不会被悄悄升为全局）。
    assert.equal(await f.controller.action('settings', {values: {stageRecent: 5}}), true);
    read = await f.api.read(binding);
    assert.equal(read.defaults.values.stageRecent, 5); assert.equal(read.defaults.values.stageChars, 3000);
    assert.deepEqual(read.document.settings, {});
});

// ---- 0.8.69：旧楼超出 80 层先问；隐藏按整条切片、保留层永远可见 ----
const longChat = count => Array.from({length: count}, (_, i) => ({name: i % 2 ? '角色' : '用户', is_user: !(i % 2), mes: `旧楼第 ${i + 1} 层的寻常对话。`, send_date: `long-${i}`}));
const ranges = document => document.entries.filter(entry => entry.kind === 'summary').map(entry => [entry.source.start, entry.source.end]);

test('more than 80 unsummarized old floors: automatic summary asks first, and 是 summarizes from the first floor in batches', async t => {
    const f = await fixture(t);
    f.context.chat = longChat(90); await f.writeChat(f.context.chat);
    await f.enable(); await f.flush();
    // 起点之后、最新 3 层之前有 87 层没总结，超过 80：这一轮不总结，等回答。
    assert.equal(f.generated(), 0, 'nothing is summarized before the answer');
    assert.deepEqual(f.controller.state.backlogAsk, {count: 87, floor: 90});
    const warnings = () => f.notices.filter(item => item.tone === 'warning' && /未总结楼层超出 80 层/.test(item.message));
    assert.equal(warnings().length, 1);
    await f.controller.start(); await f.flush();
    assert.equal(f.generated(), 0); assert.equal(warnings().length, 1, 'the question is announced once, not on every round');
    assert.equal(await f.controller.action('backlogChoice', {fromStart: true}), true);
    assert.equal(f.controller.state.backlogAsk, null);
    await f.flush();
    const saved = (await f.api.read(binding)).document;
    assert.deepEqual(saved.initialRange, {start: 1, end: 90, total: 90}, '是 keeps the start point at the first floor');
    // 触发 7 层：按 7 层一批、一批一次请求，一直整理到「总层数 − 3」（第 87 层）之前；最新 3 层不碰。
    // 第 87 层是用户发言，按回合对齐留给下一轮与它的回复一起整理，所以这一轮的终点是第 86 层。
    const done = ranges(saved);
    assert.equal(f.context.chat[86].is_user, true);
    assert.deepEqual(done[0], [1, 7]); assert.equal(done.at(-1)[1], 86);
    assert.ok(done.every(([start], index) => start === (index ? done[index - 1][1] + 1 : 1)), 'batches are contiguous');
    assert.equal(f.generated(), done.length); assert.ok(done.length >= 12);
    assert.equal(f.controller.state.backlogAsk, null); assert.equal(f.controller.state.error, '');
});

test('more than 80 unsummarized old floors: 否 moves the automatic start point to the current floor and older floors are left alone', async t => {
    const f = await fixture(t);
    f.context.chat = longChat(90); await f.writeChat(f.context.chat);
    await f.enable(); await f.flush();
    assert.deepEqual(f.controller.state.backlogAsk, {count: 87, floor: 90});
    const before = f.controller.state.document.configRevision;
    assert.equal(await f.controller.action('backlogChoice', {fromStart: false}), true);
    await f.flush();
    let saved = (await f.api.read(binding)).document;
    assert.deepEqual(saved.initialRange, {start: 90, end: 90, total: 90}, 'an existing start point is replaced by a history operation');
    assert.equal(saved.configRevision, before + 1);
    assert.equal(f.controller.state.backlogAsk, null); assert.equal(f.generated(), 0); assert.deepEqual(ranges(saved), []);
    // 之后只从第 90 层起算：再来 9 层（共 99 层），第 90–99 层攒够 7 层，总结到第 96 层为止。
    f.context.chat.push(...longChat(9).map((message, i) => ({...message, send_date: `after-${i}`})));
    await f.writeChat(f.context.chat);
    await f.controller.event('GENERATION_ENDED'); await f.flush();
    saved = (await f.api.read(binding)).document;
    assert.deepEqual(ranges(saved), [[90, 96]]);
    assert.equal(f.controller.state.backlogAsk, null, 'floors before the start point no longer count as backlog');
    assert.equal(summaryCoverage(saved, f.context.chat, effectiveSettings(saved, f.controller.state.defaults)).pendingFloors, 92, '未整理层 still counts the old floors');
});

test('native hiding follows the kept recent floors exactly: changing 正文保留层数 moves the boundary at once', async t => {
    const f = await fixture(t, {nativeHide: true});
    await f.enable(); await f.flush();
    const hidden = () => f.context.chat.map(message => Boolean(message.is_system));
    assert.deepEqual(ranges(f.controller.state.document), [[1, 4]]);
    // 保留 3 层、共 7 层：切片第 1–4 层整条在保留区之外，隐藏。
    assert.deepEqual(hidden(), [true, true, true, true, false, false, false]);
    // 保留层数改成 5：边界严格跟着走——只剩第 1、2 层藏着，不等下一条消息，当场放回另外两层。压线的那条切片照常注入。
    await f.controller.action('settings', {values: {recent: 5}}); await f.flush();
    assert.deepEqual(hidden(), [true, true, false, false, false, false, false]);
    assert.ok((await f.inject()).prompt.includes('<yimu_memory>'), 'the slice whose first floors are hidden is still injected');
    await f.controller.event('GENERATION_ENDED'); await f.flush();
    assert.deepEqual(hidden(), [true, true, false, false, false, false, false]);
    // 保留层数比总层数还多：一层都不藏，整条都在保留区里的切片也不注入。
    await f.controller.action('settings', {values: {recent: 7}}); await f.flush();
    assert.deepEqual(hidden(), [false, false, false, false, false, false, false]);
    assert.equal((await f.inject()).prompt, '', 'a slice wholly inside the kept window is not injected');
    await f.controller.event('GENERATION_ENDED'); await f.flush();
    await f.controller.action('settings', {values: {recent: 3}}); await f.flush();
    assert.deepEqual(hidden(), [true, true, true, true, false, false, false]);
    assert.ok((await f.inject()).prompt.includes('<yimu_memory>'));
});

test('a finished automatic slice round and a new stage each tell Qianmu once; a redo says it is a redo', async t => {
    const key = Symbol.for('qianmu.yimu.companion.v1'), before = globalThis[key], events = [];
    globalThis[key] = {version: 2, setConsumer() {}, clearConsumer() {}, readSnapshot() {}, list() {}, setLink() {}, clearLink() {},
        summarized(event) { events.push(structuredClone(event)); return true; }};
    t.after(() => { if (before === undefined) delete globalThis[key]; else globalThis[key] = before; });
    const f = await fixture(t);
    f.model(async () => JSON.stringify({slices: [{start: 1, end: 2, text: '前两层里的初次相遇。' + '甲'.repeat(1200)}, {start: 3, end: 4, text: '后两层形成了尚未履行的约定。' + '乙'.repeat(1200)}]}));
    await f.enable(); await f.flush();
    assert.deepEqual(events, [{kind: 'slice', end: 4, manual: false, redo: false, story: binding}]);
    f.model(async () => JSON.stringify({text: '相遇之后形成了尚未履行的约定。'}));
    await f.controller.action('stage', {start: 1, end: 4}); await f.flush();
    assert.deepEqual(events.at(-1), {kind: 'stage', end: 4, manual: true, redo: false, story: binding});
    const stage = f.controller.state.document.entries.find(entry => entry.kind === 'stage');
    await f.controller.action('redo', {entryId: stage.id}); await f.flush();
    assert.equal(events.at(-1).redo, true);
    assert.equal(events.filter(event => event.kind === 'slice').length, 1);
});

// 2026-12-24：正文没动，全部切片却提示「正文发生变化」。ST 重载同一个聊天时楼层会短暂清空。
test('an empty chat during a reload never marks the slices as changed', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    assert.equal((await f.api.read(binding)).document.entries[0].status, 'active');
    const saved = f.context.chat; f.context.chat = [];
    await f.controller.refresh({quiet: true}); await f.flush();
    f.context.chat = saved;
    await f.controller.refresh({quiet: true}); await f.flush();
    assert.equal((await f.api.read(binding)).document.entries[0].status, 'active');
    assert.deepEqual(f.controller.state.invalidSourceIds, []);
});

test('slices marked by mistake come back on their own; really edited floors stay marked', async t => {
    const f = await fixture(t);
    await f.enable(); await f.flush();
    const entry = (await f.api.read(binding)).document.entries[0];
    const mark = id => f.api.change(binding, {id, type: 'invalidate', entries: [{id: entry.id, revision: entry.revision}]});
    await mark('mistake_1');
    assert.equal((await f.api.read(binding)).document.entries[0].status, 'invalid');
    await f.controller.refresh({quiet: true}); await f.flush();
    assert.equal((await f.api.read(binding)).document.entries[0].status, 'active');
    f.context.chat[1] = {...f.context.chat[1], mes: '这一层真的改了。'}; await f.writeChat(f.context.chat);
    await f.controller.refresh({quiet: true}); await f.flush();
    await f.controller.refresh({quiet: true}); await f.flush();
    assert.equal((await f.api.read(binding)).document.entries[0].status, 'invalid');
});
