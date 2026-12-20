import test from 'node:test';
import assert from 'node:assert/strict';

// 「载入那一刻的 fetch」换成桩，先于忆幕模块记到共用符号上（真实页面里由千幕或 loader.mjs 一开头记）。
// 页面上当前的 fetch 也换成桩：之后再由「后装的扩展」在外面包一层，看哪些请求经过了它。
const loadedCalls = [], baseCalls = [];
const reply = () => new Response(JSON.stringify({ choices: [{ message: { content: '整理结果', reasoning_content: '先想一想' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 80, completion_tokens_details: { reasoning_tokens: 50 } } }), { headers: { 'content-type': 'application/json' } });
Object.defineProperty(globalThis, Symbol.for('qianmu-yimu.fetch'), { value: async (url, init) => { loadedCalls.push({ url: String(url), init }); return reply(); } });
globalThis.fetch = async url => { baseCalls.push(String(url)); return reply(); };
const { ownFetch } = await import('../yimu/own-fetch.mjs');
const { createHost } = await import('../yimu/host.mjs');

function wrapLater() {
    const under = globalThis.fetch, seen = [];
    const wrapper = function (url, init) { seen.push(String(url)); return under.apply(this, arguments); };
    globalThis.fetch = wrapper;
    return { seen, wrapper, restore: () => { globalThis.fetch = under; } };
}
const reset = () => { loadedCalls.length = 0; baseCalls.length = 0; };

function context(extra = {}) {
    return {
        mainApi: 'openai', extensionSettings: {},
        chatCompletionSettings: { chat_completion_source: 'custom', openai_max_context: 32768, openai_max_tokens: 1024 },
        getChatCompletionModel: () => 'fixture-model', getRequestHeaders: () => ({ 'X-CSRF-Token': 'fixture' }),
        async generateRaw() { assert.fail('跟随 ST 的聊天补全连接时不走 generateRaw'); },
        ...extra,
    };
}

test('Yimu requests use the fetch from load time, under a wrapper another extension adds later', async () => {
    reset(); const later = wrapLater();
    try {
        await ownFetch('/api/backends/chat-completions/generate', { method: 'POST', body: '{}' });
        assert.deepEqual(later.seen, []); assert.deepEqual(baseCalls, []);
        assert.equal(loadedCalls.length, 1);
    } finally { later.restore(); }
});

test('legacy profile requests still report what was sent and the reasoning ST handed back', async () => {
    reset(); const caller = new AbortController(), sent = [], replies = [];
    let seenSignal;
    const ctx = context({ extensionSettings: { yimu: { api: { mode: 'profile', profileId: 'p1', profileConfigured: true } } },
        ConnectionManagerRequestService: { async sendRequest(id, messages, maxTokens, options) { seenSignal = options.signal; return { content: '独立连接摘要', reasoning: '想过' }; } } });
    const host = createHost({ getContext: () => ctx });
    assert.equal(await host.generate('原文', { signal: caller.signal, onRequest: messages => sent.push(messages), onReply: value => replies.push(value) }), '独立连接摘要');
    assert.equal(seenSignal, caller.signal);
    assert.deepEqual(sent[0].map(message => message.role), ['system', 'user']); assert.equal(sent[0][1].content, '原文');
    assert.deepEqual(replies, [{ reasoning: '想过' }]);
});

test('following ST\'s chat completion connection: the official factory supplies settings, Yimu sends its own two messages itself', async () => {
    reset(); const later = wrapLater(), factory = [], sent = [], replies = [];
    const ctx = context({ ChatCompletionService: { async presetToGeneratePayload(settings, preset, overrides) {
        factory.push({ settings, overrides });
        return { ...overrides, chat_completion_source: settings.chat_completion_source, max_tokens: settings.openai_max_tokens, temperature: 0.7,
            messages: [...overrides.messages, { role: 'system', content: '工厂自带的内容' }] };
    } } });
    try {
        const host = createHost({ getContext: () => ctx });
        const text = await host.generate('原文', { onRequest: messages => sent.push(messages), onReply: value => replies.push(value) });
        assert.equal(text, '整理结果');
        assert.deepEqual(later.seen, []); assert.equal(loadedCalls.length, 1);
        const body = JSON.parse(loadedCalls[0].init.body);
        assert.equal(loadedCalls[0].url, '/api/backends/chat-completions/generate');
        assert.deepEqual(body.messages, sent[0], '发出去的就是报给日志的那两条，工厂自带的不发');
        assert.equal(body.model, 'fixture-model'); assert.equal(body.max_tokens, 1024); assert.equal(body.stream, false);
        assert.equal(loadedCalls[0].init.headers['X-CSRF-Token'], 'fixture');
        assert.notEqual(factory[0].settings, ctx.chatCompletionSettings, '传给工厂的是副本，ST 的设置不被改');
        assert.equal(replies[0].reasoning, '先想一想'); assert.equal(replies[0].usage.prompt_tokens, 120);
        // 文本补全连接只有 generateRaw 一条路。
        const raw = [];
        Object.assign(ctx, { mainApi: 'textgenerationwebui', async generateRaw(options) { raw.push(options); return '文本补全摘要'; } });
        assert.equal(await host.generate('原文', { onRequest: messages => sent.push(messages) }), '文本补全摘要');
        assert.equal(raw.length, 1); assert.equal(sent.length, 2);
    } finally { later.restore(); }
});
