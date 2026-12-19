import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLedger, prepareLedgerRun, applyLedgerDelta, ledgerAffairs, ledgerUserPatch, ledgerPromptSegment, currentLedger, isOpenAffair,
} from '../features/director/qianmu-director-ledger.js';
import { scheduleBeat } from '../features/director/qianmu-director-beat.js';
import { ledgerWindow, renderLedgerGroups, LEDGER_HIDDEN_TITLE } from '../features/director/qianmu-director-window.js';

const names = { characterNames: ['林岚'], personaNames: ['阿远'] };
const msg = (name, mes, is_user = false) => ({ name, is_user, is_system: false, mes });
const chatOf = count => Array.from({ length: count }, (_, i) => i % 2 ? msg('林岚', `第${i}层`) : msg('阿远', `第${i}层`, true));
const esc = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

function run(ledger, chat, ops) {
  const prepared = prepareLedgerRun(ledger, chat);
  return applyLedgerDelta(prepared.base, ops, { ...names, anchor: prepared.anchor, date: '三月初' }).ledger;
}
const opening = [
  { owner: ['林岚'], title: '瞒着订下生日那家店', step: '她给餐厅打了第二通电话。', state: '待浮现', ways: ['手机亮了一下，她扫了一眼就扣了过去。'] },
  { owner: '老周', title: '修好那台旧收音机', step: '老周拆开后盖，发现少了一枚电子管。' },
  { owner: ['老周', '小满'], title: '为铺子归谁闹别扭', step: '小满把钥匙放回柜台，没有说话。' },
];
const view = (ledger, id) => ledgerAffairs(ledger).find(item => item.id === id);
const patch = (ledger, id, change) => ledgerUserPatch(ledger, id, change, { floor: 3, at: '2026-12-17T00:00:00.000Z' });

test('user edit, hold, resume, veto and restore are user patches folded into the affair', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening);
  let result = patch(ledger, 'a1', { title: '偷偷订好生日那家店' });
  assert.equal(result.changed, true);
  ledger = result.ledger;
  assert.equal(view(ledger, 'a1').title, '偷偷订好生日那家店');
  assert.equal(view(ledger, 'a1').edited, true);

  ledger = patch(ledger, 'a1', { hold: true }).ledger;
  assert.equal(view(ledger, 'a1').state, '搁置');
  assert.equal(view(ledger, 'a1').held, true);
  ledger = patch(ledger, 'a1', { hold: false }).ledger;
  assert.equal(view(ledger, 'a1').state, '待浮现', '继续回到搁置前的状态');

  ledger = patch(ledger, 'a2', { vetoed: true }).ledger;
  assert.equal(isOpenAffair(view(ledger, 'a2')), false);
  ledger = patch(ledger, 'a2', { vetoed: false }).ledger;
  assert.equal(isOpenAffair(view(ledger, 'a2')), true);

  assert.equal(patch(ledger, 'a1', { title: '  ' }).problem, '这一句不能为空');
  assert.equal(patch(ledger, 'a1', { hold: false }).changed, false, '没搁置的事不能继续');
  assert.equal(patch(ledger, 'a9', { hold: true }).problem, '这件事已经不在了');
});

test('resuming an affair the director had paused moves it back to in progress', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening);
  ledger = run(ledger, chatOf(6), [{ id: 'a2', state: '搁置', step: '电子管一时找不到，先放着。' }]);
  ledger = patch(ledger, 'a2', { hold: false }).ledger;
  assert.equal(view(ledger, 'a2').state, '上浮');
  assert.equal(view(ledger, 'a2').held, false);
});

test('user patches survive rolling back later runs, but go with the run that opened the affair', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening);
  ledger = run(ledger, chatOf(6), [{ owner: '老周', title: '去旧货市场', step: '他一早出门。' }]);
  ledger = patch(ledger, 'a1', { title: '偷偷订好生日那家店' }).ledger;
  ledger = patch(ledger, 'a4', { vetoed: true }).ledger;
  const { ledger: rolled } = currentLedger(ledger, chatOf(5));   // 删楼回到第二次推演之前
  assert.deepEqual(rolled.runs.map(item => item.id), ['r1']);
  assert.equal(view(rolled, 'a1').title, '偷偷订好生日那家店');
  assert.equal(view(rolled, 'a4'), undefined, '只剩用户改动的事随开出它的推演一起撤回');
});

test('the director cannot touch held affairs, cannot reopen vetoed ones and is told about both', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening);
  ledger = patch(ledger, 'a1', { hold: true }).ledger;
  ledger = patch(ledger, 'a1', { title: '偷偷订好生日那家店' }).ledger;
  ledger = patch(ledger, 'a2', { vetoed: true }).ledger;
  const segment = ledgerPromptSegment(ledger, names);
  assert.match(segment, /"user_held":true/);
  assert.match(segment, /"user_edited":true/);
  assert.match(segment, /user_held 为 true 的是用户搁置的事/);
  assert.match(segment, /用户否掉了下面这些事，不要再开出来[^\n]*\n- 老周：修好那台旧收音机/);
  assert.doesNotMatch(segment, /"id":"a2"/);

  const prepared = prepareLedgerRun(ledger, chatOf(6));
  const { ledger: next, report } = applyLedgerDelta(prepared.base, [
    { id: 'a1', state: '上浮', step: '她又打了一通电话。' },
    { owner: '老周', title: '修好那台旧收音机', step: '又开出来。' },
  ], { ...names, anchor: prepared.anchor });
  assert.deepEqual(report.rejected.map(item => item.reason), ['用户搁置了这件事', '用户否掉过这件事']);
  assert.equal(view(next, 'a1').state, '搁置');
  assert.deepEqual(report.opened, []);
});

test('held and vetoed affairs are never scheduled for the prose', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening);
  assert.equal(scheduleBeat(ledger, chatOf(4), names).picks.length, 1);
  assert.equal(scheduleBeat(patch(ledger, 'a1', { hold: true }).ledger, chatOf(4), names).picks.length, 0);
  assert.equal(scheduleBeat(patch(ledger, 'a1', { vetoed: true }).ledger, chatOf(4), names).picks.length, 0);
});

test('the window groups by person, keeps closed and vetoed affairs under 已过去 and lists given beats', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening.concat({ owner: '老周', title: '还清欠款', step: '他把钱数了两遍。' }));
  ledger = scheduleBeat(ledger, chatOf(4), names).ledger;          // 第 4 层给了 a1 一拍
  ledger = run(ledger, chatOf(6), [{ id: 'a1', state: '浮现', step: '她把手机扣了过去。' }, { id: 'a4', state: '落定', step: '欠款还清了。' }]);
  ledger = patch(ledger, 'a2', { vetoed: true }).ledger;
  const window = ledgerWindow(ledger, chatOf(6), names);
  assert.deepEqual(window.character.map(group => group.owner), [['林岚']]);
  assert.deepEqual(window.npc.map(group => [group.owner, group.open.length, group.past.map(item => item.id)]), [[['老周'], 0, ['a4', 'a2']]]);
  assert.deepEqual(window.relation.map(group => group.owner), [['老周', '小满']]);
  assert.deepEqual(window.character[0].open[0].beats.map(beat => [beat.floor, beat.check?.used]), [[4, true]]);

  const html = renderLedgerGroups(window.npc, 'npc', { esc });
  assert.match(html, /已过去 2/);
  assert.match(html, /data-state="否掉">否掉</);
  assert.match(html, /data-ledger-act="restore"/);
  assert.doesNotMatch(html, /data-ledger-act="veto"/);
  const character = renderLedgerGroups(window.character, 'character', { esc });
  assert.match(character, /给过正文/);
  assert.match(character, /第 4 层/);
  assert.match(character, /用上/);
});

test('揭晓前不看 hides affairs that have not surfaced yet, but not the ones already shown', () => {
  let ledger = run(emptyLedger(), chatOf(4), opening);
  ledger = run(ledger, chatOf(6), [{ id: 'a2', state: '浮现', step: '收音机响了。' }]);
  const window = ledgerWindow(ledger, chatOf(6), { ...names, spoilerGuard: true });
  assert.equal(window.character[0].open[0].hidden, true);
  assert.equal(window.npc[0].open[0].hidden, false);
  const html = renderLedgerGroups(window.character, 'character', { esc });
  assert.match(html, new RegExp(LEDGER_HIDDEN_TITLE));
  assert.doesNotMatch(html, /瞒着订下生日那家店|第二通电话|手机亮了一下/);
  assert.doesNotMatch(html, /data-ledger-act="edit"/);
  assert.match(html, /data-ledger-act="hold"/);
});
