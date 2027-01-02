import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createYimuCompanionBridge } from '../qianmu-yimu-companion.js';
import { createCompanionActions } from '../yimu/companion-runtime.mjs';
import { createDocument, createDefaults, fingerprintMessages } from '../yimu/contract.mjs';
import { growthAsk, growthContext } from '../yimu/growth-core.mjs';
import { splitPastimeReply, pastimeCustomCard, pastimeCardFromJson, pastimeFinalNote } from '../features/creative/qianmu-creative-pastime.js';
import { parseDirectorFinal, paintModelLog, renderDirectorLive, directorPreviewPlan, directorQualitySummary, modelFailureText, renderModelDiagnostics } from '../features/director/qianmu-director-live.js';
import { callExternalModel } from '../features/model/qianmu-model-external.js';
import { callHostChatModel } from '../features/model/qianmu-model-host.js';
import { CREATIVE_SYSTEM_PROMPT, CREATIVE_BLUEPRINT, CREATIVE_GUIDES, CREATIVE_DETAIL_COUNTS, creativeSectionGuidance } from '../features/creative/qianmu-creative-prompts.js';
import { effectiveGuides } from '../features/creative/qianmu-prompt-card.js';
import { createCreativeSchema, normalizeCreativeSections, validateCreativePlan, pruneInvalidCreativeItems, projectCreativeContinuity } from '../features/creative/qianmu-creative-contract.js';
import { selectCreativeOptions, upgradeCreativeDefaults, upgradeCreativeBlueprint, recentInterludeHint } from '../features/creative/qianmu-creative-runtime.js';
import { hashText, isPlainObject, mergeDefaults, uniqueClean, sanitizeEventStage, advanceEventStage } from '../qianmu-storyboard-utils.js';
import { captureCurrentChatSource } from '../qianmu-current-chat-source.js';
import { createDirectorLeaveGuard } from '../features/director/qianmu-director-leave-guard.js';
import { captureDirectorSaveSnapshot } from '../features/director/qianmu-director-save-confirmation.js';
import { directorHostFixture } from './helpers/director-host-fixture.mjs';
import { createDirectorNavigation } from '../features/director/qianmu-director-navigation.js';
import * as ledger from '../features/director/qianmu-director-ledger.js';
import * as intent from '../features/director/qianmu-director-intent.js';
import * as longline from '../features/director/qianmu-director-longline.js';
import { scheduleBeat } from '../features/director/qianmu-director-beat.js';

const entry = await fs.readFile(new URL('../index.js', import.meta.url), 'utf8');
function between(start, end) {
  const a = entry.indexOf(start), b = entry.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source extraction: ${start}`);
  return entry.slice(a, b);
}
const promptSource = between('function directorHistorySelection(', '\nfunction validateApiSettings(');
const normalizeSource = between('function normalizePlan(', '// directorItemText -');
const qualitySource = between('function directorDedupePlan(', 'function makeStreamLogUpdater(');
const generationSource = between('function makeStreamLogUpdater(', '// MIGRATED to qianmu-storyboard-utils.js (commit 19)');
const geoSource = between('const FACTION_TRENDS =', '\nlet directorInjectionShown');
const plain = value => JSON.parse(JSON.stringify(value));
const BASIC = Object.freeze({ parallelSceneEnabled: false, interludeEnabled: false });

test('actual director host route uses Qianmu limits and never falls back to ambient generateRaw hooks', async () => {
  const source = between('async function callSillyTavernModel(', '// 字符串感知')
    .replace(/await import\('\.\/features\/model\/qianmu-model-host\.js(?:\?[^']*)?'\)/, 'hostModule');
  let available = true, sent, rawCalls = 0;
  const c = { settings: { maxOutputTokens: 6200, temperature: 0.4 }, ctx: () => ({}),
    hostModule: { hostChatModelAvailable: () => available, callHostChatModel: async options => { sent = options; return { text: 'complete' }; } },
    getGenerateRaw: () => async () => { rawCalls++; return 'legacy'; } };
  vm.createContext(c); vm.runInContext(source, c);
  await c.callSillyTavernModel('selected', 'rules', null, { directorRequest: true });
  assert.equal(sent.maxTokens, 6200); assert.equal(sent.temperature, 0.4);
  assert.deepEqual(plain(sent.messages), [{ role: 'system', content: 'rules' }, { role: 'user', content: 'selected' }]);
  await c.callSillyTavernModel('selected', 'rules', null, { directorRequest: true, max_tokens: 1400, temperature: 0 });
  assert.equal(sent.maxTokens, 1400); assert.equal(sent.temperature, 0);
  available = false;
  for (const delta of [null, () => {}]) {
    await assert.rejects(c.callSillyTavernModel('selected', 'rules', delta, { directorRequest: true }), /不支持千幕独立取材请求/);
  }
  assert.equal(rawCalls, 0);
  assert.equal(await c.callSillyTavernModel('unrelated feature'), 'legacy');
  assert.equal(rawCalls, 1);
});

function fullPlan(options = {}) {
  const plan = {
    story_status: { title: '街角', cycle: '周三傍晚', directions: [{ horizon: 'near', title: '旧账回响', content: '账单核对逐渐改变街坊间的赊欠规则。' }, { horizon: 'far', title: '另一处收信人', content: '不同收信人的经历让跨城联络成为新的主线。' }] },
    quests: Array.from({ length: 5 }, (_, i) => ({ title: `来信${i}`, subject: '伙计', description: `第${i}份信送到了街口，伙计正在寻找收信者。` })),
    chain_reactions: Array.from({ length: 3 }, (_, i) => ({ spark: `第${i}条路临时改道。`, chain: `伙计将第${i}车货改送后巷 → 掌柜通知收货人延迟 → 邻街工坊调整当日排班` })),
    affairs: [
      { owner: ['阿岚'], title: '核对旧账单', step: '阿岚把账单拿到灯下核对，尚未动笔。' },
      { owner: ['邻居'], title: '查看送货的路', step: '邻居沿着后巷检查了送货的路。' },
      { owner: ['邻居', '铺主'], title: '一张没提起的欠条', step: '两人都先谈了眼前的天气。' },
    ],
    limitations: [],
  };
  if (options.parallelSceneEnabled !== false) plan.parallel_scene = { title: '如果赶上早班车', content: 'PARALLEL_ONLY_CONTENT：车门没有在面前关上，旧友从空座旁抬起头。' };
  if (options.interludeEnabled !== false) plan.interlude = { type: 'phone', title: '早班群', owner: '阿岚', conversation_kind: 'group', messages: Array.from({ length: CREATIVE_DETAIL_COUNTS.phoneMessages.min }, (_, i) => ({ sender: i % 2 ? '阿岚' : '老周', content: `INTERLUDE_ONLY_CONTENT：第${i}条钥匙交接消息。`, time: `08:${String(i).padStart(2, '0')}` })) };
  return plan;
}

function fixture({ settings: overrides = {}, responses = [], memoryResult = {}, worldText = 'WORLD_SOURCE：旧码头仍在维修，有手机。', random = () => 2.5 / 7 } = {}) {
  let saveCount = 0, injectCount = 0, selectionCount = 0, randomCount = 0, id = 0;
  let memoryText = memoryResult.text ?? 'MEMORY_SOURCE：旧码头的欠款尚未结清。';
  const requests = [], toasts = [];
  const store = { blueprint: 'CUSTOM_BLUEPRINT：保留缓慢的日常节奏。', plan: { original: true }, history: [] };
  const context = { name1: '访客', chatId: 'chat-one', characterId: 0, characters: [{ chat: 'chat-one', avatar: 'fixture.png' }],
    chatMetadata: { story_director_liminale: store }, extensionSettings: {}, getRequestHeaders: () => ({}), saveMetadata: async () => {}, chat: [
    { name: '阿岚', is_user: false, mes: 'HISTORY_SOURCE：阿岚拿起手机，读到了老周的短信。' },
    { name: '访客', is_user: true, mes: 'USER_SOURCE：我询问那份旧账。' },
  ] };
  const settings = { enabled: true, providerMode: 'external', streamEnabled: false, systemPrompt: CREATIVE_SYSTEM_PROMPT,
    outputSchemaText: createCreativeSchema(), contextBudget: 100000, maxOutputTokens: 6000,
    contextOptions: { contextDepth: 5, includeChatHistory: true }, logHistory: [], ...overrides };
  const c = {
    directorLongLineEvery: () => 0, generateDirectorLongLine: async () => {}, directorLongLineRun: null, 
    settings, DEFAULT_SYSTEM_PROMPT: CREATIVE_SYSTEM_PROMPT, DEFAULT_BLUEPRINT: CREATIVE_BLUEPRINT, JSON_SCHEMA_TEXT: createCreativeSchema(),
    contextScanCache: { presetScannedAt: 1, worldScannedAt: 1, worldBooks: {} },
    ctx: () => context, getChatStore: () => store, getChatKey: () => 'chat-one',
    getCharacterName: () => '阿岚', getPersonaName: () => '访客', getCharacterDescription: () => '人物资料', getPersonaDescription: () => '',
    getSelectedWorldBookNames: () => [], getSelectedPresetNames: () => [], cleanContextText: String, resolveMacro: async value => value,
    refreshPresets: async () => assert.fail('cached presets should not refresh'), refreshWorldBooks: async () => assert.fail('cached world books should not refresh'),
    buildWorldContextText: async () => worldText,
    buildPresetContextText: async () => 'PRESET_SOURCE：短句与含蓄对话。',
    yimuCompanionBridge: { consumeStory: async () => (memoryText ? { active: true, text: memoryText, consumedSliceIds: [] } : { active: false, text: '', consumedSliceIds: [] }) },
    htmlEscape: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]),
    estimateTokens: value => Math.ceil(String(value).length / 4), hashText, isPlainObject, mergeDefaults, uniqueClean,
    creativeSectionGuidance, effectiveGuides, createCreativeSchema, normalizeCreativeSections, validateCreativePlan, pruneInvalidCreativeItems, projectCreativeContinuity, recentInterludeHint,
    selectCreativeOptions: (value, options) => { selectionCount++; return selectCreativeOptions(value, { ...options, random: () => { randomCount++; return random(); } }); },
    ...ledger, ...intent, ...longline,
    busy: false, cancelRequested: false, abortController: null, directorRun: null, directorLiveLog: null, activeTab: 'dashboard', MODAL_ID: 'panel',
    directorLeaveGuard: null, directorHostState: directorHostFixture().state, directorAutoRefresh: null, directorNavigation: null, createDirectorNavigation,
    directorUnconfirmedSaves: new WeakMap(), captureCurrentChatSource, createDirectorLeaveGuard, captureDirectorSaveSnapshot,
    confirmDirectorSave: async (_snapshot, { guard }) => { await guard(); return { status: 'confirmed' }; },
    document: { getElementById: () => null, addEventListener() {}, removeEventListener() {} }, AbortController, Date, console, clone: structuredClone,
    validateApiSettings: () => true, toast: (...args) => { toasts.push(args); }, apiToast: () => {}, uid: prefix => `${prefix}-${++id}`,
    featureRuntime: { load: async () => assert.fail('ordinary director requests must not load image admission') },
    resolveImageAccountNamespace: async () => 'st-user:one',
    storyboardState: () => ({ enabled: false, automation: { autoGenerate: true }, directorBridge: { worldSideShotsEnabled: true, worldAutoGenerate: true } }),
    renderBusyState: () => {}, renderModal: () => {}, renderFloatButton: () => {}, rerenderIfOpen: () => {},
    pushLog: log => { settings.logHistory.push(log); return log; }, saveSettings: () => {},
    saveMetadata: async () => { saveCount++; }, applyDirectorInjection: async () => { injectCount++; }, injectSelection: new Map(),
    resetCreativeSocialState: () => {}, clearDirectorInjection: () => {},
    storyboardQueueNewWorldPlan: async () => assert.fail('disabled storyboard must not receive director work'), parseDirectorFinal, splitPastimeReply, pastimeCustomCard, pastimeCardFromJson, pastimeFinalNote, paintModelLog, renderDirectorLive, directorPreviewPlan, directorQualitySummary,
    FACTION_RELATION_KINDS: ['冲突', '同盟', '张力', '中立', '依附'], sanitizeEventStage, advanceEventStage,
    callExternalApi: async (messages, onDelta, config, controller) => {
      const request = { messages, onDelta, config, controller }; requests.push(request);
      const next = responses[requests.length - 1];
      if (next === undefined) throw new Error('unexpected offline model request');
      const raw = typeof next === 'function' ? await next({ request, context, store, settings }) : next;
      config?.onResponse?.({ text: raw, reasoning: '', finishReason: 'stop', complete: true });
      return raw;
    },
  };
  c.callSillyTavernModel = async (userPrompt, systemPrompt, onDelta, config) => c.callExternalApi(
    [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }], onDelta, config, config?.controller);
  vm.createContext(c);
  vm.runInContext([promptSource, normalizeSource, qualitySource, geoSource, generationSource].join('\n'), c);
  return { c, store, context, settings, requests, toasts, get selectionCount() { return selectionCount; }, get randomCount() { return randomCount; }, get saves() { return saveCount; }, get injects() { return injectCount; },
    changeMemory() { memoryText = 'CHANGED_MEMORY'; } };
}

test('director remains independent of image admission when storyboard is off despite retained automatic preferences', async () => {
  const e = fixture({ settings: BASIC, responses: [JSON.stringify(fullPlan(BASIC))] });
  await e.c.generateDirectorPlan();
  assert.equal(e.requests.length, 1); assert.equal(e.saves, 1); assert.equal(e.injects, 1);
  assert.equal(e.settings.logHistory[0].kind, 'director'); assert.equal(e.settings.logHistory[0].status, 'success');
});

test('account verification failures belong to director diagnostics, never claim an image was submitted', async () => {
  for (const afterRequest of [false, true]) {
    const e = fixture({ settings: BASIC, responses: [JSON.stringify(fullPlan(BASIC))] });
    e.c.resolveImageAccountNamespace = async () => {
      if (!afterRequest || e.requests.length) throw new Error('暂未确认当前 ST 账户，未提交生图，请稍后重试');
      return 'st-user:one';
    };
    await e.c.generateDirectorPlan();
    assert.equal(e.requests.length, afterRequest ? 1 : 0);
    assert.equal(e.saves, 0); assert.equal(e.injects, 0); assert.equal(e.store.plan.original, true);
    const log = e.settings.logHistory[0];
    assert.equal(log.kind, 'director'); assert.equal(log.status, 'error');
    assert.match(log.error, /推演/); assert.doesNotMatch(log.error, /生图/);
    if (afterRequest) assert.equal(log.response, JSON.stringify(fullPlan(BASIC)));
  }
});

test('host prompt inventory does not affect the director source fingerprint, while connection parameters still do', () => {
  const e = fixture({ settings: { providerMode: 'sillytavern' } });
  e.context.mainApi = 'openai'; e.context.getChatCompletionModel = () => 'gemini-fixture';
  e.context.chatCompletionSettings = { temperature: 0.7, prompts: { toJSON() { assert.fail('unselected host inventory must not be serialized'); } }, prompt_order: [] };
  const first = e.c.directorSourceFingerprint();
  e.context.chatCompletionSettings.prompts = [{ content: 'unselected'.repeat(100000) }];
  e.context.chatCompletionSettings.prompt_order = [{ character_id: 100001, order: [] }];
  assert.equal(e.c.directorSourceFingerprint(), first);
  e.context.chatCompletionSettings.temperature = 0.8;
  assert.notEqual(e.c.directorSourceFingerprint(), first);
});

test('group role boundaries use actual character members, never the group display name', async () => {
  const e = fixture({ settings: BASIC });
  Object.assign(e.context, { groupId: 'g', groups: [{ id: 'g', name: '街坊', members: ['a.png', 'b.png'] }],
    characters: [{ avatar: 'a.png', name: '阿岚' }, { avatar: 'b.png', name: '老周' }] });
  let run = {}; await e.c.buildPrompt(run);
  assert.deepEqual([...run.creativeOptions.characterNames], ['阿岚', '老周']);
  e.context.groups = []; run = {}; await e.c.buildPrompt(run);
  assert.deepEqual([...run.creativeOptions.characterNames], []);
});

test('source guards serialize selected entries only, while selected content and toggles remain guarded', () => {
  const e = fixture(), c = e.c;
  c.getContextItemId = item => item.id;
  c.getSelectedPresetNames = () => ['P']; c.getSelectedWorldBookNames = () => ['W'];
  e.settings.selectedPresetItems = { P: { on: true, off: false } };
  e.settings.selectedWorldBookItemsByChat = { 'chat-one': { W: { on: true, off: false } } };
  const forbidden = { id: 'off', toJSON() { assert.fail('unselected source content must not be serialized'); } };
  c.contextScanCache.presets = { P: [{ id: 'on', content: 'selected preset' }, forbidden] };
  c.contextScanCache.worldBooks = { W: [{ id: 'on', content: 'selected world' }, forbidden] };
  const first = c.directorSourceFingerprint();
  c.contextScanCache.presets.P[1] = { id: 'off', content: 'unselected'.repeat(100000) };
  c.contextScanCache.worldBooks.W[1] = { id: 'off', content: 'unselected'.repeat(100000) };
  assert.equal(c.directorSourceFingerprint(), first);
  c.contextScanCache.presets.P[0].content += ' changed';
  assert.notEqual(c.directorSourceFingerprint(), first);
  c.contextScanCache.presets.P[0].content = 'selected preset';
  c.contextScanCache.worldBooks.W[0].content += ' changed';
  assert.notEqual(c.directorSourceFingerprint(), first);
  c.contextScanCache.worldBooks.W[0].content = 'selected world';
  e.settings.selectedPresetItems.P.off = true;
  assert.notEqual(c.directorSourceFingerprint(), first);
});

test('actual buildPrompt binds sources, custom blueprint and one fixed interlude choice per run', async () => {
  const e = fixture({ settings: { outputSchemaText: 'CUSTOM_SCHEMA：字段附带私人阅读偏好。' } });
  e.store.plan = fullPlan(); e.store.plan.world_chatter = [{ text: 'CHATTER_ONLY_CONTENT' }]; e.store.plan.director_comment = ['COMMENT_ONLY_CONTENT'];
  const run = {}, prompt = await e.c.buildPrompt(run);
  for (const marker of ['WORLD_SOURCE', 'PRESET_SOURCE', 'MEMORY_SOURCE', 'HISTORY_SOURCE', 'USER_SOURCE', 'CUSTOM_BLUEPRINT', 'CUSTOM_SCHEMA']) assert.ok(prompt.includes(marker), marker);
  for (const marker of ['PARALLEL_ONLY_CONTENT', 'CHATTER_ONLY_CONTENT', 'COMMENT_ONLY_CONTENT']) assert.ok(!prompt.includes(marker), marker);
  assert.ok(!JSON.stringify(projectCreativeContinuity(e.store.plan)).includes('INTERLUDE_ONLY_CONTENT'));
  assert.match(prompt, /上轮趣味防重复参照[\s\S]*不是事实来源[\s\S]*INTERLUDE_ONLY_CONTENT/);
  assert.doesNotMatch(prompt, /第1条钥匙交接消息/, 'only the bounded first excerpt is sent, never the full old chat');
  assert.equal(e.selectionCount, 1);
  assert.equal(run.creativeOptions.interludeType, 'phone');
  assert.equal(run.creativeOptions.parallelSceneEnabled, true);
  assert.equal(run.sourceFingerprint, e.c.directorSourceFingerprint());
  assert.equal(run.memoryStatus.status, 'ready');
  assert.match(prompt, /candidate_reference/);
  assert.match(prompt, /仍为候选参考/);
  assert.ok(prompt.includes('"type": "phone"'));
  assert.ok(prompt.includes(CREATIVE_GUIDES.phone), 'the complete current phone viewpoint and naming guidance reaches the actual request');
});

test('same-floor rerolls discard the previous candidate branch and synthetic director injection', async () => {
  const e = fixture({ settings: { ...BASIC, geopoliticsEnabled: true } });
  e.store.plan = fullPlan(); e.store.lastPlanIdx = e.context.chat.length - 1;
  e.store.factions = [{ id: 'old-faction', name: 'OLD_CANDIDATE_CRAFT_GUILD', standing: 'OLD_CANDIDATE_VICTIM_OCCUPATION', clues: ['OLD_CANDIDATE_PIGMENT_CLUE'] }];
  e.store.factionRelations = [{ a: 'old-faction', b: 'old-other', note: 'OLD_CANDIDATE_PERSONAL_CONNECTION' }];
  e.store.worldEvents = [{ id: 'old-event', title: 'OLD_CANDIDATE_CASE', essence: 'OLD_CANDIDATE_MOTIVE', stage: '蔓延' }];
  e.store.history = [{ plan: { npc_updates: [{ name: 'OLD_HISTORY_NPC' }] } }];
  e.settings.logHistory = [{ status: 'error', response: 'OLD_FAILED_NPC' }];
  e.context.chat.push({ name: 'System', is_system: true, mes: 'OLD_DIRECTOR_DIGEST', extra: { qianmu_injected: true } });
  // Keep the stored floor aligned with the expanded chat fixture.
  e.store.lastPlanIdx = e.context.chat.length - 1;
  const preserved = JSON.stringify(e.store);
  const run = {}, prompt = await e.c.buildPrompt(run);
  assert.equal(run.sameFloorReroll, true);
  assert.match(prompt, /同楼层独立重推演/);
  assert.doesNotMatch(prompt, /上次推演参考/);
  assert.doesNotMatch(prompt, /OLD_DIRECTOR_DIGEST|OLD_CANDIDATE_|OLD_HISTORY_NPC|OLD_FAILED_NPC/);
  assert.equal(JSON.stringify(e.store), preserved, 'request isolation must not clear any history, candidate or world archive');
  assert.match(prompt, /WORLD_SOURCE|MEMORY_SOURCE|HISTORY_SOURCE/);
});

test('new-floor prompts retain ordinary continuity for the prior candidate plan', async () => {
  const e = fixture({ settings: { ...BASIC, geopoliticsEnabled: true } });
  e.store.plan = fullPlan(); e.store.planAtLen = 1;
  // The automatic scheduler advances its counting marker before generation.
  // That marker is not the floor on which the saved plan was produced.
  e.store.lastPlanIdx = e.context.chat.length - 1;
  e.store.factions = [{ id: 'existing', name: 'OLDER_WORLD_CONTINUITY' }];
  const prompt = await e.c.buildPrompt({});
  assert.match(prompt, /上次推演参考/);
  assert.match(prompt, /OLDER_WORLD_CONTINUITY/);
  assert.doesNotMatch(prompt, /同楼层独立重推演/);
});

test('saved plan floor wins over a reset automatic counter and missing floor is not coerced to zero', async () => {
  const e = fixture({ settings: BASIC });
  e.store.plan = fullPlan(); e.store.planAtLen = e.context.chat.length; e.store.lastPlanIdx = -1;
  assert.equal(e.c.directorSameFloorReroll(), true);
  e.context.chat.length = 1; delete e.store.planAtLen; e.store.lastPlanIdx = null;
  assert.equal(e.c.directorSameFloorReroll(), false);
  e.store.lastPlanIdx = 0;
  assert.equal(e.c.directorSameFloorReroll(), true, 'legacy plans with a real floor still isolate candidates');
});

test('clearing the visible plan or rewinding prose does not feed its world candidates back into generation', async () => {
  for (const clearPlan of [false, true]) {
    const e = fixture({ settings: { ...BASIC, geopoliticsEnabled: true } });
    e.store.planAtLen = e.context.chat.length; e.store.lastPlanIdx = 0;
    e.store.factions = [{ name: 'OLD_CANDIDATE_CLEAR_OR_REWIND' }];
    if (clearPlan) e.store.plan = null;
    else e.context.chat.pop();
    const before = JSON.stringify(e.store), run = {};
    if (!clearPlan) {
      await assert.rejects(e.c.buildPrompt(run), { code: 'WORLD_NODE_MISMATCH' });
      assert.equal(JSON.stringify(e.store), before);
      e.settings.geopoliticsEnabled = false; // Ordinary rerolls remain available without world advancement.
    }
    const prompt = await e.c.buildPrompt(run);
    assert.equal(run.sameFloorReroll, true);
    assert.doesNotMatch(prompt, /OLD_CANDIDATE_CLEAR_OR_REWIND/);
    assert.equal(JSON.stringify(e.store), before);
  }
  const legacy = fixture({ settings: { ...BASIC, geopoliticsEnabled: true } });
  legacy.store.plan = null; legacy.store.planAtLen = 0; legacy.store.lastPlanIdx = legacy.context.chat.length - 1;
  legacy.store.worldEvents = [{ title: 'OLD_CANDIDATE_LEGACY_CLEAR' }];
  const before = JSON.stringify(legacy.store), run = {};
  assert.doesNotMatch(await legacy.c.buildPrompt(run), /OLD_CANDIDATE_LEGACY_CLEAR/);
  assert.equal(run.sameFloorReroll, true);
  assert.equal(JSON.stringify(legacy.store), before);
});

test('both transports receive an isolated same-floor request while archived and failed candidates are retained', async () => {
  for (const providerMode of ['external', 'sillytavern']) {
    const e = fixture({ settings: { ...BASIC, providerMode, geopoliticsEnabled: true }, responses: [() => { throw new Error('OFFLINE_TRANSPORT_STOP'); }] });
    e.store.plan = fullPlan(); e.store.planAtLen = e.context.chat.length;
    e.store.factions = [{ id: 'old', name: 'OLD_CANDIDATE_ROLE' }];
    e.store.worldEvents = [{ id: 'old', title: 'OLD_CANDIDATE_CAUSE' }];
    e.store.history = [{ plan: { npc_updates: [{ name: 'OLD_HISTORY_NPC' }] } }];
    e.settings.logHistory = [{ status: 'error', response: 'OLD_FAILED_NPC' }];
    const before = JSON.stringify(e.store);
    await e.c.generateDirectorPlan();
    assert.equal(e.requests.length, 1);
    const sent = JSON.stringify(e.requests[0].messages);
    assert.doesNotMatch(sent, /OLD_CANDIDATE_|OLD_HISTORY_NPC|OLD_FAILED_NPC|PARALLEL_ONLY_CONTENT|INTERLUDE_ONLY_CONTENT/);
    assert.match(sent, /同楼层独立重推演/);
    assert.equal(JSON.stringify(e.store), before);
    assert.equal(e.saves, 0); assert.equal(e.injects, 0);
  }
});

test('removing the temporary memory card preserves exact request memory and its diagnostics without a second archive', async () => {
  const memory = '【长期记忆】\n<script>not executable</script>\n【近期正文】\n' + '一段完整的旧经历'.repeat(1400);
  const e = fixture({ settings: BASIC, memoryResult: { text: memory },
    worldText: '【已保存的故事记忆】\nDECOY_NOT_MEMORY', responses: [JSON.stringify(fullPlan(BASIC))] });
  await e.c.generateDirectorPlan();
  const log = e.settings.logHistory[0], originalRequest = log.request;
  const request = JSON.parse(originalRequest)[1].content;
  assert.ok(request.includes('【已保存的故事记忆】\n' + memory));
  assert.equal(log.memory.status, 'ready');
  e.changeMemory();
  assert.equal(log.request, originalRequest, 'subsequent memory changes never rewrite a recorded request');
  assert.doesNotMatch(JSON.stringify(e.store), /not executable|memoryInspection|memory-v1/);
  assert.equal('memoryInspection' in log, false);
  assert.doesNotMatch(entry, /directorMemoryInspection|renderDirectorMemoryReview|bindDirectorMemoryReview|data-director-memory-review|run\.memoryInspection|memoryOffset/);
});

test('failed requests preserve the actual memory in logs without implying the saved plan used it', async () => {
  const e = fixture({ settings: BASIC, responses: [() => { throw new Error('fixture transport rejected'); }] });
  await e.c.generateDirectorPlan();
  const log = e.settings.logHistory[0];
  assert.equal(log.status, 'error'); assert.match(log.request, /MEMORY_SOURCE/);
  assert.equal(log.memory.status, 'ready');
  assert.equal(e.store.plan.original, true); assert.equal(e.saves, 0);
});

test('empty and partial memory retain actual request-time diagnostics after inspection UI removal', async () => {
  for (const [status, text] of [['none', ''], ['ready', 'ONLY_VALID_PART']]) {
    const e = fixture({ settings: BASIC, memoryResult: { status, text }, responses: [JSON.stringify(fullPlan(BASIC))] });
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0];
    assert.equal(log.memory.status, status);
    if (text) assert.ok(log.request.includes(text)); else assert.doesNotMatch(log.request, /MEMORY_SOURCE|ONLY_VALID_PART/);
  }
});

test('preflight failures do not fabricate a submitted memory request', async () => {
  const failed = fixture({ settings: { ...BASIC, contextBudget: 1 } });
  await failed.c.generateDirectorPlan();
  assert.equal(failed.requests.length, 0);
  assert.equal(failed.settings.logHistory[0].request, '');
  assert.equal(failed.settings.logHistory[0].memory, undefined);
});

test('a later API preflight failure preserves the original request log without carrying its memory to the failure', async () => {
  const e = fixture({ settings: BASIC, responses: [JSON.stringify(fullPlan(BASIC))] });
  await e.c.generateDirectorPlan();
  const original = e.settings.logHistory[0], request = original.request;
  e.c.validateApiSettings = () => false;
  await e.c.generateDirectorPlan();
  assert.equal(original.request, request); assert.equal(original.status, 'success');
  assert.equal(e.settings.logHistory[1].request, '');
  assert.equal(e.settings.logHistory[1].memory, undefined);
  assert.equal(e.requests.length, 1);
});

test('actual source budget failure is preflight only and never silently truncates inputs', async () => {
  const e = fixture({ settings: { contextBudget: 1 } });
  await e.c.generateDirectorPlan();
  assert.equal(e.requests.length, 0); assert.equal(e.selectionCount, 0);
  assert.equal(e.store.plan.original, true); assert.equal(e.saves, 0);
  assert.match(e.settings.logHistory[0].error, /超过当前上下文预算.*未裁切、未提交/);
});

test('full prompt budget includes creative system and output contract, not just selected sources', async () => {
  const e = fixture({ settings: { contextBudget: 500 } });
  await e.c.generateDirectorPlan();
  assert.equal(e.selectionCount, 1, 'source-only budget passed before full contract assembly');
  assert.equal(e.requests.length, 0); assert.equal(e.saves, 0);
  assert.match(e.settings.logHistory[0].error, /完整创作资料超过当前上下文预算/);
});

test('actual phone admission includes a narrative supporting character who is not a chat speaker', async () => {
  const plan = fullPlan(); plan.interlude.owner = '老周';
  const e = fixture({ responses: [JSON.stringify(plan)] });
  assert.ok(!e.context.chat.some(message => message.name === '老周'));
  await e.c.generateDirectorPlan();
  assert.equal(e.requests.length, 1); assert.equal(e.saves, 1);
  assert.equal(e.store.plan.interlude.owner, '老周');
});

test('phone worlds admit plausible new owners without requiring a literal prior name, while USER stays excluded', async () => {
  for (const owner of ['方先生', '新来的调度员', '访客']) {
    const plan = fullPlan(); plan.interlude.owner = owner;
    const e = fixture({ worldText: 'WORLD_SOURCE：当地用手机协调临时线路。', responses: [JSON.stringify(plan)] });
    await e.c.generateDirectorPlan();
    assert.equal(e.requests.length, 1);
    assert.equal(e.saves, owner === '访客' ? 0 : 1);
    if (owner === '访客') {
      assert.equal(e.store.plan.original, true);
      assert.ok(e.settings.logHistory[0].quality.issues.some(issue => issue.field === 'interlude'));
    } else assert.equal(e.store.plan.interlude.owner, owner);
  }
});

test('each provider makes one request only; incomplete output keeps original responses and per-run switches without repair', async () => {
  for (const providerMode of ['external', 'sillytavern']) {
    const first = fullPlan(); first.quests.pop();
    const e = fixture({ settings: { providerMode }, responses: [JSON.stringify(first), () => assert.fail('no automatic supplemental model call')] });
    await e.c.generateDirectorPlan();
    assert.equal(e.requests.length, 1); assert.equal(e.selectionCount, 1);
    assert.equal(e.store.plan.original, true); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    const log = e.settings.logHistory[0];
    assert.equal(log.response, JSON.stringify(first));
    assert.equal(log.repairResponse, undefined); assert.equal(log.repairError, undefined);
    assert.doesNotMatch(log.error, /未自动补写/);
    assert.deepEqual(plain(log.creativeOptions), { parallelSceneEnabled: true, interludeEnabled: true, interludeType: 'phone', phoneViewType: 'chat', phoneConversationKind: 'group', fourthWallForm: null, worldChatterEnabled: false, geopoliticsEnabled: false });
    assert.doesNotMatch(JSON.stringify(log.creativeOptions), /SOURCE|personaNames|phoneSourceText|characterNames/);
    assert.ok(log.quality.issues.some(issue => issue.field === 'quests' && issue.missing === 1));
    assert.equal(directorPreviewPlan(log).quests.length, 4);
    assert.equal(e.toasts.length, 1); assert.deepEqual(e.toasts[0], ['本次推演有内容缺失，详情见日志。', 'warning']);
    assert.equal(log.hasValidContent, true);
    assert.equal(modelFailureText(log), '缺失内容：预演缺 1 条');
  }
});

test('first-response gaps retain prior plan, history and injection selection without requesting completion', async () => {
  const incomplete = fullPlan(BASIC); incomplete.quests.pop();
  incomplete.limitations = [{ field: 'quests', missing: 1, reason: '明确的封闭设定不允许补充可接近的场景。' }];
  const e = fixture({ settings: BASIC, responses: [JSON.stringify(incomplete)] });
  e.store.history = [{ id: 'old-history', plan: { old: true } }];
  e.c.injectSelection.set('old-selection', 'keep');
  const old = e.store.plan;
  await e.c.generateDirectorPlan();
  assert.equal(e.requests.length, 1);
  assert.equal(e.store.plan, old);
  assert.equal(e.store.history[0].id, 'old-history');
  assert.equal(e.c.injectSelection.get('old-selection'), 'keep');
  assert.equal(e.saves, 0); assert.equal(e.injects, 0);
  const log = e.settings.logHistory[0];
  assert.equal(log.status, 'error');
  assert.doesNotMatch(log.error, /旧结果保留/);
  assert.ok(log.quality.issues.some(issue => issue.field === 'quests' && issue.missing === 1));
  assert.equal(log.limitations[0].missing, 1);
  assert.equal(log.response, JSON.stringify(incomplete));
});

test('expanded interlude quotas report shortfalls without another request, source replacement or automatic fill', async () => {
  for (const type of ['forum', 'phone']) for (const providerMode of ['external', 'sillytavern']) {
    const candidate = fullPlan(), count = type === 'forum' ? CREATIVE_DETAIL_COUNTS.forumPosts.min - 1 : CREATIVE_DETAIL_COUNTS.phoneMessages.min - 1;
    if (type === 'phone') candidate.interlude.messages = candidate.interlude.messages.slice(0, count);
    else candidate.interlude = { type: 'forum', title: '街口闲话', posts: Array.from({ length: count }, (_, i) => ({
      author: `街坊${i}`, handle: `lane_${i}`, content: `第${i}件互不相同的日常小事。`, time: `午后 ${i}`,
      replies: [{ author: '邻居', content: '等会儿路过来看看。' }],
    })) };
    const raw = JSON.stringify(candidate), e = fixture({ settings: { providerMode }, responses: [raw, () => assert.fail('short interlude must not cause a second request')] });
    if (type === 'forum') e.c.selectCreativeOptions = (value, options) => selectCreativeOptions(value, { ...options, random: () => .1 });
    const oldPlan = e.store.plan;
    e.store.history = [{ id: 'existing-history' }];
    e.c.injectSelection.set('existing-selection', 'keep');
    await e.c.generateDirectorPlan();
    assert.equal(e.requests.length, 1, `${providerMode}:${type}`);
    assert.equal(e.store.plan, oldPlan); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    assert.equal(e.store.history[0].id, 'existing-history');
    assert.equal(e.c.injectSelection.get('existing-selection'), 'keep');
    const log = e.settings.logHistory[0];
    assert.equal(log.status, 'error'); assert.equal(log.response, raw);
    assert.equal(log.repairResponse, undefined);
    assert.ok(log.quality.issues.some(issue => issue.field === 'interlude'));
    assert.ok(validateCreativePlan(candidate, { interludeType: type }).some(issue => issue.field === 'interlude' && issue.reason.includes(type === 'forum' ? '至少有 8 帖' : '至少有 12 条')));
    const preview = directorPreviewPlan(log).interlude;
    assert.equal(type === 'forum' ? preview.posts.length : preview.messages.length, count, 'received short card remains viewable without synthetic entries');
    assert.deepEqual(e.toasts[0], ['本次推演有内容缺失，详情见日志。', 'warning']);
  }
});

test('both transports preserve selected phone feeds, saving complete pages once and previewing short pages without repair', async () => {
  for (const view_type of ['moments', 'microblog']) for (const providerMode of ['external', 'sillytavern']) for (const count of [5, 6]) {
    const candidate = fullPlan();
    candidate.interlude = { type: 'phone', view_type, title: view_type === 'moments' ? '朋友圈' : '短博', owner: '新来的调度员',
      posts: Array.from({ length: count }, (_, i) => ({ author: `街坊${i}`, content: `第${i}件独立的日常小事。`, time: `午后 ${i}`,
        replies: i < 2 ? [{ author: '邻居', content: '等会儿路过看看。' }] : [] })) };
    const raw = JSON.stringify(candidate), e = fixture({ settings: { providerMode }, responses: [raw, () => assert.fail('a feed must not trigger a second request')] });
    let selected = 0;
    e.c.selectCreativeOptions = (value, options) => selectCreativeOptions(value, { ...options, random: () => { selected++; return (view_type === 'moments' ? 3.5 : 4.5) / 7; } });
    const previous = e.store.plan;
    await e.c.generateDirectorPlan();
    assert.equal(selected, 1); assert.equal(e.requests.length, 1);
    const log = e.settings.logHistory[0];
    assert.equal(log.response, raw); assert.equal(log.creativeOptions.phoneViewType, view_type); assert.equal(log.creativeOptions.phoneConversationKind, null); assert.equal(log.creativeOptions.fourthWallForm, null);
    assert.equal(log.repairResponse, undefined);
    if (count === 6) {
      assert.equal(log.status, 'success'); assert.equal(e.saves, 1); assert.equal(e.injects, 1);
      assert.equal(e.store.plan.interlude.posts.length, 6); assert.equal(e.store.plan.interlude.view_type, view_type);
    } else {
      assert.equal(log.status, 'error'); assert.equal(e.saves, 0); assert.equal(e.injects, 0); assert.equal(e.store.plan, previous);
      assert.equal(directorPreviewPlan(log).interlude.posts.length, 5);
      assert.equal(directorQualitySummary(log), '幕间拾趣缺 1 张');
      assert.deepEqual(e.toasts[0], ['本次推演有内容缺失，详情见日志。', 'warning']);
    }
  }
});

test('source changes during first request prevent adoption and do not launch another request', async () => {
  const incomplete = fullPlan(BASIC); incomplete.quests.pop();
  const e = fixture({ settings: BASIC, responses: [({ context }) => { context.chat[0].mes += ' NEW_SOURCE'; return JSON.stringify(incomplete); }] });
  await e.c.generateDirectorPlan();
  assert.equal(e.requests.length, 1);
  assert.equal(e.store.plan.original, true); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
  assert.match(e.settings.logHistory[0].error, /正文、记忆或创作设置已变化/);
});

test('cancelled, interrupted and malformed responses preserve received cards without supplementation, saving or injection', async () => {
  const first = fullPlan(BASIC);
  const partial = '{"story_status":' + JSON.stringify(first.story_status) + ',"quests":[' + JSON.stringify(first.quests[0]) + ',{"title":"unfinished';
  for (const providerMode of ['external', 'sillytavern']) for (const failure of ['cancelled', 'interrupted', 'invalid-json']) {
    const e = fixture({ settings: { ...BASIC, providerMode, streamEnabled: true }, responses: [({ request }) => {
      request.onDelta(partial);
      if (failure === 'invalid-json') return partial;
      const error = new Error(failure === 'cancelled' ? 'USER_CANCELLED' : 'MODEL_STREAM_INTERRUPTED: transport fixture');
      if (failure === 'cancelled') error.name = 'AbortError';
      else error.modelResponse = { text: partial, reasoning: '', finishReason: 'length', complete: false, interrupted: true };
      throw error;
    }] });
    await e.c.generateDirectorPlan();
    assert.equal(e.requests.length, 1, `${providerMode}:${failure}`);
    assert.equal(e.saves, 0); assert.equal(e.injects, 0); assert.equal(e.store.plan.original, true);
    const log = e.settings.logHistory[0];
    assert.equal(log.response, partial);
    assert.equal(log.status, failure === 'cancelled' ? 'cancelled' : 'error');
    assert.ok(log.quality.issues.some(issue => issue.field === 'quests' && issue.missing === 4));
    assert.equal(directorPreviewPlan(log).quests.length, 1);
    assert.equal(e.toasts.length, 1); assert.doesNotMatch(e.toasts[0][0], /未自动补写/);
    if (failure === 'interrupted') { assert.match(log.error, /transport fixture/); assert.equal(log.completion.finishReason, 'length'); }
    if (failure === 'invalid-json') { assert.match(log.error, /模型输出格式有误|未完整完成/); assert.equal(log.completion.interrupted, undefined, 'format error is not fabricated truncation'); }
  }
});

test('complete outputs save and inject once per provider, while background gaps still produce one concise notice', async () => {
  for (const providerMode of ['external', 'sillytavern']) {
    const complete = fixture({ settings: { ...BASIC, providerMode }, responses: [JSON.stringify(fullPlan(BASIC))] });
    await complete.c.generateDirectorPlan();
    assert.equal(complete.requests.length, 1); assert.equal(complete.saves, 1); assert.equal(complete.injects, 1);
    assert.equal(complete.settings.logHistory[0].status, 'success');
    assert.equal(complete.store.directorQuality.repaired, undefined);
    const partial = fullPlan(BASIC); partial.quests.pop();
    const background = fixture({ settings: { ...BASIC, providerMode }, responses: [JSON.stringify(partial)] });
    await background.c.generateDirectorPlan(false, true, { background: true });
    assert.equal(background.requests.length, 1); assert.equal(background.saves, 0); assert.equal(background.injects, 0);
    assert.equal(background.toasts.length, 1); assert.deepEqual(background.toasts[0], ['本次推演有内容缺失，详情见日志。', 'warning']);
  }
  assert.doesNotMatch(qualitySource, /repairDirectorPlanQuality|callExternalApi|callSillyTavernModel|mergeCreativeRepair/);
  assert.doesNotMatch(generationSource, /repairDirectorPlanQuality|repairResponse\s*=|repairError\s*=/);
});

test('actual external and ST transports keep every failure diagnostic in logs with one concise toast and no automatic retry', async () => {
  const partial = '{"quests":[' + JSON.stringify(fullPlan(BASIC).quests[0]) + ',{"title":"unfinished';
  const remote = JSON.stringify({ error: { message: 'requested model unavailable <fixture>', type: 'invalid_request_error', code: 'model_not_found', detail: 'full detail '.repeat(90) } });
  const frame = value => `data: ${JSON.stringify(value)}\n\n`;
  for (const providerMode of ['external', 'sillytavern']) for (const outcome of ['success', 'http-error', 'json-error', 'sse-error', 'truncated', 'network', 'broken-envelope', 'invalid-story', 'cancelled']) {
    const e = fixture({ settings: { ...BASIC, providerMode, streamEnabled: true } });
    const oldPlan = e.store.plan;
    e.store.history = [{ id: 'prior-history' }]; e.c.injectSelection.set('prior-selection', 'keep');
    const fetchFixture = async (_url, options) => {
      e.requests.push({ options });
      assert.equal(e.requests.length, 1, `${providerMode}:${outcome}: no retry`);
      if (outcome === 'network') throw new TypeError('network fixture disconnected');
      if (outcome === 'http-error') return new Response(remote, { status: 404, headers: { 'content-type': 'application/json' } });
      if (outcome === 'json-error') return new Response(remote, { headers: { 'content-type': 'application/json' } });
      if (outcome === 'broken-envelope') return new Response('{"choices":[', { headers: { 'content-type': 'application/json' } });
      if (outcome === 'sse-error') return new Response(frame({ choices: [{ delta: { content: partial } }] }) + `data: ${remote}\n\n`);
      if (outcome === 'cancelled') return new Response(frame({ choices: [{ delta: { content: partial } }] }) + 'data: [DONE]\n\n');
      const text = outcome === 'invalid-story' ? '{"story_status":' : JSON.stringify(fullPlan(BASIC));
      return new Response(JSON.stringify({ choices: [{ message: { content: text, reasoning_content: 'separate provider reasoning' }, finish_reason: outcome === 'truncated' ? 'length' : 'stop' }] }), { headers: { 'content-type': 'application/json' } });
    };
    const wrapDelta = (delta, controller) => text => { delta?.(text); if (outcome === 'cancelled') controller.abort(); };
    e.c.callExternalApi = (messages, delta, config, controller) => callExternalModel(messages, wrapDelta(delta, controller),
      { ...config, apiUrl: 'https://offline.invalid', apiKey: 'OFFLINE_SECRET_DO_NOT_LOG', model: 'fixture' }, controller,
      { settings: e.settings, normalizeUrl: String, normalizeQianmuChatApiRoot: String, createQianmuChatCompletionResponseFormat: () => null }, fetchFixture);
    e.c.callSillyTavernModel = async (user, system, delta, config) => (await callHostChatModel({
      context: { mainApi: 'openai', chatCompletionSettings: { chat_completion_source: 'openai' }, getChatCompletionModel: () => 'fixture',
        getRequestHeaders: () => ({ 'X-CSRF-Token': 'OFFLINE_SECRET_DO_NOT_LOG' }),
        ChatCompletionService: { presetToGeneratePayload: async (settings, unused, overrides) => ({ ...settings, ...overrides }) } },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream: true,
      signal: config.controller.signal, guard: config.guard, onResponse: config.onResponse,
      onDelta: wrapDelta(delta, config.controller), fetchImpl: fetchFixture,
    })).text;
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0], label = `${providerMode}:${outcome}`;
    assert.equal(e.requests.length, 1, label); assert.equal(e.toasts.length, 1, label);
    assert.equal(e.c.busy, false, label); assert.equal(e.c.directorRun, null, label);
    assert.doesNotMatch(JSON.stringify(log), /OFFLINE_SECRET_DO_NOT_LOG/, label);
    if (outcome === 'success') {
      assert.equal(log.status, 'success', label); assert.equal(e.saves, 1); assert.equal(e.injects, 1);
      assert.equal(e.toasts[0][1], 'success'); assert.equal(modelFailureText(log), '');
      continue;
    }
    assert.equal(log.status, outcome === 'cancelled' ? 'cancelled' : 'error', label);
    const partialExpected = ['sse-error', 'truncated', 'cancelled'].includes(outcome);
    assert.equal(log.hasValidContent, partialExpected, label);
    assert.deepEqual(e.toasts[0], outcome === 'cancelled' ? ['已取消生成。', 'warning']
      : partialExpected ? ['本次推演有内容缺失，详情见日志。', 'warning'] : ['推演失败，请查看日志。', 'error'], label);
    assert.equal(e.store.plan, oldPlan, label); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    assert.equal(e.store.history[0].id, 'prior-history'); assert.equal(e.c.injectSelection.get('prior-selection'), 'keep');
    const failureText = modelFailureText(log);
    if (['http-error', 'json-error', 'sse-error'].includes(outcome)) {
      assert.equal(log.completion.rawTransport, remote, label);
      assert.match(failureText, /模型请求失败|模型服务返回错误/);
      assert.match(renderModelDiagnostics(log, { failure: true }), /requested model unavailable/);
      assert.doesNotMatch(failureText, /requested model unavailable|原始错误：/);
    }
    if (['sse-error', 'cancelled'].includes(outcome)) {
      assert.equal(log.response, partial, label); assert.equal(directorPreviewPlan(log).quests.length, 1);
    }
    if (outcome === 'truncated') {
      assert.equal(log.response, JSON.stringify(fullPlan(BASIC)));
      assert.equal(failureText, '回复被截断（length）。');
      assert.match(renderModelDiagnostics(log, { failure: true }), /模型达到输出长度上限/);
      assert.equal(directorPreviewPlan(log).quests.length, 5, 'even structurally complete output is not accepted after provider truncation');
    }
    if (outcome === 'network') assert.match(failureText, /network fixture disconnected/);
    if (outcome === 'broken-envelope') assert.equal(log.completion.rawTransport, '{"choices":[');
    if (outcome === 'invalid-story') { assert.equal(log.response, '{"story_status":'); assert.equal(failureText, '模型输出格式有误。'); assert.match(renderModelDiagnostics(log, { failure: true }), /JSON_PARSE_FAILED/); }
  }
});

test('actual normalization supports new readable cards and legacy fields without auto-validating bad interludes', () => {
  const e = fixture();
  const raw = { quests: [{ id: 'old', objective: '完整旧际遇情境', reward: '旧字段保留' }], character_dynamics: { name: '阿岚', next_action: '先核对旧信上的邮戳。' }, interlude: { type: 'wrong', title: '短卡', content: '台词仍在，不应被静默换型。' }, world_updates: [{ title: '旧回声', content: '旧资料不清除' }] };
  const result = e.c.normalizePlan(raw, { interludeType: 'phone' });
  assert.equal(result.quests[0].description, '完整旧际遇情境');
  assert.equal(result.quests[0].reward, '旧字段保留');
  assert.deepEqual(result.character_dynamics, raw.character_dynamics, 'a retired section is kept as received, not reshaped');
  assert.equal(result.world_updates[0].content, '旧资料不清除');
  assert.equal(result.interlude.type, 'wrong');
  assert.ok(e.c.directorQualityNeeds(result, null, e.store, { interludeType: 'phone' }).issues.some(issue => issue.field === 'interlude'));
});

test('old complete plans and received invalid tokens never turn an empty new run into a partial-success warning', async () => {
  for (const providerMode of ['external', 'sillytavern']) for (const raw of ['', '{}', '{"story_status":{"title":"only title"}}',
    '{"npc_updates":[{"name":"only a name"}]}', '{"parallel_scene":{"content":"disabled card prose"}}',
    '{"quests":[{"title":"unfinished']) {
    const truncated = raw.endsWith('unfinished');
    const e = fixture({ settings: { ...BASIC, providerMode }, responses: [() => {
      if (truncated) throw Object.assign(new Error('model length limit'), { code: 'MODEL_OUTPUT_INCOMPLETE',
        modelResponse: { text: raw, finishReason: 'length', complete: false, interrupted: true } });
      return raw;
    }] });
    const priorPlan = fullPlan(BASIC); e.store.plan = priorPlan;
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0];
    assert.equal(log.status, 'error', `${providerMode}:${raw}`);
    assert.equal(log.hasValidContent, false); assert.equal(log.response, raw);
    assert.deepEqual(e.toasts, [['推演失败，请查看日志。', 'error']]);
    assert.equal(e.store.plan, priorPlan); assert.equal(e.requests.length, 1); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    assert.doesNotMatch(modelFailureText(log), /缺失内容：/);
  }
});

test('a valid new direction or single scene earns a yellow shortfall notice without adopting an incomplete plan', async () => {
  for (const rawPlan of [{ story_status: { directions: [fullPlan(BASIC).story_status.directions[0]] } },
    { affairs: [{ owner: ['阿岚'], title: '旧收据', step: '阿岚把旧收据拿到灯下核对。' }] }]) {
    const e = fixture({ settings: BASIC, responses: [JSON.stringify(rawPlan)] });
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0];
    assert.equal(log.hasValidContent, true); assert.equal(log.status, 'error');
    assert.deepEqual(e.toasts, [['本次推演有内容缺失，详情见日志。', 'warning']]);
    assert.equal(e.saves, 0); assert.equal(e.injects, 0); assert.equal(e.store.plan.original, true);
    assert.match(modelFailureText(log), /^缺失内容：/);
    assert.doesNotMatch(modelFailureText(log) + renderModelDiagnostics(log, { failure: true }), /原始错误|本次内容未完整达到|已收到的条目/);
  }
});

test('unmodified qualified entries and persistent states are not rejected for resembling previous plans', () => {
  const e = fixture({ settings: BASIC }), plan = fullPlan(BASIC);
  const needs = e.c.directorQualityNeeds(plan, structuredClone(plan), e.store, BASIC);
  assert.equal(needs.issues.length, 0);
  assert.equal(needs.stagnantFields.length, 0);
  assert.equal(e.c.directorHasQualityNeeds(needs), false);
});

test('custom system, schema, library template and chat blueprint survive upgrade and are actually sent', async () => {
  const e = fixture({ settings: { ...BASIC, systemPrompt: 'CUSTOM_SYSTEM 原文', outputSchemaText: 'CUSTOM_FORMAT 原文',
    templates: [{ id: 'default-free-blueprint', content: 'CUSTOM_LIBRARY 原文' }] }, responses: [JSON.stringify(fullPlan(BASIC))] });
  e.store.blueprint = 'CUSTOM_CHAT_BLUEPRINT 原文';
  upgradeCreativeDefaults(e.settings, { systemPrompt: CREATIVE_SYSTEM_PROMPT, outputSchemaText: createCreativeSchema(), blueprint: CREATIVE_BLUEPRINT });
  upgradeCreativeBlueprint(e.store, CREATIVE_BLUEPRINT, 100);
  assert.equal(e.settings.systemPrompt, 'CUSTOM_SYSTEM 原文');
  assert.equal(e.settings.outputSchemaText, 'CUSTOM_FORMAT 原文');
  assert.equal(e.settings.templates[0].content, 'CUSTOM_LIBRARY 原文');
  assert.equal(e.store.blueprint, 'CUSTOM_CHAT_BLUEPRINT 原文');
  await e.c.generateDirectorPlan();
  assert.equal(e.requests.length, 1); assert.equal(e.saves, 1);
  assert.equal(e.requests[0].messages[0].content, 'CUSTOM_SYSTEM 原文');
  assert.match(e.requests[0].messages[1].content, /CUSTOM_FORMAT 原文/);
  assert.match(e.requests[0].messages[1].content, /CUSTOM_CHAT_BLUEPRINT 原文/);
});

test('model schema uses the actual world merge enums and story time remains a display string', () => {
  const e = fixture();
  const schema = createCreativeSchema({ ...BASIC, geopoliticsEnabled: true });
  const start = schema.indexOf('{\n'), shape = JSON.parse(schema.slice(start, schema.indexOf('\n\n', start)));
  assert.equal(typeof shape.story_status.cycle, 'string');
  for (const value of vm.runInContext('FACTION_TRENDS', e.c)) assert.ok(shape.factions[0].trend.includes(value));
  for (const value of vm.runInContext('FACTION_SCALES', e.c)) assert.ok(shape.factions[0].scale.includes(value));
  e.c.mergeGeopolitics(e.store, { factions: [{ id: 'f', name: '码头工会', agenda: '核算运费', trend: 'declining', scale: '城邦内' }], faction_relations: [], world_events: [] });
  assert.equal(e.store.factions[0].trend, 'declining');
  assert.equal(e.store.factions[0].scale, '城邦内');
  const normalized = e.c.normalizePlan(fullPlan(BASIC), BASIC);
  assert.equal(normalized.story_status.cycle, '周三傍晚');
});

// Synthetic prose deliberately makes the boundary exact. These are structure
// fixtures, not examples of acceptable literary quality or production padding.
function fourthWallPlan(form, marker = 'FOURTH_WALL_ONLY') {
  const plan = fullPlan({ parallelSceneEnabled: false });
  // 'vignette'＝人间小传（2026-11-26 起替代第四面墙的旁观一幕）
  if (form === 'vignette') { plan.interlude = { type: 'vignette', title: `${marker}_TITLE`, character: '老周', content: `${marker}：老周把仍未拆封的信留在窗边，转身到门口等下一班送货车。` }; return plan; }
  plan.interlude = { type: 'fourth_wall', form, title: `${marker}_TITLE`, character: '老周',
    ...(form === 'diary' ? { entries: ['甲', '乙', '丙', '丁', '戊'].map((letter, index) => ({
      time: `第${index + 1}日`, content: letter + '界'.repeat(398) + '𠀀' + ` ${marker}_${index} 0123456789 !?`,
    })) } : { content: `${marker}：老周把仍未拆封的信留在窗边，转身到门口等下一班送货车。` }) };
  return plan;
}

test('actual input composition samples each eligible leaf with one draw, without a persistent rotation or past-form preference', async () => {
  const leaves = [
    ['forum', null, null, null], ['phone', 'chat', 'direct', null], ['phone', 'chat', 'group', null],
    ['phone', 'moments', null, null], ['phone', 'microblog', null, null],
    ['fourth_wall', null, null, 'diary'], ['vignette', null, null, null],
  ];
  for (let index = 0; index < leaves.length; index++) {
    const e = fixture({ random: () => (index + .5) / 7 });
    e.store.plan = fourthWallPlan(index % 2 ? 'diary' : 'vignette', 'OLD_FOURTH_WALL');
    const before = JSON.stringify(e.store), run = {};
    await e.c.buildPrompt(run);
    assert.deepEqual(['interludeType', 'phoneViewType', 'phoneConversationKind', 'fourthWallForm'].map(key => run.creativeOptions[key]), leaves[index]);
    assert.equal(e.selectionCount, 1); assert.equal(e.randomCount, 1); assert.ok(Object.isFrozen(run.creativeOptions));
    assert.equal(JSON.stringify(e.store), before);
  }
  const disabled = fixture({ settings: { interludeEnabled: false } }), run = {};
  await disabled.c.buildPrompt(run);
  assert.equal(disabled.randomCount, 0); assert.equal(run.creativeOptions.interludeType, null); assert.equal(run.creativeOptions.fourthWallForm, null);
});

test('actual prompt admission uses selected narrative or valid memory, never setting names, old cards or empty speaker labels', async () => {
  for (const scenario of ['unselected', 'empty-speakers', 'injected-only', 'memory-only', 'prose-only']) {
    const hasNarrative = ['memory-only', 'prose-only'].includes(scenario);
    const e = fixture({ random: () => .99, worldText: 'WORLD_ONLY：人物名册里有老周。',
      memoryResult: { text: scenario === 'memory-only' ? '老周上周搬去了河岸边。' : '', status: scenario === 'memory-only' ? 'ready' : 'empty' },
      settings: { contextOptions: { contextDepth: 5, includeChatHistory: !['unselected', 'memory-only'].includes(scenario) } } });
    e.store.plan = fourthWallPlan('diary', 'OLD_SIDE_PAGE');
    e.store.history = [{ plan: fourthWallPlan('vignette', 'ARCHIVED_SIDE_PAGE') }];
    if (scenario === 'empty-speakers') e.context.chat.forEach(message => { message.mes = '  \n\t '; });
    if (scenario === 'injected-only') e.context.chat.forEach(message => { message.extra = { qianmu_injected: true }; });
    const run = {}, before = JSON.stringify(e.store);
    await e.c.buildPrompt(run);
    assert.equal(run.creativeOptions.interludeType, hasNarrative ? 'vignette' : 'forum', scenario);
    assert.equal(run.creativeOptions.fourthWallForm, null, scenario);
    assert.equal(e.randomCount, hasNarrative ? 1 : 0, scenario);
    assert.equal(JSON.stringify(e.store), before, 'preparation cannot write a rotation cursor or alter archives');
  }
});

test('both real transports receive a frozen fourth-wall form and save it once without old candidates or mainline injection leakage', async () => {
  for (const providerMode of ['external', 'sillytavern']) for (const form of ['diary', 'vignette']) {
    const candidate = fourthWallPlan(form), raw = JSON.stringify(candidate), wall = form === 'diary';
    const e = fixture({ settings: { providerMode, parallelSceneEnabled: false }, random: () => (form === 'diary' ? 5.5 : 6.5) / 7 });
    e.store.plan = fourthWallPlan(form === 'diary' ? 'vignette' : 'diary', 'OLD_SIDE_PAGE');
    e.store.planAtLen = e.context.chat.length;
    e.store.history = Array.from({ length: 4 }, (_, i) => ({ id: `old-${i}`, plan: fourthWallPlan('diary', `HISTORY_SIDE_PAGE_${i}`) }));
    e.settings.logHistory.push({ status: 'error', response: 'FAILED_SIDE_PAGE' });
    const fetchFixture = async (_url, options) => {
      const body = JSON.parse(options.body); e.requests.push({ body });
      assert.ok(Object.isFrozen(e.c.directorRun.creativeOptions));
      assert.equal(e.c.directorRun.creativeOptions.fourthWallForm, wall ? form : null);
      return new Response(JSON.stringify({ choices: [{ message: { content: raw }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } });
    };
    e.c.callExternalApi = (messages, delta, config, controller) => callExternalModel(messages, delta,
      { ...config, apiUrl: 'https://offline.invalid', apiKey: 'OFFLINE_SECRET', model: 'fixture' }, controller,
      { settings: e.settings, normalizeUrl: String, normalizeQianmuChatApiRoot: String, createQianmuChatCompletionResponseFormat: () => null }, fetchFixture);
    e.c.callSillyTavernModel = async (user, system, delta, config) => (await callHostChatModel({
      context: { mainApi: 'openai', chatCompletionSettings: { chat_completion_source: 'openai' }, getChatCompletionModel: () => 'fixture', getRequestHeaders: () => ({}),
        ChatCompletionService: { presetToGeneratePayload: async (settings, unused, overrides) => ({ ...settings, ...overrides }) } },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream: false,
      signal: config.controller.signal, guard: config.guard, onResponse: config.onResponse, onDelta: delta, fetchImpl: fetchFixture,
    })).text;
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory.at(-1), sent = JSON.stringify(e.requests[0]?.body.messages);
    assert.equal(e.requests.length, 1, `${providerMode}:${form}`);
    assert.equal(e.selectionCount, 1); assert.equal(e.randomCount, 1);
    assert.equal(log.status, 'success', log.error); assert.equal(e.saves, 1); assert.equal(e.injects, 1);
    assert.deepEqual(plain(e.store.plan.interlude), candidate.interlude);
    assert.deepEqual(plain(log.creativeOptions), { parallelSceneEnabled: false, interludeEnabled: true, interludeType: wall ? 'fourth_wall' : 'vignette',
      phoneViewType: null, phoneConversationKind: null, fourthWallForm: wall ? form : null, worldChatterEnabled: false, geopoliticsEnabled: false });
    assert.equal(log.response, raw); assert.equal(log.repairResponse, undefined);
    assert.match(sent, /HISTORY_SOURCE|MEMORY_SOURCE/); assert.match(sent, wall ? /fourth_wall/ : /vignette/);
    assert.ok(sent.includes(wall ? `form is exactly ${form}` : 'Vignette form (人间小传)'));
    assert.doesNotMatch(sent, /OLD_SIDE_PAGE|HISTORY_SIDE_PAGE|FAILED_SIDE_PAGE/);
    assert.doesNotMatch(JSON.stringify(log), /OFFLINE_SECRET/);
    assert.doesNotMatch(JSON.stringify(projectCreativeContinuity(e.store.plan)), /FOURTH_WALL_ONLY|fourth_wall|vignette/);
    Object.assign(e.c, { scheduleBeat, snip: value => String(value || '') });
    vm.runInContext(between('let directorInjectionShown', 'function getInjectApi('), e.c);
    assert.doesNotMatch(await e.c.directorInjectionText(), /FOURTH_WALL_ONLY|fourth_wall|vignette/);
    // On a later real floor only side-page metadata may discourage repetition;
    // diary/scene prose and its title never become prior narrative evidence.
    e.context.chat.push({ name: '阿岚', is_user: false, mes: '第二天，送货车到了另一条街。' });
    const nextPrompt = await e.c.buildPrompt({});
    assert.doesNotMatch(nextPrompt, /FOURTH_WALL_ONLY|OLD_SIDE_PAGE|HISTORY_SIDE_PAGE/);
    assert.match(nextPrompt, /上轮趣味防重复参照/);
  }
});

test('a blank card rides in the same director request: its guide and marker rule are sent, the card after the JSON is saved, and a missing one is a shortfall', async () => {
  const CARD = '<style>.menu { color: #333 } p{margin:0}</style><div class="menu"><p>清汤 "热"</p></div>';
  const pastime = { off: ['forum', 'phone_chat', 'moments', 'microblog', 'fourth_wall', 'vignette'],
    custom: [{ id: 'p1', name: '菜单', requirement: 'CUSTOM_REQUIREMENT：写今晚铺子的菜单', format: '两列', on: true }] };
  const base = fullPlan({ parallelSceneEnabled: false, interludeEnabled: false });
  const replies = {
    marker: `${JSON.stringify(base)}\n<qianmu-card>\n${CARD}\n</qianmu-card>`,
    'no-marker': `${JSON.stringify(base)}\n\n${CARD}`,
    'inside-json': JSON.stringify({ ...base, interlude: { type: 'custom', html: CARD } }),
  };
  for (const providerMode of ['external', 'sillytavern']) for (const [shape, raw] of Object.entries(replies)) {
    const e = fixture({ settings: { providerMode, parallelSceneEnabled: false, promptOverrides: { guides: {}, pastime } }, responses: [raw] });
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory.at(-1), sent = e.requests[0].messages.map(message => message.content).join('\n');
    assert.equal(e.requests.length, 1, 'no second request for the card'); assert.equal(e.randomCount, 0, 'the only leaf is fixed');
    assert.equal(log.status, 'success', `${providerMode}:${shape} ${log.error || ''}`); assert.equal(e.saves, 1);
    assert.deepEqual(plain(e.store.plan.interlude), { type: 'custom', item: 'p1', name: '菜单', html: CARD }, shape);
    assert.deepEqual(plain(log.creativeOptions.customItem), { id: 'p1', name: '菜单' });
    assert.equal(log.response, raw);
    assert.ok(sent.includes('### 幕间拾趣：菜单\n\nCUSTOM_REQUIREMENT：写今晚铺子的菜单\n\n格式：\n两列'));
    assert.match(sent, /leave it out of the JSON\. After the JSON object, write the card as HTML inside <qianmu-card>/);
    assert.match(sent, /\[Final output\][^\n]*\n[^\n]*The one exception is this run's custom 幕间拾趣 card/);
    assert.doesNotMatch(JSON.stringify(projectCreativeContinuity(e.store.plan)), /清汤|qianmu-card|custom/);
  }
  const e = fixture({ settings: { parallelSceneEnabled: false, promptOverrides: { guides: {}, pastime } }, responses: [JSON.stringify(base)] });
  await e.c.generateDirectorPlan();
  const log = e.settings.logHistory.at(-1);
  assert.equal(log.status, 'error'); assert.equal(e.saves, 0); assert.equal(e.requests.length, 1);
  assert.deepEqual(log.quality.issues.filter(issue => issue.field === 'interlude').map(issue => issue.reason), ['自定义拾趣没有交回内容']);
  assert.equal(e.store.plan.original, true);
});

test('diary acceptance counts only Han characters in entry bodies, requires five complete distinct entries and never repairs shortfalls', async () => {
  for (const providerMode of ['external', 'sillytavern']) for (const defect of ['1999-han', 'four-entries', 'duplicated-prose', 'missing-time', 'mixed-fields']) {
    const candidate = fourthWallPlan('diary'), card = candidate.interlude;
    if (defect === '1999-han') {
      card.entries[0].content = card.entries[0].content.replace('界', '');
      card.title += '汉'.repeat(2000); card.character = '老周' + '人'.repeat(2000);
      card.entries[0].time += '时'.repeat(2000);
      card.entries[0].content += 'a1😀!'.repeat(2000);
    }
    if (defect === 'four-entries') { card.entries.pop(); card.entries[0].content += '界'.repeat(400); }
    if (defect === 'duplicated-prose') card.entries[1].content = card.entries[0].content;
    if (defect === 'missing-time') delete card.entries[0].time;
    if (defect === 'mixed-fields') card.content = '不能混进另一种正文结构。';
    const raw = JSON.stringify(candidate), e = fixture({ settings: { providerMode, parallelSceneEnabled: false }, random: () => 5.5 / 7, responses: [raw] });
    e.store.history = [{ id: 'old-history' }]; e.c.injectSelection.set('old-selection', 'keep');
    const before = JSON.stringify(e.store);
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0];
    assert.equal(e.requests.length, 1, `${providerMode}:${defect}`); assert.equal(e.randomCount, 1);
    assert.equal(log.status, 'error', `${providerMode}:${defect}`); assert.equal(log.response, raw); assert.equal(log.repairResponse, undefined);
    assert.ok(log.quality.issues.some(issue => issue.field === 'interlude'), defect);
    assert.equal(JSON.stringify(e.store), before); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    assert.equal(e.c.injectSelection.get('old-selection'), 'keep');
    assert.deepEqual(plain(directorPreviewPlan(log).interlude), card, 'short or invalid returned card is read-only, not rewritten');
    assert.deepEqual(e.toasts, [['本次推演有内容缺失，详情见日志。', 'warning']]);
    if (defect === '1999-han') assert.match(validateCreativePlan(candidate, { parallelSceneEnabled: false, interludeType: 'fourth_wall', fourthWallForm: 'diary' })
      .find(issue => issue.field === 'interlude').reason, /2000.*中文汉字/);
  }
});

test('fourth-wall characters reject USER aliases and the returned form cannot replace the once-selected form', async () => {
  for (const providerMode of ['external', 'sillytavern']) for (const defect of ['访客', '@访客', 'ＵＳＥＲ', '{{user}}', '<user>', 'wrong-form']) {
    const candidate = fourthWallPlan(defect === 'wrong-form' ? 'diary' : 'vignette');
    if (defect !== 'wrong-form') candidate.interlude.character = defect;
    const raw = JSON.stringify(candidate), e = fixture({ settings: { providerMode, parallelSceneEnabled: false }, random: () => 6.5 / 7, responses: [raw] });
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0];
    assert.equal(e.requests.length, 1); assert.equal(e.randomCount, 1); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    assert.equal(e.store.plan.original, true); assert.equal(log.creativeOptions.interludeType, 'vignette');
    assert.equal(log.status, 'error'); assert.equal(log.response, raw);
    assert.ok(log.quality.issues.some(issue => issue.field === 'interlude'));
    assert.match(validateCreativePlan(candidate, { parallelSceneEnabled: false, interludeType: 'vignette', personaNames: ['访客'] })
      .find(issue => issue.field === 'interlude').reason, defect === 'wrong-form' ? /形式.*不符/ : /USER.*别名/);
  }
});

test('a streamed fourth-wall card becomes readable only at its closing brace and cancellation or interruption never saves it', async () => {
  for (const providerMode of ['external', 'sillytavern']) for (const form of ['diary', 'vignette']) for (const failure of ['cancelled', 'interrupted']) {
    const card = fourthWallPlan(form).interlude, open = '{"interlude":' + JSON.stringify(card).slice(0, -1), closed = open + '}';
    const partial = closed + ',"quests":[{"title":"unfinished';
    const e = fixture({ settings: { providerMode, streamEnabled: true, parallelSceneEnabled: false }, random: () => (form === 'diary' ? 5.5 : 6.5) / 7,
      responses: [({ request, settings }) => {
        const log = settings.logHistory[0];
        request.onDelta(open); assert.equal(directorPreviewPlan(log), null, 'nested diary entries cannot expose an unclosed card');
        request.onDelta(closed); assert.deepEqual(plain(directorPreviewPlan(log).interlude), card);
        request.onDelta(partial);
        const error = new Error(failure === 'cancelled' ? 'USER_CANCELLED' : 'MODEL_STREAM_INTERRUPTED: offline fourth-wall fixture');
        if (failure === 'cancelled') error.name = 'AbortError';
        else error.modelResponse = { text: partial, reasoning: '', finishReason: 'length', complete: false, interrupted: true };
        throw error;
      }] });
    e.store.history = [{ id: 'retained' }]; e.c.injectSelection.set('retained', true);
    const before = JSON.stringify(e.store);
    await e.c.generateDirectorPlan();
    const log = e.settings.logHistory[0];
    assert.equal(log.status, failure === 'cancelled' ? 'cancelled' : 'error');
    assert.equal(log.response, partial); assert.equal(log.hasValidContent, true);
    assert.equal(e.requests.length, 1); assert.equal(e.randomCount, 1); assert.equal(e.saves, 0); assert.equal(e.injects, 0);
    assert.equal(JSON.stringify(e.store), before); assert.equal(e.c.injectSelection.get('retained'), true);
    assert.deepEqual(plain(directorPreviewPlan(log).interlude), card);
    assert.equal(log.repairResponse, undefined);
  }
});

test('fourth-wall generation preserves the 457 world checkpoint policy across rerolls, forward prose and failures', async () => {
  for (const providerMode of ['external', 'sillytavern']) {
    const worldPlan = (form, tag) => {
      const plan = fourthWallPlan(form, `${tag}_SIDE_PAGE`);
      plan.factions = Array.from({ length: 3 }, (_, i) => ({ id: `${tag}-f${i}`, name: `${tag}_FACTION_${i}`, standing: `第${i}处分拣点仍在交接。`, agenda: `核对第${i}批送货清单。` }));
      plan.faction_relations = [{ between: [`${tag}-f0`, `${tag}-f1`], kind: '中立', note: `${tag}_RELATION` }];
      plan.world_events = Array.from({ length: 2 }, (_, i) => ({ id: `${tag}-e${i}`, title: `${tag}_EVENT_${i}`, essence: `第${i}条运输线路调整。`, stage: '展开' }));
      return plan;
    };
    const candidates = [worldPlan('vignette', 'A'), worldPlan('diary', 'B'), worldPlan('vignette', 'C'), worldPlan('diary', 'D')];
    candidates[3].interlude.entries.pop();
    let draw = 0;
    const e = fixture({ settings: { providerMode, parallelSceneEnabled: false, geopoliticsEnabled: true }, responses: candidates.map(JSON.stringify),
      random: () => [6.5 / 7, 5.5 / 7, 6.5 / 7, 5.5 / 7][draw++] });
    Object.assign(e.store, { planAtLen: e.context.chat.length, geoSeq: 7,
      factions: [{ id: 'legacy', name: 'LEGACY_START_POINT', standing: '保留旧档起点。' }], factionRelations: [], worldEvents: [] });
    await e.c.generateDirectorPlan();
    assert.equal(e.settings.logHistory[0].status, 'success', e.settings.logHistory[0].error);
    assert.equal(e.store.geoSeq, 8); assert.match(JSON.stringify(e.store.factions), /LEGACY_START_POINT|A_FACTION/);
    await e.c.generateDirectorPlan();
    assert.equal(e.settings.logHistory[1].status, 'success', e.settings.logHistory[1].error);
    assert.equal(e.store.geoSeq, 8); assert.doesNotMatch(JSON.stringify(e.store.factions), /A_FACTION/);
    assert.match(JSON.stringify(e.store.factions), /LEGACY_START_POINT/); assert.match(JSON.stringify(e.store.factions), /B_FACTION/);
    assert.doesNotMatch(JSON.stringify(e.requests[1].messages), /A_SIDE_PAGE|A_FACTION/);
    e.context.chat.push({ name: '阿岚', is_user: false, mes: '次日，街坊移到了另一处分拣点。' });
    await e.c.generateDirectorPlan();
    assert.equal(e.settings.logHistory[2].status, 'success', e.settings.logHistory[2].error);
    assert.equal(e.store.geoSeq, 9); assert.match(JSON.stringify(e.requests[2].messages), /B_FACTION/);
    assert.doesNotMatch(JSON.stringify(e.requests[2].messages), /B_SIDE_PAGE|A_SIDE_PAGE/);
    const beforeFailure = JSON.stringify(e.store);
    await e.c.generateDirectorPlan();
    assert.equal(e.settings.logHistory[3].status, 'error'); assert.equal(JSON.stringify(e.store), beforeFailure);
    assert.equal(e.requests.length, 4); assert.equal(e.randomCount, 4); assert.equal(e.saves, 3); assert.equal(e.injects, 3);
  }
});

test('the ledger runs through real generation: opened, advanced by id, replaced on the same floor, withdrawn after deleting floors', async () => {
  const opening = fullPlan(BASIC);
  const advance = { ...fullPlan(BASIC), affairs: [{ id: 'a1', step: 'ADVANCE_STEP：阿岚把核对好的账单交给掌柜。', state: '上浮', date: '周四' }, { owner: ['老周'], title: '修收音机', step: '老周拆开了收音机后盖。' }] };
  const reroll = { ...fullPlan(BASIC), affairs: [{ id: 'a2', state: '搁置' }] };
  const e = fixture({ settings: BASIC, responses: [opening, advance, reroll, opening].map(plan => JSON.stringify(plan)) });
  e.store.plan = null;
  const userText = index => e.requests[index].messages[1].content;
  const views = () => ledger.ledgerAffairs(e.store.ledger);

  await e.c.generateDirectorPlan();
  assert.equal(e.settings.logHistory.at(-1).status, 'success');
  assert.match(userText(0), /【幕后账本】\n账本还是空的/);
  assert.deepEqual(views().map(view => [view.id, view.owner.join('+'), view.steps.length]), [['a1', '阿岚', 1], ['a2', '邻居', 1], ['a3', '邻居+铺主', 1]]);
  assert.deepEqual(e.store.plan.character_dynamics.map(item => [item.name, item.ledgerId]), [['阿岚', 'a1']]);
  assert.deepEqual(e.store.plan.npc_updates.map(item => item.ledgerId), ['a2']);
  assert.deepEqual(e.store.plan.relation_undercurrents.map(item => item.parties), [['邻居', '铺主']]);
  assert.ok(!Object.hasOwn(e.store.plan, 'affairs'), 'the returned delta lives in the ledger, not in the saved plan');

  e.context.chat.push({ name: '阿岚', is_user: false, mes: '阿岚把账单折好放进抽屉。' }, { name: '访客', is_user: true, mes: '我去了趟码头。' });
  await e.c.generateDirectorPlan();
  assert.match(userText(1), /"id":"a1"/);
  assert.match(userText(1), /上次推演停在第 1 层/);
  assert.deepEqual(views().find(view => view.id === 'a1').steps.map(step => [step.date, step.floor]), [['周三傍晚', 1], ['周四', 3]]);
  assert.equal(views().find(view => view.id === 'a4').owner[0], '老周');

  await e.c.generateDirectorPlan();
  assert.doesNotMatch(userText(2), /ADVANCE_STEP|修收音机/, 'a same-floor rerun does not see the run it replaces');
  assert.equal(views().find(view => view.id === 'a1').steps.length, 1);
  assert.equal(views().some(view => view.title === '修收音机'), false);
  assert.equal(views().find(view => view.id === 'a2').state, '搁置');

  e.context.chat.splice(2);
  await e.c.generateDirectorPlan();
  assert.match(userText(3), /账本还是空的/, 'deleting back to the first run point withdraws every later run and reruns that point');
  assert.deepEqual(e.store.ledger.runs.map(run => run.length), [2]);
  assert.equal(e.saves, 4);
});

test('a beat given to the prose is listed in the next real director request and checked off when the run marks it shown', async () => {
  const ripe = { ...fullPlan(BASIC) };
  ripe.affairs = ripe.affairs.map((item, index) => index ? item : { ...item, state: '待浮现', ways: ['BEAT_WAY：阿岚把账单翻过去压在手下。'] });
  const shown = { ...fullPlan(BASIC), affairs: [{ id: 'a1', state: '浮现', step: '访客看见了账单背面的字。' }] };
  const e = fixture({ settings: BASIC, responses: [ripe, shown].map(plan => JSON.stringify(plan)) });
  e.store.plan = null;
  await e.c.generateDirectorPlan();
  e.context.chat.push({ name: '访客', is_user: true, mes: '你在看什么？' });
  const beat = scheduleBeat(e.store.ledger, e.context.chat, { characterNames: ['阿岚'], personaNames: ['访客'] });
  assert.match(beat.text, /BEAT_WAY/);
  e.store.ledger = beat.ledger;
  e.context.chat.push({ name: '阿岚', is_user: false, mes: '阿岚把账单翻了过去。' });
  await e.c.generateDirectorPlan();
  assert.match(e.requests[1].messages[1].content, /交给过正文[\s\S]*- a1 第 3 层：BEAT_WAY/);
  assert.deepEqual(plain(e.store.ledger.beats.map(item => [item.affair, item.floor, item.check])), [['a1', 3, { run: 'r2', used: true }]]);
  assert.deepEqual(plain(e.settings.logHistory.at(-1).ledger.shown), ['a1']);
});

test('the director intent reaches the real request before the script, and its pace caps the run on save', async () => {
  const ripe = { ...fullPlan(BASIC) };
  ripe.affairs = ripe.affairs.map(item => ({ ...item, state: '待浮现', ways: ['她把账单翻了过去。'] }));
  const e = fixture({ settings: BASIC, responses: [JSON.stringify(ripe)] });
  e.store.plan = null;
  e.store.directorIntent = { tone: 'INTENT_TONE：日常里带一点苦', avoid: 'INTENT_AVOID：不要有人死去', pace: '慢热', frequency: '多' };
  await e.c.generateDirectorPlan();
  assert.equal(e.settings.logHistory.at(-1).status, 'success');
  const text = e.requests[0].messages[1].content;
  assert.match(text, /【这个故事】[\s\S]*基调：INTENT_TONE[\s\S]*不要的走向：INTENT_AVOID[\s\S]*【编剧方案】/);
  assert.doesNotMatch(text, /慢热|浮现频率/);
  assert.equal(ledger.ledgerAffairs(e.store.ledger).filter(view => view.state === '待浮现').length, 1, '慢热：一轮只新标一件待浮现');
});

test('the first saved run brings a separate long-line request; its result anchors, reaches the next run and the prose line, and rolls back with deleted floors', async () => {
  const longLineSource = between('// 长线（推演重构第 4 步下半）', '\nfunction getGenerateRaw(');
  const volumeSource = between('function directorVolumeLine(store) {', '\n}\n') + '\n}';
  const reply = JSON.stringify({ volume: { name: 'LL_NAME', heading: 'LL_HEADING：旧账要在月底前算清。', threads: [{ text: '抽屉里的账单', affairs: ['a1', 'a99'] }], threshold: '掌柜开口问账。' },
    people: [{ name: '阿岚', line: 'LL_PERSON：想离开这条街。' }, { name: '访客', line: '不该有的 USER 长线' }] });
  const e = fixture({ settings: BASIC, responses: [JSON.stringify(fullPlan(BASIC)), reply, JSON.stringify(fullPlan(BASIC))] });
  e.store.plan = null;
  e.store.directorIntent = { wish: 'INTENT_WISH：让旧账慢慢浮出来' };
  vm.runInContext(longLineSource + '\n' + volumeSource, e.c);
  e.c.snip ??= (value, max) => String(value).slice(0, max);
  const settled = async () => { for (let i = 0; i < 50 && e.settings.logHistory.some(log => log.kind === 'longline' && log.status === 'loading'); i++) await new Promise(resolve => setTimeout(resolve, 0)); };

  await e.c.generateDirectorPlan();
  await settled();
  assert.equal(e.requests.length, 2, 'no long line yet: the saved run starts one long-line request');
  const [system, user] = e.requests[1].messages;
  assert.match(system.content, /^## Code of Being\n\n/);
  assert.match(user.content, /HISTORY_SOURCE[\s\S]*【这个故事】\n[\s\S]*INTENT_WISH[\s\S]*【编剧方案】\nCUSTOM_BLUEPRINT[\s\S]*【幕后账本】\n还在进行的事：\n- a1 阿岚[\s\S]*【长线】\n整理这个故事的长线/);
  const log = e.settings.logHistory.at(-1);
  assert.deepEqual([log.kind, log.status], ['longline', 'success']);
  const entry = longline.currentLongLine(e.store.longLine, e.context.chat);
  assert.deepEqual(plain(entry.volume.threads), [{ text: '抽屉里的账单', affairs: ['a1'] }]);
  assert.deepEqual(entry.people.map(item => item.name), ['阿岚']);
  assert.equal(entry.length, 2);
  assert.equal(e.c.directorVolumeLine(e.store), '【眼下的故事】LL_NAME：LL_HEADING：旧账要在月底前算清。');
  assert.equal(e.toasts.some(([text]) => /长线已重整/.test(text)), false, 'the automatic one is quiet');

  e.context.chat.push({ name: '阿岚', is_user: false, mes: '阿岚把账单折好放进抽屉。' }, { name: '访客', is_user: true, mes: '我去了趟码头。' });
  await e.c.generateDirectorPlan();
  await settled();
  assert.equal(e.requests.length, 3, 'a fresh long line is not redone after one more run');
  assert.match(e.requests[2].messages[1].content, /【编剧方案】[\s\S]*【长线】\n[^\n]*以正文为准[^\n]*\n眼下的故事：LL_NAME：LL_HEADING[\s\S]*- 阿岚：LL_PERSON/);

  e.context.chat.splice(1);
  assert.equal(longline.currentLongLine(e.store.longLine, e.context.chat), null, 'deleting floors before its point withdraws the long line');
  assert.doesNotMatch(e.c.directorVolumeLine(e.store), /LL_NAME/);
});

test('story consumers keep director wishes and private growth separate across four keeper scenes', async t => {
  const longLineSource = between('// 长线（推演重构第 4 步下半）', '\nfunction getGenerateRaw(');
  const theaterSource = between('function theaterHistoryFirstFloor()', '// 字数：') +
    between('function getTheaterChatHistoryText()', '// processRandomMacros') +
    between('async function buildTheaterBackgroundSegments(', '// 同一幕在');
  for (const [direction, past] of [
    ['keep', '他照例把钥匙收回腰间。'], ['shift', '大水退去，他把钥匙托给同伴。'],
    ['shift', '他没说缘由，把钥匙放下。'], ['shift', '只这一次，他把钥匙借给客人。'],
  ]) {
    const wish = '想看交接时同伴迟到的情境';
    const reply = JSON.stringify({ volume: { name: '换班', heading: '到了交接的时候。' }, people: [] });
    const e = fixture({ settings: BASIC, responses: [JSON.stringify(fullPlan(BASIC)), reply] });
    e.store.plan = null;
    e.store.directorIntent = { wish };
    const binding = { avatar: 'fixture.png', file: 'chat-one', integrity: 'keeper-story' };
    e.context.chatMetadata.integrity = binding.integrity;
    const messages = e.context.chat = [past, '库门紧闭。', '三更。', '守库人起身。', '灯还亮。', '外头传来脚步。', '已经到了换班的时候。', '钥匙呢？']
      .map((mes,i) => ({ name: i === 7 ? '访客' : '守库人', is_user: i === 7, mes }));
    const hashes = await fingerprintMessages(messages);
    const ask = await growthAsk({ description: '原设仅供比对，钥匙不离身' }, '守库人');
    const memory = { id: 'keeper', kind: 'summary', status: 'active', revision: 1, conflicts: [], history: [],
      text: '旧库房的钥匙曾经遗失。', source: { start: 1, end: 2, hashes: hashes.slice(0, 2) } };
    const document = { ...createDocument(binding), enabled: true, growth: true, growthInject: true, entries: [memory],
      heart: { base: { card: ask.fingerprint, at: 1 }, selfTraces: [{ id: 'ring', card: ask.fingerprint, dir: direction,
        point: '钥匙不离身', text: past, floor: 1, hash: hashes[0], validFrom: 1, observedAt: 2, at: 1 }] } };
    assert.equal(!!growthContext(document,ask,[memory],messages,hashes),direction === 'shift');
    const state = { document, snapshot: { binding, messages, name: '守库人', maxContext: 8192, maxResponse: 1024 }, sourceAvailable: true };
    let story = binding;
    const card = { description: '原设仅供比对，钥匙不离身' };
    const bridge = createYimuCompanionBridge({ getState: () => ({ story }) });
    const defaults = createDefaults();
    const reader = createCompanionActions({ state, api: { read: async () => ({ document, defaults, sourceAvailable: true }) },
      lifecycle: () => ({}), bridge: () => bridge.api, host: { growthCard: () => card } });
    reader.connect();
    t.after(() => reader.destroy());
    const reads = [], theater = { yimuLink: true, historyDepth: 4 };
    Object.assign(e.c, { getTheater: () => theater, capByBudget: lines => lines,
      buildTheaterDefaultText: async () => '', buildTheaterPresetText: async () => '',
      yimuCompanionBridge: { consumeStory: options => { reads.push(options); return bridge.consumeStory(options); } } });
    vm.runInContext(longLineSource + '\n' + theaterSource, e.c);
    await e.c.generateDirectorPlan();
    for (let i = 0; i < 50 && e.requests.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(e.requests.length, 2);
    const check = text => {
      assert.ok(text.includes(memory.text));
      assert.ok(!text.includes(past));
      assert.doesNotMatch(text, /yimu_growth|原设仅供比对|钥匙不离身/);
    };
    for (const request of e.requests) {
      const text = request.messages.map(m => m.content).join('\n');
      check(text);
      assert.ok(text.includes(wish));
    }
    for (const query of ['换班', '换班\n敲门声']) {
      const background = (await e.c.buildTheaterBackgroundSegments(query)).join('\n');
      check(background);
      assert.ok(!background.includes(wish));
    }
    assert.deepEqual(reads.map(r => r.excludeFrom), [4,4,5,5]);
    assert.deepEqual(reads.slice(2).map(r => r.query), ['换班','换班\n敲门声']);
    theater.yimuLink = false;
    assert.ok(!(await e.c.buildTheaterBackgroundSegments('换班')).join('').includes(memory.text));
    assert.equal(reads.length, 4);
    // Consent belongs to the director alone. Reading is allowed even when
    // bringing the same evidence back into the main story is switched off.
    document.growthInject = false;
    e.store.directorIntent.growthReference = true;
    const run = {};
    const enabled = await e.c.buildPrompt(run);
    assert.equal(reads.at(-1).directorGrowth, true);
    assert.equal(enabled.includes('<yimu_growth>'), direction === 'shift');
    assert.equal(enabled.includes(past), direction === 'shift');
    assert.doesNotMatch(enabled, /原设仅供比对|钥匙不离身|growthReference|directorGrowth/);
    const longLine = await e.c.directorMemoryRead();
    check(longLine.text);
    assert.equal(longLine.growth, undefined);
    theater.yimuLink = true;
    check((await e.c.buildTheaterBackgroundSegments('换班')).join(''));
    if (direction === 'shift') {
      assert.equal(run.growthCurrent(), true);
      story = { ...binding, file: 'chat-two' };
      assert.equal(run.growthCurrent(), false);
      assert.doesNotMatch(await e.c.buildPrompt({}), /yimu_growth/);
      story = binding;
      card.personality = '新设定';
      assert.equal(run.growthCurrent(), false);
      assert.doesNotMatch(await e.c.buildPrompt({}), /yimu_growth/);
      delete card.personality;
      document.growth = false;
      assert.equal(run.growthCurrent(), false);
      const disabled = await e.c.buildPrompt({});
      check(disabled);
      document.growth = true;
      assert.equal(run.growthCurrent(), true);
      document.heart.selfTraces[0].rejected = true;
      document.revision++;
      assert.equal(run.growthCurrent(), false);
      assert.doesNotMatch(await e.c.buildPrompt({}),/yimu_growth/);
      document.heart.selfTraces[0].rejected = false;
      defaults.values.budget = 1;
      assert.doesNotMatch(await e.c.buildPrompt({}),/yimu_growth/);
    }
  }
});

test('a chat switch while preparing director material stops the next read and any long-line submission', async () => {
  for (const phase of ['director', 'longline', 'before-submit']) {
    const e = fixture({ settings: BASIC });
    vm.runInContext(between('// 长线（推演重构第 4 步下半）', '\nfunction getGenerateRaw('), e.c);
    let reads = 0;
    const switchChat = () => {
      e.context.chat = structuredClone(e.context.chat);
      e.context.chatMetadata = { integrity: 'another-story' };
    };
    e.c.yimuCompanionBridge.consumeStory = async () => { reads++; return { active: false }; };
    if (phase === 'director') e.c.buildWorldContextText = async () => { switchChat(); return ''; };
    if (phase === 'longline') e.c.resolveMacro = async value => { switchChat(); return value; };
    if (phase === 'before-submit') e.c.buildWorldContextText = async () => { switchChat(); return ''; };
    if (phase === 'director') await e.c.generateDirectorPlan();
    else await e.c.generateDirectorLongLine('manual');
    assert.equal(reads, phase === 'before-submit' ? 1 : 0, phase);
    assert.equal(e.requests.length, 0, phase);
    assert.equal(e.settings.logHistory[0].request, '', phase);
  }
});

for (const providerMode of ['external', 'sillytavern']) test('long line rejects a switch during model preparation before sending via ' + providerMode, async () => {
  const e = fixture({ settings: { ...BASIC, providerMode } });
  vm.runInContext(between('// 长线（推演重构第 4 步下半）', '\nfunction getGenerateRaw('), e.c);
  let sent = 0, switched = false;
  const switchChat = () => { switched = true; e.context.chatMetadata = { integrity: 'rebuilt' }; };
  const fetchImpl = async () => { sent++; throw new Error('Unexpected model submission'); };
  e.c.callExternalApi = async (messages, delta, config, controller) => {
    await Promise.resolve();
    switchChat();
    return callExternalModel(messages, delta, { ...config, apiUrl: 'https://offline.invalid', apiKey: 'fixture', model: 'fixture' },
      controller, { settings: e.settings }, fetchImpl);
  };
  e.c.callSillyTavernModel = (user, system, delta, config) => callHostChatModel({
    context: { mainApi: 'openai', chatCompletionSettings: { chat_completion_source: 'openai' },
      getChatCompletionModel: () => 'fixture', getRequestHeaders: () => ({}),
      ChatCompletionService: { presetToGeneratePayload: async (settings, unused, overrides) => {
        switchChat();
        return { ...settings, ...overrides };
      } } },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    signal: config.controller.signal, guard: config.guard, fetchImpl,
  });
  await e.c.generateDirectorLongLine('manual');
  assert.equal(switched, true);
  assert.equal(sent, 0);
  assert.equal(e.settings.logHistory[0].status, 'cancelled');
  assert.equal(e.saves, 0);
  assert.equal(e.injects, 0);
});

test('director and long line read Yimu memory; Yimu summary signals start an automatic run or an early long line only for this chat', async () => {
  const longLineSource = between('function currentYimuStory(', 'function coreadAssistantConfig(')
    + between('// 长线（推演重构第 4 步下半）', '\nfunction getGenerateRaw(');
  const reply = JSON.stringify({ volume: { name: 'LL', heading: 'LL_HEADING：旧账要算清。' }, people: [] });
  const e = fixture({ settings: BASIC, responses: [JSON.stringify(fullPlan(BASIC)), reply, JSON.stringify(fullPlan(BASIC)), reply] });
  e.store.plan = null;
  e.context.chatMetadata.integrity = 'story-integrity';
  vm.runInContext(longLineSource, e.c);
  const reads = [];
  let yimuText = 'YIMU_MEMORY：阶段与切片。';
  e.c.yimuCompanionBridge = { consumeStory: async options => { reads.push(options); return { active: true, text: yimuText, consumedSliceIds: [] }; } };
  let signals = 0;
  e.c.directorAutoRefresh = { signal: () => { signals++; }, cancel() {} };
  const settled = async () => { for (let i = 0; i < 50 && e.settings.logHistory.some(log => log.kind === 'longline' && log.status === 'loading'); i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  const story = { avatar: 'fixture.png', file: 'chat-one', integrity: 'story-integrity' };

  await e.c.generateDirectorPlan();
  await settled();
  const directorText = e.requests[0].messages[1].content;
  assert.match(directorText, /【已保存的故事记忆】\nYIMU_MEMORY/);
  assert.equal(e.settings.logHistory.find(log => log.kind !== 'longline').memory.source, 'yimu');
  assert.deepEqual(plain(reads[0]), { query: reads[0].query, excludeFrom: 1 }, 'slices overlapping the raw floors Qianmu sends are left out');
  assert.match(e.requests[1].messages[1].content, /YIMU_MEMORY/, 'the long line reads the same memory');

  e.c.directorSummarySignal({ kind: 'slice', end: 2, manual: false, redo: false, story });
  e.c.directorSummarySignal({ kind: 'slice', end: 2, manual: true, redo: false, story });
  e.c.directorSummarySignal({ kind: 'slice', end: 2, manual: false, redo: true, story });
  e.c.directorSummarySignal({ kind: 'slice', end: 2, manual: false, redo: false, story: { ...story, file: 'another-chat' } });
  assert.equal(signals, 1, 'only an automatic round of this chat counts');

  e.c.directorSummarySignal({ kind: 'stage', end: 2, manual: false, redo: false, story });
  await settled();
  assert.equal(e.requests.length, 2, 'no director run since the current long line: a stage does not redo it');
  e.context.chat.push({ name: '阿岚', is_user: false, mes: '阿岚把账单折好。' }, { name: '访客', is_user: true, mes: '我去了码头。' });
  yimuText = '';
  await e.c.generateDirectorPlan();
  assert.doesNotMatch(e.requests[2].messages[1].content, /【已保存的故事记忆】/, 'Yimu without memory: no memory section, only recent prose and the ledger');
  e.c.directorSummarySignal({ kind: 'stage', end: 3, manual: false, redo: true, story });
  await settled();
  assert.equal(e.requests.length, 3, 'a redone stage is not new');
  e.c.busy = true;
  e.c.directorSummarySignal({ kind: 'stage', end: 3, manual: true, redo: false, story });
  assert.equal(longline.normalizeLongLine(e.store.longLine).stale, true, 'while busy the long line is marked to redo after the next saved run');
  e.c.busy = false;
  e.store.longLine = { ...e.store.longLine, stale: undefined };
  e.c.directorSummarySignal({ kind: 'stage', end: 3, manual: true, redo: false, story });
  await settled();
  assert.equal(e.requests.length, 4);
  assert.equal(e.settings.logHistory.at(-1).kind, 'longline');
  assert.equal(longline.normalizeLongLine(e.store.longLine).entries.at(-1).reason, 'stage');
});
