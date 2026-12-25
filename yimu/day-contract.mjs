// 日子表：生日、节日、纪念日与周期。故事里的日子存在聊天自己的记忆文件里（随续接、备份走），现实里的存在账户那一份（所有聊天共用）；
// 两边各算各的「今天」，互不相通（用户 2026-12-10）。只有数据规则与推算，前后端共用；历法在 calendar.mjs。
import { TERMS, dayNumber, dayFromNumber, fromLunar, isDay, lunarText, monthDays, termDay, toLunar, weekday } from './calendar.mjs';
const fail = message => { throw Object.assign(new Error(message), { status: 400, statusCode: 400 }); };
const need = (ok, message) => { if (!ok) fail(message); };
const clone = value => structuredClone(value);
const whole = (value, min, max, label) => { need(Number.isSafeInteger(value) && value >= min && value <= max, `${label}无效`); return value; };
const idOf = value => { need(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), '日子标识无效'); return value; };
const line = (value, limit, label, empty = false) => {
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    need((empty || text) && text.length <= limit, `${label}无效或过长`);
    return text;
};

export const DAY_LIMITS = Object.freeze({ records: 200, ignored: 400, title: 40, who: 40, note: 200, operations: 200 });
export const DAY_KINDS = Object.freeze([['birthday', '生日'], ['festival', '节日'], ['anniversary', '纪念日'], ['period', '周期'], ['custom', '其他']]);
export const DAY_CALENDARS = Object.freeze([['solar', '公历'], ['lunar', '农历'], ['term', '节气'], ['week', '星期']]);
export const DAY_OPERATIONS = Object.freeze(['daySet', 'dayRemove', 'dayIgnore']);

/** when：solar { y?, m, d }、lunar { y?, m, d, leap? }、term { name }、week { m, n, w }（m 月第 n 个星期 w，n 为 5 是最后一个，w 从 0＝星期日起）。 */
function validateWhen(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '日期无效');
    const year = value.y === undefined ? {} : { y: whole(value.y, 100, 9999, '年份') };
    if (value.cal === 'solar') {
        need(isDay(year.y ?? 2000, value.m, value.d), '日期无效');
        return { cal: 'solar', ...year, m: value.m, d: value.d };
    }
    if (value.cal === 'lunar') return { cal: 'lunar', ...year, m: whole(value.m, 1, 12, '农历月份'), d: whole(value.d, 1, 30, '农历日子'), ...(value.leap === true ? { leap: true } : {}) };
    if (value.cal === 'term') { need(TERMS.includes(value.name), '节气无效'); return { cal: 'term', name: value.name }; }
    need(value.cal === 'week', '历法无效');
    return { cal: 'week', m: whole(value.m, 1, 12, '月份'), n: whole(value.n, 1, 5, '第几个星期'), w: whole(value.w, 0, 6, '星期几') };
}
function validateRecord(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '日子格式无效');
    need(DAY_KINDS.some(([key]) => key === value.kind), '日子的类型无效');
    const result = { id: idOf(value.id), kind: value.kind, title: line(value.title, DAY_LIMITS.title, '日子的名称'), when: validateWhen(value.when), at: whole(value.at, 0, Number.MAX_SAFE_INTEGER, '记录时间') };
    const who = line(value.who ?? '', DAY_LIMITS.who, '日子的主人', true), note = line(value.note ?? '', DAY_LIMITS.note, '备注', true);
    if (who) result.who = who;
    if (note) result.note = note;
    if (value.kind === 'period') {
        // 周期：从某一天起，每隔 cycle 天开始一次，每次 length 天
        need(result.when.cal === 'solar' && result.when.y, '周期要写明从哪一天起');
        result.cycle = whole(value.cycle, 2, 400, '间隔天数'); result.length = whole(value.length, 1, result.cycle - 1, '持续天数');
    } else if (value.once === true) { need(['solar', 'lunar'].includes(result.when.cal) && result.when.y, '只有一次的日子要写明年份'); result.once = true; }
    if (value.letter === true) { result.letter = true; if (value.unsent === true) result.unsent = true; }   // 这一天来信；unsent：写了没寄出
    if (value.event !== undefined) result.event = idOf(value.event);       // 从年表里认下的那一条
    if (value.floor !== undefined) result.floor = whole(value.floor, 0, Number.MAX_SAFE_INTEGER, '楼层');
    return result;
}
export function validateDays(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '日子表格式无效');
    const records = value.records ?? [], ignored = value.ignored ?? [];
    need(Array.isArray(records) && records.length <= DAY_LIMITS.records, '日子太多了，请先删掉一些');
    need(Array.isArray(ignored) && ignored.length <= DAY_LIMITS.ignored, '略过的候选无效');
    const ids = new Set();
    return { records: records.map(item => { const record = validateRecord(item); need(!ids.has(record.id), '日子重复'); ids.add(record.id); return record; }),
        ...(ignored.length ? { ignored: [...new Set(ignored.map(idOf))] } : {}) };
}

/** 应用一次日子操作，直接改 holder.days（调用方已复制过）：holder 是聊天的记忆文件，或账户那一份。 */
export function applyDayOperation(holder, op, opId) {
    const days = holder.days ? clone(holder.days) : { records: [] };
    if (op.type === 'daySet') {
        need(op.item && typeof op.item === 'object' && !Array.isArray(op.item), '日子格式无效');
        const index = op.itemId === undefined ? -1 : days.records.findIndex(item => item.id === op.itemId);
        need(op.itemId === undefined || index >= 0, '这个日子已经不在了');
        const old = days.records[index], origin = old ? { event: old.event, floor: old.floor } : { event: op.item.event, floor: op.item.floor };
        const record = validateRecord({ ...op.item, ...origin, id: old?.id || `${opId}_d`.slice(0, 100), at: op.at });
        if (old) days.records[index] = record;
        else { need(!record.event || !days.records.some(item => item.event === record.event), '这个日子已经记过了'); days.records.push(record); }
    } else if (op.type === 'dayRemove') {
        const gone = days.records.find(item => item.id === op.itemId);
        need(gone, '这个日子已经不在了');
        days.records = days.records.filter(item => item !== gone);
        if (gone.event) days.ignored = [...(days.ignored || []), gone.event].slice(-DAY_LIMITS.ignored);   // 删掉的不再作候选
    } else if (op.type === 'dayIgnore') {
        days.ignored = [...new Set([...(days.ignored || []), idOf(op.event)])].slice(-DAY_LIMITS.ignored);
    } else fail('未知的日子操作');
    holder.days = validateDays(days);
    if (!holder.days.records.length && !holder.days.ignored) delete holder.days;
}

/** 故事续接：自己写的都带，从年表认下的只带续接点之前的。 */
export function carryDays(days, cutoff) {
    if (!days) return undefined;
    const kept = validateDays(days);
    kept.records = kept.records.filter(item => item.floor === undefined || item.floor <= cutoff);
    return kept.records.length || kept.ignored ? kept : undefined;
}
const sameDay = item => JSON.stringify([item.kind, item.title.normalize('NFKC').toLowerCase(), (item.who || '').normalize('NFKC').toLowerCase(), item.when]);
/** 导入备份时合并：以当前这份为准，只补上没有的。 */
export function mergeDays(current, imported) {
    if (!imported) return current ? clone(current) : undefined;
    const base = current ? validateDays(current) : { records: [] }, extra = validateDays(imported);
    const ids = new Set(base.records.map(item => item.id)), have = new Set(base.records.map(sameDay));
    for (const item of extra.records) if (!ids.has(item.id) && !have.has(sameDay(item)) && base.records.length < DAY_LIMITS.records) base.records.push(item);
    const ignored = [...new Set([...(extra.ignored || []), ...(base.ignored || [])])].slice(-DAY_LIMITS.ignored);
    return validateDays({ records: base.records, ignored });
}

/* ── 账户那一份：现实里的日子与所在时区 ── */
export function createDaybook() { return { schema: 1, revision: 0, zone: '', operations: [], receipts: {} }; }
const zoneOf = value => {
    need(typeof value === 'string' && value.length <= 60, '时区无效');
    if (value) try { new Intl.DateTimeFormat('en-US', { timeZone: value }); } catch { fail('时区无效'); }
    return value;
};
export function validateDaybook(raw) {
    need(raw?.schema === 1 && Number.isSafeInteger(raw.revision) && raw.revision >= 0 && Array.isArray(raw.operations), '日子表损坏，已停止写入');
    need(typeof raw.zone === 'string' && raw.zone.length <= 60, '日子表损坏，已停止写入');
    return raw.days === undefined ? raw : { ...raw, days: validateDays(raw.days) };
}
export function applyDaybookOperation(current, op) {
    const book = clone(validateDaybook(current)), id = idOf(op?.id), receipt = op.receipt || JSON.stringify(op);
    if (book.operations.includes(id)) { need(book.receipts?.[id] === receipt, '同一操作标识对应不同内容，未覆盖已存资料'); return { daybook: book, outcome: 'duplicate' }; }
    if (op.type === 'dayZone') book.zone = zoneOf(op.zone); else applyDayOperation(book, op, id);
    book.revision++;
    book.operations = [...book.operations, id].slice(-DAY_LIMITS.operations);
    book.receipts = Object.fromEntries(book.operations.map(key => [key, key === id ? receipt : book.receipts[key]]));
    return { daybook: validateDaybook(book), outcome: 'applied' };
}

/* ── 推算 ── */
const clampDay = (y, m, d) => ({ y, m, d: Math.min(d, monthDays(y, m)) });   // 二月廿九日生的，平年算在廿八
/** 某一年里这个日子落在哪天（农历按农历年）；推不出为 null，那一年的历法还没取到为 undefined。 */
export function dayInYear(when, y) {
    if (when.cal === 'solar') return clampDay(y, when.m, when.d);
    if (when.cal === 'lunar') return fromLunar({ y, m: when.m, d: when.d, leap: when.leap });
    if (when.cal === 'term') return termDay(y, when.name);
    const first = 1 + (when.w - weekday({ y, m: when.m, d: 1 }) + 7) % 7;
    let d = first + (when.n - 1) * 7;
    while (d > monthDays(y, when.m)) d -= 7;
    return { y, m: when.m, d };
}
/**
 * 离这个日子还有几天。返回 { day, left, nth }（nth：写了年份时是第几年）；周期另有 { active, dayNo }：正在其中、是第几天。
 * 只有一次而已经过去的 left 为负；推不出为 null。
 */
export function nextOccurrence(record, today) {
    const now = dayNumber(today), { when } = record;
    if (record.kind === 'period') {
        const start = dayNumber(when), turn = Math.floor((now - start) / record.cycle), into = now - start - turn * record.cycle;
        if (turn >= 0 && into < record.length) return { day: dayFromNumber(now - into), left: 0, active: true, dayNo: into + 1 };
        const next = turn < 0 ? start : start + (turn + 1) * record.cycle;
        return { day: dayFromNumber(next), left: next - now, active: false };
    }
    if (record.once) { const day = dayInYear(when, when.y); return day && { day, left: dayNumber(day) - now }; }
    const years = [today.y - 1, today.y, today.y + 1].map(y => [y, dayInYear(when, y)]);
    if (years.some(([, day]) => day === undefined)) return null;   // 缺一年就先不推，免得跳到后一年去
    for (const [y, day] of years) {
        if (!day || dayNumber(day) < now || when.y && y < when.y) continue;
        return { day, left: dayNumber(day) - now, ...(when.y && y > when.y ? { nth: y - when.y } : {}) };
    }
    if (when.y > today.y) { const day = dayInYear(when, when.y); return day && { day, left: dayNumber(day) - now }; }
    return null;
}

const CN = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 「廿三」「十一」「二〇二六」这样的数；认不出为 NaN。 */
function numberOf(text) {
    if (/^\d+$/.test(text)) return Number(text);
    if (/^[〇零一二三四五六七八九]{2,4}$/.test(text)) return Number([...text].map(char => CN[char]).join(''));
    const match = /^(?:([二三])?十|(廿)|(卅))?([一二三四五六七八九])?$/.exec(text);
    if (!text || !match) return NaN;
    return (match[2] ? 20 : match[3] ? 30 : text.includes('十') ? (match[1] ? CN[match[1]] * 10 : 10) : 0) + (match[4] ? CN[match[4]] : 0);
}
const N = '[\\d〇零一二三四五六七八九十廿卅]+';
/**
 * 故事日期的原话 → { cal, y?, m, d }。认得「2026年3月4日」「2026-03-04」「三月四日」「农历六月廿三」「腊月初八」；
 * 只写了季节、第几天之类的认不出，为 null（不猜）。年号纪年不当公历年份。
 */
export function parseStoryDay(value) {
    const text = String(value || '').normalize('NFKC').replace(/\s+/g, ' ');
    let match = /(?:^|\D)(\d{3,4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text);
    const made = (cal, y, m, d, leap) => {
        const year = y >= 100 && y <= 9999 ? { y } : {};
        if (cal === 'lunar') return m >= 1 && m <= 12 && d >= 1 && d <= 30 ? { cal, ...year, m, d, ...(leap ? { leap: true } : {}) } : null;
        return isDay(year.y ?? 2000, m, d) ? { cal, ...year, m, d } : null;
    };
    if (match) return made('solar', Number(match[1]), Number(match[2]), Number(match[3]));
    match = new RegExp(`(?:(\\d{3,4}|[〇零一二三四五六七八九]{4}) ?年)?[^\\d〇零一二三四五六七八九十廿卅正冬腊闰]*(闰)?(正|冬|腊|${N}) ?月 ?(初)?(${N}) ?([日号])?`).exec(text);
    if (!match) return null;
    const m = { 正: 1, 冬: 11, 腊: 12 }[match[3]] ?? numberOf(match[3]), d = numberOf(match[5]);
    const lunar = /农历|阴历|旧历/.test(text) || match[2] || match[4] || /[正冬腊]/.test(match[3]) || /[廿卅]/.test(match[5]) || !match[6] && !/\d/.test(match[5]);
    return made(lunar ? 'lunar' : 'solar', match[1] ? numberOf(match[1]) : NaN, m, d, Boolean(match[2]));
}
/**
 * 故事里的「今天」→ { day, knows(record) }：day 是用来推算的公历日子；没写年份时借一个平年来数，那时只有同一种历法的日子数得准，
 * knows 为假的不推。认不出为 null。
 */
const BORROWED = 2003;   // 公历平年、农历没有闰月、腊月有三十
export function storyToday(value) {
    const at = typeof value === 'string' ? parseStoryDay(value) : value;
    if (!at) return null;
    if (at.cal === 'lunar') {
        const day = fromLunar({ y: at.y ?? BORROWED, m: at.m, d: at.d, leap: at.leap });
        return day && { day, knows: record => at.y ? true : record.when.cal === 'lunar' && !record.when.y };
    }
    return { day: { y: at.y ?? BORROWED, m: at.m, d: at.d }, knows: record => at.y ? true : ['solar', 'term'].includes(record.when.cal) && !record.when.y };
}
/** 此刻故事里是哪一天的原话：变量记录「世界｜日期」优先，没有就取最近一条切片里正在发生的那一场。 */
export function storyDateNow(document) {
    const plain = text => String(text || '').normalize('NFKC').replace(/\s+/g, '');
    const pinned = (document?.variables?.records || []).find(item => plain(item.entity) === '世界' && plain(item.key) === '日期')?.value;
    if (pinned) return pinned;
    const slices = (document?.entries || []).filter(entry => entry.kind === 'summary' && entry.status === 'active' && !entry.replacedBy && entry.source).sort((a, b) => b.source.end - a.source.end);
    for (const slice of slices) {
        const scene = (slice.scenes || []).filter(item => item.date && (!item.nature || ['present', 'unknown'].includes(item.nature))).at(-1);
        if (scene) return scene.date;
    }
    return '';
}
/** 年表里写明了日子、还没记进日子表也没略过的。 */
export function dayCandidates(document) {
    const used = new Set([...(document?.days?.records || []).map(item => item.event), ...(document?.days?.ignored || [])]);
    return (document?.heart?.events || []).flatMap(event => {
        const when = event.date && !used.has(event.id) ? parseStoryDay(event.date) : null;
        return when ? [{ event: event.id, floor: event.floor, title: event.title.slice(0, DAY_LIMITS.title), date: event.date, when }] : [];
    }).reverse();
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
/** 一个日子写成字：「3月4日」「农历六月廿三」「冬至」「5月第二个星期日」。 */
export function whenText(when) {
    if (when.cal === 'solar') return `${when.y ? `${when.y}年` : ''}${when.m}月${when.d}日`;
    if (when.cal === 'lunar') return `农历${when.y ? `${when.y}年` : ''}${lunarText(when)}`;
    if (when.cal === 'term') return when.name;
    return `${when.m}月${when.n === 5 ? '最后一个' : `第${'一二三四'[when.n - 1]}个`}星期${WEEK[when.w]}`;
}
const solar = (m, d) => ({ cal: 'solar', m, d }), lunar = (m, d) => ({ cal: 'lunar', m, d }), week = (m, n, w) => ({ cal: 'week', m, n, w });
/** 常见节日：添加时选一个就填好日期。 */
export const FESTIVALS = Object.freeze([['元旦', solar(1, 1)], ['春节', lunar(1, 1)], ['元宵', lunar(1, 15)], ['情人节', solar(2, 14)], ['清明', { cal: 'term', name: '清明' }], ['母亲节', week(5, 2, 0)], ['端午', lunar(5, 5)],
    ['父亲节', week(6, 3, 0)], ['七夕', lunar(7, 7)], ['中元', lunar(7, 15)], ['中秋', lunar(8, 15)], ['重阳', lunar(9, 9)], ['万圣夜', solar(10, 31)], ['感恩节', week(11, 4, 4)], ['冬至', { cal: 'term', name: '冬至' }],
    ['平安夜', solar(12, 24)], ['圣诞', solar(12, 25)], ['腊八', lunar(12, 8)], ['除夕', lunar(12, 30)], ['跨年夜', solar(12, 31)]]);
export { toLunar };
