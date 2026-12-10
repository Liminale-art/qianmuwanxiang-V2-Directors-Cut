// 伴读的印记：读着读着自然达成的几件事，只有文字（用户 2026-11-30：不做图标收集、不分档，专注读书与交流本身）。
// 达成时提示一句，月历那天标一笔。判断只看阅读记录里已有的数字，不另记什么。
import { dayKey, zoneShift } from '../usage/qianmu-usage-tracker.js?v=1.59.680';

const HOUR = 3600000;
export const READER_MARKS = Object.freeze([
    { id: 'kaijuan', name: '开卷', text: '读满十分钟', test: s => s.allMs >= 10 * 60000 },
    { id: 'zhongjuan', name: '终卷', text: '读完第一本书', test: s => s.finished >= 1 },
    { id: 'shijuan', name: '十卷', text: '读完十本书', test: s => s.finished >= 10 },
    { id: 'qiri', name: '七日', text: '连着七天都读了书', test: s => s.streak >= 7 },
    { id: 'yuedu', name: '月读', text: '连着三十天都读了书', test: s => s.streak >= 30 },
    { id: 'yedu', name: '夜读', text: '零点到四点之间还在读', test: s => s.reading && s.hour >= 0 && s.hour < 4 },
    { id: 'changdu', name: '长读', text: '一天读满三小时', test: s => s.dayMs >= 3 * HOUR },
    { id: 'wanyan', name: '万言', text: '一天读满五万字', test: s => s.dayChars >= 50000 },
    { id: 'duitan', name: '对谈', text: '和一位书友聊满一百句', test: s => s.maxSaid >= 100 },
    { id: 'tongdu', name: '同读', text: '和书友一起读完一本书', test: s => s.doneWithPal },
]);
export const markOf = id => READER_MARKS.find(mark => mark.id === id) || null;

/** 连着读了几天：从今天（今天没读就从昨天）往回数，每天都有时长才算。 */
export function streakOf(days, today) {
    const has = key => Number(days?.[key]) > 0;
    let at = new Date(`${today}T12:00:00`), count = 0;
    if (!has(today)) at.setDate(at.getDate() - 1);
    while (has(dayKey(at.getTime()))) { count++; at.setDate(at.getDate() - 1); }
    return count;
}

/** 此刻的几个数（给印记判断）。log：normalizeReaderLog 之后的阅读记录；reading：这一下是不是正在读（夜读只在读着的时候算）。 */
export function markState(log, { at = Date.now(), reading = false } = {}) {
    const wall = at + zoneShift(at, log?.time?.zone), today = dayKey(wall), books = Object.values(log?.books || {});
    return {
        allMs: Object.values(log?.time?.days || {}).reduce((sum, ms) => sum + (Number(ms) || 0), 0),
        finished: books.filter(book => book.done).length,
        streak: streakOf(log?.time?.days, today),
        hour: new Date(wall).getHours(), reading,
        dayMs: Number(log?.time?.days?.[today]) || 0,
        dayChars: Number(log?.days?.[today]) || 0,
        maxSaid: Math.max(0, ...Object.values(log?.pals || {}).map(pal => Number(pal.said) || 0)),
        doneWithPal: books.some(book => book.done && book.pals?.length),
        today,
    };
}

/** 这一刻新达成的印记（已有的不再算）。返回 [{ id, name, text, at, day }]，调用方存进 log.marks 并提示。 */
export function newMarks(log, options = {}) {
    const state = markState(log, options), have = log?.marks || {}, at = options.at ?? Date.now();
    return READER_MARKS.filter(mark => !have[mark.id] && mark.test(state)).map(mark => ({ id: mark.id, name: mark.name, text: mark.text, at, day: state.today }));
}
