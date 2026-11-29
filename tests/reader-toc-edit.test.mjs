// 目录手动修正（S5）：目录树升降删、按 h1–h3 重建；TXT 按行定章／卷／正文后重新分章，投影不变、坐标经全局位置换算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXml } from './helpers/xml-tree.mjs';
import { sanitizeBookDocument } from '../features/reader/qianmu-reader-sanitize.js';
import { topBlocks, createProjection } from '../features/reader/qianmu-reader-model.js';
import { splitTxtUnits } from '../features/reader/qianmu-reader-txt.js';
import { buildTxtBook } from '../features/reader/qianmu-reader-import.js';
import { tocFlat, tocTree, tocTreeOp, headingToc, resplitTxtRecord, txtLineAt, txtMissing, retargetPositions, editRecordToc, tocEditable, applyReaderTocEdit } from '../features/reader/qianmu-reader-toc-edit.js';

const para = n => `这是第${n}段占位正文，内容只用来凑足长度，让每一章都超过五百个字，规则才会选中它。`.repeat(12);
const TEXT = ['扉页的话', '第一章 开端', para(1), '这一行本该是章名', para(2), '第二章 中段', para(3), '第三章 结尾', para(4)].join('\n');
function txtRecord() {
  const split = splitTxtUnits(TEXT);
  return buildTxtBook({ ...split, projection: TEXT, wrap: '', encoding: 'utf-8' }, { title: '占位', author: '', source: null }).record;
}
const joined = record => record.chapters.map(c => c.content).join('');

test('tree ops: promote, demote and delete move the whole subtree; impossible moves return null', () => {
  const toc = tocTree([{ label: 'A', unit: 0, depth: 0 }, { label: 'A1', unit: 1, depth: 1 }, { label: 'A1a', unit: 2, depth: 2 }, { label: 'B', unit: 3, depth: 0 }]);
  const depths = t => tocFlat(t).map(r => `${r.label}:${r.depth}`).join(' ');
  assert.equal(depths(tocTreeOp(toc, 1, 'up')), 'A:0 A1:0 A1a:1 B:0');
  assert.equal(depths(tocTreeOp(toc, 3, 'down')), 'A:0 A1:1 A1a:2 B:1');
  assert.equal(depths(tocTreeOp(toc, 1, 'delete')), 'A:0 A1a:1 B:0');
  assert.equal(tocTreeOp(toc, 0, 'up'), null);
  assert.equal(tocTreeOp(toc, 0, 'down'), null);              // 第一行降不了
  assert.equal(tocTreeOp(toc, 2, 'down'), null);              // 比上一行深一级以上不行
  assert.equal(tocTreeOp(toc, 9, 'delete'), null);
  assert.equal(depths(tocTree([{ label: 'x', unit: 0, depth: 3 }, { label: 'y', unit: 1, depth: 5 }])), 'x:0 y:1');
});

test('rebuild from h1–h3: offsets are projection offsets within each unit; a unit whose text does not match is skipped', () => {
  const body = parseXml('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>卷一</h1><p>导言。</p><h2>第一节</h2><p>正文。</p><h3>小节</h3><p>细节。</p></body></html>').documentElement.childNodes.find(n => n.localName === 'body');
  const root = sanitizeBookDocument(body, { doc: 0 }).root;
  const blocks = topBlocks(root).blocks;
  const chapters = [{ title: '', content: '卷一\n导言。\n第一节\n正文。\n小节\n细节。' }, { title: '', content: '对不上' }];
  const toc = headingToc([blocks, blocks], chapters);
  assert.deepEqual(tocFlat(toc).map(r => [r.label, r.unit, r.off, r.depth]), [['卷一', 0, 0, 0], ['第一节', 0, 7, 1], ['小节', 0, 15, 2]]);
  assert.equal(chapters[0].content.slice(7, 10), '第一节');
});

test('TXT: marking a body line as chapter, a chapter as body, and a volume re-split without touching the projection', () => {
  const record = txtRecord();
  assert.equal(record.units.length, 4);                       // 扉页 + 三章
  const one = resplitTxtRecord(record, [{ line: '这一行本该是章名', as: 'chapter' }]);
  assert.equal(one.record.units.length, 5);
  assert.equal(joined(one.record), TEXT);
  assert.equal(one.record.units[2].title, '这一行本该是章名');
  assert.deepEqual(one.record.txt.overrides, [{ line: '这一行本该是章名', as: 'chapter' }]);
  const two = resplitTxtRecord(record, [{ line: '第二章 中段', as: 'body' }]);
  assert.equal(two.record.units.length, 3);
  assert.equal(joined(two.record), TEXT);
  const vol = resplitTxtRecord(record, [{ line: '第一章 开端', as: 'volume' }]);
  assert.equal(tocFlat(vol.record.toc)[0].label, '第一章 开端');
  assert.equal(joined(vol.record), TEXT);
  // 修正表里对不上任何一行：「找不到原位置」
  const lost = resplitTxtRecord(record, [{ line: '早就删掉的一行', as: 'chapter' }]);
  assert.deepEqual(lost.missing, ['早就删掉的一行']);
  assert.deepEqual(txtMissing(lost.record), [{ line: '早就删掉的一行', as: 'chapter' }]);
  assert.equal(txtLineAt(record.chapters, 1, 0), '第一章 开端');
  assert.equal(txtLineAt(record.chapters, 1, record.chapters[1].content.indexOf('这一行') + 2), '这一行本该是章名');
});

test('positions move through the global coordinate: read position, highlight ch, bookmark ch (with and without from)', () => {
  const record = txtRecord();
  const next = resplitTxtRecord(record, [{ line: '这一行本该是章名', as: 'chapter' }]).record;
  const a = createProjection(record.chapters), b = createProjection(next.chapters);
  const at = TEXT.indexOf('这是第2段') + 5;
  const ch = a.unitAt(at), off = at - a.starts[ch];
  const notes = [
    { id: 'h', kind: 'highlight', from: at, to: at + 4, ch, text: TEXT.slice(at, at + 4) },
    { id: 'b', kind: 'bookmark', from: a.starts[ch], ch },
    { id: 'old', kind: 'bookmark', from: null, ch: 2 },
  ];
  const moved = retargetPositions(record.chapters, next.chapters, { pos: { ch, off }, notes });
  assert.equal(b.starts[moved.pos.ch] + moved.pos.off, at);    // 同一个全局位置
  assert.equal(moved.pos.ch, 2);
  assert.equal(moved.notes[0].ch, 2);
  assert.equal(moved.notes[0].from, at);                       // 全局位置不改
  assert.equal(moved.notes[1].ch, 1);                          // 书签所在位置仍在旧第一章开头那一段
  assert.equal(moved.notes[2].ch, b.unitAt(a.starts[2]));
  assert.equal(next.chapters[moved.notes[0].ch].content.slice(at - b.starts[2], at - b.starts[2] + 4), notes[0].text);
});

test('editRecordToc: TXT tree ops become overrides; EPUB rebuilds from headings; old books are not editable', async () => {
  const record = txtRecord();
  const rows = tocFlat(record.toc);
  const del = await editRecordToc(record, { kind: 'tree', index: rows.findIndex(r => r.label === '第二章 中段'), act: 'delete' });
  assert.equal(del.resplit, true);
  assert.deepEqual(del.record.txt.overrides, [{ line: '第二章 中段', as: 'body' }]);
  const undo = await editRecordToc(del.record, { kind: 'unmark', line: '第二章 中段' });
  assert.equal(undo.record.units.length, record.units.length);
  assert.equal(await editRecordToc({ chapters: [{ title: 'x', content: 'y' }] }, { kind: 'tree', index: 0, act: 'up' }), null);
  assert.equal(tocEditable({ format: 1, chapters: [] }), false);
  const epub = { format: 2, parser: { name: 'epub' }, chapters: [{ title: '', content: '卷一\n导言。' }], units: [{ title: '', kind: 'toc', parts: [{ doc: 0, from: 0, to: 2 }] }], toc: [] };
  const body = parseXml('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>卷一</h1><p>导言。</p></body></html>').documentElement.childNodes.find(n => n.localName === 'body');
  const blocks = topBlocks(sanitizeBookDocument(body, { doc: 0 }).root).blocks;
  const rebuilt = await editRecordToc(epub, { kind: 'headings' }, { unitBlocks: async () => [blocks] });
  assert.equal(rebuilt.resplit, false);
  assert.equal(rebuilt.record.tocSource, 'headings');
  assert.deepEqual(tocFlat(rebuilt.record.toc).map(r => r.label), ['卷一']);
});

test('applyReaderTocEdit stores the record and moves the open reader position and notes', async () => {
  const record = txtRecord();
  const saved = {};
  const store = { getBook: async () => record, putBook: async (id, rec) => { saved[id] = rec; }, getReaderDoc: async () => null };
  const at = TEXT.indexOf('这是第2段'), a = createProjection(record.chapters), ch = a.unitAt(at);
  const view = { bookId: 'b1', chapterIndex: ch, offset: at - a.starts[ch], seenTo: 5, notes: { v: 1, notes: [{ id: 'h', kind: 'highlight', from: at, to: at + 2, ch }] } };
  const out = await applyReaderTocEdit({ kind: 'line', line: '这一行本该是章名', as: 'chapter' }, { view, store });
  assert.equal(saved.b1.units.length, 5);
  assert.equal(out.resplit, true);
  assert.equal(out.notesMoved, true);
  assert.equal(out.cache.projection.starts[view.chapterIndex] + view.offset, at);
  assert.equal(view.notes.notes[0].ch, view.chapterIndex);
  assert.equal(view.seenTo, null);
});
