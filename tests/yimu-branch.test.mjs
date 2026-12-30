// ST 原生分支（用户 2026-12-02：先问再带）：分出来的聊天按「两边从头一致的最后一层」截，带上原聊天那一层以前的记忆。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fingerprintMessages } from '../yimu/contract.mjs';
import { createYimuStore } from '../yimu/server-store.mjs';

const main = { avatar: 'Hero.png', file: 'Main story', integrity: 'main-identity' };
const branch = { avatar: 'Hero.png', file: 'Branch #5', integrity: 'branch-identity' };
const message = (i, text = `第 ${i + 1} 层正文。`) => ({ name: i % 2 ? '甲' : '乙', is_user: i % 2 === 0, mes: text, send_date: String(i) });
const mainMessages = Array.from({ length: 10 }, (_, i) => message(i));
// 分支在第 6 层之后分出：前 6 层一样，后面是新写的。
const branchMessages = [...mainMessages.slice(0, 6), message(6, '分支里另写的第 7 层。'), message(7, '分支里另写的第 8 层。')];

async function fixture(t) {
    const parent = await fs.realpath(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, 'yimu-branch-test-'));
    const account = path.join(root, 'account'), chats = path.join(account, 'chats');
    await fs.mkdir(path.join(chats, 'Hero'), { recursive: true });
    const request = { user: { profile: { handle: 'fixture' }, directories: { root: account, chats } } };
    const chatFile = binding => path.join(chats, 'Hero', `${binding.file}.jsonl`);
    const writeChat = (binding, messages, extra = {}) => fs.writeFile(chatFile(binding), [{ chat_metadata: { integrity: binding.integrity, ...extra } }, ...messages].map(row => JSON.stringify(row)).join('\n'), 'utf8');
    t.after(() => fs.rm(root, { recursive: true }));
    const store = createYimuStore({ hostCwd: root });
    await writeChat(main, mainMessages); await writeChat(branch, branchMessages, { main_chat: main.file });
    const hashes = await fingerprintMessages(mainMessages);
    await store.change(request, main, { id: 'enable', type: 'enable', enabled: true, expectedRevision: 0, range: { start: 1, end: 10, total: 10 } });
    await store.change(request, main, { id: 'growth', type: 'growth', value: true, expectedRevision: 1 });
    await store.change(request, main, { id: 'limit', type: 'growthLimit', value: 500, expectedRevision: 2 });
    await store.change(request, main, { id: 'inject', type: 'growthInject', value: true, expectedRevision: 3 });
    const epoch = (await store.read(request, main)).document.epoch;
    for (const [id, start, end] of [['a', 1, 3], ['b', 4, 6], ['c', 7, 9]]) await store.change(request, main, { id: `add_${id}`, type: 'append', expectedEpoch: epoch,
        growth: {base: {text: '谨慎。', card: 'b'.repeat(64), at: 1}, at: 2, items: [{floor: end, dir: 'keep', point: '谨慎', text: '先问来意'}]},
        entry: { id, kind: 'summary', text: `切片 ${id}`, source: { start, end, hashes: hashes.slice(start - 1, end) } } });
    await store.change(request, main, { id: 'mem', type: 'memRecord', range: { start: 1, end: 9 }, at: 5,
        items: [{ who: '甲', text: '第二层的雨。', strength: 3, floor: 2 }, { who: '甲', text: '第八层的灯。', strength: 3, floor: 8 }], later: [], seen: [] });
    return { store, request, chatFile, writeChat };
}

test('a dry run says how far the branch shares the story; carrying copies only what lies before it', async t => {
    const f = await fixture(t);
    assert.deepEqual(await f.store.manageBranch(f.request, { target: branch, sourceFile: main.file, dry: true }), { copied: false, dry: true, cutoff: 6, slices: 2, title: main.file });
    assert.equal((await f.store.read(f.request, branch)).document.revision, 0, 'dry run writes nothing');
    assert.deepEqual(await f.store.manageBranch(f.request, { target: branch, sourceFile: main.file }), { copied: true, cutoff: 6, slices: 2 });
    const doc = (await f.store.read(f.request, branch)).document;
    assert.deepEqual(doc.binding, branch);
    assert.equal(doc.enabled, true);
    assert.equal(doc.growth, undefined);
    assert.equal(doc.growthInject, undefined);
    assert.equal(doc.growthLimit, 500);
    assert.deepEqual(doc.heart.selfTraces.map(item => item.floor), [3, 6]);
    assert.equal((await f.store.read(f.request, main)).document.growth, true);
    assert.deepEqual(doc.entries.map(entry => entry.id), ['a', 'b'], 'the slice after the branch point stays behind');
    assert.deepEqual(doc.recollect.fragments.map(item => item.floor), [2], 'private memories are cut at the branch point too');
    assert.equal((await f.store.read(f.request, main)).document.entries.length, 3, 'the main story is untouched');
    assert.deepEqual(await f.store.manageBranch(f.request, { target: branch, sourceFile: main.file }), { copied: false, exists: true }, 'never overwrites');
});

test('works when the main chat file is gone (slices are checked against the branch itself); nothing to carry says so', async t => {
    const f = await fixture(t);
    await fs.rm(f.chatFile(main));
    const result = await f.store.manageBranch(f.request, { target: branch, sourceFile: main.file, dry: true });
    assert.deepEqual([result.cutoff, result.slices], [6, 2]);
    assert.deepEqual(await f.store.manageBranch(f.request, { target: branch, sourceFile: 'Nobody' }), { copied: false, missing: true });
    await assert.rejects(f.store.manageBranch(f.request, { target: branch, sourceFile: branch.file }), /原聊天无效/);
    await assert.rejects(f.store.manageBranch(f.request, { target: branch, sourceFile: '../x' }), /原聊天无效/);
});
