// 伴读面板（占满千幕面板）的外框、首页与统计页。拼字符串，首页里几处小交互（翻月、换读过的书的时段、书友详情、
// 书脊翻开、阅读目标）由 bindReaderHome 就地处理，存东西与打开书交给调用方。
// R7（用户 2026-11-29／11-30）：首页＝眼下与最近、能直接点进去（在读、阅读目标、月历、读过的书、今日摘句、书友留话、最近书友）；
// 统计＝累计与分析（总数、阅读日历、时段与星期、速度与读完用时、划线笔记、排行、印记、逐年）。两边不重复。印记只有文字。
// 2026-12-21（用户）：首页与统计页按样图与可读性重排——表盘照收音机样图铺满卡片、月历方格与年月小窗、统计页两栏、
// 热力格定大小、时段与星期重画、书与书友只露六行、印记排成印章。统计页的小交互由 bindReaderStats 处理。
import { heatCells, durationText, dayKey, zoneShift } from '../usage/qianmu-usage-tracker.js?v=1.59.721';
import { READER_MARKS } from './qianmu-reader-marks.js';

export const READER_PAGES = Object.freeze([
    { id: 'home', name: '首页', icon: 'fa-house' },
    { id: 'shelf', name: '书架', icon: 'fa-book' },
    { id: 'stats', name: '统计', icon: 'fa-chart-simple' },
]);
export const readerPageOf = page => READER_PAGES.some(item => item.id === page) ? page : 'home';

// 首页的几块：顺序与藏起来的可以改，存成 [{ id, hidden }]。
// 2026-12-02（用户）：去掉「今日摘句」；书友一块改成「书友」（最近的那位＋展开前十名的榜），默认排在月历下面。
export const HOME_CARDS = Object.freeze([
    { id: 'continue', name: '在读' },
    { id: 'today', name: '阅读目标' },
    { id: 'talk', name: '书友留话' },
    { id: 'calendar', name: '月历' },
    { id: 'pals', name: '书友' },
    { id: 'shelfline', name: '读过的书' },
]);
const WIDE = new Set(['continue', 'calendar', 'pals', 'shelfline']);
/** 认不出的去掉、重复的只留一个；新加的块排到它在默认顺序里前一块的后面（显示着）。 */
export function homeCardOrder(saved) {
    const out = [], seen = new Set();
    for (const item of Array.isArray(saved) ? saved : []) {
        const id = String(item?.id || '');
        if (!HOME_CARDS.some(card => card.id === id) || seen.has(id)) continue;
        seen.add(id); out.push({ id, hidden: item.hidden === true });
    }
    HOME_CARDS.forEach((card, index) => {
        if (seen.has(card.id)) return;
        const before = HOME_CARDS.slice(0, index).reverse().find(prev => out.some(item => item.id === prev.id));
        out.splice(before ? out.findIndex(item => item.id === before.id) + 1 : 0, 0, { id: card.id, hidden: false });
        seen.add(card.id);
    });
    return out;
}
/** 半宽的块两两并排；落单的那块（前后都是整行的块）占满一行。ids：此刻显示的块，按顺序；wide：占整行的块。 */
function loneIn(ids, wide) {
    const lone = new Set();
    let run = [];
    const flush = () => { if (run.length % 2) lone.add(run[run.length - 1]); run = []; };
    for (const id of ids) { if (wide.has(id)) flush(); else run.push(id); }
    flush();
    return lone;
}
export const loneHalfCards = ids => loneIn(ids, WIDE);
/** 把 id 这一块往前（-1）或往后（+1）挪一格。 */
export function moveHomeCard(order, id, step) {
    const list = homeCardOrder(order), at = list.findIndex(item => item.id === id), to = at + step;
    if (at < 0 || to < 0 || to >= list.length) return list;
    [list[at], list[to]] = [list[to], list[at]];
    return list;
}
export function toggleHomeCard(order, id) { return homeCardOrder(order).map(item => item.id === id ? { ...item, hidden: !item.hidden } : item); }

export const charsText = n => { const v = Math.max(0, Math.round(Number(n) || 0)); return v >= 10000 ? `${(v / 10000).toFixed(v >= 100000 ? 0 : 1)} 万字` : `${v} 字`; };
const md = at => { const d = new Date(at); return `${d.getMonth() + 1}月${d.getDate()}日`; };
/** 书名（html 已转义）：删掉的书照写书名，后面跟一枚「已删除」小标签；书名太长时只省略书名，标签留着。 */
const named = (html, book) => (book && !book.deleted ? html : `<span class="sd-coread-named"><span>${html}</span><span class="sd-coread-gone">已删除</span></span>`);
const initial = name => String(name || '?').trim().slice(0, 1) || '?';
/** 阅读目标：每天几分钟，10–600，默认 30。 */
export const readGoalOf = value => { const n = Math.round(Number(value)); return Number.isFinite(n) && n >= 10 && n <= 600 ? n : 30; };

/** 外框：一列导航（首页、书架、统计；底下返回千幕、关闭）＋内容区。窄屏时导航在底部。 */
export function renderReaderShell(page, body) {
    const current = readerPageOf(page);
    const tab = item => `<button type="button" class="sd-coread-nav-tab${item.id === current ? ' active' : ''}" data-coread-page="${item.id}" aria-label="${item.name}"${item.id === current ? ' aria-current="page"' : ''}><i class="fa-solid ${item.icon}"></i><span>${item.name}</span></button>`;
    return `<nav class="sd-coread-nav" aria-label="伴读">
        ${READER_PAGES.map(tab).join('')}
        <span class="sd-coread-nav-gap"></span>
        <button type="button" class="sd-coread-nav-tab sd-coread-back" aria-label="返回千幕"><i class="fa-solid fa-arrow-left"></i><span>千幕</span></button>
        <button type="button" class="sd-coread-nav-tab sd-coread-close" aria-label="关闭"><i class="fa-solid fa-xmark"></i><span>关闭</span></button>
      </nav>
      <main class="sd-body sd-coread-main" data-coread-page="${current}">${body}</main>`;
}

function face(pal, avatarUrl, esc) {
    const url = pal?.avatar || pal?.key ? avatarUrl(pal.avatar || pal.key) : '';
    return `<span class="sd-coread-face">${url ? `<img src="${esc(url)}" alt="" loading="lazy">` : ''}<b>${esc(initial(pal?.name))}</b></span>`;
}

/** 那一天写成一行：日期、读了多久、读过多少字。 */
export function heatDayText(cell, chars = 0) { return `${md(cell.time)} · ${cell.ms ? durationText(cell.ms) : '没读'}${chars ? ` · ${charsText(chars)}` : ''}`; }

// 阅读日历的范围（用户 2026-12-21：格子定大小，页面越宽露出越早的日子）：至少排三年，宽屏也铺得满、不在左边空一截；
// 更早有记录就再往前，至多四年。放不下的早些的周从左边截掉，横着拖出来。
export const HEAT_WEEKS = Object.freeze({ min: 156, max: 209 });
const mondayOf = at => { const day = new Date(at); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - (day.getDay() + 6) % 7); return day.getTime(); };
/** 要排几周：从第一天有记录的那一周到这一周，夹在 HEAT_WEEKS 之间。 */
export function heatWeeks(time, now = Date.now()) {
    const first = Object.keys(time?.days || {}).sort()[0];
    const span = first ? Math.round((mondayOf(now) - mondayOf(new Date(`${first}T12:00:00`).getTime())) / (7 * 86400000)) + 1 : 0;
    return Math.max(HEAT_WEEKS.min, Math.min(HEAT_WEEKS.max, span));
}
/**
 * 阅读日历（只在统计页）：一列一周（周一到周日），越深读得越久；格子大小不变，卡片放不下的早些的周从左边截掉。
 * 每个月第一个整周的上面写月份（一月写年份）。点一格（或用方向键挪）那一格放大，下面展开那一天的日期、时长与字数；再点一下收起。days：每天读过的字。
 */
export function renderReaderHeat(time, at = Date.now(), days = {}) {
    const now = at + zoneShift(at, time?.zone), weeks = heatWeeks(time, now), start = new Date(mondayOf(now));
    start.setDate(start.getDate() - (weeks - 1) * 7);
    const heat = heatCells(time, start.getTime(), now, now), inside = heat.cells.filter(cell => cell.ms !== null);
    const today = inside.find(cell => cell.today) || inside[inside.length - 1] || null;
    const cells = heat.cells.map(cell => { if (cell.ms === null) return `<i data-level="-1" style="--c:${cell.column};--r:${cell.row}"></i>`;
        const key = dayKey(cell.time), text = heatDayText(cell, days?.[key] || 0), first = cell === today;
        return `<i data-level="${cell.level}" style="--c:${cell.column};--r:${cell.row}"${cell.today ? ' data-today' : ''} title="${text}" data-day="${key}" data-text="${text}" role="button" aria-pressed="false" tabindex="${first ? 0 : -1}"></i>`; }).join('');
    // 月份写在那个月第一个整周（周一落在 1–7 日）的上面。
    let months = '';
    for (let column = 0; column < heat.weeks; column++) {
        const monday = new Date(start); monday.setDate(start.getDate() + column * 7);
        if (monday.getDate() <= 7) months += `<b style="--c:${column}">${monday.getMonth() ? `${monday.getMonth() + 1}月` : monday.getFullYear()}</b>`;
    }
    return `<div class="sd-coread-heat-wrap">
        <div class="sd-coread-heat-wd" aria-hidden="true"><span></span>${WEEKDAYS.map((name, index) => `<span>${index % 2 === 0 && index < 6 ? name : ''}</span>`).join('')}</div>
        <div class="sd-coread-heat-view"><div class="sd-coread-heat" style="--weeks:${heat.weeks}">${months}${cells}</div></div>
      </div>
      <div class="sd-coread-heat-foot"><div><p class="sd-coread-heat-day" aria-live="polite"></p></div></div>`;
}
/** 近一年（今天往前 365 天）读过几天。 */
export function heatReadDays(time, at = Date.now()) {
    const now = at + zoneShift(at, time?.zone), from = dayKey(now - 364 * 86400000), to = dayKey(now);
    return Object.entries(time?.days || {}).filter(([key, ms]) => key >= from && key <= to && ms >= MIN_READ_MS).length;
}

// ---- 月历 ----
/** 不到一分钟的不算读过（用户 2026-12-02）：月历、读过的书都不列。 */
export const MIN_READ_MS = 60000;
// 印记在格子上不写字（用户 2026-12-02）；2026-12-21 起不再贴各色的形状：有印记的那天日期数字换成强调色，
// 是哪几种写在下面那一天的小标签里。
const seedOf = text => [...String(text || '')].reduce((sum, ch) => (Math.imul(sum, 31) + ch.charCodeAt(0)) >>> 0, 2166136261);
/** 某月（offset：相对今天所在的月）的格子：周一起，每格带当天读了哪几本（一分钟以上）、印记。 */
export function monthCells(summary, offset = 0) {
    const [y, m] = summary.todayKey.split('-').map(Number), first = new Date(y, m - 1 + offset, 1), year = first.getFullYear(), month = first.getMonth();
    const count = new Date(year, month + 1, 0).getDate(), lead = (first.getDay() + 6) % 7;
    const marksByDay = {};
    for (const [id, item] of Object.entries(summary.marks || {})) { const mark = READER_MARKS.find(entry => entry.id === id); if (mark) (marksByDay[item.day] ||= []).push({ id, name: mark.name, at: item.at }); }
    const cells = Array.from({ length: count }, (_, index) => {
        const key = dayKey(new Date(year, month, index + 1, 12).getTime()), day = summary.daily?.[key] || {};
        const books = Object.entries(day).filter(([, pair]) => pair[0] >= MIN_READ_MS).sort((a, b) => b[1][0] - a[1][0]).map(([id, pair]) => ({ id, ms: pair[0], chars: pair[1] }));
        // ms：那天一共读了多久（R7 之前的日子只有这个，没有按书记）。
        const ms = Number(summary.dayMs?.[key]) || 0;
        return { day: index + 1, key, today: key === summary.todayKey, books, ms: ms >= MIN_READ_MS ? ms : 0, marks: (marksByDay[key] || []).sort((a, b) => a.at - b.at) };
    });
    return { year, month: month + 1, lead, cells };
}
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
/** 今天所在的月往前数 offset 个月是哪年哪月；反过来由年月算 offset。 */
export function monthOffset(summary, year, month) { const [y, m] = summary.todayKey.split('-').map(Number); return (year - y) * 12 + (month - m); }
/**
 * 月历（用户 2026-12-21）：方格，周一起；读过书的那天露出一两本的封面，有印记的那天日期是强调色，今天的日期垫一枚强调色的圆。
 * 选中的那一格只描一圈细的强调色（不放大）；selected 默认是今天，不在这个月就挑这个月第一天读过的。
 * 宽时右边、窄时下面写那一天读了什么。年月在点标题弹出的小窗里挑（renderMonthPicker），不在卡里换页。
 */
export function renderMonth(summary, { offset = 0, esc, cover = () => '', books = new Map(), selected = '' } = {}) {
    const cal = monthCells(summary, offset);
    const pick = cal.cells.find(cell => cell.key === selected) || cal.cells.find(cell => cell.today) || cal.cells.find(cell => cell.books.length || cell.ms) || null;
    const cell = item => {
        const shown = item.books.slice(0, 2).map(entry => books.get(entry.id)).filter(Boolean), on = item === pick;
        return `<button type="button" class="sd-coread-day${item.today ? ' is-today' : ''}${item.books.length || item.ms ? ' has' : ''}${item.marks.length ? ' has-mark' : ''}${on ? ' on' : ''}" data-cal-day="${item.key}" aria-pressed="${on}" aria-label="${cal.month}月${item.day}日${item.marks.length ? `，印记：${esc(item.marks.map(entry => entry.name).join('、'))}` : ''}">
          <span class="sd-coread-day-n">${item.day}</span>
          ${shown.length ? `<span class="sd-coread-day-books">${shown.map(book => `<span class="sd-coread-day-cover">${cover(book)}</span>`).join('')}</span>` : ''}
        </button>`;
    };
    return `<div class="sd-coread-cal-main">
        <div class="sd-coread-month-head"><button type="button" data-cal-step="-1" aria-label="上个月"><i class="fa-solid fa-chevron-left"></i></button>
          <button type="button" class="sd-coread-month-title" data-cal-pick aria-haspopup="dialog" aria-expanded="false">${cal.year} 年 ${cal.month} 月<i class="fa-solid fa-chevron-down"></i></button>
          <button type="button" data-cal-step="1" aria-label="下个月"${offset >= 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button></div>
        <div class="sd-coread-month">${WEEKDAYS.map(name => `<span class="sd-coread-wd">${name}</span>`).join('')}${'<i></i>'.repeat(cal.lead)}${cal.cells.map(cell).join('')}</div>
      </div>
      <div class="sd-coread-cal-side">
        <div class="sd-coread-dayinfo" aria-live="polite">${pick ? monthDayText(pick, books, esc) : '<p class="sd-coread-dayinfo-none">这个月没读</p>'}</div>
        ${monthSum(summary, cal)}
      </div>`;
}
/** 这个月读了几天、多久、多少字：写在那一天的下面（宽时是右边一栏的底下）；这个月没读就不写。 */
function monthSum(summary, cal) {
    let days = 0, ms = 0, chars = 0;
    for (const cell of cal.cells) {
        // 那天一共读了多久按两处记录里多的算（早先的日子只有总数，没有按书记）。
        const pairs = Object.values(summary.daily?.[cell.key] || {});
        const total = Math.max(Number(summary.dayMs?.[cell.key]) || 0, pairs.reduce((sum, pair) => sum + (Number(pair?.[0]) || 0), 0));
        if (total >= MIN_READ_MS) days++;
        ms += total;
        chars += pairs.reduce((sum, pair) => sum + (Number(pair?.[1]) || 0), 0);
    }
    if (!days) return '';
    return `<div class="sd-coread-monthsum"><b>${cal.month} 月</b><span>读了 ${days} 天</span><span>${durationText(ms)}</span>${chars ? `<span>${charsText(chars)}</span>` : ''}</div>`;
}
/** 点年月弹出的小窗：上面翻年份，下面十二个月（今天以后的月份不能选）。offset：月历此刻翻到的月；year：小窗里正看着的那一年。 */
export function renderMonthPicker(summary, { offset = 0, year = null } = {}) {
    const [ty, tm] = summary.todayKey.split('-').map(Number), at = new Date(ty, tm - 1 + offset, 1), shown = year ?? at.getFullYear();
    return `<div class="sd-coread-monthpick" role="dialog" aria-label="选择年月">
        <div class="sd-coread-monthpick-year"><button type="button" data-pick-year="${shown - 1}" aria-label="上一年"><i class="fa-solid fa-chevron-left"></i></button><strong>${shown} 年</strong><button type="button" data-pick-year="${shown + 1}" aria-label="下一年"${shown >= ty ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button></div>
        <div class="sd-coread-monthpick-grid">${Array.from({ length: 12 }, (_, i) => `<button type="button" data-pick-month="${shown}-${i + 1}"${shown === at.getFullYear() && i === at.getMonth() ? ' class="on" aria-current="true"' : ''}${shown > ty || shown === ty && i + 1 > tm ? ' disabled' : ''}>${i + 1} 月</button>`).join('')}</div>
      </div>`;
}
/** 那一天读了什么：日期一行；每本书一行（书名、读了多久，字数小一点）；印记是强调色的小标签。 */
export function monthDayText(cell, books, esc) {
    const date = new Date(`${cell.key}T12:00:00`);
    const head = `<div class="sd-coread-dayinfo-date"><b>${date.getMonth() + 1}月${date.getDate()}日</b><span>周${WEEKDAYS[(date.getDay() + 6) % 7]}${cell.today ? ' · 今天' : ''}</span></div>`;
    const rows = cell.books.map(entry => `<div class="sd-coread-dayrow"><b>${named(esc(books.get(entry.id)?.title || '未知书名'), books.get(entry.id))}</b><span>${esc(durationText(entry.ms))}</span>${entry.chars ? `<small>${esc(charsText(entry.chars))}</small>` : ''}</div>`);
    if (!rows.length && cell.ms) rows.push(`<div class="sd-coread-dayrow"><b>读了</b><span>${esc(durationText(cell.ms))}</span></div>`);
    const tags = cell.marks.map(mark => `<span class="sd-coread-mtag">${esc(mark.name)}</span>`).join('');
    if (!rows.length && !tags) return `${head}<p class="sd-coread-dayinfo-none">没读</p>`;
    return `${head}${rows.join('')}${tags ? `<div class="sd-coread-mtags">${tags}</div>` : ''}`;
}

// ---- 读过的书（书脊） ----
export const SPAN_NAMES = Object.freeze({ week: '本周', month: '本月', year: '今年' });
/** 这一段时间里读过（有时长或字数）的书，按读得多少排。 */
export function booksIn(summary, span = 'week') {
    const today = new Date(`${summary.todayKey}T12:00:00`);
    const from = span === 'year' ? `${summary.todayKey.slice(0, 4)}-01-01` : span === 'month' ? `${summary.todayKey.slice(0, 7)}-01`
        : dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7, 12).getTime());
    const total = new Map();
    for (const [key, day] of Object.entries(summary.daily || {})) {
        if (key < from || key > summary.todayKey) continue;
        for (const [id, pair] of Object.entries(day)) total.set(id, (total.get(id) || 0) + pair[0] + pair[1] / 100);
    }
    // 这一段一共不到一分钟的不算读过（用户 2026-12-02）。
    return [...total.entries()].filter(([, score]) => score >= MIN_READ_MS).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
const hue = text => [...String(text || '')].reduce((sum, ch) => (sum * 33 + ch.charCodeAt(0)) % 360, 17);
/** 书脊厚度（px）跟字数走（用户 2026-12-02）：七千字的薄册约 16，三十万字约 39，百万字以上 46 封顶；漫画一页按一千五百字算。 */
export function spineThickness(book) {
    const chars = Number(book?.charCount) || (Number(book?.pageCount) || 0) * 1500;
    return Math.round(Math.max(16, Math.min(46, 12 + Math.sqrt(Math.max(0, chars) / 10000) * 5)));
}
/**
 * 读过的书：一本本立着露出书脊，点一本就转过来露出封面（立体的一本书：书脊、封面、书口），点别处合上。
 * 书脊的底色取自封面最左边那一条（就是封面包到书脊上的那一截），模糊开；没有封面时按书名取一个颜色。字色按那一条的明暗定（bindReaderHome 里量）。
 */
export function renderSpines(summary, { span = 'week', esc, cover = () => '', books = new Map() } = {}) {
    const ids = booksIn(summary, span).filter(id => books.has(id));
    const tabs = Object.entries(SPAN_NAMES).map(([id, name]) => `<button type="button" data-span="${id}" aria-pressed="${id === span}">${name}</button>`).join('');
    const spine = id => { const book = books.get(id), item = summary.books.find(entry => entry.id === id);
        const strip = book.hasCover ? `<img class="sd-reader-cover-img sd-coread-b3d-strip" data-cover="${esc(id)}" alt="">` : '';
        return `<button type="button" class="sd-coread-spine" data-spine="${esc(id)}" style="--h:${hue(book.title)};--t:${spineThickness(book)}px" aria-label="${esc(book.title || '未命名')}" aria-expanded="false">
          <span class="sd-coread-b3d">
            <span class="sd-coread-b3d-spine">${strip}<span class="sd-coread-spine-title">${esc(book.title || '未命名')}</span>${item?.done ? '<i class="fa-solid fa-check"></i>' : ''}</span>
            <span class="sd-coread-b3d-cover">${cover(book)}</span>
            <span class="sd-coread-b3d-edge"></span>
          </span></button>`; };
    return `<div class="sd-coread-span">${tabs}</div>
      ${ids.length ? `<div class="sd-coread-spines">${ids.map(spine).join('')}</div><div class="sd-coread-dayinfo sd-coread-spine-note" aria-live="polite" hidden></div>` : `<p class="sd-coread-spine-empty">${SPAN_NAMES[span]}还没读书</p>`}`;
}
/** 翻开那本书下面的小字：书名、一共读了多久一行；字数、进度或读完是小标签。 */
export function spineNoteHtml(book, item, esc) {
    const tags = [item?.chars ? charsText(item.chars) : '', item?.done ? '读完' : `读到 ${Math.round(Number(book?.progress) || 0)}%`].filter(Boolean);
    return `<div class="sd-coread-dayrow"><b>${named(esc(book?.title || '未命名'), book)}</b>${item?.ms ? `<span>${esc(durationText(item.ms))}</span>` : ''}</div>
      <div class="sd-coread-mtags">${tags.map(tag => `<span class="sd-coread-mtag is-plain">${esc(tag)}</span>`).join('')}</div>`;
}

// ---- 阅读目标：一只调频旋钮样的表盘（用户 2026-12-02 给的样图；12-21 照样图重排） ----
// 一个大圆，圆心就在读数的正中，上下被卡片边截断。左边一段是表：最外一圈色带，色带里面一圈刻度，色带外侧写分钟；
// 指针从左边横进来、指着九点钟方向不动，刻度随今天读了多少转：指针下面（已读）是强调色，指针到目标是淡色，
// 其余（过了目标、零以下）只剩一道底色；零以下的刻度照排、不写数，像转盘上没印字的那一截。目标那里在色带上切一道细口，数字也是强调色。
// 右边一段只有同一圈刻度接着转过去，淡淡地围住读数。
const NICE_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 300];
const niceStep = x => NICE_STEPS.find(step => step >= x) || 600;
// 视框 340×200，跟着卡片的高缩放；圆心 (212, 100) 对着读数的正中（样式表里的 --cx）。角度从九点钟方向算，往上为正。
// goalAt：一分钟没读时目标在指针上面几度；band／ticks／labels：色带、刻度、数字各画到正负几度（都伸出卡片上下边，被截掉）；
// rim：右边那段刻度画到三点钟方向上下几度。
const DIAL = { cx: 212, cy: 100, inner: 124, outer: 148, tick: 118, minor: 110, major: 103, label: 163, goalAt: 30, band: 56, ticks: 60, labels: 38, clear: 4.5, rim: 54, width: 340 };
const polar = (r, deg) => { const a = deg * Math.PI / 180; return [DIAL.cx - r * Math.cos(a), DIAL.cy - r * Math.sin(a)]; };
const fix = n => Number(n.toFixed(1));
function arcPath(from, to) {
    // 色带：外弧从 from 到 to，内弧回来。
    const lo = Math.max(-DIAL.band, Math.min(from, to)), hi = Math.min(DIAL.band, Math.max(from, to));
    if (hi - lo < 0.05) return '';
    const [ax, ay] = polar(DIAL.outer, lo), [bx, by] = polar(DIAL.outer, hi), [cx, cy] = polar(DIAL.inner, hi), [dx, dy] = polar(DIAL.inner, lo);
    return `M${fix(ax)} ${fix(ay)}A${DIAL.outer} ${DIAL.outer} 0 0 1 ${fix(bx)} ${fix(by)}L${fix(cx)} ${fix(cy)}A${DIAL.inner} ${DIAL.inner} 0 0 0 ${fix(dx)} ${fix(dy)}Z`;
}
/** 表盘的 SVG：done、goal 都是分钟。数字每 labelStep 一个、中间四道细刻度；紧贴指针的数字不写（右边大字就是）。 */
export function goalDialSvg(done, goal) {
    const k = DIAL.goalAt / Math.max(10, goal), angle = v => (v - done) * k;
    const labelStep = niceStep(goal / 3.5), tickStep = labelStep / 5;
    const from = Math.floor((done - DIAL.ticks / k) / tickStep) * tickStep, to = done + DIAL.ticks / k;
    let ticks = '', labels = '';
    const label = (v, a, cls) => { const [lx, ly] = polar(DIAL.label, a);
        return `<text x="${fix(lx)}" y="${fix(ly)}" transform="rotate(${fix(a)} ${fix(lx)} ${fix(ly)})" class="${cls}" style="opacity:${fix(Math.max(0.3, 1 - Math.abs(a) / 46))}">${v}</text>`; };
    for (let v = from; v <= to + 1e-9; v += tickStep) {
        const a = angle(v), major = v >= 0 && v % labelStep === 0, [x1, y1] = polar(major ? DIAL.major : DIAL.minor, a), [x2, y2] = polar(DIAL.tick, a);
        ticks += `<line x1="${fix(x1)}" y1="${fix(y1)}" x2="${fix(x2)}" y2="${fix(y2)}" class="${[major ? 'is-major' : '', v < 0 ? 'is-void' : v > goal ? 'is-over' : ''].filter(Boolean).join(' ')}"/>`;
        // 目标不在整数刻上时单写一个，离它太近的整数就不写了。
        const nearGoal = v !== goal && Math.abs(v - goal) < labelStep * 0.55;
        if (major && !nearGoal && v !== goal && Math.abs(a) >= DIAL.clear && Math.abs(a) <= DIAL.labels) labels += label(v, a, v > goal ? 'is-over' : '');
    }
    const ga = angle(goal);
    if (Math.abs(ga) >= DIAL.clear && Math.abs(ga) <= DIAL.labels) labels += label(goal, ga, 'is-goal');
    // 右边那段：同一圈刻度接着转过去，不写数。
    let rim = '';
    for (let v = Math.ceil((done + (180 - DIAL.rim) / k) / tickStep) * tickStep; angle(v) <= 180 + DIAL.rim + 1e-9; v += tickStep) {
        const major = v % labelStep === 0, [x1, y1] = polar(major ? DIAL.major : DIAL.minor, angle(v)), [x2, y2] = polar(DIAL.tick, angle(v));
        rim += `<line x1="${fix(x1)}" y1="${fix(y1)}" x2="${fix(x2)}" y2="${fix(y2)}"${major ? ' class="is-major"' : ''}/>`;
    }
    const read = arcPath(angle(0), 0), left = done < goal ? arcPath(0, ga) : '';
    const [g1x, g1y] = polar(DIAL.inner - 2, ga), [g2x, g2y] = polar(DIAL.outer + 2, ga), [ox] = polar(DIAL.outer, 0), [ix] = polar(DIAL.inner, 0), y = DIAL.cy;
    return `<svg class="sd-coread-dial" viewBox="0 0 ${DIAL.width} 200" aria-hidden="true">
        <path class="sd-coread-dial-track" d="${arcPath(-DIAL.band, DIAL.band)}"/>
        ${left ? `<path class="sd-coread-dial-left" d="${left}"/>` : ''}${read ? `<path class="sd-coread-dial-read" d="${read}"/>` : ''}
        ${Math.abs(ga) <= DIAL.band ? `<line class="sd-coread-dial-goal" x1="${fix(g1x)}" y1="${fix(g1y)}" x2="${fix(g2x)}" y2="${fix(g2y)}"/>` : ''}
        <g class="sd-coread-dial-ticks">${ticks}</g>
        <g class="sd-coread-dial-rim">${rim}</g>
        <g class="sd-coread-dial-labels">${labels}</g>
        <g class="sd-coread-dial-pointer"><path d="M8 ${y - 5}L16 ${y}L8 ${y + 5}Z"/><line x1="16" y1="${y}" x2="${fix(ox - 5)}" y2="${y}"/><line class="is-cursor" x1="${fix(ox)}" y1="${y}" x2="${fix(ix)}" y2="${y}"/></g>
      </svg>`;
}
/** 分钟数补到三位，补的零单独包起来（淡一点）。 */
export function dialDigits(n) { const text = String(Math.max(0, Math.round(n))), pad = Math.max(0, 3 - text.length); return { pad: '0'.repeat(pad), text }; }

// ---- 书友：最近那一位＋展开的前十名 ----
const minutesOf = ms => Math.round((Number(ms) || 0) / 60000);
const minutesText = ms => minutesOf(ms).toLocaleString('zh-CN');
export const BOARD_SIZE = 10;
function palBoard(list, avatarUrl, esc) {
    const top = list.slice(0, BOARD_SIZE);
    if (!top.length) return '';
    const podium = [top[1], top[0], top[2]].map((item, slot) => {
        if (!item) return '<div class="sd-coread-podium-col is-empty"></div>';
        const rank = slot === 1 ? 1 : slot === 0 ? 2 : 3;
        return `<div class="sd-coread-podium-col is-${rank}">
            <span class="sd-coread-podium-face">${face(item, avatarUrl, esc)}<i>${rank}</i></span>
            <strong>${esc(item.name || '书友')}</strong><small><b>${minutesText(item.ms)}</b> 分钟</small>
            <span class="sd-coread-podium-step"><span>${rank}</span></span></div>`;
    }).join('');
    const rows = top.slice(3).map((item, index) => `<div class="sd-coread-board-row"><span class="sd-coread-board-n">${index + 4}</span>${face(item, avatarUrl, esc)}<strong>${esc(item.name || '书友')}</strong><small><b>${minutesText(item.ms)}</b> 分钟</small></div>`).join('');
    return `<div class="sd-coread-podium">${podium}</div>${rows ? `<div class="sd-coread-board-list">${rows}</div>` : ''}`;
}

/** 首页。books：书架上的书（id → 元数据）；cover(book)：封面标记；goal：每天几分钟。 */
export function renderReaderHome(summary, { current = null, now = Date.now(), esc, avatarUrl = key => key, cover = () => '', cards = null, editing = false, books = [], goal = 30, month = 0, span = 'week' } = {}) {
    const s = summary, shelf = new Map([...(s.gone || []), ...(Array.isArray(books) ? books : [])].map(book => [book.id, book]));
    const progress = book => Math.max(0, Math.min(100, Math.round(Number(book?.progress) || 0)));
    const others = s.reading.filter(item => item.id !== current?.id).slice(0, 4);
    const continueCard = current ? `<section class="sd-coread-card sd-coread-continue">
        <div class="sd-reader-card-cover sd-coread-cover">${cover(current)}</div>
        <div class="sd-coread-continue-main">
          <strong title="${esc(current.title || '')}">${esc(current.title || '未命名')}</strong>
          ${current.author ? `<small>${esc(current.author)}</small>` : ''}
          <span class="sd-coread-progress"><span style="width:${progress(current)}%"></span></span>
          <small>${progress(current)}%${s.books.find(item => item.id === current.id)?.ms ? ` · ${esc(durationText(s.books.find(item => item.id === current.id).ms))}` : ''}</small>
          <button type="button" class="sd-btn sd-primary sd-coread-open" data-book="${esc(current.id)}">继续阅读</button>
        </div>
        ${others.length ? `<div class="sd-coread-others">${others.map(item => `<button type="button" class="sd-coread-other sd-coread-open" data-book="${esc(item.id)}" title="${esc(item.book.title || '')}">
            <span class="sd-reader-card-cover">${cover(item.book)}</span><span class="sd-coread-progress"><span style="width:${progress(item.book)}%"></span></span></button>`).join('')}</div>` : ''}
      </section>` : `<section class="sd-coread-card sd-coread-continue sd-coread-empty"><button type="button" class="sd-btn sd-coread-goto" data-coread-page="shelf">去书架</button></section>`;
    // 阅读目标（照收音机样图）：表盘贴着卡片左边、上下被卡片边截断；读数在圆心——今日阅读、大号分钟数；
    // 目标与两个小钮（每次十分钟）、读过的字窄时排在读数下面，宽时在右边另成一列；连续几天在右上角。
    const done = Math.round(s.today.ms / 60000), digits = dialDigits(done), reached = done >= goal;
    const today = `<section class="sd-coread-card sd-coread-today${reached ? ' is-reached' : ''}">
        ${goalDialSvg(done, goal)}
        ${s.streak ? `<span class="sd-coread-dial-chip"><i></i>连续 ${s.streak} 天</span>` : ''}
        <div class="sd-coread-dial-panel">
          <div class="sd-coread-dial-main">
            <small class="sd-coread-dial-label">今日阅读<span>分钟</span></small>
            <div class="sd-coread-dial-num" aria-label="今天读了 ${done} 分钟"><span class="is-pad">${digits.pad}</span>${digits.text}</div>
          </div>
          <div class="sd-coread-dial-foot">
            <span class="sd-coread-goal-step"><button type="button" data-goal-step="-10" aria-label="目标少十分钟"${goal <= 10 ? ' disabled' : ''}><i class="fa-solid fa-minus"></i></button><b>目标 ${goal}</b><button type="button" data-goal-step="10" aria-label="目标多十分钟"${goal >= 600 ? ' disabled' : ''}><i class="fa-solid fa-plus"></i></button></span>
            <small>${esc(charsText(s.today.chars))}</small>
          </div>
        </div>
      </section>`;
    const calendar = `<section class="sd-coread-card sd-coread-calendar" data-month="${month}"><div class="sd-coread-cal">${renderMonth(s, { offset: month, esc, cover, books: shelf })}</div></section>`;
    const shelfline = `<section class="sd-coread-card sd-coread-shelfline" data-span="${span}">${renderSpines(s, { span, esc, cover, books: shelf })}</section>`;
    const talk = s.talk ? `<section class="sd-coread-card sd-coread-talk">
        <em>${named(`《${esc(s.talk.book?.title || '')}》`, s.talk.book)} · ${esc(md(s.talk.at))}</em>
        ${s.talk.lines.map(line => `<p class="sd-coread-talk-line is-${line.who}"><b>${esc(line.who === 'user' ? (s.talk.user || '我') : (s.talk.pal?.name || '书友'))}</b><span>${esc(line.text)}</span></p>`).join('')}
      </section>` : '';
    // 书友：最近一起读的那一位（头像、名字与一行数字、共读分钟数醒目）；底下小箭头展开前十名的榜（全部的在统计里）。
    // 展开榜时最近那一行收起来，领奖台就是卡片的头；收起榜再回来（用户 2026-12-21）。
    const last = s.recentPals[0];
    const pals = last ? `<section class="sd-coread-card sd-coread-pals">
        <div class="sd-coread-pal-fold"><div class="sd-coread-pal-fold-in"><div class="sd-coread-pal-now">${face(last, avatarUrl, esc)}
          <div class="sd-coread-pal-info"><strong>${esc(last.name || '书友')}</strong><small>一起读过 ${last.books} 本 · 聊过 ${last.said} 句</small></div>
          <div class="sd-coread-pal-min"><b>${minutesText(last.ms)}</b><small>分钟共读</small></div></div></div></div>
        <div class="sd-coread-board" id="sd-coread-board" aria-hidden="true"><div class="sd-coread-board-inner">${palBoard(s.pals, avatarUrl, esc)}</div></div>
        <button type="button" class="sd-coread-board-toggle" aria-expanded="false" aria-controls="sd-coread-board" aria-label="书友榜"><i class="fa-solid fa-chevron-down"></i></button>
      </section>` : '';
    const blocks = { continue: continueCard, today, calendar, shelfline, talk, pals };
    const order = homeCardOrder(cards);
    const lone = editing ? new Set() : loneHalfCards(order.filter(item => !item.hidden && blocks[item.id]).map(item => item.id));
    const wide = id => WIDE.has(id) || lone.has(id);
    // 整理时：每块上面一条（名字、前移、后移、显示与否）；没有内容的块也露出名字，好排它的位置。
    const tools = (item, index) => { const name = HOME_CARDS.find(card => card.id === item.id).name;
        return `<div class="sd-coread-card-tools"><span>${name}</span>
          <button type="button" data-home-move="-1" data-card="${item.id}" aria-label="前移"${index === 0 ? ' disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>
          <button type="button" data-home-move="1" data-card="${item.id}" aria-label="后移"${index === order.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>
          <button type="button" data-home-toggle data-card="${item.id}" aria-label="${item.hidden ? '显示' : '隐藏'}" aria-pressed="${!item.hidden}"><i class="fa-solid ${item.hidden ? 'fa-eye-slash' : 'fa-eye'}"></i></button></div>`; };
    // 整理首页的小钮（用户 2026-12-21）：不再有「幕伴」标题；钮是一对上下箭头，放在第一块的右上角；一块都没显示时单独一行。
    const edit = `<button type="button" class="sd-coread-home-edit${editing ? ' active' : ''}" aria-label="${editing ? '完成' : '整理首页'}" title="${editing ? '完成' : '整理首页'}"><i class="fa-solid ${editing ? 'fa-check' : 'fa-arrow-right-arrow-left'}"></i></button>`;
    const first = order.find(item => editing || (!item.hidden && blocks[item.id]))?.id || '';
    const body = order.map((item, index) => {
        const html = blocks[item.id], lead = item.id === first ? edit : '';
        const cls = `sd-coread-slot sd-coread-slot-${item.id}${wide(item.id) ? ' is-wide' : ''}${lead ? ' is-first' : ''}`;
        if (!editing) return item.hidden || !html ? '' : `<div class="${cls}">${lead}${html}</div>`;
        const inner = html || `<section class="sd-coread-card sd-coread-${item.id} sd-coread-placeholder"></section>`;
        return `<div class="${cls}${item.hidden ? ' is-hidden' : ''}">${lead}${tools(item, index)}${inner}</div>`;
    }).join('');
    // 外面再包一层，好按首页的宽（而不是整个屏幕的宽）决定排一栏还是两栏。
    return `<div class="sd-coread-homepage"><div class="sd-coread-home${editing ? ' is-editing' : ''}">${first ? '' : `<div class="sd-coread-home-head">${edit}</div>`}${body}</div></div>`;
}

/** 书脊上那一条封面的明暗：亮的配深色字，暗的配白字（量封面最左边一成）。 */
export function stripTone(img, doc = img?.ownerDocument) {
    try {
        const canvas = doc.createElement('canvas'), w = 4, h = 16;
        canvas.width = w; canvas.height = h;
        const g = canvas.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, Math.max(1, img.naturalWidth * 0.1), img.naturalHeight, 0, 0, w, h);
        const px = g.getImageData(0, 0, w, h).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        return sum / (px.length / 4) > 150 ? 'light' : 'dark';
    } catch (error) { console.warn('[千幕] 书脊颜色没量出来', error); return ''; }
}

/** 首页里的小交互。ctx：{ summary, books, esc, cover, loadCovers(root), openBook(id), setGoal(step), remember({month, span}) } */
export function bindReaderHome(root, ctx) {
    const shelf = new Map([...(ctx.summary.gone || []), ...(ctx.books || [])].map(book => [book.id, book])), doc = root.ownerDocument;
    // 点在别处：年月小窗、翻开的那本书收回（面板换掉后自己摘掉）。
    const outside = [];
    const onDown = event => {
        if (!root.isConnected) { doc.removeEventListener('pointerdown', onDown, true); return; }
        for (const [selector, close] of outside) if (!event.target.closest?.(selector)) close();
    };
    doc.addEventListener('pointerdown', onDown, true);

    const calendar = root.querySelector('.sd-coread-calendar'), body = calendar?.querySelector('.sd-coread-cal');
    let pickYear = null;
    const offsetNow = () => Number(calendar.dataset.month || 0);
    const drawMonth = offset => {
        calendar.dataset.month = String(offset);
        body.innerHTML = renderMonth(ctx.summary, { offset, esc: ctx.esc, cover: ctx.cover, books: shelf });
        ctx.loadCovers?.(body); ctx.remember?.({ month: offset });
    };
    // 年月小窗浮在月历上面（用户 2026-12-21）：点标题开合；挑了月份、点别处或按 Esc 收起。
    const title = () => calendar.querySelector('[data-cal-pick]');
    const picker = () => calendar.querySelector('.sd-coread-monthpick');
    const closePicker = ({ focus = false } = {}) => {
        if (!picker()) return;
        picker().remove(); title()?.setAttribute('aria-expanded', 'false'); title()?.classList.remove('active');
        if (focus) title()?.focus({ preventScroll: true });
    };
    const drawPicker = () => {
        picker()?.remove();
        title().insertAdjacentHTML('afterend', renderMonthPicker(ctx.summary, { offset: offsetNow(), year: pickYear }));
        title().setAttribute('aria-expanded', 'true'); title().classList.add('active');
    };
    if (calendar) outside.push(['.sd-coread-monthpick, [data-cal-pick]', () => closePicker()]);
    calendar?.addEventListener('keydown', event => { if (event.key === 'Escape' && picker()) { event.preventDefault(); event.stopPropagation(); closePicker({ focus: true }); } });
    calendar?.addEventListener('click', event => {
        const offset = offsetNow();
        const step = event.target.closest('[data-cal-step]');
        if (step && !step.disabled) { pickYear = null; closePicker(); drawMonth(Math.min(0, offset + Number(step.dataset.calStep))); return; }
        if (event.target.closest('[data-cal-pick]')) {
            if (picker()) { closePicker(); return; }
            // 焦点落在此刻翻到的月份上（不在这一年就落在第一个能选的月份），不是左上角翻年份的钮。
            pickYear = null; drawPicker(); (picker().querySelector('[aria-current="true"]') || picker().querySelector('[data-pick-month]:not(:disabled)'))?.focus({ preventScroll: true }); return;
        }
        const year = event.target.closest('[data-pick-year]');
        // 换了年份焦点留在同一个钮上；翻到今年「下一年」不能按了，就落到另一个钮上。
        if (year && !year.disabled) { pickYear = Number(year.dataset.pickYear); const label = year.getAttribute('aria-label'); drawPicker(); (picker().querySelector(`[aria-label="${label}"]:not(:disabled)`) || picker().querySelector('[data-pick-year]:not(:disabled)'))?.focus({ preventScroll: true }); return; }
        const month = event.target.closest('[data-pick-month]');
        if (month && !month.disabled) { const [y, m] = month.dataset.pickMonth.split('-').map(Number); pickYear = null; drawMonth(Math.min(0, monthOffset(ctx.summary, y, m))); title()?.focus({ preventScroll: true }); return; }
        const day = event.target.closest('[data-cal-day]');
        if (!day) return;
        // 点一格：这一格描一圈细的强调色，旁边（窄时下面）换成那一天。
        calendar.querySelectorAll('.sd-coread-day.on').forEach(node => { node.classList.remove('on'); node.setAttribute('aria-pressed', 'false'); });
        day.classList.add('on'); day.setAttribute('aria-pressed', 'true');
        const cell = monthCells(ctx.summary, offset).cells.find(item => item.key === day.dataset.calDay);
        const info = calendar.querySelector('.sd-coread-dayinfo'); if (info && cell) info.innerHTML = monthDayText(cell, shelf, ctx.esc);
    });

    const shelfline = root.querySelector('.sd-coread-shelfline');
    const toneStrips = () => shelfline?.querySelectorAll('.sd-coread-b3d-strip').forEach(img => {
        const apply = () => { const tone = stripTone(img); if (tone) img.closest('.sd-coread-spine').dataset.tone = tone; };
        if (img.complete && img.naturalWidth) apply(); else img.addEventListener('load', apply, { once: true });
    });
    const closeBooks = () => {
        shelfline?.querySelectorAll('.sd-coread-spine.is-open').forEach(node => { node.classList.remove('is-open'); node.setAttribute('aria-expanded', 'false'); });
        const note = shelfline?.querySelector('.sd-coread-spine-note'); if (note) note.hidden = true;
    };
    if (shelfline) { outside.push(['.sd-coread-spine', closeBooks]); toneStrips(); }
    // 翻开的那本整本露出来：只横着滚书架，不动页面（用户 2026-12-21：翻开时不往上挪）。
    // 书是慢慢变宽的，先按翻开后的宽度滚一次；排在最后的书要等它宽完了才滚得到，宽完再补一次。
    const reveal = (spine, shrink = 0) => {
        const box = spine.parentElement, view = box.getBoundingClientRect(), rect = spine.getBoundingClientRect();
        const w = parseFloat(getComputedStyle(spine).getPropertyValue('--w')) || rect.width, t = parseFloat(spine.style.getPropertyValue('--t')) || 0;
        const start = rect.left - view.left + box.scrollLeft - shrink, end = start + Math.max(rect.width, w * 0.94 + t * 0.55), pad = 12;
        let left = box.scrollLeft;
        if (end + pad > left + box.clientWidth) left = end + pad - box.clientWidth;
        if (start - pad < left) left = start - pad;
        if (Math.abs(left - box.scrollLeft) > 1) box.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    };
    shelfline?.addEventListener('transitionend', event => { if (event.propertyName === 'flex-basis' && event.target.matches?.('.sd-coread-spine.is-open')) reveal(event.target); });
    shelfline?.addEventListener('click', event => {
        const tab = event.target.closest('[data-span]:is(button)');
        if (tab) { shelfline.dataset.span = tab.dataset.span; shelfline.innerHTML = renderSpines(ctx.summary, { span: tab.dataset.span, esc: ctx.esc, cover: ctx.cover, books: shelf }); ctx.loadCovers?.(shelfline); toneStrips(); ctx.remember?.({ span: tab.dataset.span }); return; }
        const spine = event.target.closest('[data-spine]');
        if (!spine) return;
        // 第一下转过来露出封面（再点同一本就打开它）；别的书合上。
        if (spine.classList.contains('is-open')) { if (!shelf.get(spine.dataset.spine)?.deleted) ctx.openBook?.(spine.dataset.spine); return; }
        // 左边那本合上会让这一本往左挪：滚之前把它要缩掉的宽度算进去。
        const before = shelfline.querySelector('.sd-coread-spine.is-open');
        const shrink = before && before.compareDocumentPosition(spine) & Node.DOCUMENT_POSITION_FOLLOWING
            ? before.getBoundingClientRect().width - (parseFloat(before.style.getPropertyValue('--t')) || 0) : 0;
        closeBooks();
        spine.classList.add('is-open'); spine.setAttribute('aria-expanded', 'true');
        reveal(spine, shrink);
        const item = ctx.summary.books.find(entry => entry.id === spine.dataset.spine), book = shelf.get(spine.dataset.spine);
        const note = shelfline.querySelector('.sd-coread-spine-note');
        if (note) { note.innerHTML = spineNoteHtml(book, item, ctx.esc); note.hidden = false; }
    });

    const pals = root.querySelector('.sd-coread-pals');
    pals?.querySelector('.sd-coread-board-toggle')?.addEventListener('click', event => {
        const button = event.currentTarget, open = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(open)); button.setAttribute('aria-label', open ? '收起书友榜' : '书友榜');
        pals.classList.toggle('is-open', open);
        pals.querySelector('.sd-coread-board')?.setAttribute('aria-hidden', String(!open));
        pals.querySelector('.sd-coread-pal-fold')?.setAttribute('aria-hidden', String(open));
    });
    root.querySelectorAll('[data-goal-step]').forEach(node => node.addEventListener('click', () => ctx.setGoal?.(Number(node.dataset.goalStep))));
}

// ---- 统计页（用户 2026-12-21 重排） ----
// 宽时两栏：总数、阅读日历、什么时候读各占一行；速度与年度、书与书友、笔记与印记两两并排，落单的占满一行。窄时一栏。
const STATS_WIDE = new Set(['totals', 'heat', 'when']);
const big = (value, unit = '') => `<b>${value}</b>${unit ? `<small>${unit}</small>` : ''}`;
/** 时长的大字：不到一小时写分钟；一百小时以内写「几小时几分」；再多只写小时。单位是跟在数字后面的小字。 */
export function bigTime(ms) {
    const minutes = Math.floor(Math.max(0, Number(ms) || 0) / 60000);
    if (minutes < 60) return big(minutes, '分钟');
    const hours = Math.floor(minutes / 60), rest = minutes % 60;
    return hours >= 100 || !rest ? big(hours.toLocaleString('zh-CN'), '小时') : `${big(hours, '小时')}${big(rest, '分')}`;
}
/** 逐年：每年读了多久、多少字、读了几天（一分钟以上）、读完几本，与每个月读了多久。今年总在里面；最近的年份在前。 */
export function readerYears(summary, { days = {}, zone = '' } = {}) {
    const out = new Map(), thisYear = Number(summary.todayKey.slice(0, 4));
    const of = year => { if (!out.has(year)) out.set(year, { year, ms: 0, chars: 0, days: 0, finished: 0, months: Array(12).fill(0) }); return out.get(year); };
    of(thisYear);
    for (const [key, ms] of Object.entries(summary.dayMs || {})) {
        const item = of(Number(key.slice(0, 4)));
        item.ms += ms; item.months[Number(key.slice(5, 7)) - 1] += ms;
        if (ms >= MIN_READ_MS) item.days++;
    }
    for (const [key, n] of Object.entries(days || {})) of(Number(key.slice(0, 4))).chars += Number(n) || 0;
    for (const book of summary.finishedBooks || []) of(Number(dayKey(book.done + zoneShift(book.done, zone)).slice(0, 4))).finished++;
    return [...out.values()].filter(item => item.year === thisYear || item.ms || item.chars || item.finished).sort((a, b) => b.year - a.year);
}
const cardHead = (title, right = '') => `<div class="sd-coread-card-head"><em>${title}</em>${right}</div>`;
const headNote = text => `<span class="sd-coread-card-note">${text}</span>`;
/**
 * 一组竖条：选中的那一根满色、其余淡一些，上面一行写选中的那一根；默认选最多的那根。
 * 指着、点、左右方向键都能换（bindReaderStats）。items：[{ value, out }]，out 是选中时上面那一行的字。
 */
function barChart(title, items, { cls = '', axis = '', label = title } = {}) {
    const most = Math.max(0, ...items.map(item => item.value)), peak = most ? items.findIndex(item => item.value === most) : -1;
    const bars = items.map((item, index) => `<span data-bar="${index}" data-out="${item.out}"${index === peak ? ' class="on"' : ''}><i style="--v:${most ? Math.max(item.value ? 2 : 0, Math.round(item.value / most * 100)) : 0}"></i></span>`).join('');
    return `<div class="sd-coread-chart ${cls}" style="--n:${items.length}">
        <div class="sd-coread-chart-head"><b>${title}</b><span class="sd-coread-chart-out" aria-live="polite">${peak >= 0 ? items[peak].out : ''}</span></div>
        <div class="sd-coread-chart-bars" role="group" aria-label="${label}" tabindex="0">${bars}</div>${axis}
      </div>`;
}
const colAxis = names => `<div class="sd-coread-chart-axis is-cols" aria-hidden="true">${names.map(name => `<span>${name}</span>`).join('')}</div>`;
// 一天的横轴：0、6、12、18、24 写在格线上，凌晨、上午、下午、晚上写在每六个钟点的正中。
const HOUR_AXIS = `<div class="sd-coread-chart-axis is-hours" aria-hidden="true">${[0, 6, 12, 18, 24].map(hour => `<span style="--at:${hour}">${hour}</span>`).join('')}${['凌晨', '上午', '下午', '晚上'].map((name, index) => `<em style="--at:${index * 6 + 3}">${name}</em>`).join('')}</div>`;
// 排行（书、书友、划线与笔记）：露出六行、最底下一行渐隐；小箭头展开成十二行高、可滚动，至多三十名。
const RANK_MAX = 30, RANK_SHOW = 6;
function rankCard(id, title, note, list, value, row) {
    if (!list.length) return '';
    const top = list.slice(0, RANK_MAX), most = Math.max(1, ...top.map(value)), more = top.length > RANK_SHOW;
    const rows = top.map((item, index) => `<div class="sd-coread-rank-row"><span class="sd-coread-rank-n">${index + 1}</span>${row(item)}<span class="sd-coread-bar"><span style="width:${Math.max(2, Math.round(value(item) / most * 100))}%"></span></span></div>`).join('');
    return `<section class="sd-coread-card sd-coread-rankcard sd-coread-${id}">${cardHead(title, note)}
        <div class="sd-coread-rank${more ? ' is-folded' : ''}" id="sd-coread-rank-${id}">${rows}</div>
        ${more ? `<button type="button" class="sd-coread-rank-more" aria-expanded="false" aria-controls="sd-coread-rank-${id}" aria-label="展开"><i class="fa-solid fa-chevron-down"></i></button>` : ''}
      </section>`;
}

/** 统计页：总数、阅读日历、什么时候读、速度、年度、书与书友的排行、划线与笔记、印记。 */
export function renderReaderStats(summary, { time = null, days = {}, now = Date.now(), esc, avatarUrl = key => key, books = [] } = {}) {
    const s = summary, today = new Date(`${s.todayKey}T12:00:00`);
    const charsFrom = from => Object.entries(days || {}).reduce((sum, [key, n]) => key >= from && key <= s.todayKey ? sum + (Number(n) || 0) : sum, 0);
    const monday = dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7, 12).getTime());
    // 总数：一张卡里六格，数字大、单位小，格与格之间一道细线。
    const fig = (label, value, sub) => `<div class="sd-coread-fig"><em>${label}</em><strong>${value}</strong><small>${sub}</small></div>`;
    const totals = `<section class="sd-coread-card sd-coread-totals">
        ${fig('今日', bigTime(s.today.ms), esc(charsText(s.today.chars)))}
        ${fig('本周', bigTime(s.week), esc(charsText(charsFrom(monday))))}
        ${fig('本月', bigTime(s.month), esc(charsText(charsFrom(`${s.todayKey.slice(0, 7)}-01`))))}
        ${fig('累计', bigTime(s.all.ms), esc(charsText(s.all.chars)))}
        ${fig('读过', big(s.read, '本'), `读完 ${s.finished} 本`)}
        ${fig('连续', big(s.streak, '天'), `最长 ${s.longest} 天`)}
      </section>`;
    const heat = time ? `<section class="sd-coread-card sd-coread-heatcard">${cardHead('阅读日历', headNote(`近一年读了 ${heatReadDays(time, now)} 天`))}${renderReaderHeat(time, now, days)}</section>` : '';
    // 什么时候读：一天的二十四个钟点、一周的七天，各一组竖条（宽时左右并排）。
    const when = `<section class="sd-coread-card sd-coread-when">${cardHead('什么时候读')}
        <div class="sd-coread-when-panes">
          ${barChart('一天里', s.hours.map((ms, hour) => ({ value: ms, out: `${hour} 点 · ${durationText(ms)}` })), { cls: 'is-hours', axis: HOUR_AXIS, label: '一天里各钟点读了多久' })}
          ${barChart('一周里', s.weekdays.map((ms, index) => ({ value: ms, out: `周${WEEKDAYS[index]} · ${durationText(ms)}` })), { cls: 'is-week', axis: colAxis(WEEKDAYS), label: '一周里各天读了多久' })}
        </div></section>`;
    const pace = s.speed >= 10000 ? big((s.speed / 10000).toFixed(1), '万字／小时') : s.speed ? big(s.speed.toLocaleString('zh-CN'), '字／小时') : big('—');
    const finished = s.finishedBooks.slice(0, 5).map(item => `<div class="sd-coread-line"><span>${named(esc(item.book?.title || ''), item.book)}</span><small>${item.days ? `${item.days} 天读完` : '读完'} · ${esc(durationText(item.ms))}</small></div>`).join('');
    const speed = `<section class="sd-coread-card sd-coread-speed">${cardHead('速度')}<strong class="sd-coread-big">${pace}</strong>
        ${finished ? `<div class="sd-coread-lines"><em class="sd-coread-sub">最近读完</em>${finished}</div>` : ''}</section>`;
    // 年度：默认今年，每月一根；有两年以上的记录时可以换年份或看全部（每年一根）。
    const years = readerYears(s, { days, zone: time?.zone }), thisYear = Number(s.todayKey.slice(0, 4));
    const panel = (key, item, chart, shown) => `<div class="sd-coread-year-panel" data-year-panel="${key}"${shown ? '' : ' hidden'}>
        <strong class="sd-coread-big">${bigTime(item.ms)}</strong><small class="sd-coread-year-sub">${esc(charsText(item.chars))} · 读了 ${item.days} 天 · 读完 ${item.finished} 本</small>${chart}</div>`;
    const panels = years.map(item => panel(item.year, item, barChart('每月', item.months.map((ms, index) => ({ value: ms, out: `${index + 1} 月 · ${durationText(ms)}` })),
        { cls: 'is-months', axis: colAxis(item.months.map((_, index) => index + 1)), label: `${item.year} 年每月读了多久` }), item.year === thisYear)).join('');
    let year = `<section class="sd-coread-card sd-coread-year">${cardHead('年度', headNote(`${thisYear} 年`))}${panels}</section>`;
    if (years.length > 1) {
        const span = [...years].reverse(), all = span.reduce((sum, item) => ({ ms: sum.ms + item.ms, chars: sum.chars + item.chars, days: sum.days + item.days, finished: sum.finished + item.finished }), { ms: 0, chars: 0, days: 0, finished: 0 });
        const tabs = `<div class="sd-coread-seg" role="group" aria-label="年份">${years.map(item => `<button type="button" data-year="${item.year}" aria-pressed="${item.year === thisYear}">${item.year}</button>`).join('')}<button type="button" data-year="all" aria-pressed="false">全部</button></div>`;
        const whole = panel('all', all, barChart('每年', span.map(item => ({ value: item.ms, out: `${item.year} 年 · ${durationText(item.ms)}` })), { cls: 'is-years', axis: colAxis(span.map(item => item.year)), label: '每年读了多久' }), false);
        year = `<section class="sd-coread-card sd-coread-year">${cardHead('年度', tabs)}${panels}${whole}</section>`;
    }
    const bookRank = rankCard('books', '已读书籍', headNote(`${s.books.length} 本`), s.books, item => item.ms,
        item => `<span class="sd-coread-rank-name">${named(`${esc(item.book?.title || '')}${item.done ? ' <i class="fa-solid fa-check"></i>' : ''}`, item.book)}</span><span class="sd-coread-rank-val">${esc(durationText(item.ms))} · ${esc(charsText(item.chars))}</span>`);
    const said = new Map(s.recentPals.map(item => [item.key, item]));
    const palRank = rankCard('pals', '书友', headNote(`${s.pals.length} 位`), s.pals, item => item.ms,
        item => `${face(item, avatarUrl, esc)}<span class="sd-coread-rank-name">${esc(item.name || '书友')}</span><span class="sd-coread-rank-val">${esc(durationText(item.ms))} · ${said.get(item.key)?.books || 0} 本 · ${said.get(item.key)?.said || 0} 句</span>`);
    const noted = (Array.isArray(books) ? books : []).filter(book => Number(book.noteCount) > 0).sort((a, b) => b.noteCount - a.noteCount);
    const notes = rankCard('notes', '划线与笔记', headNote(`${noted.reduce((sum, book) => sum + Number(book.noteCount), 0)} 条`), noted, book => Number(book.noteCount),
        book => `<span class="sd-coread-rank-name">${esc(book.title || '')}</span><span class="sd-coread-rank-val">${Number(book.noteCount)} 条</span>`);
    // 印记：一方方小印，得了的是朱文、微微歪一点，旁边写那天的日子；没得的只是一圈虚线。只有字，不分等级。
    // 得了的在前（最近得的最前）；先露十方、下半渐隐，底下小箭头展开其余的。
    const got = mark => s.marks?.[mark.id], ordered = [...READER_MARKS].sort((a, b) => (got(b)?.at || 0) - (got(a)?.at || 0));
    const seal = mark => { const mine = got(mark), seed = seedOf(mark.id);
        const ink = mine ? ` style="--tilt:${(((seed % 9) - 4) * 0.7).toFixed(1)}deg;--ix:${15 + (seed >>> 4) % 70}%;--iy:${10 + (seed >>> 9) % 70}%"` : '';
        return `<li${mine ? ' class="is-got"' : ''}><span class="sd-coread-seal"${ink}>${[...mark.name].map(ch => `<b>${ch}</b>`).join('')}</span>
          <span class="sd-coread-seal-text"><span>${mark.text}</span>${mine ? `<small>${esc(md(mine.at))}</small>` : ''}</span></li>`; };
    const marks = `<section class="sd-coread-card sd-coread-marks">${cardHead('印记', headNote(`${READER_MARKS.filter(got).length}／${READER_MARKS.length}`))}
        <ul class="sd-coread-seals is-folded" id="sd-coread-seals">${ordered.map(seal).join('')}</ul>
        <button type="button" class="sd-coread-rank-more" aria-expanded="false" aria-controls="sd-coread-seals" aria-label="展开"><i class="fa-solid fa-chevron-down"></i></button></section>`;
    const blocks = [['totals', totals], ['heat', heat], ['when', when], ['speed', speed], ['year', year], ['books', bookRank], ['pals', palRank], ['notes', notes], ['marks', marks]].filter(([, html]) => html);
    const lone = loneIn(blocks.map(([id]) => id), STATS_WIDE);
    return `<div class="sd-coread-statspage"><div class="sd-coread-stats-grid">${blocks.map(([id, html]) => `<div class="sd-coread-cell is-${id}${STATS_WIDE.has(id) || lone.has(id) ? ' is-wide' : ''}">${html}</div>`).join('')}</div></div>`;
}

/** 统计页的小交互：阅读日历点格与方向键、竖条指着看、年度换年份、排行展开。 */
export function bindReaderStats(root) {
    const heat = root.querySelector('.sd-coread-heat'), line = root.querySelector('.sd-coread-heat-day');
    if (heat) {
        const view = heat.closest('.sd-coread-heat-view'), cells = [...heat.querySelectorAll('i[data-day]')];
        // 挪到的那一格要露在框里（框只横着滚）。
        const keep = cell => { const a = view.getBoundingClientRect(), b = cell.getBoundingClientRect();
            if (b.left < a.left + 2) view.scrollLeft -= a.left + 2 - b.left; else if (b.right > a.right - 2) view.scrollLeft += b.right - a.right + 2; };
        const foot = root.querySelector('.sd-coread-heat-foot');
        const pick = (cell, focus = false) => {
            if (!cell?.dataset.day) return;
            const close = !focus && cell.classList.contains('on');
            heat.querySelectorAll('i[data-day][tabindex="0"]').forEach(item => { item.classList.remove('on'); item.setAttribute('aria-pressed', 'false'); item.tabIndex = -1; });
            cell.tabIndex = 0;
            cell.classList.toggle('on', !close); cell.setAttribute('aria-pressed', String(!close));
            foot?.classList.toggle('is-open', !close);
            if (line && !close) line.textContent = cell.dataset.text || '';
            if (focus) { cell.focus({ preventScroll: true }); keep(cell); }
        };
        heat.addEventListener('click', event => pick(event.target.closest('i[data-day]')));
        // 方向键：上下挪一天，左右挪一周；回车、空格选中。
        heat.addEventListener('keydown', event => {
            const cell = event.target.closest('i[data-day]');
            if (!cell) return;
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(cell); return; }
            const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
            if (!step) return;
            event.preventDefault();
            const next = cells[cells.indexOf(cell) + step];
            if (next) pick(next, true);
        });
    }
    root.querySelectorAll('.sd-coread-chart-bars').forEach(group => {
        const bars = [...group.querySelectorAll('[data-bar]')], out = group.parentElement.querySelector('.sd-coread-chart-out');
        let pinned = bars.find(bar => bar.classList.contains('on')) || null;
        const show = bar => { bars.forEach(item => item.classList.toggle('on', item === bar)); if (out) out.textContent = bar?.dataset.out || ''; };
        // 鼠标指着时临时换；点一下（或用方向键）才定下来，移开回到定下的那一根。
        group.addEventListener('pointerover', event => { const bar = event.target.closest('[data-bar]'); if (bar && event.pointerType === 'mouse') show(bar); });
        group.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') show(pinned); });
        group.addEventListener('click', event => { const bar = event.target.closest('[data-bar]'); if (bar) { pinned = bar; show(bar); } });
        group.addEventListener('keydown', event => {
            const at = Math.max(0, bars.indexOf(pinned)), to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: bars.length - 1 }[event.key];
            if (to === undefined) return;
            event.preventDefault();
            pinned = bars[Math.max(0, Math.min(bars.length - 1, to))]; show(pinned);
        });
    });
    root.querySelectorAll('.sd-coread-year').forEach(card => card.addEventListener('click', event => {
        const tab = event.target.closest('[data-year]');
        if (!tab) return;
        card.querySelectorAll('[data-year]').forEach(item => item.setAttribute('aria-pressed', String(item === tab)));
        card.querySelectorAll('[data-year-panel]').forEach(panel => { panel.hidden = panel.dataset.yearPanel !== tab.dataset.year; });
    }));
    root.querySelectorAll('.sd-coread-rank-more').forEach(button => button.addEventListener('click', () => {
        const rank = button.previousElementSibling, open = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(open)); button.setAttribute('aria-label', open ? '收起' : '展开');
        rank?.classList.toggle('is-open', open);
        if (rank && !open) rank.scrollTop = 0;
    }));
}
