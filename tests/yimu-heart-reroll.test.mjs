// 2026-11-25：心迹与存照跟着正文走——重 roll、删楼时撤回那一层写下的；待凝定一栏可单独清空、痕迹可改。
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyHeartOperation, gradeOf, validateHeart } from '../yimu/heart-contract.mjs';
import { replySource, sourceState, settleHeart, heartItemState, heartInjection } from '../yimu/heart-core.mjs';
import { heartData } from '../yimu/heart-view.mjs';

const base = () => ({ observations: [{ id: 't1', about: '小满', text: '她又点了辣的。', floor: 2, at: 1 }, { id: 't2', about: '小满', text: '用过的。', floor: 3, at: 1, used: true }],
    heart: { impressions: [{ id: 'old', about: '小满', text: '她怕冷场。', days: [{ day: 'd1', text: '她怕冷场。', at: 1 }], at: 1, updatedAt: 1, sure: 2 },
        { id: 'thin', about: '阿澈', text: '还没凝定的。', days: [{ day: 'd1', text: 'x', at: 1 }], at: 1, updatedAt: 1 }], thoughts: [{ id: 'th', group: 'you', about: '小满', text: '心里话', floor: 10, at: 1 }], events: [], eventFloor: 0, thoughtFloor: 10 } });
const direct = (fields, day = 'd2') => ({ ...fields, direct: { day } });

test('a reply that revises an earlier impression is taken back when that floor is rerolled without writing', () => {
    const doc = base();
    applyHeartOperation(doc, { type: 'heartDiary', at: 5, impressions: [direct({ id: 'old', about: '小满', text: '她不是怕冷场，是怕我走。', sure: 3 })], events: [], used: [], impressionFloor: 12, replaceFloor: 12 }, 'a');
    let old = doc.heart.impressions.find(item => item.id === 'old');
    assert.deepEqual([old.text, old.sure, old.days.length, old.rev.floor], ['她不是怕冷场，是怕我走。', 3, 2, 12]);
    applyHeartOperation(doc, { type: 'heartDiary', at: 6, impressions: [], events: [], used: [], impressionFloor: 12, replaceFloor: 12 }, 'b');
    old = doc.heart.impressions.find(item => item.id === 'old');
    assert.deepEqual([old.text, old.sure, old.days.length, old.rev], ['她怕冷场。', 2, 1, undefined], '重 roll 这次没写：恢复成改写前');
});

test('deleting floors takes back the notes and impressions written in them and rewinds the asked marks', () => {
    const doc = base();
    applyHeartOperation(doc, { type: 'heartDiary', at: 5, impressions: [direct({ about: '小满', text: '新的一条。', sure: 1 })], events: [], used: [], impressionFloor: 12, replaceFloor: 12 }, 'a');
    assert.equal(doc.heart.impressions.find(item => item.born === 12).text, '新的一条。');
    applyHeartOperation(doc, { type: 'heartRevert', fromFloor: 10, at: 7 }, 'r');
    assert.deepEqual(doc.heart.impressions.map(item => item.id), ['old', 'thin']); assert.deepEqual(doc.heart.thoughts, []);
    assert.deepEqual([doc.heart.thoughtFloor, doc.heart.impressionFloor], [9, 9]);
    const own = base(); own.heart.impressions[0].own = true; own.heart.impressions[0].born = 12;
    applyHeartOperation(own, { type: 'heartRevert', fromFloor: 10, at: 7 }, 'r2');
    assert.ok(own.heart.impressions.some(item => item.id === 'old'), '用户改过的不撤');
});

test('the loose column clears on its own and a waiting trace can be edited', () => {
    const doc = base();
    assert.equal(gradeOf(doc.heart.impressions[1]), 0);
    applyHeartOperation(doc, { type: 'heartEdit', kind: 'trace', itemId: 't1', about: '小满', text: '她其实不太能吃辣。', at: 2 }, 'e');
    assert.equal(doc.observations[0].text, '她其实不太能吃辣。');
    applyHeartOperation(doc, { type: 'heartClear', scope: 'loose', at: 3 }, 'c');
    assert.deepEqual(doc.observations.map(item => item.id), ['t2'], '没用过的痕迹清掉，用过的留着');
    assert.deepEqual(doc.heart.impressions.map(item => item.id), ['old'], '还没凝定的印象清掉，存照不动');
    assert.equal(doc.heart.thoughts.length, 1);
});

// 2026-12-19：用户反映心迹与存照整片不见。查实是 ST 重载同一个聊天时有一瞬间聊天是空的，忆幕赶上那一刻刷新，按「楼层超出楼数」整片撤回。
// 改为：主模型写下的每条记着出处（第几层、第几页滑动、那一页的发送时间、正文指纹）；改字只标出来等确认，换页跟着滑页走，真删楼才撤回。
const reply = (text, date, { swipes = null, swipe = 0, user = false } = {}) => ({ mes: text, is_user: user, send_date: date, swipe_id: swipe, ...(swipes ? { swipes: swipes.map(page => page.text), swipe_info: swipes.map(page => ({ send_date: page.date })) } : {}) });
const chat = () => [reply('你好', 'u1', { user: true }), reply('第一层回复', 'a1'), reply('再说一句', 'u2', { user: true }), reply('第二层回复', 'a2')];

test('a source knows when its reply was edited, swiped away or deleted, and an empty chat (mid-reload) says nothing', () => {
    const messages = chat(), src = replySource(messages[3], 4);
    assert.deepEqual(src, { floor: 4, swipe: 0, hash: src.hash, date: 'a2' }); assert.match(src.hash, /^[0-9a-f]{8}$/);
    assert.equal(sourceState(messages, src).state, 'ok');
    const edited = chat(); edited[3].mes = '第二层回复，改了一个字';
    assert.equal(sourceState(edited, src).state, 'edited', '改字：发送时间没变，指纹对不上');
    const swiped = chat(); swiped[3] = reply('换了一页', 'a2b', { swipes: [{ text: '第二层回复', date: 'a2' }, { text: '换了一页', date: 'a2b' }], swipe: 1 });
    assert.equal(sourceState(swiped, src).state, 'swiped');
    swiped[3] = reply('第二层回复', 'a2', { swipes: [{ text: '第二层回复', date: 'a2' }, { text: '换了一页', date: 'a2b' }], swipe: 0 });
    assert.equal(sourceState(swiped, src).state, 'ok', '滑回写下它的那一页就又对上了');
    const shifted = chat().slice(2); // 删掉了前两层
    assert.deepEqual(sourceState(shifted, src), { state: 'ok', floor: 2, swipe: 0 }, '删掉前面的楼，按发送时间认回挪了位置的那一层');
    assert.equal(sourceState(chat().slice(0, 3), src).state, 'gone');
    assert.equal(sourceState([], src).state, 'unknown', '重载那一瞬间的空聊天：什么都不判断');
});

test('settling after a real delete moves shifted entries, drops deleted ones, leaves own ones, and does nothing on an empty chat', () => {
    const messages = chat(), heart = validateHeart({ thoughts: [
        { id: 'a', group: 'you', about: '小满', text: '一', floor: 2, at: 1, src: replySource(messages[1], 2) },
        { id: 'b', group: 'you', about: '小满', text: '二', floor: 4, at: 2, src: replySource(messages[3], 4) },
        { id: 'own', group: 'you', about: '小满', text: '我补记的', floor: 4, at: 3, own: true },
        { id: 'legacy', group: 'self', about: '自己', text: '旧条目', floor: 4, at: 4 }], thoughtFloor: 4 });
    assert.deepEqual(settleHeart(heart, []), { moves: [], drops: [], rewind: 0 });
    const afterDelete = [messages[0], messages[1]]; // 删掉了第三、四层
    const settled = settleHeart(heart, afterDelete);
    assert.deepEqual(settled.drops.map(drop => drop.itemId).sort(), ['b', 'legacy']); assert.deepEqual(settled.moves, []);
    const doc = { heart: structuredClone(heart) };
    applyHeartOperation(doc, { type: 'heartSettle', ...settled, at: 9 }, 's');
    assert.deepEqual(doc.heart.thoughts.map(item => item.id), ['a', 'own']); assert.equal(doc.heart.thoughtFloor, 2);
    const shifted = settleHeart(heart, messages.slice(2));
    assert.deepEqual(shifted.moves.map(move => [move.itemId, move.src.floor]), [['b', 2]]); assert.deepEqual(shifted.drops.map(drop => drop.itemId).sort(), ['a', 'legacy'], '没记出处的旧条目照旧按楼数');
    const moved = { heart: structuredClone(heart) };
    applyHeartOperation(moved, { type: 'heartSettle', ...shifted, at: 9 }, 's2');
    assert.equal(moved.heart.thoughts.find(item => item.id === 'b').floor, 2);
});

test('a reroll on another swipe keeps what the earlier swipe wrote; the same swipe replaces it', () => {
    const doc = { heart: validateHeart({ thoughts: [], thoughtFloor: 0 }) };
    const first = { floor: 4, swipe: 0, hash: 'aaaaaaaa', date: 'a2' }, second = { floor: 4, swipe: 1, hash: 'bbbbbbbb', date: 'a2b' };
    applyHeartOperation(doc, { type: 'heartThought', floor: 4, at: 1, item: { group: 'you', about: '小满', text: '第一页的心迹' }, src: first }, 'p0');
    applyHeartOperation(doc, { type: 'heartThought', floor: 4, at: 2, item: { group: 'you', about: '小满', text: '第二页的心迹' }, src: second }, 'p1');
    assert.deepEqual(doc.heart.thoughts.map(item => item.text), ['第一页的心迹', '第二页的心迹']);
    applyHeartOperation(doc, { type: 'heartThought', floor: 4, at: 3, src: { ...second, hash: 'cccccccc' } }, 'p1b');
    assert.deepEqual(doc.heart.thoughts.map(item => item.text), ['第一页的心迹'], '同一页再生成这次没写：那一页的撤掉，别的页的留着');
    applyHeartOperation(doc, { type: 'heartDiary', at: 4, impressions: [direct({ about: '小满', text: '第一页的存照。', sure: 1 })], events: [], used: [], impressionFloor: 4, replaceFloor: 4, src: first }, 'd0');
    applyHeartOperation(doc, { type: 'heartDiary', at: 5, impressions: [], events: [], used: [], impressionFloor: 4, replaceFloor: 4, src: second }, 'd1');
    assert.deepEqual(doc.heart.impressions.map(item => item.text), ['第一页的存照。'], '换一页没写存照：第一页写下的留着');
    applyHeartOperation(doc, { type: 'heartDiary', at: 6, impressions: [], events: [], used: [], impressionFloor: 4, replaceFloor: 4, src: first }, 'd2');
    assert.deepEqual(doc.heart.impressions, [], '同一页重新生成没写：撤掉');
});

test('the page marks entries whose reply changed, keeps them, and injection leaves out the ones from another swipe', () => {
    const messages = chat(), src = replySource(messages[3], 4);
    const heart = validateHeart({ thoughts: [{ id: 'b', group: 'you', about: '小满', text: '二', floor: 4, at: 2, src }], impressions: [{ id: 'i', about: '小满', text: '她怕冷场。', days: [{ day: 'd', text: 'x', at: 1 }], at: 1, updatedAt: 1, sure: 3, born: 4, src }] });
    const edited = chat(); edited[3].mes = '改过了';
    let data = heartData({ snapshot: { messages: edited, name: '阿澈', userName: '小满' }, document: { heart } });
    assert.equal(data.thoughts[0].stale, 'edited'); assert.equal(data.impressions[0].stale, 'edited');
    data = heartData({ snapshot: { messages: [], name: '阿澈', userName: '小满' }, document: { heart } });
    assert.equal(data.thoughts[0].stale, undefined, '聊天还没读进来时不标');
    const swiped = chat(); swiped[3] = reply('换了一页', 'a2b', { swipes: [{ text: '第二层回复', date: 'a2' }, { text: '换了一页', date: 'a2b' }], swipe: 1 });
    assert.equal(heartItemState(swiped, heart.thoughts[0]), 'swiped');
    const settings = { diaryInject: true, thoughtInject: true, recent: 3 };
    assert.equal(heartInjection({ heart }, settings, { messages: chat(), name: '阿澈', userName: '小满' }).ids.length, 1);
    const injected = heartInjection({ heart }, settings, { messages: swiped, name: '阿澈', userName: '小满' });
    assert.equal(injected.text, '', '出自另一页的不带进去');
    assert.notEqual(heartInjection({ heart }, settings, { messages: edited, name: '阿澈', userName: '小满' }).text, '', '正文小改的照常带');
    const kept = { heart: structuredClone(heart) };
    applyHeartOperation(kept, { type: 'heartSettle', moves: [{ kind: 'thought', itemId: 'b', src: replySource(edited[3], 4) }], drops: [], at: 9 }, 'k');
    assert.equal(heartItemState(edited, kept.heart.thoughts[0]), 'ok', '点了保留：出处换成眼下的样子');
    const forgot = { heart: structuredClone(heart) };
    applyHeartOperation(forgot, { type: 'heartSettle', moves: [], drops: [], forget: [{ kind: 'impression', itemId: 'i' }], at: 9 }, 'f');
    assert.equal(forgot.heart.impressions[0].src, undefined);
});

test('a new 存照 never rewrites an older one, even when the reply still names an old id', async () => {
    const { takeImpressions } = await import('../yimu/heart-core.mjs');
    const doc = { observations: [] }, names = { char: '阿澈', user: '小满' };
    const round = (floor, body) => {
        const { items } = takeImpressions(body, names, doc, { day: `第${floor}日` });
        applyHeartOperation(doc, { type: 'heartDiary', at: floor, impressions: items, events: [], used: [], impressionFloor: floor, replaceFloor: floor }, `f${floor}`);
    };
    round(10, '<忆幕之存照 对象="小满" 把握="微茫">第一条</忆幕之存照><忆幕之存照 对象="小满" 把握="微茫">第二条</忆幕之存照>');
    const [first, second] = doc.heart.impressions.map(item => item.id);
    round(20, `<忆幕之存照 对象="小满" 把握="渐朗" 沿用="${first}">第三条</忆幕之存照>`);
    round(30, `<忆幕之存照 对象="小满" 把握="渐朗" 沿用="${second}">第四条</忆幕之存照>`);
    assert.deepEqual(doc.heart.impressions.map(item => item.text), ['第一条', '第二条', '第三条', '第四条']);
});

test('手动凝成存照 only adds evidence to a settled 存照; its wording stays', async () => {
    const { parseDiary } = await import('../yimu/heart-core.mjs');
    const settled = { id: 'i1', about: '小满', text: '原来的话。', sure: 2, days: [{ day: '一', text: '甲', at: 1 }], at: 1, updatedAt: 1 };
    const work = { heart: { impressions: [settled] }, traces: [{ id: 't1', about: '小满', text: '新细节', at: 2 }], slices: [] };
    const { impressions } = parseDiary(JSON.stringify({ impressions: [{ id: 'i1', about: '小满', text: '换掉的话。', traces: [1], was: '原来的话。' }] }), work);
    assert.deepEqual(impressions.map(item => [item.id, item.text, item.traces.length, item.was]), [['i1', '原来的话。', 1, undefined]]);
});
