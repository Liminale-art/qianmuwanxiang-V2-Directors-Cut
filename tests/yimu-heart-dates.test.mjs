// 心间映照的时间（用户 2026-12-11：待凝定的印象时间不准，与私忆同一个原因）：痕迹与年表节点先用模型照原文写的那一刻
// （状态栏写明的也算），没写才取切片里覆盖那一层的场景；待凝定里的印象可以改时间。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseObservations, sceneDate, storyDateText } from '../yimu/contract.mjs';
import { applyHeartOperation } from '../yimu/heart-contract.mjs';
import { parseChronicle, parseDiary, chronicleAsk } from '../yimu/heart-core.mjs';
import { OBSERVATION_PROTOCOL } from '../yimu/core.mjs';
import { DEFAULTS } from '../yimu/contract.mjs';

const slices = [{ source: { start: 1, end: 10 }, scenes: [
    { date: '十年前的冬天', nature: 'memory', evidence: { floors: [2] } },
    { date: '三月初七', nature: 'present', evidence: { floors: [1, 2, 3] } },
    { date: '三月初八 清晨', nature: 'present', evidence: { floors: [7, 8] } }] }];

test('scene fallback: the present scene covering the floor, else the nearest earlier one; memories do not count', () => {
    assert.deepEqual([sceneDate(slices, 2), sceneDate(slices, 8), sceneDate(slices, 5), sceneDate(slices, 10), sceneDate(slices, 20)], ['三月初七', '三月初八 清晨', '三月初七', '三月初八 清晨', '']);
    assert.deepEqual([storyDateText('  不明 '), storyDateText('未知'), storyDateText('3月8日 21:40')], ['', '', '3月8日 21:40']);
});

test('traces: the request asks for the moment\'s time; the model date wins, then the covering scene', () => {
    assert.match(OBSERVATION_PROTOCOL, /"date":"这一刻的故事日期与时间，照原文写（状态栏里写明的也算）/);
    const read = parseObservations(JSON.stringify({ traces: [{ about: '乙', text: '她又点了辣的。', floor: 8, date: '3月8日 21:40' }, { about: '乙', text: '没写时间的。', floor: 8, date: '不明' }] }), { start: 1, end: 10 });
    assert.deepEqual(read.map(item => item.date), ['3月8日 21:40', undefined]);
    assert.deepEqual(read.map(item => item.date || sceneDate(slices, item.floor)), ['3月8日 21:40', '三月初八 清晨'], '原先取的是第一个有日期的场景（回忆里的冬天）');
});

test('chronicle events: model date first, then the scene covering that floor', () => {
    assert.match(chronicleAsk({ ...DEFAULTS }, { char: '甲', user: '乙' }, {}).protocol, /"date":"这件事的故事日期与时间/);
    const events = parseChronicle(JSON.stringify({ events: [{ title: '初见', text: '两人第一次说话。', floor: 2 }, { title: '告别', text: '清晨分别。', floor: 8, date: '三月初九' }] }), { start: 1, end: 10 }, slices);
    assert.deepEqual(events.map(item => item.date), ['三月初七', '三月初九']);
    const diary = parseDiary(JSON.stringify({ impressions: [], events: [{ title: '再会', text: '又见面了。', floor: 7 }] }), { traces: [], slices, heart: { impressions: [] } });
    assert.equal(diary.events[0].date, '三月初八 清晨');
});

test('a pending trace can get, change and lose its story date', () => {
    const doc = { observations: [{ id: 't1', about: '乙', text: '她又点了辣的。', floor: 8, at: 1, date: '十年前的冬天' }], heart: undefined };
    applyHeartOperation(doc, { type: 'heartEdit', kind: 'trace', itemId: 't1', about: '乙', text: '她又点了辣的。', date: '三月初八 晚', at: 2 }, 'e1');
    assert.equal(doc.observations[0].date, '三月初八 晚');
    applyHeartOperation(doc, { type: 'heartEdit', kind: 'trace', itemId: 't1', about: '乙', text: '改了内容。', at: 3 }, 'e2');
    assert.equal(doc.observations[0].date, '三月初八 晚', '没给日期：不动');
    applyHeartOperation(doc, { type: 'heartEdit', kind: 'trace', itemId: 't1', about: '乙', text: '改了内容。', date: '', at: 4 }, 'e3');
    assert.equal(doc.observations[0].date, undefined, '给了空的：去掉');
});
