import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReaderShell, renderReaderHome, renderReaderStats, readerPageOf, homeCardOrder, moveHomeCard, toggleHomeCard, renderReaderHeat, monthCells, booksIn, readGoalOf,
  loneHalfCards, monthOffset, renderMonth, renderMonthPicker, spineThickness, goalDialSvg, dialDigits, MIN_READ_MS, heatWeeks, heatReadDays, HEAT_WEEKS,
  readerYears, bigTime, HOME_CARDS } from '../features/reader/qianmu-reader-home-view.js';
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

test('home: no title, the arrange button in the first card, in reading with the others, the goal dial, the month calendar, books read, the latest talk and the latest companion with the board (no quote)', () => {
  const summary = readerSummary(log, books, now);
  const html = renderReaderHome(summary, { current: books[0], now, esc, books, goal: 60, cover: book => `<i class="cover" data-id="${book.id}"></i>` });
  assert.doesNotMatch(html, /sd-coread-home-title|幕伴|sd-coread-home-head/);
  assert.match(html, /<div class="sd-coread-slot sd-coread-slot-continue is-wide is-first"><button type="button" class="sd-coread-home-edit" aria-label="整理首页" title="整理首页"><i class="fa-solid fa-arrow-right-arrow-left"><\/i><\/button>/);
  assert.equal(html.match(/sd-coread-home-edit/g).length, 1);
  assert.match(html, /一本书/); assert.match(html, /42%/); assert.match(html, /class="sd-coread-other sd-coread-open" data-book="b2"/);   // 在读的另一本
  assert.match(html, /<svg class="sd-coread-dial" viewBox="0 0 340 200" aria-hidden="true">/);
  assert.match(html, /<g class="sd-coread-dial-rim"><line /, '右边那段刻度围住读数');
  assert.match(html, /^<div class="sd-coread-homepage"><div class="sd-coread-home">/, '外面一层按首页的宽排一栏或两栏');
  assert.match(html, /aria-label="今天读了 30 分钟"><span class="is-pad">0<\/span>30<\/div>/); assert.match(html, /<b>目标 60<\/b>/); assert.match(html, /5200 字/);
  assert.match(html, /2026 年 11 月/); assert.match(html, /data-cal-day="2026-11-28"[^>]*>[\s\S]*?data-id="b1"/);                     // 月历那天有书
  assert.doesNotMatch(html, /sd-coread-day-mark|mark-\d|--mc/, '印记在格子上不写字、不贴形状，只把日期换成强调色');
  assert.match(html, /class="sd-coread-day is-today has has-mark on" data-cal-day="2026-11-28" aria-pressed="true" aria-label="11月28日，印记：开卷"/);
  assert.match(html, /<div class="sd-coread-dayinfo-date"><b>11月28日<\/b><span>周六 · 今天<\/span><\/div><div class="sd-coread-dayrow"><b>一本书<\/b><span>30 分钟<\/span><small>5200 字<\/small><\/div><div class="sd-coread-mtags"><span class="sd-coread-mtag">开卷<\/span>/);
  assert.match(html, /<button type="button" class="sd-coread-month-title" data-cal-pick aria-haspopup="dialog" aria-expanded="false">2026 年 11 月/);
  assert.doesNotMatch(html, /sd-coread-monthpick/, '年月小窗点了才出来');
  assert.match(html, /<div class="sd-coread-pal-fold"><div class="sd-coread-pal-fold-in"><div class="sd-coread-pal-now">/);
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
  // 挑年月在小窗里：今天以后的月份不能选；选的月份换成相对今天的月数
  assert.equal(monthOffset(summary, 2025, 12), -11);
  const pick = renderMonthPicker(summary, { offset: 0 });
  assert.match(pick, /^<div class="sd-coread-monthpick" role="dialog" aria-label="选择年月">/);
  assert.match(pick, /data-pick-month="2026-11" class="on" aria-current="true">11 月/);
  assert.match(pick, /data-pick-month="2026-12" disabled>12 月/);
  assert.match(pick, /data-pick-year="2027" aria-label="下一年" disabled/);
  assert.doesNotMatch(renderMonthPicker(summary, { offset: 0, year: 2025 }), /disabled>|class="on"/, '去年：每个月都能选，翻到的月不在这一年');
  // 选中的一天：默认今天；指定哪天就是哪天；这个月一天都没读就写「这个月没读」
  const shelf = new Map(books.map(book => [book.id, book]));
  const picked = renderMonth(summary, { offset: 0, esc, books: shelf, selected: '2026-11-24' });
  assert.match(picked, /class="sd-coread-day has on" data-cal-day="2026-11-24" aria-pressed="true"/);
  assert.match(picked, /class="sd-coread-day is-today has has-mark" data-cal-day="2026-11-28" aria-pressed="false"/);
  assert.match(picked, /<b>11月24日<\/b><span>周二<\/span><\/div><div class="sd-coread-dayrow"><b>另一本<\/b><span>5 分钟<\/span><small>800 字<\/small>/);
  assert.match(renderMonth(summary, { offset: -1, esc }), /<p class="sd-coread-dayinfo-none">这个月没读<\/p>/);
  // 旁边一栏的底下：这个月读了几天、多久、多少字（那天的总时长按两处记录里多的算）；这个月没读就不写
  assert.match(picked, /<div class="sd-coread-cal-side">\s*<div class="sd-coread-dayinfo" aria-live="polite">/);
  assert.match(picked, /<div class="sd-coread-monthsum"><b>11 月<\/b><span>读了 2 天<\/span><span>35 分钟<\/span><span>6000 字<\/span><\/div>/);
  assert.doesNotMatch(renderMonth(summary, { offset: -1, esc }), /sd-coread-monthsum/);
  assert.doesNotMatch(renderMonth(summary, { offset: 0, esc }), / hidden|sd-coread-monthpick/);
});

test('the goal dial: the needle stays in the middle, read below it in the accent, the rest up to the goal pale, minutes on the scale', () => {
  const half = goalDialSvg(15, 30);
  assert.match(half, /class="sd-coread-dial-read"/); assert.match(half, /class="sd-coread-dial-left"/);
  assert.match(half, /<text[^>]*>10<\/text>[\s\S]*<text[^>]*>20<\/text>/);
  assert.doesNotMatch(goalDialSvg(45, 30), /sd-coread-dial-left/, 'past the goal: no pale band left');
  assert.doesNotMatch(goalDialSvg(0, 30), /sd-coread-dial-read/, 'nothing read yet');
  assert.doesNotMatch(half, /NaN/);
  // 目标不在整数刻上：单写一个强调色的目标；离它太近的整数刻不写，紧贴指针的也不写（右边大字就是）
  const far = goalDialSvg(22, 70);
  assert.match(far, /class="is-goal"[^>]*>70<\/text>/); assert.doesNotMatch(far, />60<\/text>/); assert.doesNotMatch(far, />20<\/text>/);
  assert.match(far, />40<\/text>/);
  assert.doesNotMatch(goalDialSvg(0, 30), />0<\/text>/);
  assert.deepEqual(dialDigits(7), { pad: '00', text: '7' }); assert.deepEqual(dialDigits(1234), { pad: '', text: '1234' });
  // 书脊厚度跟字数走
  assert.equal(spineThickness({ charCount: 7200 }), 16); assert.equal(spineThickness({ charCount: 300000 }), 39); assert.equal(spineThickness({ charCount: 5e6 }), 46);
  assert.equal(spineThickness({ pageCount: 200 }), 39);
});

test('home without any book offers the shelf; stats: totals, calendar, when, speed, the year, notes, rankings and marks', () => {
  const empty = renderReaderHome(readerSummary(null, [], now), { now, esc });
  assert.match(empty, /data-coread-page="shelf"/);
  assert.doesNotMatch(empty, /sd-coread-talk/);
  const stats = renderReaderStats(readerSummary(log, books, now), { time: log.time, days: log.days, now, esc, books });
  assert.match(stats, /一本书 <i class="fa-solid fa-check"><\/i>/);
  assert.match(stats, /书友甲/); assert.match(stats, /读完 1 本/);
  assert.match(stats, /sd-coread-heat/); assert.match(stats, /什么时候读/);
  assert.match(stats, /3 天读完/);                                                                                                         // 第一次读到读完
  assert.match(stats, /<em>今日<\/em><strong><b>30<\/b><small>分钟<\/small><\/strong><small>5200 字<\/small>/);
  assert.match(stats, /<em>阅读日历<\/em><span class="sd-coread-card-note">近一年读了 1 天<\/span>/);
  assert.match(stats, /<em>划线与笔记<\/em><span class="sd-coread-card-note">3 条<\/span>/);
  assert.match(stats, /<em>年度<\/em><span class="sd-coread-card-note">2026 年<\/span>/, '只有一年的记录：不给换年份');
  assert.doesNotMatch(stats, /data-year="all"/);
  // 什么时候读：最多的那一根选中，上面一行写它
  assert.match(stats, /data-bar="5" data-out="周六 · 30 分钟" class="on"/);
  assert.match(stats, /<b>一周里<\/b><span class="sd-coread-chart-out" aria-live="polite">周六 · 30 分钟<\/span>/);
  // 印记：得了的是一方歪一点的小印，旁边写日子；没得的只有字
  assert.match(stats, /<li class="is-got"><span class="sd-coread-seal" style="--tilt:-?\d\.\ddeg;--ix:\d+%;--iy:\d+%"><b>开<\/b><b>卷<\/b><\/span>\s*<span class="sd-coread-seal-text"><span>首次读满十分钟<\/span><small>11月28日<\/small>/);
  assert.match(stats, /<li><span class="sd-coread-seal"><b>初<\/b><b>成<\/b><\/span>/);
  // 宽时两栏：总数、日历、时段占整行；速度与年度、书与书友、笔记与印记两两并排
  assert.deepEqual([...stats.matchAll(/class="sd-coread-cell is-(\w+)( is-wide)?"/g)].map(m => m[1] + (m[2] ? '*' : '')), ['totals*', 'heat*', 'when*', 'speed', 'year', 'books', 'pals', 'notes', 'marks']);
  assert.doesNotMatch(stats, /sd-coread-rank is-folded/, '不到七名不折');
});

test('stats: ranks fold after six, the year card switches years, big numbers keep units small', () => {
  const summary = readerSummary(log, books, now);
  const many = Array.from({ length: 8 }, (_, index) => ({ id: `x${index}`, ms: (9 - index) * 60000, chars: 100, book: { title: `书${index}` } }));
  const html = renderReaderStats({ ...summary, books: many }, { time: log.time, now, esc, books });
  assert.match(html, /<div class="sd-coread-rank is-folded" id="sd-coread-rank-books">/);
  assert.match(html, /class="sd-coread-rank-more" aria-expanded="false" aria-controls="sd-coread-rank-books" aria-label="展开"/);
  assert.equal((html.match(/sd-coread-rank-n">\d+</g) || []).length, 8 + 2 + 1);   // 八本书、两位书友、一本有笔记
  // 两年的记录：今年默认，可换去年或全部
  const years = readerYears({ todayKey: '2026-11-28', dayMs: { '2025-03-02': 120000, '2026-11-28': 1800000, '2026-01-05': 30000 }, finishedBooks: [{ done: new Date(2025, 5, 1, 12).getTime() }] }, { days: { '2025-03-02': 100 } });
  assert.deepEqual(years.map(item => [item.year, item.ms, item.chars, item.days, item.finished]), [[2026, 1830000, 0, 1, 0], [2025, 120000, 100, 1, 1]]);
  assert.equal(years[0].months[0], 30000); assert.equal(years[0].months[10], 1800000); assert.equal(years[1].months[2], 120000);
  assert.deepEqual(readerYears({ todayKey: '2026-01-02', dayMs: {}, finishedBooks: [] }).map(item => item.year), [2026], '今年总在，哪怕还没读');
  const two = renderReaderStats({ ...summary, dayMs: { ...summary.dayMs, '2025-03-02': 120000 } }, { time: log.time, days: log.days, now, esc, books });
  assert.match(two, /<button type="button" data-year="2026" aria-pressed="true">2026<\/button><button type="button" data-year="2025" aria-pressed="false">2025<\/button><button type="button" data-year="all" aria-pressed="false">全部<\/button>/);
  assert.match(two, /data-year-panel="2026">/); assert.match(two, /data-year-panel="2025" hidden>/); assert.match(two, /data-year-panel="all" hidden>/);
  assert.equal(bigTime(42 * 60000), '<b>42</b><small>分钟</small>');
  assert.equal(bigTime(75 * 60000), '<b>1</b><small>小时</small><b>15</b><small>分</small>');
  assert.equal(bigTime(120 * 60000), '<b>2</b><small>小时</small>');
  assert.equal(bigTime(150 * 3600000 + 60000), '<b>150</b><small>小时</small>');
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
  assert.match(editing, /<div class="sd-coread-slot sd-coread-slot-continue is-wide is-first"><button type="button" class="sd-coread-home-edit active" aria-label="完成"/);
  assert.match(editing, /sd-coread-slot-today is-hidden/);
  assert.match(editing, /sd-coread-talk sd-coread-placeholder/);         // 没有对话也露出位置
  assert.match(editing, /data-home-move="-1" data-card="continue" aria-label="前移" disabled/);
  // 一块都没显示：小钮单独一行
  const none = renderReaderHome(summary, { now, esc, books, cards: HOME_CARDS.map(card => ({ id: card.id, hidden: true })) });
  assert.match(none, /^<div class="sd-coread-homepage"><div class="sd-coread-home"><div class="sd-coread-home-head"><button type="button" class="sd-coread-home-edit"/);
});

test('calendar cells carry their day text; the line under the grid stays folded until a cell is picked; three years at least, four at most, month labels on the first full week', () => {
  const html = renderReaderHeat(log.time, now, log.days);
  assert.match(html, /data-today title="11月28日 · 30 分钟 · 5200 字" data-day="2026-11-28" data-text="11月28日 · 30 分钟 · 5200 字" role="button" aria-pressed="false" tabindex="0">/);
  assert.equal((html.match(/tabindex="0"/g) || []).length, 1, '只有选中的那一格能 Tab 进去，其余用方向键');
  assert.match(html, /<div class="sd-coread-heat-foot"><div><p class="sd-coread-heat-day" aria-live="polite"><\/p>/, '点了格子才写那一天');
  assert.match(html, /data-text="[^"]*没读"/);
  assert.match(html, /<div class="sd-coread-heat" style="--weeks:156">/);
  assert.match(html, /<b style="--c:0">12月<\/b>/); assert.match(html, /<b style="--c:4">2024<\/b>/);   // 2023-12-04、2024-01-01 都是周一
  assert.doesNotMatch(html, /sd-coread-heat-legend/);
  assert.equal(heatWeeks(log.time, now), HEAT_WEEKS.min, '至少三年，宽屏也铺得满');
  assert.equal(heatWeeks({ days: { '2021-01-04': 60000 } }, now), HEAT_WEEKS.max, '至多四年');
  assert.equal(heatWeeks({ days: { '2023-06-05': 60000 } }, now), 182);
  assert.equal(heatReadDays(log.time, now), 1);
  assert.equal(heatReadDays({ days: { '2026-11-28': 50000, '2025-11-28': 600000, '2025-11-29': 600000 } }, now), 1, '不到一分钟、一年以前的不算');
});

test('deleted books keep their title with a tag, still count in the statistics, and cannot be opened as in reading', () => {
  const summary = readerSummary({ ...log, books: { ...log.books, b1: { ...log.books.b1, title: '删<掉的' } } }, [books[1]], now);
  assert.deepEqual([summary.read, summary.finished, summary.reading.map(item => item.id)], [2, 1, ['b2']]);
  const stats = renderReaderStats(summary, { time: log.time, days: log.days, now, esc, books: [books[1]] });
  assert.match(stats, /<em>已读书籍<\/em>/); assert.match(stats, /<span class="sd-coread-named"><span>删&lt;掉的 <i class="fa-solid fa-check"><\/i><\/span><span class="sd-coread-gone">已删除<\/span>/);
  const home = renderReaderHome(summary, { now, esc, books: [books[1]] });
  assert.match(home, /<div class="sd-coread-dayrow"><b><span class="sd-coread-named"><span>删&lt;掉的<\/span><span class="sd-coread-gone">已删除<\/span><\/span><\/b>/);
  assert.match(home, /《删&lt;掉的》<\/span><span class="sd-coread-gone">/);
  const old = readerSummary(log, [], now, [{ id: 'b1', title: '旧书名' }]);
  assert.equal(old.books[0].book.title, '旧书名', '早先删的从留着的书目里补书名');
});

test('marks: earned ones come first, ten show before unfolding', () => {
  const html = renderReaderStats(readerSummary({ ...log, marks: { ...log.marks, tongdu: { at: now + 1, day: '2026-11-28' } } }, books, now), { time: log.time, now, esc, books });
  assert.match(html, /<ul class="sd-coread-seals is-folded" id="sd-coread-seals"><li class="is-got"><span class="sd-coread-seal"[^>]*><b>同<\/b><b>读<\/b>[\s\S]*?<li class="is-got"><span class="sd-coread-seal"[^>]*><b>开<\/b><b>卷<\/b>/);
  assert.match(html, /aria-controls="sd-coread-seals" aria-label="展开"/);
});
