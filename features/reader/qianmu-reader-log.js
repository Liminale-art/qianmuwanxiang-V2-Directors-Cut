// 伴读的阅读记录：真正在读的时长、读过的字、读完的书，以及最近一次书友对话的几句。
// 时长与微醺记录同一套规则（createUsageTracker）：页面看得见、两次操作相隔不超过两分钟才算，最后一次操作后的空闲不算；
// 只在一本书打开着的时候算。按天、按钟点、按书友由它记，这里再按书记一份。
// 读过的字：读位往前走了多少字；往回翻不扣，回翻后重读到原处之前不重复算；一下跳得太远（目录、拖进度）不算。
// 只存数字、最近对话的几句摘录与几句划线摘句，不存书的正文；不发任何请求。
// R7（用户 2026-11-30）：每天每本书各读了多久、多少字（daily），每本书第一次读的时刻（first），和每位书友聊过几句（said），
// 划线摘句（quotes，首页「今日摘句」用），以及自然达成的印记（marks，只有文字）。
import { createUsageTracker, normalizeUsage, usageSummary, dayKey, zoneShift } from '../usage/qianmu-usage-tracker.js?v=1.59.748';
import { newMarks, READER_MARKS } from './qianmu-reader-marks.js';

export const READ_JUMP_CHARS = 12000;
const PALS_PER_BOOK = 12, BOOK_LIMIT = 600, DAY_LIMIT = 800, PAL_LIMIT = 400, TALK_LINES = 4, TALK_CHARS = 160, QUOTE_LIMIT = 40, QUOTE_CHARS = 120, DAILY_BOOKS = 12;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const num = value => Number.isFinite(value) && value > 0 ? value : 0;
const entries = value => Object.entries(value && typeof value === 'object' ? value : {});
const clip = (value, size) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, size);

function normalizeTalk(value) {
    if (!value || typeof value !== 'object' || !value.bookId) return null;
    const lines = (Array.isArray(value.lines) ? value.lines : []).map(line => ({ who: line?.who === 'user' ? 'user' : 'pal', text: clip(line?.text, TALK_CHARS) })).filter(line => line.text).slice(-TALK_LINES);
    if (!lines.length) return null;
    return { bookId: clip(value.bookId, 120), at: num(value.at), pal: { key: clip(value.pal?.key, 240), name: clip(value.pal?.name, 120) }, user: clip(value.user, 120), lines };
}

/** 读入已存的记录；格式不对的部分丢掉，绝不抛错。 */
export function normalizeReaderLog(value) {
    const out = { time: normalizeUsage(value?.time), books: {}, days: {}, pals: {}, talk: normalizeTalk(value?.talk), daily: {}, marks: {}, quotes: [] };
    for (const [id, item] of entries(value?.books)) {
        if (!id || id.length > 120 || !item || typeof item !== 'object') continue;
        const pals = Array.isArray(item.pals) ? [...new Set(item.pals.filter(key => typeof key === 'string' && key && key.length <= 240))].slice(0, PALS_PER_BOOK) : [];
        out.books[id] = { ms: Math.round(num(item.ms)), chars: Math.round(num(item.chars)), mark: Math.round(num(item.mark)), last: num(item.last), ...(num(item.first) ? { first: num(item.first) } : {}), ...(num(item.done) ? { done: num(item.done) } : {}), ...(clip(item.title, 120) ? { title: clip(item.title, 120) } : {}), ...(pals.length ? { pals } : {}) };
    }
    for (const [key, chars] of entries(value?.days)) if (DAY_KEY.test(key) && num(chars)) out.days[key] = Math.round(chars);
    for (const [key, item] of entries(value?.pals)) {
        if (!key || key.length > 240 || !item || typeof item !== 'object') continue;
        out.pals[key] = { name: clip(item.name, 120), chars: Math.round(num(item.chars)), last: num(item.last), ...(num(item.said) ? { said: Math.round(num(item.said)) } : {}), ...(item.avatar ? { avatar: clip(item.avatar, 600) } : {}) };
    }
    // 每天每本书：[时长毫秒, 字数]；一天至多十二本。
    for (const [key, day] of entries(value?.daily)) {
        if (!DAY_KEY.test(key)) continue;
        const books = entries(day).filter(([id, pair]) => id && id.length <= 120 && Array.isArray(pair)).map(([id, pair]) => [id, [Math.round(num(pair[0])), Math.round(num(pair[1]))]])
            .filter(([, pair]) => pair[0] || pair[1]).slice(0, DAILY_BOOKS);
        if (books.length) out.daily[key] = Object.fromEntries(books);
    }
    for (const [id, item] of entries(value?.marks)) if (READER_MARKS.some(mark => mark.id === id) && num(item?.at) && DAY_KEY.test(item?.day || '')) out.marks[id] = { at: num(item.at), day: item.day };
    out.quotes = (Array.isArray(value?.quotes) ? value.quotes : []).map(item => ({ bookId: clip(item?.bookId, 120), text: clip(item?.text, QUOTE_CHARS), at: num(item?.at) }))
        .filter(item => item.bookId && item.text).slice(-QUOTE_LIMIT);
    return out;
}

/** 读位从 last 走到 pos，这一步算多少字。mark 是这本书算到过的最远处，回翻后重读到它之前都不算。 */
export function readAdvance({ mark = 0, last = null, pos, limit = READ_JUMP_CHARS }) {
    const at = Math.max(0, Math.round(Number(pos) || 0));
    if (!Number.isFinite(last) || last === null) return { add: 0, mark, last: at };
    const step = at - last;
    if (step <= 0 || step > limit) return { add: 0, mark, last: at };
    return { add: Math.max(0, at - Math.max(mark, last)), mark: Math.max(mark, at), last: at };
}

export function createReaderLog({ load = () => null, save = () => {}, now = () => Date.now(), visible = () => true, focused = () => true, busy = () => false, onMark = () => {}, journal = false, ...timing } = {}) {
    const read = value => ({ ...normalizeReaderLog(value), ...(journal && Array.isArray(value?.pending) ? { pending: value.pending.slice() } : {}) });
    let data = read(load()), tracker = null, seq = 0;
    const writer = journal && (globalThis.crypto?.randomUUID?.() || `r${Date.now()}-${Math.random().toString(36).slice(2)}`);
    // Each page produces a distinct sequence. Carry unacknowledged increments with the
    // working copy so another tab loading the same ST settings can safely retry them.
    const addRow = row => { if (journal) (data.pending ||= []).push({ writer, seq: ++seq, ...row }); };
    let open = null;   // { bookId, pal: {key,name,avatar}|null, last }
    const persist = () => save(data);
    const bookOf = id => data.books[id] ||= { ms: 0, chars: 0, mark: 0, last: 0 };
    const todayKey = at => dayKey(at + zoneShift(at, data.time.zone));
    // 今天这本书：[时长, 字数]。
    const dayBook = (id, at) => { const key = todayKey(at), day = data.daily[key] ||= {}; return day[id] ||= [0, 0]; };
    // 新达成的印记：记下（哪天、几时），交给调用方提示一句。
    const checkMarks = (at, reading) => {
        const fresh = newMarks(data, { at, reading });
        if (!fresh.length) return;
        for (const mark of fresh) data.marks[mark.id] = { at: mark.at, day: mark.day };
        persist();
        try { onMark(fresh); } catch (error) { console.warn('[千幕] 印记提示没有显示', error); }
    };
    const trim = () => {
        const books = Object.entries(data.books).sort((a, b) => b[1].last - a[1].last);
        for (const [id] of books.slice(BOOK_LIMIT)) delete data.books[id];
        const days = Object.keys(data.days).sort();
        for (const key of days.slice(0, Math.max(0, days.length - DAY_LIMIT))) delete data.days[key];
        const daily = Object.keys(data.daily).sort();
        for (const key of daily.slice(0, Math.max(0, daily.length - DAY_LIMIT))) delete data.daily[key];
        const pals = Object.entries(data.pals).sort((a, b) => b[1].last - a[1].last);
        for (const [key] of pals.slice(PAL_LIMIT)) delete data.pals[key];
    };
    const track = () => {
        tracker = createUsageTracker({
            load: () => data.time, save: () => { trim(); persist(); }, now, focused, busy,
            visible: () => !!open && visible(),
            character: () => open?.pal || null,
            onBook: (add, at) => {
                if (!open) return;
                const book = bookOf(open.bookId);
                book.ms += add; book.last = at; book.first ||= at; dayBook(open.bookId, at)[0] += add;
                if (open.pal) (data.pals[open.pal.key] ||= { name: open.pal.name, chars: 0 }).last = at;
                addRow({ book: open.bookId, pal: open.pal?.key, day: todayKey(at), hour: new Date(at + zoneShift(at, data.time.zone)).getHours(), ms: add });
                checkMarks(at, true);
            },
            ...timing,
        });
        data.time = tracker.data;
    };
    track();
    return {
        /** 设置里的记录被整份换掉（导入伴读整包）之后重新读一次。不先存：存了就会把旧记录写回去。开着的一段就此丢掉。 */
        reload() { const value = load(); open = null; data = read(value); track(); },
        // Keep both the open segment and the usage tracker's live object.
        adopt(value) {
            const next = read(value);
            if (data.time.zone) next.time.zone = data.time.zone; else delete next.time.zone;
            Object.assign(data.time, next.time);
            delete data.pending;
            Object.assign(data, next, { time: data.time });
            trim();
        },
        /** 打开一本书。pos：此刻的读位（字），作为算字的起点。 */
        open(bookId, { pal = null, pos = 0 } = {}) {
            if (open) this.close();
            if (!bookId) return;
            const key = pal?.key ? String(pal.key) : '';
            open = { bookId: String(bookId), pal: key ? { key, name: String(pal.name || ''), ...(pal.avatar ? { avatar: String(pal.avatar) } : {}) } : null, last: Math.max(0, Math.round(Number(pos) || 0)) };
            const at = now(), book = bookOf(open.bookId);
            book.last = at;
            if (key) book.pals = [key, ...(book.pals || []).filter(item => item !== key)].slice(0, PALS_PER_BOOK);   // 这本书和谁读过（最近的在前）
            if (key) { const item = data.pals[key] ||= { name: '', chars: 0, last: 0 }; item.last = at; if (open.pal.name) item.name = clip(open.pal.name, 120); if (open.pal.avatar) item.avatar = clip(open.pal.avatar, 600); }
            tracker.touch();
            persist();
        },
        /** 关书：这一段记到最后一次操作为止，存一次。 */
        close() { if (!open) return; tracker.flush(); open = null; tracker.pause(); trim(); persist(); },
        /** 读位变了。done：这本书读到了末尾。 */
        progress(pos, { done = false } = {}) {
            if (!open) return 0;
            const book = bookOf(open.bookId), step = readAdvance({ mark: book.mark, last: open.last, pos });
            open.last = step.last; book.mark = step.mark;
            const at = now();
            if (step.add) {
                const key = dayKey(at + zoneShift(at, data.time.zone));
                data.days[key] = (data.days[key] || 0) + step.add;
                book.chars += step.add;
                dayBook(open.bookId, at)[1] += step.add;
                if (open.pal) (data.pals[open.pal.key] ||= { name: open.pal.name, chars: 0, last: at }).chars += step.add;
                addRow({ book: open.bookId, pal: open.pal?.key, day: key, chars: step.add, end: step.mark });
            }
            if (done && !book.done) book.done = at;
            if (step.add || done) { persist(); checkMarks(at, true); }
            return step.add;
        },
        /** 最近一次书友对话：只留最后几句，每句截短。at：最后一句的时间。 */
        /** said：这一次比上次多了几句（和这位书友一共聊过几句，印记「对谈」用）。 */
        talk({ bookId, at = 0, pal = null, user = '', lines = [], said = 0 } = {}) {
            const next = normalizeTalk({ bookId, at: num(at) || now(), pal, user, lines });
            if (!next) return;
            data.talk = next;
            if (next.pal.key && num(said)) {
                const item = data.pals[next.pal.key] ||= { name: next.pal.name, chars: 0, last: now() };
                item.said = (item.said || 0) + Math.round(said); item.last = Math.max(item.last, next.at);
                addRow({ pal: next.pal.key, said: Math.round(said) });
            }
            persist(); checkMarks(now(), false);
        },
        /** 书从书架上删掉时记下书名：月历、统计里照旧写得出是哪本。没有阅读记录的不记。 */
        retire(bookId, title) { const book = data.books[bookId], name = clip(title, 120); if (book && name) { book.title = name; persist(); } },
        /** 划了一句线：留进摘句（首页「今日摘句」从这里挑），至多四十句。 */
        quote(bookId, text) {
            const item = { bookId: clip(bookId, 120), text: clip(text, QUOTE_CHARS), at: now() };
            if (!item.bookId || !item.text || data.quotes.some(q => q.bookId === item.bookId && q.text === item.text)) return;
            data.quotes = [...data.quotes, item].slice(-QUOTE_LIMIT); persist();
        },
        get reading() { return open ? open.bookId : ''; },
        touch: () => tracker.touch(), pause: () => tracker.pause(), tick: () => tracker.tick(),
        flush() { tracker.flush(); trim(); persist(); },
        setZone: zone => tracker.setZone(zone),
        get data() { return data; },
    };
}

// ---- 给界面用的汇总 ----
/**
 * books：书架上的书；at：现在；retained：删了书、留着记忆的那些书目（补早先没记书名的）。
 * 删掉的书只要还知道书名就照算，book 带 deleted: true；「在读」只列还在书架上的。
 */
export function readerSummary(value, books = [], at = Date.now(), retained = []) {
    const log = normalizeReaderLog(value), wall = at + zoneShift(at, log.time.zone), time = usageSummary(log.time, wall);
    const shelf = new Map((Array.isArray(books) ? books : []).filter(book => book?.id).map(book => [book.id, book]));
    const oldTitles = new Map((Array.isArray(retained) ? retained : []).filter(book => book?.id && book.title).map(book => [book.id, book])), gone = [];
    for (const [id, item] of Object.entries(log.books)) {
        const old = oldTitles.get(id), title = item.title || old?.title;
        if (!shelf.has(id) && title) gone.push({ id, title, deleted: true, charCount: Number(old?.charCount) || item.mark || 0, progress: Number(old?.progress) || 0 });
    }
    const known = new Map([...shelf, ...gone.map(book => [book.id, book])]);
    const ranked = Object.entries(log.books).filter(([id, item]) => known.has(id) && (item.ms > 0 || item.chars > 0))
        .map(([id, item]) => ({ id, ...item, book: known.get(id) })).sort((a, b) => b.ms - a.ms || b.chars - a.chars);
    const keys = new Set([...Object.keys(log.time.chars), ...Object.keys(log.pals)]);
    const pals = [...keys].map(key => { const t = log.time.chars[key] || {}, c = log.pals[key] || {}; return { key, name: c.name || t.name || '', avatar: c.avatar || t.avatar || '', ms: t.ms || 0, chars: c.chars || 0, last: c.last || 0 }; })
        .filter(item => item.ms > 0 || item.chars > 0).sort((a, b) => b.ms - a.ms || b.chars - a.chars);
    const allChars = Object.values(log.days).reduce((sum, n) => sum + n, 0);
    const today = dayKey(wall), year = today.slice(0, 4);
    // 首页与统计（R7）要的几样：都由已有数字算出。
    const extra = {
        // 每位书友：一起读过几本、聊过几句（最近的在前）。
        recentPals: pals.map(pal => ({ ...pal, said: log.pals[pal.key]?.said || 0, books: Object.values(log.books).filter(book => book.pals?.includes(pal.key)).length }))
            .sort((a, b) => b.last - a.last),
        // 在读：还没读完、还在书架上的，最近读的在前。gone：删掉的书（知道书名的）。
        gone,
        reading: ranked.filter(item => !item.done && !item.book.deleted).sort((a, b) => b.last - a.last),
        daily: log.daily, marks: log.marks, todayKey: today, dayMs: log.time.days,
        // 钟点（24 格，毫秒）与星期（周一起，7 格，毫秒）。
        hours: log.time.hours,
        weekdays: Object.entries(log.time.days).reduce((acc, [key, ms]) => { acc[(new Date(`${key}T12:00:00`).getDay() + 6) % 7] += ms; return acc; }, Array(7).fill(0)),
        // 阅读速度：每小时多少字（读过的字 ÷ 读的时长）；读完的书各用了几天、读了多久。
        speed: time.all > 0 ? Math.round(allChars / (time.all / 3600000)) : 0,
        finishedBooks: ranked.filter(item => item.done).map(item => ({ ...item, days: item.first ? Math.max(1, Math.ceil((item.done - item.first) / 86400000)) : 0 })).sort((a, b) => b.done - a.done),
        thisYear: { ms: time.year, chars: Object.entries(log.days).filter(([key]) => key.startsWith(year)).reduce((sum, [, n]) => sum + n, 0),
            finished: ranked.filter(item => item.done && dayKey(item.done + zoneShift(item.done, log.time.zone)).startsWith(year)).length, label: year },
        // 今日摘句：书架上还在的书里划过的句子，按日子轮着挑一句（同一天总是同一句）。
        quote: (() => { const list = log.quotes.filter(item => shelf.has(item.bookId)); if (!list.length) return null;
            const seed = [...today].reduce((sum, ch) => sum * 31 + ch.charCodeAt(0) >>> 0, 7), item = list[seed % list.length];
            return { ...item, book: shelf.get(item.bookId) }; })(),
    };
    return { ...extra,
        today: { ms: time.today, chars: log.days[dayKey(wall)] || 0 },
        week: time.week, month: time.month, year: time.year, all: { ms: time.all, chars: allChars },
        streak: time.streak, longest: time.longest, activeDays: time.activeDays,
        books: ranked, read: ranked.length, finished: ranked.filter(item => item.done).length,
        pals, lastPal: [...pals].sort((a, b) => b.last - a.last)[0] || null,
        talk: log.talk && known.has(log.talk.bookId) ? { ...log.talk, book: known.get(log.talk.bookId) } : null,
    };
}
