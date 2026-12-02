// S6 收尾清理：书架条目里冻结的旧笔记（换算并经账户确认后才删）与派生的读位比例（没有 lastOffset 的按本机正文折一次）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readerCleanupDue, cleanupReaderShelf } from '../features/reader/qianmu-reader-cleanup.js';

test('due only while a shelf entry or a kept snapshot still has old notes or a ratio', () => {
  assert.equal(readerCleanupDue({ books: [{ id: 'a', lastOffset: 3 }], retainedMemoryBooks: [] }), false);
  assert.equal(readerCleanupDue({ books: [{ id: 'a', notes: [] }] }), true);
  assert.equal(readerCleanupDue({ books: [], retainedMemoryBooks: [{ id: 'x', lastScrollRatio: 0 }] }), true);
  assert.equal(readerCleanupDue(null), false);
});

test('ratios: kept offsets win, a missing offset is folded once from the local chapter, otherwise the chapter start; comics just drop it', async () => {
  const coread = { books: [
    { id: 'a', lastOffset: 40, lastScrollRatio: 0.9, lastChapterIndex: 1 },
    { id: 'b', lastScrollRatio: 0.5, lastChapterIndex: 2 },
    { id: 'c', lastScrollRatio: 0.5, lastChapterIndex: 0 },
    { id: 'd', mode: 'comic', lastScrollRatio: 0.3 },
  ], retainedMemoryBooks: [{ id: 'gone', lastScrollRatio: 0.2, lastChapterIndex: 4 }] };
  const asked = [];
  const out = await cleanupReaderShelf(coread, { chapterLength: async (id, ch) => { asked.push([id, ch]); return id === 'b' ? 300 : null; } });
  assert.deepEqual(asked, [['b', 2], ['c', 0]], 'only books without an offset load their chapter');
  assert.deepEqual(coread.books.map(book => [book.id, book.lastOffset, 'lastScrollRatio' in book]), [['a', 40, false], ['b', 150, false], ['c', 0, false], ['d', undefined, false]]);
  assert.deepEqual(coread.retainedMemoryBooks[0], { id: 'gone', lastChapterIndex: 4, lastOffset: 0 });
  assert.equal(out.ratios, 5); assert.equal(out.changed, true);
  assert.equal(readerCleanupDue(coread), false, 'nothing left: the end condition holds');
});

test('old notes: confirmed ones go; unconverted ones go only after the account confirms; the rest stay frozen for next time', async () => {
  const notes = [{ id: 'n1', kind: 'highlight', text: '一句' }];
  const coread = { books: [
    { id: 'done', notes, notesAt: 5 },
    { id: 'empty', notes: [] },
    { id: 'convert', notes },
    { id: 'notext', notes },
    { id: 'throws', notes },
  ] };
  const out = await cleanupReaderShelf(coread, { migrateNotes: async id => { if (id === 'throws') throw new Error('offline'); return id === 'convert'; } });
  assert.deepEqual(coread.books.map(book => [book.id, Array.isArray(book.notes)]), [['done', false], ['empty', false], ['convert', false], ['notext', true], ['throws', true]]);
  assert.deepEqual([out.notes, out.kept], [3, 2]);
  assert.equal(readerCleanupDue(coread), true, 'still due while frozen notes remain');
});
