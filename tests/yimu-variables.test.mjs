// 变量记录：数据规则（改值压历史、撤回、锁定、数量增减、续接、合并）、主模型那一段的要求与摘取、状态页的分组。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, applyOperation, validateDocument, DEFAULTS, validateSettings } from '../yimu/contract.mjs';
import { carryVariables, mergeVariables, variableLive, TEMP_FLOORS } from '../yimu/variable-contract.mjs';
import { variableDue, variableRequest, variableLines, takeVariables, settleVariables, VARIABLE_TAG, VARIABLE_ALL } from '../yimu/variable-core.mjs';
import { replySource } from '../yimu/heart-core.mjs';
import { variableGroups } from '../yimu/variable-view.mjs';

const binding = { avatar: 'Var.png', file: 'Var-chat', integrity: 'var_identity' };
const fresh = () => ({ ...createDocument(binding), enabled: true });
let seq = 0;
const apply = (doc, op) => applyOperation(doc, { id: `op_${++seq}`, at: 1000 + seq, ...op }).document;
const set = (doc, floor, changes, replace = true) => apply(doc, { type: 'varSet', floor, changes, ...(replace ? { replaceFloor: floor } : {}) });
const value = (doc, entity, key) => doc.variables?.records.find(item => item.entity === entity && item.key === key);

test('settings: off by default, a temp window of 20 floors, both bounded', () => {
    assert.deepEqual([DEFAULTS.variables, DEFAULTS.variableTemp], [false, 20]);
    assert.deepEqual(validateSettings({ variables: true, variableTemp: 30 }), { variables: true, variableTemp: 30 });
    assert.throws(() => validateSettings({ variableTemp: 0 }), /超出范围/);
    assert.throws(() => validateSettings({ variables: 'yes' }), /开关/);
});

test('a change pushes the old value into history; a re-roll of that floor takes back only that floor; deleting floors takes back from there on', () => {
    let doc = set(fresh(), 3, [{ entity: '林夏', key: '鞋', op: 'set', value: '白色帆布鞋' }, { entity: '钥匙', key: '位置', op: 'set', value: '玄关抽屉' }]);
    doc = set(doc, 7, [{ entity: '林夏', key: '鞋', op: 'set', value: '防护靴' }]);
    assert.deepEqual([value(doc, '林夏', '鞋').value, value(doc, '林夏', '鞋').from, value(doc, '林夏', '鞋').history.map(item => [item.value, item.from])], ['防护靴', 7, [['白色帆布鞋', 3]]]);
    // 第 7 层重新生成：这次写的是别的，先撤回第 7 层上一次写的。
    doc = set(doc, 7, [{ entity: '林 夏', key: '鞋', op: 'set', value: '赤脚' }]);
    assert.deepEqual([value(doc, '林夏', '鞋').value, value(doc, '林夏', '鞋').history.length], ['赤脚', 1], '同名不分空格，只认最后留下的回复');
    // 第 7 层重新生成后什么都没写：第 7 层的那次撤回，回到第 3 层的值。
    doc = set(doc, 7, []);
    assert.equal(value(doc, '林夏', '鞋').value, '白色帆布鞋');
    // 删掉第 3 层起的回复（没记出处的旧值按楼数）：第 3 层才有的两项整条去掉。
    doc = apply(doc, { type: 'varSettle', sources: [], fromFloor: 3 });
    assert.equal(doc.variables, undefined);
    assert.doesNotThrow(() => validateDocument(doc));
});

// 12-21：删掉中间的楼层后，后面各层写下的值楼号不跟着前移，而按「楼层超出楼数」撤回会错撤最后一层、漏撤删掉的那一层。
// 改为模型写下的每个值记着出处（同心迹），删楼后认回挪了位置的楼层，只撤回删掉的那一层写下的。
const page = (mes, date, user = false) => ({ mes, is_user: user, send_date: date, swipe_id: 0 });
test('values remember their reply: deleting a middle floor moves later values down and takes back only what the deleted floor wrote', () => {
    const chat = [page('出门吧', 'u1', true), page('她换了鞋。', 'a1'), page('然后呢', 'u2', true), page('她把钥匙放进抽屉。', 'a2'), page('走吧', 'u3', true), page('她又换回了拖鞋。', 'a3')];
    const write = (doc, floor, changes) => apply(doc, { type: 'varSet', floor, replaceFloor: floor, changes, src: replySource(chat[floor - 1], floor) });
    let doc = write(fresh(), 2, [{ entity: '林夏', key: '鞋', op: 'set', value: '白色帆布鞋' }]);
    doc = write(doc, 4, [{ entity: '钥匙', key: '位置', op: 'set', value: '玄关抽屉' }]);
    doc = write(doc, 6, [{ entity: '林夏', key: '鞋', op: 'set', value: '拖鞋' }]);
    assert.deepEqual(value(doc, '林夏', '鞋').history.map(item => [item.value, item.src.floor]), [['白色帆布鞋', 2]], '历史里的旧值也记着出处');
    assert.throws(() => apply(doc, { type: 'varSet', floor: 5, changes: [], src: replySource(chat[5], 6) }), /出处与楼层不符/);
    // 删掉第 3、4 层（中间的一问一答）：第 4 层写的钥匙撤回；第 6 层挪成第 4 层，拖鞋照旧，不被当成删掉的。
    const shifted = [...chat.slice(0, 2), ...chat.slice(4)];
    assert.equal(settleVariables(doc.variables, []), null, '聊天还没读进来：什么都不判断');
    const settled = settleVariables(doc.variables, shifted);
    assert.deepEqual(settled.sources.map(item => [item.was.floor, item.now?.floor ?? null]).sort(), [[4, null], [6, 4]]);
    assert.equal(settled.fromFloor, undefined, '都记着出处：不按楼数撤');
    doc = apply(doc, { type: 'varSettle', ...settled });
    assert.equal(value(doc, '钥匙', '位置'), undefined);
    assert.deepEqual([value(doc, '林夏', '鞋').value, value(doc, '林夏', '鞋').from, value(doc, '林夏', '鞋').src.floor], ['拖鞋', 4, 4]);
    assert.equal(settleVariables(doc.variables, shifted), null, '对过一遍之后再对：没有要改的');
    // 再删掉写下拖鞋的那一层：退回第 2 层的帆布鞋，出处一并退回。
    doc = apply(doc, { type: 'varSettle', ...settleVariables(doc.variables, shifted.slice(0, 3)) });
    assert.deepEqual([value(doc, '林夏', '鞋').value, value(doc, '林夏', '鞋').src.floor, value(doc, '林夏', '鞋').history.length], ['白色帆布鞋', 2, 0]);
    // 删掉写下帆布鞋的那一层：退回到历史里更早的值时，被删的那一层写的旧值不留在历史里。
    doc = write(doc, 2, [{ entity: '林夏', key: '鞋', op: 'set', value: '白色帆布鞋' }]);
    doc = apply(doc, { type: 'varEdit', itemId: value(doc, '林夏', '鞋').id, entity: '林夏', key: '鞋', value: '光脚', floor: 3 });
    doc = apply(doc, { type: 'varSettle', ...settleVariables(doc.variables, [chat[0]]) });
    assert.deepEqual([value(doc, '林夏', '鞋').value, value(doc, '林夏', '鞋').by, value(doc, '林夏', '鞋').history.length], ['光脚', 'user', 0], '用户改的不动，它下面被删那一层写的旧值去掉');
    assert.doesNotThrow(() => validateDocument(doc));
});

test('a value written before provenance falls back to the floor count; one written on a deleted swipe page is taken back', () => {
    let doc = set(fresh(), 6, [{ entity: '阿青', key: '去向', op: 'set', value: '北境' }]);
    const short = [page('一', 'u1', true), page('二', 'a1')];
    assert.deepEqual(settleVariables(doc.variables, short), { sources: [], fromFloor: 3 });
    doc = apply(doc, { type: 'varSettle', ...settleVariables(doc.variables, short) });
    assert.equal(doc.variables, undefined);
    // 同一层两页：在第二页上写下的，删掉第二页就撤回；删掉第一页时第二页挪成第一页，跟着改页号。
    const swiped = { mes: '第二页', is_user: false, send_date: 'b', swipe_id: 1, swipes: ['第一页', '第二页'], swipe_info: [{ send_date: 'a' }, { send_date: 'b' }] };
    doc = apply(fresh(), { type: 'varSet', floor: 2, replaceFloor: 2, changes: [{ entity: '猫', key: '位置', op: 'set', value: '窗台' }], src: replySource(swiped, 2) });
    const firstGone = { ...swiped, swipe_id: 0, swipes: ['第二页'], swipe_info: [{ send_date: 'b' }] };
    const moved = settleVariables(doc.variables, [short[0], firstGone]);
    assert.deepEqual(moved.sources.map(item => [item.was.swipe, item.now.swipe]), [[1, 0]]);
    assert.equal(value(apply(structuredClone(doc), { type: 'varSettle', ...moved }), '猫', '位置').src.swipe, 0);
    const secondGone = { mes: '第一页', is_user: false, send_date: 'a', swipe_id: 0, swipes: ['第一页'], swipe_info: [{ send_date: 'a' }] };
    doc = apply(doc, { type: 'varSettle', ...settleVariables(doc.variables, [short[0], secondGone]) });
    assert.equal(doc.variables, undefined);
});

test('quantities shift the first number in place; clearing, temp states, locks and user edits behave as written', () => {
    let doc = set(fresh(), 2, [{ entity: '止痛药', key: '数量', op: 'set', value: '剩 3 片' }, { entity: '林夏', key: '状况', op: 'temp', value: '淋湿了' }]);
    doc = set(doc, 4, [{ entity: '止痛药', key: '数量', op: 'sub', value: '1' }, { entity: '硬币', key: '数量', op: 'add', value: '2' }, { entity: '火柴', key: '数量', op: 'sub', value: '1' }]);
    assert.deepEqual([value(doc, '止痛药', '数量').value, value(doc, '硬币', '数量').value, value(doc, '火柴', '数量')], ['剩 2 片', '2', undefined], '没有的东西减不了');
    const wet = value(doc, '林夏', '状况');
    assert.equal(wet.temp, true);
    assert.equal(variableLive(wet, 2 + TEMP_FLOORS, TEMP_FLOORS), true); assert.equal(variableLive(wet, 3 + TEMP_FLOORS, TEMP_FLOORS), false, '一时的状态过了期就不带');
    doc = set(doc, 5, [{ entity: '林夏', key: '状况', op: 'set', value: '' }]);
    assert.deepEqual([value(doc, '林夏', '状况').value, variableLive(value(doc, '林夏', '状况'), 6)], ['', false], '清空了的不带，记录还在');
    // 锁定：模型改不动；用户改的不被撤回。
    const pill = value(doc, '止痛药', '数量');
    doc = apply(doc, { type: 'varLock', itemId: pill.id, lock: true });
    doc = set(doc, 8, [{ entity: '止痛药', key: '数量', op: 'set', value: '没了' }]);
    assert.equal(value(doc, '止痛药', '数量').value, '剩 2 片');
    doc = apply(doc, { type: 'varEdit', itemId: pill.id, entity: '止痛药', key: '数量', value: '剩 5 片', floor: 9 });
    doc = apply(doc, { type: 'varSettle', sources: [], fromFloor: 9 });
    assert.deepEqual([value(doc, '止痛药', '数量').value, value(doc, '止痛药', '数量').by], ['剩 5 片', 'user']);
    assert.throws(() => apply(doc, { type: 'varEdit', itemId: pill.id, entity: '硬币', key: '数量', value: '1' }), /同名/);
    doc = apply(doc, { type: 'varRemove', itemId: pill.id });
    assert.equal(value(doc, '止痛药', '数量'), undefined);
    // 清空记忆时一并清掉。
    doc = apply(doc, { type: 'purge', scope: 'all', expectedRevision: doc.revision });
    assert.equal(doc.variables, undefined);
});

test('continuation carries the state at the cutoff; a backup merge keeps what is here and adds what is missing', () => {
    let doc = set(fresh(), 3, [{ entity: '林夏', key: '鞋', op: 'set', value: '帆布鞋' }]);
    doc = set(doc, 9, [{ entity: '林夏', key: '鞋', op: 'set', value: '短靴' }, { entity: '阿青', key: '去向', op: 'set', value: '北境' }]);
    const carried = carryVariables(doc.variables, 5);
    assert.deepEqual(carried.records.map(item => [item.entity, item.value, item.history.length]), [['林夏', '帆布鞋', 0]]);
    const other = set(fresh(), 2, [{ entity: '林夏', key: '鞋', op: 'set', value: '拖鞋' }, { entity: '猫', key: '位置', op: 'set', value: '窗台' }]);
    const merged = mergeVariables(doc.variables, other.variables);
    assert.deepEqual(merged.records.map(item => [item.entity, item.value]), [['林夏', '短靴'], ['阿青', '北境'], ['猫', '窗台']]);
});

test('the request lists live state (all of it while short) and asks for changes in a fixed block; the block is lifted out of the reply', () => {
    let doc = set(fresh(), 2, [{ entity: '林夏', key: '鞋', op: 'set', value: '帆布鞋' }, { entity: '林夏', key: '状况', op: 'temp', value: '淋湿了' }, { entity: '旧伞', key: '位置', op: 'set', value: '' }]);
    const snapshot = { mainApi: 'openai', name: '林夏', userName: '小满', messages: Array.from({ length: 5 }, () => ({ mes: '……' })) };
    const settings = { ...DEFAULTS, variables: true };
    assert.ok(variableDue(settings, snapshot, 'normal')); assert.ok(!variableDue({ ...settings, variables: false }, snapshot)); assert.ok(!variableDue(settings, { ...snapshot, mainApi: 'kobold' }));
    assert.ok(!variableDue(settings, snapshot, 'quiet'), '后台静默生成不带');
    const ask = variableRequest(doc, settings, snapshot, 'normal');
    assert.ok(ask.startsWith('<yimu_state>') && ask.includes('林夏｜鞋：帆布鞋') && ask.includes('林夏｜状况：淋湿了（临时）') && !ask.includes('旧伞'));
    assert.ok(ask.includes(`<${VARIABLE_TAG}>`) && ask.includes('~=') && ask.includes('-='));
    assert.ok(!variableRequest(fresh(), settings, snapshot).includes('<yimu_state>'), '还没有记录时只有要求');
    // 多了只带最近提到的对象与角色、用户自己。
    const many = Array.from({ length: VARIABLE_ALL + 5 }, (_, index) => ({ entity: `物件${index}`, key: '位置', op: 'set', value: '某处' }));
    let big = set(fresh(), 2, many.slice(0, 16)); big = set(big, 3, many.slice(16, 32)); big = set(big, 4, many.slice(32));
    big = set(big, 4, [...many.slice(32), { entity: '林夏', key: '鞋', op: 'set', value: '帆布鞋' }]);
    const spoken = { ...snapshot, messages: [...snapshot.messages, { mes: '她把物件3放回了柜子。' }] };
    assert.deepEqual(variableLines(big, settings, spoken).map(item => item.entity).sort(), ['林夏', '物件3'].sort());
    const reply = `她换了鞋。\n\n<${VARIABLE_TAG}>\n林夏｜鞋 = 防护靴\n- 止痛药 | 数量 -= 1 片\n林夏｜状况 ~= 脸红（一时的）\n旧伞｜位置 =\n这一行不合格式\n</${VARIABLE_TAG}>`;
    const taken = takeVariables(reply);
    assert.equal(taken.cleaned, '她换了鞋。');
    assert.deepEqual(taken.changes, [{ entity: '林夏', key: '鞋', op: 'set', value: '防护靴' }, { entity: '止痛药', key: '数量', op: 'sub', value: '1' },
        { entity: '林夏', key: '状况', op: 'temp', value: '脸红' }, { entity: '旧伞', key: '位置', op: 'set', value: '' }]);
    assert.deepEqual(takeVariables(`甲<${VARIABLE_TAG}>\n林夏｜鞋 = 半截`), { changes: [], cleaned: '甲' }, '截断在半段：不收，正文里照样去掉');
    assert.deepEqual(takeVariables('没有这一段。'), { changes: [], cleaned: '没有这一段。' });
    // 摘出来的变化直接能存。
    doc = set(doc, 6, taken.changes);
    assert.deepEqual([value(doc, '林夏', '鞋').value, value(doc, '林夏', '状况').value, value(doc, '旧伞', '位置')], ['防护靴', '脸红', undefined], '本来就没有的，清空不新建');
});

test('the 状态 page groups by object: the character and the user first, then the latest change; search filters', () => {
    let doc = set(fresh(), 2, [{ entity: '钥匙', key: '位置', op: 'set', value: '玄关' }, { entity: '小满', key: '外套', op: 'set', value: '风衣' }]);
    doc = set(doc, 4, [{ entity: '猫', key: '位置', op: 'set', value: '窗台' }, { entity: '林夏', key: '鞋', op: 'set', value: '短靴' }, { entity: '林夏', key: '状况', op: 'temp', value: '淋湿' }]);
    const state = { document: doc, snapshot: { name: '林夏', userName: '小满', messages: Array.from({ length: 40 }, () => ({})) } };
    const groups = variableGroups(state);
    assert.deepEqual(groups.map(group => group.entity), ['林夏', '小满', '猫', '钥匙']);
    assert.deepEqual(groups[0].items.map(item => [item.key, item.live, item.expired]), [['鞋', false, true], ['状况', false, true]], '临时项及旧版普通衣着过期仍可查');
    const later = variableGroups({ ...state, snapshot: { ...state.snapshot, messages: Array.from({ length: 80 }, () => ({})) } });
    assert.deepEqual(later[0].items.map(item => [item.key, item.live, item.expired]), [['鞋', false, true], ['状况', false, true]], '过期项不会在后续轮次复活');
    assert.deepEqual(variableGroups(state, '窗').map(group => group.entity), ['猫']);
});

test('日常穿搭不新记，显式清除保留。确认跨日或超过二十层后仅留历史，功能装备与数量不丢', () => {
    const changes = takeVariables('<忆幕之变量>\n甲｜穿着 = 毛衣\n甲｜外套 = 防弹背心\n甲｜鞋 =\n药｜余量 -= 1\n</忆幕之变量>').changes;
    assert.deepEqual(changes.map(c => [c.key,c.value]), [['外套','防弹背心'],['鞋',''],['余量','1']]);
    const snapshot = { name:'甲', messages:Array(6).fill({mes:'清晨'}) };
    let doc = set(fresh(), 1, [{entity:'世界',key:'日期',op:'set',value:'2026-12-30'},
        {entity:'甲',key:'穿着',op:'set',value:'旧毛衣'}, changes[0], {entity:'药',key:'余量',op:'set',value:'2'},
        {entity:'甲',key:'目盲',op:'temp',value:'看不清'}]);
    const list = () => variableLines(doc, DEFAULTS, snapshot).map(r=>r.key);
    assert.ok(list().includes('穿着'));
    doc = set(doc, 5, [{entity:'世界',key:'日期',op:'set',value:'2026-12-31'}]);
    assert.deepEqual(list(), ['日期','外套','余量']);
    assert.equal(value(doc,'甲','穿着').value,'旧毛衣');
    doc = apply(doc, {type:'varLock',itemId:value(doc,'甲','穿着').id,lock:true});
    assert.ok(list().includes('穿着'));
    assert.ok(variableLines(doc, DEFAULTS, {...snapshot,messages:Array(5).fill({})}, 'swipe').some(r=>r.key==='目盲'));
});
