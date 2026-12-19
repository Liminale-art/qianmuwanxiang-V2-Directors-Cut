import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as ledger from '../features/director/qianmu-director-ledger.js';
import * as intent from '../features/director/qianmu-director-intent.js';
import * as longline from '../features/director/qianmu-director-longline.js';
import { scheduleBeat } from '../features/director/qianmu-director-beat.js';

// 正文注入走真实的 index.js 入口：生成之外只预算不记账，拦截器按生成类型挑定这一拍并记进账本。
const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source extraction: ${start}`);
  return source.slice(a, b);
}
const injectSource = between('let directorInjectionShown', 'function clearDirectorInjection(');
const interceptorSource = between('async function qianmuDirectorInterceptor(', 'function directorHistorySelection(');
const pendingSource = between('function directorPendingSave(', 'function directorInputStore(') + between('function directorCastNames(', 'async function buildPrompt(');

const msg = (name, mes, is_user = false) => ({ name, is_user, is_system: false, mes });
const chatOf = count => Array.from({ length: count }, (_, i) => i % 2 ? msg('林岚', `第${i}层`) : msg('阿远', `第${i}层`, true));
function seededLedger() {
  const prepared = ledger.prepareLedgerRun(null, chatOf(4));
  return ledger.applyLedgerDelta(prepared.base, [
    { owner: ['林岚'], title: '瞒着订下生日那家店', state: '待浮现', step: '她给餐厅打了第二通电话。', ways: ['手机亮了一下，她扫了一眼就扣了过去。'] },
    { owner: ['老周'], title: '修好那台旧收音机', step: '老周拆开后盖。' },
  ], { characterNames: ['林岚'], personaNames: ['阿远'], anchor: prepared.anchor }).ledger;
}

function fixture({ setter = true } = {}) {
  const applied = [], context = { chat: chatOf(5), name1: '阿远' };
  if (setter) context.setExtensionPrompt = (...args) => applied.push(args);
  const store = { plan: { story_status: { current_arc: '生日前的这一周', cycle: '周四' } }, planAtLen: 4, ledger: seededLedger() };
  const c = vm.createContext({
    settings: { enabled: true, injectEnabled: true }, initialized: true, MODULE_NAME: 'qianmu',
    getChatStore: () => store, ctx: () => context, snip: (value, n) => String(value || '').slice(0, n),
    resolveMacro: async value => value, getCharacterName: () => '林岚', getPersonaName: () => '阿远',
    scheduleBeat, ...intent, ...longline, directorUnconfirmedSaves: new WeakMap(), console,
  });
  vm.runInContext(`${pendingSource}\n${injectSource}\n${interceptorSource}\nthis.shown = () => directorInjectionShown;`, c);
  return { c, store, context, applied };
}
const BEAT = '【此刻浮现】（可以不用；用就只浮出这一点，不点破）\n- 林岚：手机亮了一下，她扫了一眼就扣了过去。\n  实情：瞒着订下生日那家店。只有林岚知道；旁人与 {{user}} 只看得到表现。';

test('outside generation the next beat is previewed at depth 1 but not recorded', async () => {
  const { c, store, applied } = fixture();
  const before = JSON.stringify(store.ledger);
  await c.applyDirectorInjection();
  assert.deepEqual(applied.at(-1).slice(0, 4), ['qianmu', `【眼下的故事】生日前的这一周\n\n${BEAT}`, 1, 1]);
  assert.equal(c.shown(), applied.at(-1)[1]);
  assert.equal(JSON.stringify(store.ledger), before, 'a preview never spends the beat');
  c.settings.injectEnabled = false;
  await c.applyDirectorInjection();
  assert.equal(applied.at(-1)[1], '');
});

test('the interceptor picks the beat for this generation and records it with the reply floor', async () => {
  const { c, store, context, applied } = fixture();
  await c.qianmuDirectorInterceptor([], 0, () => {}, 'normal');
  assert.equal(applied.at(-1)[1], `【眼下的故事】生日前的这一周\n\n${BEAT}`);
  assert.deepEqual(store.ledger.beats.map(beat => [beat.affair, beat.floor, beat.date]), [['a1', 5, '周四']]);
  context.chat.push(msg('林岚', '她把手机扣在桌上。'), msg('阿远', '怎么了？', true));
  await c.qianmuDirectorInterceptor([], 0, () => {}, 'normal');
  assert.equal(applied.at(-1)[1], '【眼下的故事】生日前的这一周', 'two floors later there is no room for another beat');
  await c.qianmuDirectorInterceptor([], 0, () => {}, 'impersonate');
  assert.equal(applied.at(-1)[1], '【眼下的故事】生日前的这一周');
  assert.deepEqual(store.ledger.beats.map(beat => beat.floor), [5]);
  context.chat.splice(5);
  await c.qianmuDirectorInterceptor([], 0, () => {}, 'regenerate');
  assert.equal(applied.at(-1)[1], `【眼下的故事】生日前的这一周\n\n${BEAT}`, 'regenerating that floor gives it again');
  assert.deepEqual(store.ledger.beats.map(beat => beat.floor), [5], 'and replaces, not adds');
});

test('rewinding before the last run drops the volume line; an unconfirmed save injects nothing', async () => {
  const { c, store, context, applied } = fixture();
  context.chat.splice(3);
  await c.applyDirectorInjection();
  assert.equal(applied.at(-1)[1], '', 'the ledger run is withdrawn too, so nothing is left to show');
  context.chat = chatOf(5);
  c.directorUnconfirmedSaves.set(store, { previousValues: new Map() });
  await c.applyDirectorInjection();
  assert.equal(applied.at(-1)[1], '');
});

test('without the extension prompt API the interceptor inserts the same text into the outgoing chat', async () => {
  const { c, store } = fixture({ setter: false });
  const outgoing = chatOf(5);
  await c.qianmuDirectorInterceptor(outgoing, 0, () => {}, undefined);
  assert.equal(outgoing.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(outgoing[4])), { name: 'System', is_user: false, is_system: true, send_date: outgoing[4].send_date, mes: `【眼下的故事】生日前的这一周\n\n${BEAT}`, extra: { type: 'narrator', qianmu_injected: true } });
  assert.equal(store.ledger.beats.length, 1);
});

test('strict post-save injection reports setter failure without changing normal best-effort callers', async () => {
  const { c, context } = fixture();
  context.setExtensionPrompt = () => { throw new Error('setter unavailable'); };
  c.console = { warn: () => {} };
  await c.applyDirectorInjection();
  await assert.rejects(c.applyDirectorInjection({ strict: true }), /setter unavailable/);
});

test('nothing from the old pool reaches the prose: no rehearsals, ripples, people sections, world or read-only extras', async () => {
  const { c, store, applied } = fixture();
  Object.assign(store.plan, {
    quests: [{ title: 'QUEST', description: 'QUEST_ONLY' }], chain_reactions: [{ spark: 'S', chain: 'RIPPLE_ONLY' }],
    character_dynamics: [{ title: 'T', content: 'CHAR_ONLY' }], npc_updates: [{ name: 'N', content: 'NPC_ONLY' }],
    relation_undercurrents: [{ parties: 'P', tension: 'RELATION_ONLY' }], world_updates: [{ title: 'W', content: 'WORLD_ONLY' }],
    parallel_scene: { content: 'PARALLEL_ONLY' }, interlude: { content: 'PHONE_ONLY' }, world_chatter: [{ text: 'CHATTER_ONLY' }],
  });
  store.factions = [{ id: 'f1', name: 'FACTION_ONLY' }];
  store.worldEvents = [{ title: 'EVENT', essence: 'EVENT_ONLY', status: 'active' }];
  c.settings.geopoliticsEnabled = true;
  await c.applyDirectorInjection();
  assert.doesNotMatch(applied.at(-1)[1], /_ONLY/);
  assert.match(applied.at(-1)[1], /^【眼下的故事】生日前的这一周\n\n【此刻浮现】/);
});
