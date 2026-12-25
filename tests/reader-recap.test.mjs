import test from 'node:test';
import assert from 'node:assert/strict';
import * as reader from '../qianmu-reader.js';

const DAY = 86400000, projection = reader.createProjection(['雨夜', '站台', '来信'].map((title) => ({ title, content: '字'.repeat(100) })));
const book = (id, charFrom, charTo) => reader.normalizeCoreadSlice({ id, src: 'text', summary: `${id}事`, coveredFrom: charFrom, coveredTo: charTo, provenance: { source: 'book', charFrom, charTo } });
const talk = (id, createdAt, readTo) => reader.normalizeCoreadSlice({ id, src: 'dialog', summary: `${id}话`, provenance: { source: 'dialog', createdAt, readTo, dialogFrom: 0, dialogTo: 3 } });
const ids = (recap) => recap && [recap.book.map((x) => x.id), recap.talk.map((x) => x.id)];

test('only a book left for three days or more counts as away', () => {
  const now = 100 * DAY;
  assert.deepEqual([now - 3 * DAY, now - 3 * DAY + 1, now - 9.5 * DAY, 0, null, undefined, now + DAY].map((at) => reader.awayDays(at, now)), [3, 0, 9, 0, 0, 0, 0]);
});

test('the card takes the two passages before the reading position and the latest talk, never past what was read', () => {
  const slices = [book('一', 0, 80), book('三', 150, 220), book('二', 80, 150), book('后', 220, 290), talk('旧', 1, 50), talk('新', 5, 180), talk('远', 9, 280)];
  const at = (readTo, readMax = readTo, days = 4) => reader.buildRecap(slices, { days, readTo, readMax, projection });
  assert.deepEqual(ids(at(200, 230)), [['二', '三'], ['新']], 'the page now open may begin inside the last passage');
  assert.deepEqual(ids(at(160)), [['一', '二'], ['旧']]); assert.deepEqual(ids(at(60, 300)), [['一'], ['远']], 'after paging back, later passages stay out');
  assert.equal(at(200, 230).book[1].place, '站台 到 来信'); assert.equal(at(200, 230, 0), null); assert.equal(reader.buildRecap([], { days: 5, readTo: 200, readMax: 200, projection }), null);
  assert.equal(at(10), null, 'nothing usable: no card');
});

test('the companion hears about the gap until it has spoken once after reopening', () => {
  const old = [{ role: 'friend', text: '早', ts: 10 }];
  assert.match(reader.awayNote(5, old, 100, '我'), /距我上次翻开这本书已有 5 天/); assert.equal(reader.awayNote(0, old, 100, '我'), '');
  assert.match(reader.awayNote(5, [...old, { role: 'friend', text: '', ts: 200 }], 100, '我'), /5 天/, 'an empty placeholder is not speech');
  assert.equal(reader.awayNote(5, [...old, { role: 'friend', text: '回来啦', ts: 200 }], 100, '我'), '');
});
