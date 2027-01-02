import { SERVICE_VERSION, DEFAULTS, recallCooldownOf, shownFloor, bindingKey, effectiveSettings, fingerprintMessages, sourceMatches, parseObservations, sceneDate, storyDateText } from './contract.mjs';
import { createVectorIndex } from './vector-index.mjs';
import { vectorIdentity } from './vector-contract.mjs';
import { semanticCandidates, buildPlan, renderMemoryPrompt, inspectSources, nextBatch, autoProgress, parseSummary, summaryPrompt, planManualRange, manualBatchFloors, initialRangePreview, estimateTokens, hiddenFloorsFor, autoBacklog, BACKLOG_ASK_FLOORS, fillPlan, sourceRows, observationProtocol } from './core.mjs';
import { nextStage, parseStage, stagePrompt, planStageRange } from './layers.mjs';
import { stageSourceFromParents } from './stage-contract.mjs';
import { recallCandidates } from './recall.mjs';
import { heartOf } from './heart-contract.mjs';
import { growthAsk, readGrowth, growthLog, growthContext } from './growth-core.mjs';
import { createStoryActions } from './story-runtime.mjs';
import { createCompanionActions } from './companion-runtime.mjs';
import { createBackupActions } from './backup-runtime.mjs';
import { validateGeneratedLength } from './scene-contract.mjs';
import { fallbackPrompt, summaryRequestBudget, SUMMARY_SYSTEM } from './budget.mjs';
import { memoryTitle } from './timeline.mjs';
import { sourceLabel } from './source-scope.mjs';
import { isNewerYimuVersion } from './release-version.mjs';
import { buildRetrievalCandidates, retrievalContext } from './retrieval-contract.mjs';
import { discoverVectorCandidates, discoverRerankCandidates } from './vector-contract.mjs';
import { completedSlices } from './stream-slices.mjs';
import { modelUsageFacts } from './model-response.mjs';
import { DAY_OPERATIONS } from './day-contract.mjs';
import { CALENDAR_BATCH, learnYears, wantedYears } from './calendar.mjs';
import { variableDue, variableRequest, variableState, variableBy, variableTaskPrompt, parseVariableLines, takeVariables, settleVariables, VARIABLE_TAG } from './variable-core.mjs';
import { LETTER_LIMITS, LETTER_OPERATIONS } from './letter-contract.mjs';
import { letterInjection, letterRequest, letterSystem, letterText, realLettersDue, storyLetterDue, wantsLetter } from './letter-core.mjs';
import { recollectAsk, parseRecollect, recollectInjection, recollectEvery, recollectDue, recollectTask, recollectCaps, recollectPeople } from './recollect-core.mjs';
// 存录与补记都带上「最多保留片段」与主角名字：超出时按非主角、难忘程度低的先删（规则在 recollect-contract.mjs）。
const keeping = (settings, names) => ({ keep: settings.recollectKeep, main: [names?.char, names?.user].map(name => String(name || '').trim()).filter(Boolean) });
import { diaryWork, diaryPrompt, parseDiary, thoughtDue, thoughtRequest, takeThought, heartInjection, chronicleAsk, parseChronicle, impressionDue, impressionRequest, impressionNotes, takeImpressions, IMPRESSION_TAG, fillPrompt, realDay, HEART_TAG, replySource, settleHeart, sourceState } from './heart-core.mjs';

const uniqueId = () => globalThis.crypto?.randomUUID?.() || `ym_${Date.now()}_${Math.random().toString(36).slice(2)}`;
const equalBinding = (a, b) => !!a && !!b && bindingKey(a) === bindingKey(b);
const clone = value => structuredClone(value);

/** Browser-lifetime coordinator, not a background server or a second source database. */
export function createController({ host, api, onChange = () => {}, onNotice = () => {}, countTokens = null, id = uniqueId, defer = fn => setTimeout(fn, 0), latestService = null, sourceRetryMs = 350, interceptWaitMs = 4000, semanticWaitMs = null, vectorSyncDelayMs = 1500, serviceFreshMs = 60000, roundStore = globalThis.localStorage ?? null, journal = null }) {
    // ST 保存聊天时会整份替换聊天文件。服务端核对原文若恰好跨在这次保存上，就会报「来源不可用」——
    // 这只是撞上了保存，并非原文真的变了。稍等片刻重读一次即可分辨；确实不可用（聊天已迁走、
    // 创建未完成、原件缺失）时第二次仍是同样结果，照常按不可用处理。
    async function readSource(binding) {
        const first = await api.read(binding);
        if (first?.sourceAvailable !== false || first.document?.movedTo || (first.document?.creation && first.document.creation.status !== 'complete')) return first;
        await new Promise(resolve => setTimeout(resolve, sourceRetryMs));
        return api.read(binding);
    }
    const state = { vectorIndex: { status: 'idle', total: 0, indexed: 0 }, loading: false, error: '', errorPage: '', status: '', streamPreview: '', streamSlices: [], snapshot: null, document: null, defaults: null, daybook: null, letterBox: null, letterWork: {}, busy: false, profiles: [], lastUsed: null, lastSkip: null, retrieval: { mode: 'lexical', vector: { status: 'planned' }, rerank: { status: 'planned' }, candidates: [], lastRun: null }, failedWork: null, backlogAsk: null, sourceAvailable: false, invalidSourceIds: [], manage: { items: null, loading: false, error: '' },
        service: { status: 'unknown', version: '', requiredVersion: SERVICE_VERSION } };
    let sequence = 0, serviceSequence = 0, disposed = false, generation = 0, generating = false, prepared = null, refreshing = null, skipSeq = 0, offered = false;
    const jobs = new Map(), localStops = new Set(), failedJobs = new Map(), failures = new Map();
    const cancelledRounds = new Map();
    // 旧楼很多（超出 80 层没整理）时，自动总结先停下来问一次要不要从首层开始；答过「是」的聊天记在本机，不再问。
    const backlogYes = new Set(), backlogTold = new Set();
    const backlogKey = binding => `yimu:backlog-ok:${bindingKey(binding)}`;
    const backlogAccepted = binding => { if (backlogYes.has(bindingKey(binding))) return true; try { return roundStore?.getItem(backlogKey(binding)) === '1'; } catch { return false; } };
    const backlogForget = binding => { backlogYes.delete(bindingKey(binding)); try { roundStore?.removeItem(backlogKey(binding)); } catch { /* 无本机存储 */ } };
    let refreshTimer = null, generationRefresh = null;
    // Entry/enable rounds announce a catch-up start; settle polling covers ST
    // paths that start a round but never block input (slash-command aborts).
    let catchUp = true, settleTimer = null, settleIdle = 0, saveTimer = null, saveWaits = 0;
    const SETTLE_POLL_MS = 3000, SAVE_POLL_MS = 1500, SAVE_POLL_LIMIT = 8;
    const hostBusy = () => { try { return typeof host.busyGenerating === 'function' ? host.busyGenerating() : null; } catch { return null; } };
    // 手动发起的整理不能悄悄不动：做不了就说明原因。「正在生成」的标记若已过期（ST 实际并没有在生成），就地清掉再继续。
    const manualStartReady = key => {
        if (jobs.has(key)) throw new Error('已有一轮整理在进行，请等它结束或先停止');
        if (generating) {
            if (hostBusy() === true) throw new Error('正在生成回复，等回复结束后再总结');
            generating = false; clearTimeout(settleTimer); settleTimer = null; settleIdle = 0;
        }
        if (!state.sourceAvailable) throw new Error('当前聊天原件尚未通过核对，请保存聊天后重新打开忆幕');
        localStops.delete(key);
    };
    // 只有实际出现对应回复，才把摘录记入本机召回表。停止、空回包、换聊天不计。
    let growthReply = null;
    const settled = (stopped = false) => {
        const sent = growthReply;
        growthReply = null;
        if (!stopped && sent?.received && sent.generation === generation && isCurrent(sent.binding)) {
            const reply = host.lastReply?.(sent.binding);
            if (reply?.floor === sent.end + 1 && reply.text.trim()) rememberRecall(sent.binding, sent.ids.map(id => ({ id })), sent.end);
        }
        clearTimeout(settleTimer); settleTimer = null; settleIdle = 0;
        generating = false; prepared = null; host.clear();
        const binding = state.snapshot?.binding;
        // 心迹先摘走并存下，再去做回复后的刷新与自动总结（它们读的应该是去掉那一段之后的正文）。
        const after = () => { if (binding && !disposed) { deferFor(binding, () => refresh({ quiet: true, auto: true })); queueRecollect(binding); } };
        if (thoughtAsk) finishThought().catch(error => console.warn('[忆幕] 心迹未存入：', error?.message || error)).then(after); else after();
    };
    const pollSettle = stamp => {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
            if (disposed || !generating || stamp !== generation) return;
            const busy = hostBusy();
            if (busy === null) return; // No live signal: rely on ST events only.
            settleIdle = busy === false ? settleIdle + 1 : 0;
            if (settleIdle >= 2) settled(); else pollSettle(stamp);
        }, SETTLE_POLL_MS);
    };
    // ST saves the chat file after the reply ends. Retry quietly until the
    // file has caught up, instead of failing a round on a half-saved source.
    const waitForSave = () => {
        clearTimeout(saveTimer);
        if (disposed || saveWaits >= SAVE_POLL_LIMIT) { saveWaits = 0; return; }
        saveWaits++;
        saveTimer = setTimeout(() => { saveTimer = null; if (!disposed) void refresh({ quiet: true, auto: true }); }, SAVE_POLL_MS);
    };
    const snapshotState = () => ({ ...state,
        busy: state.busy || Boolean(state.snapshot && jobs.get(bindingKey(state.snapshot.binding)) && !jobs.get(bindingKey(state.snapshot.binding)).probing),
        failedWork: state.snapshot ? failures.get(bindingKey(state.snapshot.binding)) || null : null,
        activeEntryId: state.snapshot ? jobs.get(bindingKey(state.snapshot.binding))?.entryId || null : null,
        manualJob: state.snapshot && jobs.get(bindingKey(state.snapshot.binding))?.manual ? { ...jobs.get(bindingKey(state.snapshot.binding)).manual } : null,
        fillJob: state.snapshot && jobs.get(bindingKey(state.snapshot.binding))?.fill ? { ...jobs.get(bindingKey(state.snapshot.binding)).fill } : null,
        paused: state.snapshot && localStops.has(bindingKey(state.snapshot.binding)) });
    // 记忆调阅的「上一轮」记录按聊天存在本机（只存条目编号与数字，不存正文），重开 ST 后还能看到。
    // 新一轮生成开始时内存里的记录会先清空，但本机那份留到下一次有结果时才被替换。
    // 「被想起就回暖」的楼层表也放在同一份记录里，不再单开一个键。
    let roundSaved = null;
    const roundKey = binding => `yimu:last-round:${bindingKey(binding)}`;
    const readRound = binding => {
        try { return JSON.parse(roundStore?.getItem(roundKey(binding)) || 'null'); } catch { return null; }
    };
    const writeRound = (binding, record) => { try { roundStore?.setItem(roundKey(binding), JSON.stringify(record)); } catch { /* 存不下不影响使用 */ } };
    const rememberRound = () => {
        const used = state.lastUsed, skip = state.lastSkip, binding = state.snapshot?.binding;
        if (!binding || !used && !skip || used?.restoredAt || skip?.restoredAt || roundSaved === (used || skip)) return;
        roundSaved = used || skip;
        const before = readRound(binding);
        const record = { at: Date.now(), recall: before?.recall || {}, ...(before?.candidates ? { candidates: before.candidates } : {}),
            used: used ? { memoryIds: (used.entries || []).map(entry => entry.id), tokens: used.tokens, estimated: true, status: used.status, semantic: used.semantic === true, rerank: used.rerank === true, scores: used.scores || {},
            sourceReplacement: used.sourceReplacement, removedFloors: used.removedFloors, recentFloors: used.recentFloors, requestTokens: used.requestTokens, contextTokens: used.contextTokens, responseTokens: used.responseTokens } : null,
            skip: used ? null : { stage: skip.stage, reason: skip.reason, offered: skip.offered === true, ...(skip.message ? { message: skip.message } : {}) } };
        writeRound(binding, record);
    };
    // 「被想起就回暖」：记下每条记忆最近一次被带进请求的楼层。与上一轮记录同一份本机数据，不回传账户。
    const recallAtMap = binding => {
        const saved = readRound(binding)?.recall;
        return saved && typeof saved === 'object' ? new Map(Object.entries(saved)) : null;
    };
    const rememberRecall = (binding, entries, floor = state.snapshot?.messages?.length || 0) => {
        const current = recallAtMap(binding) || new Map();
        for (const entry of entries || []) if (entry?.id) {
            current.delete(entry.id); // 更新已有键时也应移到末尾，避免刚用过又被截掉。
            current.set(entry.id, floor);
        }
        // 上限：只留最近 300 条，防止长期聊天的本机记录无限增长。
        const recall = Object.fromEntries([...current].slice(-300));
        if (isCurrent(binding)) state.recalledAt = recall; // 记忆页按它标「冷却／淡去／沉底」
        const record = readRound(binding) || { at: Date.now() };
        writeRound(binding, { ...record, recall });
    };
    // 检索页「最近一次候选」：每轮回复时真正比较过的那一批。只存编号与分数，标题与楼层按编号取现在的。
    const showCandidates = rows => {
        const byId = new Map((state.document?.entries || []).map(entry => [entry.id, entry]));
        return (Array.isArray(rows) ? rows : []).filter(row => byId.has(row?.id)).map(row => { const entry = byId.get(row.id);
            return { ...row, title: entry.title || (entry.kind === 'manual' ? '自定义切片' : '记忆切片'), kind: 'local', sourceLabel: sourceLabel(entry) }; });
    };
    const rememberCandidates = (binding, rows) => {
        if (!isCurrent(binding) || !rows?.length) return;
        state.retrieval = { ...state.retrieval, candidates: showCandidates(rows) };
        writeRound(binding, { ...(readRound(binding) || { at: Date.now() }), candidates: rows });
    };
    const restoreRound = binding => {
        if (!state.retrieval.candidates.length) state.retrieval = { ...state.retrieval, candidates: showCandidates(readRound(binding)?.candidates) };
        state.recalledAt = Object.fromEntries(recallAtMap(binding) || []);
        if (state.lastUsed || state.lastSkip || generating) return;
        const record = readRound(binding);
        if (!record || !Number.isFinite(record.at)) return;
        // 只取回上一次真正注入的记忆（条目与 token，记忆调阅里要看）；「本轮未改写请求」这类
        // 上一轮的提示不再挂到面板上，重新打开时从空白开始。
        if (record.used && Array.isArray(record.used.memoryIds)) state.lastUsed = { ...record.used, restoredAt: record.at };
    };
    const emit = () => { if (!disposed) { rememberRound(); watchVectors(); onChange(snapshotState()); } };
    // —— 切片向量跟着切片走 ——
    // 向量存在账户里（按聊天一份）。切片落定或改动后过一小会儿自动把缺的补上；生成中不发，失败了隔一阵再试，不弹窗。
    // 这里只管「有没有向量」；谁进请求仍由选记忆那一步决定。
    const vectorIndex = typeof api.vectorsRead === 'function' && typeof api.vectorsWrite === 'function' && typeof host.connectionApi?.attachVectorStore === 'function'
        ? createVectorIndex({ client: api }) : null;
    if (vectorIndex) host.connectionApi.attachVectorStore(vectorIndex);
    let vectorSeen = '', vectorTimer = null, vectorJob = null, vectorFailures = 0;
    const vectorConfig = () => { try { return host.connectionApi?.vectorRead?.() || null; } catch { return null; } };
    const vectorOn = () => Boolean(state.document?.enabled && !state.document.movedTo && effectiveSettings(state.document, state.defaults).vectorEnabled === true
        && !host.connectionApi?.vectorChatOff?.(state.document.binding));
    const vectorMark = () => {
        const doc = state.document, config = vectorConfig();
        return doc ? `${bindingKey(doc.binding)}\n${doc.revision}\n${vectorOn()}\n${config?.apiUrl || ''}\n${vectorIdentity(config || {})}` : '';
    };
    const setVectorState = patch => { state.vectorIndex = { ...state.vectorIndex, ...patch }; };
    const planVectors = delay => {
        if (!vectorIndex || vectorSyncDelayMs === null || disposed) return;
        clearTimeout(vectorTimer);
        vectorTimer = setTimeout(() => { vectorTimer = null; syncVectors().catch(error => console.warn('[忆幕] 向量同步没有完成', error)); }, delay);
        vectorTimer?.unref?.();
    };
    // 每次界面刷新都会走到这里：文档、全局设置、连接设置都没换过就不再算一遍。
    let vectorDocSeen = null, vectorDefaultsSeen = null, vectorStale = true;
    const stopVectorWatch = vectorIndex && typeof host.connectionApi.subscribe === 'function'
        ? host.connectionApi.subscribe(() => { vectorStale = true; if (!disposed) watchVectors(); }) : () => {};
    function watchVectors() {
        if (!vectorIndex) return;
        if (!vectorStale && state.document === vectorDocSeen && state.defaults === vectorDefaultsSeen) return;
        vectorDocSeen = state.document; vectorDefaultsSeen = state.defaults; vectorStale = false;
        const mark = vectorMark();
        if (mark === vectorSeen) return;
        vectorSeen = mark; vectorFailures = 0;
        if (!mark) { state.vectorIndex = { status: 'idle', total: 0, indexed: 0 }; return; }
        // 索引当场打开（读账户里存下的那份），这样同步之前就开始的一轮生成算出的向量也记得进去；补算稍后再做。
        if (vectorSyncDelayMs !== null && vectorOn()) vectorIndex.open(state.document.binding).catch(error => console.warn('[忆幕] 向量索引没有打开', error));
        planVectors(vectorSyncDelayMs ?? 0);
    }
    // manual：用户点的「同步」——不看自动的开关与退避，失败原样抛给界面。
    async function syncVectors({ manual = false } = {}) {
        if (!vectorIndex || disposed) return null;
        const doc = state.document, binding = doc?.binding;
        if (!doc) { if (manual) throw new Error('请先打开一个聊天'); return null; }
        const config = vectorConfig(), ready = Boolean(config?.apiUrl && config?.model);
        const count = semanticCandidates(doc).length;
        if (!manual && !vectorOn()) { setVectorState({ status: 'off', syncing: false, error: '', total: count, indexed: 0 }); emit(); return null; }
        if (!ready) { if (manual) throw new Error('请先填好向量 API URL 与模型'); setVectorState({ status: 'unconfigured', syncing: false, error: '', total: count, indexed: 0 }); emit(); return null; }
        // 正在补算时又有变化：连接没换就等这一趟完了再看一遍，换了模型或维度就停掉旧的、按新的来。
        const mark = `${config.apiUrl}\n${vectorIdentity(config)}`;
        if (vectorJob) { if (!manual && vectorJob.mark === mark) { planVectors(2000); return null; } vectorJob.abort(); }
        if (generating && !manual) { planVectors(3000); return null; }
        const controller = new AbortController(); controller.mark = mark; vectorJob = controller;
        const candidates = semanticCandidates(doc), still = () => !disposed && vectorJob === controller && isCurrent(binding);
        try {
            await vectorIndex.open(binding);
            if (!still()) return null;
            const before = await host.connectionApi.vectorCoverage({ candidates });
            if (!still()) return null;
            setVectorState({ status: before.indexed >= before.total ? 'ready' : 'syncing', syncing: before.indexed < before.total, total: before.total, indexed: before.indexed, model: config.model, error: '', refused: 0, missing: before.missing, dims: vectorIndex.status().dims });
            emit();
            if (before.indexed >= before.total) { await vectorIndex.retain(candidates.map(candidate => candidate.text.trim())); await vectorIndex.flush(); return before; }
            let last = 0;
            const result = await host.connectionApi.vectorSync({ candidates, signal: controller.signal, onProgress: (indexed, total) => {
                if (!still() || Date.now() - last < 400) return;
                last = Date.now(); setVectorState({ indexed, total }); emit();
            } });
            if (!still()) return null;
            await vectorIndex.retain(candidates.map(candidate => candidate.text.trim())); await vectorIndex.flush();
            vectorFailures = 0;
            const after = await host.connectionApi.vectorCoverage({ candidates });
            if (!still()) return null;
            setVectorState({ missing: after.missing, dims: vectorIndex.status().dims });
            setVectorState({ status: result.indexed >= result.total ? 'ready' : 'partial', syncing: false, total: result.total, indexed: result.indexed, refused: result.refused, model: result.model, error: vectorIndex.status().error ? `向量没存进账户：${vectorIndex.status().error}` : '', at: Date.now() });
            emit();
            return result;
        } catch (error) {
            if (!still()) return null;
            const message = String(error?.message || error).slice(0, 200);
            setVectorState({ status: 'error', syncing: false, error: message, at: Date.now() });
            emit();
            if (manual) throw error;
            // 自动的：隔 30 秒、2 分钟、10 分钟各再试一次，之后等切片或设置有变化再说。
            if (vectorFailures < 3) planVectors([30000, 120000, 600000][vectorFailures++]);
            return null;
        } finally { if (vectorJob === controller) vectorJob = null; }
    }
    async function clearVectors() {
        if (!vectorIndex || !state.document) throw new Error('请先打开一个聊天');
        vectorJob?.abort(); clearTimeout(vectorTimer); vectorTimer = null;
        await vectorIndex.open(state.document.binding);
        host.connectionApi.clearVectorCache?.();
        const removed = await vectorIndex.clear();
        const problem = vectorIndex.status().error;
        if (problem) throw new Error(`账户里的向量没清掉：${problem}`);
        setVectorState({ status: 'empty', syncing: false, indexed: 0, total: semanticCandidates(state.document).length, missing: semanticCandidates(state.document).map(candidate => candidate.id), error: '', refused: 0, at: Date.now() });
        emit();
        return removed;
    }
    const isCurrent = binding => equalBinding(state.snapshot?.binding, binding);
    // A streamed summary reports every chunk. Each report used to repaint the whole panel (every memory card
    // included); the preview text is kept current on every chunk, and the panel is told at most ~8 times a second.
    let streamTimer = null;
    const streamChunk = binding => (_chunk, accumulated) => {
        if (disposed || !isCurrent(binding) || typeof accumulated !== 'string') return;
        state.streamPreview = accumulated.slice(-12000);
        state.streamSlices = completedSlices(accumulated);
        if (liveLog) note(() => journal.update(liveLog, { raw: accumulated }, { persist: false }));
        if (streamTimer === null) streamTimer = setTimeout(() => { streamTimer = null; emit(); }, 120);
    };
    // 日志只是旁路记录：它出任何错都不能影响整理与生成。
    let liveLog = null;
    const note = task => { if (!journal) return null; try { return task(); } catch { return null; } };
    const chatLabel = binding => String(binding?.file || '');
    // 日志只展示整理输入。用量估算另计完整请求。
    const promptText = prompt => typeof prompt === 'string' ? prompt : JSON.stringify(prompt, null, 2);
    const openLog = ({ prompt, ...entry }) => { const request = prompt === undefined ? undefined : promptText(prompt);
        liveLog = note(() => journal.add({ status: 'loading', ...entry, ...(request !== undefined ? { request, requestTokens: estimateTokens(request) } : {}) })); return { id: liveLog, started: Date.now() }; };
    const logHooks = log => log?.id ? {
        onRequest: messages => note(() => journal.update(log.id, { requestTokens: estimateTokens(JSON.stringify(messages)) }, { persist: false })),
        onReply: ({ reasoning, usage } = {}) => note(() => { const thought = typeof reasoning === 'string' ? reasoning : '';
            journal.update(log.id, { reasoning: thought, reasoningTokens: thought ? estimateTokens(thought) : 0, usage: modelUsageFacts(usage) }, { persist: false }); }),
    } : {};
    const closeLog = (log, patch) => { if (log?.id) note(() => journal.update(log.id, { durationMs: Date.now() - log.started, ...patch })); if (liveLog === log?.id) liveLog = null; };
    // 失败的那一次也要留下「收到了什么」：流式途中已记下的保持不动，否则用失败带出来的内容（半截正文、只有思考的回复）。
    const failedReply = (log, error) => {
        const received = typeof error?.received === 'string' ? error.received : '';
        if (!log?.id || !received) return {};
        const kept = note(() => journal.list().find(item => item.id === log.id)?.raw) || '';
        return kept ? {} : { raw: received, responseTokens: estimateTokens(received) };
    };
    const notice = (message, tone = 'success') => {
        if (disposed || typeof onNotice !== 'function' || typeof message !== 'string' || !message) return;
        try { onNotice(message, tone); } catch { /* Notifications must never affect persistence. */ }
    };
    async function generateWithRetries(prompt, options, { binding, label, start, end, retryState, stillCurrent } = {}) {
        let lastError;
        for (let retry = 0; retry <= 3; retry++) {
            if (options.signal?.aborted || disposed) throw lastError || new Error('本次整理已中止');
            if (stillCurrent && !stillCurrent()) throw new Error('聊天或角色卡已变化，本次整理未发送。');
            try { return await host.generate(prompt, options); }
            catch (error) {
                lastError = error;
                if (options.signal?.aborted || disposed || localStops.has(bindingKey(binding))) throw error;
                if (retry === 0) notice(`本次${label}失败，发起重试：${error?.message || '未知错误'}`, 'warning');
                if (isCurrent(binding)) {
                    state.status = `正在重试${label}（${retry + 1}/3）· 楼层${shownFloor(start)}–${shownFloor(end)}`;
                    emit();
                }
            }
        }
        if (retryState) retryState.exhausted = true;
        throw lastError || new Error('未知错误');
    }
    const deferFor = (binding, task, stamp = generation) => {
        const target = clone(binding);
        defer(async () => {
            if (disposed || generation !== stamp || !isCurrent(target)) return;
            const snapshot = await host.snapshot().catch(() => null);
            if (disposed || generation !== stamp || !isCurrent(target) || !equalBinding(snapshot?.binding, target)) return;
            return task();
        });
    };
    const lifecycle = () => ({disposed, generation, generating, paused: state.snapshot && localStops.has(bindingKey(state.snapshot.binding))});
    const storyActions = createStoryActions({state, host, api, emit, id, lifecycle, refresh});
    const companionActions = createCompanionActions({state, api, change, emit, id, lifecycle, host});
    const backupActions = createBackupActions({state, host, api, emit, id, lifecycle, refresh});
    const adopt = (binding, result) => {
        if (!disposed && isCurrent(binding)) {
            if (result.document && (!state.document || result.document.revision >= state.document.revision)) state.document = result.document;
            if (result.defaults && (!state.defaults || result.defaults.revision >= state.defaults.revision)) state.defaults = result.defaults;
            if (typeof result.sourceAvailable === 'boolean') state.sourceAvailable = result.sourceAvailable;
            if (Array.isArray(result.invalidSourceIds)) state.invalidSourceIds = result.invalidSourceIds;
            emit();
        }
    };

    function summaryRun(settings, snapshot) {
        const connection = typeof host.summaryConnection === 'function' ? host.summaryConnection(settings) : null;
        const context = connection ? connection.contextTokens : settings.profileId ? 0 : snapshot.maxContext || 8192;
        const output = connection?.maxTokens || snapshot.maxResponse || 2048;
        if (connection?.mode === 'profile' && !context) throw new Error('旧版 ST 连接无法确认上下文容量，请在 API设置中重新选择连接方式');
        if (!Number.isSafeInteger(context) || context <= output + 512) {
            throw new Error('此连接的上下文不足，请检查连接设置');
        }
        // The trigger is a preferred batch size, not a second connection limit.
        // Reserve output and framing here; the host checks the complete prompt again.
        settings.inputCapacity = context - output - 512;
        settings.batch = Math.min(settings.trigger, settings.inputCapacity);
        // 规划与实际发送必须同一口径：发送时固定带身份锚定，所以规划也要算上它。
        const fitsPrompt = prompt => summaryRequestBudget(prompt, SUMMARY_SYSTEM) + output <= context;
        settings.fitsSummaryBatch = (messages, batch) => fitsPrompt(summaryPrompt(messages, batch, settings));
        settings.fitsStage = parents => fitsPrompt(stagePrompt(parents, settings));
        return { settings, connection, fitsPrompt, options: { profileId: settings.profileId, model: settings.model, ...(connection ? { connection } : {}) } };
    }

    // 原生隐藏的落点。忆幕只改自己决定要改的楼层，并且每次都从当前聊天重新核对，
    // 绝不凭一份旧记录去改别的楼层：用户手动隐藏的那几层永远是用户自己的事。
    // 关闭忆幕、停用或原文不再成立时，把忆幕隐藏过、但现在不该隐藏的楼层还原。
    // 隐藏失败不能再被悄悄吞掉：曾因漏了一个导入，隐藏整条链路从未生效却毫无痕迹。
    const reportHideFailure = error => { try { console.warn('[忆幕] 隐藏旧楼未完成：', error); } catch { /* 无控制台 */ } };
    async function syncHidden(document, settings, { restoreAll = false } = {}) {
        if (typeof host.applyHidden !== 'function' || !state.snapshot?.binding) return null;
        const messages = state.snapshot.messages || [];
        const want = restoreAll || !document?.enabled ? []
            : hiddenFloorsFor(document, messages, { recent: settings?.recent ?? DEFAULTS.recent }).floors;
        // 「哪些楼是忆幕藏的」记在消息自身（extra.yimu_hidden），host 据此只还原忆幕自己藏过的楼层。
        return host.applyHidden(want, state.snapshot.binding);
    }

    function positionAfter(entry, document, snapshot) {
        if (!entry) return snapshot.messages.length;
        if (entry.origin) return Math.min(snapshot.messages.length, document.lineage?.bridgeCount || document.lineage?.bridgeHashes?.length || snapshot.messages.length);
        if (entry.placement) return entry.placement.fromFloor;
        const ranges = entry.source?.ranges || (entry.source ? [entry.source] : []);
        if (ranges.length) return Math.max(...ranges.map(range => range.end));
        if (entry.kind === 'stage') return Math.max(1, ...entry.source.parents.map(ref => positionAfter(document.entries.find(item => item.id === ref.id), document, snapshot)));
        return snapshot.messages.length;
    }

    function insertionAfter(entry, document) {
        if (entry?.kind !== 'stage') return entry?.id;
        const parents = new Set(entry.source.parents.map(ref => ref.id));
        const ids = new Set([entry.id, ...parents, ...document.entries.filter(item => item.kind === 'excerpt' && parents.has(item.parent?.id)).map(item => item.id)]);
        return (document.entryOrder || document.entries.map(item => item.id)).filter(id => ids.has(id)).at(-1) || entry.id;
    }

    async function change(binding, operation) {
        try { const result = await api.change(binding, operation); adopt(binding, result); return result; }
        catch (error) {
            // One read can confirm an acknowledged-lost write; never blindly repeat a mutation.
            try {
                const fresh = await readSource(binding); adopt(binding, fresh);
                if (fresh.document.operations.includes(operation.id)) return { ...fresh, outcome: 'confirmed' };
            } catch { /* The original error remains the factual result. */ }
            throw error;
        }
    }

    // 后台静默刷新（一轮生成至少三次）不必每次都先探一遍服务：刚确认过正常就直接读数据，读失败自会报出来。
    let serviceOkAt = 0;
    const serviceFresh = () => state.service?.status === 'ok' && Date.now() - serviceOkAt < serviceFreshMs;
    async function checkService() {
        const ticket = ++serviceSequence;
        state.service = { status: 'checking', version: '', requiredVersion: SERVICE_VERSION }; emit();
        try {
            const value = await api.health();
            if (!disposed && ticket === serviceSequence) {
                const version = typeof value?.version === 'string' ? value.version : '';
                state.service = { status: 'ok', version, requiredVersion: SERVICE_VERSION }; serviceOkAt = Date.now(); emit();
                // A published service newer than the running one is a soft notice, never a block.
                if (typeof latestService === 'function') Promise.resolve().then(() => latestService()).then(latest => {
                    if (disposed || ticket !== serviceSequence || state.service.status !== 'ok' || !isNewerYimuVersion(version, latest)) return;
                    state.service = { ...state.service, latest }; emit();
                }).catch(() => {});
            }
        } catch (error) {
            if (!disposed && ticket === serviceSequence) {
                state.service = { status: error?.code === 'yimu_version' ? 'mismatch' : 'error', version: typeof error?.currentVersion === 'string' ? error.currentVersion : '', requiredVersion: SERVICE_VERSION }; emit();
            }
            throw error;
        }
    }

    async function refresh({ quiet = false, auto = false, probe = true } = {}) {
        companionActions.connect();
        const ticket = ++sequence, refreshGeneration = generation;
        if (!quiet) { state.loading = true; state.error = ''; emit(); }
        const task = (async () => {
            let identityFailed = false;
            try {
                // Manual opening/refresh can verify installation on ST's homepage
                // without requiring a real chat. Quiet homepage work stays unchanged.
                let serviceError = null;
                if (!quiet) try { await checkService(); } catch (error) { serviceError = error; }
                if (ticket !== sequence || disposed) return;
                let snapshot;
                try { snapshot = await host.snapshot(); }
                catch (error) {
                    identityFailed = true;
                    if (!serviceError && (!quiet || state.service.status === 'ok') && typeof api.defaults === 'function') {
                        const data = await api.defaults();
                        if (ticket !== sequence || disposed) return;
                        host.clear(); prepared = null;
                        state.snapshot = null; state.document = null; state.lastUsed = null; state.lastSkip = null; state.retrieval = { mode: 'lexical', vector: { status: 'planned' }, rerank: { status: 'planned' }, candidates: [], lastRun: null }; state.sourceAvailable = false; state.invalidSourceIds = [];
                        state.story = {}; state.companion = {};
                        state.defaults = data.defaults; state.profiles = host.profiles(); state.busy = false; state.streamPreview = ''; state.status = '';
                        state.error = error.message === '请先打开一个角色的聊天' ? '' : error.message;
                        state.errorPage = 'overview'; state.loading = false; emit(); return;
                    }
                    throw serviceError || error;
                }
                if (ticket !== sequence || disposed) return;
                const switched = !equalBinding(snapshot.binding, state.snapshot?.binding);
                if (switched) {
                    if (state.letterBox?.avatar !== snapshot.binding.avatar) {
                        mailboxRead++; state.letterBox = null;
                    }
                    host.clear(); prepared = null;
                    state.document = null; state.defaults = null; state.lastUsed = null; state.lastSkip = null; state.retrieval = { mode: 'lexical', vector: { status: 'planned' }, rerank: { status: 'planned' }, candidates: [], lastRun: null }; state.streamPreview = ''; state.status = ''; state.error = ''; state.sourceAvailable = false; state.busy = false; state.invalidSourceIds = []; state.backlogAsk = null;
                    state.story = storyActions.forBinding(snapshot.binding); state.companion = {};
                }
                state.snapshot = snapshot; state.profiles = host.profiles(); emit();
                if (serviceError) throw serviceError;
                // 生成前的那次刷新不先探服务：探测是一次额外的网络往返，而紧接着的读取本身失败就会如实报出来。
                // 用户两次发言通常间隔超过一分钟，按「刚确认过就跳过」的规则几乎每轮都会多等这一趟。
                if (quiet && probe && !serviceFresh()) await checkService();
                const data = await readSource(snapshot.binding);
                if (ticket !== sequence || disposed) return;
                const live = await host.snapshot();
                if (!equalBinding(live.binding, snapshot.binding)) return;
                state.snapshot = live;
                adopt(snapshot.binding, data);
                if (state.document?.revision === 0 && !state.document.entries.length) void offerBranch(snapshot.binding);
                // ST 重载同一个聊天时有一瞬间聊天是空的：那时什么都不判，否则全部切片会被当成「正文变化」存下来（12-24 查实）。
                const readable = live.messages.length > 0;
                if (!readable) state.invalidSourceIds = [];
                const inspection = readable ? await inspectSources(state.document, live.messages) : { hashes: [], invalid: [] };
                // 服务端这次没读到聊天文件时（正赶上保存），它给的名单不作数，不能存成失效。
                if (readable && data.sourceAvailable) for (const entry of state.document.entries) {
                    if (state.invalidSourceIds.includes(entry.id) && entry.status === 'active' && !inspection.invalid.some(i => i.id === entry.id)) inspection.invalid.push({ id: entry.id, revision: entry.revision });
                }
                if (ticket !== sequence || disposed) return;
                if (inspection.invalid.length) {
                    // Invalidations are persisted independently; an error still excludes them at injection time.
                    try { await change(snapshot.binding, { id: id(), type: 'invalidate', entries: inspection.invalid }); }
                    catch (error) { state.error = error.message; }
                }
                // 先前误标的：原文指纹其实还对得上的切片，按「确认切片」恢复（服务端照样核对原文），不用用户逐条点。
                if (readable && data.sourceAvailable && probe && !generating) {
                    const matched = state.document.entries.filter(entry => entry.kind === 'summary' && !entry.origin && entry.status === 'invalid'
                        && sourceMatches(entry.source, inspection.hashes)).sort((a, b) => a.source.start - b.source.start);
                    for (const entry of matched) {
                        if (ticket !== sequence || disposed) return;
                        try { await change(snapshot.binding, { id: id(), type: 'entry', action: 'acceptSource', entryId: entry.id, expectedRevision: entry.revision, hashes: [...entry.source.hashes] }); }
                        catch (error) { console.warn('[忆幕] 误标的切片没有恢复：', error?.message || error); break; }
                    }
                }
                // 回复被删掉了（删楼、删一页滑动、重新生成前删掉最后一层）：那些回复里写下的心迹与存照一并撤回，挪了位置的认回新楼层。
                // 只在 ST 真的发出删楼之后做，并且聊天已经读进来：ST 重载同一个聊天时有一瞬间聊天是空的，
                // 先前按「楼层超出眼下楼数」判断，赶上那一瞬间就会把全部心迹与存照当成删掉（12-19 查实）。
                const heart = state.document?.heart, settleNow = deletedFloors && !generating && live.messages.length > 0;
                if (settleNow) deletedFloors = false;
                const settled = settleNow && heart ? settleHeart(heart, live.messages) : null;
                if (settled && (settled.moves.length || settled.drops.length || heart.thoughtFloor > settled.rewind || heart.impressionFloor > settled.rewind)) {
                    try { adopt(snapshot.binding, { ...data, document: (await change(snapshot.binding, { id: id(), type: 'heartSettle', moves: settled.moves, drops: settled.drops, rewind: settled.rewind, at: Date.now() })).document }); }
                    catch (error) { console.warn('[忆幕] 删掉的楼层里的心迹没有撤回：', error?.message || error); }
                }
                // 变量同样：删掉的回复里写下的变化撤回，删了前面楼层挪了位置的认回新楼层（同样只认真的删楼）。
                const variablesSettled = settleNow ? settleVariables(state.document?.variables, live.messages) : null;
                if (variablesSettled) {
                    try { adopt(snapshot.binding, { ...data, document: (await change(snapshot.binding, { id: id(), type: 'varSettle', ...variablesSettled, at: Date.now() })).document }); }
                    catch (error) { console.warn('[忆幕] 删掉的楼层里的变量没有撤回：', error?.message || error); }
                }
                if (!data.sourceAvailable) { host.clear(); offered = false; state.error = '当前聊天原件尚未通过核对；请保存聊天后重新打开忆幕。'; }
                state.loading = false; restoreRound(snapshot.binding); emit();
                // 隐藏随原文一起核对：删层、改层、停用之后边界可能变了，这里只做核对与还原。
                // 生成进行中绝不改聊天——ST 已经装配好本轮消息，这时改会让两边对不上、本轮丢掉记忆。
                if (!generating) void syncHidden(state.document, effectiveSettings(state.document, state.defaults)).catch(reportHideFailure);
                queueLetters();
                if (auto && !disposed) deferFor(snapshot.binding, () => start().catch(() => {}), refreshGeneration);
            } catch (error) {
                if (ticket !== sequence || disposed) return;
                if (identityFailed) {
                    state.snapshot = null; state.document = null; state.defaults = null; state.lastUsed = null; state.lastSkip = null; state.retrieval = { mode: 'lexical', vector: { status: 'planned' }, rerank: { status: 'planned' }, candidates: [], lastRun: null };
                    state.busy = false; state.streamPreview = ''; state.status = ''; state.invalidSourceIds = [];
                }
                host.clear(); prepared = null; state.sourceAvailable = false; state.error = error.message; state.errorPage = 'overview'; state.loading = false; emit();
            }
        })();
        refreshing = task;
        try { await task; } finally { if (refreshing === task) refreshing = null; }
    }

    async function start({ force = false, entryId = null, range: requestedRange = null, expectedRange = null, batchFloors, historyOnly = false, errorPage = entryId ? 'memory' : requestedRange || historyOnly ? 'overview' : 'memory' } = {}) {
        if (disposed || generating || !state.document?.enabled || !state.sourceAvailable || !state.snapshot || !force && !state.document.autoSummary) {
            if (force && !disposed && state.snapshot) { state.error = generating ? '正在生成回复，等回复结束后再总结' : !state.sourceAvailable ? '当前聊天原件尚未通过核对，请保存聊天后重新打开忆幕' : '此聊天尚未启用忆幕'; state.errorPage = errorPage; emit(); }
            return;
        }
        // Automatic rounds never overlap a reply that is still streaming.
        if (!force && hostBusy() === true) { waitForSave(); return; }
        const binding = clone(state.snapshot.binding), key = bindingKey(binding);
        if (jobs.has(key) || localStops.has(key)) {
            if (force) { state.error = jobs.has(key) ? '已有一轮整理在进行，请等它结束或先停止' : '此聊天的忆幕已停用，请重新启用后再总结'; state.errorPage = errorPage; emit(); }
            return;
        }
        const doc = clone(state.document), runGeneration = generation;
        const cancelled = cancelledRounds.get(key);
        if (!force && cancelled?.epoch === doc.epoch && cancelled.total === state.snapshot.messages.length) return;
        cancelledRounds.delete(key);
        const failedKey = `${key}:${doc.epoch}`;
        // A failed automatic round waits for new floors, then retries once per floor count.
        if (!force && failedJobs.get(failedKey) === state.snapshot.messages.length) return;
        failedJobs.delete(failedKey);
        const announce = catchUp && !force; catchUp = false;
        if (!force) { clearTimeout(saveTimer); saveTimer = null; }
        // 自动总结先「探一下有没有活」：探的这一小会儿不算忙，否则每次保存设置面板都会整片置灰再恢复（闪动、丢焦点）。
        const controller = new AbortController(); controller.entryId = entryId; controller.probing = !force; jobs.set(key, controller);
        state.streamPreview = '';
        emit();
        let jobDocument = doc, snapshot = clone(state.snapshot);
        const defaults = clone(state.defaults);
        const settings = effectiveSettings(doc, defaults);
        const vectorConfig = typeof host.connectionApi?.vectorRead === 'function' ? host.connectionApi.vectorRead() : null;
        const rerankConfig = typeof host.connectionApi?.rerankRead === 'function' ? host.connectionApi.rerankRead() : null;
        const vectorStatus = settings.vectorEnabled === true
            ? vectorConfig?.apiUrl && vectorConfig?.model ? 'planned' : 'unavailable'
            : 'disabled';
        const rerankStatus = settings.rerankEnabled === true
            ? rerankConfig?.apiUrl && rerankConfig?.model ? 'planned' : 'unavailable'
            : 'disabled';
        state.retrieval = { mode: 'lexical', sourceRecall: settings.recall !== false, vector: { status: vectorStatus,
            ...(vectorStatus === 'unavailable' ? { reason: '尚未配置向量候选接口，已回退关键词召回' } : {}) }, rerank: { status: rerankStatus,
            // 自动总结每次都会先探一下有没有活：列表留着，等这一批真的有了新候选再换。
            ...(rerankStatus === 'unavailable' ? { reason: '尚未配置重排候选接口，已保留当前顺序' } : {}) }, candidates: state.retrieval.candidates, lastRun: null };
        emit();
        let processed = false, noWork = false, failedBatch = null, failedSource = null, targetEnd = null, awaitingSave = false, announced = false, batchLog = null, coveredEnd = 0;
        const retryState = { exhausted: false };
        let manualPlan = null;
        try {
            const run = summaryRun(settings, snapshot);
            manualPlan = requestedRange ? planManualRange(doc, snapshot.messages, settings, requestedRange, { batchFloors }) : null;
            if (manualPlan && (expectedRange?.start !== manualPlan.range.start || expectedRange?.end !== manualPlan.range.end)) {
                throw new Error('已有切片范围已变化，请确认当前整理范围后重试');
            }
            // Manual progress is visible to the view; pausing stops after the current batch.
            if (manualPlan) { controller.manual = { done: 0, total: manualPlan.batches.length, pausing: false }; emit(); }
            const plannedHashes = manualPlan ? await fingerprintMessages(snapshot.messages) : null;
            let manualIndex = 0;
            for (;;) {
                if (controller.signal.aborted || disposed || localStops.has(key)) break;
                const live = await host.snapshot().catch(() => null);
                if (live && equalBinding(live.binding, binding)) snapshot = live;
                const fresh = await readSource(binding);
                jobDocument = fresh.document; adopt(binding, fresh);
                if (!fresh.sourceAvailable || !jobDocument.enabled || jobDocument.epoch !== doc.epoch || fresh.defaults.revision !== defaults.revision) break;
                if (!force && !processed && Number.isSafeInteger(fresh.sourceFloorCount) && fresh.sourceFloorCount < snapshot.messages.length) { awaitingSave = true; break; }
                let batch;
                if (manualPlan) {
                    batch = manualPlan.batches[manualIndex];
                    if (!batch) break;
                    if (batch.redo) {
                        const current = jobDocument.entries.find(entry => entry.id === batch.redo.id);
                        if (!current || current.revision !== batch.redo.revision) throw new Error('待整理的切片已变化，请刷新后重试');
                    } else {
                        // 只核「要换的旧切片是否还在、还能换」，不核修订号：批次之间会自然产生修订
                        // （前几批的替换、来源核对留下的失效标记），拿旧修订号卡会让正常总结反复中断。
                        for (const ref of batch.replaces || []) {
                            const current = jobDocument.entries.find(entry => entry.id === ref.id);
                            if (!current || current.kind !== 'summary' || current.edited || current.status === 'deleted') {
                                throw new Error('此范围内的记忆已变化，请刷新后重试');
                            }
                        }
                        // 段内若是人工改过或丢弃的来源，仍按原规则处理；自动切片由本批一并替换。
                        const replacedIds = new Set((batch.replaces || []).map(ref => ref.id));
                        const overlaps = jobDocument.entries.filter(entry => entry.kind === 'summary' && !entry.origin && !entry.replacedBy
                            && entry.source.start <= batch.end && entry.source.end >= batch.start);
                        if (overlaps.some(entry => !replacedIds.has(entry.id) && !entry.edited
                            && (!entry.discarded || !batch.discardedSources?.some(ref => ref.id === entry.id
                                && JSON.stringify(ref.source) === JSON.stringify(entry.source))))
                            || (batch.discardedSources || []).some(ref => !overlaps.some(entry => entry.id === ref.id))) {
                            throw new Error('此范围的记忆已变化，请刷新后确认整理范围');
                        }
                    }
                } else if (entryId) {
                    const entry = jobDocument.entries.find(e => e.id === entryId);
                    if (!entry?.source || entry.status === 'deleted') throw new Error('此条记忆没有可重新总结的来源');
                    if (entry.origin) throw new Error('这是独立继承的记忆，可在此手动修订；自动重总结不会跨故事改写');
                    batch = { start: entry.source.start, end: entry.source.end, redo: clone(entry) };
                    if (batch.end > snapshot.messages.length) throw new Error('对应原文楼层已不存在，请先处理来源变化');
                } else batch = nextBatch(jobDocument, snapshot.messages, settings, { force: force || targetEnd !== null, historyOnly, limitEnd: targetEnd ?? Infinity, align: !force });
                if (!batch) {
                    noWork = true;
                    break;
                }
                if (!force && !processed && !manualPlan && !entryId) {
                    const backlog = autoBacklog(jobDocument, snapshot.messages), limit = Math.max(BACKLOG_ASK_FLOORS, settings.triggerFloors || 0);
                    if (backlog <= limit) { backlogForget(binding); if (isCurrent(binding)) state.backlogAsk = null; }
                    else if (!backlogAccepted(binding)) {
                        if (isCurrent(binding)) { state.backlogAsk = { count: backlog, floor: snapshot.messages.length }; state.status = ''; }
                        if (!backlogTold.has(key)) { backlogTold.add(key); notice('忆幕：未总结楼层超出 80 层，请在忆幕里确认是否从首层总结', 'warning'); }
                        break;
                    }
                }
                if (controller.probing) { controller.probing = false; emit(); }
                if (targetEnd === null && batch.targetEnd !== undefined) targetEnd = batch.targetEnd;
                controller.entryId = batch.redo?.id || entryId;
                if (snapshot.messages.slice(batch.start - 1, batch.end).reduce((total, item) => total + estimateTokens(item.mes || ''), 0) > settings.inputCapacity) throw new Error('完整切片超过此连接的可用输入容量，请选择容量足够的连接');
                const hashes = await fingerprintMessages(snapshot.messages);
                const frozenSource = { start: batch.start, end: batch.end, hashes: hashes.slice(batch.start - 1, batch.end) };
                failedBatch = clone(batch); failedSource = clone(frozenSource);
                if (manualPlan && !sourceMatches({ start: manualPlan.range.start, end: manualPlan.range.end,
                    hashes: plannedHashes.slice(manualPlan.range.start - 1, manualPlan.range.end) }, hashes)) throw new Error('整理期间所选原文已变化，请确认后重试');
                const candidateDocument = clone(jobDocument);
                for (const entry of candidateDocument.entries) if (fresh.invalidSourceIds?.includes(entry.id)) entry.status = 'invalid';
                let candidates = !manualPlan && !historyOnly && !entryId ? recallCandidates(candidateDocument, settings, snapshot.messages, batch, hashes) : [];
                const retrieval = buildRetrievalCandidates({
                    localCandidates: candidates,
                    context: retrievalContext(candidateDocument, { beforeFloor: batch.start, invalidIds: fresh.invalidSourceIds }),
                });
                candidates = retrieval.candidates.filter(candidate => candidate.kind === 'local');
                let vector = { status: 'disabled', candidates: [], reason: '当前聊天未启用向量候选' };
                if (settings.vectorEnabled === true) {
                    const vectorConfig = typeof host.connectionApi?.vectorRead === 'function' ? host.connectionApi.vectorRead() : null;
                    if (!vectorConfig?.apiUrl || !vectorConfig?.model || typeof host.vectorCandidates !== 'function') {
                        vector = { status: 'unavailable', candidates: [], reason: '尚未配置向量候选接口，已回退关键词召回' };
                    } else if (candidates.length >= 6) {
                        // 关键词候选已占满六个名额：向量一条也补不进去，这一批就不发请求。
                        vector = { status: 'skipped', candidates: [], reason: '关键词候选已满，本批不另取向量' };
                    } else {
                        const pool = buildRetrievalCandidates({
                            localCandidates: candidateDocument.entries.filter(entry => entry.kind === 'summary' && entry.status === 'active' && !entry.origin && entry.source).map(entry => ({
                                id: entry.id, revision: entry.revision, start: entry.source.start, end: entry.source.end, title: entry.title || '记忆切片', text: entry.text,
                            })),
                            context: retrievalContext(candidateDocument, { beforeFloor: batch.start, invalidIds: fresh.invalidSourceIds }),
                        }).candidates.filter(candidate => candidate.kind === 'local').slice(-64); // 向量一次最多看 64 条：取最近的，不让新切片永远排不上
                        const queryText = snapshot.messages.slice(batch.start - 1, batch.end).map(message => message?.mes || message?.message || '').join('\n');
                        vector = await discoverVectorCandidates({ provider: request => host.vectorCandidates(request), query: queryText, candidates: pool, context: retrievalContext(candidateDocument, { beforeFloor: batch.start, invalidIds: fresh.invalidSourceIds }), limit: 6, signal: controller.signal });
                        if (vector.status === 'ready' && vector.candidates.length) {
                            const seen = new Set(candidates.map(candidate => candidate.id));
                            for (const candidate of vector.candidates) {
                                if (seen.has(candidate.id) || candidates.length >= 6) continue;
                                seen.add(candidate.id); candidates.push({ ...candidate, reason: '向量相似候选 · 仅作候选，未写入记忆' });
                            }
                        }
                    }
                }
                let rerank = { status: 'disabled', candidates: [], reason: '当前聊天未启用重排候选' };
                if (settings.rerankEnabled === true) {
                    const rerankConfig = typeof host.connectionApi?.rerankRead === 'function' ? host.connectionApi.rerankRead() : null;
                    if (!rerankConfig?.apiUrl || !rerankConfig?.model || typeof host.rerankCandidates !== 'function') {
                        rerank = { status: 'unavailable', candidates: [], reason: '尚未配置重排候选接口，已保留当前顺序' };
                    } else {
                        const queryText = snapshot.messages.slice(batch.start - 1, batch.end).map(message => message?.mes || message?.message || '').join('\n');
                        rerank = await discoverRerankCandidates({
                            provider: request => host.rerankCandidates(request), query: queryText, candidates,
                            context: retrievalContext(candidateDocument, { beforeFloor: batch.start, invalidIds: fresh.invalidSourceIds }),
                            limit: Math.min(candidates.length || 1, rerankConfig.topN || 6), signal: controller.signal,
                        });
                        if (rerank.status === 'ready' && rerank.candidates.length) {
                            const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
                            const ordered = rerank.candidates.map(candidate => byId.get(candidate.id)).filter(Boolean);
                            const used = new Set(ordered.map(candidate => candidate.id));
                            candidates = [...ordered, ...candidates.filter(candidate => !used.has(candidate.id))];
                        }
                    }
                }
                if (isCurrent(binding)) {
                    state.retrieval = { mode: 'lexical', sourceRecall: settings.recall !== false, vector: { status: vector.status, reason: vector.reason }, rerank: { status: rerank.status, reason: rerank.reason },
                        candidates: !candidates.length ? state.retrieval.candidates : candidates.map(candidate => ({ id: candidate.id, start: candidate.start, end: candidate.end, title: candidate.title || '记忆切片', kind: candidate.kind || 'local', sourceLabel: candidate.sourceLabel || '忆幕', reason: candidate.reason })),
                        lastRun: { count: candidates.length, localCount: candidates.length, externalCount: 0, at: retrieval.at } };
                    emit();
                }
                const progress = manualPlan ? `第 ${manualIndex + 1}／${manualPlan.batches.length} 批，` : '';
                if (isCurrent(binding)) { state.status = `正在整理${progress}第 ${shownFloor(batch.start)}—${shownFloor(batch.end)} 层`; emit(); }
                if (announce && !announced) { announced = true; notice(`忆幕：已达自动总结触发值，开始整理楼层${shownFloor(batch.start)}–${shownFloor(batch.end)}`, 'info'); }
                else notice(`忆幕切片总结中：${progress}楼层${shownFloor(batch.start)}–${shownFloor(batch.end)}`, 'info');
                let previousContext = jobDocument.entries.filter(entry => entry.status === 'active' && entry.kind === 'summary'
                    && !entry.origin && entry.source.end < batch.start && sourceMatches(entry.source, hashes) && entry.scenes?.length)
                    .sort((a, b) => b.source.end - a.source.end).slice(0, 1).map(entry => ({ id: entry.id, revision: entry.revision, scenes: entry.scenes }));
                if (controller.signal.aborted) break;
                // 心间存照改由主模型写回复时顺带写（用户 2026-11-25），切片总结不再要痕迹与印象。
                // 关系年表的节点仍跟着这一批要：直接依据这段正文拾（整段重做某一条时不要）。
                // 2026-11-30 起，存照的依据「印象」（细小的观察，痕迹）又跟着这一批由总结模型拾，存照仍由主模型写。
                let names = batch.redo || settings.diary === false ? null : { char: snapshot.name, user: snapshot.userName };
                let chronicle = batch.redo ? null : chronicleAsk(settings, { char: snapshot.name, user: snapshot.userName }, jobDocument);
                // 角色记忆（亲历片段）也跟着这一批要（用户 2026-11-30；总结模型读着原文，最适合拾）。
                const people = { char: snapshot.name, user: snapshot.userName };
                // 设了「每几层存录一次」时私忆单独存录（recordRecollect），总结里不再要。
                let recollect = batch.redo || recollectEvery(settings) ? null : recollectAsk(settings, people, jobDocument, { span: batch.end - batch.start + 1 });
                const currentCard = () => host.growthCard?.(binding);
                const compare = jobDocument.growth === true && equalBinding(live?.binding, binding);
                let growth = compare ? await growthAsk(currentCard(), snapshot.name) : null;
                let growthNote = jobDocument.growth && !growth ? '未取得当前角色的原设，本次未记录。' : '';
                const log = {};
                const build = () => summaryPrompt(snapshot.messages, batch, settings, { previousContext, names, chronicle, recollect, growth, log });
                let prompt = build();
                // A large card must not displace existing summary material or cause extra requests.
                if (growth && (!run.fitsPrompt(prompt) || !growth.matches(currentCard()))) {
                    growthNote = '容量不足或角色卡已变化，本次未记录。';
                    growth = null;
                    prompt = build();
                }
                if (!run.fitsPrompt(prompt) && previousContext.length) { previousContext = []; prompt = build(); }
                // 角色记忆、印象与年表是顺带要的：连接容量放不下时依次让路，不能因为它们让切片总结做不成。
                if (!run.fitsPrompt(prompt) && recollect) { recollect = null; prompt = build(); }
                if (!run.fitsPrompt(prompt) && names) { names = null; prompt = build(); }
                if (!run.fitsPrompt(prompt) && chronicle) { chronicle = null; prompt = build(); }
                if (!run.fitsPrompt(prompt)) throw new Error('完整切片与总结提示词超过此连接的可用输入容量，请选择容量足够的连接');
                // 自动总结记下是怎么触发的（攒够楼层还是正文 token 先到），日志里可以核对。只记一轮的第一批。
                const progress0 = !force && !manualPlan && !entryId && !processed && !batch.redo ? autoProgress(jobDocument, snapshot.messages) : null;
                batchLog = openLog({ kind: 'summary', chat: chatLabel(binding), range: { start: batch.start, end: batch.end },
                    manual: Boolean(manualPlan), batch: manualPlan ? `${manualIndex + 1}/${manualPlan.batches.length}` : '', redo: Boolean(batch.redo || batch.replaces?.length), prompt: growth ? growth.redact(log.input) : log.input,
                    ...(progress0 ? { trigger: { by: settings.triggerFloors > 0 && progress0.floors >= settings.triggerFloors ? 'floors' : 'tokens', floors: progress0.floors, tokens: progress0.tokens, floorsAt: settings.triggerFloors, tokensAt: settings.trigger } } : {}) });
                const response = await generateWithRetries(prompt, { ...run.options, ...logHooks(batchLog), signal: controller.signal, onChunk: streamChunk(binding) },
                    { binding, label: '切片总结', start: batch.start, end: batch.end, retryState,
                        stillCurrent: growth ? () => growth.matches(currentCard()) : null });
                if (batchLog?.id) note(() => journal.update(batchLog.id, { raw: response, responseTokens: estimateTokens(response), durationMs: Date.now() - batchLog.started }));
                if (isCurrent(binding)) { state.streamPreview = ''; state.streamSlices = []; emit(); }
                if (controller.signal.aborted || disposed || localStops.has(key)) break;
                const beforeSave = await readSource(binding); adopt(binding, beforeSave);
                if (beforeSave.defaults.revision !== defaults.revision || !beforeSave.document.enabled || beforeSave.document.epoch !== doc.epoch) throw new Error('整理期间设置已变化，本次结果未采用');
                const after = await host.snapshot().catch(() => null);
                if (after && equalBinding(after.binding, binding)) {
                    const latestHashes = await fingerprintMessages(after.messages);
                    if (!sourceMatches(frozenSource, latestHashes)) throw new Error('整理期间原文已变化，本次结果未采用');
                }
                // 整段重做本来就要把结果重新组合成一条，不再做碎片合并。
                let slices = parseSummary(response, batch, hashes, settings, { coalesce: !batch.redo });
                // Redo replaces exactly one existing slice, never creates overlapping entries.
                if (batch.redo) {
                    const text = slices.map(s => s.text).join('\n\n');
                    const title = slices.length === 1 ? slices[0].title : batch.redo.title || memoryTitle({ kind: 'summary', text });
                    slices = [{ kind: 'summary', title, text, scenes: slices.flatMap(s => s.scenes || []), source: frozenSource }];
                }
                slices.forEach(slice => validateGeneratedLength(slice, settings));
                let compared = null;
                if (growth) {
                    if (!equalBinding(after?.binding, binding) || !growth.matches(currentCard())) {
                        growthNote = '聊天或角色卡已变化，本次未记录。';
                    } else {
                        compared = readGrowth(response, growth, batch, slices, snapshot.messages, settings.contextRules);
                        if (!compared) growthNote = '未收到有效对比，已保留原记录。';
                    }
                }
                for (const slice of slices) {
                    if (controller.signal.aborted || disposed || localStops.has(key)) break;
                    const operation = { id: id(), type: batch.redo ? 'redo' : 'append', expectedEpoch: doc.epoch, expectedDefaultsRevision: defaults.revision,
                        entry: { ...slice, id: batch.redo?.id || id() } };
                    if (batch.redo) { operation.entryId = batch.redo.id; operation.expectedRevision = batch.redo.revision; }
                    // 本批覆盖的旧切片随这一批一起换掉（都带修订号），不逐条重做。
                    else if (manualPlan && batch.replaces?.length && slice === slices[0]) { operation.replaces = clone(batch.replaces); operation.replaceRange = { start: batch.start, end: batch.end }; }
                    else if (manualPlan && batch.discardedSources) {
                        const discardedSources = batch.discardedSources.filter(ref => doc.entries.some(entry => entry.id === ref.id
                            && entry.source.start <= slice.source.end && entry.source.end >= slice.source.start));
                        if (discardedSources.length) operation.discardedSources = clone(discardedSources);
                    }
                    if (compared) {
                        if (growth.matches(currentCard())) {
                            const { start, end } = slice.source;
                            operation.growth = { ...compared, items: compared.items.filter(item => item.floor >= start && item.floor <= end) };
                        } else { growthNote = '角色卡已变化，本次对比未完整记录。'; compared = null; }
                    }
                    const result = await change(binding, operation); jobDocument = result.document; processed = true;
                    if (compared && batch.redo) {
                        const saved = jobDocument.entries.find(item => item.id === batch.redo.id);
                        if (saved?.candidate || saved?.status !== 'active') { growthNote = '重做结果未替换当前切片，已保留原记录。'; compared = null; }
                    }
                    if (!batch.redo) failedBatch.start = slice.source.end + 1;
                    if (result.outcome === 'conflict') {
                        if (isCurrent(binding)) state.status = '此条记忆存在另一版修订，两版均已保留，请在条目内选择。';
                        return;
                    }
                }
                if (controller.signal.aborted || disposed || localStops.has(key)) break;
                // 印象（痕迹）单独存一笔，存不上只记一句，不影响已入库的切片。重新总结同一段时替换那一段原有的。
                let observed = [];
                if (names?.char && !controller.signal.aborted && !disposed && !localStops.has(key)) {
                    try {
                        // 痕迹的时间：模型照原文写的那一刻（状态栏也算）；没写才取盖住那一层的场景日期。
                        observed = parseObservations(response, { start: batch.start, end: batch.end }).map(({ n, ...item }) => { const date = item.date || sceneDate(slices, item.floor); return date ? { ...item, date } : item; });
                        const stale = (jobDocument.observations || []).some(item => item.floor >= batch.start && item.floor <= batch.end);
                        if (observed.length || stale) { const result = await change(binding, { id: id(), type: 'observe', items: observed, range: { start: batch.start, end: batch.end }, at: Date.now() }); jobDocument = result.document; }
                    } catch (error) { observed = []; console.warn('[忆幕] 印象未存入：', error?.message || error); }
                }
                // 年表节点同样单独存一笔，存不上只记一句，不影响已入库的切片。这一批之前没有年表还没读过的切片时，把年表进度推到这一批末尾。
                let chronicled = [];
                if (chronicle && !controller.signal.aborted && !disposed && !localStops.has(key)) {
                    try {
                        chronicled = parseChronicle(response, { start: batch.start, end: batch.end }, slices);
                        const read = jobDocument.heart?.eventFloor || 0;
                        const behind = jobDocument.entries.some(entry => entry.kind === 'summary' && entry.status === 'active' && !entry.origin && !entry.replacedBy && entry.source?.start > read && entry.source.end < batch.start);
                        if (chronicled.length || !behind) { const result = await change(binding, { id: id(), type: 'heartDiary', at: Date.now(), impressions: [], events: chronicled, used: [], ...(behind ? {} : { eventFloor: batch.end }) }); jobDocument = result.document; }
                    } catch (error) { chronicled = []; console.warn('[忆幕] 年表节点未存入：', error?.message || error); }
                }
                // 亲历片段同样单独存一笔：这一段原有的换成这一次的，「后来才明白」挂到旧片段上，出现过的人记一笔。
                let remembered = 0;
                if (recollect && !controller.signal.aborted && !disposed && !localStops.has(key)) {
                    try {
                        const read = parseRecollect(response, { start: batch.start, end: batch.end }, people, jobDocument, slices, recollect.caps);
                        const stale = (jobDocument.recollect?.fragments || []).some(item => !item.own && item.floor >= batch.start && item.floor <= batch.end);
                        if (read.items.length || read.later.length || read.seen.length || stale) {
                            const result = await change(binding, { id: id(), type: 'memRecord', range: { start: batch.start, end: batch.end }, items: read.items, later: read.later, seen: read.seen, ...keeping(settings, people), at: Date.now() });
                            jobDocument = result.document; remembered = read.items.length;
                        }
                    } catch (error) { remembered = 0; console.warn('[忆幕] 亲历片段未存入：', error?.message || error); }
                }
                if (compared) growthNote = growthLog(compared);
                if (growthNote && batchLog?.id) note(() => journal.update(batchLog.id, { growth: growthNote }, { persist: false }));
                failedBatch = null; failedSource = null;
                closeLog(batchLog, { status: 'success', slices: slices.map(slice => ({ start: slice.source.start, end: slice.source.end, title: slice.title || '' })), ...(observed.length ? { observations: observed.map(item => ({ about: item.about, text: item.text, floor: item.floor })) } : {}), ...(chronicled.length ? { events: chronicled.length } : {}), ...(remembered ? { memories: remembered } : {}) }); batchLog = null;
                notice(`本次总结已存至记忆，总结范围：${shownFloor(batch.start)}–${shownFloor(batch.end)}`, 'success');
                failures.delete(key); coveredEnd = Math.max(coveredEnd, batch.end);
                if (manualPlan) { manualIndex++; controller.manual.done = manualIndex; emit(); }
                if (entryId || !isCurrent(binding) || generating || controller.manual?.pausing) break;
            }
            // Saved batches stay saved. A paused or interrupted manual run reports what
            // is left; the manual range default already follows the next unsummarized floor.
            const remaining = manualPlan && processed && !controller.signal.aborted ? manualPlan.batches[manualIndex] : null;
            if (remaining && isCurrent(binding)) {
                failures.delete(key); saveWaits = 0;
                state.status = `已暂停：完成 ${manualIndex}／${manualPlan.batches.length} 批；剩余第 ${shownFloor(remaining.start)}—${shownFloor(manualPlan.range.end)} 层，请确认范围后点“开始总结”继续`;
                emit();
            } else if (processed && isCurrent(binding) && !controller.signal.aborted) {
                failures.delete(key); saveWaits = 0; state.status = '本轮整理已完成'; emit();
                // 告诉千幕这一轮切片整完了（只是信号，千幕要读记忆另走读取）。
                if (coveredEnd) companionActions.notify({ kind: 'slice', end: coveredEnd, manual: Boolean(force || manualPlan), redo: Boolean(entryId), story: binding });
            }
            else if (awaitingSave) { if (announce && !announced) catchUp = true; waitForSave(); }
            else if (force && noWork && isCurrent(binding) && !controller.signal.aborted) {
                const preview = historyOnly && doc.initialRange ? initialRangePreview(jobDocument, snapshot.messages, doc.initialRange, settings) : null;
                state.status = preview?.valid && preview.recent.length === doc.initialRange.end - doc.initialRange.start + 1
                    ? '所选楼层保留为近期原文，暂不整理' : '所选范围暂无待整理楼层';
                emit();
            }
        } catch (error) {
            closeLog(batchLog, { status: controller.signal.aborted ? 'cancelled' : 'error', error: error?.message || '未知错误', ...failedReply(batchLog, error) }); batchLog = null;
            if (!controller.signal.aborted && !disposed && controller.probing) {
                // 自动总结还在「看有没有活」（只读了一次记忆，还没找到要整理的楼层）就失败了：这不是一次总结，
                // 不报「总结失败」也不留错误状态；等下一层新楼再看一次。
                failedJobs.set(failedKey, isCurrent(binding) ? state.snapshot.messages.length : snapshot.messages.length);
                console.info('[忆幕] 自动总结检查没完成，下一层再看：', error?.message || error);
            } else if (!controller.signal.aborted && !disposed) {
                failedJobs.set(failedKey, isCurrent(binding) ? state.snapshot.messages.length : snapshot.messages.length);
                if (failedBatch && failedBatch.start <= failedBatch.end) failures.set(key, { kind: 'summary', entryId: failedBatch.redo?.id || entryId,
                    range: { start: failedBatch.start, end: failedBatch.end }, ...(manualPlan ? { batchFloors } : {}), source: failedSource, epoch: doc.epoch, defaultsRevision: defaults.revision, error: error.message });
                if (isCurrent(binding)) { state.error = error.message; state.errorPage = errorPage; state.status = '本轮整理未完成；原文与已保存记忆保留。'; emit(); }
                if (retryState.exhausted) notice(`本次总结重试3次均失败：${error?.message || '未知错误'}`, 'error');
                else if (!controller.signal.aborted) notice(`本次总结失败：${error?.message || '未知错误'}`, 'error');
            }
        } finally {
            if (jobs.get(key) === controller) jobs.delete(key);
            // 被中止、停用或换聊天打断的那一批：如实记成未完成。
            closeLog(batchLog, { status: 'cancelled', error: '本批未完成（已中止或被打断）' }); batchLog = null;
            if (isCurrent(binding)) { state.streamPreview = ''; state.streamSlices = []; }
            // 隐藏在整轮结束后做一次：每次隐藏都要把整份聊天交给 ST 保存，多批总结若每批保存一次，
            // 慢网络下会连着上传好几份聊天，还会让用户下一次发言排在这些保存后面。生成中不动聊天。
            if (processed && !disposed && !generating && isCurrent(binding)) await syncHidden(state.document, effectiveSettings(state.document, state.defaults)).catch(reportHideFailure);
            // 每做完一轮切片总结，新留意到的事就值得合订一次（设置里可改成只手动）。
            if (processed && !entryId) stagedForDiary.add(key); // 重做单条不算新的总结
            if (!disposed && !controller.signal.aborted && !failedJobs.has(failedKey) && isCurrent(binding)) deferFor(binding, () => startStage().catch(() => {}).then(() => startDiary()).catch(() => {}), runGeneration);
            emit();
        }
    }

    async function startStage({ force = false, start: first = 1, end: last = Infinity, entryId = null, includeCustom = false } = {}) {
        if (disposed || generating || !state.document?.enabled || !state.sourceAvailable || !state.snapshot) return;
        const binding = clone(state.snapshot.binding), key = bindingKey(binding);
        if (jobs.has(key) || localStops.has(key)) return;
        const initial = clone(state.document), defaults = clone(state.defaults), initialTotal = state.snapshot.messages.length;
        const cancelled = cancelledRounds.get(key);
        if (!force && cancelled?.epoch === initial.epoch && cancelled.total === state.snapshot.messages.length) return;
        cancelledRounds.delete(key);
        const settings = effectiveSettings(initial, defaults);
        if (!force && (!settings.stageAuto || !initial.autoSummary)) return;
        const failedKey = `${key}:${initial.epoch}:stage`;
        if (!force && failedJobs.get(failedKey) === state.snapshot.messages.length) return;
        failedJobs.delete(failedKey);
        const controller = new AbortController(); controller.entryId = entryId; jobs.set(key, controller);
        state.streamPreview = '';
        emit();
        let processed = false, cursor = first, failedStage = null, stageLog = null, coveredEnd = 0;
        const retryState = { exhausted: false };
        try {
            const run = summaryRun(settings, state.snapshot);
            for (;;) {
                failedStage = null;
                if (!entryId && cursor > last) break;
                if (disposed || controller.signal.aborted || generating || localStops.has(key)) break;
                const snapshot = await host.snapshot();
                if (!equalBinding(snapshot.binding, binding)) break;
                const fresh = await readSource(binding); adopt(binding, fresh);
                const document = clone(fresh.document);
                for (const entry of document.entries) if (fresh.invalidSourceIds?.includes(entry.id) && entry.status === 'active') entry.status = 'invalid';
                if (!fresh.sourceAvailable || !document.enabled || document.epoch !== initial.epoch || fresh.defaults.revision !== defaults.revision) break;
                const batchSettings = { ...settings };
                let group;
                if (entryId) {
                    const entry = document.entries.find(e => e.id === entryId && e.kind === 'stage' && e.status !== 'deleted');
                    if (!entry) throw new Error('阶段摘要已变化，请刷新后重试');
                    // Redo adopts CURRENT fine revisions only after verifying all still compressible.
                    const refs = entry.source.parents.map(ref => ({ id: ref.id, revision: document.entries.find(e => e.id === ref.id)?.revision }));
                    stageSourceFromParents(document, refs, { includeCustom: entry.source.includeCustom !== false });
                    group = { existing: entry, parents: refs.map(ref => document.entries.find(e => e.id === ref.id)) };
                } else group = force && Number.isFinite(last)
                    ? planStageRange(document, batchSettings, { start: cursor, end: last, recentCutoff: snapshot.messages.length - settings.recent, includeCustom })
                    : nextStage(document, batchSettings, { force, start: cursor, end: last, recentCutoff: snapshot.messages.length - settings.recent });
                if (!group) {
                    if (force && !processed && isCurrent(binding)) state.status = '没有可合并的连续细摘要；人工修订和近期原文保持原样。';
                    break;
                }
                const refs = group.parents.map(e => ({ id: e.id, revision: e.revision }));
                const useCustom = group.includeCustom ?? (group.existing?.source?.includeCustom !== false);
                const source = stageSourceFromParents(document, refs, { automatic: !force, stageRecent: settings.stageRecent, includeCustom: useCustom });
                controller.entryId = group.existing?.id || entryId;
                const points = group.parents.flatMap(entry => entry.source?.ranges || (entry.source ? [entry.source] : entry.placement ? [{start: entry.placement.fromFloor, end: entry.placement.fromFloor}] : []));
                const startFloor = Math.min(...points.map(range => range.start)), endFloor = Math.max(...points.map(range => range.end));
                if (!Number.isFinite(startFloor) || !Number.isFinite(endFloor)) throw new Error('此范围缺少可核对的叙事位置，请先定位自定义切片');
                if (source.ranges.some(range => range.end > snapshot.messages.length - settings.recent)) throw new Error('此阶段涉及近期原文，本轮不压缩');
                failedStage = { kind: 'stage', entryId: group.existing?.id || entryId, range: { start: startFloor, end: endFloor },
                    parents: refs, includeCustom: useCustom, epoch: initial.epoch, defaultsRevision: defaults.revision };
                if (isCurrent(binding)) { state.status = `正在整理第 ${shownFloor(startFloor)}—${shownFloor(endFloor)} 层的阶段摘要`; emit(); }
                notice(`忆幕阶段总结中：楼层${shownFloor(startFloor)}–${shownFloor(endFloor)}`, 'info');
                if (group.parents.reduce((total, entry) => total + estimateTokens(entry.text), 0) > settings.inputCapacity || !settings.fitsStage(group.parents)) throw new Error('完整阶段超过此连接的可用输入容量，请选择容量足够的连接');
                if (controller.signal.aborted) break;
                const visible = {}, stageRequest = stagePrompt(group.parents, settings, visible);
                stageLog = openLog({ kind: 'stage', chat: chatLabel(binding), range: { start: startFloor, end: endFloor }, manual: Boolean(force), parents: group.parents.length, prompt: visible.input });
                const response = await generateWithRetries(stageRequest,
                    { ...run.options, ...logHooks(stageLog), signal: controller.signal, onChunk: streamChunk(binding) },
                    { binding, label: '阶段总结', start: startFloor, end: endFloor, retryState });
                if (stageLog?.id) note(() => journal.update(stageLog.id, { raw: response, responseTokens: estimateTokens(response), durationMs: Date.now() - stageLog.started }));
                if (isCurrent(binding)) { state.streamPreview = ''; state.streamSlices = []; emit(); }
                if (disposed || controller.signal.aborted || localStops.has(key)) break;
                const latest = await readSource(binding); adopt(binding, latest);
                if (disposed || controller.signal.aborted || localStops.has(key)) break;
                if (!latest.document.enabled || latest.document.epoch !== initial.epoch || latest.defaults.revision !== defaults.revision) throw new Error('整理期间设置已改变，阶段结果未采用');
                stageSourceFromParents(latest.document, refs, { automatic: !force, stageRecent: settings.stageRecent, includeCustom: useCustom });
                const entry = { ...parseStage(response, group.parents, settings, { includeCustom: useCustom }), id: group.existing?.id || id() };
                const operation = { id: id(), type: group.existing ? 'redo' : 'append', expectedEpoch: initial.epoch, expectedDefaultsRevision: defaults.revision, automaticStage: !force, entry };
                if (!group.existing && group.replaceStages?.length) operation.replaceStages = clone(group.replaceStages);
                if (group.existing) { operation.entryId = group.existing.id; operation.expectedRevision = group.existing.revision; }
                const result = await change(binding, operation); processed = true;
                if (result.outcome === 'conflict') { if (isCurrent(binding)) state.status = '阶段摘要的两版修订均已保留，请在条目内选择。'; return; }
                failedStage = null; failures.delete(key);
                closeLog(stageLog, { status: 'success' }); stageLog = null;
                stagedForDiary.add(key);
                notice(`本次总结已存至记忆，总结范围：${shownFloor(startFloor)}–${shownFloor(endFloor)}`, 'success');
                coveredEnd = Math.max(coveredEnd, endFloor);
                if (entryId || !isCurrent(binding)) break;
                cursor = endFloor + 1;
            }
            if (processed && isCurrent(binding) && !controller.signal.aborted) {
                failures.delete(key); state.status = '阶段总结已完成';
                if (coveredEnd) companionActions.notify({ kind: 'stage', end: coveredEnd, manual: Boolean(force), redo: Boolean(entryId), story: binding });
            }
        } catch (error) {
            closeLog(stageLog, { status: controller.signal.aborted ? 'cancelled' : 'error', error: error?.message || '未知错误', ...failedReply(stageLog, error) }); stageLog = null;
            if (!controller.signal.aborted && !disposed) {
                failedJobs.set(failedKey, isCurrent(binding) ? state.snapshot.messages.length : initialTotal);
                if (failedStage) failures.set(key, { ...failedStage, error: error.message });
                if (isCurrent(binding)) { state.error = error.message; state.errorPage = 'memory'; state.status = '阶段整理未完成，已有内容未被覆盖。'; }
                if (retryState.exhausted) notice(`本次总结重试3次均失败：${error?.message || '未知错误'}`, 'error');
                else if (!controller.signal.aborted) notice(`本次总结失败：${error?.message || '未知错误'}`, 'error');
            }
        } finally {
            if (jobs.get(key) === controller) jobs.delete(key);
            closeLog(stageLog, { status: 'cancelled', error: '本次阶段总结未完成（已中止或被打断）' }); stageLog = null;
            if (isCurrent(binding)) { state.streamPreview = ''; state.streamSlices = []; }
            emit();
        }
    }

    // 日记整理：把还没看过的痕迹归成印象，从新的记忆切片里拾出年表节点。用总结的连接，一次请求。
    // 自动：刚完成一次阶段总结，或攒够了没看过的痕迹；手动（force）不看这些条件。失败不影响已有记忆。
    const stagedForDiary = new Set();
    async function startDiary({ force = false } = {}) {
        if (disposed || generating || !state.document?.enabled || !state.snapshot) return false;
        const binding = clone(state.snapshot.binding), key = bindingKey(binding);
        if (jobs.has(key) || localStops.has(key)) { if (force) throw new Error('已有一轮整理在进行，请等它结束'); return false; }
        if (!force && !state.document.autoSummary) return false;
        const doc = clone(state.document), defaults = clone(state.defaults), settings = effectiveSettings(doc, defaults);
        const names = { char: String(state.snapshot.name || '').trim(), user: String(state.snapshot.userName || '').trim() };
        let work = names.char ? diaryWork(doc, settings) : null;
        if (!work) { stagedForDiary.delete(key); if (force) throw new Error(settings.diary === false && settings.chronicle === false ? '心间存照与关系年表都关着' : '没有新留意到的事或新记忆可合订'); return false; }
        // 不再自动合订（用户 2026-11-30）：存照由主模型直接写，印象挂在存照下当依据；这里只剩心迹页里的手动「凝成存照」。
        // 年表跟着切片总结走，自动时也不必再由这里补。
        stagedForDiary.delete(key);
        if (!force) return false;
        const controller = new AbortController(); jobs.set(key, controller);
        let log = null;
        const retryState = { exhausted: false };
        try {
            const run = summaryRun(settings, state.snapshot);
            // 放不下时先少读几条记忆（剩下的留到下一次），再少看几条痕迹；一条都不截断。
            const visible = {};
            let prompt = diaryPrompt(settings, names, work, visible);
            while (!run.fitsPrompt(prompt) && work.slices.length > 0) { work = { ...work, slices: work.slices.slice(0, Math.floor(work.slices.length / 2)) }; prompt = diaryPrompt(settings, names, work, visible); }
            while (!run.fitsPrompt(prompt) && work.traces.length > 1) { work = { ...work, traces: work.traces.slice(0, Math.ceil(work.traces.length / 2)) }; prompt = diaryPrompt(settings, names, work, visible); }
            if (!run.fitsPrompt(prompt) || !work.traces.length && !work.slices.length) throw new Error('凝成存照的内容超过此连接的可用输入容量，请选择容量足够的连接');
            const start = work.slices[0]?.source.start ?? Math.min(...work.traces.map(item => item.floor)), end = work.slices.at(-1)?.source.end ?? Math.max(...work.traces.map(item => item.floor));
            if (isCurrent(binding)) { state.status = '正在凝成存照'; emit(); }
            log = openLog({ kind: 'diary', chat: chatLabel(binding), range: { start, end }, manual: force, prompt: visible.input });
            const response = await generateWithRetries(prompt, { ...run.options, ...logHooks(log), signal: controller.signal }, { binding, label: '凝成存照', start, end, retryState });
            if (log?.id) note(() => journal.update(log.id, { raw: response, responseTokens: estimateTokens(response), durationMs: Date.now() - log.started }));
            if (controller.signal.aborted || disposed || localStops.has(key)) return false;
            const result = parseDiary(response, work);
            await change(binding, { id: id(), type: 'heartDiary', at: Date.now(), impressions: result.impressions, events: result.events, used: work.traces.map(item => item.id),
                ...(work.slices.length ? { eventFloor: work.slices.at(-1).source.end } : {}) });
            closeLog(log, { status: 'success', impressions: result.impressions.length, events: result.events.length }); log = null;
            if (isCurrent(binding)) { state.status = '已凝成存照'; emit(); }
            return true;
        } catch (error) {
            closeLog(log, { status: controller.signal.aborted ? 'cancelled' : 'error', error: error?.message || '未知错误', ...failedReply(log, error) }); log = null;
            console.warn('[忆幕] 凝成存照未完成：', error?.message || error);
            if (force) throw error;
            return false;
        } finally {
            if (jobs.get(key) === controller) jobs.delete(key);
            closeLog(log, { status: 'cancelled', error: '本次凝成存照未完成（已中止或被打断）' });
            emit();
        }
    }

    // 从正文补全日记与年表：中途才启用、或当时没拾到的楼层，按批把原文再过一遍，只要痕迹与年表节点，不动记忆切片。
    // 用户在心迹页里发起；已有痕迹的那一段不再要痕迹（免得把归过日记的换掉），年表靠「已有年表」去重。做完把新痕迹合订成日记。
    async function startHeartFill({ range = null, perBatch } = {}) {
        if (disposed || !state.document?.enabled || !state.snapshot) throw new Error('请先启用忆幕');
        if (generating && hostBusy() === true) throw new Error('正在生成回复，等回复结束后再补全');
        if (!state.sourceAvailable) throw new Error('当前聊天原件尚未通过核对，请保存聊天后重新打开忆幕');
        const binding = clone(state.snapshot.binding), key = bindingKey(binding);
        if (jobs.has(key)) throw new Error('已有一轮整理在进行，请等它结束');
        const doc = clone(state.document), defaults = clone(state.defaults), settings = effectiveSettings(doc, defaults);
        const names = { char: String(state.snapshot.name || '').trim(), user: String(state.snapshot.userName || '').trim() };
        const wantTraces = settings.diary !== false && Boolean(names.char);
        if (!wantTraces && !chronicleAsk(settings, names, doc)) throw new Error('心间存照与关系年表都关着');
        const scope = Number.isSafeInteger(range?.start) && Number.isSafeInteger(range?.end) && range.start >= 1 && range.end >= range.start ? { from: range.start, to: range.end } : {};
        if (Number.isSafeInteger(perBatch) && perBatch >= 1 && perBatch <= 200) scope.perBatch = perBatch;
        const plan = fillPlan(doc, state.snapshot.messages, scope);
        if (!plan.length) throw new Error(range ? '这一段没有可以补全的楼层' : '还没有可以补全的楼层');
        const run = summaryRun(settings, state.snapshot);
        const controller = new AbortController(); controller.fill = { done: 0, total: plan.length }; jobs.set(key, controller);
        let log = null, finished = false;
        const retryState = { exhausted: false };
        const stopped = () => disposed || controller.signal.aborted || localStops.has(key) || !isCurrent(binding);
        (async () => {
            try {
                for (let index = 0; index < plan.length; index++) {
                    if (stopped() || generating) break;
                    const batch = plan[index], snapshot = await host.snapshot();
                    if (!equalBinding(snapshot.binding, binding) || batch.end > snapshot.messages.length) break;
                    const fresh = await readSource(binding); adopt(binding, fresh);
                    if (!fresh.sourceAvailable || !fresh.document.enabled || fresh.document.epoch !== doc.epoch) break;
                    const seen = (fresh.document.observations || []).some(item => item.floor >= batch.start && item.floor <= batch.end);
                    const observation = wantTraces && !seen ? observationProtocol(names) : '', chronicle = chronicleAsk(settings, names, fresh.document);
                    if (!observation && !chronicle) { controller.fill.done = index + 1; emit(); continue; }
                    const visible = {}, prompt = fillPrompt(settings, sourceRows(snapshot.messages, batch, settings), { observation, chronicle, log: visible });
                    if (!run.fitsPrompt(prompt)) {
                        // 放不下就把这一批对半拆开；单层都放不下才算失败。
                        if (batch.end === batch.start) throw new Error(`第 ${shownFloor(batch.start)} 层超过此连接的可用输入容量，请选择容量足够的连接`);
                        const mid = Math.floor((batch.start + batch.end) / 2);
                        plan.splice(index, 1, { start: batch.start, end: mid }, { start: mid + 1, end: batch.end }); controller.fill.total = plan.length; index--; continue;
                    }
                    if (isCurrent(binding)) { state.status = `正在补全第 ${shownFloor(batch.start)}—${shownFloor(batch.end)} 层的印象与年表`; emit(); }
                    log = openLog({ kind: 'diary', chat: chatLabel(binding), range: { start: batch.start, end: batch.end }, manual: true, prompt: visible.input });
                    const response = await generateWithRetries(prompt, { ...run.options, ...logHooks(log), signal: controller.signal }, { binding, label: '补全', start: batch.start, end: batch.end, retryState });
                    if (log?.id) note(() => journal.update(log.id, { raw: response, responseTokens: estimateTokens(response), durationMs: Date.now() - log.started }));
                    if (stopped()) break;
                    const slices = fresh.document.entries.filter(entry => entry.kind === 'summary' && entry.status === 'active' && !entry.origin && entry.source);
                    const traces = observation ? parseObservations(response, batch).map(({ n, ...item }) => { const date = item.date || sceneDate(slices, item.floor); return date ? { ...item, date } : item; }) : [];
                    const events = chronicle ? parseChronicle(response, batch, slices) : [];
                    if (traces.length) await change(binding, { id: id(), type: 'observe', items: traces, range: { start: batch.start, end: batch.end }, at: Date.now() });
                    if (events.length) await change(binding, { id: id(), type: 'heartDiary', at: Date.now(), impressions: [], events, used: [] });
                    closeLog(log, { status: 'success', ...(events.length ? { events: events.length } : {}) }); log = null;
                    controller.fill.done = index + 1; emit();
                }
                finished = !stopped() && controller.fill.done >= plan.length;
                if (isCurrent(binding)) { state.status = finished ? '印象与年表已补全' : `补全停在第 ${controller.fill.done}／${plan.length} 批`; }
                if (finished) notice('印象与年表已补全', 'success');
            } catch (error) {
                closeLog(log, { status: controller.signal.aborted ? 'cancelled' : 'error', error: error?.message || '未知错误', ...failedReply(log, error) }); log = null;
                if (!controller.signal.aborted && !disposed) {
                    if (isCurrent(binding)) { state.error = error.message; state.errorPage = 'settings'; state.status = `补全停在第 ${controller.fill.done}／${plan.length} 批，已补的保留`; }
                    notice(`补全未完成：${error?.message || '未知错误'}`, 'error');
                }
            } finally {
                if (jobs.get(key) === controller) jobs.delete(key);
                closeLog(log, { status: 'cancelled', error: '本次补全未完成（已中止或被打断）' });
                emit();
                // 补全只补印象与年表（用户 2026-11-30）：印象留给主模型写存照时引作依据，不再接着用总结模型合订。
            }
        })();
        emit();
    }

    // 心迹：这一轮向主模型要过一则时，回复落定后从最后一条回复里摘走那一段，正文里不留。
    // 只认最终留下的回复：同一层重新生成，新的顶掉旧的；模型这次没写也记一笔，不必每轮都问。
    // 心间存照同样：这一轮要过时，摘走那几段，按「把握」直接存进存照（不再等三个日子）。
    let thoughtAsk = null;
    // ST 发出过删楼（删一层或删一页滑动）、还没对过出处：下一次读到聊天时对一遍。
    let deletedFloors = false;
    async function finishThought() {
        const ask = thoughtAsk; thoughtAsk = null;
        host.stopHeartVeil?.();
        if (!ask || disposed || !isCurrent(ask.binding) || typeof host.lastReply !== 'function') return;
        const reply = host.lastReply(ask.binding);
        if (!reply || reply.floor !== ask.floor) return; // 这一轮没有留下回复（被中止、报错）：下次再问。
        let text = reply.text, item = null, impressions = [];
        if (ask.thought) {
            const books = (state.document?.companion?.books || []).map(book => book?.title).filter(Boolean);
            ({ item, cleaned: text } = takeThought(text, ask.names, { books }));
        }
        if (ask.impressions) ({ items: impressions, cleaned: text } = takeImpressions(text, ask.names, state.document, { day: storyDay(state.document), notes: ask.notes || [] }));
        let changes = [];
        if (ask.variables) ({ changes, cleaned: text } = takeVariables(text));
        if (text !== reply.text) await host.rewriteReply(ask.binding, reply.floor, text);
        // 出处：这一层此刻（去掉心迹那几段之后）的样子，日后据此认出正文改过、换了滑动页、楼层被删。
        const src = reply.message ? replySource({ ...reply.message, mes: text, ...(Array.isArray(reply.message.swipes) ? { swipes: reply.message.swipes.map((page, index) => index === (reply.message.swipe_id ?? 0) ? text : page) } : {}) }, reply.floor) : undefined;
        // 变量：这一层写了变化，或这一层上一次（重新生成前）写过，才存一笔；同一层只认最后留下的回复。
        if (ask.variables && (changes.length || (state.document?.variables?.records || []).some(record => record.by !== 'user' && record.from === reply.floor))) {
            try { await change(ask.binding, { id: id(), type: 'varSet', floor: reply.floor, replaceFloor: reply.floor, changes, at: Date.now(), ...(src ? { src } : {}) }); }
            catch (error) { console.warn('[忆幕] 这一层的变量没有存下：', error?.message || error); }
        }
        if (ask.thought) await change(ask.binding, { id: id(), type: 'heartThought', floor: reply.floor, at: Date.now(), ...(item ? { item } : {}), ...(src ? { src } : {}) });
        // replaceFloor：同一层重新生成时，先撤回这一层上一次写下的存照，再记这一次的。
        if (ask.impressions) await change(ask.binding, { id: id(), type: 'heartDiary', at: Date.now(), impressions, events: [], used: [], impressionFloor: reply.floor, replaceFloor: reply.floor, ...(src ? { src } : {}) });
        // 忆幕来记变量：等上面这几笔都写完再去记，免得同时写撞在一起。
        if (ask.variablesByYimu) queueVariables(ask.binding, reply.floor);
    }
    // 变量记录由忆幕来记（用户 2026-12-01）：回复落定后，用忆幕的模型读这一层（连同它前面那一层），写下这一层的变化。
    // 一个接一个排着做；同一层重新生成时，这一层上一次记下的由这一次顶替（replaceFloor）。失败只提示一次，不重试、不挡别的。
    let variableQueue = Promise.resolve(), variableWarned = false;
    function queueVariables(binding, floor) {
        const target = clone(binding);
        variableQueue = variableQueue.then(() => recordVariables(target, floor)).then(() => queueLetters()).catch(error => {
            if (!variableWarned) { variableWarned = true; notice(`这一层的变量没有记上：${error?.message || '未知错误'}`, 'warning'); }
        });
    }
    async function recordVariables(binding, floor) {
        if (disposed || !isCurrent(binding) || !state.document?.enabled) return;
        const snapshot = await host.snapshot();
        if (!equalBinding(snapshot?.binding, binding) || floor > snapshot.messages.length) return;
        const doc = state.document, settings = effectiveSettings(doc, state.defaults);
        if (settings.variables !== true || variableBy(settings) !== 'yimu') return;
        const visible = {}, prompt = variableTaskPrompt(doc, settings, snapshot, floor, visible);
        if (!prompt) return;
        const run = summaryRun(settings, snapshot);
        if (!run.fitsPrompt(prompt)) throw new Error('这一层超过此连接的可用输入容量');
        const log = openLog({ kind: 'state', chat: chatLabel(binding), range: { start: floor, end: floor }, prompt: visible.input });
        let response = '';
        try { response = await host.generate(prompt, { ...run.options, ...logHooks(log) }); }
        catch (error) { closeLog(log, { status: 'error', error: error?.message || '未知错误', ...failedReply(log, error) }); throw error; }
        if (log?.id) note(() => journal.update(log.id, { raw: response, responseTokens: estimateTokens(response) }));
        if (disposed || !isCurrent(binding)) { closeLog(log, { status: 'cancelled' }); return; }
        const changes = parseVariableLines(response);
        // 这一层写了变化，或这一层上一次（重新生成前）记过，才存一笔。
        if (changes.length || (state.document?.variables?.records || []).some(record => record.by !== 'user' && record.from === floor)) {
            // 出处：忆幕读的那一层此刻的样子，删了前面的楼层后据此认回。
            const message = snapshot.messages[floor - 1];
            const operation = { id: id(), type: 'varSet', floor, replaceFloor: floor, changes, at: Date.now(), ...(message && !message.is_user ? { src: replySource(message, floor) } : {}) };
            // 同一时刻别处也在写（整理、心迹）时可能撞上：等一下再用同一编号写一次（已写进去的会被认出来，不会记两遍）。
            try { await change(binding, operation); }
            catch { await new Promise(resolve => setTimeout(resolve, 400)); if (disposed || !isCurrent(binding)) return; await change(binding, operation); }
        }
        closeLog(log, { status: 'success' });
        variableWarned = false;
    }
    // ST 原生分支后头一次打开（用户 2026-12-02：先问再带）：这个聊天还没有忆幕记忆、又是从别的聊天分出来的，
    // 问一次要不要带上原聊天截点以前的记忆。答过（带或不带）这台设备上就不再问；原聊天没有记忆或截不出东西时不问。
    const branchAsked = new Set();
    const branchKey = binding => `yimu:branch-asked:${bindingKey(binding)}`;
    async function offerBranch(binding) {
        const key = bindingKey(binding);
        if (branchAsked.has(key) || typeof api.manageBranch !== 'function' || typeof host.branchOrigin !== 'function') return;
        try {
            if (roundStore?.getItem(branchKey(binding))) return;
            const sourceFile = host.branchOrigin();
            if (!sourceFile) return;   // 不是分支（或 ST 还没写好分支记号）：下次读取再看
            branchAsked.add(key);
            const plan = await api.manageBranch(binding, sourceFile, { dry: true }).catch(error => { branchAsked.delete(key); throw error; });
            if (!plan?.dry || !plan.cutoff || disposed || !isCurrent(binding)) return;
            const yes = await host.confirmBranch({ title: plan.title || sourceFile, cutoff: plan.cutoff, slices: plan.slices || 0 });
            try { roundStore?.setItem(branchKey(binding), yes ? 'carried' : 'declined'); } catch { /* 记不下就下次再问 */ }
            if (!yes || disposed || !isCurrent(binding)) return;
            const result = await api.manageBranch(binding, sourceFile);
            if (result?.copied) { notice(`已带上原聊天第 ${shownFloor(result.cutoff)} 层以前的记忆`, 'success'); if (isCurrent(binding)) void refresh({ quiet: true }); }
        } catch (error) { console.warn('[忆幕] 分支的记忆没有带上：', error?.message || error); }
    }
    // 私忆单独存录（用户 2026-12-02）：设了「每几层存录一次」，回复落定后攒够层数就用忆幕的模型读这几层、拾亲历片段。
    // 和忆幕来记变量排在同一条队里，免得同时写撞在一起；失败只提示一次，下一次落定时再试。
    let recollectWarned = false;
    function queueRecollect(binding) {
        const doc = state.document;
        if (!doc?.enabled || !recollectEvery(effectiveSettings(doc, state.defaults))) return;
        const target = clone(binding);
        variableQueue = variableQueue.then(() => recordRecollect(target)).catch(error => {
            if (!recollectWarned) { recollectWarned = true; notice(`私忆这次没有存录：${error?.message || '未知错误'}`, 'warning'); }
        });
    }
    async function recordRecollect(binding) {
        if (disposed || generating || !isCurrent(binding) || !state.document?.enabled) return;
        const snapshot = await host.snapshot();
        if (!equalBinding(snapshot?.binding, binding)) return;
        const doc = state.document, settings = effectiveSettings(doc, state.defaults);
        const range = recollectDue(doc, settings, snapshot.messages.length);
        if (!range) return;
        const people = { char: snapshot.name, user: snapshot.userName };
        const visible = {}, prompt = recollectTask(settings, people, doc, snapshot.messages, range, visible);
        if (!prompt) return;
        const run = summaryRun(settings, snapshot);
        if (!run.fitsPrompt(prompt)) throw new Error('这几层超过此连接的可用输入容量');
        const log = openLog({ kind: 'state', chat: chatLabel(binding), range, prompt: visible.input });
        let response = '';
        try { response = await host.generate(prompt, { ...run.options, ...logHooks(log) }); }
        catch (error) { closeLog(log, { status: 'error', error: error?.message || '未知错误', ...failedReply(log, error) }); throw error; }
        if (log?.id) note(() => journal.update(log.id, { raw: response, responseTokens: estimateTokens(response) }));
        if (disposed || !isCurrent(binding)) { closeLog(log, { status: 'cancelled' }); return; }
        const read = parseRecollect(response, range, people, state.document, [], recollectCaps(range.end - range.start + 1, recollectPeople(state.document, people).length));
        // 没拾到也存一笔：记下读到了哪一层，下次从后面接着读。
        const operation = { id: id(), type: 'memRecord', range, items: read.items, later: read.later, seen: read.seen, ...keeping(settings, people), at: Date.now() };
        try { await change(binding, operation); }
        catch { await new Promise(resolve => setTimeout(resolve, 400)); if (disposed || !isCurrent(binding)) return; await change(binding, operation); }
        closeLog(log, { status: 'success', ...(read.items.length ? { memories: read.items.length } : {}) });
        recollectWarned = false;
    }
    // 来信（用户 2026-12-25）：打开聊天、回复落定时看一眼有没有该写的信。一封一次请求；没写成的这次打开里不自动再发，由用户点重写。
    let letterJob = null;
    const lettersFailed = new Set(), calendarAsked = new Set();
    const letterMark = (binding, due) => `${bindingKey(binding)}|${due.key}`;
    let mailboxRead = 0;
    async function loadLetters(avatar) {
        const ticket = ++mailboxRead;
        let box;
        try { box = await api.letters(avatar); }
        catch (error) {
            if (!disposed && ticket === mailboxRead && state.letterBox?.avatar === avatar) {
                state.letterBox = { ...state.letterBox, chats: [] }; emit();
            }
            throw error;
        }
        if (!disposed && ticket === mailboxRead && state.snapshot?.binding?.avatar === avatar && box.avatar === avatar) {
            state.letterBox = box; emit();
        }
        return box;
    }
    function queueLetters() {
        const doc = state.document, binding = state.snapshot?.binding;
        if (letterJob || disposed || generating || !binding || !doc?.enabled || !state.sourceAvailable || typeof api.letters !== 'function' || effectiveSettings(doc, state.defaults).letters !== true) return;
        const controller = new AbortController(); letterJob = controller;
        void writeLetters(clone(binding), controller.signal).catch(error => { if (!controller.signal.aborted) console.warn('[忆幕] 来信没有核对：', error?.message || error); })
            .finally(() => { letterJob = null; if (state.letterWork.writing) { state.letterWork = { ...state.letterWork, writing: false }; emit(); } });
    }
    async function dueLetters(binding, settings) {
        const selected = state.document?.letters?.pin === true;
        if (selected && !state.daybook) {
            const { daybook } = await api.days();
            if (!isCurrent(binding)) return [];
            if (!state.daybook) state.daybook = daybook;
        }
        const list = () => [storyLetterDue(state.document), ...(selected && state.document.letters?.pin
            ? realLettersDue(state.daybook, { catchup: settings.letterCatchup, done: state.document.letters.done }) : [])].filter(Boolean);
        if (!wantsLetter(state.document).length && !(selected && wantsLetter(state.daybook).length)) return [];
        let due = list();
        const years = wantedYears().filter(y => !calendarAsked.has(y)).slice(0, CALENDAR_BATCH);
        if (years.length) { for (const y of years) calendarAsked.add(y); learnYears((await api.calendar(years)).years); if (!isCurrent(binding)) return []; due = list(); }
        return due;
    }
    async function writeLetters(binding, signal) {
        const settings = effectiveSettings(state.document, state.defaults);
        for (const due of await dueLetters(binding, settings)) {
            const mark = letterMark(binding, due);
            if (signal.aborted || !isCurrent(binding) || !state.document?.enabled) return;
            if (lettersFailed.has(mark) || effectiveSettings(state.document, state.defaults).letters !== true) continue;
            const snapshot = await host.snapshot();
            if (!equalBinding(snapshot?.binding, binding) || !isCurrent(binding) || signal.aborted) return;
            if (due.realm === 'real' && !state.document.letters?.pin) continue;
            const names = { char: String(snapshot.name || '').trim(), user: String(snapshot.userName || '').trim() || '用户' }, system = letterSystem(settings, due, names);
            if (!system || !names.char) continue;
            let log = null, response = '';
            try {
                if ((state.document.letters?.items.length || 0) >= LETTER_LIMITS.items) throw new Error('信箱满了，请先删掉一些');
                state.letterWork = { ...state.letterWork, writing: true }; emit();
                const connection = host.letterConnection?.() || null, output = connection?.maxTokens || snapshot.maxResponse || 2048, room = (connection?.contextTokens || snapshot.maxContext || 8192) - output - 512;
                const prompt = letterRequest({ due, document: state.document, snapshot, settings, names, card: host.cardFields?.(), invalid: state.invalidSourceIds, fits: text => summaryRequestBudget(text, system) <= room });
                log = openLog({ kind: 'letter', chat: chatLabel(binding), prompt });
                response = await (host.generateLetter || host.generate)(prompt, { ...(connection ? { connection } : {}), systemPrompt: system, signal, ...logHooks(log) });
                const text = letterText(response);
                if (!text) throw new Error('没有收到信的正文');
                const operation = { id: id(), type: 'letterAdd', at: Date.now(), item: { realm: due.realm, key: due.key, date: due.date, days: due.days.map(item => item.title), text: text.slice(0, LETTER_LIMITS.text), floor: snapshot.messages.length, ...(due.unsent ? { unsent: true } : {}) } };
                // 正在生成正文时先不写入：记忆文件的修订号一变，那一轮就带不上记忆了。
                while (generating && !disposed) await new Promise(resolve => setTimeout(resolve, 300));
                // 信已经写好：途中换了聊天也存回它所依据的那个聊天。
                try { await change(binding, operation); } catch { await new Promise(resolve => setTimeout(resolve, 400)); await change(binding, operation); }
                closeLog(log, { status: 'success', raw: response, responseTokens: estimateTokens(response) });
            } catch (error) {
                if (signal.aborted) { closeLog(log, { status: 'cancelled' }); return; }
                closeLog(log, { status: 'error', error: error?.message || '未知错误', ...(response ? { raw: response } : failedReply(log, error)) });
                lettersFailed.add(mark); state.letterWork = { ...state.letterWork, failed: true }; emit();
                notice(`信没有写成：${error?.message || '未知错误'}`, 'warning');
            }
        }
    }
    // 存照记在哪一天：最近一条带剧情日期的切片里，离它末尾最近、此刻正在发生的那一场的日期；没有就用今天。
    const storyDay = document => {
        const slices = (document?.entries || []).filter(entry => entry.kind === 'summary' && entry.status === 'active' && entry.source);
        const dated = slices.sort((a, b) => b.source.end - a.source.end).map(entry => sceneDate([entry], entry.source.end)).find(Boolean);
        return String(dated || realDay(Date.now())).slice(0, 60);
    };

    async function executeAction(type, payload = {}) {
        if (disposed) return false;
        if (type === 'refresh') return refresh({ auto: false });
        // 账户级的记忆文件管理：不依赖当前打开的是哪个聊天。
        if (type === 'manageList') {
            if (typeof api.manageList !== 'function') throw new Error('当前忆幕服务端不支持文件管理，请先更新服务端');
            state.manage = { ...state.manage, loading: true, error: '' }; emit();
            try { const result = await api.manageList(); if (!disposed) state.manage = { items: Array.isArray(result?.items) ? result.items : [], loading: false, error: '' }; }
            catch (error) { if (!disposed) state.manage = { ...state.manage, loading: false, error: error.message }; throw error; }
            finally { emit(); }
            return true;
        }
        if (type === 'manageDelete') {
            const items = Array.isArray(payload.items) ? payload.items : [];
            const open = state.snapshot?.binding ? bindingKey(state.snapshot.binding) : '';
            // 正在打开的这个聊天不从这里删：它有专门的「清空」，并且要一并还原忆幕藏起的楼层。
            const targets = items.filter(item => item?.name && !(item.binding && open && (() => { try { return bindingKey(item.binding) === open; } catch { return false; } })()));
            if (!targets.length) throw new Error(items.length ? '当前打开的聊天请用上方的清理' : '没有可删除的记忆文件');
            state.manage = { ...state.manage, loading: true, error: '' }; emit();
            let removed = 0, firstError = '';
            for (const item of targets) {
                try { const result = await api.manageDelete(item); if (result?.deleted || result?.missing) removed++; }
                catch (error) { firstError ||= error.message; }
            }
            try { const result = await api.manageList(); if (!disposed) state.manage = { items: Array.isArray(result?.items) ? result.items : [], loading: false, error: firstError }; }
            catch (error) { if (!disposed) state.manage = { ...state.manage, loading: false, error: firstError || error.message }; }
            emit();
            if (firstError && !removed) throw new Error(firstError);
            notice(firstError ? `已删除 ${removed} 个，另有未删除：${firstError}` : `已删除 ${removed} 个记忆文件`, firstError ? 'warning' : 'success');
            return true;
        }
        if (type === 'manageAssign') {
            // 把另一份记忆文件指定给当前聊天：作为独立记忆带入（自定义切片），原文件与当前聊天已有的记忆都不动。
            if (typeof api.manageAssign !== 'function') throw new Error('当前忆幕服务端不支持指定记忆文件，请先更新服务端');
            const item = payload.item, binding = state.snapshot?.binding ? clone(state.snapshot.binding) : null;
            if (!binding || !state.snapshot.messages?.length) throw new Error('请先打开要带入记忆的聊天');
            if (!item?.name) throw new Error('没有可指定的记忆文件');
            const hashes = await fingerprintMessages(state.snapshot.messages);
            // payload.heart：连同那份文件的日记、心迹、年表一起带（服务端按条并入）。记忆带入了而这一步没成时，照实说。
            const result = await api.manageAssign(item, binding, { fromFloor: 1, hash: hashes[0] }, id(), { heart: payload.heart === true });
            if (isCurrent(binding)) { adopt(binding, result); emit(); }
            if (result.heartError) notice(`已带入 ${result.adopted} 条独立记忆，存照心迹没有带成：${result.heartError}`, 'warning');
            else notice(`已带入 ${result.adopted} 条独立记忆${result.heart ? '，连同存照心迹' : ''}`, 'success');
            return true;
        }
        // Import archives are usable on the homepage too. They do not require
        // or manufacture a current-chat identity, and survive chat switches.
        if (type.startsWith('backup')) {
            if (state.service.status !== 'ok') await checkService();
            return backupActions.action(type, payload);
        }
        if (type === 'dayYears') {
            if (state.service.status !== 'ok') await checkService();
            for (let at = 0; at < payload.years.length; at += CALENDAR_BATCH) learnYears((await api.calendar(payload.years.slice(at, at + CALENDAR_BATCH))).years);
            if (!disposed) emit();
            return true;
        }
        // 日子表：现实里的那一份跟着账户，没打开聊天也能看能改。
        if (type === 'dayLoad' || type === 'dayZone' || type.startsWith('day') && payload.realm === 'real') {
            if (state.service.status !== 'ok') await checkService();
            const operation = type === 'dayLoad' ? undefined : { id: id(), type, at: Date.now(), ...dayFields(type, payload) };
            let result;
            try { result = await api.days(operation); }
            catch (error) {
                const confirmed = operation && await api.days().catch(() => null);
                if (!confirmed?.daybook?.operations?.includes(operation.id)) throw error;
                result = confirmed;
            }
            if (!disposed && (!state.daybook || result.daybook.revision >= state.daybook.revision)) { state.daybook = result.daybook; emit(); }
            return true;
        }
        if (type === 'settings' && payload.global) {
            const stamp = generation, target = state.snapshot?.binding ? clone(state.snapshot.binding) : null;
            const current = () => !disposed && stamp === generation && (target ? isCurrent(target) : !state.snapshot);
            if (state.service.status !== 'ok') await checkService();
            const loadedDefaults = state.defaults || (await api.defaults()).defaults;
            if (!current()) throw new Error('当前页面已变化，请重新操作');
            if (!state.defaults || loadedDefaults.revision > state.defaults.revision) state.defaults = loadedDefaults;
            for (const job of jobs.values()) job.abort();
            const operation = { id: id(), expectedRevision: payload.expectedRevision ?? state.defaults.revision, values: payload.values };
            const before = state.defaults;
            const loud = payload.quiet !== true;
            if (loud) state.busy = true; state.error = ''; state.status = ''; emit();
            try {
                let result;
                try { result = await api.defaults(operation); }
                catch (error) {
                    const confirmed = await api.defaults().catch(() => null);
                    if (!confirmed?.defaults?.operations?.includes(operation.id)) throw error;
                    result = confirmed;
                }
                if (current()) {
                    if (state.defaults === before || !state.defaults || result.defaults.revision >= state.defaults.revision) state.defaults = result.defaults;
                    state.error = ''; state.errorPage = '';
                }
                return true;
            } finally { if (current()) { if (loud) state.busy = false; emit(); } }
        }
        if (!state.snapshot || !state.document || !state.defaults) throw new Error('请先打开单人聊天并读取忆幕');
        const actionBinding = clone(state.snapshot.binding), actionGeneration = generation;
        const snapshot = await host.snapshot();
        if (disposed || actionGeneration !== generation || !equalBinding(snapshot.binding, actionBinding) || !equalBinding(state.snapshot?.binding, actionBinding)) {
            if (!disposed && equalBinding(state.snapshot?.binding, actionBinding)) await refresh();
            throw new Error('当前聊天已变化，请重新操作');
        }
        const binding = clone(actionBinding), doc = clone(state.document), key = bindingKey(binding);
        if (type === 'stop') {
            const job = jobs.get(key);
            if (!job || payload.entryId && job.entryId !== payload.entryId) return false;
            cancelledRounds.set(key, { epoch: doc.epoch, total: snapshot.messages.length });
            job.abort(); if (jobs.get(key) === job) jobs.delete(key);
            failures.delete(key); state.error = ''; state.errorPage = ''; state.status = '已中止本次整理'; emit(); return true;
        }
        if (type === 'pauseManual') {
            const job = jobs.get(key);
            if (!job?.manual || job.manual.pausing) return false;
            job.manual.pausing = true; state.status = '本批完成后暂停'; emit(); return true;
        }
        if (type === 'enable' && !payload.enabled) {
            localStops.add(key); jobs.get(key)?.abort(); host.clear(); prepared = null; state.lastUsed = null; state.lastSkip = null;
            // 停用忆幕：忆幕隐藏过的楼层立刻还原成正常原文。
            await syncHidden({ enabled: false }, effectiveSettings(doc, state.defaults), { restoreAll: true }).catch(reportHideFailure);
            emit();
        }
        if (type === 'autoSummary' && payload.value === false || type === 'enable' && !payload.enabled) state.backlogAsk = null;
        if (type === 'autoSummary' && payload.value === false) jobs.get(key)?.abort();
        if (['error', 'mismatch'].includes(state.service.status)) throw new Error('忆幕服务尚不可用，请先刷新检测；当前修改可继续保留。');
        if (type.startsWith('story')) {
            jobs.get(key)?.abort();
            return storyActions(type, payload);
        }
        if (type.startsWith('companion')) return companionActions.action(type, payload);
        if (['stage', 'summarize', 'summarizeRange', 'retry', 'redo'].includes(type)
            || type === 'history' && payload.range?.end > 0 || type === 'autoSummary' && payload.value) {
            if (!doc.enabled || localStops.has(key)) throw new Error('请先启用忆幕');
            if (!state.sourceAvailable) throw new Error('当前聊天原文尚未通过核对，请保存聊天后刷新');
        }
        if (type === 'retry') {
            const failure = failures.get(key);
            if (!failure) throw new Error('没有待重试的整理任务');
            if (jobs.has(key)) throw new Error('正在整理此聊天');
            if (failure.epoch !== doc.epoch || failure.defaultsRevision !== state.defaults.revision) throw new Error('整理设置已改变，请重新选择整理范围');
            if (failure.source && !sourceMatches(failure.source, await fingerprintMessages(snapshot.messages))) throw new Error('对应原文已变化，请重新选择整理范围');
            if (failure.parents?.some(ref => doc.entries.find(entry => entry.id === ref.id)?.revision !== ref.revision)) throw new Error('所选切片已变化，请重新选择阶段范围');
            state.error = ''; emit();
            if (failure.kind === 'stage') deferFor(binding, () => startStage({ force: true, ...failure.range, start: failure.range.start, end: failure.range.end, entryId: failure.entryId, includeCustom: failure.includeCustom ?? false }), actionGeneration);
            else if (failure.entryId) deferFor(binding, () => start({ force: true, entryId: failure.entryId }), actionGeneration);
            else {
                const plan = planManualRange(doc, snapshot.messages, summaryRun(effectiveSettings(doc, state.defaults), snapshot).settings, failure.range, { batchFloors: failure.batchFloors });
                deferFor(binding, () => start({ force: true, range: failure.range, expectedRange: plan.range, batchFloors: failure.batchFloors }), actionGeneration);
            }
            return true;
        }
        if (type === 'stage' || type === 'redo' && doc.entries.find(e => e.id === payload.entryId)?.kind === 'stage') {
            if (jobs.has(key)) return false;
            if (type === 'stage' && Number.isFinite(payload.end)) {
                const plan = planStageRange(doc, summaryRun(effectiveSettings(doc, state.defaults), snapshot).settings, { start: payload.start, end: payload.end,
                    recentCutoff: snapshot.messages.length - effectiveSettings(doc, state.defaults).recent, includeCustom: payload.includeCustom ?? false });
                if (plan.expanded && (payload.expectedRange?.start !== plan.range.start || payload.expectedRange?.end !== plan.range.end)) {
                    throw new Error(`完整阶段范围为 ${shownFloor(plan.range.start)}—${shownFloor(plan.range.end)} 层，请确认范围后开始`);
                }
            }
            state.error = ''; emit(); deferFor(binding, () => startStage({ force: true, start: payload.start, end: payload.end, entryId: type === 'redo' ? payload.entryId : null, includeCustom: payload.includeCustom ?? false }), actionGeneration); return true;
        }
        if (type === 'summarize' || type === 'redo') {
            manualStartReady(key);
            state.error = ''; emit(); deferFor(binding, () => start({ force: true, entryId: type === 'redo' ? payload.entryId : null }), actionGeneration); return true;
        }
        if (type === 'summarizeRange') {
            manualStartReady(key);
            const batchFloors = manualBatchFloors(payload.batchFloors);
            const plan = planManualRange(doc, snapshot.messages, summaryRun(effectiveSettings(doc, state.defaults), snapshot).settings, payload.range, { batchFloors });
            if (payload.expectedRange?.start !== plan.range.start || payload.expectedRange?.end !== plan.range.end) {
                throw new Error(`已有切片覆盖第 ${shownFloor(plan.range.start)}—${shownFloor(plan.range.end)} 层，请确认范围后开始`);
            }
            state.error = ''; emit();
            const range = clone(payload.range), expectedRange = clone(payload.expectedRange);
            deferFor(binding, () => start({ force: true, range, expectedRange, batchFloors }), actionGeneration);
            return true;
        }
        // 旧楼超出 80 层时的回答：是＝从首层起分批总结；否＝从当前这一层起算，之前的楼层不自动总结。
        if (type === 'backlogChoice') {
            if (payload.fromStart) { backlogYes.add(key); try { roundStore?.setItem(backlogKey(binding), '1'); } catch { /* 存不下就只在本次有效 */ } }
            else { const total = snapshot.messages.length; await change(binding, { id: id(), type: 'history', expectedRevision: doc.configRevision, range: { start: total, end: total, total } }); }
            state.backlogAsk = null; backlogTold.delete(key); emit();
            catchUp = true; deferFor(binding, () => start().catch(() => {}), actionGeneration);
            return true;
        }
        if (type === 'vectorSync' || type === 'vectorRebuild') {
            if (type === 'vectorRebuild') await clearVectors();
            const result = await syncVectors({ manual: true });
            if (result) notice(result.indexed >= result.total ? `向量已同步：${result.indexed}／${result.total}` : `向量同步了 ${result.indexed}／${result.total}${result.refused ? `，${result.refused} 条被接口拒收` : ''}`, result.indexed >= result.total ? 'success' : 'warning');
            return true;
        }
        if (type === 'vectorClear') { await clearVectors(); notice('已清空这个聊天的向量', 'success'); return true; }
        // 导出／导入：没有跨端条件时，把这个聊天的向量带到另一处。向量按正文认，所以要配着同一份记忆（忆幕备份）用；对不上的正文会重算。
        if (type === 'vectorExport') {
            if (!vectorIndex) throw new Error('当前忆幕服务端不支持保存向量');
            await vectorIndex.open(binding); await vectorIndex.flush();
            const data = await api.vectorsRead(binding, {});
            if (!Object.keys(data.items || {}).length) throw new Error('这个聊天还没有向量可导出');
            return { kind: 'yimu-vectors', version: 1, chat: binding.file, model: data.model, dims: data.dims, items: data.items };
        }
        if (type === 'vectorImport') {
            if (!vectorIndex) throw new Error('当前忆幕服务端不支持保存向量');
            const data = payload.data, keys = data && typeof data.items === 'object' && data.items && !Array.isArray(data.items) ? Object.keys(data.items) : [];
            if (data?.kind !== 'yimu-vectors' || data.version !== 1 || typeof data.model !== 'string' || !Number.isSafeInteger(data.dims) || !keys.length) throw new Error('这不是忆幕导出的向量文件');
            const model = vectorIdentity(vectorConfig() || {});
            if (model && model !== data.model) throw new Error(`这份向量是 ${data.model.slice(0, 80)} 算的，与当前的向量模型或维度不同，不能混用`);
            vectorJob?.abort(); clearTimeout(vectorTimer); vectorTimer = null;
            await vectorIndex.open(binding); await vectorIndex.flush();
            for (let at = 0; at < keys.length; at += 200) {
                await api.vectorsWrite(binding, { model: data.model, dims: data.dims, ...(at ? {} : { reset: true }),
                    put: Object.fromEntries(keys.slice(at, at + 200).map(key => [key, data.items[key]])) });
            }
            host.connectionApi.clearVectorCache?.();
            await vectorIndex.reload();
            vectorSeen = ''; vectorStale = true; emit();
            notice(`已导入 ${keys.length} 条向量`, 'success');
            return true;
        }
        if (type === 'vectorChat') {
            await host.connectionApi.setVectorChatOff(binding, payload.off === true);
            vectorSeen = ''; vectorStale = true; emit();
            return true;
        }
        // 清本机记录：上一轮注入记录、回暖记录、向量打分缓存。只在这台设备的浏览器里，账户与聊天都不动。
        if (type === 'clearLocal') {
            try { roundStore?.removeItem(roundKey(binding)); } catch { /* 本机存储不可用时没有东西可清 */ }
            state.lastUsed = null; state.lastSkip = null; roundSaved = null; state.retrieval = { ...state.retrieval, candidates: [] };
            const vectors = typeof host.connectionApi?.clearVectorCache === 'function' ? host.connectionApi.clearVectorCache() : 0;
            emit(); notice(`已清本机记录${vectors ? `与 ${vectors} 条向量缓存` : ''}`, 'success');
            return true;
        }
        if (type === 'heartDiary') {
            await startDiary({ force: true });
            notice('已凝成存照', 'success');
            return true;
        }
        if (type === 'heartImport') {
            const before = state.document?.heart || { impressions: [], thoughts: [], events: [] };
            await change(binding, { id: id(), type: 'heartImport', heart: payload.heart, at: Date.now() });
            const after = state.document?.heart || before, count = key2 => (after[key2]?.length || 0) - (before[key2]?.length || 0);
            const added = count('impressions') + count('thoughts') + count('events');
            notice(added > 0 ? `已并入 ${added} 条` : '这份里的内容都已经有了', 'success');
            return true;
        }
        if (type === 'heartGrowth') {
            if (payload.scope !== key) throw new Error('聊天已切换，请回到原聊天核对');
            const { action, itemId, expectedRevision, text, date, floor } = payload;
            const op = { id: id(), type, action, expectedRevision, itemId, at: Date.now() };
            if (action === 'edit' || action === 'add') {
                if (typeof text !== 'string' || !text.trim() || [...text.trim()].length > 600) throw new Error('请填写 1–600 字的经历');
                if (typeof date !== 'string' || date.trim().length > 60) throw new Error('故事日期请写在 60 字以内');
                op.text = text.trim(); op.date = storyDateText(date);
            }
            if (action === 'add') {
                if (!Number.isSafeInteger(floor) || floor < 1 || !snapshot.messages[floor - 1]) throw new Error('这一层已不在，请核对楼层');
                op.floor = floor;
                [op.hash] = await fingerprintMessages([snapshot.messages[floor - 1]]);
            }
            await change(binding, op);
            return true;
        }
        if (type === 'heartRemove') {
            await change(binding, { id: id(), type: 'heartRemove', kind: payload.kind, itemId: payload.itemId, at: Date.now() });
            return true;
        }
        if (type === 'heartAccept') {
            // 正文改过、换了滑动页的那一条，用户点了保留：出处改成眼下这一层这一页的样子；那一层已经不在的，从此不跟出处走。
            const kind = payload.kind === 'impression' ? 'impression' : payload.kind === 'thought' ? 'thought' : '';
            const item = kind ? (state.document?.heart?.[`${kind}s`] || []).find(entry => entry.id === payload.itemId) : null;
            if (!item?.src || !snapshot.messages.length) return false;
            const found = sourceState(snapshot.messages, item.src);
            if (found.state === 'unknown' || found.state === 'ok') return false;
            await change(binding, found.state === 'gone'
                ? { id: id(), type: 'heartSettle', moves: [], drops: [], forget: [{ kind, itemId: item.id }], at: Date.now() }
                : { id: id(), type: 'heartSettle', moves: [{ kind, itemId: item.id, src: replySource(snapshot.messages[found.floor - 1], found.floor) }], drops: [], at: Date.now() });
            return true;
        }
        if (type === 'heartClear') {
            const loose = payload.scope === 'loose';
            if (!loose && payload.chat && payload.chat !== key) throw new Error('聊天已切换，请回到原聊天核对');
            await change(binding, { id: id(), type: 'heartClear', at: Date.now(),
                ...(loose ? { scope: 'loose' } : { expectedRevision: payload.expectedRevision ?? doc.revision }) });
            notice(loose ? '印象已清空' : '已清空', 'success');
            return true;
        }
        if (type === 'heartEdit') {
            const { kind, itemId, text, title, about, date, floor } = payload;
            await change(binding, { id: id(), type: 'heartEdit', kind, itemId, text, at: Date.now(), ...(title !== undefined ? { title } : {}), ...(about !== undefined ? { about } : {}),
                ...(date !== undefined ? { date } : {}), ...(floor !== undefined ? { floor } : {}) });
            return true;
        }
        if (type === 'heartAdd') {
            // 补记一条。没写落在哪一层的，算在当前最新一层；心迹写的是谁，按名字归到「你／自己／书／别人」。
            const item = payload.item || {}, total = Math.max(1, snapshot.messages.length), plain = value => String(value || '').trim().toLowerCase();
            const floor = Number.isSafeInteger(item.floor) && item.floor >= 1 && item.floor <= total ? item.floor : total;
            const about = String(item.about || '').trim(), who = plain(about).replace(/[《》]/g, '');
            const group = !about || who === plain(snapshot.userName) || ['你', '用户'].includes(who) ? 'you' : ['自己', '我', plain(snapshot.name)].includes(who) ? 'self' : /[《》]/.test(about) ? 'books' : 'others';
            const story = item.date ? { date: item.date } : {};
            const built = payload.kind === 'impression' ? { about, text: item.text, day: realDay(Date.now()), ...story }
                : payload.kind === 'thought' ? { group, about: group === 'you' ? String(snapshot.userName || '').trim() || '你' : group === 'self' ? '自己' : about, text: item.text, floor, ...story }
                : { title: item.title, text: item.text, floor, ...story };
            await change(binding, { id: id(), type: 'heartAdd', kind: payload.kind, item: built, at: Date.now() });
            return true;
        }
        // 变量记录页：改或补记一项（记为用户改的，删楼与重新生成不撤回）、锁定、删除。
        if (type === 'varEdit') {
            const { itemId, entity, key: name, value, temp } = payload;
            await change(binding, { id: id(), type: 'varEdit', ...(itemId ? { itemId } : {}), entity, key: name, value, temp: temp === true, floor: snapshot.messages.length, at: Date.now() });
            return true;
        }
        if (type === 'letterLoad') { await loadLetters(binding.avatar); return true; }
        if (type === 'letterRetry') { lettersFailed.clear(); state.letterWork = {}; emit(); queueLetters(); return true; }
        if (LETTER_OPERATIONS.includes(type) && type !== 'letterAdd') {
            const target = payload.binding ? clone(payload.binding) : binding, here = equalBinding(target, binding);
            if (target.avatar !== binding.avatar) throw new Error('请重新打开这个角色的来信');
            if (type === 'letterPin') {
                const option = here ? { pin: doc.letters?.pin === true } : state.letterBox?.chats?.find(row => row.binding && equalBinding(row.binding, target));
                if (!option || typeof payload.pin !== 'boolean') throw new Error('聊天列表已变化，请重新打开来信');
                await change(target, { id: id(), type, at: Date.now(), pin: payload.pin, expectedPin: option.pin });
                if (isCurrent(binding)) await loadLetters(binding.avatar);
                return true;
            }
            // 在别的聊天里拆故事信件时，算在那个聊天写这封信的那一层收到。
            const floor = here ? snapshot.messages.length : state.letterBox?.items.find(item => item.id === payload.itemId)?.floor ?? 0;
            await change(target, { id: id(), type, at: Date.now(), itemId: payload.itemId, ...(type === 'letterOpen' ? { floor } : {}) });
            if (!here && isCurrent(binding)) await loadLetters(binding.avatar);
            return true;
        }
        if (DAY_OPERATIONS.includes(type)) { await change(binding, { id: id(), type, at: Date.now(), ...dayFields(type, payload) }); return true; }
        if (type === 'varLock') { await change(binding, { id: id(), type: 'varLock', itemId: payload.itemId, lock: payload.lock === true, at: Date.now() }); return true; }
        if (type === 'varRemove') { await change(binding, { id: id(), type: 'varRemove', itemId: payload.itemId, at: Date.now() }); return true; }
        // 角色记忆：改或补记一条（记为用户写的）、删一条、名单里设常驻或不记。补记没给楼层的算在最新一层。
        if (type === 'memEdit') {
            const { itemId, who, text, gist, feels, strength, cues, date } = payload, total = Math.max(1, snapshot.messages.length);
            await change(binding, { id: id(), type: 'memEdit', ...(itemId ? { itemId } : { floor: total }), who, text, gist: gist || '', feels: Array.isArray(feels) ? feels : [], strength: Number.isSafeInteger(strength) ? strength : 3,
                cues: Array.isArray(cues) ? cues : [], ...(typeof date === 'string' && date.trim() ? { date: date.trim().slice(0, 60) } : {}), ...keeping(effectiveSettings(state.document, state.defaults), { char: snapshot.name, user: snapshot.userName }), at: Date.now() });
            return true;
        }
        if (type === 'memRemove') { await change(binding, { id: id(), type: 'memRemove', itemId: payload.itemId, at: Date.now() }); return true; }
        if (type === 'memPerson') {
            await change(binding, { id: id(), type: 'memPerson', name: payload.name, ...(payload.pin !== undefined ? { pin: payload.pin === true } : {}), ...(payload.mute !== undefined ? { mute: payload.mute === true } : {}), at: Date.now() });
            return true;
        }
        if (type === 'heartFill') { await startHeartFill({ range: payload.range || null, perBatch: payload.perBatch }); return true; }
        if (type === 'purge') {
            if (!['all', 'traces'].includes(payload.scope)) throw new Error('清理范围无效');
            // 正在跑的整理先停：它拿着清理前的条目，写回来会与清理后的文档对不上。
            jobs.get(key)?.abort(); failures.delete(key);
            state.busy = true; state.error = ''; emit();
            try {
                await change(binding, { id: id(), type: 'purge', scope: payload.scope, keepManual: payload.keepManual === true, expectedRevision: doc.revision });
                if (isCurrent(binding)) {
                    if (payload.scope === 'all') { state.lastUsed = null; state.lastSkip = null; state.retrieval = { ...state.retrieval, candidates: [] }; try { roundStore?.removeItem(roundKey(binding)); } catch { /* 无本机存储 */ } roundSaved = null; }
                    // 记忆清掉之后，它曾覆盖的旧楼不再有替代：把忆幕藏起的楼层还原成正常原文。
                    if (!generating) await syncHidden(state.document, effectiveSettings(state.document, state.defaults)).catch(reportHideFailure);
                    state.status = '';
                }
                notice(payload.scope === 'traces' ? '留痕已清理' : payload.keepManual ? '已清空，自定义切片保留' : '当前聊天的记忆已清空', 'success');
                return true;
            } catch (error) { if (isCurrent(binding)) state.error = error.message; throw error; }
            finally { if (isCurrent(binding)) { state.busy = false; emit(); } }
        }
        let operation = { id: id() };
        if (type === 'growth' && !payload.value || type === 'enable' && !payload.enabled) host.growthLore?.clear();
        if (type === 'enable') {
            operation = { ...operation, type, enabled: payload.enabled, expectedRevision: payload.expectedRevision ?? doc.configRevision, range: payload.range };
        } else if (['growth', 'growthLimit', 'growthInject'].includes(type)) {
            operation = { ...operation, type, value: payload.value, expectedRevision: payload.expectedRevision ?? doc.configRevision,
                ...(type === 'growthLimit' && payload.trimRevision != null ? { trimRevision: payload.trimRevision } : {}) };
        } else if (type === 'autoSummary' || type === 'history') {
            operation = { ...operation, type, expectedRevision: payload.expectedRevision ?? doc.configRevision,
                ...(type === 'autoSummary' ? { value: payload.value, range: payload.initialRange } : { range: payload.range }) };
        } else if (type === 'settings') {
            jobs.get(key)?.abort();
            operation = { ...operation, type, expectedRevision: payload.expectedRevision ?? doc.configRevision, values: payload.values };
        } else if (type === 'manual') {
            const after = doc.entries.find(entry => entry.id === payload.afterId);
            const fromFloor = payload.fromFloor ?? positionAfter(after, doc, snapshot);
            if (!Number.isSafeInteger(fromFloor) || fromFloor < 1 || fromFloor > snapshot.messages.length) throw new Error('请先选择有效的自定义切片位置');
            const hashes = await fingerprintMessages(snapshot.messages);
            operation = { ...operation, type: 'append', entry: { id: id(), kind: 'manual', title: payload.title ?? '', text: payload.text, source: null,
                placement: { binding, fromFloor, hash: hashes[fromFloor - 1] }, scenes: payload.scenes || [], afterId: insertionAfter(after, doc) } };
        } else if (type === 'reorder') {
            const entryOrder = payload.entryOrder;
            if (!Array.isArray(entryOrder)) throw new Error('切片顺序无效');
            const moved = doc.entries.find(entry => entry.id === payload.movedId), placements = {};
            if (moved?.kind === 'manual') {
                const index = entryOrder.indexOf(moved.id);
                const before = entryOrder.slice(0, index).reverse().map(id => doc.entries.find(entry => entry.id === id)).find(entry => entry && entry.status !== 'deleted' && !entry.origin && (entry.source || entry.placement));
                const fromFloor = before ? positionAfter(before, doc, snapshot) : 1;
                const hashes = await fingerprintMessages(snapshot.messages);
                if (!hashes[fromFloor - 1]) throw new Error('叙事位置尚未通过核对');
                placements[moved.id] = { binding, fromFloor, hash: hashes[fromFloor - 1] };
            }
            operation = { ...operation, type: 'reorder', expectedRevision: payload.expectedRevision ?? doc.revision, entryOrder, placements };
        }
        else if (type === 'edit' || type === 'entry') {
            const entry = doc.entries.find(e => e.id === payload.entryId);
            if (!entry) throw new Error('记忆条目不存在');
            if (type === 'entry' && payload.action === 'acceptSource') {
                if (!entry.source?.hashes || entry.source.end > snapshot.messages.length) throw new Error('这段楼层已不在了，请删除或重新总结这条切片');
                const hashes = await fingerprintMessages(snapshot.messages);
                payload = { ...payload, hashes: hashes.slice(entry.source.start - 1, entry.source.end) };
            }
            operation = { ...operation, ...payload, id: operation.id, type, expectedRevision: payload.expectedRevision ?? entry.revision };
        } else throw new Error('未知的忆幕操作');
        const loud = !(type === 'settings' && payload.quiet === true);
        if (loud) state.busy = true; state.error = ''; emit();
        try {
            const result = await change(binding, operation);
            // 确认切片：服务端已按现在的原文核过这组指纹，面板手里那份「原文变了」的名单当场去掉它，不用等下一次刷新。
            if (type === 'entry' && payload.action === 'acceptSource' && isCurrent(binding)) state.invalidSourceIds = (state.invalidSourceIds || []).filter(value => value !== payload.entryId);
            if (type === 'enable' && payload.enabled) localStops.delete(key);
            if (result.outcome === 'conflict') { if (isCurrent(binding)) state.status = '两版修订均已保留，请在条目内选择。'; return false; }
            if (isCurrent(binding)) {
                state.status = ['enable', 'autoSummary'].includes(type) ? ''
                    : type === 'history' ? payload.range.end > 0 ? '准备整理历史楼层' : '' : '';
                if (type === 'history' && payload.range.end > 0) deferFor(binding, () => start({ force: true, historyOnly: true }).catch(() => {}), actionGeneration);
                else if (type === 'enable' && payload.enabled || type === 'settings' || type === 'autoSummary' && payload.value) {
                    if (type !== 'settings') catchUp = true;
                    deferFor(binding, () => start().catch(() => {}), actionGeneration);
                }
            }
            return true;
        } catch (error) { if (isCurrent(binding)) state.error = error.message; throw error; }
        finally { if (isCurrent(binding)) { if (loud) state.busy = false; emit(); } }
    }

    // 忆幕的设置都是账户全局的（用户 2026-11-24：不分聊天，在哪个聊天里改都对所有聊天生效）：先按原路径存进聊天（保住原有的核对），
    // 再把改动的那几项存到全局，并把这个聊天里单独存过的设置全部清掉。读取时全局优先（contract.mjs 的 effectiveSettings）。
    // 全局没存成时如实报错：聊天里的值不再生效，不能让用户以为改好了。
    const GLOBAL_SETTINGS = new Set(Object.keys(DEFAULTS));
    let defaultsQueue = Promise.resolve();
    function saveDefaults(values) {
        const run = async () => {
            for (let attempt = 0; attempt < 2 && !disposed; attempt++) {
                try {
                    const loaded = attempt === 0 && state.defaults ? state.defaults : (await api.defaults()).defaults;
                    const result = await api.defaults({ id: id(), expectedRevision: loaded.revision, values });
                    if (!state.defaults || result.defaults.revision >= state.defaults.revision) state.defaults = result.defaults;
                    return true;
                } catch (error) { if (attempt === 1) console.warn('[忆幕] 全局默认设置没有存成，这次改动先存在当前聊天里', error); }
            }
            return false;
        };
        const next = defaultsQueue.then(run, run);
        defaultsQueue = next.catch(() => false);
        return next;
    }
    /** 聊天这边已经按原路径存好之后调用：把改动的那几项存到全局，再把这个聊天里单独存过的设置全部清掉。 */
    async function liftGlobalSettings(values, still) {
        const edited = Object.entries(values || {}).filter(([key, value]) => GLOBAL_SETTINGS.has(key) && value !== undefined);
        if (!edited.length || !state.document) return;
        // 「恢复默认」（值为 null）也要传到全局：那一项在全局里回到内置默认。
        if (!await saveDefaults(Object.fromEntries(edited))) {
            if (still()) { state.error = '设置没有存成，请重试'; state.errorPage = 'settings'; emit(); }
            return false;
        }
        if (!still()) return;
        const clear = Object.fromEntries(Object.keys(state.document.settings || {}).filter(key => GLOBAL_SETTINGS.has(key)).map(key => [key, null]));
        if (Object.keys(clear).length) {
            try { await executeAction('settings', { quiet: true, values: clear, expectedRevision: state.document?.configRevision ?? 0 }); }
            catch (error) { console.warn('[忆幕] 全局默认已存好；这个聊天里的旧值没清掉，下次保存时再清', error); }
        }
        if (still()) emit();
    }

    const dayFields = (type, { itemId, item, event, zone }) => type === 'dayZone' ? { zone } : type === 'dayIgnore' ? { event } : { ...(itemId ? { itemId } : {}), ...(type === 'daySet' ? { item } : {}) };

    async function action(type, payload = {}) {
        const stamp = generation, binding = state.snapshot?.binding ? clone(state.snapshot.binding) : null;
        const page = payload.errorPage || (type === 'settings' ? payload.values?.prompts ? 'overview' : 'settings'
            : /^(story|companion|backup)/.test(type) ? type.match(/^(story|companion|backup)/)[0]
            : /^(day|letter)/.test(type) ? 'state' : /^(manage|purge|clearLocal)/.test(type) ? 'manage' : /^heart/.test(type) ? 'settings'
            : ['enable', 'autoSummary', 'history', 'summarizeRange', 'summarize', 'backlogChoice'].includes(type) ? 'overview' : 'memory');
        try {
            const done = await executeAction(type, payload);
            const still = () => !disposed && stamp === generation && Boolean(binding) && isCurrent(binding);
            // 全局没存成：这次保存不算成功（界面据此保留草稿、不当作已改好）。
            if (type === 'settings' && !payload.global && done !== false && still() && await liftGlobalSettings(payload.values, still) === false) return false;
            // 改了「正文保留层数」等设置后，隐藏边界当场跟着走，不等下一条消息。生成中不动聊天。
            if (type === 'settings' && done !== false && still() && !generating && state.document) await syncHidden(state.document, effectiveSettings(state.document, state.defaults)).catch(reportHideFailure);
            return done;
        }
        catch (error) {
            if (!disposed && stamp === generation && (binding ? isCurrent(binding) : !state.snapshot)) {
                state.error = error.message; state.errorPage = page; emit();
            }
            throw error;
        }
    }

    const OFFER_ON_SKIP = new Set(['unsupported-generation', 'unverified-mapping', 'unsupported-name-format', 'unknown-context-budget', 'unsupported-tools', 'live-chat-reference', 'source-changed']);
    async function intercept(coreChat, contextSize, abort, type = '') {
        host.clear(); prepared = null; offered = false; thoughtAsk = null; host.stopHeartVeil?.();
        // 用户刚发出的消息会排一次稍后的刷新；它若在本轮准备好之后才跑，会把刚读到的状态顶掉。这里提前跑掉，并等到最新一次刷新结束。
        // 这次读取是刻意的：它能发现别的设备、别处改动过的记忆与原文，省掉它就会注入过期内容（有专门的回归测试）。
        // 因此它只等一次、且有上限（interceptWaitMs），超时本轮不带记忆、照常生成。
        if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; generationRefresh = refresh({ quiet: true, auto: false, probe: false }); }
        if (generationRefresh) {
            const began = Date.now(), deadline = began + interceptWaitMs;
            const settle = async until => {
                let ready = true, waited;
                do {
                    waited = refreshing || generationRefresh;
                    let timer;
                    ready = await Promise.race([Promise.resolve(waited).then(() => true, () => false), new Promise(resolve => { timer = setTimeout(() => resolve(false), Math.max(0, until - Date.now())); })]);
                    clearTimeout(timer);
                } while (ready && refreshing && refreshing !== waited);
                return ready;
            };
            // 在途的那次读取是回合一开始就发出的，正撞上 ST 上传保存整份聊天（服务端核对原文时聊天文件也正在被改写）。
            // 走到这里时保存已经结束：它若还没回来，就不再干等，另发一次干净的读取——这一次不和保存抢路，通常一趟往返就回。
            let ready = await settle(Math.min(deadline, began + Math.max(10, Math.min(400, Math.floor(interceptWaitMs / 3)))));
            if (!ready && !disposed) { generationRefresh = refresh({ quiet: true, auto: false, probe: false }); ready = await settle(deadline); }
            if (Date.now() - began > 800) console.info(`[忆幕] 生成前读取用了 ${Date.now() - began} 毫秒${ready ? '' : '，仍未返回'}`);
            // A slow storage read never holds normal generation hostage — but the round says why it carried no memory.
            // 两次读取都没在上限内回来（网络确实很慢）：最后的保底是沿用上一次已经核对过的记忆，而不是整轮丢掉。原文仍在下面按当前聊天逐层核对指纹，
            // 最终边界还会再核一遍修订号；只有本机从没读到过这个聊天的记忆时才真的无记忆可用。
            // 换了聊天的情况由下面的现场快照核对（绑定不同即不带）。
            if (!ready) {
                const usable = !disposed && state.document?.enabled === true && state.sourceAvailable === true && !!state.snapshot;
                if (!usable) { if (!disposed && state.document?.enabled) { state.lastSkip = { stage: 'refresh', reason: 'refresh-timeout', at: ++skipSeq }; emit(); } return; }
                console.info('[忆幕] 生成前读取超时，本轮沿用上一次已核对的记忆');
            }
        }
        if (disposed || !state.document?.enabled || !state.snapshot || localStops.has(bindingKey(state.snapshot.binding))) return;
        if (!state.sourceAvailable) { state.lastSkip = { stage: 'refresh', reason: 'source-unverified', at: ++skipSeq }; emit(); return; }
        const ticket = generation;
        const doc = clone(state.document), defaults = clone(state.defaults);
        // Keep disabled/invalid authoritative stages in the document so their
        // automatic children cannot bypass a human revision during selection.
        for (const entry of doc.entries) if (state.invalidSourceIds.includes(entry.id) && entry.status === 'active') entry.status = 'invalid';
        try {
            // 隐藏只能在 ST 装配 coreChat 之前改：这里已经拿到构造好的消息，再动聊天会让两边对不上
            // （prepare 会判 source-changed）。隐藏统一由 refresh 与总结完成后同步，见 syncHidden。
            const snapshot = await host.snapshot();
            if (!equalBinding(snapshot.binding, doc.binding)) return;
            // 向量相似度限时取：到点没回来本轮就按关键词排序，请求继续在后台跑完、把向量记下，下一轮即可用上。
            let semanticNote = '';
            const semanticScores = typeof host.vectorScores !== 'function' ? null : request => {
                const pending = Promise.resolve().then(() => host.vectorScores(request)).catch(error => { semanticNote = String(error?.message || error).slice(0, 120); return null; });
                let timer;
                return Promise.race([pending, new Promise(resolve => { timer = setTimeout(() => { semanticNote ||= '没在限时内返回，本轮按关键词排序'; resolve(null); }, semanticWaitMs ?? host.connectionApi?.semanticWaitRead?.().ms ?? 3000); })]).finally(() => clearTimeout(timer));
            };
            // 重排同样限时：到点没回来就放弃这一次（请求真的取消，不在后台白跑），本轮照向量与关键词的排序走。
            let rerankNote = '';
            const rerankReady = () => { try { const config = host.connectionApi?.rerankRead?.(); return Boolean(config?.apiUrl && config?.model); } catch { return false; } };
            const rerankScores = typeof host.rerankCandidates !== 'function' || !rerankReady() ? null : request => {
                const stop = new AbortController();
                const pending = Promise.resolve().then(() => host.rerankCandidates({ ...request, limit: 64, signal: stop.signal }))
                    .then(rows => new Map((rows || []).filter(row => Number.isFinite(row?.score)).map(row => [row.id, row.score])))
                    .catch(error => { rerankNote ||= String(error?.message || error).slice(0, 120); return null; });
                let timer;
                return Promise.race([pending, new Promise(resolve => { timer = setTimeout(() => { rerankNote = '没在限时内返回，本轮不重排'; stop.abort(); resolve(null); }, semanticWaitMs ?? host.connectionApi?.semanticWaitRead?.().ms ?? 3000); })]).finally(() => clearTimeout(timer));
            };
            // 不传 countTokens：ST 的分词器对 OpenAI 类连接要发网络请求，而这是每轮生成前都要跑的路径。
            // 记忆块大小用 estimateTokens 估算即可（只用于记忆调阅里显示「约多少 token」）。
            const story = ['', 'normal', 'swipe', 'regenerate'].includes(type || '');
            if (doc.growth && story) host.growthLore?.start(doc.binding);
            const card = doc.growth && doc.growthInject && doc.heart?.selfTraces?.length && story
                ? host.growthCard?.(doc.binding) : null;
            const recalledAt = recallAtMap(snapshot.binding);
            const plan = await buildPlan(doc, defaults, snapshot, { type, semanticScores: host.connectionApi?.vectorChatOff?.(doc.binding) ? null : semanticScores, rerankScores, recalledAt });
            if (ticket !== generation || disposed || !state.document?.enabled || localStops.has(bindingKey(doc.binding)) || state.document?.epoch !== doc.epoch) return;
            if (type !== 'quiet') { rememberCandidates(doc.binding, plan.candidates); emit(); }
            // 隐藏不在这里做：ST 已按当前聊天装配好本轮消息，此刻再改聊天会让两边对不上，本轮反而丢掉记忆。
            // 隐藏统一在总结完成后与刷新时应用（见 syncHidden），下一轮装配时自然生效。
            const result = host.prepare(coreChat, plan, snapshot, type);
            // prepare 会先清注入槽，所以心迹的那一段放在它之后。后台静默生成不带。
            if (type !== 'quiet') offerHeartRound(doc, defaults, snapshot, type, ticket);
            const offerFallback = () => host.offer(fallbackPrompt(plan, snapshot.maxContext || contextSize, renderMemoryPrompt));
            if (result.prepared) {
                // 年轮不进预放槽。最终请求确认可用的切片和保留的原文后再取对照。
                const end = snapshot.messages.length - (type === 'swipe' ? 1 : 0);
                // ST activates world info *after* interception. Resolve against
                // this request, while still rejecting a mid-round card change.
                const excerpts = card && (async () => {
                    const fields = host.growthCard(doc.binding);
                    if (card.description !== fields?.description || card.personality !== fields?.personality || card.world !== fields?.world) return null;
                    const growth = await growthAsk(fields, snapshot.name);
                    if (!growth) return null;
                    const current = () => growth.matches(host.growthCard(doc.binding));
                    return { current, end, pick: (entries, hashes, recentFloors, present) => current()
                        ? growthContext(doc, growth, entries, snapshot.messages, hashes, plan.settings.contextRules,
                            { recentFloors, present, recalledAt, end, related: plan.related, cooldown: recallCooldownOf(plan.settings) }) : null };
                });
                prepared = { session: result.session, growth: excerpts, generation: ticket, binding: clone(doc.binding), revision: doc.revision, defaultsRevision: defaults.revision, epoch: doc.epoch, semantic: plan.semantic === true, semanticNote: plan.semantic === true ? '' : semanticNote, rerank: plan.rerank === true, rerankNote: plan.rerank === true ? '' : rerankNote, scores: plan.scores || {},
                    foreignIds: plan.entries.filter(entry => entry.origin).map(entry => entry.id) };
                // 保底：把记忆写入持久注入槽，由 ST 烘焙进本轮 payload。若最终请求边界无法安全
                // 改写（能力/路由受限等），这段记忆仍随原请求送达模型；成功改写时
                // budget.withdrawMemoryShadow 会先移除烘焙副本，避免重复注入。此处不隐藏旧楼。
                // 含继承（origin）记忆的方案改写需在最终边界重核，烘焙槽无法事后回核，故不走保底，
                // 维持原有仅改写路径——这也让下方 verify 分支下 offered 恒为 false，语义一致。
                offered = prepared.foreignIds.length ? false : offerFallback();
            } else if (result.reason === 'empty') { /* 没有可带的记忆不是出错：不改写请求，也不记成跳过。 */ }
            else if (ticket === generation && isCurrent(doc.binding)) {
                // 原文替换做不了（续写、楼层对不上、带工具消息等）时，不再整轮没有记忆：仍以保底方式把记忆附在本轮请求里。
                // 后台静默生成、文本补全、群聊不附加；含继承记忆的方案同上不走保底。
                offered = OFFER_ON_SKIP.has(result.reason) && type !== 'quiet' && !plan.entries.some(entry => entry.origin) ? offerFallback() : false;
                state.lastSkip = { stage: 'prepare', reason: result.reason || 'unknown', at: ++skipSeq, offered }; emit();
            }
        } catch (error) {
            host.clear(); // Failure retains ST's unchanged original context.
            if (ticket === generation && !disposed) { state.lastSkip = { stage: 'plan', reason: 'plan-error', message: String(error?.message || error).slice(0, 200), at: ++skipSeq }; emit(); }
        }
    }

    // 心迹页与正文的两处接点，都走独立的注入槽：开了注入时带上出场的人的印象与一则心迹；
    // 到了该写心迹的时候，向主模型要一则（回复落定后由 finishThought 摘走）。
    function offerHeartRound(doc, defaults, snapshot, type, ticket) {
        if (typeof host.offerHeart !== 'function') return;
        try {
            const settings = effectiveSettings(doc, defaults), names = { char: String(snapshot.name || '').trim(), user: String(snapshot.userName || '').trim() };
            const recalledAt = recallAtMap(snapshot.binding);
            const carried = heartInjection(doc, settings, snapshot, { type, recalledAt });
            // 角色记忆：此刻在场的人各自记得的、被勾起或与心境相近的几条（用户 2026-11-30）。
            const recalled = recollectInjection(doc, settings, snapshot, { type, recalledAt });
            const plain = ['', 'normal', 'swipe', 'regenerate'].includes(type || '');
            const due = plain ? thoughtDue(doc, settings, snapshot, type) : null, ask = due ? thoughtRequest(settings, names, doc, snapshot, type) : '';
            const dueImpressions = plain ? impressionDue(doc, settings, snapshot, type) : null, notes = dueImpressions ? impressionNotes(doc) : [], askImpressions = dueImpressions ? impressionRequest(settings, names, doc, notes) : '';
            // 变量记录：开着就每一轮都带上当前状态（用户 2026-11-30）。由主模型来记时再带「写下变化」的要求；由忆幕来记时（默认，用户 2026-12-01）回复落定后另记。
            const varDue = plain && variableDue(settings, snapshot, type), byMain = varDue && variableBy(settings) === 'main';
            const askVariables = byMain ? variableRequest(doc, settings, snapshot, type) : '';
            const varState = varDue && !byMain ? variableState(doc, settings, snapshot, type) : '';
            const askedVariables = Boolean(askVariables) && askVariables.includes(`<${VARIABLE_TAG}>`);
            const text = [carried.text, recalled.text, letterInjection(doc, { char: names.char, user: names.user || '用户' }, snapshot.messages.length), ask, askImpressions, askVariables || varState].filter(Boolean).join('\n\n');
            // 状态与要求都没有（还没记着什么、又不由主模型写）也要在回复落定后去记一次。
            if (!text) { if (varDue && !byMain) thoughtAsk = { binding: clone(snapshot.binding), floor: snapshot.messages.length + (type === 'swipe' ? 0 : 1), names, generation: ticket, thought: false, impressions: false, notes: [], variables: false, variablesByYimu: true }; return; }
            if (!host.offerHeart(text)) return;
            const remembered = [...carried.ids, ...recalled.ids];
            if (remembered.length) rememberRecall(snapshot.binding, remembered.map(value => ({ id: value })));
            if (ask || askImpressions || askedVariables || varDue) {
                const floor = (due || dueImpressions)?.floor ?? snapshot.messages.length + (type === 'swipe' ? 0 : 1);
                thoughtAsk = { binding: clone(snapshot.binding), floor, names, generation: ticket, thought: Boolean(ask), impressions: Boolean(askImpressions), notes: notes.map(item => item.id), variables: askedVariables, variablesByYimu: varDue && !byMain };
                if (ask || askImpressions || askedVariables) host.veilHeart?.([ask ? HEART_TAG : '', askImpressions ? IMPRESSION_TAG : '', askedVariables ? VARIABLE_TAG : ''].filter(Boolean));
            }
        } catch (error) { console.warn('[忆幕] 心迹这一轮未带入：', error?.message || error); }
    }

    async function event(name, args = []) {
        if (disposed) return;
        try { host.growthLore?.event(name, args); } catch { host.growthLore?.clear(); }
        if (name === 'GENERATION_STARTED') {
            if (args[2]) return;
            generation++; generating = true; prepared = null; growthReply = null; offered = false; state.lastUsed = null; state.lastSkip = null; host.clear();
            settleIdle = 0; pollSettle(generation);
            generationRefresh = refresh({ quiet: true, auto: false, probe: false });
            return;
        }
        if (name === 'GENERATION_STOPPED' || name === 'GENERATION_ENDED' || name === 'GENERATION_SETTLED') {
            if (name === 'GENERATION_SETTLED' && !generating) return;
            settled(name === 'GENERATION_STOPPED');
            return;
        }
        if (name === 'MESSAGE_RECEIVED' && growthReply && args[0] === growthReply.end) growthReply.received = true;
        if (name === 'GENERATE_AFTER_DATA') {
            if (args[1] || Array.isArray(args[0]?.prompt)) return; // ST also emits this intermediate event for chat completion.
            // Text/instruct payloads do not expose a reliable message boundary. Keep them untouched.
            // 文本/指令补全无可靠消息边界，不做原文替换，也不主张保底投递（文本模式对注入槽的
            // 取用与 chat-completion 不同，不过度声明）。保持原回退语义。
            if (prepared) { prepared = null; host.clear(); state.lastSkip = { stage: 'boundary', reason: 'text-completion-boundary-unavailable', at: ++skipSeq }; state.status = '当前请求不支持安全原文替换，本轮保留 ST 原上下文。'; emit(); }
            return;
        }
        if (name === 'CHAT_COMPLETION_SETTINGS_READY') {
            if (!prepared || !isCurrent(prepared.binding)) return;
            const pending = prepared;
            const isCurrentRequest = () => !disposed && pending === prepared && pending.generation === generation && isCurrent(pending.binding)
                && !localStops.has(bindingKey(pending.binding)) && state.document?.enabled && state.document.revision === pending.revision
                && state.document.epoch === pending.epoch && state.defaults?.revision === pending.defaultsRevision && state.sourceAvailable;
            if (pending.foreignIds?.length) {
                // The current browser cannot observe edits in ancestor files.
                // Recheck them at the final request boundary; a slow/unavailable
                // source keeps the ordinary ST request, never blocks chatting.
                let timer;
                const verified = await Promise.race([api.read(pending.binding).catch(() => null),
                    new Promise(resolve => { timer = setTimeout(() => resolve(null), 500); })]);
                clearTimeout(timer);
                if (!isCurrentRequest() || !verified?.sourceAvailable || verified.document.revision !== pending.revision
                    || verified.defaults.revision !== pending.defaultsRevision || pending.foreignIds.some(id =>
                        verified.document.entries.find(entry => entry.id === id)?.originVerified !== true)) {
                    if (pending === prepared) { prepared = null; host.clear(); state.lastSkip = { stage: 'verify', reason: 'origin-reverify-failed', at: ++skipSeq }; emit(); } return;
                }
            }
            const growth = pending.growth ? await pending.growth() : null;
            const result = await host.applyPrepared(args[0], pending.session, { isCurrent: isCurrentRequest, growth });
            if (!isCurrentRequest()) {
                // 准备好之后状态又变了（文档修订、来源核对、停用…）：本轮不改写。同一轮内如实记下原因。
                if (!disposed && pending === prepared && pending.generation === generation && isCurrent(pending.binding)) { state.lastSkip = { stage: 'apply', reason: 'source-or-route-changed', at: ++skipSeq, offered }; emit(); }
                return;
            }
            if (result.applied) {
                state.lastUsed = { entries: clone(result.entries), tokens: result.tokens, estimated: true, status: 'prepared', semantic: pending.semantic === true, ...(pending.semanticNote ? { semanticNote: pending.semanticNote } : {}), rerank: pending.rerank === true, ...(pending.rerankNote ? { rerankNote: pending.rerankNote } : {}), scores: Object.fromEntries(result.entries.filter(entry => pending.scores?.[entry.id]).map(entry => [entry.id, pending.scores[entry.id]])),
                    sourceReplacement: result.removedFloors.length > 0, removedFloors: result.removedFloors, recentFloors: result.recentFloors,
                    requestTokens: result.requestTokens, contextTokens: result.contextTokens, responseTokens: result.responseTokens };
                state.lastSkip = null;
                // 这一轮真正带进去的记忆都算「被想起」，从现在起重新计暖。
                rememberRecall(pending.binding, result.entries);
                if (result.growthIds) growthReply = { binding: pending.binding, generation, ids: result.growthIds, end: growth.end };
                prepared = null; offered = false; emit();
            } else {
                // 诊断：未能做原文替换/隐藏旧楼。但若已成功写入保底注入槽（offered），这段记忆
                // 已在装配前烘焙进本轮 payload，仍送达模型——此时为「保底注入、未隐藏旧楼」，
                // 而非完全回退。记录 offered 供「记忆调阅」如实说明。
                state.lastSkip = { stage: 'apply', reason: result.reason || 'unknown', at: ++skipSeq, offered };
                emit();
            }
            return;
        }
        if (name === 'CHAT_RENAMED' && state.snapshot) {
            const info = args[0], current = state.snapshot.binding;
            // ST may finish loading the NEW name before emitting CHAT_RENAMED.
            if (info && [info.oldFileName, info.newFileName].includes(current.file) && !info.groupId && (info.avatarId === current.avatar || info.avatarId === undefined)) {
                const old = { ...current, file: info.oldFileName }, next = { ...current, file: info.newFileName };
                try { await api.rename(old, next); }
                catch (error) { if (isCurrent(current)) { state.error = error.message; emit(); } }
            }
        }
        if (name === 'MESSAGE_DELETED' || name === 'MESSAGE_SWIPE_DELETED') deletedFloors = true;
        if (name.startsWith('CHAT_') || name.startsWith('MESSAGE_')) {
            if (name === 'CHAT_CHANGED' || name === 'CHAT_LOADED' || name === 'CHAT_DELETED') {
                generation++; host.clear(); prepared = null; growthReply = null;
                // Re-entering a chat retries a failed automatic round and announces it.
                catchUp = true; failedJobs.clear(); saveWaits = 0; clearTimeout(saveTimer); saveTimer = null;
            }
            clearTimeout(refreshTimer);
            refreshTimer = setTimeout(() => { refreshTimer = null; refresh({ quiet: true, auto: !generating }); }, 80);
        }
    }

    return {
        get state() { return snapshotState(); }, refresh, action, start, startStage, intercept, event,
        destroy() { disposed = true; letterJob?.abort(); sequence++; generation++; clearTimeout(vectorTimer); vectorJob?.abort(); stopVectorWatch(); vectorIndex?.flush(); clearTimeout(refreshTimer); clearTimeout(settleTimer); clearTimeout(saveTimer); for (const job of jobs.values()) job.abort(); companionActions.destroy(); backupActions.destroy(); host.clear(); },
        async settled() { await refreshing; },
    };
}
