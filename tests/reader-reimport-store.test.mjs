// 重新导入的写库（S6，方案 6.2 第 4、5 步）：新图按新编号先写；一个事务里换掉排版文档与样式、旧书记录拷到 ::legacy、写新书记录。
// 书记录在这期间被改过就整个放弃；数据管理里「重新导入前的旧版正文」单列一项，清除时连同只有旧版才用的图，聊天图与新书的图不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../qianmu-blobstore.js';
import { installMemoryIndexedDB } from './helpers/reader-idb-fixture.mjs';

const CHAT_IMAGE = 1700000000000000;
async function seed() {
  const idb = installMemoryIndexedDB(); store.configureBlobStoreAccount();
  await store.putBook('b', { meta: { title: '占位' }, fullText: '', chapters: [{ title: '一', content: '旧正文⟦img:1⟧⟦img:2⟧' }] });
  for (const n of [1, 2, CHAT_IMAGE]) await store.putReaderImage('b', n, new Blob([`img${n}`]));
  const db = [...idb.databases.values()][0];
  db.stores.get('reader_docs').set('b::d5', { xhtml: '<p>旧排版</p>' });
  db.stores.get('reader_assets').set('b::css::9', { text: 'p{}' });
  return { idb, db, old: await store.getBook('b') };
}
const built = () => ({
  record: { format: 2, chapters: [{ title: '一', content: '新正文' }], images: { 3: { w: 1, h: 1 } }, units: [] },
  docs: [['b::d0', { xhtml: '<p>新正文</p>' }], ['b::notes', { notes: {}, refs: {} }]], assets: [['b::css::1', { text: 'p{margin:0}' }]],
  images: [{ n: 3, blob: new Blob(['img3']) }], source: { blob: new Blob(['src']), name: 'a.epub', type: '', size: 3, sha256: 'x' }, cover: null,
});

test('reimport swaps docs, assets and the record in one go and keeps the old record as ::legacy', async () => {
  const { db, old } = await seed();
  await store.writeReimportedBook('b', built(), { legacy: { v: 1, record: old, images: [1, 2] }, expectSavedAt: old.savedAt });
  const rec = await store.getBook('b');
  assert.equal(rec.format, 2);
  assert.equal((await store.getReaderDoc('b::legacy')).record.chapters[0].content, '旧正文⟦img:1⟧⟦img:2⟧');
  assert.equal(await store.getReaderDoc('b::d5'), undefined, 'old layout documents are gone');
  assert.equal(await store.getReaderAsset('b::css::9'), undefined);
  assert.ok(await store.getReaderDoc('b::d0'));
  for (const n of [1, 2, 3, CHAT_IMAGE]) assert.ok(await store.getReaderImage('b', n), `image ${n} kept`);
  assert.equal((await store.getReaderSource('b')).name, 'a.epub');

  const usage = await store.estimateBlobStoreUsage();
  const legacy = usage.stores.find(s => s.name === store.READER_LEGACY_ITEM);
  assert.equal(legacy.label, '重新导入前的旧版正文');
  assert.equal(legacy.count, 1);
  assert.equal(usage.stores.find(s => s.name === 'reader_docs').count, 2, 'the legacy copy is not counted twice');

  const result = await store.clearStorageItems([store.READER_LEGACY_ITEM]);
  assert.deepEqual(result.cleared, [store.READER_LEGACY_ITEM]);
  assert.equal(await store.getReaderDoc('b::legacy'), undefined);
  assert.equal(await store.getReaderImage('b', 1), undefined, 'images only the old version used go with it');
  assert.ok(await store.getReaderImage('b', 3));
  assert.ok(await store.getReaderImage('b', CHAT_IMAGE));
  assert.ok(db.stores.get('reader_docs').has('b::d0'));
});

test('a record changed in the meantime aborts the swap; the new images written first are removed again', async () => {
  const { old } = await seed();
  await store.putBook('b', { ...old, meta: { title: '另一个标签页改过' } });
  await assert.rejects(store.writeReimportedBook('b', built(), { legacy: { v: 1, record: old, images: [1, 2] }, expectSavedAt: old.savedAt }), /READER_BOOK_CHANGED/);
  const rec = await store.getBook('b');
  assert.equal(rec.format, undefined, 'the book record is still the old one');
  assert.ok(await store.getReaderDoc('b::d5'));
  assert.equal(await store.getReaderDoc('b::legacy'), undefined);
  assert.equal(await store.getReaderImage('b', 3), undefined);
  assert.ok(await store.getReaderImage('b', 1));
});
