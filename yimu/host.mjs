// The only ST-facing layer. No direct chat writes, global connection switches or fetch patches.
import { DEFAULTS, shownFloor, fingerprintMessages } from './contract.mjs';
import { buildBudgetedMessages, captureCore, payloadSupport, summaryRequestBudget, SUMMARY_SYSTEM } from './budget.mjs';
import { createApiSettings } from './api-settings.mjs';
import { ownFetch } from './own-fetch.mjs';
import { createGrowthLore } from './growth-lore.mjs';
import { createFloorCounter } from './floor-count.mjs';

export const MEMORY_PROMPT_KEY = 'yimu-memory';
export const HEART_PROMPT_KEY = 'yimu-heart';
// Fixed identity boundary. The editable persona and request guidance are
// composed from prompt-settings.mjs; the machine protocol is appended separately.
const EVENTS = [
    'CHAT_CHANGED', 'CHAT_LOADED', 'CHAT_RENAMED', 'CHAT_DELETED',
    'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED',
    'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED',
    'GENERATION_STARTED', 'GENERATION_AFTER_COMMANDS', 'GENERATION_STOPPED', 'GENERATION_ENDED',
    'WORLDINFO_ENTRIES_LOADED', 'WORLD_INFO_ACTIVATED', 'WORLDINFO_UPDATED', 'WORLDINFO_SETTINGS_UPDATED',
    'GENERATE_AFTER_DATA', 'CHAT_COMPLETION_PROMPT_READY', 'CHAT_COMPLETION_SETTINGS_READY',
];
const CLEAR_EVENTS = new Set(['CHAT_CHANGED', 'CHAT_LOADED', 'CHAT_DELETED', 'GENERATION_STARTED', 'GENERATION_STOPPED', 'GENERATION_ENDED']);
const GENERATION_TYPES = new Set(['normal', 'swipe', 'regenerate']);
const clone = value => structuredClone(value);
const text = value => typeof value === 'string' ? value.trim() : '';
const aborted = signal => {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('忆幕任务已取消');
};

function bindingOf(ctx) {
    if (!ctx || ctx.groupId !== undefined && ctx.groupId !== null && ctx.groupId !== '') {
        throw new Error('忆幕首版仅支持单人聊天');
    }
    const character = ctx.characters?.[ctx.characterId];
    const binding = {
        avatar: text(character?.avatar),
        file: text(ctx.chatId || ctx.getCurrentChatId?.()),
        integrity: text(ctx.chatMetadata?.integrity),
    };
    if (!binding.avatar || !binding.file || !Array.isArray(ctx.chat)) throw new Error('请先打开一个角色的聊天');
    if (!binding.integrity) throw new Error('当前聊天尚无稳定的来源标识，请先完成 ST 的聊天保存');
    return binding;
}

function sameBinding(a, b) {
    return !!a && !!b && a.avatar === b.avatar && a.file === b.file && a.integrity === b.integrity;
}

function sameMessages(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

const plainObject = value => value !== null && typeof value === 'object'
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const orderedJson = value => JSON.stringify(value, (_key, item) => plainObject(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

function sameMetadata(a, b) {
    const comparable = metadata => {
        if (!plainObject(metadata) || !plainObject(metadata.timedWorldInfo)) return metadata;
        const timed = { ...metadata.timedWorldInfo }, result = { ...metadata };
        // ST initializes these empty maps even for a prompt preview. Only their
        // empty shape is disposable; real timers and unknown fields must match.
        for (const key of ['sticky', 'cooldown']) {
            if (plainObject(timed[key]) && Object.keys(timed[key]).length === 0) delete timed[key];
        }
        if (Object.keys(timed).length) result.timedWorldInfo = timed;
        else delete result.timedWorldInfo;
        return result;
    };
    return orderedJson(comparable(a)) === orderedJson(comparable(b));
}

// 聊天快照按条复用。每次取快照仍把每条消息序列化一遍来核对它有没有变（ST 会原地改写消息），
// 没变的直接复用上次那份只读副本，变了的才重新生成；一轮生成里十来次快照不再各自深拷贝整段聊天。
// 副本是冻结的：快照只供读取，任何改写都会当场报错，而不是悄悄污染后续快照。
const snapshotCopies = new WeakMap();
const deepFreeze = value => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const key of Object.keys(value)) deepFreeze(value[key]); }
    return value;
};
function snapshotMessages(chat) {
    return Array.from(chat, message => {
        if (message === null || typeof message !== 'object') return message;
        const serialized = JSON.stringify(message), known = snapshotCopies.get(message);
        if (known?.serialized === serialized) return known.copy;
        const copy = deepFreeze(JSON.parse(serialized));
        snapshotCopies.set(message, { serialized, copy });
        return copy;
    });
}

function hasToolMessage(message) {
    return message?.role === 'tool' || Array.isArray(message?.extra?.tool_invocations)
        || Array.isArray(message?.tool_calls) || message?.tool_call_id != null;
}

const generationType = type => type || 'normal';

function routeOf(ctx) {
    const settings = ctx.chatCompletionSettings;
    return {
        mainApi: text(ctx.mainApi), source: text(settings?.chat_completion_source),
        model: text(ctx.getChatCompletionModel?.()),
        context: Number(settings?.openai_max_context), response: Number(settings?.openai_max_tokens),
        names: Number(settings?.names_behavior ?? 0), userName: text(ctx.name1),
    };
}

/** Construct an adapter with an injectable, current-context reader for isolated tests. */
export function createHost({
    getContext = () => globalThis.SillyTavern?.getContext?.(),
    onError = () => {},
    fetcher = ownFetch,
    document = globalThis.document,
} = {}) {
    let generation = 0;
    // 楼层计数：只数数，不读内容；与千幕共用酒馆账户设置里的同一份。只在打开心迹页时才去数——
    // 不放进 snapshot：那是生成前也要走的读路径，不该顺带发请求、存设置。
    const floorCounter = createFloorCounter({ getContext, fetch: fetcher });
    /** 当前聊天与这个角色的楼层数；其他聊天窗口的条数取回来后再用 onUpdate 报一次。 */
    function floors(onUpdate) {
        const now = floorCounter.touch();
        if (now) floorCounter.sync().then(changed => { if (changed) onUpdate?.(floorCounter.touch()); }, () => {});
        return now;
    }
    let generating = false, opening = null, recentStory = null;
    const sessions = new WeakMap(), promoteFinalListeners = new Set();
    const connectionApi = createApiSettings({ getContext, fetchImpl: fetcher });
    const letterApi = createApiSettings({ getContext, fetchImpl: fetcher, slot: 'letterApi' });

    function context() {
        const ctx = getContext();
        if (!ctx) throw new Error('当前 ST 尚未准备好忆幕所需接口');
        return ctx;
    }

    async function snapshot() {
        const ctx = context();
        const binding = bindingOf(ctx);
        return {
            binding,
            messages: snapshotMessages(ctx.chat),
            name: text(ctx.characters?.[ctx.characterId]?.name || ctx.name2),
            userName: text(ctx.name1),
            // 原图，不走酒馆的缩略图：缩略图放大到心迹页的片头会糊成一团。
            avatarUrl: binding.avatar ? `/characters/${String(binding.avatar).split('/').map(encodeURIComponent).join('/')}` : '',
            mainApi: text(ctx.mainApi),
            maxContext: Number(ctx.mainApi === 'openai' ? ctx.chatCompletionSettings?.openai_max_context : ctx.maxContext) || 0,
            maxResponse: Number(ctx.chatCompletionSettings?.openai_max_tokens) || 0,
        };
    }

    function characters() {
        const seen = new Set();
        return (context().characters || []).flatMap(character => {
            const avatar = text(character?.avatar), name = text(character?.name);
            if (!avatar || !name || seen.has(avatar) || /[\x00-\x1f/\\]/.test(avatar)) return [];
            seen.add(avatar); return [{ avatar, name }];
        });
    }

    // ST 原生分支：chat_metadata.main_chat 是分出来的那个原聊天的文件名（同一个角色）。不是分支就是空串。
    function branchOrigin() {
        const file = text(context().chatMetadata?.main_chat);
        return file && file !== text(context().chatId || context().getCurrentChatId?.()) ? file : '';
    }
    // 分支后头一次打开：问一次要不要带上原聊天截点以前的记忆（用户 2026-12-02：先问再带）。
    async function confirmBranch({title = '', cutoff = 0, slices = 0} = {}) {
        const popup = context().Popup?.show;
        if (typeof popup?.confirm !== 'function') return false;
        return await popup.confirm('带上原聊天的记忆？', `这个聊天是从「${title}」分出来的。要带上那边第 ${shownFloor(cutoff)} 层以前的忆幕记忆（${slices} 条切片）吗？不带就当新聊天，以后不再问。`,
            {okButton: '带上', cancelButton: '不带'}) === 1;
    }

    async function confirmStoryBoundary({ranges} = {}) {
        if (!Array.isArray(ranges) || !ranges.length || ranges.some(range => !Number.isSafeInteger(range?.start)
            || !Number.isSafeInteger(range?.end) || range.start < 1 || range.end < range.start)) throw new Error('续接边界范围无效，未调用总结 API');
        const popup = context().Popup?.show;
        if (typeof popup?.confirm !== 'function') throw new Error('当前 ST 无法确认续接的总结调用，未调用 API，请更新 ST 后重试');
        const floors = ranges.map(range => `${shownFloor(range.start)}—${shownFloor(range.end)}`).join('、');
        return await popup.confirm('整理续接边界？', `续接需要重新总结第 ${floors} 层，将使用当前总结 API 调用 ${ranges.length} 次，可能产生费用。只处理截止前正文，原聊天保持不变。是否继续？`,
            {okButton: '继续建立', cancelButton: '取消'}) === 1;
    }

    // ST awaits its first CHAT_CHANGED listener to render the welcome page.
    // Reveal only this session's newest confirmed continuation there once.
    // Do not alter native pin settings, message dates or recent-chat requests.
    function revealRecentStory() {
        if (!recentStory) return;
        const ctx = getContext();
        if (!ctx || ctx.extensionSettings !== recentStory.owner) { recentStory = null; return; }
        if (ctx.chatId || ctx.getCurrentChatId?.()) return;
        const list = document?.querySelector?.('#chat .welcomePanel .recentChatList');
        if (!list) return;
        const target = recentStory; recentStory = null;
        const rows = [...list.querySelectorAll('.recentChat')].filter(row => !row.dataset.group
            && row.dataset.avatar === target.avatar && row.dataset.file === target.file);
        if (rows.length !== 1) return;
        const row = rows[0]; row.classList.remove('hidden'); row.hidden = false;
        list.insertBefore(row, list.firstChild);
    }

    // Creation is owned by the account-scoped server transaction. This method
    // only checks its receipt and opens an existing file through ST itself.
    async function openStory(result, { sourceSnapshot, isCurrent = () => true } = {}) {
        const failed = (reason, message) => ({ opened: false, reason, message });
        if (opening) return failed('opening', '正在打开已建立的聊天，请稍候。');
        const target = result?.binding, receipt = result?.receipt, bridge = receipt?.bridge;
        if (receipt?.status !== 'complete' || !sameBinding(receipt.target, target) || !bridge
            || !Number.isSafeInteger(bridge.count) || bridge.count < 1
            || !Array.isArray(bridge.hashes) || bridge.hashes.length !== bridge.count
            || !bridge.hashes.every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) {
            return failed('unconfirmed-receipt', '新聊天尚未完整确认，未打开。');
        }
        const safe = value => typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\x00-\x1f/\\]/.test(value);
        if (![target.avatar, target.file, target.integrity].every(safe) || !sourceSnapshot?.binding || !Array.isArray(sourceSnapshot.messages)) {
            return failed('invalid-target', '新聊天身份无效，未打开。');
        }
        let ctx;
        try { ctx = context(); } catch { return failed('host-unavailable', 'ST 尚未准备好，新聊天已保留。'); }
        const sourceMetadata = clone(ctx.chatMetadata);
        const busy = () => generating || context().streamingProcessor?.isFinished === false && context().streamingProcessor?.isStopped !== true;
        const current = () => {
            try { return isCurrent() === true && !busy() && sameBinding(bindingOf(context()), sourceSnapshot.binding)
                && sameMessages(context().chat, sourceSnapshot.messages) && sameMetadata(context().chatMetadata, sourceMetadata); }
            catch { return false; }
        };
        if (!current() || target.avatar !== sourceSnapshot.binding.avatar) return failed('source-changed', '当前聊天已变化或仍在生成，新聊天已保留，未自动切换。');
        if (typeof ctx.openCharacterChat !== 'function') return failed('host-unavailable', '当前 ST 不支持直接打开；新聊天已保留在角色聊天记录中。');
        opening = receipt.id || target.file;
        const readChat = async binding => {
            const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
            try {
                const response = await fetcher('/api/chats/get', { method: 'POST', cache: 'no-store', signal: controller.signal,
                    headers: { ...context().getRequestHeaders?.(), 'Content-Type': 'application/json' },
                    body: JSON.stringify({ avatar_url: binding.avatar, file_name: binding.file }) });
                if (!response.ok) throw new Error('读取聊天失败');
                const rows = await response.json();
                if (!Array.isArray(rows) || rows.length < 2 || rows[0]?.chat_metadata?.integrity !== binding.integrity) throw new Error('聊天身份尚未核实');
                return rows;
            } finally { clearTimeout(timer); }
        };
        try {
            const targetRows = await readChat(target);
            const hashes = await fingerprintMessages(targetRows.slice(1, bridge.count + 1));
            if (!sameMessages(hashes, bridge.hashes) || receipt.fullChat && targetRows.length !== bridge.count + 1) return failed('target-changed', '新聊天的衔接内容已变化，未自动打开。');
            if (!receipt.fullChat && target.file.startsWith('忆幕续接-')) recentStory = {...target, owner: ctx.extensionSettings};
            if (!current()) return failed('source-changed', '当前聊天已变化或仍在生成，新聊天已保留，未自动切换。');
            if (sameBinding(target, sourceSnapshot.binding)) return { opened: true, binding: clone(target), alreadyOpen: true };
            // Native clearChat cancels pending saves. Never navigate away from
            // unsaved source text/metadata and never force a save on its behalf.
            const sourceRows = await readChat(sourceSnapshot.binding);
            const savedHashes = await fingerprintMessages(sourceRows.slice(1));
            const expected = await fingerprintMessages(sourceSnapshot.messages);
            if (!sameMessages(savedHashes, expected) || !sameMetadata(sourceRows[0].chat_metadata, sourceMetadata)) {
                return failed('source-not-saved', '当前聊天还有未确认保存的内容，新聊天已保留；待 ST 保存后再打开。');
            }
            if (!current()) return failed('source-changed', '当前聊天已变化或仍在生成，新聊天已保留，未自动切换。');
            clear();
            await ctx.openCharacterChat(target.file);
            const loaded = await snapshot();
            const loadedHashes = await fingerprintMessages(loaded.messages.slice(0, bridge.count));
            if (!sameBinding(loaded.binding, target) || !sameMessages(loadedHashes, bridge.hashes) || receipt.fullChat && loaded.messages.length !== bridge.count) {
                return failed('open-unconfirmed', '新聊天已建立，但尚未确认打开；请从角色聊天记录中打开。');
            }
            return { opened: true, binding: clone(target) };
        } catch {
            return failed('open-unconfirmed', '新聊天已保留，读取或打开尚未确认；请稍后重试打开。');
        } finally { opening = null; }
    }

    function openBackup(result, options) {
        const receipt = result?.receipt;
        if (receipt?.status !== 'complete' || !Array.isArray(receipt.hashes) || !receipt.hashes.length) {
            return Promise.resolve({ opened: false, reason: 'unconfirmed-receipt', message: '恢复副本尚未完整确认，未打开。' });
        }
        return openStory({ ...result, receipt: { ...receipt, fullChat: true, bridge: { count: receipt.hashes.length, hashes: receipt.hashes } } }, options);
    }

    function clear() {
        generation++;
        const ctx = getContext();
        if (typeof ctx?.setExtensionPrompt !== 'function') return false;
        ctx.setExtensionPrompt(MEMORY_PROMPT_KEY, '', 1, 0, false, 0);
        ctx.setExtensionPrompt(HEART_PROMPT_KEY, '', 1, 0, false, 0);
        return true;
    }

    // 心迹页的注入槽：印象与看法的那一小段，以及「这次顺带写一则心迹」的要求。与记忆块分开放，
    // 所以记忆改写成不成功都不影响它；prepare 会先清一次槽，调用方要在 prepare 之后再放。
    function offerHeart(prompt) {
        const content = text(prompt);
        if (!content) return false;
        const ctx = getContext();
        if (typeof ctx?.setExtensionPrompt !== 'function') return false;
        ctx.setExtensionPrompt(HEART_PROMPT_KEY, content, 1, 0, false, 0);
        return true;
    }
    /** 最后一条角色回复（心迹只认最终留下的这一条）。没有就返回 null。 */
    function lastReply(binding = null) {
        let ctx;
        try { ctx = context(); if (binding && !sameBinding(bindingOf(ctx), binding)) return null; } catch { return null; }
        const index = Array.isArray(ctx.chat) ? ctx.chat.length - 1 : -1, message = ctx.chat?.[index];
        if (!message || message.is_user || message.is_system || typeof message.mes !== 'string') return null;
        // message：这一层的复制（出处要用它的滑动页与发送时间）
        return { floor: index + 1, text: message.mes, message: structuredClone(message) };
    }
    /** 把去掉心迹那一段的正文写回这条回复（连同当前这一版滑动），重画这一层并保存聊天。 */
    async function rewriteReply(binding, floor, value) {
        const ctx = context();
        if (binding && !sameBinding(bindingOf(ctx), binding)) return false;
        const message = ctx.chat?.[floor - 1];
        if (!message || message.is_user || typeof value !== 'string') return false;
        message.mes = value;
        if (Array.isArray(message.swipes) && Number.isSafeInteger(message.swipe_id) && typeof message.swipes[message.swipe_id] === 'string') message.swipes[message.swipe_id] = value;
        if (typeof ctx.updateMessageBlock === 'function') ctx.updateMessageBlock(floor - 1, message);
        if (typeof ctx.saveChat === 'function') await ctx.saveChat();
        return true;
    }
    // 流式输出时把心迹那一段藏起来：它是写给忆幕的，不该在正文里一闪而过。只动显示，不动数据；
    // 回复结束后由 rewriteReply 从正文里真正去掉。
    let heartVeil = null;
    function stopHeartVeil() { if (heartVeil) { heartVeil.disconnect(); heartVeil = null; } }
    // tag 可以是一个或几个（心迹与存照都放在回复最末）：从最先出现的那一段起往后全部藏起。
    function veilHeart(tag) {
        stopHeartVeil();
        const chat = document?.querySelector?.('#chat');
        const marks = (Array.isArray(tag) ? tag : [tag]).filter(Boolean).map(name => `<${name}`);
        if (!chat || typeof MutationObserver !== 'function' || !marks.length) return false;
        const has = text => marks.some(mark => String(text || '').includes(mark));
        const sweep = () => {
            const body = chat.querySelector('.mes.last_mes .mes_text') || [...chat.querySelectorAll('.mes .mes_text')].at(-1);
            if (!body || !has(body.textContent)) return;
            let hide = false;
            for (const node of [...body.childNodes]) {
                if (!hide && has(node.textContent)) hide = true;
                if (!hide) continue;
                if (node.nodeType === 1) node.style.display = 'none';
                else if (node.nodeType === 3 && node.textContent.trim()) { const span = document.createElement('span'); span.style.display = 'none'; node.replaceWith(span); span.append(node); }
            }
        };
        heartVeil = new MutationObserver(sweep);
        heartVeil.observe(chat, { childList: true, subtree: true, characterData: true });
        return true;
    }

    // 保底 injection slot. When the surgical final-request rewrite cannot run (an
    // unsupported route, capability, or a late state change), this baked block is
    // the only path that still delivers memory to the model. The success path strips
    // it (budget.mjs withdrawMemoryShadow) so the request never carries two copies.
    // It does NOT bump `generation`; it only writes the slot the next assembly reads.
    function offer(prompt) {
        const content = text(prompt);
        if (!content) return false;
        const ctx = getContext();
        if (typeof ctx?.setExtensionPrompt !== 'function') return false;
        ctx.setExtensionPrompt(MEMORY_PROMPT_KEY, content, 1, 0, false, 0);
        return true;
    }

    /** 写信要用的设定：ST 按当前角色与人设解析好的那几栏。 */
    function cardFields() { try { return context().getCharacterCardFields?.() || {}; } catch { return {}; } }
    // Keep the author's fields verbatim. Only a native story generation
    // can additionally establish which linked lore ST actually used.
    const growthLore = createGrowthLore(expected => {
        try {
            const ctx = context();
            if (!sameBinding(bindingOf(ctx), expected)) return null;
            const { description, personality, data } = ctx.characters[ctx.characterId];
            return { description, personality, world: text(data?.extensions?.world) };
        } catch { return null; }
    });
    function profiles() {
        return connectionApi.qianmuProfiles();
    }

    // 原生隐藏：ST 的「对 AI 不可见」就是消息上的 is_system 标记（hideChatMessageRange 也是这么写的），
    // 请求装配时 coreChat 会直接过滤掉它们，聊天里的原生小幽灵也随之亮起。
    // 忆幕藏的楼层在消息自身留一个记号（extra.yimu_hidden），随聊天文件保存：
    // 刷新页面、换设备之后仍分得清「忆幕藏的」和「用户自己藏的」，停用或调大保留层数时只还原前者。
    // 用户手动隐藏的楼层与带工具调用的楼层一概不碰。binding 不符（已切到别的聊天）时什么都不做。
    function setHidden(want = [], binding = null) {
        let ctx;
        try { ctx = context(); if (binding && !sameBinding(bindingOf(ctx), binding)) return { changed: [] }; } catch { return { changed: [] }; }
        if (!Array.isArray(ctx.chat) || typeof ctx.saveChat !== 'function') return { changed: [] };
        const target = new Set(Array.isArray(want) ? want : []);
        const changed = [];
        // ST 自己的 hideChatMessageRange 除了改数据，还把楼层的 is_system 属性直接写到 DOM 上，
        // 幽灵图标靠这个属性显示。忆幕照做同一件事，界面才会跟着变。
        const mark = (floor, hidden) => {
            try {
                const node = document?.querySelector?.(`#chat .mes[mesid="${floor - 1}"]`);
                if (node) node.setAttribute('is_system', String(hidden));
            } catch { /* 界面不在时只改数据 */ }
        };
        for (let index = 0; index < ctx.chat.length; index++) {
            const message = ctx.chat[index], floor = index + 1;
            if (!message || typeof message !== 'object') continue;
            if (message.tool_calls || message.extra?.tool_invocations || message.tool_call_id != null) continue;
            const mine = message.extra?.yimu_hidden === true;
            if (target.has(floor)) {
                // 已经隐藏的（用户自己藏的，或忆幕上次藏的）原样不动；只有可见的才由忆幕藏起并留记号。
                if (message.is_system) continue;
                message.is_system = true;
                message.extra = { ...(message.extra && typeof message.extra === 'object' ? message.extra : {}), yimu_hidden: true };
            } else if (mine) {
                // 不该再藏的：只还原带忆幕记号的楼层。
                if (message.is_system) message.is_system = false;
                delete message.extra.yimu_hidden;
            } else continue;
            changed.push(floor);
            mark(floor, Boolean(message.is_system));
        }
        return { changed };
    }

    /** Commit the hide changes through ST's own save so the chat file and UI agree. */
    async function applyHidden(want, binding) {
        const result = setHidden(want, binding);
        if (!result.changed?.length) return result;
        await context().saveChat();
        return result;
    }

    // onRequest 收到这次实际发出的消息，onReply 收到渠道给的思考与用量：只给日志用，各条连接路线都报。
    async function generate(prompt, { profileId = '', model = '', connection, signal, systemPrompt = SUMMARY_SYSTEM, maxTokens, onChunk, onRequest, onReply, route = connectionApi } = {}) {
        aborted(signal);
        if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('没有可整理的聊天原文');
        const ctx = context();
        const selected = connection || route.effectiveConnection({ profileId, model });
        route.assertCurrent(selected);
        if (selected.mode === 'external' || selected.mode === 'qianmu') return route.generate(prompt, { connection: selected, signal, systemPrompt, maxTokens, onChunk, onRequest, onReply });
        if (selected.mode === 'st' && selected.contextTokens > 0 && summaryRequestBudget(prompt, systemPrompt)
            + selected.maxTokens > selected.contextTokens) throw new Error('整理内容超出此连接的上下文容量，请缩小整理范围或选择容量足够的连接');
        if (selected.mode === 'profile' && !selected.profileId) throw new Error('请选择 ST 连接预设');
        profileId = selected.profileId; model = selected.model; maxTokens ??= 2048;
        const messages = [{ role: 'system', content: String(systemPrompt) }, { role: 'user', content: prompt }];
        let result;
        if (profileId) {
            const service = ctx.ConnectionManagerRequestService;
            if (typeof service?.sendRequest !== 'function') throw new Error('当前 ST 不支持独立的忆幕连接');
            if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) throw new Error('忆幕输出长度无效');
            onRequest?.(clone(messages));
            try {
                result = await service.sendRequest(profileId, clone(messages), maxTokens, { stream: false, signal, extractData: true, includePreset: false },
                    text(model) ? { model: text(model) } : {});
            } catch (error) {
                // ST 1.20：方案存的时候把连接本身排除在外，ST 拿不到地址与 Key。
                if (/excludes its Custom connection/i.test(String(error?.message || ''))) throw new Error('这个 ST 连接预设没存连接本身：在 ST 里重新存一次这个预设，或改用外部 API', { cause: error });
                throw error;
            }
            onReply?.({ reasoning: typeof result?.reasoning === 'string' ? result.reasoning : '' });
        } else {
            if (text(model)) throw new Error('单独选择忆幕模型时，请同时选择连接');
            if (route.hostAvailable()) result = await route.hostGenerate(prompt, { signal, systemPrompt, onRequest, onReply });
            else {
                if (typeof ctx.generateRaw !== 'function') throw new Error('当前 ST 不支持后台整理接口');
                // 文本补全连接只有 generateRaw 一条路。ST owns its cancellation. Never call global stopGeneration:
                // cancellation/disable discards a late answer without stopping normal chat.
                onRequest?.(clone(messages));
                result = await ctx.generateRaw({ prompt, systemPrompt: String(systemPrompt), trimNames: false });
            }
        }
        aborted(signal);
        route.assertCurrent(selected);
        const content = typeof result === 'string' ? result : result?.content;
        if (typeof content !== 'string' || !content.trim()) throw new Error('忆幕没有收到可用的整理结果');
        onChunk?.(content, content);
        return content;
    }

    function prepare(coreChat, plan, source, type = 'normal') {
        clear();
        const fallback = reason => ({ prepared: false, reason, session: null });
        type = generationType(type);
        if (!Array.isArray(plan?.entries) || !plan.entries.length) return fallback('empty');
        if (!GENERATION_TYPES.has(type)) return fallback('unsupported-generation');
        let ctx, binding;
        try { ctx = context(); binding = bindingOf(ctx); } catch { return fallback('not-single-chat'); }
        if (!sameBinding(binding, source?.binding) || !sameMessages(ctx.chat, source?.messages)) return fallback('source-changed');
        const route = routeOf(ctx);
        if (route.mainApi !== 'openai') return fallback('text-completion-boundary-unavailable');
        if (!route.model || !route.source || !Number.isSafeInteger(route.context) || route.context < 1) return fallback('unknown-context-budget');
        if (!Array.isArray(coreChat)) return fallback('unverified-mapping');
        const liveMessages = new Set(ctx.chat);
        if (coreChat === ctx.chat || coreChat.some(message => liveMessages.has(message))) return fallback('live-chat-reference');
        if (source.messages.some(hasToolMessage) || coreChat.some(hasToolMessage)) return fallback('unsupported-tools');
        const captured = captureCore(coreChat, source, { type, namesBehavior: route.names, userName: route.userName });
        if (captured.reason) return fallback(captured.reason);
        const session = Object.freeze({ binding: Object.freeze(clone(binding)), type });
        sessions.set(session, { generation, route, source: clone(source), plan: clone(plan), processed: captured.processed, hiddenFloors: captured.hiddenFloors, used: false });
        for (const promote of promoteFinalListeners) promote();
        return { prepared: true, reason: 'awaiting-final-request', session };
    }

    async function applyPrepared(payload, session, { isCurrent = () => true, growth = null } = {}) {
        const fallback = reason => ({ applied: false, reason, entries: [], removedFloors: [], estimated: true });
        const record = sessions.get(session);
        if (!record || record.used || record.running || record.generation !== generation) return fallback('expired-session');
        if (generationType(payload?.type) !== session.type) return fallback('different-generation');
        const unsupported = payloadSupport(payload);
        if (unsupported) return fallback(unsupported);
        // The budget planner asks "is this still the chat I prepared for?" once per candidate entry, in a loop
        // with no await in it. Comparing the whole chat is by far the costliest part of the answer (it
        // serialises every floor), and nothing can change the chat inside one synchronous stretch, so that
        // part is answered once per stretch and forgotten at the next microtask. The prepared snapshot never
        // changes, so its serialised form is kept. Cheap flags are still read on every call.
        let sourceJson = null, chatSame = null;
        const chatUnchanged = ctx => {
            if (chatSame === null) {
                sourceJson ??= JSON.stringify(record.source.messages);
                chatSame = JSON.stringify(ctx.chat) === sourceJson;
                queueMicrotask(() => { chatSame = null; });
            }
            return chatSame;
        };
        const current = () => {
            if (record.used || record.generation !== generation || isCurrent() !== true) return false;
            const ctx = context();
            return sameBinding(bindingOf(ctx), record.source.binding) && chatUnchanged(ctx)
                && sameMessages(routeOf(ctx), record.route);
        };
        record.running = true;
        try {
            if (!current()) return fallback('source-or-route-changed');
            if (payload.model !== record.route.model || payload.chat_completion_source !== record.route.source) return fallback('different-route');
            // ST rewrites system roles for o1 before this hook; adding a new system
            // message afterwards would bypass that conversion.
            if (/^(openai\/)?o1(?:$|[-.])/.test(payload.model)) return fallback('unsupported-system-role');
            const responseTokens = Math.max(Number(payload.max_tokens) || 0, Number(payload.max_completion_tokens) || 0);
            const frozenPayload = JSON.stringify(payload);
            const sourceHashes = await fingerprintMessages(record.source.messages);
            if (!current() || JSON.stringify(payload) !== frozenPayload) return fallback('request-changed');
            const ctx = context();
            const result = await buildBudgetedMessages(payload, {
                entries: record.plan.entries, entryOrder: record.plan.entryOrder, processed: record.processed, sourceHashes,
                hiddenFloors: record.hiddenFloors,
                recent: record.plan.settings?.recent ?? DEFAULTS.recent, budget: record.plan.settings?.budget ?? 0,
                maxSlices: record.plan.settings?.maxSlices ?? DEFAULTS.maxSlices,
                contextTokens: record.route.context, responseTokens,
            }, { countTokens: typeof ctx.getTokenCountAsync === 'function' ? value => ctx.getTokenCountAsync(value) : null, isCurrent: current, lazyCount: true, growth });
            if (!result.applied) return result;
            if (!current() || JSON.stringify(payload) !== frozenPayload || result.growthIds && !growth.current()) return fallback('request-changed');
            // The sole commit point: no early deletions, markers or partial writes.
            payload.messages = result.messages;
            record.used = true;
            const { messages: ignored, ...receipt } = result;
            return receipt;
        } catch { return fallback('budget-or-source-unavailable'); }
        finally { record.running = false; }
    }

    function subscribe(callback) {
        if (typeof callback !== 'function') throw new TypeError('忆幕事件回调无效');
        const ctx = context();
        const events = ctx.eventTypes || ctx.event_types;
        const emitter = ctx.eventSource;
        if (!events || typeof emitter?.on !== 'function') return () => {};
        const remove = typeof emitter.removeListener === 'function' ? emitter.removeListener.bind(emitter)
            : typeof emitter.off === 'function' ? emitter.off.bind(emitter) : null;
        if (!remove) return () => {};
        const subscriptions = [];
        for (const name of EVENTS) {
            const event = events[name];
            if (!event) continue;
            const listener = (...args) => {
                if (name === 'GENERATION_STARTED' && args[2] !== true) generating = true;
                if (name === 'GENERATION_STOPPED' || name === 'GENERATION_ENDED') generating = false;
                // ST can assemble a token-preview dry run while a real request is
                // preparing. It must not clear that real request's memory slot.
                if (CLEAR_EVENTS.has(name) && !(name === 'GENERATION_STARTED' && args[2] === true)) clear();
                try {
                    if (name === 'CHAT_CHANGED') revealRecentStory();
                    // ST awaits listeners. In particular, final payload admission
                    // must finish before ST starts its network request.
                    const pending = callback(name, args);
                    return pending?.catch ? pending.catch(onError) : pending;
                } catch (error) { onError(error); }
            };
            emitter.on(event, listener);
            subscriptions.push([event, listener]);
            if (name === 'CHAT_COMPLETION_SETTINGS_READY' && typeof emitter.makeLast === 'function') {
                const promote = () => emitter.makeLast(event, listener);
                promoteFinalListeners.add(promote); promote();
                subscriptions.at(-1).push(promote);
            }
        }
        // ST emits GENERATION_ENDED only when #mes_stop is computed visible, so a
        // theme hiding the stop button never sends it. ST always removes
        // body[data-generating] when it unblocks; that removal settles the round.
        let active = true;
        const body = document?.body, Observer = document?.defaultView?.MutationObserver || globalThis.MutationObserver;
        let observer = null;
        if (body && typeof Observer === 'function') {
            observer = new Observer(() => {
                if (!active || !generating || body.dataset?.generating === 'true') return;
                generating = false; clear();
                try {
                    const pending = callback('GENERATION_SETTLED', []);
                    pending?.catch?.(onError);
                } catch (error) { onError(error); }
            });
            observer.observe(body, { attributes: true, attributeFilter: ['data-generating'] });
        }
        return () => {
            if (!active) return;
            active = false;
            observer?.disconnect();
            growthLore.clear();
            recentStory = null;
            for (const [event, listener, promote] of subscriptions) {
                remove(event, listener);
                if (promote) promoteFinalListeners.delete(promote);
            }
            clear();
        };
    }

    // Live ST state, independent of events a theme may suppress. null = unknown.
    function busyGenerating() {
        let processor = null;
        try { processor = context().streamingProcessor; } catch { /* host not ready */ }
        if (processor?.isFinished === false && processor?.isStopped !== true) return true;
        const body = document?.body;
        return body?.dataset ? body.dataset.generating === 'true' : null;
    }

    return { floors, snapshot, generate, profiles, cardFields, growthCard: growthLore.read, growthLore, busyGenerating, characters, clear, offer, offerHeart, lastReply, rewriteReply, veilHeart, stopHeartVeil, prepare, applyPrepared, setHidden, applyHidden, subscribe, openStory, openBackup, confirmStoryBoundary, branchOrigin, confirmBranch,
        connectionApi, letterApi,
        letterConnection: () => letterApi.effectiveConnection(),
        generateLetter: (prompt, options) => generate(prompt, { ...options, route: letterApi }),
        // 最终请求的 token 数量用 ST 自己的分词器算，取不到时由调用方退回估算。
        countTokens: value => {
            try {
                const ctx = context();
                return typeof ctx.getTokenCountAsync === 'function' ? ctx.getTokenCountAsync(value) : null;
            } catch { return null; }
        },
        vectorCandidates: request => connectionApi.vectorCandidates(request),
        vectorScores: request => connectionApi.vectorScores(request),
        rerankCandidates: request => connectionApi.rerankCandidates(request),
        summaryConnection: settings => connectionApi.effectiveConnection(settings) };
}
