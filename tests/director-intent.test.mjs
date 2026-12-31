import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIntent, updateIntent, intentParams, intentPromptSegment, renderIntentFields, directorPromptWithGrowth } from '../features/director/qianmu-director-intent.js';
import { emptyLedger, prepareLedgerRun, applyLedgerDelta, ledgerAffairs, ledgerPromptSegment } from '../features/director/qianmu-director-ledger.js';
import { scheduleBeat } from '../features/director/qianmu-director-beat.js';

const esc = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const names = { characterNames: ['林岚'], personaNames: ['阿远'] };
const msg = (name, mes, is_user = false) => ({ name, is_user, is_system: false, mes });
const chatOf = count => Array.from({ length: count }, (_, i) => i % 2 ? msg('林岚', `第${i}层`) : msg('阿远', `第${i}层`, true));

test('intent defaults, unknown values and the program parameters each choice maps to', () => {
  assert.deepEqual(normalizeIntent(null), { tone: '', wish: '', avoid: '', pace: '适中', frequency: '适中', spoilerGuard: false, growthReference: false });
  assert.equal(normalizeIntent({ pace: '飞快', frequency: '常常' }).pace, '适中');
  assert.deepEqual(intentParams({ pace: '慢热', frequency: '少' }), { stepsPerRun: 2, ripePerRun: 1, interval: 6, spoilerGuard: false });
  assert.deepEqual(intentParams({ pace: '紧凑', frequency: '多', spoilerGuard: true }), { stepsPerRun: 4, ripePerRun: 3, interval: 3, spoilerGuard: true });
  const result = updateIntent({ tone: '安静' }, { frequency: '多' });
  assert.equal(result.changed, true); assert.equal(result.writing, false);
  assert.equal(updateIntent(result.intent, { avoid: '不要有人死去' }).writing, true);
  assert.equal(updateIntent(result.intent, { frequency: '多' }).changed, false);
});

test('only the three written items reach the director, and only when one of them is filled', () => {
  assert.equal(intentPromptSegment({ pace: '紧凑', spoilerGuard: true }), '');
  const segment = intentPromptSegment({ tone: '日常里带一点苦', wish: '这一卷走到她肯开口说出那件事', avoid: '不要三角恋', frequency: '多' });
  assert.match(segment, /^【这个故事】\n/);
  assert.match(segment, /基调：日常里带一点苦\n长线愿望：这一卷走到她肯开口说出那件事\n不要的走向：不要三角恋$/);
  assert.match(segment, /比下面的编剧方案优先/);
  assert.doesNotMatch(segment, /紧凑|多|揭晓/);
});

test('the card escapes what the user wrote and marks the current choices', () => {
  const html = renderIntentFields({ tone: '<b>夜</b>', pace: '慢热', spoilerGuard: true }, esc);
  assert.match(html, /&lt;b&gt;夜&lt;\/b&gt;/);
  assert.match(html, /data-intent="pace" data-value="慢热">慢热/);
  assert.match(html, /aria-checked="true" data-intent="pace" data-value="慢热"/);
  assert.match(html, /aria-checked="true" data-intent="frequency" data-value="适中"/);
  assert.equal(normalizeIntent({growthReference: 'true'}).growthReference, false);
  const selected = updateIntent({}, {growthReference: true});
  assert.equal(selected.writing, false);
  assert.equal(intentPromptSegment(selected.intent), '');
  assert.doesNotMatch(html, /sd-intent-growth" checked/);
  assert.match(renderIntentFields(selected.intent, esc), /sd-intent-growth" checked> 推演时参考年轮/);
  assert.match(html, /sd-intent-spoiler" checked/);
});

test('a director reference gives way to the full request budget and never duplicates other sources', () => {
  const growth = {text: '<yimu_growth>交出钥匙。</yimu_growth>', quotes: ['交出钥匙。'], current: () => true};
  const parts = ['参考资料','用户愿望','输出要求'];
  const base = parts.join('\n\n');
  const build = (system, limit) => directorPromptWithGrowth(parts, growth, system, text => text.length <= limit);
  assert.deepEqual(build('',base.length),{prompt:base});
  assert.deepEqual(build('交出钥匙。',100),{prompt:base});
  const withGrowth = build('',100);
  assert.equal(withGrowth.prompt.replace('\n\n'+growth.text,''),base);
  assert.equal(withGrowth.current(),true);
  growth.current = () => false;
  assert.deepEqual(build('',100),{prompt:base});
});

test('pace caps how many affairs a run may newly mark 待浮现; the rest keep their state', () => {
  const ways = ['她看了一眼手机。'];
  const opening = [1, 2, 3].map(i => ({ owner: i === 1 ? '林岚' : `配角${i}`, title: `第${i}件事`, step: '开了头。' }));
  const first = prepareLedgerRun(emptyLedger(), chatOf(2));
  const base = applyLedgerDelta(first.base, opening, { ...names, anchor: first.anchor }).ledger;
  const next = prepareLedgerRun(base, chatOf(4));
  const marks = ['a1', 'a2', 'a3'].map(id => ({ id, state: '待浮现', ways }));
  const slow = applyLedgerDelta(next.base, marks, { ...names, anchor: next.anchor, ripePerRun: 1 });
  assert.deepEqual(ledgerAffairs(slow.ledger).map(view => view.state), ['待浮现', '萌发', '萌发']);
  assert.equal(slow.report.rejected.filter(item => /本轮新标待浮现已满 1 件/.test(item.reason)).length, 2);
  const brisk = applyLedgerDelta(next.base, marks, { ...names, anchor: next.anchor, ripePerRun: 3 });
  assert.deepEqual(ledgerAffairs(brisk.ledger).map(view => view.state), ['待浮现', '待浮现', '待浮现']);
  assert.match(ledgerPromptSegment(base, { ...names, stepsPerRun: 2, ripePerRun: 1 }), /本轮至多 2 件事各走一步，至多 1 件新标为待浮现。/);
});

test('浮现频率 sets the spacing between beats', () => {
  const first = prepareLedgerRun(emptyLedger(), chatOf(2));
  let ledger = applyLedgerDelta(first.base, [
    { owner: '林岚', title: '订下那家店', step: '打了电话。', state: '待浮现', ways: ['手机亮了一下。'] },
    { owner: '老周', title: '修收音机', step: '拆开后盖。', state: '待浮现', ways: ['桌上多了一把螺丝刀。'] },
  ], { ...names, anchor: first.anchor }).ledger;
  ledger = scheduleBeat(ledger, chatOf(2), names).ledger;                       // 第 2 层给了第一拍
  assert.equal(scheduleBeat(ledger, chatOf(5), { ...names, interval: 3 }).picks.length, 1, '多：隔 3 层就能再给');
  assert.equal(scheduleBeat(ledger, chatOf(5), { ...names, interval: 4 }).picks.length, 0, '适中：隔 3 层还不够');
  assert.equal(scheduleBeat(ledger, chatOf(7), { ...names, interval: 6 }).picks.length, 0, '少：隔 5 层还不够');
});
