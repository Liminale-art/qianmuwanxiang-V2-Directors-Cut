import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRoot, createApiSettings } from '../yimu/api-settings.mjs';
import { createHost } from '../yimu/host.mjs';
import { forgetRetrievalLimits } from '../yimu/retrieval-compat.mjs';

function fixture() {
    forgetRetrievalLimits();
    const calls = [], saves = [], raw = [], profile = [];
    const ctx = { extensionSettings: { yimu: { showShortcut: true } }, mainApi: 'openai',
        chatCompletionSettings: { openai_max_context: 32768, openai_max_tokens: 1500 },
        getRequestHeaders: () => ({ 'X-CSRF-Token': 'fixture' }),
        async saveSettingsDebounced() { saves.push(structuredClone(ctx.extensionSettings)); },
        async generateRaw(options) { raw.push(options); return '当前连接'; },
        ConnectionManagerRequestService: { async sendRequest(...args) { profile.push(args); return '预设连接'; } } };
    let answer = () => Response.json({ choices: [{ message: { content: '摘要正文' }, finish_reason: 'stop' }] });
    const fetcher = async (path, options) => { calls.push({ path, options, body: options.body === undefined ? undefined : JSON.parse(options.body) }); return answer(path, options); };
    const api = createApiSettings({ getContext: () => ctx, fetchImpl: fetcher, createId: () => 'preset-fixture' });
    return { ctx, api, calls, saves, raw, profile, fetcher, set answer(value) { answer = value; } };
}
const external = { mode: 'external', apiUrl: 'https://models.example/v1', model: 'fixture-model', apiKey: 'private-fixture-key' };

test('API roots preserve custom/local deployments and strip only recognized endpoint suffixes', () => {
    assert.equal(apiRoot('http://127.0.0.1:1234/v1/chat/completions'), 'http://127.0.0.1:1234/v1');
    assert.equal(apiRoot('https://provider.example/api/models/'), 'https://provider.example/api');
    assert.equal(apiRoot('https://provider.example/custom/base'), 'https://provider.example/custom/base');
    for (const value of ['file:///secret', 'https://u:p@example.com', 'https://example.com?key=secret', 'https://example.com#section']) assert.throws(() => apiRoot(value));
});

test('settings and secrets are scoped to ST account and preserve shortcut settings', async () => {
    const f = fixture(); await f.api.update(external);
    assert.equal(f.ctx.extensionSettings.yimu.showShortcut, true);
    assert.equal(f.ctx.extensionSettings.yimu.api.apiKey, external.apiKey);
    assert.equal(f.saves.length, 1);
    assert.equal(f.api.read().revision, 1);
    const read = f.api.read(); read.models.push('not-saved'); assert.deepEqual(f.api.read().models, []);
    assert.ok(!JSON.stringify(f.api.effectiveConnection()).includes(external.apiKey));
    assert.ok(!JSON.stringify(f.api.effectiveConnection()).includes(external.apiUrl));
});

test('failed saves roll back only the owned settings record and do not break subsequent saves', async () => {
    const f = fixture(), before = f.ctx.extensionSettings.yimu;
    f.ctx.saveSettingsDebounced = async () => { throw Error('private server error'); };
    await assert.rejects(f.api.update(external), /未保存/);
    assert.equal(f.ctx.extensionSettings.yimu, before);
    f.ctx.saveSettingsDebounced = async () => {};
    await f.api.update({ mode: 'external' }); assert.equal(f.api.read().mode, 'external');
});

test('queued field writes preserve each other and never leak unknown settings', async () => {
    const f = fixture(); await Promise.all([f.api.update({ apiUrl: external.apiUrl }), f.api.update({ apiKey: external.apiKey }), f.api.update({ model: external.model })]);
    assert.equal(f.api.read().model, external.model); assert.equal(f.api.read().apiKey, external.apiKey);
    assert.equal(f.api.read().revision, 3);
    assert.throws(() => f.api.update({ chat: [] }), /未知/);
    assert.throws(() => f.api.update({ apiKey: 'x\nAuthorization: leaked' }), /无效/);
});

test('models and connection test use only the ST status proxy, accepting keyless and irregular model lists', async () => {
    const f = fixture(); await f.api.update({ ...external, apiKey: '', apiUrl: 'http://localhost:1234/v1/models' });
    f.answer = () => Response.json({ data: [{ id: 'a' }, { name: 'b' }, 'a', { bad: 'skip' }] });
    assert.deepEqual(await f.api.fetchModels(), ['a', 'b']);
    assert.equal(f.api.read().model, 'fixture-model', 'discovery does not silently switch models');
    assert.deepEqual(await f.api.testConnection(), { ok: true, scope: 'model-list' });
    assert.equal(f.calls.length, 2);
    for (const call of f.calls) {
        assert.equal(call.path, '/api/backends/chat-completions/status');
        assert.equal(call.body.custom_url, 'http://localhost:1234/v1');
        assert.deepEqual(JSON.parse(call.body.custom_include_headers), { Authorization: '' });
        assert.equal(call.options.headers['X-CSRF-Token'], 'fixture');
        assert.equal(call.body.messages, undefined);
    }
});

test('connection test falls back to a minimal chat probe when the models list endpoint fails', async () => {
    const f = fixture(); await f.api.update(external);
    f.answer = (path) => path.endsWith('/status')
        ? new Response('upstream unavailable', { status: 503 })
        : Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    assert.deepEqual(await f.api.testConnection(), { ok: true, scope: 'chat-probe' });
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[0].path, '/api/backends/chat-completions/status');
    const probe = f.calls[1];
    assert.equal(probe.path, '/api/backends/chat-completions/generate');
    assert.equal(probe.body.max_tokens, 1);
    assert.equal(probe.body.stream, false);
    assert.equal(probe.body.model, external.model);
    assert.deepEqual(JSON.parse(probe.body.custom_include_headers), { Authorization: `Bearer ${external.apiKey}` });
});

test('connection test surfaces the chat probe error when both the list and probe fail', async () => {
    const f = fixture(); await f.api.update(external);
    f.answer = (path) => path.endsWith('/status')
        ? new Response('no models', { status: 503 })
        : Response.json({ error: { message: `probe denied for ${external.apiKey}` } });
    await assert.rejects(f.api.testConnection(), error => error.message.includes('probe denied') && !error.message.includes(external.apiKey));
    assert.equal(f.calls.length, 2);
});

test('a late model list cannot attach to a different endpoint', async () => {
    const f = fixture(); await f.api.update(external);
    let finish, started; const ready = new Promise(resolve => { started = resolve; });
    f.answer = () => { started(); return new Promise(resolve => { finish = resolve; }); };
    const pending = f.api.fetchModels(); await ready;
    await f.api.update({ apiUrl: 'https://second.example/v1' }); finish(Response.json({ data: [{ id: 'old' }] }));
    await assert.rejects(pending, /连接已变化/); assert.deepEqual(f.api.read().models, []);
});

test('presets contain the complete API choices and overwrite matching names, not other settings', async () => {
    const f = fixture(); await f.api.update({ ...external, stream: true, temperature: 0.35, contextTokens: 64000, maxTokens: 4096 });
    await f.api.savePreset('整理'); await f.api.update({ model: 'new-model' }); await f.api.savePreset('整理');
    assert.equal(f.api.read().presets.length, 1);
    await f.api.update({ mode: 'st', apiKey: '', model: '' }); await f.api.loadPreset('preset-fixture');
    assert.equal(f.api.read().apiKey, external.apiKey); assert.equal(f.api.read().model, 'new-model');
    assert.equal(f.api.read().stream, true); assert.equal(f.api.read().mode, 'external');
    await f.api.deletePreset('preset-fixture'); assert.deepEqual(f.api.read().presets, []);
    assert.equal(f.api.read().apiKey, external.apiKey, 'deleting a saved preset does not erase the active connection');
});

test('independent generation has a single ST request, explicit authorization and real generation parameters', async () => {
    const f = fixture(); await f.api.update({ ...external, maxTokens: 5000, temperature: 0.2 });
    const result = await f.api.generate('原文', { systemPrompt: '仅依据原文', connection: f.api.effectiveConnection(), maxTokens: 1000 });
    assert.equal(result, '摘要正文'); assert.equal(f.calls.length, 1);
    const call = f.calls[0]; assert.equal(call.path, '/api/backends/chat-completions/generate');
    assert.equal(call.body.max_tokens, 1000); assert.equal(call.body.temperature, 0.2);
    assert.equal(call.body.stream, false); assert.equal(call.body.model, external.model);
    assert.deepEqual(JSON.parse(call.body.custom_include_headers), { Authorization: `Bearer ${external.apiKey}` });
    assert.equal(call.body.messages[1].content, '原文'); assert.equal(f.raw.length, 0);
});

test('a long prompt fails before sending and is never truncated to fit', async () => {
    const f = fixture(); await f.api.update({ ...external, contextTokens: 256, maxTokens: 30 });
    await assert.rejects(f.api.generate('原文'.repeat(1000), { systemPrompt: '规则' }), /上下文容量/);
    assert.equal(f.calls.length, 0);
});

test('HTTP, provider and network failures neither fall back nor retry and redact known secrets', async () => {
    for (const response of [() => new Response('', { status: 503 }), () => Response.json({ error: { message: `bad ${external.apiKey} at ${external.apiUrl}` } }), () => { throw Error(`network ${external.apiKey}`); }]) {
        const f = fixture(); await f.api.update(external); f.answer = response;
        await assert.rejects(f.api.generate('原文'), error => !error.message.includes(external.apiKey) && !error.message.includes(external.apiUrl));
        assert.equal(f.calls.length, 1); assert.equal(f.raw.length, 0); assert.equal(f.profile.length, 0);
    }
});

test('an auth rejection resends once with the bare key, whether ST reports it as HTTP 401/403 or as a 200 error envelope', async () => {
    for (const rejection of [() => new Response('', { status: 403 }), () => new Response('Unauthorized', { status: 400 }), () => Response.json({ error: { message: 'Unauthorized' } })]) {
        const f = fixture(); await f.api.update(external);
        f.answer = () => f.calls.length === 1 ? rejection() : Response.json({ choices: [{ message: { content: '裸 Key 可用' }, finish_reason: 'stop' }] });
        assert.equal(await f.api.generate('原文'), '裸 Key 可用');
        assert.deepEqual(f.calls.map(call => JSON.parse(call.body.custom_include_headers).Authorization), [`Bearer ${external.apiKey}`, external.apiKey]);
    }
    const f = fixture(); await f.api.update(external); f.answer = () => new Response('', { status: 401 });
    await assert.rejects(f.api.generate('原文'), /鉴权失败（HTTP 401）/); assert.equal(f.calls.length, 2, 'never more than one fallback');
});

test('summary addresses follow the shared rule: bare hosts gain /v1, vendor paths stay, a trailing # is verbatim', async () => {
    assert.equal(apiRoot('https://api.deepseek.com'), 'https://api.deepseek.com/v1');
    assert.equal(apiRoot('https://ark.cn-beijing.volces.com/api/v3/chat/completions'), 'https://ark.cn-beijing.volces.com/api/v3');
    assert.equal(apiRoot('https://gateway.example/odd/models#'), 'https://gateway.example/odd/models');
    assert.throws(() => apiRoot(''), /请填写 API URL/); assert.throws(() => apiRoot('not a url'), /API URL 格式无效/);
    const f = fixture(); await f.api.update({ ...external, apiUrl: 'https://api.deepseek.com' });
    await f.api.generate('原文'); assert.equal(f.calls[0].body.custom_url, 'https://api.deepseek.com/v1');
    assert.equal(f.calls[0].body.reverse_proxy, ''); assert.equal(f.calls[0].body.chat_completion_source, 'custom');
    await f.api.updateVector({ apiUrl: 'https://vector.example#', model: 'embed-fixture' });
    assert.equal(f.api.vectorRead().apiUrl, 'https://vector.example#', 'the verbatim marker survives saving');
    f.answer = () => Response.json({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [1, 0] }] });
    await f.api.vectorCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] });
    assert.equal(f.calls.at(-1).path, 'https://vector.example/embeddings');
    await f.api.updateRerank({ apiUrl: 'https://rank.example', model: 'rank-fixture' });
    f.answer = () => Response.json({ results: [{ index: 0, relevance_score: 0.5 }] });
    await f.api.rerankCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] });
    assert.equal(f.calls.at(-1).path, 'https://rank.example/v1/rerank');
});

test('summaries decode Anthropic-style replies and reasoning streams through the shared decoder', async () => {
    const f = fixture(); await f.api.update(external);
    f.answer = () => Response.json({ type: 'message', content: [{ type: 'thinking', thinking: '内部' }, { type: 'text', text: '克劳德摘要' }], stop_reason: 'end_turn' });
    assert.equal(await f.api.generate('原文'), '克劳德摘要');
    await f.api.update({ stream: true });
    f.answer = () => new Response('data: {"choices":[{"delta":{"reasoning_content":"想"}}]}\n\ndata: {"choices":[{"delta":{"content":"正文"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    assert.equal(await f.api.generate('原文'), '正文');
    f.answer = () => new Response('data: {"choices":[{"delta":{"content":"半"}}]}\n\ndata: {broken\n\n', { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(f.api.generate('原文'), /流式结果格式不完整，未保存/);
});

test('connection changes after generation starts discard late results without retry', async () => {
    const f = fixture(); await f.api.update(external);
    let finish, started; const ready = new Promise(resolve => { started = resolve; });
    f.answer = () => { started(); return new Promise(resolve => { finish = resolve; }); };
    const pending = f.api.generate('原文', { connection: f.api.effectiveConnection() }); await ready;
    await f.api.update({ mode: 'st' }); finish(Response.json({ choices: [{ message: { content: 'old' } }] }));
    await assert.rejects(pending, /连接已变化/); assert.equal(f.calls.length, 1);
});

test('streaming accepts chunked UTF-8 and keeps reasoning out of summary content', async () => {
    const f = fixture(); await f.api.update({ ...external, stream: true });
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"reasoning_content":"private","content":"两人"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"初见"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    f.answer = () => new Response(new ReadableStream({ start(controller) { for (let n = 0; n < bytes.length; n += 7) controller.enqueue(bytes.slice(n, n + 7)); controller.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
    const chunks = [];
    assert.equal(await f.api.generate('原文', { onChunk: (delta, accumulated) => chunks.push([delta, accumulated]) }), '两人初见'); assert.equal(f.calls[0].body.stream, true);
    assert.deepEqual(chunks, [['两人', '两人'], ['初见', '两人初见']]);
});

test('truncated stream and output-length stops never become usable memory', async () => {
    for (const body of ['data: {"choices":[{"delta":{"content":"半截"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"半截"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n']) {
        const f = fixture(); await f.api.update({ ...external, stream: true });
        f.answer = () => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
        await assert.rejects(f.api.generate('原文'), /未完整确认|输出上限/); assert.equal(f.calls.length, 1);
    }
});

test('legacy ST presets remain usable; explicit independent/profile choices never silently fall back', async () => {
    const f = fixture(), host = createHost({ getContext: () => f.ctx, fetcher: f.fetcher });
    assert.equal(await host.generate('原文', { profileId: 'old-profile', model: 'old-model' }), '预设连接');
    assert.equal(f.profile[0][0], 'old-profile'); assert.deepEqual(f.profile[0][4], { model: 'old-model' });
    await host.connectionApi.update({ mode: 'st' });
    assert.equal(await host.generate('原文', { profileId: 'old-profile', model: 'old-model' }), '当前连接');
    await host.connectionApi.update({ mode: 'profile' }); await assert.rejects(host.generate('原文'), /请选择 ST/);
    await host.connectionApi.update({ mode: 'external' }); await assert.rejects(host.generate('原文', { profileId: 'old-profile' }), /请选择或填写/);
    assert.equal(f.calls.length, 0); assert.equal(f.profile.length, 1); assert.equal(f.raw.length, 1);
});

test('snapshot avatar points at the original character image, not the blurry thumbnail, without touching chat', async () => {
    const f = fixture(); Object.assign(f.ctx, { groupId: null, characterId: 0, chatId: 'story', chatMetadata: { integrity: 'id' }, chat: [], characters: [{ name: '秦铎', avatar: '秦 铎.png' }] });
    const host = createHost({ getContext: () => f.ctx });
    assert.equal((await host.snapshot()).avatarUrl, '/characters/%E7%A7%A6%20%E9%93%8E.png');
    f.ctx.getThumbnailUrl = (type, file) => `native:${type}:${file}`;
    assert.equal((await host.snapshot()).avatarUrl, '/characters/%E7%A7%A6%20%E9%93%8E.png', 'the thumbnail API is not consulted'); assert.equal(f.saves.length, 0);
});

test('status requests have bounded cancellation and never reveal endpoint credentials in errors', async () => {
    const f = fixture(); await f.api.update(external);
    const calls = [];
    const api = createApiSettings({ getContext: () => f.ctx, statusTimeoutMs: 5, fetchImpl: async (_path, options) => {
        calls.push(options); return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    } });
    await assert.rejects(api.testConnection(), /请求超时/); assert.equal(calls.length, 1);
    f.answer = () => { throw Error(`unable to reach ${external.apiUrl} with ${external.apiKey}`); };
    await assert.rejects(f.api.fetchModels(), error => !error.message.includes(external.apiKey) && !error.message.includes(external.apiUrl));
});

test('pre-cancelled generation and incomplete provider endings do not return summary text', async () => {
    const f = fixture(); await f.api.update(external);
    const controller = new AbortController(); controller.abort(new Error('已取消'));
    await assert.rejects(f.api.generate('原文', { signal: controller.signal }), /已取消/); assert.equal(f.calls.length, 0);
    f.answer = () => Response.json({ choices: [{ message: { content: '不完整' }, finish_reason: 'content_filter' }] });
    await assert.rejects(f.api.generate('原文'), /未完整结束/); assert.equal(f.calls.length, 1);
});

test('model discovery and saving a preset do not invalidate an unchanged active connection', async () => {
    const f = fixture(); await f.api.update(external);
    const connection = f.api.effectiveConnection();
    f.answer = () => Response.json({ data: [{ id: 'available' }] });
    await f.api.fetchModels(); await f.api.savePreset('当前连接');
    assert.equal(f.api.read().revision, connection.revision);
    f.answer = () => Response.json({ choices: [{ message: { content: '结果' } }] });
    assert.equal(await f.api.generate('原文', { connection }), '结果');
});

test('account profile migration is explicit and an explicitly empty profile never revives a legacy connection', async () => {
    const f = fixture(), old = { profileId: 'legacy-chat', model: 'legacy-model' };
    assert.equal(f.api.effectiveConnection(old).profileId, 'legacy-chat'); assert.equal(f.saves.length, 0);
    await f.api.update({ mode: 'profile' });
    assert.equal(f.api.effectiveConnection(old).profileId, 'legacy-chat', 'historic profile mode without ownership preserves old configuration');
    await f.api.update({ mode: 'profile', profileId: 'account-profile', profileModel: 'account-model', profileConfigured: true });
    const connection = f.api.effectiveConnection(old);
    assert.equal(connection.profileId, 'account-profile'); assert.equal(connection.model, 'account-model');
    assert.equal(f.api.effectiveConnection({ profileId: 'other-chat', model: 'other-model' }).profileId, 'account-profile');
    await f.api.update({ profileId: '', profileModel: '', profileConfigured: true });
    assert.equal(f.api.effectiveConnection(old).profileId, '');
    assert.throws(() => f.api.assertCurrent(connection), /连接已变化/);
    const host = createHost({ getContext: () => f.ctx, fetcher: f.fetcher });
    await assert.rejects(host.generate('synthetic prompt', { connection: host.summaryConnection(old) }), /请选择 ST 连接预设/);
    assert.deepEqual(f.raw, []); assert.deepEqual(f.profile, []); assert.deepEqual(f.calls, []);
});

test('vector provider settings stay account-scoped and rank candidates without persisting vectors', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1/embeddings', apiKey: 'vector-secret', model: 'embed-fixture' });
    assert.equal(f.ctx.extensionSettings.yimu.showShortcut, true);
    assert.deepEqual(f.api.vectorRead(), { apiUrl: 'https://vector.example/v1', apiKey: 'vector-secret', model: 'embed-fixture', dimensions: 0, presets: [], selectedPreset: '', revision: 1 });
    f.answer = () => Response.json({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [0.9, 0.1] }, { index: 2, embedding: [0, 1] }] });
    const ranked = await f.api.vectorCandidates({ query: '当前', candidates: [{ id: 'near', text: '近', title: '近' }, { id: 'far', text: '远', title: '远' }] });
    assert.deepEqual(ranked.map(item => item.id), ['near', 'far']);
    assert.equal('vector' in ranked[0], false); assert.equal('apiKey' in ranked[0], false);
    assert.equal(f.calls.at(-1).path, 'https://vector.example/v1/embeddings');
    assert.deepEqual(f.calls.at(-1).options.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer vector-secret' });
    assert.deepEqual(JSON.parse(f.calls.at(-1).options.body).input, ['当前', '近', '远']);
});

test('vector and rerank provider presets save, load and delete without leaking into the other provider', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', apiKey: 'vector-secret', model: 'embed-fixture' });
    await f.api.saveVectorPreset('向量本地');
    assert.equal(f.api.vectorRead().presets.length, 1); assert.equal(f.api.vectorRead().selectedPreset, 'preset-fixture');
    await f.api.updateVector({ model: 'another-model' }); assert.equal(f.api.vectorRead().selectedPreset, '');
    await f.api.loadVectorPreset('preset-fixture'); assert.equal(f.api.vectorRead().model, 'embed-fixture');
    await f.api.deleteVectorPreset('preset-fixture'); assert.deepEqual(f.api.vectorRead().presets, []);
    await f.api.updateRerank({ apiUrl: 'https://rank.example/v1', model: 'rank-fixture', topN: 3 });
    await f.api.saveRerankPreset('重排本地');
    assert.equal(f.api.rerankRead().presets.length, 1); assert.equal(f.api.vectorRead().presets.length, 0);
    await f.api.updateRerank({ topN: 2 }); await f.api.loadRerankPreset('preset-fixture'); assert.equal(f.api.rerankRead().topN, 3);
});

test('vector and rerank provider controls test explicit endpoints and discover model lists without changing settings', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1/embeddings', apiKey: 'vector-secret', model: 'embed-fixture' });
    await f.api.updateRerank({ apiUrl: 'https://rank.example/v1/rerank', apiKey: 'rank-secret', model: 'rank-fixture' });
    f.answer = path => path === '/api/backends/chat-completions/status' ? Response.json({ data: [{ id: 'one' }, { name: 'two' }, 'one'] })
        : path.endsWith('/rerank') ? Response.json({ results: [{ index: 0, relevance_score: 0.7 }] })
        : Response.json({ data: [{ index: 0, embedding: [1, 0, 0] }] });
    assert.deepEqual(await f.api.fetchVectorModels(), ['one', 'two']);
    assert.deepEqual(await f.api.fetchRerankModels(), ['one', 'two']);
    const vector = await f.api.testVectorConnection(), rerank = await f.api.testRerankConnection();
    assert.deepEqual([vector.ok, vector.provider, vector.dimensions, typeof vector.ms], [true, 'vector', 3, 'number'], 'the test really embeds and reports the dimension');
    assert.deepEqual([rerank.ok, rerank.provider, typeof rerank.ms], [true, 'rerank', 'number']);
    // 模型列表经 ST 后端查询（服务商的跨域设置挡不住），地址与 Key 走自定义渠道。
    assert.equal(f.calls[0].path, '/api/backends/chat-completions/status');
    assert.equal(f.calls[0].body.custom_url, 'https://vector.example/v1');
    assert.equal(JSON.parse(f.calls[0].body.custom_include_headers).Authorization, 'Bearer vector-secret');
    assert.equal(f.calls[1].body.custom_url, 'https://rank.example/v1');
    assert.equal(f.calls[2].path, 'https://vector.example/v1/embeddings');
    assert.equal(f.calls[3].path, 'https://rank.example/v1/rerank');
    assert.equal(f.calls[2].options.method, 'POST');
    assert.deepEqual(JSON.parse(f.calls[2].options.body), { model: 'embed-fixture', input: ['忆幕连接测试'] });
    assert.deepEqual(JSON.parse(f.calls[3].options.body), { model: 'rank-fixture', query: '忆幕连接测试', documents: ['忆幕连接测试'], top_n: 1 });
    assert.equal(f.api.vectorRead().model, 'embed-fixture');
    assert.equal(f.api.rerankRead().model, 'rank-fixture');
});

test('candidate request timeout is a shared account setting with a fifteen-second default', async () => {
    const f = fixture();
    assert.deepEqual(f.api.retrievalTimeoutRead(), { ms: 15000, seconds: 15, revision: 0 });
    await f.api.updateRetrievalTimeout(20);
    assert.deepEqual(f.api.retrievalTimeoutRead(), { ms: 20000, seconds: 20, revision: 1 });
    assert.equal(f.ctx.extensionSettings.yimu.retrievalTimeoutMs, 20000);
    assert.equal(f.saves.length, 1);
    assert.throws(() => f.api.updateRetrievalTimeout(4), /5—60 秒/);
    assert.throws(() => f.api.updateRetrievalTimeout(61), /5—60 秒/);
    await f.api.updateRetrievalTimeout('');
    assert.deepEqual(f.api.retrievalTimeoutRead(), { ms: 15000, seconds: 15, revision: 2 });
});

test('vector provider is quiet until URL and model exist and redacts endpoint failures', async () => {
    const f = fixture();
    assert.deepEqual(await f.api.vectorCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] }), []);
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', apiKey: 'vector-secret', model: 'embed-fixture' });
    f.answer = () => { throw Error('network https://vector.example/v1 with vector-secret'); };
    await assert.rejects(f.api.vectorCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] }), error => !error.message.includes('vector-secret') && !error.message.includes('vector.example'));
});

test('vector and rerank requests have a bounded wait and return a factual fallback reason', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', model: 'embed-fixture' });
    await f.api.updateRerank({ apiUrl: 'https://rank.example/v1', model: 'rank-fixture' });
    const hanging = async (_path, options) => new Promise((_resolve, reject) => {
        assert.ok(options.signal, 'candidate providers must receive a cancellable signal');
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    });
    const bounded = createApiSettings({ getContext: () => f.ctx, fetchImpl: hanging, retrievalTimeoutMs: 5 });
    await assert.rejects(bounded.vectorCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] }), /^Error: 向量接口在 \d+ 秒内没有返回，已回退关键词召回$/);
    await assert.rejects(bounded.rerankCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] }), /^Error: 重排接口在 \d+ 秒内没有返回，已保留当前顺序$/);
});

test('account API and vector writes serialize without dropping each other', async () => {
    const f = fixture();
    await Promise.all([
        f.api.update({ mode: 'external', apiUrl: 'https://summary.example/v1', model: 'summary-fixture' }),
        f.api.updateVector({ apiUrl: 'https://vector.example/v1', model: 'embed-fixture' }),
    ]);
    assert.equal(f.api.read().model, 'summary-fixture');
    assert.equal(f.api.vectorRead().model, 'embed-fixture');
    assert.equal(f.ctx.extensionSettings.yimu.api.model, 'summary-fixture');
    assert.equal(f.ctx.extensionSettings.yimu.vector.model, 'embed-fixture');
});

test('rerank provider settings are account-scoped and map OpenAI/Cohere-style results', async () => {
    const f = fixture();
    await f.api.updateRerank({ apiUrl: 'https://rank.example/v1/rerank', apiKey: 'rank-secret', model: 'rank-fixture', topN: 2 });
    assert.deepEqual(f.api.rerankRead(), { apiUrl: 'https://rank.example/v1', apiKey: 'rank-secret', model: 'rank-fixture', topN: 2, presets: [], selectedPreset: '', revision: 1 });
    assert.equal(f.ctx.extensionSettings.yimu.rerank.model, 'rank-fixture');
    f.answer = () => Response.json({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.2 }, { index: 9, relevance_score: 1 }] });
    const ranked = await f.api.rerankCandidates({ query: '当前', candidates: [{ id: 'a', text: '第一条' }, { id: 'b', text: '第二条' }] });
    assert.deepEqual(ranked.map(item => item.id), ['b', 'a']);
    assert.equal(f.calls.at(-1).path, 'https://rank.example/v1/rerank');
    assert.deepEqual(f.calls.at(-1).options.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer rank-secret' });
    assert.deepEqual(JSON.parse(f.calls.at(-1).options.body), { model: 'rank-fixture', query: '当前', documents: ['第一条', '第二条'], top_n: 2 });
    assert.equal('relevance_score' in ranked[0], false); assert.equal(typeof ranked[0].score, 'number');
});

test('rerank provider stays quiet until URL/model exist and redacts endpoint credentials', async () => {
    const f = fixture();
    assert.deepEqual(await f.api.rerankCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] }), []);
    assert.equal(f.calls.length, 0);
    await f.api.updateRerank({ apiUrl: 'https://rank.example/v1', apiKey: 'rank-secret', model: 'rank-fixture' });
    f.answer = () => { throw Error('network https://rank.example/v1 with rank-secret'); };
    await assert.rejects(f.api.rerankCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] }), error => !error.message.includes('rank-secret') && !error.message.includes('rank.example'));
});

test('rerank authorization retries once with a raw key after an auth rejection', async () => {
    const f = fixture(); await f.api.updateRerank({ apiUrl: 'https://rank.example/v1', apiKey: 'rank-secret', model: 'rank-fixture' });
    let attempts = 0;
    f.answer = () => {
        attempts++;
        if (attempts === 1) return new Response('', { status: 401 });
        return Response.json({ results: [{ index: 0, relevance_score: 0.8 }] });
    };
    const ranked = await f.api.rerankCandidates({ query: '当前', candidates: [{ id: 'a', text: '记忆' }] });
    assert.deepEqual(ranked.map(item => item.id), ['a']);
    assert.equal(attempts, 2); assert.equal(f.calls[0].options.headers.Authorization, 'Bearer rank-secret'); assert.equal(f.calls[1].options.headers.Authorization, 'rank-secret');
});

test('rerank settings validate bounded topN and preserve vector writes', async () => {
    const f = fixture();
    assert.throws(() => f.api.updateRerank({ topN: 0 }), /1—64/);
    assert.throws(() => f.api.updateRerank({ topN: 65 }), /1—64/);
    await Promise.all([
        f.api.updateRerank({ apiUrl: 'https://rank.example/v1', model: 'rank-fixture', topN: 4 }),
        f.api.updateVector({ apiUrl: 'https://vector.example/v1', model: 'embed-fixture' }),
    ]);
    assert.equal(f.api.rerankRead().model, 'rank-fixture'); assert.equal(f.api.vectorRead().model, 'embed-fixture');
    assert.equal(f.ctx.extensionSettings.yimu.rerank.model, 'rank-fixture'); assert.equal(f.ctx.extensionSettings.yimu.vector.model, 'embed-fixture');
});

test('generation-time similarity scores every slice, remembers slice vectors and only asks for what is new', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', apiKey: 'vector-secret', model: 'embed-fixture' });
    assert.equal((await f.api.vectorScores({ query: '', candidates: [{ id: 'a', text: '甲' }] })).size, 0);
    const table = { '当前': [1, 0], '下一句': [0, 1], '甲': [1, 0], '乙': [0, 1], '丙': [0.6, 0.8] };
    f.answer = (path, options) => Response.json({ data: JSON.parse(options.body).input.map((value, index) => ({ index, embedding: table[value] })) });
    const before = f.calls.length;
    const first = await f.api.vectorScores({ query: '当前', candidates: [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }] });
    assert.deepEqual([...first].map(([id, score]) => [id, Math.round(score * 100) / 100]), [['a', 1], ['b', 0]]);
    assert.deepEqual(f.calls.at(-1).body.input, ['当前', '甲', '乙']);
    const second = await f.api.vectorScores({ query: '下一句', candidates: [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }, { id: 'c', text: '丙' }] });
    assert.deepEqual(f.calls.at(-1).body.input, ['下一句', '丙'], 'known slices are not sent again');
    assert.deepEqual([...second].map(([id, score]) => [id, Math.round(score * 100) / 100]), [['a', 0], ['b', 1], ['c', 0.8]]);
    assert.equal(f.calls.length - before, 2);
    // 缺向量的切片超过一批（32 条）时，查询单独发、不等它们；切片另起一次在后台分批补，补完后下一轮只发查询。
    const many = Array.from({ length: 130 }, (_, index) => ({ id: `m${index}`, text: `片${index}` }));
    f.answer = (path, options) => Response.json({ data: JSON.parse(options.body).input.map((value, index) => ({ index, embedding: [1, 0] })) });
    const mark = f.calls.length;
    const wide = await f.api.vectorScores({ query: '当前', candidates: many });
    assert.ok(wide.size < 130, '本轮不等后台补完');
    for (let turn = 0; turn < 200 && f.calls.length - mark < 6; turn++) await new Promise(resolve => setTimeout(resolve, 5));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(f.calls.slice(mark).map(call => call.body.input.length).sort((x, y) => x - y), [1, 2, 32, 32, 32, 32]);
    assert.deepEqual(f.calls.slice(mark).find(call => call.body.input.length === 1).body.input, ['当前']);
    const settledAt = f.calls.length;
    const full = await f.api.vectorScores({ query: '当前', candidates: many });
    assert.equal(full.size, 130); assert.deepEqual(f.calls.slice(settledAt).map(call => call.body.input), [['当前']]);
    f.answer = () => new Response('nope', { status: 500 });
    await assert.rejects(f.api.vectorScores({ query: '又一句', candidates: [{ id: 'z', text: '新片' }] }), error => !error.message.includes('vector-secret'));
});

test('a remembered slice vector whose dimension no longer matches the query is dropped and asked for again', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', model: 'embed-fixture' });
    const inputs = () => f.calls.at(-1).body.input;
    // First reply: the query is two-dimensional, the slices three-dimensional. Nothing is comparable.
    f.answer = (path, options) => Response.json({ data: JSON.parse(options.body).input.map((value, index) => ({ index, embedding: index ? [1, 0, 0] : [1, 0] })) });
    const slices = [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }];
    assert.equal((await f.api.vectorScores({ query: '当前', candidates: slices })).size, 0);
    assert.deepEqual(inputs(), ['当前', '甲', '乙']);
    // The mismatched vectors must not stay remembered: the next round asks for both slices again and scores them.
    f.answer = (path, options) => Response.json({ data: JSON.parse(options.body).input.map((value, index) => ({ index, embedding: value === '乙' ? [0, 1] : [1, 0] })) });
    const next = await f.api.vectorScores({ query: '当前', candidates: slices });
    assert.deepEqual(inputs(), ['当前', '甲', '乙']);
    assert.deepEqual([...next], [['a', 1], ['b', 0]]);
    assert.equal(f.api.clearVectorCache(), 2);
});

test('a vector call the browser cannot complete goes through the Qianmu same-origin relay with the ST request headers', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/api/v3', apiKey: 'vector-secret', model: 'embed-fixture' });
    f.answer = (path, options) => {
        if (path !== '/api/plugins/qianmu-tts/retrieval/relay') throw new TypeError('Failed to fetch');
        const relayed = JSON.parse(options.body);
        if (relayed.authorization === 'Bearer vector-secret') return new Response(JSON.stringify({ error: { message: 'the API key format is incorrect' } }), { status: 401, headers: { 'x-qianmu-relay': 'upstream' } });
        return new Response(JSON.stringify({ data: JSON.parse(relayed.body).input.map((value, index) => ({ index, embedding: [1, 0] })) }), { headers: { 'x-qianmu-relay': 'upstream' } });
    };
    const scores = await f.api.vectorScores({ query: '当前', candidates: [{ id: 'a', text: '甲' }] });
    assert.equal(scores.get('a'), 1);
    const relayCalls = f.calls.filter(call => call.path === '/api/plugins/qianmu-tts/retrieval/relay');
    assert.deepEqual(relayCalls.map(call => [call.body.url, call.body.authorization]), [['https://vector.example/api/v3/embeddings', 'Bearer vector-secret'], ['https://vector.example/api/v3/embeddings', 'vector-secret']]);
    assert.equal(relayCalls[0].options.headers['X-CSRF-Token'], 'fixture');
});

test('two rounds asking for the same new slices share one request', async () => {
    const f = fixture();
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', model: 'embed-fixture' });
    let release; const gate = new Promise(resolve => { release = resolve; });
    f.answer = async (path, options) => { await gate; return Response.json({ data: JSON.parse(options.body).input.map((value, index) => ({ index, embedding: [1, 0] })) }); };
    const slices = [{ id: 'a', text: '甲' }, { id: 'b', text: '乙' }];
    const first = f.api.vectorScores({ query: '当前', candidates: slices }), second = f.api.vectorScores({ query: '下一句', candidates: slices });
    await new Promise(resolve => setTimeout(resolve, 5)); release();
    assert.equal((await first).size, 2); assert.equal((await second).size, 2);
    assert.deepEqual(f.calls.map(call => call.body.input), [['当前', '甲', '乙'], ['下一句']]);
});

test('vector dimensions are sent only when chosen, follow the model, and separate remembered vectors', async () => {
    const f = fixture();
    f.answer = (path, options) => { const body = JSON.parse(options.body); return Response.json({ data: body.input.map((_, index) => ({ index, embedding: Array.from({ length: body.dimensions || 4 }, (_, k) => k ? 0 : 1) })) }); };
    await f.api.updateVector({ apiUrl: 'https://vector.example/v1', apiKey: 'k', model: 'qwen3.7-text-embedding' });
    const slices = [{ id: 'a', text: '甲' }], bodies = () => f.calls.map(call => call.body);
    await f.api.vectorScores({ query: '问', candidates: slices });
    assert.equal('dimensions' in bodies().at(-1), false, '选默认时请求里不带维度');
    await f.api.updateVector({ dimensions: 1024 });
    await f.api.vectorScores({ query: '问', candidates: slices });
    assert.equal(bodies().at(-1).dimensions, 1024); assert.equal(bodies().at(-1).input.length, 1, '正是默认维度：旧向量照用');
    await f.api.updateVector({ dimensions: 512 });
    await f.api.vectorScores({ query: '问', candidates: slices });
    assert.equal(bodies().at(-1).dimensions, 512); assert.equal(bodies().at(-1).input.length, 2, '换了维度：切片重新算');
    await f.api.updateVector({ model: 'text-embedding-v4' }); assert.equal(f.api.vectorRead().dimensions, 512, '新型号也有这一档就留着');
    await f.api.updateVector({ model: 'some-other-model' }); assert.equal(f.api.vectorRead().dimensions, 0, '不认得的型号回到默认');
    assert.throws(() => f.api.updateVector({ dimensions: 9000 }), /维度须在/);
    await f.api.updateVector({ dimensions: 512 });
    f.answer = () => Response.json({ data: [{ index: 0, embedding: [1, 0, 0] }] });
    const tested = await f.api.testVectorConnection();
    assert.deepEqual([tested.dimensions, tested.requested], [3, 512], '接口没照办时如实报');
});

test('明确保存合并待写设置，只有匹配当前宿主的接口可跳过延迟', async () => {
    const { EventEmitter } = await import('node:events');
    for (const mode of ['immediate', 'otherHost', 'noCancel', 'unavailable', 'rejected']) {
        const events = new EventEmitter(), calls = [];
        const ctx = { extensionSettings: { yimu: { showShortcut: true } }, eventSource: events,
            eventTypes: { SETTINGS_UPDATED: 'saved' }, getRequestHeaders: () => ({}),
            saveSettingsDebounced() { calls.push('queue'); } };
        const writer = {
            saveSettingsDebounced: mode === 'otherHost' ? () => {} : ctx.saveSettingsDebounced,
            cancelDebounce: mode === 'noCancel' ? undefined : fn => calls.push(fn === ctx.saveSettingsDebounced ? 'cancel' : 'wrong'),
            async saveSettings() {
                calls.push('write');
                if (mode === 'rejected') throw new Error('private failure');
                events.emit('saved');
            },
        };
        const api = createApiSettings({ getContext: () => ctx, loadWriter: async () => {
            calls.push('load');
            if (mode === 'unavailable') throw new Error('unavailable');
            return writer;
        }, fetchImpl: async () => {
            calls.push('verify');
            return Response.json({ settings: JSON.stringify({ extension_settings: ctx.extensionSettings }) });
        } });
        await api.update(external);
        assert.deepEqual(calls, ['queue']);
        const before = ctx.extensionSettings.yimu;
        const saving = api.savePreset('自用');
        if (mode === 'rejected') {
            await assert.rejects(saving, /^Error: 连接设置未保存，请重试$/);
            assert.equal(ctx.extensionSettings.yimu, before);
            assert.deepEqual(calls, ['queue', 'load', 'cancel', 'write']);
        } else {
            if (mode !== 'immediate') {
                await new Promise(resolve => setImmediate(resolve));
                assert.deepEqual(calls, ['queue', 'load', 'queue']);
                events.emit('saved');
            }
            await saving;
            if (mode === 'immediate') assert.deepEqual(calls, ['queue', 'load', 'cancel', 'write', 'verify']);
            assert.equal(api.read().presets[0].apiUrl, external.apiUrl);
            assert.equal(ctx.extensionSettings.yimu.showShortcut, true);
        }
        assert.equal(events.listenerCount('saved'), 0);
    }
});

test('明确保存等待对应设置落盘，别的设置更新不能确认，四张卡同名覆盖后可重新读回', async () => {
    const { EventEmitter } = await import('node:events');
    for (const [key, change, save, read] of [
        ['api','update','savePreset','read'], ['letterApi','update','savePreset','read'],
        ['vector','updateVector','saveVectorPreset','vectorRead'], ['rerank','updateRerank','saveRerankPreset','rerankRead'],
    ]) {
        const events = new EventEmitter();
        const ctx = {extensionSettings:{}, eventSource:events, eventTypes:{SETTINGS_UPDATED:'saved'},saveSettingsDebounced(){},getRequestHeaders:()=>({})};
        let disk = {}, checks = 0;
        const options = {getContext:()=>ctx,slot:key,fetchImpl:async path=>{
            assert.equal(path,'/api/settings/get'); checks++;
            return Response.json({settings:JSON.stringify({extension_settings:disk})});
        }};
        const api = createApiSettings(options);
        for (const version of [1,2]) {
            await api[change]({apiUrl:'https://example.test/v'+version, ...(save==='savePreset'?{stream: version===2}:{})});
            let done = false;
            const pending = api[save]('自用').then(()=>{ done=true; });
            await new Promise(resolve=>setImmediate(resolve)); events.emit('saved');
            await new Promise(resolve=>setImmediate(resolve)); assert.equal(done,false);
            disk = structuredClone(ctx.extensionSettings); events.emit('saved'); await pending;
            assert.equal(events.listenerCount('saved'),0);
        }
        ctx.extensionSettings = structuredClone(disk);
        const config = createApiSettings(options)[read]();
        assert.equal(config.presets.length,1); assert.equal(config.presets[0].apiUrl,'https://example.test/v2');
        if (save==='savePreset') assert.equal(config.presets[0].stream,true);
        assert.equal(checks,4);
    }
});
