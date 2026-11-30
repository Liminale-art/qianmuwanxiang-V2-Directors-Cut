// 伴读面板（占满千幕面板）的外框、首页与统计页。拼字符串，首页里几处小交互（翻月、换读过的书的时段、书友详情、
// 书脊翻开、阅读目标）由 bindReaderHome 就地处理，存东西与打开书交给调用方。
// R7（用户 2026-11-29／11-30）：首页＝眼下与最近、能直接点进去（在读、阅读目标、月历、读过的书、今日摘句、书友留话、最近书友）；
// 统计＝累计与分析（总数、阅读日历、时段与星期、速度与读完用时、划线笔记、排行、印记、今年）。两边不重复。印记只有文字。
import { heatCells, quarterRange, durationText, dayKey, zoneShift } from '../../qianmu-usage-tracker.js?v=1.59.647';
import { READER_MARKS } from './qianmu-reader-marks.js';

export const READER_PAGES = Object.freeze([
    { id: 'home', name: '首页', icon: 'fa-house' },
    { id: 'shelf', name: '书架', icon: 'fa-book' },
    { id: 'stats', name: '统计', icon: 'fa-chart-simple' },
]);
export const readerPageOf = page => READER_PAGES.some(item => item.id === page) ? page : 'home';

// 首页的几块：顺序与藏起来的可以改，存成 [{ id, hidden }]。
export const HOME_CARDS = Object.freeze([
    { id: 'continue', name: '在读' },
    { id: 'today', name: '阅读目标' },
    { id: 'calendar', name: '月历' },
    { id: 'shelfline', name: '读过的书' },
    { id: 'quote', name: '今日摘句' },
    { id: 'talk', name: '书友留话' },
    { id: 'pal', name: '最近书友' },
]);
const WIDE = new Set(['continue', 'calendar', 'shelfline']);
/** 认不出的去掉、重复的只留一个、新加的块排到最后（显示着）。 */
export function homeCardOrder(saved) {
    const out = [], seen = new Set();
    for (const item of Array.isArray(saved) ? saved : []) {
        const id = String(item?.id || '');
        if (!HOME_CARDS.some(card => card.id === id) || seen.has(id)) continue;
        seen.add(id); out.push({ id, hidden: item.hidden === true });
    }
    for (const card of HOME_CARDS) if (!seen.has(card.id)) out.push({ id: card.id, hidden: false });
    return out;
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
/** 某月（offset：相对今天所在的月）的格子：周一起，每格带当天读了哪几本、印记。 */
export function monthCells(summary, offset = 0) {
    const [y, m] = summary.todayKey.split('-').map(Number), first = new Date(y, m - 1 + offset, 1), year = first.getFullYear(), month = first.getMonth();
    const count = new Date(year, month + 1, 0).getDate(), lead = (first.getDay() + 6) % 7;
    const marksByDay = {};
    for (const [id, item] of Object.entries(summary.marks || {})) (marksByDay[item.day] ||= []).push(READER_MARKS.find(mark => mark.id === id)?.name || '');
    const cells = Array.from({ length: count }, (_, index) => {
        const key = dayKey(new Date(year, month, index + 1, 12).getTime()), day = summary.daily?.[key] || {};
        const books = Object.entries(day).sort((a, b) => b[1][0] - a[1][0]).map(([id, pair]) => ({ id, ms: pair[0], chars: pair[1] }));
        // ms：那天一共读了多久（R7 之前的日子只有这个，没有按书记）。
        return { day: index + 1, key, today: key === summary.todayKey, books, ms: Number(summary.dayMs?.[key]) || 0, marks: (marksByDay[key] || []).filter(Boolean) };
    });
    return { year, month: month + 1, lead, cells };
}
export function renderMonth(summary, { offset = 0, esc, cover = () => '', books = new Map() } = {}) {
    const cal = monthCells(summary, offset), pick = cal.cells.find(cell => cell.today) || cal.cells.find(cell => cell.books.length) || null;
    const cell = item => {
        const shown = item.books.slice(0, 2).map(entry => books.get(entry.id)).filter(Boolean);
        return `<button type="button" class="sd-coread-day${item.today ? ' is-today' : ''}${item.books.length || item.ms ? ' has' : ''}${item === pick ? ' on' : ''}" data-cal-day="${item.key}">
          <span class="sd-coread-day-n">${item.day}</span>
          ${shown.length ? `<span class="sd-coread-day-books">${shown.map(book => `<span class="sd-coread-day-cover">${cover(book)}</span>`).join('')}</span>` : ''}
          ${item.marks.length ? `<span class="sd-coread-day-mark">${esc(item.marks[0])}</span>` : ''}
        </button>`;
    };
    return `<div class="sd-coread-month-head"><button type="button" data-cal-step="-1" aria-label="上个月"><i class="fa-solid fa-chevron-left"></i></button>
        <strong>${cal.year} 年 ${cal.month} 月</strong>
        <button type="button" data-cal-step="1" aria-label="下个月"${offset >= 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button></div>
      <div class="sd-coread-month">${['一', '二', '三', '四', '五', '六', '日'].map(name => `<span class="sd-coread-wd">${name}</span>`).join('')}${'<i></i>'.repeat(cal.lead)}${cal.cells.map(cell).join('')}</div>
      <p class="sd-coread-month-day" aria-live="polite">${pick ? monthDayText(pick, books, esc) : ''}</p>`;
}
/** 月历下面那一行：那天读了哪几本、多久、多少字，以及那天得到的印记。 */
export function monthDayText(cell, books, esc) {
    const date = cell.key.slice(5).replace('-', '月').replace(/^0/, '').replace(/月0/, '月') + '日';
    if (!cell.books.length && !cell.marks.length) return `${date} · ${cell.ms ? `读了 ${durationText(cell.ms)}` : '没读'}`;
    const parts = cell.books.map(entry => `《${esc(books.get(entry.id)?.title || '已删的书')}》${entry.ms ? ` ${durationText(entry.ms)}` : ''}${entry.chars ? ` · ${charsText(entry.chars)}` : ''}`);
    return `${date} · ${parts.join('，')}${cell.marks.length ? ` · 印记：${esc(cell.marks.join('、'))}` : ''}`;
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
    return [...total.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
const hue = text => [...String(text || '')].reduce((sum, ch) => (sum * 33 + ch.charCodeAt(0)) % 360, 17);
export function renderSpines(summary, { span = 'week', esc, cover = () => '', books = new Map() } = {}) {
    const ids = booksIn(summary, span).filter(id => books.has(id)), stat = new Map(summary.books.map(item => [item.id, item]));
    const tabs = Object.entries(SPAN_NAMES).map(([id, name]) => `<button type="button" data-span="${id}" aria-pressed="${id === span}">${name}</button>`).join('');
    const spine = id => { const book = books.get(id), item = stat.get(id);
        return `<button type="button" class="sd-coread-spine" data-spine="${esc(id)}" style="--h:${hue(book.title)}" aria-label="${esc(book.title || '未命名')}">
          <span class="sd-coread-spine-face"><span class="sd-coread-spine-title">${esc(book.title || '未命名')}</span>${item?.done ? '<i class="fa-solid fa-check"></i>' : ''}</span>
          <span class="sd-coread-spine-cover">${cover(book)}</span></button>`; };
    return `<div class="sd-coread-span">${tabs}</div>
      ${ids.length ? `<div class="sd-coread-spines">${ids.map(spine).join('')}</div><p class="sd-coread-spine-note" aria-live="polite"></p>` : `<p class="sd-coread-spine-empty">${SPAN_NAMES[span]}还没读书</p>`}`;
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
    // 阅读目标：今天读了多少分钟 / 目标，圆环；旁边两个小钮调目标（每次十分钟）。
    const done = Math.round(s.today.ms / 60000), ratio = Math.min(1, done / goal), arc = 2 * Math.PI * 34;
    const today = `<section class="sd-coread-card sd-coread-today">
        <div class="sd-coread-goal">
          <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34" class="sd-coread-ring-bg"/>${ratio > 0 ? `<circle cx="40" cy="40" r="34" class="sd-coread-ring" style="stroke-dasharray:${(arc * ratio).toFixed(1)} ${arc.toFixed(1)}"/>` : ''}</svg>
          <div class="sd-coread-goal-num"><strong>${done}</strong><small>/ ${goal} 分</small></div>
        </div>
        <div class="sd-coread-goal-side">
          <small>${esc(charsText(s.today.chars))}${s.streak ? ` · 连续 ${s.streak} 天` : ''}</small>
          <div class="sd-coread-goal-step"><button type="button" data-goal-step="-10" aria-label="目标少十分钟"${goal <= 10 ? ' disabled' : ''}><i class="fa-solid fa-minus"></i></button><button type="button" data-goal-step="10" aria-label="目标多十分钟"${goal >= 600 ? ' disabled' : ''}><i class="fa-solid fa-plus"></i></button></div>
        </div>
      </section>`;
    const calendar = `<section class="sd-coread-card sd-coread-calendar" data-month="${month}">${renderMonth(s, { offset: month, esc, cover, books: shelf })}</section>`;
    const shelfline = `<section class="sd-coread-card sd-coread-shelfline" data-span="${span}">${renderSpines(s, { span, esc, cover, books: shelf })}</section>`;
    const quote = s.quote ? `<section class="sd-coread-card sd-coread-quote"><p>${esc(s.quote.text)}</p><small>《${esc(s.quote.book?.title || '')}》</small></section>` : '';
    const talk = s.talk ? `<section class="sd-coread-card sd-coread-talk">
        <em>《${esc(s.talk.book?.title || '')}》 · ${esc(md(s.talk.at))}</em>
        ${s.talk.lines.map(line => `<p class="sd-coread-talk-line is-${line.who}"><b>${esc(line.who === 'user' ? (s.talk.user || '我') : (s.talk.pal?.name || '书友'))}</b><span>${esc(line.text)}</span></p>`).join('')}
      </section>` : '';
    const recent = s.recentPals.slice(0, 6);
    const pal = recent.length ? `<section class="sd-coread-card sd-coread-pal">
        <div class="sd-coread-faces">${recent.map((item, index) => `<button type="button" class="sd-coread-pal-pick${index === 0 ? ' on' : ''}" data-pal="${index}" aria-label="${esc(item.name || '书友')}">${face(item, avatarUrl, esc)}</button>`).join('')}</div>
        ${recent.map((item, index) => `<div class="sd-coread-pal-detail" data-pal-detail="${index}"${index ? ' hidden' : ''}><strong>${esc(item.name || '书友')}</strong>
          <small>一起读过 ${item.books} 本 · 聊过 ${item.said} 句 · 共读 ${esc(durationText(item.ms))}</small></div>`).join('')}
        <button type="button" class="sd-coread-to-rank" data-coread-page="stats">完整排行</button>
      </section>` : '';
    const blocks = { continue: continueCard, today, calendar, shelfline, quote, talk, pal };
    const order = homeCardOrder(cards);
    // 整理时：每块上面一条（名字、前移、后移、显示与否）；没有内容的块也露出名字，好排它的位置。
    const tools = (item, index) => { const name = HOME_CARDS.find(card => card.id === item.id).name;
        return `<div class="sd-coread-card-tools"><span>${name}</span>
          <button type="button" data-home-move="-1" data-card="${item.id}" aria-label="前移"${index === 0 ? ' disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>
          <button type="button" data-home-move="1" data-card="${item.id}" aria-label="后移"${index === order.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>
          <button type="button" data-home-toggle data-card="${item.id}" aria-label="${item.hidden ? '显示' : '隐藏'}" aria-pressed="${!item.hidden}"><i class="fa-solid ${item.hidden ? 'fa-eye-slash' : 'fa-eye'}"></i></button></div>`; };
    const body = order.map((item, index) => {
        const html = blocks[item.id];
        if (!editing) return item.hidden || !html ? '' : `<div class="sd-coread-slot sd-coread-slot-${item.id}${WIDE.has(item.id) ? ' is-wide' : ''}">${html}</div>`;
        const inner = html || `<section class="sd-coread-card sd-coread-${item.id} sd-coread-placeholder"></section>`;
        return `<div class="sd-coread-slot sd-coread-slot-${item.id}${WIDE.has(item.id) ? ' is-wide' : ''}${item.hidden ? ' is-hidden' : ''}">${tools(item, index)}${inner}</div>`;
    }).join('');
    const head = `<div class="sd-coread-home-head"><h2 class="sd-coread-home-title">幕伴</h2><button type="button" class="sd-coread-home-edit${editing ? ' active' : ''}" aria-label="${editing ? '完成' : '整理首页'}" title="${editing ? '完成' : '整理首页'}"><i class="fa-solid ${editing ? 'fa-check' : 'fa-pen'}"></i></button></div>`;
    return `<div class="sd-coread-home${editing ? ' is-editing' : ''}">${head}${body}</div>`;
}

/** 首页里的小交互。ctx：{ summary, books, esc, cover, loadCovers(root), openBook(id), setGoal(step), remember({month, span}) } */
export function bindReaderHome(root, ctx) {
    const shelf = new Map((ctx.books || []).map(book => [book.id, book]));
    const calendar = root.querySelector('.sd-coread-calendar');
    const drawMonth = offset => { calendar.dataset.month = String(offset); calendar.innerHTML = renderMonth(ctx.summary, { offset, esc: ctx.esc, cover: ctx.cover, books: shelf }); ctx.loadCovers?.(calendar); ctx.remember?.({ month: offset }); };
    calendar?.addEventListener('click', event => {
        const step = event.target.closest('[data-cal-step]');
        if (step && !step.disabled) { drawMonth(Math.min(0, Number(calendar.dataset.month || 0) + Number(step.dataset.calStep))); return; }
        const day = event.target.closest('[data-cal-day]');
        if (!day) return;
        calendar.querySelectorAll('.sd-coread-day.on').forEach(node => node.classList.remove('on')); day.classList.add('on');
        const cell = monthCells(ctx.summary, Number(calendar.dataset.month || 0)).cells.find(item => item.key === day.dataset.calDay);
        const line = calendar.querySelector('.sd-coread-month-day'); if (line && cell) line.innerHTML = monthDayText(cell, shelf, ctx.esc);
    });
    const shelfline = root.querySelector('.sd-coread-shelfline');
    shelfline?.addEventListener('click', event => {
        const tab = event.target.closest('[data-span]:is(button)');
        if (tab) { shelfline.dataset.span = tab.dataset.span; shelfline.innerHTML = renderSpines(ctx.summary, { span: tab.dataset.span, esc: ctx.esc, cover: ctx.cover, books: shelf }); ctx.loadCovers?.(shelfline); ctx.remember?.({ span: tab.dataset.span }); return; }
        const spine = event.target.closest('[data-spine]');
        if (!spine) return;
        // 第一下翻开成封面（再点同一本就打开它）；别的书合上。
        if (spine.classList.contains('is-open')) { ctx.openBook?.(spine.dataset.spine); return; }
        shelfline.querySelectorAll('.sd-coread-spine.is-open').forEach(node => node.classList.remove('is-open')); spine.classList.add('is-open');
        const item = ctx.summary.books.find(entry => entry.id === spine.dataset.spine), book = shelf.get(spine.dataset.spine);
        const note = shelfline.querySelector('.sd-coread-spine-note');
        if (note) note.textContent = `《${book?.title || ''}》${item?.ms ? ` · ${durationText(item.ms)}` : ''}${item?.chars ? ` · ${charsText(item.chars)}` : ''}${item?.done ? ' · 读完' : ` · ${Math.round(Number(book?.progress) || 0)}%`}`;
    });
    root.querySelector('.sd-coread-pal')?.addEventListener('click', event => {
        const pick = event.target.closest('[data-pal]');
        if (!pick) return;
        const card = pick.closest('.sd-coread-pal');
        card.querySelectorAll('.sd-coread-pal-pick').forEach(node => node.classList.toggle('on', node === pick));
        card.querySelectorAll('[data-pal-detail]').forEach(node => { node.hidden = node.dataset.palDetail !== pick.dataset.pal; });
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
