// 角色记忆（亲历片段）：数据规则（按段替换、后来才明白、名单）、总结里的要求与解析（记谁）、生成前挑选（在场、触景、心境、褪色、冷却）、页面分组。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, applyOperation, validateDocument, DEFAULTS, validateSettings } from '../yimu/contract.mjs';
import { tracked, carryRecollect, mergeRecollect, trimRecollect, RECOLLECT_KEEP, RECOLLECT_LIMITS } from '../yimu/recollect-contract.mjs';
import { recollectWarmth, cooldownOf, SINK_FLOORS, WARM_FLOORS, sameName, canonicalName, laterText, sceneDate, recollectAsk, parseRecollect, recollectInjection, recollectPeople, recollectDue, recollectTask, recollectEvery, recollectCaps, RECOLLECT_WINDOW, FADE_FLOORS, RECALL_COOLDOWN } from '../yimu/recollect-core.mjs';
import { recollectGroups } from '../yimu/recollect-view.mjs';

const binding = { avatar: 'Rec.png', file: 'Rec-chat', integrity: 'rec_identity' };
const names = { char: '林夏', user: '小满' };
let seq = 0;
const apply = (doc, op) => applyOperation(doc, { id: `op_${++seq}`, at: 1000 + seq, ...op }).document;
const fresh = () => ({ ...createDocument(binding), enabled: true });
const frag = (who, floor, extra = {}) => ({ who, text: `${who}在第${floor}层记得的事。`, gist: `${who}的大意${floor}`, strength: 3, cues: [], with: [], floor, ...extra });
const record = (doc, start, end, items, extra = {}) => apply(doc, { type: 'memRecord', range: { start, end }, items, later: [], seen: [], ...extra });

test('settings: off by default, at most 3 fragments a round, bounded', () => {
    assert.deepEqual([DEFAULTS.recollect, DEFAULTS.recollectMax], [false, 3]);
    assert.deepEqual(validateSettings({ recollect: true, recollectMax: 5 }), { recollect: true, recollectMax: 5 });
    assert.throws(() => validateSettings({ recollectMax: 0 }), /超出范围/);
});

test('every N floors: blank follows the summary; set, it stores alone over the settled floors since the last read, and remembers where it read to', () => {
    assert.equal(DEFAULTS.recollectFloors, 0);
    assert.deepEqual(validateSettings({ recollectFloors: 3 }), { recollectFloors: 3 });
    assert.throws(() => validateSettings({ recollectFloors: -1 }), /超出范围/);
    const on = { ...DEFAULTS, recollect: true, recollectFloors: 3 };
    assert.equal(recollectEvery({ ...on, recollectFloors: 0 }), 0, '留空：跟着总结');
    assert.equal(recollectEvery({ ...on, recollect: false }), 0, '私忆关着：不存录');
    assert.equal(recollectAsk(on, names, fresh(), { alone: true }).protocol.startsWith('输出一个JSON对象'), true);
    let doc = fresh();
    assert.equal(recollectDue(doc, on, 3), null, '最新一层不算，只有两层：未到');
    assert.deepEqual(recollectDue(doc, on, 4), { start: 1, end: 3 });
    doc = record(doc, 1, 3, []);
    assert.equal(doc.recollect.readTo, 3, '没拾到也记下读到哪');
    assert.equal(validateDocument(doc).recollect.readTo, 3);
    assert.equal(recollectDue(doc, on, 6), null);
    assert.deepEqual(recollectDue(doc, on, 7), { start: 4, end: 6 });
    assert.deepEqual(recollectDue(fresh(), on, 200), { start: 200 - 1 - RECOLLECT_WINDOW + 1, end: 199 }, '很久没存录：只读最近一段');
    assert.equal(carryRecollect(doc.recollect, 2).readTo, 2, '续接：进度不超过续接点');
    const messages = [1, 2, 3, 4].map(n => ({ name: n % 2 ? '林夏' : '小满', is_user: n % 2 === 0, mes: `第${n}层正文` }));
    const prompt = recollectTask(on, names, fresh(), messages, { start: 2, end: 3 });
    assert.match(prompt, /私忆存录/);
    assert.match(prompt, /第2层正文/);
    assert.doesNotMatch(prompt, /第1层正文|第4层正文/);
    assert.match(prompt, /"floor":3/);
    assert.match(prompt, /这一段共 2 层，每人至多 1 条/);
    const withSlice = recollectTask(on, names, { entries: [{ kind: 'summary', status: 'active', source: { start: 1, end: 1 }, title: '雨夜', text: '两人在屋檐下避雨。' }] }, messages, { start: 2, end: 3 });
    assert.match(withSlice, /此前的经过（只作背景，不从这里拾）：\{"title":"雨夜","text":"两人在屋檐下避雨。"\}/);
});

test('a batch replaces what it had in its range (hand-written ones stay), notes go onto older fragments only, and appearances count towards 常驻', () => {
    let doc = record(fresh(), 1, 10, [frag('林夏', 3, { feels: ['哀'], cues: ['栀子花香'] })], { seen: ['林夏', '阿青'] });
    const old = doc.recollect.fragments[0];
    assert.equal(tracked(doc.recollect, '阿青', names), false, '只出现过一批：还是待定');
    doc = apply(doc, { type: 'memEdit', who: '林夏', text: '我自己写下的一段。', floor: 5 });
    doc = record(doc, 11, 20, [frag('阿青', 12)], { later: [{ id: old.id, text: '后来才明白那天她是在等人。', floor: 15 }, { id: 'nope', text: '不存在的不加', floor: 15 }], seen: ['阿青'] });
    assert.equal(tracked(doc.recollect, '阿青', names), true, '两批都出现：常驻');
    assert.deepEqual(doc.recollect.fragments.find(item => item.id === old.id).later.map(note => note.text), ['后来才明白那天她是在等人。']);
    // 重新总结 1–10 层：自动的那条换掉，手写的留着；11–20 层的注随 11–20 层重做才去。
    doc = record(doc, 1, 10, [frag('林夏', 4)], { seen: ['林夏'] });
    assert.deepEqual(doc.recollect.fragments.map(item => [item.who, item.floor, Boolean(item.own)]), [['林夏', 4, false], ['林夏', 5, true], ['阿青', 12, false]]);
    doc = record(doc, 11, 20, [], { seen: [] });
    assert.deepEqual(doc.recollect.fragments.map(item => item.floor), [4, 5]);
    assert.throws(() => record(doc, 21, 30, [frag('林夏', 40)]), /不在本次总结范围/);
    // 名单：不记盖过出现次数，常驻与不记互斥。
    doc = apply(doc, { type: 'memPerson', name: '阿青', mute: true });
    assert.equal(tracked(doc.recollect, '阿青', names), false);
    doc = apply(doc, { type: 'memPerson', name: '阿青', pin: true });
    assert.deepEqual([tracked(doc.recollect, '阿青', names), doc.recollect.people.find(p => p.name === '阿青').mute], [true, undefined]);
    assert.equal(tracked(doc.recollect, '小满', names), true, '用户一直记');
    assert.doesNotThrow(() => validateDocument(doc));
    // 清空记忆一并清掉。
    assert.equal(apply(doc, { type: 'purge', scope: 'all', expectedRevision: doc.revision }).recollect, undefined);
});

test('continuation carries fragments and notes before the cutoff; a backup merge adds what is missing', () => {
    let doc = record(fresh(), 1, 10, [frag('林夏', 3)], { seen: ['林夏'] });
    const id = doc.recollect.fragments[0].id;
    doc = record(doc, 11, 20, [frag('林夏', 14)], { later: [{ id, text: '后来才知道。', floor: 18 }], seen: ['阿青'] });
    const carried = carryRecollect(doc.recollect, 10);
    assert.deepEqual([carried.fragments.length, carried.fragments[0].later, carried.people.map(p => p.name)], [1, undefined, ['林夏']]);
    const other = record(fresh(), 1, 5, [frag('猫', 2)], { seen: ['猫'] });
    const merged = mergeRecollect(doc.recollect, other.recollect);
    assert.deepEqual(merged.fragments.map(item => item.who), ['猫', '林夏', '林夏']);
});

test('the summary asks for the tracked people and reads back only theirs (counting this batch); later notes only for known older ids', () => {
    let doc = record(fresh(), 1, 10, [frag('林夏', 3)], { seen: ['阿青'] });
    const settings = { ...DEFAULTS, recollect: true };
    assert.equal(recollectAsk({ ...settings, recollect: false }, names, doc), null);
    const ask = recollectAsk(settings, names, doc, { span: 10 });
    assert.match(ask.protocol, /这一段共 10 层，每人至多 2 条、合计至多 6 条：按时间先后散在整段里/);
    assert.match(ask.protocol, /下面「此前的私忆」是这个人最近记下的/); assert.ok(ask.data.includes('此前的私忆：[{"who":"林夏","floor":3'));
    assert.deepEqual([recollectCaps(3), recollectCaps(30, 2), recollectCaps(30, 5), recollectCaps(200, 9)].map(c => [c.each, c.total]), [[1, 3], [4, 12], [4, 12], [4, 12]]);
    assert.doesNotMatch(recollectAsk(settings, names, fresh(), { span: 4 }).protocol, /此前的私忆/, '没有旧的就不提');
    assert.ok(ask.protocol.includes('另外返回"memories"') && ask.protocol.includes('["林夏","小满"]') && ask.protocol.includes('另外返回"later"') && ask.data.includes(doc.recollect.fragments[0].id));
    assert.deepEqual(recollectPeople(doc, names), ['林夏', '小满']);
    const response = JSON.stringify({ slices: [], memories: [
        { who: '林夏', text: '雨下得很大，我闻到栀子花。', gist: '雨里的栀子花', feels: ['哀', '念', '哀', '乐', '惧', '安'], strength: 9, cues: ['栀子花', '雨声', '旧伞', '多的'], with: ['阿青'], floor: 12 },
        { who: '林夏', text: '十层一段，每人可以两条。', floor: 13 }, { who: '林夏', text: '第三条就不收了。', floor: 14 }, { who: '阿青', text: '她没看我。', feel: '怒', floor: 13 }, { who: '路人', text: '只出现一次的不收。', floor: 13 }, { who: '林夏', text: '越界', floor: 99 }],
        later: [{ id: doc.recollect.fragments[0].id, text: '后来才明白她那天在等人。' }, { id: 'ghost', text: '编的' }] });
    const read = parseRecollect(response, { start: 11, end: 20 }, names, doc, [{ source: { start: 11, end: 20 }, scenes: [{ date: '三月初七' }] }]);
    assert.deepEqual(read.items.map(item => [item.who, item.feels, item.strength, item.cues.length, item.date]), [['林夏', ['哀', '念', '惧'], 5, 3, '三月初七'], ['林夏', undefined, 3, 0, '三月初七'], ['阿青', ['怒'], 3, 0, '三月初七']], '十层每人至多两条；阿青这是第二批，开始记；路人第一次，不记');
    assert.deepEqual(read.later, [{ id: doc.recollect.fragments[0].id, text: '她那天在等人。', floor: 20 }], '模型自己加的「后来才明白」去掉，只留补注本身');
    assert.deepEqual(read.seen.sort(), ['林夏', '路人', '阿青'].sort());
    assert.deepEqual(parseRecollect('不是 JSON', { start: 1, end: 2 }, names, doc), { items: [], later: [], seen: [] });
});

test('before generation: only people present, their own fragments; cues touched first, then mood-congruent; old ones fade to the gist; a cooldown after being recalled', () => {
    let doc = record(fresh(), 1, 40, [
        frag('林夏', 5, { feels: ['哀'], strength: 2, cues: ['栀子花'], text: '那天雨里有栀子花。', gist: '雨里的栀子花' }),
        frag('阿青', 8, { feels: ['怒'], strength: 5, cues: ['旧伞'] }),
        frag('林夏', 20, { feels: ['惧', '喜'], strength: 4 }),
        frag('林夏', 30, { feels: ['喜'], strength: 2 })], { seen: ['阿青'] });
    doc = record(doc, 41, 60, [frag('林夏', 50, { feels: ['喜', '羞'], strength: 4 })], { seen: ['阿青'] });
    const settings = { ...DEFAULTS, recollect: true, recent: 3 };
    const messages = Array.from({ length: 200 }, () => ({ mes: '……' }));
    messages[198] = { mes: '窗外飘来一阵栀子花的味道。' };
    const snapshot = { name: '林夏', userName: '小满', messages };
    assert.deepEqual(recollectInjection(doc, { ...settings, recollect: false }, snapshot), { text: '', ids: [] });
    const got = recollectInjection(doc, settings, snapshot);
    assert.ok(got.text.startsWith('<yimu_recall>'));
    assert.ok(got.text.includes('【林夏 · 被勾起 · 哀】雨里的栀子花（只记得大概）'), '碰到细节被勾起；久远又不强烈的只剩大意');
    assert.ok(got.text.includes('【林夏 · 惧·喜】林夏在第20层记得的事。') && !got.text.includes('第30层'), '心境（最近一条是喜与羞）有一种相同、够难忘的带上（情绪叠着显示）；强度不够的不带');
    assert.ok(!got.text.includes('阿青'), '阿青不在场：不带他的');
    assert.equal(got.ids.length, 3, '至多三条');
    // 阿青被提到：带上他自己的那条（强烈的褪得慢）。
    messages[197] = { mes: '阿青撑着旧伞进门。' };
    assert.ok(recollectInjection(doc, settings, snapshot).text.includes('【阿青 · 被勾起 · 怒】阿青在第8层记得的事。'));
    // 刚带过的在冷却里。
    const recalledAt = new Map(got.ids.map(id => [id, 199]));
    const cooled = recollectInjection(doc, settings, snapshot, { recalledAt });
    assert.ok(!cooled.text.includes('栀子花') && !cooled.text.includes('第20层'));
    assert.ok(recollectInjection(doc, settings, snapshot, { recalledAt: new Map(got.ids.map(id => [id, 199 - RECALL_COOLDOWN])) }).text.includes('栀子花'), '冷却过了照常');
    assert.ok(FADE_FLOORS > 0);
});

test('the 亲历 page: the character and the user first (only when they have fragments), then steady ones, then pending, then muted; search filters', () => {
    let doc = record(fresh(), 1, 10, [frag('林夏', 3)], { seen: ['阿青', '路人', '店主'] });
    doc = record(doc, 11, 20, [frag('阿青', 12)], { seen: ['阿青'] });
    doc = apply(doc, { type: 'memPerson', name: '店主', mute: true });
    const groups = recollectGroups({ document: doc, snapshot: { name: '林夏', userName: '小满', messages: [] } });
    assert.deepEqual(groups.map(group => [group.name, group.status, group.items.length]), [['林夏', 'always', 1], ['阿青', 'steady', 1], ['路人', 'pending', 0], ['店主', 'mute', 0]]);
    assert.deepEqual(recollectGroups({ document: doc, snapshot: { name: '林夏', userName: '小满' } }, '阿青').map(group => group.name), ['阿青']);
});

test('names: a short form of the character or user name is the same person; others stay apart', () => {
    assert.equal(sameName('墨白', '林墨白'), true); assert.equal(sameName('Mads', 'Mads Lindqvist'), true); assert.equal(sameName('Mads Lindqvist', 'Mads'), true);
    assert.equal(sameName('Ann', 'Anna'), false, '拉丁字母只认整段'); assert.equal(sameName('林', '林墨白'), false, '一个字不算'); assert.equal(sameName('阿青', '林墨白'), false);
    assert.equal(canonicalName('墨白', { char: '林墨白', user: '小满' }), '林墨白'); assert.equal(canonicalName('阿青', { char: '林墨白', user: '小满' }), '阿青');
    const doc = fresh(), long = { char: '林墨白', user: '小满' };
    const read = parseRecollect(JSON.stringify({ memories: [{ who: '墨白', text: '我记得。', floor: 2, with: ['小满', '墨白'] }, { who: '小满', text: '我也记得。', floor: 3 }] }), { start: 1, end: 4 }, long, doc);
    assert.deepEqual(read.items.map(item => [item.who, item.with]), [['林墨白', ['小满', '林墨白']], ['小满', []]], '角色用简称写的片段不再因对不上名字被丢掉');
    assert.equal(read.seen.includes('墨白'), false, '简称不另记成一个人');
});

test('time: the model gives the moment\'s story time (status bars count); otherwise the scene that covers this floor, not the first dated one', () => {
    const slices = [{ source: { start: 1, end: 20 }, scenes: [
        { date: '十年前的冬天', nature: 'memory', evidence: { floors: [2] } }, { date: '三月初七', nature: 'present', evidence: { floors: [1, 3, 4] } }, { date: '三月初八', nature: 'present', evidence: { floors: [12, 15] } }] }];
    assert.equal(sceneDate(slices, 15), '三月初八'); assert.equal(sceneDate(slices, 13), '三月初八', '退到之前最近的一场');
    assert.equal(sceneDate(slices, 2), '三月初七', '回忆里的日子不算'); assert.equal(sceneDate([], 2), '');
    const read = parseRecollect(JSON.stringify({ memories: [{ who: '林夏', text: '甲', floor: 15, date: '3月8日 21:40' }, { who: '林夏', text: '乙', floor: 14 }] }), { start: 11, end: 20 }, names, fresh(), slices);
    assert.deepEqual(read.items.map(item => item.date), ['3月8日 21:40', '三月初八']);
    assert.match(recollectAsk({ ...DEFAULTS, recollect: true }, names, fresh()).protocol, /"date":"这一刻的故事日期与时间，照原文写（状态栏里写明的也算）/);
});

test('prompt: people {{char}} meets without {{user}} are recorded too, macros filled with the real names; later notes are called 后知后觉', () => {
    const ask = recollectAsk({ ...DEFAULTS, recollect: true }, names, record(fresh(), 1, 4, [frag('林夏', 2)]));
    assert.match(ask.protocol, /小满未在场、仅林夏登场的独立叙事段落同等纳入收录；林夏际遇的所有人物均享有同等建条优先级，不区分是否与小满存在交集/); assert.match(ask.protocol, /小满不在场、只有林夏在的段落里遇到的人同样算/); assert.doesNotMatch(ask.protocol, /\{\{(?:char|user)\}\}/);
    assert.match(ask.protocol, /「后知后觉」补注/); assert.match(ask.protocol, /不要以「后知后觉」「后来才明白」开头/);
    assert.equal(laterText('后来才明白：她在等人'), '她在等人'); assert.equal(laterText('后知后觉，她在等人'), '她在等人'); assert.equal(laterText('她后来才明白'), '她后来才明白');
});

test('editing a fragment can set its time; leaving the field empty keeps the old one', () => {
    let doc = record(fresh(), 1, 10, [frag('林夏', 3, { date: '三月初七' })]);
    const id = doc.recollect.fragments[0].id;
    doc = apply(doc, { type: 'memEdit', itemId: id, who: '林夏', text: '改过的。', date: '3月8日 21:40' });
    assert.deepEqual([doc.recollect.fragments[0].date, doc.recollect.fragments[0].own], ['3月8日 21:40', true]);
    doc = apply(doc, { type: 'memEdit', itemId: id, who: '林夏', text: '又改了。' });
    assert.equal(doc.recollect.fragments[0].date, '3月8日 21:40');
});

test('page: a short name of {{char}} already in the people list folds under {{char}} instead of its own card', () => {
    const doc = { recollect: { people: [{ name: '墨白', batches: [1, 11] }, { name: '阿青', batches: [1, 11] }], fragments: [
        { id: 'a', who: '林墨白', text: '一', gist: '', strength: 3, cues: [], with: [], floor: 3, at: 1 },
        { id: 'b', who: '墨白', text: '二', gist: '', strength: 3, cues: [], with: [], floor: 4, at: 1 }] } };
    const groups = recollectGroups({ document: doc, snapshot: { name: '林墨白', userName: '小满', messages: [] } });
    assert.deepEqual(groups.map(group => [group.name, group.items.length]), [['林墨白', 2], ['阿青', 0]]);
});

test('settings: keep at most 1000 fragments by default (100–20000), cooldown 6 floors by default (0 = none)', () => {
    assert.deepEqual([DEFAULTS.recollectKeep, DEFAULTS.recollectCooldown, RECOLLECT_KEEP.max, RECOLLECT_LIMITS.fragments], [1000, 6, 20000, 20000]);
    assert.deepEqual(validateSettings({ recollectKeep: 20000, recollectCooldown: 0 }), { recollectKeep: 20000, recollectCooldown: 0 });
    assert.throws(() => validateSettings({ recollectKeep: 99 }), /超出范围/); assert.throws(() => validateSettings({ recollectKeep: 0 }), /超出范围/); assert.throws(() => validateSettings({ recollectKeep: 20001 }), /超出范围/);
    assert.deepEqual([cooldownOf({ recollectCooldown: 0 }), cooldownOf({ recollectCooldown: 12 }), cooldownOf({})], [0, 12, 6]);
});

test('when full: non-main low first, then non-main 3, main low, main 3, non-main 4–5, main 4–5; oldest first within a step; hand-written never', () => {
    const f = (id, who, strength, floor, extra = {}) => ({ id, who, text: id, gist: '', strength, cues: [], with: [], floor, at: 1, ...extra });
    const all = [f('mainLowOld', '墨白', 1, 1), f('npc5', '阿青', 5, 2), f('npc3', '阿青', 3, 3), f('npcLowNew', '阿青', 2, 9), f('npcLowOld', '阿青', 1, 4),
        f('main3', '小满', 3, 5), f('main5', '林墨白', 5, 6), f('own', '阿青', 1, 7, { own: true })];
    const left = n => trimRecollect(all, all.length - n, ['林墨白', '小满']).map(item => item.id);
    const gone = n => all.map(item => item.id).filter(id => !left(n).includes(id));
    assert.deepEqual(gone(2), ['npcLowNew', 'npcLowOld'].sort((a, b) => all.findIndex(x => x.id === a) - all.findIndex(x => x.id === b)), '先删非主角 1–2（简称「墨白」算主角）');
    assert.deepEqual(gone(1), ['npcLowOld'], '同一级先删楼层早的');
    assert.deepEqual(gone(3).includes('npc3'), true); assert.deepEqual(gone(4).includes('mainLowOld'), true);
    assert.deepEqual(gone(5).includes('main3'), true); assert.deepEqual(gone(6).includes('npc5'), true); assert.deepEqual(gone(7).includes('main5'), true);
    assert.deepEqual(trimRecollect(all, 0, ['林墨白', '小满']).map(item => item.id), ['own'], '只剩手写的：留着，可以超过上限');
    assert.equal(trimRecollect(all, 100), all, '没满不动');
});

test('memRecord and memEdit trim to the keep they carry; without one the default 1000 applies', () => {
    let doc = fresh();
    doc.recollect = { fragments: Array.from({ length: 100 }, (_, i) => ({ id: `f${i}`, who: i < 50 ? '阿青' : '林夏', text: '旧的。', gist: '', strength: i % 2 ? 2 : 4, cues: [], with: [], floor: i + 1, at: 1 })), people: [] };
    doc = record(doc, 200, 210, [frag('林夏', 201), frag('阿青', 202, { strength: 1 })], { keep: 100, main: ['林夏', '小满'] });
    const ids = doc.recollect.fragments.map(item => item.id);
    assert.equal(ids.length, 100); assert.ok(!ids.includes('f1') && !ids.includes('f3') && ids.includes('f0') && ids.includes('f51'), '删的是阿青难忘程度 2 里最早的两条');
    assert.throws(() => record(doc, 220, 221, [], { keep: 50 }), /最多保留片段无效/);
    doc = apply(doc, { type: 'memEdit', who: '林夏', text: '补记的。', floor: 230, keep: 100, main: ['林夏', '小满'] });
    assert.equal(doc.recollect.fragments.length, 100); assert.ok(doc.recollect.fragments.some(item => item.text === '补记的。' && item.own));
    const many = record(fresh(), 1, 10, [frag('林夏', 3)]);
    assert.equal(many.recollect.fragments.length, 1);
});

test('warmth: fresh, fading, sunken by floors (4–5 twice as slow); recalled ones warm up again; hand-written never fade', () => {
    const item = { strength: 3, floor: 1 };
    assert.deepEqual([recollectWarmth(item, 1 + FADE_FLOORS), recollectWarmth(item, 2 + FADE_FLOORS), recollectWarmth(item, 1 + SINK_FLOORS), recollectWarmth(item, 2 + SINK_FLOORS)], ['fresh', 'fading', 'fading', 'sunken']);
    assert.equal(recollectWarmth({ strength: 4, floor: 1 }, 2 + SINK_FLOORS), 'fading', '难忘的褪得慢');
    assert.equal(recollectWarmth(item, 1000, 1000 - WARM_FLOORS), 'fresh', '刚被想起：回暖');
    assert.equal(recollectWarmth({ ...item, own: true }, 5000), 'fresh');
});

test('sunken ones come back only on a touched detail or when someone asks to remember with a person in it; mood alone does not; asking also breaks the cooldown only for those', () => {
    let doc = record(fresh(), 1, 10, [
        frag('林夏', 2, { feels: ['念'], strength: 5, cues: ['旧伞'], with: ['阿青'], text: '初见那天她撑着旧伞。', gist: '初见与旧伞' }),
        frag('林夏', 3, { feels: ['念'], strength: 5, text: '沉底的一段。', gist: '沉底' })]);
    doc = record(doc, 990, 995, [frag('林夏', 990, { feels: ['念'], strength: 3 })]);
    const settings = { ...DEFAULTS, recollect: true, recent: 3 };
    const messages = Array.from({ length: 1000 }, () => ({ mes: '……' }));
    const snapshot = { name: '林夏', userName: '小满', messages };
    const text = () => recollectInjection(doc, settings, snapshot).text;
    assert.ok(!text().includes('初见') && !text().includes('沉底'), '心境相同，但沉底了：不因心境浮上来');
    messages[998] = { mes: '她把旧伞放在门口。' };
    assert.ok(text().includes('初见与旧伞（只记得大概）') && !text().includes('沉底'), '碰到细节：浮上来，只带大意');
    messages[998] = { mes: '你还记得阿青吗？' };
    assert.ok(text().includes('初见与旧伞') && !text().includes('沉底'), '问还记得、点到在场的人：浮上来');
    const first = recollectInjection(doc, settings, snapshot);
    assert.ok(recollectInjection(doc, settings, snapshot, { recalledAt: new Map(first.ids.map(id => [id, 999])) }).text.includes('初见'), '被点名时不受冷却');
    messages[998] = { mes: '以前的事不提了。' };
    assert.equal(recollectInjection(doc, settings, snapshot, { recalledAt: new Map(first.ids.map(id => [id, 999])) }).text, '', '光说「以前」：不破冷却，也不捞沉底的');
    assert.equal(recollectInjection(doc, { ...settings, recollectCooldown: 0 }, snapshot, { recalledAt: new Map(first.ids.map(id => [id, 999])) }).text.includes('初见'), true, '冷却设 0：回暖后照心境带');
});

test('私忆两种整理入口和心迹共用表达约束，心迹只参考结构，不泄露旧条目内容', async () => {
    const { thoughtRequest } = await import('../yimu/heart-core.mjs');
    const { VOICE_RULE } = await import('../yimu/prompt-settings.mjs');
    const settings = {...DEFAULTS, recollect:true};
    const doc = fresh(), messages = [{mes:'她收起车票。'},{mes:'门响了。'}];
    const ask = recollectAsk(settings, names, doc);
    for (const prompt of [ask.protocol, recollectTask(settings,names,doc,messages,{start:1,end:2})]) {
        assert.ok(prompt.includes(VOICE_RULE));
        assert.match(prompt,/自己的|亲历者/);
        assert.match(prompt,/不读别人的心/);
        assert.doesNotMatch(prompt,/不增设原文未承载的情节、心绪与主观推演/);
    }
    doc.heart = {thoughts: [1,2].map(floor=>({floor,text:'她埋好秘密，我却又提到旧车票。'}))};
    const thought = thoughtRequest(settings,names,doc,{messages});
    assert.ok(thought.includes(VOICE_RULE)); assert.match(thought,/代词起笔.*两人的动作对写/);
    assert.doesNotMatch(thought,/旧车票|秘密/);
    assert.doesNotMatch(thoughtRequest(settings,names,doc,{messages},'swipe'),/近期心迹常见/);
});
