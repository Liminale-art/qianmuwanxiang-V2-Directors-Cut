// Account-scoped ST settings only. Never put connection secrets in a memory document or backup.
import { summaryRequestBudget } from './budget.mjs';
import { normalizeVector, rankVectorCandidates, vectorDimensions, vectorIdentity, VECTOR_LIMITS } from './vector-contract.mjs';
import { resolveApiRoot, sendWithAuthFallback, sendWithStreamUsage, stProxyBody, proxyPayloadError, stBlockedPrivateAddress, describeHttpFailure, redactSecrets, parseModelList, probeConnection,
    chatPayload, probePayload } from './model-compat.mjs';
import { readModelResponse, modelCacheText } from './model-response.mjs';
import { embedTexts, rerankDocuments, createRetrievalRelay, clipTail } from './retrieval-compat.mjs';
import { ownFetch } from './own-fetch.mjs';

const DEFAULTS = Object.freeze({ mode: 'inherit', apiUrl: '', apiKey: '', model: '', models: [], profileId: '', profileModel: '', profileConfigured: false, qianmuPresetId: '',
    temperature: 1, maxTokens: 32000, contextTokens: 1000000, stream: false, presets: [], selectedPreset: '', revision: 0 });
const VECTOR_DEFAULTS = Object.freeze({ apiUrl: '', apiKey: '', model: '', dimensions: 0, presets: [], selectedPreset: '', revision: 0 });
const RERANK_DEFAULTS = Object.freeze({ apiUrl: '', apiKey: '', model: '', topN: 6, presets: [], selectedPreset: '', revision: 0 });
const DEFAULT_RETRIEVAL_TIMEOUT_MS = 15000;
const MIN_RETRIEVAL_TIMEOUT_SECONDS = 5;
const MAX_RETRIEVAL_TIMEOUT_SECONDS = 60;
const FIELDS = ['apiUrl', 'apiKey', 'model', 'temperature', 'maxTokens', 'contextTokens', 'stream'];
const CONNECTION_FIELDS = ['mode', ...FIELDS, 'profileId', 'profileModel', 'profileConfigured', 'qianmuPresetId'];
const VECTOR_FIELDS = ['apiUrl', 'apiKey', 'model', 'dimensions'];
const RERANK_FIELDS = ['apiUrl', 'apiKey', 'model', 'topN'];
const clone = value => structuredClone(value);
const text = value => typeof value === 'string' ? value.trim() : '';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new Error(message); };
const aborted = signal => { if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('忆幕任务已取消'); };

// 地址统一按 model-compat 规则（剥一个已知后缀、裸域名补 /v1、其余路径保留、结尾 # 原样使用），
// 错误文字保持忆幕原有说法。label 区分整理／向量／重排。
function checkedRoot(label, value) {
    const input = text(value), name = label ? `${label} API URL` : 'API URL';
    if (!input) fail(label ? `请填写${label} API URL` : '请填写 API URL');
    try { return resolveApiRoot(input); }
    catch (error) { fail(error?.code === 'MODEL_URL_INVALID' ? `${name} 格式无效` : `${name} 需为 HTTP 或 HTTPS 地址，不包含密码、查询参数或片段`); }
}
// 保存时写规范地址；结尾 # 一并保留，否则重读时会丢失“原样使用”。
const storedRoot = (label, value) => checkedRoot(label, value) + (text(value).endsWith('#') ? '#' : '');
const vectorRoot = value => storedRoot('向量', value);

function validateVector(patch) {
    if (!object(patch)) fail('向量连接设置无效');
    const out = {};
    for (const [key, value] of Object.entries(patch)) {
        if (!VECTOR_FIELDS.includes(key)) fail('未知的向量连接设置');
        if (key === 'apiUrl') out[key] = value === '' ? '' : vectorRoot(value);
        else if (key === 'dimensions') { if (!Number.isSafeInteger(value) || value < 0 || value > VECTOR_LIMITS.dimensions) fail(`向量维度须在 1—${VECTOR_LIMITS.dimensions} 之间`); out[key] = value; }
        else if (typeof value !== 'string' || value.length > (key === 'apiKey' ? 8192 : 2048) || /[\r\n\x00]/.test(value)) fail('向量连接内容无效');
        else out[key] = value.trim();
    }
    return out;
}

function presetName(value) {
    const name = text(value);
    if (!name || name.length > 120) fail('请输入 1—120 字的预设名称');
    return name;
}

function providerPresets(raw, fields, validate) {
    if (!Array.isArray(raw)) return [];
    return raw.map(item => {
        if (!object(item) || !text(item.id) || !text(item.name)) return null;
        try {
            const values = validate(Object.fromEntries(fields.map(key => [key, item[key]]).filter(([, value]) => value !== undefined)));
            return { id: text(item.id), name: text(item.name), ...values };
        } catch { return null; }
    }).filter(Boolean);
}

function savedVector(ctx) {
    const raw = ctx?.extensionSettings?.yimu?.vector;
    if (!object(raw)) return clone(VECTOR_DEFAULTS);
    const result = { ...clone(VECTOR_DEFAULTS), ...validateVector(Object.fromEntries(Object.entries(raw).filter(([key]) => VECTOR_FIELDS.includes(key)))) };
    result.presets = providerPresets(raw.presets, VECTOR_FIELDS, validateVector);
    result.selectedPreset = result.presets.some(item => item.id === raw.selectedPreset) ? text(raw.selectedPreset) : '';
    result.revision = Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
    return result;
}

const rerankRoot = value => storedRoot('重排', value);

function validateRerank(patch) {
    if (!object(patch)) fail('重排连接设置无效');
    const out = {};
    for (const [key, value] of Object.entries(patch)) {
        if (!RERANK_FIELDS.includes(key)) fail('未知的重排连接设置');
        if (key === 'apiUrl') out[key] = value === '' ? '' : rerankRoot(value);
        else if (key === 'topN') { if (!Number.isSafeInteger(value) || value < 1 || value > 64) fail('重排保留数须在 1—64 之间'); out[key] = value; }
        else if (typeof value !== 'string' || value.length > (key === 'apiKey' ? 8192 : 2048) || /[\r\n\x00]/.test(value)) fail('重排连接内容无效');
        else out[key] = value.trim();
    }
    return out;
}

function savedRerank(ctx) {
    const raw = ctx?.extensionSettings?.yimu?.rerank;
    if (!object(raw)) return clone(RERANK_DEFAULTS);
    const result = { ...clone(RERANK_DEFAULTS), ...validateRerank(Object.fromEntries(Object.entries(raw).filter(([key]) => RERANK_FIELDS.includes(key)))) };
    result.presets = providerPresets(raw.presets, RERANK_FIELDS, validateRerank);
    result.selectedPreset = result.presets.some(item => item.id === raw.selectedPreset) ? text(raw.selectedPreset) : '';
    result.revision = Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
    return result;
}

function savedRetrievalTimeout(ctx) {
    const raw = ctx?.extensionSettings?.yimu?.retrievalTimeoutMs;
    const ms = Number.isSafeInteger(raw) && raw >= MIN_RETRIEVAL_TIMEOUT_SECONDS * 1000 && raw <= MAX_RETRIEVAL_TIMEOUT_SECONDS * 1000
        ? raw : DEFAULT_RETRIEVAL_TIMEOUT_MS;
    const revision = Number.isSafeInteger(ctx?.extensionSettings?.yimu?.retrievalTimeoutRevision)
        && ctx.extensionSettings.yimu.retrievalTimeoutRevision >= 0 ? ctx.extensionSettings.yimu.retrievalTimeoutRevision : 0;
    return { ms, seconds: ms / 1000, revision };
}

// 生成前等向量的时长：到点没回来这一轮就按关键词排序。
export const SEMANTIC_WAIT = Object.freeze({ min: 1, max: 10, fallback: 3 });
function savedSemanticWait(ctx) {
    const raw = ctx?.extensionSettings?.yimu?.semanticWaitMs;
    const ms = Number.isSafeInteger(raw) && raw >= SEMANTIC_WAIT.min * 1000 && raw <= SEMANTIC_WAIT.max * 1000 ? raw : SEMANTIC_WAIT.fallback * 1000;
    return { ms, seconds: ms / 1000 };
}

function validateRetrievalTimeout(value) {
    const seconds = value === '' || value === undefined || value === null ? DEFAULT_RETRIEVAL_TIMEOUT_MS / 1000 : Number(value);
    if (!Number.isSafeInteger(seconds) || seconds < MIN_RETRIEVAL_TIMEOUT_SECONDS || seconds > MAX_RETRIEVAL_TIMEOUT_SECONDS) {
        fail(`候选请求超时时间须在 ${MIN_RETRIEVAL_TIMEOUT_SECONDS}—${MAX_RETRIEVAL_TIMEOUT_SECONDS} 秒之间`);
    }
    return seconds * 1000;
}

export const apiRoot = value => checkedRoot('', value);

function validate(patch) {
    if (!object(patch)) fail('连接设置无效');
    const out = {};
    for (const [key, value] of Object.entries(patch)) {
        if (!CONNECTION_FIELDS.includes(key)) fail('未知的连接设置');
        if (key === 'mode') { if (!['inherit', 'st', 'profile', 'qianmu', 'external'].includes(value)) fail('连接方式无效'); }
        else if (key === 'stream' || key === 'profileConfigured') { if (typeof value !== 'boolean') fail('连接开关设置无效'); }
        else if (key === 'temperature') { if (!Number.isFinite(value) || value < 0 || value > 2) fail('温度须在 0—2 之间'); }
        else if (key === 'maxTokens' || key === 'contextTokens') {
            if (!Number.isSafeInteger(value) || value < (key === 'contextTokens' ? 256 : 1) || value > 10000000) fail('Token 数值超出范围');
        } else if (typeof value !== 'string' || value.length > (key === 'apiKey' ? 8192 : 2048) || /[\r\n\x00]/.test(value)) fail('连接内容无效');
        out[key] = typeof value === 'string' ? value.trim() : value;
    }
    return out;
}

function savedConfig(ctx, slot = 'api') {
    const raw = ctx?.extensionSettings?.yimu?.[slot];
    if (!object(raw)) return clone(DEFAULTS);
    const settings = { ...clone(DEFAULTS), ...validate(Object.fromEntries(Object.entries(raw).filter(([key]) => CONNECTION_FIELDS.includes(key)))) };
    settings.models = Array.isArray(raw.models) ? [...new Set(raw.models.filter(value => typeof value === 'string' && value.length <= 2048))] : [];
    settings.presets = Array.isArray(raw.presets) ? raw.presets.filter(p => object(p) && text(p.id) && text(p.name)).map(p => ({
        id: text(p.id), name: text(p.name), ...validate(Object.fromEntries(FIELDS.filter(key => p[key] !== undefined).map(key => [key, p[key]]))),
    })) : [];
    settings.selectedPreset = text(raw.selectedPreset);
    settings.revision = Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
    return settings;
}

function errorText(error, config) {
    const message = typeof error === 'string' ? error : error?.message || '连接请求失败';
    let root = ''; try { root = resolveApiRoot(config.apiUrl); } catch {}
    return redactSecrets(message, [config.apiKey, config.apiUrl, root]).slice(0, 240);
}

// 共用解析器（OpenAI／SSE／reasoning／Anthropic／Gemini／Cohere）的失败，映射回忆幕原有的“未保存”说法。
const TRUNCATED = ['length', 'max_tokens', 'max_output_tokens', 'model_length'];
function summaryFailure(error, config) {
    if (error?.code === 'MODEL_OUTPUT_INCOMPLETE') {
        const reason = String(error.modelResponse?.finishReason || '').toLowerCase();
        if (TRUNCATED.includes(reason)) return '整理结果达到输出上限，未保存；请提高最大输出或缩小整理范围';
        return reason ? '服务未完整结束整理，结果未保存' : '连接提前结束，整理结果未完整确认';
    }
    if (error?.code === 'MODEL_PROTOCOL_ERROR') return config.stream ? '流式结果格式不完整，未保存' : '整理结果格式无效，未保存';
    return errorText(error, config);
}

// 只记录宿主页面已加载的同源模块 URL。独立包不依赖 ST 的文件目录，
// 不猜测带版本参数的入口，资源记录不可用时沿用上下文的保存队列。
function settingsWriterLoader() {
    const origin = globalThis.location?.origin;
    if (!origin) return null;
    const entry = Array.from(globalThis.document?.scripts || []).find(script =>
        script.type === 'module' && script.src === origin + '/script.js')?.src;
    const utils = globalThis.performance?.getEntriesByName?.(origin + '/scripts/utils.js', 'resource')
        ?.find(resource => resource.initiatorType === 'script')?.name;
    if (!entry || !utils) return null;
    return async () => {
        const [host, helpers] = await Promise.all([import(entry), import(utils)]);
        return { saveSettings: host.saveSettings, saveSettingsDebounced: host.saveSettingsDebounced, cancelDebounce: helpers.cancelDebounce };
    };
}

async function requestPresetSave(ctx, loadWriter, signal) {
    let writer;
    try { writer = await loadWriter?.(); } catch { /* 旧宿主仍走原有保存队列。 */ }
    if (signal.aborted) return;
    if (writer?.saveSettingsDebounced !== ctx.saveSettingsDebounced ||
        typeof writer.saveSettings !== 'function' || typeof writer.cancelDebounce !== 'function') {
        return ctx.saveSettingsDebounced();
    }
    // ST 立即保存会写入当前整份设置，合并仍在等待的输入，不再补发一次。
    writer.cancelDebounce(ctx.saveSettingsDebounced);
    return writer.saveSettings();
}

export function createApiSettings({ loadWriter = settingsWriterLoader(), getContext = () => globalThis.SillyTavern?.getContext?.(), fetchImpl = ownFetch,
    createId = () => globalThis.crypto.randomUUID(), statusTimeoutMs = 20000, retrievalTimeoutMs = undefined, relay = undefined, slot = 'api' } = {}) {
    // 直连向量／重排连不上（网络或跨域）时改经千幕同源服务中转；没装千幕或版本旧时中转报不可用，按直连的失败说。
    relay ??= createRetrievalRelay({ fetchImpl, headers: () => getContext()?.getRequestHeaders?.() || {} });
    const fixedCandidateTimeout = Number.isFinite(retrievalTimeoutMs) ? Math.max(1, Math.trunc(retrievalTimeoutMs)) : null;
    const listeners = new Set(); let saving = Promise.resolve();
    const context = () => getContext() || fail('ST 尚未准备好连接设置');
    const read = () => savedConfig(context(), slot);   // slot：整理用 api，写信用 letterApi，各存各的
    const vectorRead = () => savedVector(context());
    const rerankRead = () => savedRerank(context());
    const retrievalTimeoutRead = () => savedRetrievalTimeout(context());
    // Same account-owned apiProfiles used by the companion dialog. Never copy its credentials into yimu settings.
    const qianmuOwner = () => context().extensionSettings?.story_director_liminale;
    const qianmuProfiles = () => (Array.isArray(qianmuOwner()?.apiProfiles) ? qianmuOwner().apiProfiles : [])
        .filter(profile => object(profile) && text(profile.id)).map(profile => ({ id: text(profile.id), name: text(profile.name), model: text(profile.model) }));
    const livePreset = id => {
        const owner = qianmuOwner(), profile = (Array.isArray(owner?.apiProfiles) ? owner.apiProfiles : []).find(item => text(item?.id) === id);
        if (!profile) fail('所选千幕 API 预设已不存在，请重新选择');
        if (!text(profile.apiUrl) || !text(profile.model)) fail('所选千幕 API 预设缺少地址或模型，请在千幕中完善');
        return { owner, profile };
    };
    let presetSerial = 0;
    const presetTickets = new Map();
    const presetSignature = profile => JSON.stringify([profile.id, profile.apiUrl, profile.apiKey, profile.model, profile.temperature]);
    const notify = () => { for (const listener of listeners) { try { listener(); } catch {} } };
    // ST queues settings writes. Only an explicit preset save needs a durable
    // acknowledgement. An unrelated SETTINGS_UPDATED may arrive first.
    async function persist(ctx, before, owned, key, confirm, errorMessage) {
        const source = ctx.eventSource, event = (ctx.eventTypes || ctx.event_types)?.SETTINGS_UPDATED;
        const off = source?.removeListener || source?.off;
        const verify = confirm && event && source?.on && off;
        const failed = () => {
            if (ctx.extensionSettings.yimu === owned) ctx.extensionSettings.yimu = before;
            fail(errorMessage);
        };
        if (!verify) {
            ctx.extensionSettings.yimu = owned;
            let pending;
            try { pending = ctx.saveSettingsDebounced(); await pending; }
            catch { failed(); }
            if (confirm && !pending?.then) fail('当前 ST 无法确认预设已保存，请稍后核对');
            return;
        }
        const controller = new AbortController();
        let timer, acknowledge, rejectWrite, checking = false, again = false;
        const expected = owned[key];
        const confirmed = new Promise((resolve, reject) => { acknowledge = resolve; rejectWrite = reject; });
        const check = async () => {
            if (checking) { again = true; return; }
            checking = true;
            try {
                const response = await fetchImpl('/api/settings/get', { method: 'POST', headers: ctx.getRequestHeaders(),
                    body: '{}', cache: 'no-store', signal: controller.signal });
                if (!response.ok) return;
                const saved = JSON.parse((await response.json()).settings)?.extension_settings?.yimu?.[key];
                const id = expected.selectedPreset;
                const stored = saved?.presets?.find(p => p.id === id), preset = expected.presets.find(p => p.id === id);
                if (stored && preset && saved.selectedPreset === id && Object.keys(preset).every(field => preset[field] === stored[field])) acknowledge(true);
            } catch { /* Never report success from local state or reveal connection details. */ }
            finally { checking = false; if (again && !controller.signal.aborted) { again = false; void check(); } }
        };
        const changed = () => { void check(); };
        source.on(event, changed);
        ctx.extensionSettings.yimu = owned;
        try {
            timer = setTimeout(() => acknowledge(false), 10000);
            requestPresetSave(ctx, loadWriter, controller.signal).catch(rejectWrite);
            if (!await confirmed.catch(failed)) fail('未能确认预设已保存，请保留当前页面并重试');
        } finally {
            clearTimeout(timer); controller.abort();
            off.call(source, event, changed);
        }
    }
    const commit = (transform, confirm = false) => {
        const pending = saving.catch(() => {}).then(async () => {
            const ctx = context();
            if (!object(ctx.extensionSettings) || typeof ctx.saveSettingsDebounced !== 'function') fail('当前 ST 无法保存连接设置');
            const before = ctx.extensionSettings.yimu;
            const previous = object(before) ? before : {};
            const current = savedConfig(ctx, slot), next = transform(current);
            if (!next) return read();
            // Model discovery and saving a preset do not change the active connection.
            next.revision = current.revision + Number(CONNECTION_FIELDS.some(key => next[key] !== current[key]));
            await persist(ctx, before, { ...previous, [slot]: next }, slot, confirm, '连接设置未保存，请重试');
            notify(); return read();
        });
        saving = pending; return pending;
    };
    const commitVector = (transform, confirm = false) => {
        const pending = saving.catch(() => {}).then(async () => {
            const ctx = context();
            if (!object(ctx.extensionSettings) || typeof ctx.saveSettingsDebounced !== 'function') fail('当前 ST 无法保存向量设置');
            const before = ctx.extensionSettings.yimu;
            const previous = object(before) ? before : {};
            const current = savedVector(ctx), next = transform(current);
            if (!next) return vectorRead();
            next.revision = current.revision + Number(VECTOR_FIELDS.some(key => next[key] !== current[key]));
            await persist(ctx, before, { ...previous, vector: next }, 'vector', confirm, '向量设置未保存，请重试');
            notify(); return vectorRead();
        });
        saving = pending; return pending;
    };
    const commitRerank = (transform, confirm = false) => {
        const pending = saving.catch(() => {}).then(async () => {
            const ctx = context();
            if (!object(ctx.extensionSettings) || typeof ctx.saveSettingsDebounced !== 'function') fail('当前 ST 无法保存重排设置');
            const before = ctx.extensionSettings.yimu;
            const previous = object(before) ? before : {};
            const current = savedRerank(ctx), next = transform(current);
            if (!next) return rerankRead();
            next.revision = current.revision + Number(RERANK_FIELDS.some(key => next[key] !== current[key]));
            await persist(ctx, before, { ...previous, rerank: next }, 'rerank', confirm, '重排设置未保存，请重试');
            notify(); return rerankRead();
        });
        saving = pending; return pending;
    };
    // 向量是账户全局开的；个别聊天可以单独关掉。关掉的聊天记在 ST 的账户设置里（跟着账户走，换设备也在）。
    const chatMark = binding => `${binding?.avatar ?? ''}\n${binding?.file ?? ''}`;
    const vectorOffList = () => { const list = context().extensionSettings?.yimu?.vectorOffChats; return Array.isArray(list) ? list.filter(item => typeof item === 'string') : []; };
    const vectorChatOff = binding => { try { return Boolean(binding) && vectorOffList().includes(chatMark(binding)); } catch { return false; } };
    const setVectorChatOff = (binding, off) => {
        const pending = saving.catch(() => {}).then(async () => {
            const ctx = context();
            if (!object(ctx.extensionSettings) || typeof ctx.saveSettingsDebounced !== 'function') fail('当前 ST 无法保存候选请求设置');
            const before = ctx.extensionSettings.yimu, previous = object(before) ? before : {}, mark = chatMark(binding);
            const list = vectorOffList().filter(item => item !== mark);
            if (off) list.push(mark);
            const owned = { ...previous, vectorOffChats: list.slice(-500) };
            ctx.extensionSettings.yimu = owned;
            try { await ctx.saveSettingsDebounced(); }
            catch { if (ctx.extensionSettings.yimu === owned) ctx.extensionSettings.yimu = before; fail('这个聊天的向量开关没存成，请重试'); }
            notify(); return off;
        });
        saving = pending; return pending;
    };
    const semanticWaitRead = () => savedSemanticWait(context());
    const updateSemanticWait = value => {
        const seconds = value === '' || value === undefined || value === null ? SEMANTIC_WAIT.fallback : Number(value);
        if (!Number.isSafeInteger(seconds) || seconds < SEMANTIC_WAIT.min || seconds > SEMANTIC_WAIT.max) fail(`生成前等待向量的时间须在 ${SEMANTIC_WAIT.min}—${SEMANTIC_WAIT.max} 秒之间`);
        const pending = saving.catch(() => {}).then(async () => {
            const ctx = context();
            if (!object(ctx.extensionSettings) || typeof ctx.saveSettingsDebounced !== 'function') fail('当前 ST 无法保存候选请求设置');
            const before = ctx.extensionSettings.yimu, previous = object(before) ? before : {};
            if (savedSemanticWait(ctx).ms === seconds * 1000) return semanticWaitRead();
            const owned = { ...previous, semanticWaitMs: seconds * 1000 };
            ctx.extensionSettings.yimu = owned;
            try { await ctx.saveSettingsDebounced(); }
            catch { if (ctx.extensionSettings.yimu === owned) ctx.extensionSettings.yimu = before; fail('候选请求设置未保存，请重试'); }
            notify(); return semanticWaitRead();
        });
        saving = pending; return pending;
    };
    const updateRetrievalTimeout = value => {
        const milliseconds = validateRetrievalTimeout(value);
        const pending = saving.catch(() => {}).then(async () => {
            const ctx = context();
            if (!object(ctx.extensionSettings) || typeof ctx.saveSettingsDebounced !== 'function') fail('当前 ST 无法保存候选请求设置');
            const before = ctx.extensionSettings.yimu;
            const previous = object(before) ? before : {};
            const current = savedRetrievalTimeout(ctx);
            if (current.ms === milliseconds) return retrievalTimeoutRead();
            const owned = { ...previous, retrievalTimeoutMs: milliseconds, retrievalTimeoutRevision: current.revision + 1 };
            ctx.extensionSettings.yimu = owned;
            try { await ctx.saveSettingsDebounced(); }
            catch { if (ctx.extensionSettings.yimu === owned) ctx.extensionSettings.yimu = before; fail('候选请求设置未保存，请重试'); }
            notify(); return retrievalTimeoutRead();
        });
        saving = pending; return pending;
    };
    const update = patch => { const values = validate(patch); return commit(current => ({ ...current, ...values, selectedPreset: '' })); };
    function effectiveConnection(legacy = {}) {
        const config = read(), ctx = context();
        if (config.mode === 'external') return { mode: 'external', profileId: '', model: config.model,
            contextTokens: config.contextTokens, maxTokens: config.maxTokens, revision: config.revision };
        if (config.mode === 'qianmu') {
            if (!config.qianmuPresetId) fail('请选择千幕 API 预设');
            const live = livePreset(config.qianmuPresetId), ticket = ++presetSerial;
            presetTickets.set(ticket, { owner: live.owner, signature: presetSignature(live.profile), id: config.qianmuPresetId });
            if (presetTickets.size > 32) presetTickets.delete(presetTickets.keys().next().value);
            return { mode: 'qianmu', qianmuPresetId: config.qianmuPresetId, model: text(live.profile.model),
                contextTokens: config.contextTokens, maxTokens: config.maxTokens, revision: config.revision, presetTicket: ticket };
        }
        if (config.mode === 'profile' || config.mode === 'inherit' && text(legacy.profileId)) return { mode: 'profile',
            profileId: config.mode === 'profile' && config.profileConfigured ? config.profileId : text(legacy.profileId),
            model: config.mode === 'profile' && config.profileConfigured ? config.profileModel : text(legacy.model),
            contextTokens: 0, maxTokens: 2048, revision: config.revision };
        return { mode: 'st', profileId: '', model: config.mode === 'inherit' ? text(legacy.model) : '',
            contextTokens: Number(ctx.mainApi === 'openai' ? ctx.chatCompletionSettings?.openai_max_context : ctx.maxContext) || 0,
            maxTokens: Number(ctx.chatCompletionSettings?.openai_max_tokens) || 2048, revision: config.revision };
    }
    const assertCurrent = connection => {
        if (connection && read().revision !== connection.revision) fail('整理连接已变化，本次结果未采用');
        if (connection?.mode === 'qianmu') {
            const expected = presetTickets.get(connection.presetTicket), config = read();
            if (!expected || config.mode !== 'qianmu' || config.qianmuPresetId !== expected.id) fail('千幕 API 预设已变化，本次结果未采用');
            const live = livePreset(expected.id);
            if (expected.owner !== live.owner || expected.signature !== presetSignature(live.profile)) fail('千幕 API 预设已变化，本次结果未采用');
        }
    };
    // 经 ST custom 渠道代理。显式空 Authorization 防止 ST 当前生效的 Key 带到无 Key 的本地服务。
    // ST 非流式把上游失败包成 HTTP 200 + {error}，流式把 401 改成 400 并带原文；都读出正文再判断。
    // 鉴权被拒时只换裸 Key 重发一次（鉴权失败发生在生成之前，不计费）。
    async function request(path, config, body, signal) {
        aborted(signal);
        const root = apiRoot(config.apiUrl);
        const send = streamUsage => async authorization => {
            const response = await fetchImpl(path, { method: 'POST', cache: 'no-store', signal,
                headers: { ...context().getRequestHeaders?.(), 'Content-Type': 'application/json' },
                body: JSON.stringify(stProxyBody(root, authorization, body, { streamUsage })) });
            aborted(signal);
            if (!response.ok) {
                const raw = String(await response.text().catch(() => '')).trim(), blocked = stBlockedPrivateAddress(raw), detail = raw.slice(0, 200);
                throw Object.assign(new Error(blocked || (detail ? `${describeHttpFailure(response.status)} · ${detail}` : describeHttpFailure(response.status))), { status: response.status });
            }
            if (/json/i.test(response.headers?.get?.('content-type') || '')) {
                const problem = proxyPayloadError(await response.clone().json().catch(() => null), root);
                if (problem) { try { await response.body?.cancel(); } catch {} fail(problem); }
            }
            return response;
        };
        return sendWithStreamUsage(root, body?.stream === true, streamUsage => sendWithAuthFallback(config.apiKey, send(streamUsage)));
    }
    async function models(config, signal) {
        aborted(signal);
        const controller = new AbortController(), cancel = () => controller.abort(signal.reason);
        signal?.addEventListener('abort', cancel, { once: true });
        const timer = setTimeout(() => controller.abort(new Error('连接请求超时，请检查地址与服务状态')), statusTimeoutMs);
        try {
            const response = await request('/api/backends/chat-completions/status', config, {}, controller.signal);
            const list = parseModelList(await response.json().catch(() => null)); aborted(controller.signal);
            if (!list.length) fail('连接未返回可用的模型列表');
            return list;
        } catch (error) {
            if (controller.signal.aborted) throw new Error(errorText(controller.signal.reason, config));
            throw new Error(errorText(error, config));
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    }
    async function chatProbe(config, signal) {
        if (!text(config.model)) fail('请选择或填写整理模型');
        aborted(signal);
        const controller = new AbortController(), cancel = () => controller.abort(signal?.reason);
        signal?.addEventListener('abort', cancel, { once: true });
        const timer = setTimeout(() => controller.abort(new Error('连接请求超时，请检查地址与服务状态')), statusTimeoutMs);
        try {
            const response = await request('/api/backends/chat-completions/generate', config, probePayload(config.model), controller.signal);
            try { await response.body?.cancel?.(); } catch {}
            aborted(controller.signal);
        } catch (error) {
            if (controller.signal.aborted) throw new Error(errorText(controller.signal.reason, config));
            throw new Error(errorText(error, config));
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    }
    async function fetchModels({ signal } = {}) {
        await saving.catch(() => {}); const config = read();
        const list = await models(config, signal);
        await commit(current => {
            if (current.apiUrl !== config.apiUrl || current.apiKey !== config.apiKey) fail('连接已变化，请重新拉取模型');
            return { ...current, models: list };
        });
        return list;
    }
    // 先查模型目录；统一网关常在 /models 回 503/404 而 /chat/completions 可用，此时补一次 1 token 探测。
    // 超时、取消或连接已变化不补发。
    async function testConnection({ signal } = {}) {
        await saving.catch(() => {}); const config = read();
        const unchanged = () => { if (read().apiUrl !== config.apiUrl || read().apiKey !== config.apiKey) fail('连接已变化，请重新测试'); };
        try {
            const { scope } = await probeConnection({ model: config.model,
                listModels: async () => { const list = await models(config, signal); unchanged(); return list; },
                probe: () => chatProbe(config, signal),
                retryable: error => !signal?.aborted && !/超时|连接已变化/.test(String(error?.message || '')) });
            unchanged();
            return { ok: true, scope };
        } catch (error) { aborted(signal); throw new Error(errorText(error, config)); }
    }
    let lastCache = ''; // 最近一次整理请求的缓存命中读数（渠道没报则为空）
    async function generate(prompt, { connection, signal, systemPrompt = '', maxTokens, onChunk, onRequest, onReply } = {}) {
        await saving.catch(() => {}); let config = read();
        connection ||= config.mode === 'qianmu' ? effectiveConnection() : { revision: config.revision };
        assertCurrent(connection);
        if (!['external', 'qianmu'].includes(config.mode)) fail('当前未选择自定义 API 或千幕 API 预设');
        if (config.mode === 'qianmu') {
            const { profile } = livePreset(config.qianmuPresetId);
            config = { ...config, apiUrl: text(profile.apiUrl), apiKey: text(profile.apiKey), model: text(profile.model),
                temperature: Number.isFinite(profile.temperature) ? profile.temperature : DEFAULTS.temperature };
        }
        if (!text(config.model)) fail('请选择或填写整理模型');
        if (!text(prompt)) fail('没有可整理的聊天原文');
        const outputTokens = maxTokens === undefined ? config.maxTokens : Math.min(config.maxTokens, maxTokens);
        if (!Number.isSafeInteger(outputTokens) || outputTokens < 1) fail('整理输出长度无效');
        const messages = [{ role: 'system', content: String(systemPrompt) }, { role: 'user', content: prompt }];
        if (summaryRequestBudget(prompt, systemPrompt) + outputTokens > config.contextTokens) fail('整理内容超出此连接的上下文容量，请缩小整理范围或提高上下文 Token 数');
        onRequest?.(clone(messages));
        return settle(async () => {
            const response = await request('/api/backends/chat-completions/generate', config,
                chatPayload({ model: config.model, messages, temperature: config.temperature, maxTokens: outputTokens, stream: config.stream }), signal);
            let shown = '';
            const onDelta = full => { const delta = full.slice(shown.length); shown = full; if (delta) onChunk?.(delta, full); };
            return readModelResponse(response, { stream: config.stream, signal, onDelta });
        }, { signal, onReply, config, current: () => assertCurrent(connection || { revision: config.revision }) });
    }
    // 跟随 ST 当前的聊天补全连接：照 ST 官方的请求参数工厂取连接与采样设置（不动 ST 的设置），由忆幕自己发出。
    // 不用 generateRaw：它会触发 ST 的全局提示词与请求参数钩子，别的扩展在那里把整理请求当成正文改写（加提示词、改思考档位），
    // 回复也会被套上 ST 正则的「AI 输出」规则。
    function hostAvailable() {
        const ctx = getContext();
        return ctx?.mainApi === 'openai' && typeof ctx.ChatCompletionService?.presetToGeneratePayload === 'function'
            && typeof ctx.getChatCompletionModel === 'function' && !!ctx.chatCompletionSettings;
    }
    async function hostGenerate(prompt, { signal, systemPrompt = '', onRequest, onReply } = {}) {
        const ctx = context(), model = ctx.getChatCompletionModel();
        const messages = [{ role: 'system', content: String(systemPrompt) }, { role: 'user', content: prompt }];
        onRequest?.(clone(messages));
        return settle(async () => {
            const payload = await ctx.ChatCompletionService.presetToGeneratePayload(clone(ctx.chatCompletionSettings), {}, { model, messages: clone(messages), stream: false });
            aborted(signal);
            if (!payload || !Array.isArray(payload.messages) || !payload.model || !payload.chat_completion_source) fail('ST 未提供完整的连接设置，未发送整理请求');
            // 只借连接与采样设置；ST 对 o1 把 system 改成 user 这一处官方转换照留，其余一律用忆幕这两条消息。
            const converted = payload.messages;
            payload.messages = clone(messages).map((message, index) => {
                const item = converted[index];
                if (/^(openai\/)?o1/.test(model) && converted.length === messages.length && message.role === 'system' && item?.role === 'user' && item.content === message.content) message.role = 'user';
                return message;
            });
            payload.stream = false;
            const response = await fetchImpl('/api/backends/chat-completions/generate', { method: 'POST', cache: 'no-store', signal,
                headers: { ...ctx.getRequestHeaders?.(), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            return readModelResponse(response, { stream: false, signal });
        }, { signal, onReply, config: {}, current: () => {} });
    }
    // 读完回复后的共同判定与失败说法（自定义连接与跟随 ST 两条路共用）。
    async function settle(read, { signal, onReply, config, current }) {
        try {
            const reply = await read(), result = reply.text;
            lastCache = modelCacheText(reply.usage);
            onReply?.({ reasoning: reply.reasoning, usage: reply.usage });
            aborted(signal); current();
            if (!result.trim()) {
                // 只有思考、没有正文：把收到的思考留给日志，原因写明白，不笼统说「没有收到」。
                const empty = new Error(reply.reasoning ? '模型只返回了思考、没有正文，未保存；请提高最大输出或关闭思考' : '忆幕没有收到可用的整理结果');
                if (reply.reasoning) empty.received = `（模型的思考，不是正文）\n${reply.reasoning}`;
                throw empty;
            }
            return result;
        } catch (error) {
            aborted(signal);
            // 失败时把已经收到的内容带出去（被截断的半截正文、只有思考的回复），日志里才看得到「收到了什么」。
            const failure = new Error(summaryFailure(error, config)), partial = error?.modelResponse;
            if (partial) onReply?.({ reasoning: partial.reasoning, usage: partial.usage });
            const received = error?.received || partial?.text || (partial?.reasoning ? `（模型的思考，不是正文）\n${partial.reasoning}` : '');
            if (received) failure.received = String(received);
            throw failure;
        }
    }
    function savePreset(name) {
        const label = text(name); if (!label || label.length > 120) return Promise.reject(new Error('请输入 1—120 字的预设名称'));
        return commit(current => {
            const existing = current.presets.find(preset => preset.name === label), id = existing?.id || createId();
            const preset = { id, name: label, ...Object.fromEntries(FIELDS.map(key => [key, current[key]])) };
            return { ...current, selectedPreset: id, presets: existing ? current.presets.map(item => item.id === id ? preset : item) : [...current.presets, preset] };
        }, true);
    }
    const loadPreset = id => commit(current => {
        const preset = current.presets.find(item => item.id === id); if (!preset) fail('该连接预设已不存在');
        return { ...current, ...Object.fromEntries(FIELDS.map(key => [key, preset[key] ?? DEFAULTS[key]])), mode: 'external', selectedPreset: id, models: [] };
    });
    const deletePreset = id => commit(current => ({ ...current, presets: current.presets.filter(item => item.id !== id), selectedPreset: current.selectedPreset === id ? '' : current.selectedPreset }));
    const updateVector = patch => { const values = validateVector(patch); return commitVector(current => {
        const next = { ...current, ...values, selectedPreset: '' };
        // 换了型号：新型号认得原来的维度就留着，否则回到它自己的默认。
        if (next.model !== current.model && !('dimensions' in values) && !vectorDimensions(next.model).options.includes(next.dimensions)) next.dimensions = 0;
        return next;
    }); };
    const updateRerank = patch => { const values = validateRerank(patch); return commitRerank(current => ({ ...current, ...values, selectedPreset: '' })); };
    const saveVectorPreset = name => {
        const label = presetName(name);
        return commitVector(current => {
            const existing = current.presets.find(item => item.name === label), id = existing?.id || createId();
            const preset = { id, name: label, ...Object.fromEntries(VECTOR_FIELDS.map(key => [key, current[key]])) };
            return { ...current, selectedPreset: id, presets: existing ? current.presets.map(item => item.id === id ? preset : item) : [...current.presets, preset] };
        }, true);
    };
    const loadVectorPreset = id => commitVector(current => {
        const preset = current.presets.find(item => item.id === id); if (!preset) fail('该向量预设已不存在');
        return { ...current, ...Object.fromEntries(VECTOR_FIELDS.map(key => [key, preset[key] ?? VECTOR_DEFAULTS[key]])), selectedPreset: id };
    });
    const deleteVectorPreset = id => commitVector(current => ({ ...current, presets: current.presets.filter(item => item.id !== id), selectedPreset: current.selectedPreset === id ? '' : current.selectedPreset }));
    const saveRerankPreset = name => {
        const label = presetName(name);
        return commitRerank(current => {
            const existing = current.presets.find(item => item.name === label), id = existing?.id || createId();
            const preset = { id, name: label, ...Object.fromEntries(RERANK_FIELDS.map(key => [key, current[key]])) };
            return { ...current, selectedPreset: id, presets: existing ? current.presets.map(item => item.id === id ? preset : item) : [...current.presets, preset] };
        }, true);
    };
    const loadRerankPreset = id => commitRerank(current => {
        const preset = current.presets.find(item => item.id === id); if (!preset) fail('该重排预设已不存在');
        return { ...current, ...Object.fromEntries(RERANK_FIELDS.map(key => [key, preset[key] ?? (key === 'topN' ? RERANK_DEFAULTS.topN : '')])), selectedPreset: id };
    });
    const deleteRerankPreset = id => commitRerank(current => ({ ...current, presets: current.presets.filter(item => item.id !== id), selectedPreset: current.selectedPreset === id ? '' : current.selectedPreset }));
    // 向量与重排由浏览器直连服务商；分批（一次至多 32 条）、限长、超时、重试、改走千幕同源中转与错误说法都在 retrieval-compat。
    // 每个请求的等待上限是「候选请求超时时间」；测试连接用状态请求的上限。
    const candidateTimeout = () => fixedCandidateTimeout ?? retrievalTimeoutRead().ms;
    const providerOptions = (kind, config, signal, timeoutMs) => {
        const label = kind === 'vector' ? '向量' : '重排', root = checkedRoot(label, config.apiUrl);
        return { root, apiKey: config.apiKey, model: config.model, fetchImpl, relay, timeoutMs, signal, ...(kind === 'vector' ? { dimensions: config.dimensions } : {}), label: `${label}接口`, secrets: [config.apiUrl, root] };
    };
    // 模型列表经 ST 后端代为查询（与整理连接同一条路），不受服务商跨域设置影响。
    async function fetchProviderModels(kind, { signal } = {}) {
        const config = kind === 'vector' ? vectorRead() : rerankRead();
        if (!config.apiUrl) fail(kind === 'vector' ? '请填写向量 API URL' : '请填写重排 API URL');
        checkedRoot(kind === 'vector' ? '向量' : '重排', config.apiUrl);
        return models({ apiUrl: config.apiUrl, apiKey: config.apiKey }, signal);
    }
    // 测试连接真的发一次向量／重排请求，报出维度与用时；失败时是服务商给的原因。
    async function testProviderConnection(kind, { signal } = {}) {
        const config = kind === 'vector' ? vectorRead() : rerankRead();
        if (!config.apiUrl) fail(kind === 'vector' ? '请填写向量 API URL' : '请填写重排 API URL');
        if (!config.model) fail(kind === 'vector' ? '请填写向量模型' : '请填写重排模型');
        const options = providerOptions(kind, config, signal, statusTimeoutMs), began = Date.now();
        try {
            if (kind === 'vector') {
                const [vector] = await embedTexts({ ...options, texts: ['忆幕连接测试'] });
                if (!vector) fail('向量接口的返回里没有向量');
                return { ok: true, provider: kind, dimensions: vector.length, ...(config.dimensions && config.dimensions !== vector.length ? { requested: config.dimensions } : {}), ms: Date.now() - began };
            }
            const rows = await rerankDocuments({ ...options, endpoint: `${options.root}/rerank`, query: '忆幕连接测试', documents: ['忆幕连接测试'], topN: 1 });
            if (!rows.length) fail('重排接口的返回里没有排序结果');
            return { ok: true, provider: kind, ms: Date.now() - began };
        } catch (error) { aborted(signal); throw new Error(errorText(error, config)); }
    }
    const fetchVectorModels = options => fetchProviderModels('vector', options);
    const fetchRerankModels = options => fetchProviderModels('rerank', options);
    const testVectorConnection = options => testProviderConnection('vector', options);
    const testRerankConnection = options => testProviderConnection('rerank', options);
    // 切片的向量按「接口＋模型＋正文」记在内存里，整理时取候选与生成时排序共用；正在请求的同一段正文不重复请求。
    // 接上账户里的向量索引（attachVectorStore）后，内存里没有的先去索引里找，新算出来的也记进索引：重开页面、换设备都不必重算。
    // 带查询时查询排在最前、截最后 2000 字。单独一条被服务拒收时只这一条没有向量，十分钟内不再发它。
    const vectorCache = new Map(), vectorPending = new Map(), vectorRefused = new Map();
    const VECTOR_CACHE_MAX = 4000, QUERY_WITH_MISSING = 32;
    let vectorStore = null;
    const keyFor = config => value => `${config.apiUrl}\n${vectorIdentity(config)}\n${value}`;
    async function recallStored(config, texts) {
        const keyOf = keyFor(config), missing = [...new Set(texts)].filter(value => !vectorCache.has(keyOf(value)));
        if (!vectorStore || !missing.length) return;
        let found;
        try { found = await vectorStore.lookup(vectorIdentity(config), missing); }
        catch (error) { console.warn('[忆幕] 存下的向量没读出来，这些切片重新算', error); return; }
        for (const [value, vector] of found) vectorCache.set(keyOf(value), Array.from(vector));
    }
    // query 为 null 时只算切片（同步用）；background 里的切片另起一次请求、不等它。
    async function embedWithQuery(config, query, texts, signal, { timeoutMs = candidateTimeout(), onProgress, retry = true } = {}) {
        const keyOf = keyFor(config), asking = query !== null, lead = asking ? 1 : 0;
        await recallStored(config, texts);
        aborted(signal);
        const refusedRecently = value => Date.now() - (vectorRefused.get(keyOf(value)) || 0) < 600000;
        const unknown = [...new Set(texts)].filter(value => !vectorCache.has(keyOf(value)) && !refusedRecently(value));
        const waiting = [...new Set(unknown.filter(value => vectorPending.has(keyOf(value))).map(value => vectorPending.get(keyOf(value))))];
        const fresh = unknown.filter(value => !vectorPending.has(keyOf(value)));
        let queryVector = null;
        if (asking || fresh.length) {
            let done = 0;
            const job = embedTexts({ ...providerOptions('vector', config, signal, timeoutMs), retry, texts: [...(asking ? [clipTail(query)] : []), ...fresh],
                onBatch: (indices, vectors) => indices.forEach((index, k) => {
                    if (index < lead) return;
                    const value = fresh[index - lead], vector = normalizeVector(vectors[k]);
                    if (!vector) return;
                    vectorCache.set(keyOf(value), vector); done++;
                    vectorStore?.remember(vectorIdentity(config), value, vector).catch(error => console.warn('[忆幕] 新算的向量没记进索引', error));
                    onProgress?.(done, fresh.length);
                }),
                onItemError: (index, error) => { if (index < lead) throw error; vectorRefused.set(keyOf(fresh[index - lead]), Date.now()); if (vectorRefused.size > 500) vectorRefused.delete(vectorRefused.keys().next().value); } });
            for (const value of fresh) vectorPending.set(keyOf(value), job);
            try { const vectors = await job; if (asking) queryVector = normalizeVector(vectors[0]); }
            finally { for (const value of fresh) if (vectorPending.get(keyOf(value)) === job) vectorPending.delete(keyOf(value)); }
        }
        await Promise.allSettled(waiting);
        while (vectorCache.size > VECTOR_CACHE_MAX) vectorCache.delete(vectorCache.keys().next().value);
        if (asking && !queryVector) fail('向量接口未返回有效查询向量');
        return { queryVector, vectorOf: value => vectorCache.get(keyOf(value)), forget: value => vectorCache.delete(keyOf(value)),
            refused: value => refusedRecently(value) };
    }
    const semanticPool = candidates => (Array.isArray(candidates) ? candidates : []).filter(candidate => candidate?.id && text(candidate.text))
        .map(candidate => ({ id: String(candidate.id), text: text(candidate.text) }));
    // 把还没有向量的切片补算出来并记进索引，不带查询。返回这批切片里有向量的条数与被服务拒收的条数。
    async function vectorSync({ candidates = [], signal, onProgress } = {}) {
        const config = vectorRead(), texts = [...new Set(semanticPool(candidates).map(candidate => candidate.text))];
        if (!config.apiUrl || !config.model) fail('请先填好向量 API URL 与模型');
        if (!texts.length) return { total: 0, indexed: 0, refused: 0, model: config.model };
        let found;
        try {
            await recallStored(config, texts);
            const have = texts.filter(value => vectorCache.has(keyFor(config)(value))).length;
            found = await embedWithQuery(config, null, texts, signal, { onProgress: (done, fresh) => onProgress?.(have + done, texts.length, fresh) });
        } catch (error) { aborted(signal); throw new Error(errorText(error, config)); }
        aborted(signal);
        await vectorStore?.flush();
        return { total: texts.length, indexed: texts.filter(value => found.vectorOf(value)).length, refused: texts.filter(value => !found.vectorOf(value) && found.refused(value)).length, model: config.model };
    }
    // 这批切片里已有向量的条数：只看内存与索引，不发请求。
    async function vectorCoverage({ candidates = [] } = {}) {
        const config = vectorRead(), pool = semanticPool(candidates), texts = [...new Set(pool.map(candidate => candidate.text))];
        if (!config.apiUrl || !config.model || !texts.length) return { total: texts.length, indexed: 0, model: config.model || '', missing: pool.map(candidate => candidate.id) };
        await recallStored(config, texts);
        const keyOf = keyFor(config);
        return { total: texts.length, indexed: texts.filter(value => vectorCache.has(keyOf(value))).length, model: config.model,
            missing: pool.filter(candidate => !vectorCache.has(keyOf(candidate.text))).map(candidate => candidate.id) };
    }
    const clearVectorCache = () => { const size = vectorCache.size; vectorCache.clear(); vectorRefused.clear(); return size; };
    async function vectorCandidates({ query = '', candidates = [], limit = 6, signal } = {}) {
        const config = vectorRead();
        const safeQuery = text(query);
        const safeCandidates = (Array.isArray(candidates) ? candidates : []).filter(candidate => candidate?.id && text(candidate.text)).slice(0, 64).map(candidate => ({
            id: String(candidate.id), text: text(candidate.text), title: text(candidate.title), start: candidate.start, end: candidate.end,
        }));
        if (!safeQuery || !safeCandidates.length) return [];
        if (!config.apiUrl || !config.model) return [];
        try {
            const { queryVector, vectorOf } = await embedWithQuery(config, safeQuery, safeCandidates.map(candidate => candidate.text), signal);
            aborted(signal);
            const ranked = rankVectorCandidates(safeCandidates.map(candidate => ({ ...candidate, vector: vectorOf(candidate.text) })), queryVector, { limit });
            if (!ranked.length) fail('向量接口未返回可比较的候选向量');
            return ranked;
        } catch (error) {
            aborted(signal);
            throw new Error(`${errorText(error, config)}，已回退关键词召回`);
        }
    }
    // 生成时排序用：只算相似度、不取前几名。
    async function vectorScores({ query = '', candidates = [], signal, queryVector: sharedVector = null, retry = true } = {}) {
        const config = vectorRead(), scores = new Map();
        const safeQuery = text(query);
        const pool = (Array.isArray(candidates) ? candidates : []).filter(candidate => candidate?.id && text(candidate.text))
            .map(candidate => ({ id: String(candidate.id), text: text(candidate.text) }));
        if (!safeQuery || !pool.length || !config.apiUrl || !config.model) return scores;
        let found, shared = null;
        try {
            // 伴读用的是同一个接口、模型与维度时，这句话的向量由它算好给过来，不再算第二次。
            shared = typeof sharedVector === 'function' ? sharedVector({ root: checkedRoot('向量', config.apiUrl), model: config.model, dimensions: config.dimensions || 0 }) : null;
            shared?.catch?.(() => {});
            const asking = shared ? null : safeQuery;
            // 生成前只等查询这一条：缺向量的切片不多（一批以内）就跟着查询一起发，多了另起一次在后台补，本轮先用已有的。
            const texts = pool.map(candidate => candidate.text), keyOf = keyFor(config);
            await recallStored(config, texts);
            const missing = [...new Set(texts)].filter(value => !vectorCache.has(keyOf(value)));
            if (missing.length > QUERY_WITH_MISSING) {
                embedWithQuery(config, null, texts, undefined).then(() => vectorStore?.flush(), error => console.warn('[忆幕] 后台补向量没有完成', error));
                found = await embedWithQuery(config, asking, [], signal, { retry });
            } else found = await embedWithQuery(config, asking, texts, signal, { retry });
            if (shared) { found = { ...found, queryVector: normalizeVector(await shared) }; if (!found.queryVector) fail('向量接口未返回有效查询向量'); }
        }
        catch (error) { aborted(signal); throw new Error(`${errorText(error, config)}，已回退关键词排序`); }
        const { queryVector, vectorOf, forget } = found;
        for (const candidate of pool) {
            const vector = vectorOf(candidate.text);
            if (vector && vector.length === queryVector.length) scores.set(candidate.id, vector.reduce((sum, value, index) => sum + value * queryVector[index], 0));
            // 维度与本轮查询对不上的旧向量（同一地址与模型名下换了维度）不留：否则它永远不会被重新请求，这条切片就一直没有相似度。
            else if (vector) forget(candidate.text);
        }
        return scores;
    }
    async function rerankCandidates({ query = '', candidates = [], limit = 6, signal, retry = true } = {}) {
        const config = rerankRead();
        const safeQuery = text(query);
        const safeCandidates = (Array.isArray(candidates) ? candidates : []).filter(candidate => candidate?.id && text(candidate.text)).slice(0, 64).map(candidate => ({
            id: String(candidate.id), text: text(candidate.text), title: text(candidate.title), start: candidate.start, end: candidate.end,
        }));
        if (!safeQuery || !safeCandidates.length) return [];
        if (!config.apiUrl || !config.model) return [];
        const topN = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : config.topN, config.topN, 64));
        try {
            const options = providerOptions('rerank', config, signal, candidateTimeout());
            const rows = await rerankDocuments({ ...options, retry, endpoint: `${options.root}/rerank`, query: safeQuery, documents: safeCandidates.map(candidate => candidate.text), topN });
            aborted(signal);
            const ranked = rows.map(row => ({ id: safeCandidates[row.index].id, score: row.score }));
            if (!ranked.length) fail('重排接口未返回有效候选');
            return ranked;
        } catch (error) {
            aborted(signal);
            throw new Error(`${errorText(error, config)}，已保留当前顺序`);
        }
    }
    return { read, update, effectiveConnection, assertCurrent, generate, hostAvailable, hostGenerate, lastCache: () => lastCache, clearVectorCache, attachVectorStore: store => { vectorStore = store || null; }, vectorSync, vectorCoverage, fetchModels, testConnection, savePreset, loadPreset, deletePreset, qianmuProfiles,
        vectorRead, updateVector, saveVectorPreset, loadVectorPreset, deleteVectorPreset, vectorCandidates, vectorScores,
        fetchVectorModels, testVectorConnection,
        rerankRead, updateRerank, saveRerankPreset, loadRerankPreset, deleteRerankPreset, rerankCandidates,
        fetchRerankModels, testRerankConnection,
        retrievalTimeoutRead, updateRetrievalTimeout, semanticWaitRead, updateSemanticWait, vectorChatOff, setVectorChatOff,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
}
