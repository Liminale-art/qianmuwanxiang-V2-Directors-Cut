import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReaderShell, renderReaderHome, renderReaderStats, readerPageOf, homeCardOrder, moveHomeCard, toggleHomeCard, renderReaderHeat, monthCells, booksIn, readGoalOf,
  loneHalfCards, markLook, monthOffset, renderMonth, spineThickness, goalDialSvg, dialDigits, MIN_READ_MS } from '../features/reader/qianmu-reader-home-view.js';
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

test('home: 幕伴 title, in reading with the others, the goal dial, the month calendar, books read, the latest talk and the latest companion with the board (no quote)', () => {
  const summary = readerSummary(log, books, now);
  const html = renderReaderHome(summary, { current: books[0], now, esc, books, goal: 60, cover: book => `<i class="cover" data-id="${book.id}"></i>` });
  assert.match(html, /<h2 class="sd-coread-home-title">幕伴<\/h2>/);
  assert.match(html, /一本书/); assert.match(html, /42%/); assert.match(html, /class="sd-coread-other sd-coread-open" data-book="b2"/);   // 在读的另一本
  assert.match(html, /<svg class="sd-coread-dial"/);
  assert.match(html, /aria-label="今天读了 30 分钟"><span class="is-pad">0<\/span>30<\/div>/); assert.match(html, /<b>目标 60<\/b>/); assert.match(html, /5200 字/);
  assert.match(html, /2026 年 11 月/); assert.match(html, /data-cal-day="2026-11-28"[^>]*>[\s\S]*?data-id="b1"/);                     // 月历那天有书
  assert.doesNotMatch(html, /sd-coread-day-mark/, '印记在格子上不写字');
  assert.match(html, /class="sd-coread-day is-today has has-mark mark-\d" data-cal-day="2026-11-28" style="--mc:#[0-9a-f]{6}"/);
  assert.match(html, /<div class="sd-coread-dayrow"><b>一本书<\/b><span>30 分钟<\/span><small>5200 字<\/small><\/div><div class="sd-coread-mtags"><span class="sd-coread-mtag" style="--mc:#[0-9a-f]{6}">开卷<\/span>/);
  assert.doesNotMatch(html, /11月28日 ·/, '当天小字不带日期');
  assert.match(html, /data-spine="b1"/); assert.match(html, /aria-pressed="true">本周/);
  assert.doesNotMatch(html, /春水碧于天|sd-coread-quote/, '今日摘句去掉了');
  assert.match(html, /&lt;这一段&gt;/);
  assert.match(html, /<div class="sd-coread-pal-info"><strong>书友乙<\/strong><small>一起读过 0 本 · 聊过 0 句<\/small><\/div>\s*<div class="sd-coread-pal-min"><b>10<\/b><small>分钟共读<\/small>/, '最近的那位');
  assert.match(html, /sd-coread-podium-col is-1">[\s\S]*?<strong>书友甲<\/strong><small><b>30<\/b> 分钟/, '榜上按共读时长排');
  assert.match(html, /class="sd-coread-board-toggle" aria-expanded="false"/);
  assert.doesNotMatch(html, /完整排行|sd-coread-pal-pick/);
  assert.ok(html.indexOf('sd-coread-slot-calendar') < html.indexOf('sd-coread-slot-pals') && html.indexOf('sd-coread-slot-pals') < html.indexOf('sd-coread-slot-shelfline'), '书友在月历下面');
  assert.doesNotMatch(html, /sd-coread-heat/, '热力图只留在统计页');
  assert.equal(readGoalOf(5), 30); assert.equal(readGoalOf(90), 90);
});

test('month cells start on Monday, carry books (a minute or more) and marks; books read are counted by week, month and year', () => {
  const summary = readerSummary(log, books, now);
  const cal = monthCells(summary, 0);
  assert.deepEqual([cal.year, cal.month, cal.lead, cal.cells.length], [2026, 11, 6, 30]);                                               // 11 月 1 日是周日
  assert.deepEqual(cal.cells[27].books.map(item => item.id), ['b1']); assert.deepEqual(cal.cells[27].marks.map(mark => mark.name), ['开卷']);
  assert.equal(monthCells(summary, -1).month, 10);
  assert.deepEqual(booksIn(summary, 'week'), ['b1', 'b2']); assert.deepEqual(booksIn(summary, 'year'), ['b1', 'b2']);
  assert.deepEqual(booksIn({ ...summary, todayKey: '2026-12-05' }, 'week'), []);
  // 不到一分钟的不算
  const short = readerSummary({ ...log, daily: { '2026-11-28': { b1: [MIN_READ_MS - 1, 30] } }, time: { days: { '2026-11-28': 50000 } } }, books, now);
  assert.deepEqual(monthCells(short, 0).cells[27].books, []); assert.equal(monthCells(short, 0).cells[27].ms, 0);
  assert.deepEqual(booksIn(short, 'week'), []);
  // 每种印记总是同一个样子、同一种颜色
  assert.deepEqual(markLook('kaijuan'), markLook('kaijuan'));
  assert.ok(markLook('kaijuan').look >= 0 && markLook('kaijuan').look < 6);
  // 挑年月：今天以后的月份不能选；选的月份换成相对今天的月数
  assert.equal(monthOffset(summary, 2025, 12), -11);
  const pick = renderMonth(summary, { offset: 0, esc, picking: true });
  assert.match(pick, /data-pick-month="2026-11" class="on" aria-current="true">11 月/);
  assert.match(pick, /data-pick-month="2026-12" disabled>12 月/);
  assert.match(pick, /data-pick-year="2027" aria-label="下一年" disabled/);
  assert.match(pick, /<div class="sd-coread-month" hidden>/);
});

test('the goal dial: the needle stays in the middle, read below it in the accent, the rest up to the goal pale, minutes on the scale', () => {
  const half = goalDialSvg(15, 30);
  assert.match(half, /class="sd-coread-dial-read"/); assert.match(half, /class="sd-coread-dial-left"/);
  assert.match(half, /<text[^>]*>10<\/text>[\s\S]*<text[^>]*>20<\/text>/);
  assert.doesNotMatch(goalDialSvg(45, 30), /sd-coread-dial-left/, 'past the goal: no pale band left');
  assert.doesNotMatch(goalDialSvg(0, 30), /sd-coread-dial-read/, 'nothing read yet');
  assert.doesNotMatch(half, /NaN/);
  assert.deepEqual(dialDigits(7), { pad: '00', text: '7' }); assert.deepEqual(dialDigits(1234), { pad: '', text: '1234' });
  // 书脊厚度跟字数走
  assert.equal(spineThickness({ charCount: 7200 }), 16); assert.equal(spineThickness({ charCount: 300000 }), 39); assert.equal(spineThickness({ charCount: 5e6 }), 46);
  assert.equal(spineThickness({ pageCount: 200 }), 39);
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

test('home cards: order is normalized, can move and hide; a new card goes after its default neighbour; a lone half card takes the row; editing shows tools and placeholders', () => {
  assert.deepEqual(homeCardOrder([{ id: 'talk' }, { id: 'nope' }, { id: 'talk', hidden: true }]).map(c => c.id), ['continue', 'today', 'talk', 'calendar', 'pals', 'shelfline']);
  // 旧的排法（有「今日摘句」、旧的书友块在最后）：摘句与旧块去掉，书友排在月历后面
  assert.deepEqual(homeCardOrder(['shelfline', 'calendar', 'continue', 'quote', 'today', 'talk', 'pal'].map(id => ({ id }))).map(c => c.id), ['shelfline', 'calendar', 'pals', 'continue', 'today', 'talk']);
  let order = moveHomeCard(null, 'calendar', -1);
  assert.deepEqual(order.map(c => c.id), ['continue', 'today', 'calendar', 'talk', 'pals', 'shelfline']);
  assert.deepEqual(moveHomeCard(order, 'continue', -1), order);          // 到头了不动
  assert.deepEqual([...loneHalfCards(['continue', 'today', 'talk', 'calendar'])], []);
  assert.deepEqual([...loneHalfCards(['continue', 'today', 'calendar', 'talk'])], ['today', 'talk']);
  order = toggleHomeCard(order, 'today');
  const summary = readerSummary(log, books, now);
  const html = renderReaderHome(summary, { current: books[0], now, esc, books, cards: order });
  assert.doesNotMatch(html, /sd-coread-today/);                           // 藏起来了
  assert.ok(html.indexOf('sd-coread-calendar') < html.indexOf('sd-coread-talk'));
  assert.match(html, /sd-coread-slot-talk is-wide/, '落单的留话占满一行');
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
