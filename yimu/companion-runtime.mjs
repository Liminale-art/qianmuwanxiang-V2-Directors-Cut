import { bindingKey, fingerprintMessages } from './contract.mjs';
import { validateCompanion, validateBookSnapshot, mergeCompanionBook, removeCompanionBook, linkedBook, sameCompanionContext } from './companion-contract.mjs';
import { memoryMessage, byteBudget, sourceRanges } from './budget.mjs';
import { buildPlan, filterCompanionEntries, narrativeTerms, renderMemoryPrompt } from './core.mjs';
import { growthAsk, growthContext } from './growth-core.mjs';
import { sourceLabel } from './source-scope.mjs';

export const COMPANION_BRIDGE = Symbol.for('qianmu.yimu.companion.v1');
export const COMPANION_BRIDGE_VERSION = 2;
export const COMPANION_READY = 'qianmu:yimu-companion-ready';
// 给伴读的故事记忆总量（字节；约 6000 个汉字）：放得下一条写满的阶段总结再加一两条切片。
export const COMPANION_STORY_BYTES = 18000;
const READ_MS = 1500, RERANK_MIN_MS = 800, READY_MS = 300000;
export function createCompanionActions({ state, api, change, emit, lifecycle, host = null, bridge = () => globalThis[COMPANION_BRIDGE], id, now = () => Date.now() }) {
    let attached = null, destroyed = false, linking = false;
    const empty = reason => ({active: false, text: '', consumedSliceIds: [], ...(typeof reason === 'string' ? {reason} : {})});
    const linkedMessage = entries => ({role: 'system', content: `以下是用户明确关联的故事资料，不代表书中人物知道它，也不把书中事件当作亲历。\n${memoryMessage(entries).content}`});
    const within = (work, ms, late) => {
        let timer;
        return Promise.race([work, new Promise(resolve => { timer = setTimeout(() => resolve(late()), Math.max(0, ms)); })]).finally(() => clearTimeout(timer));
    };
    // 提前备好的一份：打开书、书友回完一轮、忆幕总结完一轮时先向本机服务端读好。同一故事聊天、同一修订、五分钟内才用。
    let ready = null;
    const readVerified = binding => {
        const key = bindingKey(binding), revision = state.document.revision;
        if (ready?.key === key && ready.revision === revision && Date.now() - ready.at < READY_MS) return ready.work;
        return Promise.resolve().then(() => api.read(binding)).catch(() => null);
    };
    // 为什么此刻不能给：关着、原文没核对好、没关联。能给时返回空串。
    const blocked = context => {
        if (destroyed || lifecycle().disposed || lifecycle().paused || !state.document?.enabled) return 'off';
        if (!state.sourceAvailable || !state.snapshot?.binding) return 'source';
        if (!sameCompanionContext(state.document.companion, context, state.snapshot.binding)) return 'unlinked';
        return state.document.movedTo || bindingKey(state.document.binding) !== bindingKey(state.snapshot.binding) ? 'unlinked' : '';
    };
    const prepare = async context => {
        if (blocked(context)) return empty();
        const binding = structuredClone(state.snapshot.binding), slot = { key: bindingKey(binding), revision: state.document.revision, at: Date.now() };
        slot.work = Promise.resolve().then(() => api.read(binding)).catch(() => { if (ready === slot) ready = null; return null; });
        ready = slot; await slot.work; return empty();
    };
    // 向量到点就按关键词排，请求在后台跑完留给下一轮；重排剩余时间不够就不发，到点真的取消。
    const scorers = (context, binding, deadline) => {
        const notes = { vector: '', rerank: '' }, left = () => deadline - Date.now() - 100;
        const failed = (kind, error) => { notes[kind] ||= String(error?.message || error).slice(0, 120); return null; };
        const semanticScores = typeof host?.vectorScores !== 'function' || host.connectionApi?.vectorChatOff?.(binding) ? null : request =>
            within(Promise.resolve().then(() => host.vectorScores({ ...request, retry: false, queryVector: context.queryVector })).catch(error => failed('vector', error)),
                left(), () => failed('vector', '没在限时内返回'));
        const rerankReady = () => { try { const config = host.connectionApi?.rerankRead?.(); return !!(config?.apiUrl && config?.model); } catch { return false; } };
        const rerankScores = typeof host?.rerankCandidates !== 'function' || !rerankReady() ? null : request => {
            if (left() < RERANK_MIN_MS) return failed('rerank', '剩余时间不够');
            const stop = new AbortController();
            return within(Promise.resolve().then(() => host.rerankCandidates({ ...request, retry: false, limit: 64, signal: stop.signal }))
                .then(rows => new Map((rows || []).filter(row => Number.isFinite(row?.score)).map(row => [row.id, row.score]))).catch(error => failed('rerank', error)),
            left(), () => { failed('rerank', '没在限时内返回'); stop.abort(); return null; });
        };
        return { notes, semanticScores, rerankScores };
    };
    const reasonOf = (entry, asked, scores) => {
        const words = narrativeTerms(entry.text), hits = [...asked].filter(word => words.has(word)).slice(0, 6), own = scores?.[entry.id] || {};
        const why = entry.kind === 'stage' ? '阶段总结，常带' : hits.length ? '提到了' : entry.kind === 'manual' || entry.edited ? '你写定的内容'
            : Number.isFinite(own.semantic) || Number.isFinite(own.rerank) ? '内容相近' : '最近的经过';
        return { id: entry.id, label: sourceLabel(entry), text: String(entry.kind === 'excerpt' ? entry.quoteText : entry.text).slice(0, 160), why, hits,
            ...(Number.isFinite(own.semantic) ? { near: own.semantic } : {}), ...(Number.isFinite(own.rerank) ? { rerank: own.rerank } : {}) };
    };
    const consume = async context => {
        const refusal = context?.purpose === 'companion' ? blocked(context) : 'off';
        if (refusal) return empty(refusal);
        const deadline = context.deadline, binding = structuredClone(state.snapshot.binding), expected = state.document.revision;
        const snapshot = structuredClone(state.snapshot), owner = attached;
        const current = () => attached === owner && !blocked(context) && state.document.revision === expected && bindingKey(binding) === bindingKey(state.snapshot.binding);
        // 上次核对过的那份：就是忆幕此刻手上这个聊天的记忆（同账户、同聊天、同关联），服务端没赶上时用它。
        const known = { document: structuredClone(state.document), defaults: structuredClone(state.defaults), sourceAvailable: true, invalidSourceIds: [...(state.invalidSourceIds || [])] };
        // An explicit active association is required in both directions. A
        // different story/branch never borrows a similarly named companion.
        const read = await within(readVerified(binding), Math.min(READ_MS, deadline - Date.now() - 300), () => null);
        if (!current()) return empty('changed');
        const stale = !read, fresh = read || known;
        if (!fresh.sourceAvailable) return empty('source');
        if (!fresh.document?.enabled) return empty('off');
        if (fresh.document.movedTo || fresh.document.revision !== expected || bindingKey(fresh.document.binding) !== bindingKey(binding)) return empty('changed');
        const book = linkedBook(fresh.document.companion, context, binding);
        if (!book) return empty('unlinked');
        const consumedSliceIds = book.entries.filter(entry => entry.kind !== 'note').map(entry => entry.id);
        const invalid = new Set(fresh.invalidSourceIds || []), entries = [];
        const sourceDocument = structuredClone(fresh.document);
        // The story's reading memories came from the reader; they are never sent back to it.
        sourceDocument.companion = null;
        // Preserve authoritative stages even when invalid. Removing their records
        // here would expose automatic children whose meaning the user overrode.
        for (const entry of sourceDocument.entries) if (invalid.has(entry.id) && entry.status === 'active') entry.status = 'invalid';
        // The companion's own question decides which story memories are relevant; its latest words come last.
        const queryText = typeof context.query === 'string' ? context.query.slice(-2000) : '';
        // 伴读自己带的主线近况从第几层起：整条落在近况里的不带；跨在边上的照带，否则近况之前那几层就没人管了。没带近况时一直带到最新一条。
        const total = snapshot.messages.length, from = Number.isSafeInteger(context.recentFrom) && context.recentFrom > 0 ? Math.min(context.recentFrom, total + 1) : total + 1;
        const { notes, semanticScores, rerankScores } = scorers(context, binding, deadline);
        const plan = await buildPlan(sourceDocument, fresh.defaults, snapshot, { queryText, semanticScores, rerankScores, holdback: total + 1 - from });
        const shareCustom = Object.hasOwn(fresh.document.settings || {}, 'companionShareCustom')
            ? fresh.document.settings.companionShareCustom === true
            : fresh.defaults?.values?.companionShareCustom === true;
        const shareable = filterCompanionEntries(plan.entries, sourceDocument, { includeCustom: shareCustom });
        // 摘录跟着它的那一条走。阶段总结很长：先放最相关的一条，再放切片，有余量才放其余阶段。
        const groups = [];
        for (const entry of shareable) { if (entry.kind === 'excerpt' && groups.length) groups.at(-1).push(entry); else groups.push([entry]); }
        const stages = groups.filter(group => group[0].kind === 'stage'), rest = groups.filter(group => group[0].kind !== 'stage');
        // Use whole valid memories, not books or the story's unprocessed raw.
        for (const entry of [...stages.slice(0, 1), ...rest, ...stages.slice(1)].flat()) {
            if (entry.kind === 'excerpt' && !entries.some(parent => parent.id === entry.parent.id
                || parent.kind === 'stage' && parent.source.parents.some(ref => ref.id === entry.parent.id))) continue;
            const next = [...entries, entry];
            if (byteBudget([linkedMessage(next)]) > COMPANION_STORY_BYTES) continue;
            entries.push(entry);
        }
        if (!current()) return empty('changed');
        const asked = narrativeTerms(queryText);
        return { active: true, text: entries.length ? linkedMessage(entries).content : '', consumedSliceIds, stale,
            items: entries.map(entry => reasonOf(entry, asked, plan.scores)), ...(!entries.length && shareable.length ? { reason: 'long' } : {}),
            vector: plan.semantic === true, rerank: plan.rerank === true,
            vectorNote: plan.semantic ? '' : notes.vector, rerankNote: plan.rerank ? '' : notes.rerank };
    };
    // 千幕幕外「联动忆幕」：只读当前打开的故事聊天的记忆，选法与生成前注入正文时相同（同一份设置、同一个预算）。
    // excludeFrom：千幕自己带上的参考楼层从第几层起；与这些楼层有重叠的切片不带，以那几层的原文为准。不写入任何东西。
    const story = async context => {
        if (destroyed || lifecycle().disposed || lifecycle().paused || !state.document?.enabled || !state.sourceAvailable || !state.snapshot?.binding) return empty();
        const binding = structuredClone(state.snapshot.binding), snapshot = structuredClone(state.snapshot);
        if (state.document.movedTo || bindingKey(state.document.binding) !== bindingKey(binding)) return empty();
        let timer;
        const fresh = await Promise.race([Promise.resolve().then(() => api.read(binding)).catch(() => null), new Promise(resolve => {timer = setTimeout(() => resolve(null), 2000);})]);
        clearTimeout(timer);
        if (!fresh?.sourceAvailable || !fresh.document.enabled || fresh.document.movedTo || bindingKey(fresh.document.binding) !== bindingKey(binding)) return empty();
        if (!state.snapshot || bindingKey(state.snapshot.binding) !== bindingKey(binding)) return empty();
        const document = structuredClone(fresh.document), invalid = new Set(fresh.invalidSourceIds || []);
        for (const entry of document.entries) if (invalid.has(entry.id) && entry.status === 'active') entry.status = 'invalid';
        if (context.directorStory && bindingKey(context.directorStory) !== bindingKey(binding)) return empty();
        const directorGrowth = !!context.directorStory && document.growth === true && !!document.heart?.selfTraces?.length;
        const plan = await buildPlan(document, fresh.defaults, snapshot, { directorGrowth, queryText: typeof context.query === 'string' ? context.query.slice(0, 2000) : '' });
        const from = Number.isInteger(context.excludeFrom) && context.excludeFrom > 0 ? context.excludeFrom : Infinity;
        const overlaps = entry => sourceRanges(entry).some(range => range.end >= from);
        const kept = [];
        for (const entry of plan.entries) {
            if (entry.kind === 'excerpt') { if (kept.some(parent => parent.id === entry.parent?.id)) kept.push(entry); continue; }
            if (!entry.origin && overlaps(entry)) continue;
            kept.push(entry);
        }
        const memory = { active: true, text: kept.length ? renderMemoryPrompt(kept, { entryOrder: document.entryOrder }) : '', consumedSliceIds: [] };
        // A separate, opt-in return field. Neither the shared memory text nor
        // the main generation's recall/cooldown state includes this read.
        if (directorGrowth && memory.text && plan.related?.size && host?.growthCard) {
            const ask = await growthAsk(host.growthCard(binding), snapshot.name);
            const current = () => !destroyed && !lifecycle().disposed && !lifecycle().paused
                && state.sourceAvailable && state.document?.enabled && state.document.growth
                && state.document.revision === document.revision && state.snapshot?.binding
                && bindingKey(state.snapshot.binding) === bindingKey(binding) && ask.matches(host.growthCard(binding));
            if (!ask || !current()) return memory;
            const extra = growthContext(document, ask, kept, snapshot.messages, plan.hashes, plan.settings.contextRules,
                { director: true, related: plan.related, present: [memory.text, context.query] });
            const limit = plan.settings.budget || Math.floor(snapshot.maxContext / 8);
            if (extra && byteBudget([{ role: 'system', content: memory.text + '\n\n' + extra.text }]) <= limit * 2)
                memory.directorGrowth = { ...extra, current };
        }
        return memory;
    };
    // 故事成书按阶段分章：只给这个聊天自己的阶段的标题与起止楼层（从 1 数），不带总结文字，不请求服务端，不写入。
    // 首尾两层还对得上现在的聊天才给；屏蔽或待核对的阶段仍是故事的一段，照给。
    const stages = async () => {
        if (blockedStages()) return empty();
        const binding = structuredClone(state.snapshot.binding), messages = state.snapshot.messages, document = state.document;
        const hashes = await fingerprintMessages(messages);
        if (blockedStages() || state.document !== document || bindingKey(state.snapshot.binding) !== bindingKey(binding)) return empty('changed');
        const list = [];
        for (const entry of document.entries) {
            if (entry.kind !== 'stage' || entry.origin || entry.replacedBy || entry.discarded || entry.status === 'deleted') continue;
            const ranges = sourceRanges(entry), first = ranges[0], last = ranges.at(-1);
            if (!first || hashes[first.start - 1] !== first.hashes[0] || hashes[last.end - 1] !== last.hashes.at(-1)) continue;
            list.push({ title: typeof entry.title === 'string' ? entry.title.trim() : '', start: first.start, end: last.end });
        }
        return { active: true, text: '', consumedSliceIds: [], stages: list, story: { avatar: binding.avatar, file: binding.file, integrity: binding.integrity } };
    };
    const blockedStages = () => destroyed || lifecycle().disposed || !state.document?.enabled || !state.sourceAvailable || !state.snapshot?.binding
        || !!state.document.movedTo || bindingKey(state.document.binding) !== bindingKey(state.snapshot.binding);
    // Bound the entire optional read/selection step, not only its server read.
    // A late result has no write or publication path after the caller continues.
    const consumer = async context => {
        const purpose = context?.purpose;
        if (purpose === 'prepare') return prepare(context).catch(() => empty());
        if (purpose === 'story') return within(story(context).catch(() => empty()), 3000, empty);
        if (purpose === 'stages') return within(stages().catch(() => empty()), 3000, empty);
        const deadline = Number.isFinite(context?.deadline) ? context.deadline : Date.now() + 3000;
        const owner = attached, again = result => result.reason === 'changed' && attached === owner && deadline - Date.now() > 500;
        // 途中只是忆幕存了新内容（聊天没换）：剩下的时间够就按新的再挑一次，不整段丢掉。
        const work = consume({ ...context, deadline }).then(result => again(result) ? consume({ ...context, deadline }) : result);
        return within(work.catch(() => empty('failed')), deadline - Date.now(), () => empty('timeout'));
    };
    // Only Yimu knows where in the story a reading memory belongs: the last floor at this moment,
    // or the floor of the memory the user started the link from (从正文发起「关联伴读」，用户 2026-11-17 定的入口).
    const anchorNow = async (floor = null) => {
        const messages = state.snapshot?.messages || [];
        const at = Number.isSafeInteger(floor) && floor >= 1 && floor <= messages.length ? floor : messages.length;
        return at ? { floor: at, hash: (await fingerprintMessages([messages[at - 1]]))[0] } : null;
    };
    const noteHash = async (key, text) => (await fingerprintMessages([{ name: 'companion-note', mes: JSON.stringify([key, text]) }]))[0];
    const confirmed = (result, next) => next ? !!result?.document?.companion && JSON.stringify(validateCompanion(result.document.companion)) === JSON.stringify(next)
        : !!result?.document && result.document.companion == null;
    async function store(binding, expectedRevision, value, note = '', floor = null) {
        const said = typeof note === 'string' ? note.trim().slice(0, 200) : '';
        const next = mergeCompanionBook(state.document.companion, value, { anchor: await anchorNow(floor), now: now(),
            note: said ? { text: said, hash: await noteHash(value.key, said) } : null });
        return { next, result: await change(binding, { id: id(), type: 'companion', action: 'set', expectedRevision, snapshot: next }) };
    }
    async function remove(binding, key) {
        const next = key ? removeCompanionBook(state.document.companion, key) : null;
        const result = await change(binding, next ? { id: id(), type: 'companion', action: 'set', expectedRevision: state.document.revision, snapshot: next }
            : { id: id(), type: 'companion', action: 'clear', expectedRevision: state.document.revision });
        return { next, result };
    }
    // The reader may look up or change a link only for the story chat Yimu has open.
    const storyOpen = context => !destroyed && !lifecycle().disposed && !!state.document && !state.document.movedTo && !!state.snapshot?.binding
        && !!context?.story && ['avatar', 'file', 'integrity'].every(key => typeof context.story[key] === 'string' && context.story[key] === state.snapshot.binding[key])
        && bindingKey(state.document.binding) === bindingKey(state.snapshot.binding);
    const exclusive = async work => {
        if (linking) throw new Error('正在更新关联，请稍候');
        linking = true;
        try { return await work(); } finally { linking = false; if (!destroyed) emit(); }
    };
    const linkHandlers = {
        status(context) {
            if (!storyOpen(context)) return null;
            const book = linkedBook(state.document.companion, context, state.snapshot.binding);
            if (!book) return { linked: false };
            return { linked: true, confirmedReadTo: book.confirmedReadTo, readLabel: book.readLabel, updatedAt: book.updatedAt,
                entryHashes: Object.fromEntries(book.entries.filter(entry => entry.kind !== 'note').map(entry => [entry.id, entry.hash])) };
        },
        update: (context, payload = {}) => exclusive(async () => {
            if (!storyOpen(context)) throw new Error('请先打开要关联的故事聊天');
            if (payload.confirmed !== true || payload.confirmedLocalOwnership !== true) throw new Error('请先确认要关联的共读记忆');
            const binding = structuredClone(state.snapshot.binding), value = validateBookSnapshot(payload.snapshot);
            if (value.account !== context.account || ['key', 'bookId', 'scope', 'persona', 'avatar'].some(field => value[field] !== context[field])) throw new Error('伴读账户或记录归属不一致');
            const { next, result } = await store(binding, state.document.revision, value, payload.note);
            if (!confirmed(result, next)) throw new Error('关联保存尚未确认');
            if (state.companion) state.companion.preview = null;
            return { linked: true };
        }),
        unlink: context => exclusive(async () => {
            if (!storyOpen(context)) throw new Error('请先打开要关联的故事聊天');
            if (!linkedBook(state.document.companion, context, state.snapshot.binding)) return { linked: false };
            const { next, result } = await remove(structuredClone(state.snapshot.binding), context.key);
            if (!confirmed(result, next)) throw new Error('解除结果尚未确认');
            return { linked: false };
        }),
    };
    function detach() { attached?.clearConsumer?.(consumer); attached?.clearLink?.(linkHandlers); attached = null; }
    function connect() {
        const current = bridge();
        if (destroyed || current === attached) return;
        detach();
        // An older Qianmu (version 1) cannot carry several books; stay unattached so neither side shows a half-working entry.
        if (current?.version === COMPANION_BRIDGE_VERSION && ['setConsumer', 'readSnapshot', 'list', 'setLink'].every(name => typeof current[name] === 'function')) {
            attached = current; attached.setConsumer(consumer); attached.setLink(linkHandlers);
        }
    }
    async function action(type, payload = {}) {
        connect();
        // Clearing an account-backed snapshot needs no local companion archive
        // or Qianmu bridge, including on a different device.
        if (!attached && type !== 'companionClear') throw new Error('请先启用支持忆幕关联的千幕版本，并在伴读中打开要关联的书籍');
        if (destroyed || !state.snapshot?.binding || !state.document) throw new Error('请先读取当前聊天的忆幕');
        const binding = structuredClone(state.snapshot.binding), key = bindingKey(binding), owner = attached;
        const view = state.companion ||= {};
        if (view.busy) return false;
        const current = () => !destroyed && !lifecycle().disposed && state.companion === view && attached === owner
            && state.snapshot && bindingKey(state.snapshot.binding) === key;
        view.busy = true; view.error = ''; view.status = ''; emit();
        try {
            if (type === 'companionList') {
                const list = await attached.list();
                if (!current()) return;
                view.list = list; view.preview = null; view.query = null; view.omitted = null;
                view.pick = typeof payload?.key === 'string' ? payload.key : '';
                // 从某条记忆发起：新关联的记忆记在那一层之后；从关联伴读卡发起：记在此刻的最后一层之后。
                view.anchorFloor = Number.isSafeInteger(payload?.anchorFloor) && payload.anchorFloor >= 1 ? payload.anchorFloor : null;
            } else if (type === 'companionPreview') {
                view.preview = null; view.query = null;
                const item = view.list?.items?.find(item => item.key === payload.key);
                if (!item || !view.list.account) throw new Error('请先选择当前账户的伴读记录');
                if (payload.confirmedLocalOwnership !== true || !Number.isSafeInteger(payload.confirmedReadTo) || payload.confirmedReadTo < 0) throw new Error('请先确认本机档案归属与共同已读截止');
                const query = { key: payload.key, confirmedReadTo: payload.confirmedReadTo, confirmed: true,
                    confirmedLocalOwnership: true, expectedAccount: view.list.account };
                const preview = await attached.readSnapshot(query);
                if (!current()) return;
                if (preview.account !== view.list.account || ['key','bookId','scope','persona','avatar'].some(field => preview[field] !== item[field])) throw new Error('账户或伴读归属已变化，请重新读取目录');
                view.omitted = preview.omitted;
                view.preview = validateBookSnapshot(preview); view.query = query;
                view.expectedRevision = state.document.revision;
            } else if (type === 'companionSave') {
                if (!view.preview || !view.query) throw new Error('请先预览并确认要关联的伴读摘要');
                const checked = validateBookSnapshot(await attached.readSnapshot({...view.query, expectedHash: view.preview.hash}));
                if (!current()) return;
                if (JSON.stringify(checked) !== JSON.stringify(view.preview)) throw new Error('伴读摘要已变化，请重新预览后确认');
                const { next, result } = await store(binding, view.expectedRevision, checked, '', view.anchorFloor);
                if (!current()) return;
                if (!confirmed(result, next)) throw new Error('关联保存尚未确认，请保留预览并刷新核对');
                view.preview = null; view.list = null; view.anchorFloor = null; view.status = '已关联。之后的共读记忆会自动更新到这个故事。';
            } else if (type === 'companionClear') {
                const { next, result } = await remove(binding, typeof payload?.key === 'string' ? payload.key : '');
                if (!current()) return;
                if (!confirmed(result, next)) throw new Error('解除结果尚未确认，请刷新核对');
                view.preview = null; view.status = next ? '已解除这本书的关联，原伴读档案未改变。' : '已解除此聊天的伴读关联，原伴读档案未改变。';
            } else throw new Error('未知的伴读关联操作');
            return true;
        } catch (error) { if (current()) view.error = error.message; throw error; }
        finally { view.busy = false; if (current()) emit(); }
    }
    // 一轮总结整完后告诉千幕（推演重构第 5 步）。只是信号：类型、盖到第几层、是不是手动或重做、哪个故事聊天；不带记忆内容。
    // 千幕旧版没有这个入口时什么也不做；千幕那边出错也不影响忆幕。
    function notify(event) {
        try {
            connect();
            if (destroyed || typeof attached?.summarized !== 'function' || !event?.story) return;
            attached.summarized({ kind: event.kind, end: event.end, manual: event.manual === true, redo: event.redo === true,
                story: { avatar: event.story.avatar, file: event.story.file, integrity: event.story.integrity } });
        } catch (error) { console.warn('[忆幕] 总结信号未送达千幕：', error?.message || error); }
    }
    return { action, connect, notify, destroy() { destroyed = true; detach(); } };
}
