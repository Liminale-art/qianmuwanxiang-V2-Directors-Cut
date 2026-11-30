import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReaderShell, renderReaderHome, renderReaderStats, readerPageOf, homeCardOrder, moveHomeCard, toggleHomeCard, renderReaderHeat, monthCells, booksIn, readGoalOf } from '../features/reader/qianmu-reader-home-view.js';
import { readerSummary } from '../features/reader/qianmu-reader-log.js';

const esc = value => String(value).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const now = new Date(2026, 10, 28, 21, 0, 0).getTime();
const log = {
  time: { days: { '2026-11-28': 30 * 60000 }, chars: { 'a.png': { name: '书友甲', ms: 30 * 60000, last: 0 }, 'b.png': { name: '书友乙', ms: 10 * 60000, last: 0 } } },
  books: { b1: { ms: 30 * 60000, chars: 5200, last: now, done: now, first: now - 3 * 86400000, pals: ['a.png'] }, b2: { ms: 5 * 60000, chars: 800, last: now - 5000 } },
  daily: { '2026-11-28': { b1: [30 * 60000, 5200] }, '2026-11-24': { b2: [5 * 60000, 800] } },
  marks: { kaijuan: { at: now, day: '2026-11-28' } },
  quotes: [{ bookId: 'b1', text: '春水碧于天', at: now }],
  days: { '2026-11-28': 5200 },
  pals: { 'a.png': { name: '书友甲', chars: 5200, last: now - 1000, said: 12 }, 'b.png': { name: '书友乙', chars: 0, last: now } },
  talk: { bookId: 'b1', at: now, pal: { key: 'a.png', name: '书友甲' }, user: '我', lines: [{ who: 'user', text: '<这一段>' }, { who: 'pal', text: '嗯' }] },
};
const books = [{ id: 'b1', title: '一本书', author: '某人', progress: 42, lastReadAt: now, noteCount: 3 }, { id: 'b2', title: '另一本', progress: 10, lastReadAt: now - 5000 }];

test('shell has the three pages, back and close; unknown pages fall back to home', () => {
  const html = renderReaderShell('stats', '<p>x</p>');
  for (const page of ['home', 'shelf', 'stats']) assert.match(html, new RegExp(`data-coread-page="${page}"`));
  assert.match(html, /sd-coread-nav-tab active" data-coread-page="stats"/);
  assert.match(html, /sd-coread-back/); assert.match(html, /sd-coread-close/);
  assert.equal(readerPageOf('nope'), 'home');
});

test('home: 幕伴 title, in reading with the others, the goal ring, the month calendar, books read, a quote, the latest talk and recent companions', () => {
  const summary = readerSummary(log, books, now);
  const html = renderReaderHome(summary, { current: books[0], now, esc, books, goal: 60, cover: book => `<i class="cover" data-id="${book.id}"></i>` });
  assert.match(html, /<h2 class="sd-coread-home-title">幕伴<\/h2>/);
  assert.match(html, /一本书/); assert.match(html, /42%/); assert.match(html, /class="sd-coread-other sd-coread-open" data-book="b2"/);   // 在读的另一本
  assert.match(html, /<strong>30<\/strong><small>\/ 60 分<\/small>/); assert.match(html, /5200 字/);                                    // 今天 30 分钟／目标 60
  assert.match(html, /2026 年 11 月/); assert.match(html, /data-cal-day="2026-11-28">[\s\S]*?data-id="b1"[\s\S]*?开卷/);                  // 月历那天有书和印记
  assert.match(html, /sd-coread-month-day" aria-live="polite">11月28日 · 《一本书》 30 分钟 · 5200 字 · 印记：开卷/);
  assert.match(html, /data-spine="b1"/); assert.match(html, /aria-pressed="true">本周/);
  assert.match(html, /春水碧于天/);                                                                                                       // 今日摘句
  assert.match(html, /&lt;这一段&gt;/);
  assert.match(html, /aria-label="书友乙"[\s\S]*aria-label="书友甲"/);                                                                   // 最近的书友在前
  assert.match(html, /一起读过 1 本 · 聊过 12 句 · 共读 30 分钟/);
  assert.match(html, /data-coread-page="stats">完整排行/);
  assert.doesNotMatch(html, /sd-coread-heat/, '热力图只留在统计页');
  assert.equal(readGoalOf(5), 30); assert.equal(readGoalOf(90), 90);
});

test('month cells start on Monday, carry books and marks; books read are counted by week, month and year', () => {
  const summary = readerSummary(log, books, now);
  const cal = monthCells(summary, 0);
  assert.deepEqual([cal.year, cal.month, cal.lead, cal.cells.length], [2026, 11, 6, 30]);                                               // 11 月 1 日是周日
  assert.deepEqual(cal.cells[27].books.map(item => item.id), ['b1']); assert.deepEqual(cal.cells[27].marks, ['开卷']);
  assert.equal(monthCells(summary, -1).month, 10);
  assert.deepEqual(booksIn(summary, 'week'), ['b1', 'b2']); assert.deepEqual(booksIn(summary, 'year'), ['b1', 'b2']);
  assert.deepEqual(booksIn({ ...summary, todayKey: '2026-12-05' }, 'week'), []);
});

test('home without any book offers the shelf; stats: totals, calendar, when, speed, this year, notes, rankings and marks', () => {
  const empty = renderReaderHome(readerSummary(null, [], now), { now, esc });
  assert.match(empty, /data-coread-page="shelf"/);
  assert.doesNotMatch(empty, /sd-coread-talk/);
  const stats = renderReaderStats(readerSummary(log, books, now), { time: log.time, now, esc, books });
  assert.match(stats, /一本书 <i class="fa-solid fa-check"><\/i>/);
  assert.match(stats, /书友甲/); assert.match(stats, /读完 1 本/);
  assert.match(stats, /sd-coread-heat/); assert.match(stats, /什么时候读/);
  assert.match(stats, /3 天读完/);                                                                                                         // 第一次读到读完
  assert.match(stats, /划线与笔记<\/em><strong>3 条/);
  assert.match(stats, /2026 年<\/em>/);
  assert.match(stats, /<li class="is-got"><b>开卷<\/b>/); assert.match(stats, /<li class=""><b>终卷<\/b>/);
});

test('home cards: order is normalized, can move and hide; editing shows tools and placeholders for empty cards', () => {
  assert.deepEqual(homeCardOrder([{ id: 'talk' }, { id: 'nope' }, { id: 'talk', hidden: true }]).map(c => c.id), ['talk', 'continue', 'today', 'calendar', 'shelfline', 'quote', 'pal']);
  let order = moveHomeCard(null, 'calendar', -1);
  assert.deepEqual(order.map(c => c.id), ['continue', 'calendar', 'today', 'shelfline', 'quote', 'talk', 'pal']);
  assert.deepEqual(moveHomeCard(order, 'continue', -1), order);          // 到头了不动
  order = toggleHomeCard(order, 'today');
  const summary = readerSummary(log, books, now);
  const html = renderReaderHome(summary, { current: books[0], now, esc, books, cards: order });
  assert.doesNotMatch(html, /sd-coread-today/);                           // 藏起来了
  assert.ok(html.indexOf('sd-coread-calendar') < html.indexOf('sd-coread-talk'));
  const editing = renderReaderHome(readerSummary(null, [], now), { now, esc, cards: order, editing: true });
  assert.match(editing, /sd-coread-slot-today is-hidden/);
  assert.match(editing, /sd-coread-talk sd-coread-placeholder/);         // 没有对话也露出位置
  assert.match(editing, /data-home-move="-1" data-card="continue" aria-label="前移" disabled/);
});

test('calendar cells carry their day text; the line under the grid starts on today', () => {
  const html = renderReaderHeat(log.time, now, log.days);
  assert.match(html, /class="on" title="11月28日 · 30 分钟 · 5200 字"/);
  assert.match(html, /<p class="sd-coread-heat-day" aria-live="polite">11月28日 · 30 分钟 · 5200 字<\/p>/);
  assert.match(html, /data-text="[^"]*没读"/);
});
