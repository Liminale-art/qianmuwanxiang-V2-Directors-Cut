import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyLedger, prepareLedgerRun, applyLedgerDelta, ledgerPromptSegment, currentLedger } from '../features/director/qianmu-director-ledger.js';
import { scheduleBeat, beatFloor, beatText, BEAT_COOLDOWN } from '../features/director/qianmu-director-beat.js';

const names = { characterNames: ['林岚'], personaNames: ['阿远'] };
const msg = (name, mes, is_user = false) => ({ name, is_user, is_system: false, mes });
const chatOf = (count, say = i => `第${i}层`) => Array.from({ length: count }, (_, i) => i % 2 ? msg('林岚', say(i)) : msg('阿远', say(i), true));

function run(ledger, chat, ops) {
  const prepared = prepareLedgerRun(ledger, chat);
  return applyLedgerDelta(prepared.base, ops, { ...names, anchor: prepared.anchor, date: '三月初', ripePerRun: 3 }).ledger;   // 夹具一次标三件待浮现：按紧凑的上限
}

// 三件待浮现的事：林岚的（优先 1）、老周的、老周与小满之间的；另有一件没标待浮现的。
const ripe = [
  { owner: ['林岚'], title: '瞒着订下生日那家店', state: '待浮现', priority: 1, step: '她给餐厅打了第二通电话。', ways: ['手机亮了一下，她扫了一眼就扣了过去。', '她把一张收据折好塞进外套口袋。'], known: ['林岚'] },
  { owner: ['老周'], title: '修好那台旧收音机', state: '待浮现', step: '老周拆开后盖，发现少了一枚电子管。', ways: ['铺子里传出一阵断续的电流声。'] },
  { owner: ['老周', '小满'], title: '为铺子归谁闹别扭', state: '待浮现', step: '小满把钥匙放回柜台。', ways: ['小满进门时没跟老周打招呼。'], gates: { present: ['小满'] } },
  { owner: ['小满'], title: '准备转学考试', step: '她借了一摞旧卷子。' },
];
const seeded = () => run(emptyLedger(), chatOf(4), ripe);
const give = (ledger, chat, extra = {}) => scheduleBeat(ledger, chat, { ...names, ...extra });

test('the reply floor follows the generation type, and impersonation or quiet calls get no beat', () => {
  const chat = chatOf(5);
  assert.equal(beatFloor(chat, 'normal'), 5);
  assert.equal(beatFloor(chat, 'swipe'), 4);
  assert.equal(beatFloor(chat, 'continue'), 4);
  assert.equal(beatFloor(chat.concat({ ...msg('System', '注入'), extra: { qianmu_injected: true } }), undefined), 5, 'injected rows are not story floors');
  for (const type of ['impersonate', 'quiet']) assert.deepEqual(give(seeded(), chat, { type }), { floor: 5, picks: [], text: '', ledger: null, changed: false });
});

test('one ripe affair is given at a time, ranked by priority, with the fixed wording', () => {
  const result = give(seeded(), chatOf(5));
  assert.deepEqual(result.picks.map(pick => pick.view.id), ['a1']);
  assert.equal(result.text, '【此刻浮现】（可以不用；用就只浮出这一点，不点破）\n- 林岚：手机亮了一下，她扫了一眼就扣了过去。\n  实情：瞒着订下生日那家店。只有林岚知道；旁人与 {{user}} 只看得到表现。');
  assert.deepEqual(result.ledger.beats, [{ affair: 'a1', floor: 5, way: '手机亮了一下，她扫了一眼就扣了过去。' }]);
  assert.equal(result.changed, true);
  assert.equal(give(run(emptyLedger(), chatOf(4), ripe.slice(3)), chatOf(5)).text, '', 'nothing ripe means nothing is forced');
});

test('frequency, per-affair cooldown and two-at-once for different people', () => {
  let ledger = give(seeded(), chatOf(5)).ledger;                       // 第 5 层给了 a1
  assert.equal(give(ledger, chatOf(7)).picks.length, 0, 'within 4 floors of the last beat nothing is given');
  const at9 = give(ledger, chatOf(9));
  assert.deepEqual(at9.picks.map(pick => pick.view.id), ['a2'], 'a1 is cooling down, so the next ripe affair goes');
  ledger = at9.ledger;
  const at17 = give(ledger, chatOf(17, i => i === 15 ? '小满推门进来' : `第${i}层`));
  assert.deepEqual(at17.picks.map(pick => pick.view.id), ['a1', 'a3'], 'eight quiet floors allow two, from different people; 小满 has not shown yet, so the shared affair goes before 老周 alone');
  assert.equal(at17.picks[0].way, '她把一张收据折好塞进外套口袋。', 'ways rotate through what the ledger offers');
  assert.ok(5 + BEAT_COOLDOWN <= 17);
});

test('hard gates: people who must be present, and affairs that must have shown first', () => {
  const opened = run(emptyLedger(), chatOf(4), [ripe[2], ripe[1]]);
  const ledger = run(opened, chatOf(5), [{ id: 'a2', gates: { after: ['a1'] } }]);
  assert.equal(give(ledger, chatOf(5)).picks.length, 0, 'a3 needs 小满 in the scene and a2 waits for a1');
  assert.deepEqual(give(ledger, chatOf(5, i => i === 3 ? '小满在门口站了一会儿' : `第${i}层`)).picks.map(pick => pick.view.title), ['为铺子归谁闹别扭']);
  const shown = run(ledger, chatOf(6), [{ id: 'a1', state: '浮现', step: '小满终于开口。' }]);
  assert.deepEqual(give(shown, chatOf(7)).picks.map(pick => pick.view.id), ['a2']);
});

test('what the user just said moves a matching affair ahead of an earlier one of the same priority', () => {
  const ledger = run(emptyLedger(), chatOf(4), [{ ...ripe[1] }, { owner: ['阿芳'], title: '退掉租下的摊位', state: '待浮现', step: '她去找了房东。', ways: ['摊位上的货少了一半。'] }]);
  assert.deepEqual(give(ledger, chatOf(5)).picks.map(pick => pick.view.id), ['a1']);
  assert.deepEqual(give(ledger, chatOf(5, i => i === 4 ? '最近阿芳怎么样了？' : `第${i}层`)).picks.map(pick => pick.view.id), ['a2']);
  assert.deepEqual(give(ledger, chatOf(5, i => i === 4 ? '摊位是不是退掉了' : `第${i}层`)).picks.map(pick => pick.view.id), ['a2'], 'two shared character pairs from the title count');
});

test('regenerating or swiping the same floor replaces its beat; continuing reuses it', () => {
  const first = give(seeded(), chatOf(5));
  const again = give(first.ledger, chatOf(5), { type: 'regenerate' });
  assert.deepEqual(again.ledger.beats.map(beat => [beat.affair, beat.floor]), [['a1', 5]], 'the same floor is given again, not twice');
  const landed = chatOf(6);
  const swipe = give(again.ledger, landed, { type: 'swipe' });
  assert.equal(swipe.floor, 5);
  assert.deepEqual(swipe.ledger.beats.map(beat => beat.floor), [5]);
  const cont = give(again.ledger, landed, { type: 'continue' });
  assert.equal(cont.text, first.text);
  assert.equal(cont.ledger, null, 'continuing writes nothing');
});

test('deleted floors take their beats with them, and the next run reconciles the rest', () => {
  const given = give(seeded(), chatOf(5)).ledger;
  assert.equal(currentLedger(given, chatOf(5)).ledger.beats.length, 0, 'a beat whose reply never landed is not counted');
  assert.equal(currentLedger(given, chatOf(6)).ledger.beats.length, 1);
  const segment = ledgerPromptSegment(prepareLedgerRun(given, chatOf(8)).base, names);
  assert.match(segment, /这几件事的表现交给过正文[\s\S]*- a1 第 5 层：手机亮了一下/);
  const prepared = prepareLedgerRun(given, chatOf(8));
  const { ledger, report } = applyLedgerDelta(prepared.base, [{ id: 'a1', state: '浮现', step: '他看见了那张收据。' }], { ...names, anchor: prepared.anchor });
  assert.deepEqual(report.shown, ['a1']);
  assert.deepEqual(ledger.beats[0].check, { run: 'r2', used: true });
  assert.doesNotMatch(ledgerPromptSegment(ledger, names), /交给过正文/, 'a checked beat is not asked about again');
  const reroll = prepareLedgerRun(ledger, chatOf(8));
  assert.equal(reroll.base.beats[0].check, undefined, 'rerolling the run that checked it reopens the question');
  const unused = applyLedgerDelta(reroll.base, [], { ...names, anchor: reroll.anchor });
  assert.deepEqual([unused.report.shown, unused.report.unused], [[], ['a1']]);
  assert.equal(currentLedger(unused.ledger, chatOf(5)).ledger.beats.length, 0, 'deleting back past the floor drops the beat');
});

test('when USER knows the cause, the wording no longer claims USER only sees the surface', () => {
  const text = beatText([{ view: { owner: ['林岚'], known: ['林岚', '阿远'], title: '订店。' }, way: '她笑了笑。' }], names);
  assert.match(text, /只有林岚、阿远知道；其他人只看得到表现。/);
});
