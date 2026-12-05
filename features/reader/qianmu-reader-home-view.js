// 伴读面板（占满千幕面板）的外框、首页与统计页。拼字符串，首页里几处小交互（翻月、换读过的书的时段、书友详情、
// 书脊翻开、阅读目标）由 bindReaderHome 就地处理，存东西与打开书交给调用方。
// R7（用户 2026-11-29／11-30）：首页＝眼下与最近、能直接点进去（在读、阅读目标、月历、读过的书、今日摘句、书友留话、最近书友）；
// 统计＝累计与分析（总数、阅读日历、时段与星期、速度与读完用时、划线笔记、排行、印记、今年）。两边不重复。印记只有文字。
import { heatCells, quarterRange, durationText, dayKey, zoneShift } from '../usage/qianmu-usage-tracker.js?v=1.59.662';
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
/** 半宽的块两两并排；落单的那块（前后都是整行的块）占满一行。ids：此刻显示的块，按顺序。 */
export function loneHalfCards(ids) {
    const lone = new Set();
    let run = [];
    const flush = () => { if (run.length % 2) lone.add(run[run.length - 1]); run = []; };
    for (const id of ids) { if (WIDE.has(id)) flush(); else run.push(id); }
    flush();
    return lone;
}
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

/** 十三整周的阅读日历，越深读得越久（只在统计页）。点一格，下面那一行就换成那一天。days：每天读过的字。 */
export function renderReaderHeat(time, at = Date.now(), days = {}) {
    const now = at + zoneShift(at, time?.zone), span = quarterRange(now), heat = heatCells(time, span.from, span.to, now);
    const today = heat.cells.find(cell => cell.today && cell.ms !== null);
    const cells = heat.cells.map(cell => { if (cell.ms === null) return `<i data-level="-1" style="--c:${cell.column};--r:${cell.row}"></i>`;
        const text = heatDayText(cell, days?.[dayKey(cell.time)] || 0);
        return `<i data-level="${cell.level}" style="--c:${cell.column};--r:${cell.row}"${cell.today ? ' data-today' : ''}${cell === today ? ' class="on"' : ''} title="${text}" data-day="${dayKey(cell.time)}" data-text="${text}" role="button" tabindex="0"></i>`; }).join('');
    return `<div class="sd-coread-heat" style="--weeks:${heat.weeks}">${cells}</div><p class="sd-coread-heat-day" aria-live="polite">${today ? heatDayText(today, days?.[dayKey(today.time)] || 0) : ''}</p>`;
}

function bars(list, value, row) {
    const most = Math.max(1, ...list.map(value));
    return list.map((item, index) => `<div class="sd-coread-rank-row${index === 0 ? ' is-top' : ''}">${row(item)}<span class="sd-coread-bar"><span style="width:${Math.max(2, Math.round(value(item) / most * 100))}%"></span></span></div>`).join('');
}

// ---- 月历 ----
/** 不到一分钟的不算读过（用户 2026-12-02）：月历、读过的书都不列。 */
export const MIN_READ_MS = 60000;
// 印记在格子上不写字，各有各的样子（用户 2026-12-02）：每种印记按名字落到一种样子、一种颜色上，同一种印记总是同一个样子。
const MARK_LOOKS = 6;
const MARK_COLORS = Object.freeze(['#b5523b', '#3f6e9a', '#4f8a6e', '#b08a3e', '#8a5a8f', '#5f7f3a', '#a0606a', '#46808a']);
const seedOf = text => [...String(text || '')].reduce((sum, ch) => (Math.imul(sum, 31) + ch.charCodeAt(0)) >>> 0, 2166136261);
/** 一种印记的样子（0–5）与颜色。 */
export function markLook(id) { const seed = seedOf(id); return { look: seed % MARK_LOOKS, color: MARK_COLORS[(seed >>> 8) % MARK_COLORS.length] }; }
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
export function renderMonth(summary, { offset = 0, esc, cover = () => '', books = new Map(), picking = false, pickYear = null } = {}) {
    const cal = monthCells(summary, offset), pick = cal.cells.find(cell => cell.today) || cal.cells.find(cell => cell.books.length) || null;
    const cell = item => {
        const shown = item.books.slice(0, 2).map(entry => books.get(entry.id)).filter(Boolean), mark = item.marks[0] ? markLook(item.marks[0].id) : null;
        return `<button type="button" class="sd-coread-day${item.today ? ' is-today' : ''}${item.books.length || item.ms ? ' has' : ''}${mark ? ` has-mark mark-${mark.look}` : ''}" data-cal-day="${item.key}"${mark ? ` style="--mc:${mark.color}"` : ''} aria-label="${cal.month}月${item.day}日${item.marks.length ? `，印记：${esc(item.marks.map(entry => entry.name).join('、'))}` : ''}">
          <span class="sd-coread-day-n">${item.day}</span>
          ${shown.length ? `<span class="sd-coread-day-books">${shown.map(book => `<span class="sd-coread-day-cover">${cover(book)}</span>`).join('')}</span>` : ''}
        </button>`;
    };
    // 点年月：直接挑年份与月份（今天以后的月份不能选）。
    const [ty, tm] = summary.todayKey.split('-').map(Number), year = pickYear ?? cal.year;
    const picker = picking ? `<div class="sd-coread-monthpick" role="dialog" aria-label="选择年月">
        <div class="sd-coread-monthpick-year"><button type="button" data-pick-year="${year - 1}" aria-label="上一年"><i class="fa-solid fa-chevron-left"></i></button><strong>${year} 年</strong><button type="button" data-pick-year="${year + 1}" aria-label="下一年"${year >= ty ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button></div>
        <div class="sd-coread-monthpick-grid">${Array.from({ length: 12 }, (_, i) => `<button type="button" data-pick-month="${year}-${i + 1}"${year === cal.year && i + 1 === cal.month ? ' class="on" aria-current="true"' : ''}${year > ty || year === ty && i + 1 > tm ? ' disabled' : ''}>${i + 1} 月</button>`).join('')}</div>
      </div>` : '';
    return `<div class="sd-coread-month-head"><button type="button" data-cal-step="-1" aria-label="上个月"><i class="fa-solid fa-chevron-left"></i></button>
        <button type="button" class="sd-coread-month-title${picking ? ' active' : ''}" data-cal-pick aria-expanded="${picking}">${cal.year} 年 ${cal.month} 月<i class="fa-solid fa-chevron-down"></i></button>
        <button type="button" data-cal-step="1" aria-label="下个月"${offset >= 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button></div>
      ${picker}
      <div class="sd-coread-month"${picking ? ' hidden' : ''}>${WEEKDAYS.map(name => `<span class="sd-coread-wd">${name}</span>`).join('')}${'<i></i>'.repeat(cal.lead)}${cal.cells.map(cell).join('')}</div>
      <div class="sd-coread-dayinfo" aria-live="polite"${picking || !pick ? ' hidden' : ''}>${pick ? monthDayText(pick, books, esc) : ''}</div>`;
}
/** 月历下面那一块：那天读的每本书一行（书名、读了多久，字数小一点）；印记是各自颜色的小标签。不写日期（放大的那一格就是）。 */
export function monthDayText(cell, books, esc) {
    const rows = cell.books.map(entry => `<div class="sd-coread-dayrow"><b>${esc(books.get(entry.id)?.title || '已删的书')}</b><span>${esc(durationText(entry.ms))}</span>${entry.chars ? `<small>${esc(charsText(entry.chars))}</small>` : ''}</div>`);
    if (!rows.length && cell.ms) rows.push(`<div class="sd-coread-dayrow"><b>读了</b><span>${esc(durationText(cell.ms))}</span></div>`);
    const tags = cell.marks.map(mark => `<span class="sd-coread-mtag" style="--mc:${markLook(mark.id).color}">${esc(mark.name)}</span>`).join('');
    if (!rows.length && !tags) return '<p class="sd-coread-dayinfo-none">没读</p>';
    return `${rows.join('')}${tags ? `<div class="sd-coread-mtags">${tags}</div>` : ''}`;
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
    return `<div class="sd-coread-dayrow"><b>${esc(book?.title || '未命名')}</b>${item?.ms ? `<span>${esc(durationText(item.ms))}</span>` : ''}</div>
      <div class="sd-coread-mtags">${tags.map(tag => `<span class="sd-coread-mtag is-plain">${esc(tag)}</span>`).join('')}</div>`;
}

// ---- 阅读目标：一只调频旋钮样的表盘（用户 2026-12-02 给的样图） ----
// 一个大圆只露出左边一段：外圈一道色带，指针固定在正中，刻度随今天读了多少转动——指针下面（已读）是强调色，
// 指针到目标之间是淡色，过了目标没有色带；刻度上标着分钟。右边是大号的分钟数（前面补零、补的零淡一点）。
const NICE_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 300];
const niceStep = x => NICE_STEPS.find(step => step >= x) || 600;
const DIAL = { cx: 184, cy: 90, r1: 128, r2: 152, tick: 122, major: 102, minor: 112, label: 166, span: 34, view: 62 };
const polar = (r, deg) => { const a = deg * Math.PI / 180; return [DIAL.cx - r * Math.cos(a), DIAL.cy - r * Math.sin(a)]; };
const fix = n => Number(n.toFixed(1));
function arcPath(from, to) {
    // 色带：外弧从 from 到 to，内弧回来（角度向上为正）。
    const lo = Math.max(-80, Math.min(from, to)), hi = Math.min(80, Math.max(from, to));
    if (hi - lo < 0.05) return '';
    const [ax, ay] = polar(DIAL.r2, lo), [bx, by] = polar(DIAL.r2, hi), [cx, cy] = polar(DIAL.r1, hi), [dx, dy] = polar(DIAL.r1, lo);
    return `M${fix(ax)} ${fix(ay)}A${DIAL.r2} ${DIAL.r2} 0 0 1 ${fix(bx)} ${fix(by)}L${fix(cx)} ${fix(cy)}A${DIAL.r1} ${DIAL.r1} 0 0 0 ${fix(dx)} ${fix(dy)}Z`;
}
/** 表盘的 SVG：done、goal 都是分钟。 */
export function goalDialSvg(done, goal) {
    const k = DIAL.span / Math.max(10, goal), angle = v => (v - done) * k;
    const tickStep = niceStep(goal / 18), labelStep = niceStep(goal / 3);
    const from = Math.max(0, Math.ceil((done - DIAL.view / k) / tickStep) * tickStep), to = done + DIAL.view / k;
    let ticks = '', labels = '';
    for (let v = from; v <= to; v += tickStep) {
        const a = angle(v), major = v % labelStep === 0, [x1, y1] = polar(major ? DIAL.major : DIAL.minor, a), [x2, y2] = polar(DIAL.tick, a);
        ticks += `<line x1="${fix(x1)}" y1="${fix(y1)}" x2="${fix(x2)}" y2="${fix(y2)}" class="${major ? 'is-major' : ''}${v > goal ? ' is-over' : ''}"/>`;
        if (major) { const [lx, ly] = polar(DIAL.label, a); labels += `<text x="${fix(lx)}" y="${fix(ly)}" transform="rotate(${fix(a)} ${fix(lx)} ${fix(ly)})" style="opacity:${fix(Math.max(0.25, 1 - Math.abs(a) / 40))}">${v}</text>`; }
    }
    const read = arcPath(angle(0), 0), left = done < goal ? arcPath(0, angle(goal)) : '';
    const [px, py] = polar(DIAL.r2 + 6, 0), [qx] = polar(DIAL.r1 - 4, 0);
    return `<svg class="sd-coread-dial" viewBox="0 0 150 180" aria-hidden="true">
        <g class="sd-coread-dial-ticks">${ticks}</g>
        ${left ? `<path class="sd-coread-dial-left" d="${left}"/>` : ''}${read ? `<path class="sd-coread-dial-read" d="${read}"/>` : ''}
        <g class="sd-coread-dial-labels">${labels}</g>
        <line class="sd-coread-dial-needle" x1="${fix(px - 10)}" y1="${fix(py)}" x2="${fix(qx)}" y2="${fix(py)}"/>
        <path class="sd-coread-dial-tip" d="M${fix(px - 17)} ${fix(py - 4.5)}L${fix(px - 10)} ${fix(py)}L${fix(px - 17)} ${fix(py + 4.5)}Z"/>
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
    const s = summary, shelf = new Map((Array.isArray(books) ? books : []).map(book => [book.id, book]));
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
    // 阅读目标：左边表盘，右边今天读了几分钟（大号）、目标与两个小钮（每次十分钟）、读过的字、连续几天。
    const done = Math.round(s.today.ms / 60000), digits = dialDigits(done), reached = done >= goal;
    const today = `<section class="sd-coread-card sd-coread-today${reached ? ' is-reached' : ''}">
        ${goalDialSvg(done, goal)}
        <div class="sd-coread-dial-main">
          ${s.streak ? `<span class="sd-coread-dial-chip"><i></i>连续 ${s.streak} 天</span>` : ''}
          <small class="sd-coread-dial-label">今日阅读<span>分钟</span></small>
          <div class="sd-coread-dial-num" aria-label="今天读了 ${done} 分钟"><span class="is-pad">${digits.pad}</span>${digits.text}</div>
          <div class="sd-coread-dial-foot">
            <span class="sd-coread-goal-step"><button type="button" data-goal-step="-10" aria-label="目标少十分钟"${goal <= 10 ? ' disabled' : ''}><i class="fa-solid fa-minus"></i></button><b>目标 ${goal}</b><button type="button" data-goal-step="10" aria-label="目标多十分钟"${goal >= 600 ? ' disabled' : ''}><i class="fa-solid fa-plus"></i></button></span>
            <small>${esc(charsText(s.today.chars))}</small>
          </div>
        </div>
      </section>`;
    const calendar = `<section class="sd-coread-card sd-coread-calendar" data-month="${month}">${renderMonth(s, { offset: month, esc, cover, books: shelf })}</section>`;
    const shelfline = `<section class="sd-coread-card sd-coread-shelfline" data-span="${span}">${renderSpines(s, { span, esc, cover, books: shelf })}</section>`;
    const talk = s.talk ? `<section class="sd-coread-card sd-coread-talk">
        <em>《${esc(s.talk.book?.title || '')}》 · ${esc(md(s.talk.at))}</em>
        ${s.talk.lines.map(line => `<p class="sd-coread-talk-line is-${line.who}"><b>${esc(line.who === 'user' ? (s.talk.user || '我') : (s.talk.pal?.name || '书友'))}</b><span>${esc(line.text)}</span></p>`).join('')}
      </section>` : '';
    // 书友：最近一起读的那一位（头像、名字与一行数字、共读分钟数醒目）；底下小箭头展开前十名的榜（全部的在统计里）。
    const last = s.recentPals[0];
    const pals = last ? `<section class="sd-coread-card sd-coread-pals">
        <div class="sd-coread-pal-now">${face(last, avatarUrl, esc)}
          <div class="sd-coread-pal-info"><strong>${esc(last.name || '书友')}</strong><small>一起读过 ${last.books} 本 · 聊过 ${last.said} 句</small></div>
          <div class="sd-coread-pal-min"><b>${minutesText(last.ms)}</b><small>分钟共读</small></div></div>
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
    const body = order.map((item, index) => {
        const html = blocks[item.id];
        if (!editing) return item.hidden || !html ? '' : `<div class="sd-coread-slot sd-coread-slot-${item.id}${wide(item.id) ? ' is-wide' : ''}">${html}</div>`;
        const inner = html || `<section class="sd-coread-card sd-coread-${item.id} sd-coread-placeholder"></section>`;
        return `<div class="sd-coread-slot sd-coread-slot-${item.id}${wide(item.id) ? ' is-wide' : ''}${item.hidden ? ' is-hidden' : ''}">${tools(item, index)}${inner}</div>`;
    }).join('');
    const head = `<div class="sd-coread-home-head"><h2 class="sd-coread-home-title">幕伴</h2><button type="button" class="sd-coread-home-edit${editing ? ' active' : ''}" aria-label="${editing ? '完成' : '整理首页'}" title="${editing ? '完成' : '整理首页'}"><i class="fa-solid ${editing ? 'fa-check' : 'fa-pen'}"></i></button></div>`;
    return `<div class="sd-coread-home${editing ? ' is-editing' : ''}">${head}${body}</div>`;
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
    const shelf = new Map((ctx.books || []).map(book => [book.id, book])), doc = root.ownerDocument;
    // 点在别处：放大的那一格、翻开的那本书收回（面板换掉后自己摘掉）。
    const outside = [];
    const onDown = event => {
        if (!root.isConnected) { doc.removeEventListener('pointerdown', onDown, true); return; }
        for (const [selector, close] of outside) if (!event.target.closest?.(selector)) close();
    };
    doc.addEventListener('pointerdown', onDown, true);

    const calendar = root.querySelector('.sd-coread-calendar');
    let pickYear = null;
    const drawMonth = (offset, { picking = false } = {}) => {
        calendar.dataset.month = String(offset);
        calendar.innerHTML = renderMonth(ctx.summary, { offset, esc: ctx.esc, cover: ctx.cover, books: shelf, picking, pickYear });
        ctx.loadCovers?.(calendar); ctx.remember?.({ month: offset });
    };
    const zoomOut = () => calendar?.querySelectorAll('.sd-coread-day.on').forEach(node => node.classList.remove('on'));
    if (calendar) outside.push(['.sd-coread-day', zoomOut]);
    calendar?.addEventListener('click', event => {
        const offset = Number(calendar.dataset.month || 0);
        const step = event.target.closest('[data-cal-step]');
        if (step && !step.disabled) { pickYear = null; drawMonth(Math.min(0, offset + Number(step.dataset.calStep))); return; }
        if (event.target.closest('[data-cal-pick]')) { const open = !calendar.querySelector('.sd-coread-monthpick'); pickYear = null; drawMonth(offset, { picking: open }); return; }
        const year = event.target.closest('[data-pick-year]');
        if (year && !year.disabled) { pickYear = Number(year.dataset.pickYear); drawMonth(offset, { picking: true }); return; }
        const month = event.target.closest('[data-pick-month]');
        if (month && !month.disabled) { const [y, m] = month.dataset.pickMonth.split('-').map(Number); pickYear = null; drawMonth(Math.min(0, monthOffset(ctx.summary, y, m))); return; }
        const day = event.target.closest('[data-cal-day]');
        if (!day) return;
        // 点一格：这一格放大（再点一下或点别处收回），下面换成那一天。
        const again = day.classList.contains('on');
        zoomOut();
        if (again) return;
        day.classList.add('on');
        const cell = monthCells(ctx.summary, offset).cells.find(item => item.key === day.dataset.calDay);
        const info = calendar.querySelector('.sd-coread-dayinfo'); if (info && cell) { info.innerHTML = monthDayText(cell, shelf, ctx.esc); info.hidden = false; }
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
    shelfline?.addEventListener('click', event => {
        const tab = event.target.closest('[data-span]:is(button)');
        if (tab) { shelfline.dataset.span = tab.dataset.span; shelfline.innerHTML = renderSpines(ctx.summary, { span: tab.dataset.span, esc: ctx.esc, cover: ctx.cover, books: shelf }); ctx.loadCovers?.(shelfline); toneStrips(); ctx.remember?.({ span: tab.dataset.span }); return; }
        const spine = event.target.closest('[data-spine]');
        if (!spine) return;
        // 第一下转过来露出封面（再点同一本就打开它）；别的书合上。
        if (spine.classList.contains('is-open')) { ctx.openBook?.(spine.dataset.spine); return; }
        closeBooks();
        spine.classList.add('is-open'); spine.setAttribute('aria-expanded', 'true');
        spine.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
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
    });
    root.querySelectorAll('[data-goal-step]').forEach(node => node.addEventListener('click', () => ctx.setGoal?.(Number(node.dataset.goalStep))));
}

/** 统计页：总数、阅读日历、时段与星期、速度与读完用时、划线笔记、排行、印记、今年。 */
export function renderReaderStats(summary, { time = null, days = {}, now = Date.now(), esc, avatarUrl = key => key, books = [] } = {}) {
    const s = summary;
    const cell = (title, value, small = '') => `<div class="sd-coread-stat"><em>${title}</em><strong>${esc(value)}</strong>${small ? `<small>${esc(small)}</small>` : ''}</div>`;
    const totals = `<section class="sd-coread-stats">
        ${cell('今日', durationText(s.today.ms), charsText(s.today.chars))}
        ${cell('本周', durationText(s.week))}
        ${cell('本月', durationText(s.month))}
        ${cell('累计', durationText(s.all.ms), charsText(s.all.chars))}
        ${cell('读过', `${s.read} 本`, `读完 ${s.finished} 本`)}
        ${cell('连续', `${s.streak} 天`, `最长 ${s.longest} 天`)}
      </section>`;
    const heat = time ? `<section class="sd-coread-card sd-coread-calendar"><em>阅读日历</em>${renderReaderHeat(time, now, days)}</section>` : '';
    // 时段（24 个钟点）与星期：竖条，最多的那一格满高。
    const columns = (list, label, every = 1) => { const most = Math.max(1, ...list);
        return `<div class="sd-coread-cols" style="--n:${list.length}">${list.map((ms, index) => `<span title="${esc(label(index))} · ${esc(durationText(ms))}"><i style="height:${Math.max(ms ? 4 : 0, Math.round(ms / most * 100))}%"></i>${index % every === 0 ? `<b>${esc(label(index).replace(/[^0-9一二三四五六日]/g, ''))}</b>` : ''}</span>`).join('')}</div>`; };
    const when = `<section class="sd-coread-card sd-coread-when"><em>什么时候读</em>
        ${columns(s.hours, index => `${index} 点`, 6)}
        ${columns(s.weekdays, index => `周${'一二三四五六日'[index]}`)}
      </section>`;
    const speed = `<section class="sd-coread-card sd-coread-speed"><em>速度</em>
        <strong>${s.speed ? `${s.speed >= 10000 ? `${(s.speed / 10000).toFixed(1)} 万` : s.speed} 字／小时` : '—'}</strong>
        ${s.finishedBooks.length ? `<div class="sd-coread-rank">${s.finishedBooks.slice(0, 6).map(item => `<div class="sd-coread-rank-row"><span class="sd-coread-rank-name">${esc(item.book?.title || '')}</span><span class="sd-coread-rank-val">${item.days ? `${item.days} 天读完` : '读完'} · ${esc(durationText(item.ms))}</span></div>`).join('')}</div>` : ''}
      </section>`;
    const noted = (Array.isArray(books) ? books : []).filter(book => Number(book.noteCount) > 0).sort((a, b) => b.noteCount - a.noteCount);
    const notes = noted.length ? `<section class="sd-coread-card sd-coread-notes"><em>划线与笔记</em><strong>${noted.reduce((sum, book) => sum + Number(book.noteCount), 0)} 条</strong>
        <div class="sd-coread-rank">${bars(noted.slice(0, 6), book => Number(book.noteCount), book => `<span class="sd-coread-rank-name">${esc(book.title || '')}</span><span class="sd-coread-rank-val">${Number(book.noteCount)} 条</span>`)}</div></section>` : '';
    const bookList = s.books.slice(0, 30), palList = s.pals.slice(0, 30);
    const bookRank = bookList.length ? `<section class="sd-coread-card"><em>书</em><div class="sd-coread-rank">${bars(bookList, item => item.ms, item => `<span class="sd-coread-rank-name">${esc(item.book?.title || '')}${item.done ? ' <i class="fa-solid fa-check"></i>' : ''}</span><span class="sd-coread-rank-val">${esc(durationText(item.ms))} · ${esc(charsText(item.chars))}</span>`)}</div></section>` : '';
    const said = new Map(s.recentPals.map(item => [item.key, item]));
    const palRank = palList.length ? `<section class="sd-coread-card"><em>书友</em><div class="sd-coread-rank">${bars(palList, item => item.ms, item => `${face(item, avatarUrl, esc)}<span class="sd-coread-rank-name">${esc(item.name || '书友')}</span><span class="sd-coread-rank-val">${esc(durationText(item.ms))} · ${said.get(item.key)?.books || 0} 本 · ${said.get(item.key)?.said || 0} 句</span>`)}</div></section>` : '';
    const marks = `<section class="sd-coread-card sd-coread-marks"><em>印记</em><ul>${READER_MARKS.map(mark => { const got = s.marks?.[mark.id];
        return `<li class="${got ? 'is-got' : ''}"><b>${mark.name}</b><span>${mark.text}</span><small>${got ? esc(md(got.at)) : ''}</small></li>`; }).join('')}</ul></section>`;
    const year = `<section class="sd-coread-card sd-coread-year"><em>${esc(s.thisYear.label)} 年</em><strong>${esc(durationText(s.thisYear.ms))}</strong><small>${esc(charsText(s.thisYear.chars))} · 读完 ${s.thisYear.finished} 本</small></section>`;
    return `<div class="sd-coread-statspage">${totals}${heat}${when}${speed}${year}${notes}${bookRank}${palRank}${marks}</div>`;
}
