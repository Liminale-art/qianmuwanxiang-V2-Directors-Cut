import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLongLine, currentLongLine, longLineDue, longLineStageDue, parseLongLine, recordLongLine, longLineMarkStale, longLineVolumeText,
  longLinePromptSegment, longLineMessages, renderLongLineRow, personLongLine,
} from '../features/director/qianmu-director-longline.js';
import { emptyLedger, prepareLedgerRun, applyLedgerDelta } from '../features/director/qianmu-director-ledger.js';

const names = { characterNames: ['林岚'], personaNames: ['阿远'] };
const msg = (name, mes, is_user = false) => ({ name, is_user, is_system: false, mes });
const chatOf = count => Array.from({ length: count }, (_, i) => i % 2 ? msg('林岚', `第${i}层`) : msg('阿远', `第${i}层`, true));
const esc = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const reply = JSON.stringify({
  volume: { name: '生日前的一周', heading: '她想在生日那天把话说开，可铺子的事一直压着她。', threads: [{ text: '那家店的订金收据', affairs: ['a1', 'a9'] }, { text: '' }], threshold: '她当面说出那件事。' },
  people: [{ name: '林岚', line: '想离开乐队单飞，还没跟任何人说。' }, { name: '阿远', line: '不该出现的 USER 长线' }, { name: '老周', line: '想把铺子留给小满。' }],
});
const opening = [
  { owner: ['林岚'], title: '订店', horizon: '近', step: '打了电话。' },
  { owner: '老周', title: '修好那台旧收音机', step: '老周拆开后盖。' },
  { owner: ['老周', '小满'], title: '为铺子归谁闹别扭', step: '小满把钥匙放回柜台。' },
];
const runAt = (ledger, chat, ops) => { const p = prepareLedgerRun(ledger, chat); return applyLedgerDelta(p.base, ops, { ...names, anchor: p.anchor }).ledger; };

test('parsing keeps the volume, threads tied to live affairs and every non-USER person, and refuses an empty heading', () => {
  const { value } = parseLongLine('```json\n' + reply + '\n```', { ledgerIds: ['a1'], personaNames: ['阿远'] });
  assert.equal(value.volume.name, '生日前的一周');
  assert.deepEqual(value.volume.threads, [{ text: '那家店的订金收据', affairs: ['a1'] }]);
  assert.deepEqual(value.people.map(item => item.name), ['林岚', '老周']);
  assert.equal(parseLongLine('{"volume":{"name":"空"}}').problem, '长线没有写出眼下的故事要走到哪');
  assert.equal(parseLongLine('不是 JSON').problem, '长线不是有效的 JSON');
});

test('each version is anchored like the ledger: deleting floors falls back to the earlier one, the same point replaces', () => {
  const value = parseLongLine(reply, { ledgerIds: ['a1'] }).value;
  let raw = recordLongLine(null, chatOf(4), value, { reason: 'auto' });
  raw = recordLongLine(raw, chatOf(8), { ...value, volume: { ...value.volume, name: '第二版' } });
  assert.equal(currentLongLine(raw, chatOf(8)).volume.name, '第二版');
  assert.equal(currentLongLine(raw, chatOf(6)).volume.name, '生日前的一周', '删楼回到第二版之前');
  assert.equal(currentLongLine(raw, chatOf(3)), null);
  raw = recordLongLine(raw, chatOf(8), { ...value, volume: { ...value.volume, name: '第三版' } });
  assert.deepEqual(normalizeLongLine(raw).entries.map(entry => entry.volume.name), ['生日前的一周', '第三版']);
  const early = recordLongLine(raw, chatOf(10), value, { anchor: { length: 8, hash: currentLongLine(raw, chatOf(8)).hash } });
  assert.equal(normalizeLongLine(early).entries.at(-1).length, 8, '记在请求发出那一刻的落点');
});

test('due: missing, stale after the intent text changed, or every N director runs since the last version', () => {
  const value = parseLongLine(reply).value;
  assert.equal(longLineDue(null, emptyLedger(), chatOf(4)), false, '还没有推演就不整');
  let ledger = runAt(emptyLedger(), chatOf(2), opening);
  assert.equal(longLineDue(null, ledger, chatOf(2)), true);
  let raw = recordLongLine(null, chatOf(2), value);
  assert.equal(longLineDue(raw, ledger, chatOf(2)), false);
  assert.equal(longLineDue(longLineMarkStale(raw), ledger, chatOf(2)), true);
  for (const count of [4, 6]) ledger = runAt(ledger, chatOf(count), [{ id: 'a1', step: `第${count}层又走一步。` }]);
  assert.equal(longLineDue(raw, ledger, chatOf(6), 2), true);
  assert.equal(longLineDue(raw, ledger, chatOf(6), 3), false);
  assert.equal(longLineDue(raw, ledger, chatOf(6), 0), false, '0 只手动');
  assert.equal(longLineDue(null, ledger, chatOf(6), 0), false, '0 连第一版也不自动整');
  assert.equal(normalizeLongLine(recordLongLine(longLineMarkStale(raw), chatOf(6), value)).stale, undefined, '整过一次就不再算过时');
});

test('what the prose, the director, the review page and the world page each get', () => {
  const entry = normalizeLongLine(recordLongLine(null, chatOf(4), parseLongLine(reply, { ledgerIds: ['a1'] }).value)).entries[0];
  assert.equal(longLineVolumeText(entry), '生日前的一周：她想在生日那天把话说开，可铺子的事一直压着她。');
  const segment = longLinePromptSegment(entry);
  assert.match(segment, /^【长线】\n[^\n]*以正文为准[^\n]*\n眼下的故事：生日前的一周/);
  assert.match(segment, /埋下未收：\n- 那家店的订金收据（a1）\n下一道门槛：她当面说出那件事。\n各人长线：\n- 林岚：想离开乐队单飞/);
  assert.match(renderLongLineRow(entry, esc), /<b>生日前的一周<\/b><p>她想在生日那天/);
  assert.equal(personLongLine(entry, ['老周']), '想把铺子留给小满。');
  assert.equal(personLongLine(entry, ['老周', '小满']), '');
});

test('the request carries intent, script, open affairs and the previous version, with the identity as system', () => {
  const ledger = runAt(emptyLedger(), chatOf(2), opening);
  const previous = normalizeLongLine(recordLongLine(null, chatOf(2), parseLongLine(reply).value)).entries[0];
  const [system, user] = longLineMessages({ reference: 'REF', intent: '【这个故事】\n基调：苦', blueprint: 'SCRIPT', ledger, previous });
  assert.match(system.content, /^## Code of Being\n\n我是千幕/);
  assert.match(user.content, /REF[\s\S]*【这个故事】[\s\S]*【编剧方案】\nSCRIPT[\s\S]*【上一版长线】\n眼下的故事：生日前的一周[\s\S]*【幕后账本】\n还在进行的事：\n- a1 林岚（近·萌发）：订店；最近：打了电话。[\s\S]*【长线】\n整理这个故事的长线/);
  assert.match(user.content, /只交回一个 JSON/);
});

test('a finished Yimu stage redoes the long line early only when a director run came after the current version', () => {
  const value = parseLongLine(reply).value;
  assert.equal(longLineStageDue(null, emptyLedger(), chatOf(2)), false, 'no director run yet');
  let ledger = runAt(emptyLedger(), chatOf(2), opening);
  assert.equal(longLineStageDue(null, ledger, chatOf(2)), true, 'runs but no long line');
  const raw = recordLongLine(null, chatOf(2), value);
  assert.equal(longLineStageDue(raw, ledger, chatOf(2)), false, 'nothing new since this version');
  ledger = runAt(ledger, chatOf(4), [{ id: 'a1', step: '又走一步。' }]);
  assert.equal(longLineStageDue(raw, ledger, chatOf(4)), true);
});
