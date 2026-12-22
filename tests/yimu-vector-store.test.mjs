// 忆幕服务端的向量存储：真实的本机文件与路由处理，不发网络请求。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createYimuStore} from '../yimu/server-store.mjs';
import {createVectorHandlers, validateVectorIndex, vectorStorageName, VECTOR_LIMITS} from '../yimu/vector-store.mjs';
import {createVectorIndex, encodeVector, decodeVector, textHash} from '../yimu/vector-index.mjs';

const binding = {avatar: 'Vec.png', file: 'Vector-chat', integrity: 'vec_identity'};
async function fixture(t) {
    const parent = await fs.realpath(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, 'yimu-vector-store-test-'));
    const account = path.join(root, 'account'), chats = path.join(account, 'chats');
    await fs.mkdir(chats, {recursive: true});
    t.after(async () => { const real = await fs.realpath(root); assert.equal(path.dirname(real), parent); await fs.rm(real, {recursive: true}); });
    const request = {user: {profile: {handle: 'fixture'}, directories: {root: account, chats}}};
    const store = createYimuStore({hostCwd: root});
    const files = async () => (await fs.readdir(path.join(account, '.yimu'))).filter(name => name.startsWith('vec-')).sort();
    return {store, request, account, files};
}
const key = index => index.toString(16).padStart(64, '0');
const vec = (...values) => encodeVector(values);

test('向量编码：Float32 进出一致，长度不对或解不开的当作没有', () => {
    const encoded = vec(0.5, -0.25, 1);
    assert.deepEqual([...decodeVector(encoded, 3)], [0.5, -0.25, 1]);
    assert.equal(decodeVector(encoded, 2), null); assert.equal(decodeVector('***', 3), null);
});

test('服务端：写入、按修订号读、替换与去掉；没变的写入不涨修订号', async t => {
    const f = await fixture(t);
    assert.deepEqual(await f.store.vectorsRead(f.request, binding, {}), {revision: 0, model: '', dims: 0, items: {}});
    const first = await f.store.vectorsWrite(f.request, binding, {model: 'm', dims: 2, put: {[key(1)]: vec(1, 0), [key(2)]: vec(0, 1)}});
    assert.deepEqual(first, {revision: 1, count: 2, model: 'm', dims: 2});
    assert.equal((await f.files()).length, 1);
    assert.deepEqual(await f.store.vectorsRead(f.request, binding, {ifRevision: 1}), {revision: 1, model: 'm', dims: 2, unchanged: true});
    assert.equal(Object.keys((await f.store.vectorsRead(f.request, binding, {ifRevision: 0})).items).length, 2);
    assert.equal((await f.store.vectorsWrite(f.request, binding, {model: 'm', dims: 2, put: {[key(1)]: vec(1, 0)}})).revision, 1, '同样的内容不算改动');
    const second = await f.store.vectorsWrite(f.request, binding, {model: 'm', dims: 2, put: {[key(3)]: vec(1, 1)}, drop: [key(1)]});
    assert.deepEqual([second.revision, second.count], [2, 2]);
    assert.deepEqual(Object.keys((await f.store.vectorsRead(f.request, binding, {})).items).sort(), [key(2), key(3)]);
});

test('服务端：模型或维度变了整份换掉；reset 清空；格式不对的一律拒收、原文件不动', async t => {
    const f = await fixture(t);
    await f.store.vectorsWrite(f.request, binding, {model: 'm', dims: 2, put: {[key(1)]: vec(1, 0)}});
    const swapped = await f.store.vectorsWrite(f.request, binding, {model: 'n', dims: 3, put: {[key(2)]: vec(1, 0, 0)}});
    assert.deepEqual([swapped.count, swapped.model, swapped.dims], [1, 'n', 3]);
    assert.deepEqual(Object.keys((await f.store.vectorsRead(f.request, binding, {})).items), [key(2)]);
    for (const body of [{model: '', dims: 3}, {model: 'n', dims: 0}, {model: 'n', dims: VECTOR_LIMITS.dims + 1}, {model: 'n', dims: 3, put: {bad: vec(1, 0, 0)}},
        {model: 'n', dims: 3, put: {[key(3)]: vec(1, 0)}}, {model: 'n', dims: 3, put: {[key(3)]: 'not base64!!!!!!'}}, {model: 'n', dims: 3, drop: ['../x']}]) {
        await assert.rejects(f.store.vectorsWrite(f.request, binding, body), error => error.status === 400);
    }
    assert.deepEqual(Object.keys((await f.store.vectorsRead(f.request, binding, {})).items), [key(2)]);
    assert.equal((await f.store.vectorsWrite(f.request, binding, {model: 'n', dims: 3, reset: true})).count, 0);
    assert.throws(() => validateVectorIndex({schema: 1, revision: 1, model: '', dims: 0, items: {[key(1)]: vec(1)}}));
});

test('服务端：向量按账户、按聊天分开；文件名与记忆文件同一个哈希', async t => {
    const f = await fixture(t);
    await f.store.vectorsWrite(f.request, binding, {model: 'm', dims: 1, put: {[key(1)]: vec(1)}});
    const other = {...binding, file: 'Another-chat'};
    assert.deepEqual((await f.store.vectorsRead(f.request, other, {})).items, {});
    assert.equal(vectorStorageName(`chat-${'a'.repeat(64)}.json`), `vec-${'a'.repeat(64)}.json`);
    const stranger = {user: {profile: {handle: 'other'}, directories: {root: path.join(path.dirname(f.account), 'second'), chats: path.join(path.dirname(f.account), 'second', 'chats')}}};
    await fs.mkdir(stranger.user.directories.chats, {recursive: true});
    assert.deepEqual((await f.store.vectorsRead(stranger, binding, {})).items, {});
});

test('服务端：聊天改名时向量跟着挪（目标已有就不覆盖），记忆文件删掉时一起删', async t => {
    const f = await fixture(t);
    await f.store.vectorsWrite(f.request, binding, {model: 'm', dims: 1, put: {[key(1)]: vec(1)}});
    const folder = path.join(f.account, '.yimu'), [stored] = await f.files();
    const handlers = createVectorHandlers({io: fs});
    const from = stored.replace(/^vec-/, 'chat-'), to = `chat-${'b'.repeat(64)}.json`;
    assert.equal(await handlers.vectorsFollow({folder}, from, to), true);
    assert.deepEqual(await f.files(), [`vec-${'b'.repeat(64)}.json`]);
    assert.equal(await handlers.vectorsFollow({folder}, from, to), false, '原来那份已经不在');
    await fs.writeFile(path.join(folder, stored), 'x');
    assert.equal(await handlers.vectorsFollow({folder}, from, to), false, '目标已有向量：不覆盖');
    await handlers.vectorsDiscard({folder}, to); await handlers.vectorsDiscard({folder}, to);
    assert.deepEqual(await f.files(), [stored]);
});

test('浏览器侧索引：攒着成批存、换聊天不串、存失败的留着重发、模型变了整份换', async t => {
    const f = await fixture(t);
    let broken = false; const writes = [];
    const client = {vectorsRead: (target, query) => f.store.vectorsRead(f.request, target, query),
        vectorsWrite: async (target, body) => { if (broken) throw new Error('存不上'); writes.push({file: target.file, count: Object.keys(body.put || {}).length, reset: body.reset === true}); return f.store.vectorsWrite(f.request, target, body); }};
    const index = createVectorIndex({client, flushDelayMs: 100000, chunk: 2});
    await index.open(binding);
    for (const [text, value] of [['甲', [1, 0]], ['乙', [0, 1]], ['丙', [1, 1]]]) await index.remember('m', text, value);
    assert.equal(index.status().pending, 3);
    broken = true; await index.flush();
    assert.match(index.status().error, /存不上/); assert.equal(index.status().pending, 3, '没存成的还在');
    broken = false; await index.flush();
    assert.deepEqual(writes.map(item => item.count), [2, 1], '按批发'); assert.equal(index.status().pending, 0); assert.equal(index.status().error, '');
    assert.deepEqual([...(await index.lookup('m', ['甲', '丁'])).keys()], ['甲']);
    assert.equal((await index.lookup('另一个模型', ['甲'])).size, 0, '别的模型的向量不拿来用');

    // 换聊天：上一个聊天的索引读不到这个聊天里，回去还在。
    const other = {...binding, file: 'Another-chat'};
    await index.open(other);
    assert.equal(index.status().count, 0);
    await index.open(binding);
    assert.equal(index.status().count, 3);
    // 另一处新开的索引（另一台设备）读到的是同一份。
    const second = createVectorIndex({client});
    await second.open(binding);
    assert.deepEqual([...(await second.lookup('m', ['乙'])).get('乙')], [0, 1]);
    // 正文没了的向量去掉；模型变了整份换。
    assert.equal(await index.retain(['甲', '乙']), 1); await index.flush();
    assert.deepEqual(Object.keys((await f.store.vectorsRead(f.request, binding, {})).items).sort(), [await textHash('甲'), await textHash('乙')].sort());
    await index.remember('n', '甲', [1, 0, 0]); await index.flush();
    const swapped = await f.store.vectorsRead(f.request, binding, {});
    assert.deepEqual([swapped.model, swapped.dims, Object.keys(swapped.items).length], ['n', 3, 1]);
    assert.equal(await index.clear(), 1);
    assert.equal(Object.keys((await f.store.vectorsRead(f.request, binding, {})).items).length, 0);
});
