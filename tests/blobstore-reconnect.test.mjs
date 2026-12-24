import test from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../qianmu-blobstore.js';

// 浏览器断开本机资料库的连接后：下一次读要重开连接，不能一直沿用断掉的那条。
function fakeDatabase(rows) {
  const opened = [];
  return { opened, open() {
    const req = {}, db = { dead: false, failReads: 0, close() { this.dead = true; }, transaction() {
      if (this.dead) throw new DOMException('The database connection is closing.', 'InvalidStateError');
      return { objectStore: () => ({ get: key => {
        const r = {}, fail = db.failReads > 0; if (fail) db.failReads--;
        setImmediate(() => { if (fail) { r.error = new DOMException('Connection lost', 'UnknownError'); r.onerror?.(); } else { r.result = rows[key]; r.onsuccess?.(); } });
        return r;
      } }) };
    } };
    opened.push(db);
    setImmediate(() => { req.result = db; req.onsuccess(); });
    return req;
  } };
}
async function withDatabase(rows, run) {
  const saved = globalThis.indexedDB, fake = fakeDatabase(rows);
  globalThis.indexedDB = fake; store.configureBlobStoreAccount();
  try { await run(fake.opened); } finally { globalThis.indexedDB = saved; store.configureBlobStoreAccount(); }
}

test('a connection that died without a close event is replaced on the next read', () => withDatabase({ b: { notes: [] }, 'b::1': 'page' }, async opened => {
  await store.getReaderNotes('b');
  opened[0].dead = true;
  assert.deepEqual(await store.getReaderNotes('b'), { notes: [] });
  assert.equal(await store.getReaderImage('b', 1), 'page');
  assert.equal(opened.length, 2);
}));
test('the browser close event drops the cached connection', () => withDatabase({ b: 1 }, async opened => {
  await store.getReaderNotes('b');
  opened[0].onclose();
  await store.getReaderNotes('b');
  assert.equal(opened.length, 2);
}));
test('a read interrupted once is repeated, a lasting failure is still reported', () => withDatabase({ b: 1 }, async opened => {
  await store.getReaderNotes('b');
  opened[0].failReads = 1;
  assert.equal(await store.getReaderNotes('b'), 1);
  opened[0].failReads = 2;
  await assert.rejects(store.getReaderNotes('b'), { name: 'UnknownError' });
}));
