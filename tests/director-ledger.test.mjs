import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLedger, ledgerAnchor, prepareLedgerRun, currentLedger, applyLedgerDelta, ledgerAffairs,
  ledgerItemProblem, ledgerSections, ledgerPromptSegment,
} from '../features/director/qianmu-director-ledger.js';

const names = { characterNames: ['林岚'], personaNames: ['阿远'] };
const msg = (name, mes, is_user = false) => ({ name, is_user, is_system: false, mes });
const chatOf = count => Array.from({ length: count }, (_, i) => i % 2 ? msg('林岚', `第${i}层`) : msg('阿远', `第${i}层`, true));

function run(ledger, chat, ops, extra = {}) {
  const prepared = prepareLedgerRun(ledger, chat);
  const result = applyLedgerDelta(prepared.base, ops, { ...names, anchor: prepared.anchor, date: '三月初', ...extra });
  return { ...result, mode: prepared.mode };
}

const opening = [
  { owner: ['林岚'], title: '瞒着订下生日那家店', horizon: '近', step: '她给餐厅打了第二通电话，把时间改到周五。' },
  { owner: '老周', title: '修好那台旧收音机', step: '老周拆开后盖，发现少了一枚电子管。' },
  { owner: ['老周', '小满'], title: '为铺子归谁闹别扭', step: '小满把钥匙放回柜台，没有说话。' },
];

test('first run opens affairs with stable ids, owner, first step, floor and story date', () => {
  const chat = chatOf(4);
  const { ledger, report, mode } = run(emptyLedger(), chat, opening);
  assert.equal(mode, 'initial');
  assert.deepEqual(report.opened, ['a1', 'a2', 'a3']);
  const [first] = ledgerAffairs(ledger);
  assert.equal(first.id, 'a1');
  assert.deepEqual(first.owner, ['林岚']);
  assert.equal(first.state, '萌发');
  assert.deepEqual(first.steps, [{ text: opening[0].step, date: '三月初', floor: 3, run: 'r1' }]);
  assert.deepEqual(ledger.runs.map(r => [r.id, r.length]), [['r1', 4]]);
});

test('a later run advances by id, keeps earlier steps and respects the per-person limit', () => {
  let { ledger } = run(emptyLedger(), chatOf(4), opening);
  const next = run(ledger, chatOf(8), [
    { id: 'a1', step: '她把订金收据夹进了笔记本。', state: '上浮', date: '周四' },
    { owner: '老周', title: '去旧货市场找电子管', step: '他一早就出门了。' },
    { owner: '老周', title: '第三件事', step: '这件超出上限。' },
  ]);
  assert.equal(next.mode, 'advance');
  ledger = next.ledger;
  const a1 = ledgerAffairs(ledger).find(a => a.id === 'a1');
  assert.equal(a1.state, '上浮');
  assert.deepEqual(a1.steps.map(s => [s.text, s.date, s.floor]), [[opening[0].step, '三月初', 3], ['她把订金收据夹进了笔记本。', '周四', 7]]);
  assert.deepEqual(next.report.opened, ['a4']);
  assert.match(next.report.rejected[0].reason, /老周 手上的事已到上限 2 件/);
});

test('closing an affair in the same response frees its place before new ones are admitted', () => {
  const { ledger } = run(emptyLedger(), chatOf(4), opening.concat({ owner: '老周', title: '还清欠款', step: '他把钱数了两遍。' }));
  const next = run(ledger, chatOf(6), [
    { owner: '老周', title: '新的打算', step: '他在门口贴了转让告示。' },
    { id: 'a4', state: '落定', step: '欠款还清了。' },
  ]);
  assert.deepEqual(next.report.opened, ['a5']);
  assert.equal(ledgerAffairs(next.ledger).find(a => a.id === 'a4').state, '落定');
});

test('rerunning at the same story point replaces the previous run instead of stacking on it', () => {
  const chat = chatOf(6);
  const first = run(emptyLedger(), chat, opening);
  const again = run(first.ledger, chat, [{ owner: ['林岚'], title: '另一种打算', step: '她把请柬撕成两半。' }]);
  assert.equal(again.mode, 'reroll');
  const views = ledgerAffairs(again.ledger);
  assert.deepEqual(views.map(v => v.title), ['另一种打算']);
  assert.deepEqual(again.ledger.runs.map(r => r.length), [6]);
});

test('deleting floors before a run withdraws everything that run wrote; later edits to older floors do not', () => {
  const first = run(emptyLedger(), chatOf(4), opening);
  const second = run(first.ledger, chatOf(8), [{ id: 'a1', step: '她把收据夹进笔记本。' }, { owner: '小满', title: '偷偷报名', step: '她填好了表。' }]);
  const deleted = currentLedger(second.ledger, chatOf(6));
  assert.deepEqual(deleted.dropped, ['r2']);
  const views = ledgerAffairs(deleted.ledger);
  assert.equal(views.length, 3);
  assert.equal(views.find(v => v.id === 'a1').steps.length, 1);

  const edited = chatOf(8); edited[2] = msg('阿远', '改过错字的第2层', true);
  assert.deepEqual(currentLedger(second.ledger, edited).dropped, []);
  const swiped = chatOf(8); swiped[7] = msg('林岚', '换了一个 swipe');
  assert.deepEqual(currentLedger(second.ledger, swiped).dropped, ['r2']);
  assert.deepEqual(currentLedger(second.ledger, chatOf(3)).dropped, ['r2', 'r1']);
  assert.equal(ledgerAffairs(currentLedger(second.ledger, chatOf(3)).ledger).length, 0);
});

test('Qianmu injection floors do not move the story point', () => {
  const chat = chatOf(4), injected = [...chat, { name: 'System', is_system: true, mes: '注入', extra: { qianmu_injected: true } }];
  assert.deepEqual(ledgerAnchor(injected), ledgerAnchor(chat));
});

test('marking an affair 待浮现 needs outward signs; otherwise the state is left alone', () => {
  const { ledger } = run(emptyLedger(), chatOf(4), opening);
  const next = run(ledger, chatOf(6), [{ id: 'a2', state: '待浮现' }, { id: 'a1', state: '待浮现', ways: ['手机亮了一下，她扫一眼就扣了过去。'], known: ['林岚'], gates: { present: ['林岚'], after: ['a9'] } }]);
  const views = ledgerAffairs(next.ledger);
  assert.equal(views.find(v => v.id === 'a2').state, '萌发');
  const a1 = views.find(v => v.id === 'a1');
  assert.equal(a1.state, '待浮现');
  assert.deepEqual(a1.gates, { present: ['林岚'], after: [] });
  assert.match(next.report.rejected[0].reason, /缺少迹象/);
});

test('item problems: USER never owns an affair, new ones need a title and first step, empty updates are not changes', () => {
  assert.match(ledgerItemProblem({ owner: ['阿远'], title: 't', step: 's' }, names), /USER/);
  assert.match(ledgerItemProblem({ owner: ['阿远', '林岚'], title: 't', step: 's' }, names), /USER/);
  assert.match(ledgerItemProblem({ owner: ['老周'], title: '修收音机' }, names), /第一步/);
  assert.match(ledgerItemProblem({ owner: ['老周'], title: 't', step: 's', state: '落定' }, names), /萌发、上浮或待浮现/);
  assert.match(ledgerItemProblem({ id: 'a1' }, { ...names, ledgerIds: ['a1'] }), /没有交回任何变化/);
  assert.equal(ledgerItemProblem({ id: 'a1', state: '搁置' }, { ...names, ledgerIds: ['a1'] }), '');
});

test('the current world page sections are projected from open affairs', () => {
  const { ledger } = run(emptyLedger(), chatOf(4), opening);
  const sections = ledgerSections(ledger, names);
  assert.deepEqual(sections.character_dynamics.map(i => [i.name, i.title, i.content, i.ledgerId]), [['林岚', opening[0].title, opening[0].step, 'a1']]);
  assert.deepEqual(sections.npc_updates.map(i => [i.name, i.content]), [['老周', opening[1].step]]);
  assert.deepEqual(sections.relation_undercurrents.map(i => [i.parties, i.tension, i.drift]), [[['老周', '小满'], opening[2].title, opening[2].step]]);
});

test('prompt segment: empty ledger asks for an opening set; otherwise lists open affairs with ids and counts', () => {
  assert.match(ledgerPromptSegment(emptyLedger(), names), /至少 3 件，其中至少 1 件属于 CHAR/);
  const { ledger } = run(emptyLedger(), chatOf(4), opening.concat({ owner: '小满', title: '已经结束的事', step: 's' }));
  const closed = run(ledger, chatOf(6), [{ id: 'a4', state: '落定' }]).ledger;
  const text = ledgerPromptSegment(closed, names);
  assert.match(text, /"id":"a1"/);
  assert.doesNotMatch(text, /已经结束的事/);
  assert.match(text, /林岚 1\/4；老周 1\/2；老周、小满 1\/2/);
  assert.match(text, /上次推演停在第 5 层/);
});
