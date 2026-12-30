import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperation, createDocument, validateDocument } from '../yimu/contract.mjs';
import { carryHeart } from '../yimu/heart-contract.mjs';
import { growthAsk, growthLog, readGrowth } from '../yimu/growth-core.mjs';
import { portableDocument, restoreBackupDocument } from '../yimu/backup-contract.mjs';
import { mergeBackupDocument } from '../yimu/backup-merge.mjs';
import { heartData, heartExportHtml } from '../yimu/heart-view.mjs';
import { HEART_THEMES } from '../yimu/heart-themes.mjs';

const binding = { avatar: 'Actor.png', file: 'story', integrity: 'key-story' };
const base = { card: 'c'.repeat(64), text: '原设仅供比对。', at: 1 };
const keep = { point: '不交钥匙', text: '拒绝生人代管', floor: 1, dir: 'keep' };
const change = (document, operation) => applyOperation(document, operation).document;
const start = () => change({...createDocument(binding), enabled: true}, {id: 'on', type: 'growth', expectedRevision: 0, value: true});
const add = (id = 'first', start = 1) => ({
    type: 'append', id, expectedEpoch: 1,
    entry: {id, kind: 'summary', text: '切片', source: {start, end: start + 1, hashes: ['a'.repeat(64), 'b'.repeat(64)]}},
    growth: {base, items: [{...keep, floor: start}], at: 4},
});

test('年轮 is absent on old documents, disabled on other chats and cannot outlive an in-flight opt-out', () => {
    const old = validateDocument({...createDocument(binding), schema: 7});
    assert.equal(old.growth, undefined);
    assert.equal(old.heart, undefined);
    assert.throws(() => change(old, {type: 'growth', id: 'no', value: true, expectedRevision: 0}), /启用/);
    const doc = start();
    assert.deepEqual(doc.settings, old.settings);
    assert.equal(createDocument({...binding, file: 'other'}).growth, undefined);
    const off = change(doc, {type: 'growth', id: 'off', value: false, expectedRevision: 1});
    assert.throws(() => change(off, add()), /设置已变化/);
    assert.equal(change(off, {...add(), expectedEpoch: off.epoch}).heart, undefined);
    assert.throws(() => change(doc, {type: 'growth', id: 'stale', value: false, expectedRevision: 0}), /另一设备/);
});

test('年轮 derives identity, evidence and story coordinates from the adopted slice; retries do not duplicate', () => {
    const id = 'i'.repeat(99);
    const op = add(id + '1');
    Object.assign(op.growth.items[0], {id: 'forged', hash: 'f'.repeat(64), inherited: true, observedAt: 9, unknown: 'discard'});
    const doc = change(start(), op);
    const item = doc.heart.selfTraces[0];
    assert.deepEqual(item, {...keep, id: id + '1_0', cause: '', aware: null, date: '', at: 4, card: base.card,
        hash: 'a'.repeat(64), validFrom: 1, observedAt: 2});
    assert.deepEqual(change(doc, op), doc);
    const next = change(doc, add(id + '2', 3));
    assert.equal(new Set(next.heart.selfTraces.map(x => x.id)).size, 2);
    assert.deepEqual(carryHeart(next.heart, 3).selfTraces, [item]);
    const inherited = carryHeart(next.heart, 2, {continuation: true});
    const continued = change({...start(), heart: inherited}, add('local'));
    assert.deepEqual(continued.heart.selfTraces.map(row => !!row.inherited), [true, false]);
    const broken = add('invalid', 3);
    broken.growth.items[0].floor = 2;
    assert.throws(() => change(doc, broken), /对比或出处/);
    assert.deepEqual(doc.heart.selfTraces, [item]);
});

test('年轮 never infers a cause, date or awareness from a shift; rejects broken batches without clearing evidence', async () => {
    const ask = await growthAsk({personality: '有戒心'}, '阿澈');
    const parse = (value, slices = []) => readGrowth(JSON.stringify(value), ask, {start: 1, end: 2}, slices, 2);
    const shift = {...keep, dir: 'shift', text: '交给初见的人', date: '未知'};
    const value = {base: base.text, selves: [shift]};
    const result = parse(value);
    assert.equal(result.items[0].date, '');
    assert.equal(result.items[0].aware, null);
    assert.doesNotMatch(growthLog(result), /缘由|意识到|漂移/);
    assert.equal(parse(value, [{source: {start: 1, end: 2}, scenes: [
        {date: '昨日', nature: 'memory'}, {date: '初三', nature: 'present', evidence: {floors: [1]}}]}]).items[0].date, '初三');
    for (const bad of [{}, {selves: []}, {base: '人'.repeat(301), selves: []}, {...value, selves: [keep, keep, keep]},
        ...[{floor: 0}, {dir: 'drift'}, {point: ''}, {text: '长'.repeat(41)}, {cause: 3}, {aware: 'true'}].map(p => ({...value, selves: [keep, {...shift, ...p}]}))]) {
        assert.equal(parse(bad), null);
    }
    assert.deepEqual(parse({...value, selves: []}).items, []);
    assert.equal(await growthAsk({persona: '用户'}, '阿澈'), null);
});

test('年轮 backup restores evidence, never permission, and merges without replacing the recipient or mixing baselines', () => {
    const original = change(start(), add());
    const portable = portableDocument(original);
    assert.equal(portable.growth, undefined);
    const restore = doc => restoreBackupDocument(doc, {binding, mappings: {source_0: binding}}).document;
    const restored = restore(portable);
    assert.deepEqual(restored.heart, original.heart);
    assert.equal(restored.growth, undefined);
    assert.equal(restore(createDocument(binding)).heart, undefined);
    const merge = (target, id) => mergeBackupDocument(target, restored, {operationId: id, packageId: 'backup'});
    const merged = merge(createDocument(binding), 'once').document;
    assert.deepEqual(merged.heart, restored.heart);
    assert.equal(merge(merged, 'twice').outcome, 'duplicate');
    const local = structuredClone(original);
    local.heart.selfTraces[0].text = '保留本地对比';
    assert.deepEqual(merge(local, 'local').document.heart, local.heart);
    local.heart.base.card = 'd'.repeat(64);
    local.heart.selfTraces = [];
    assert.deepEqual(merge(local, 'different').document.heart, local.heart);
});

test('年轮 is private to the memory file; a shared heart page and loose cleanup cannot introduce or erase it', () => {
    const doc = change(start(), add());
    const html = heartExportHtml(HEART_THEMES[0], heartData({document: doc}), doc.heart);
    assert.doesNotMatch(html, /原设仅供比对|拒绝生人代管|selfTraces/);
    assert.equal(change(start(), {id: 'html', type: 'heartImport', heart: doc.heart}).heart.base, undefined);
    assert.deepEqual(change(doc, {id: 'loose', type: 'heartClear', scope: 'loose'}).heart, doc.heart);
    assert.deepEqual(change(doc, {id: 'old', type: 'purge', scope: 'traces', expectedRevision: doc.revision}).heart, doc.heart);
    assert.equal(change(doc, {id: 'clear', type: 'heartClear'}).heart.base, undefined);
    const purged = change(doc, {id: 'all', type: 'purge', scope: 'all', expectedRevision: doc.revision});
    assert.equal(purged.heart, undefined);
    assert.equal(purged.growth, true);
});
