// 伴读的印记：读着读着自然达成的几件事，只有文字（用户 2026-11-30：不做图标收集、不分档，专注读书与交流本身）。
// 达成时提示一句，月历那天标一笔。判断只看阅读记录里已有的数字，不另记什么。
import { dayKey, zoneShift } from '../usage/qianmu-usage-tracker.js?v=1.59.725';

const HOUR = 3600000, DAY = 24 * HOUR;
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
    // 2026-12-23（用户）：再添一些，里程碑之外也收有趣的、没头没脑的。
    { id: 'baishi', name: '百时', text: '累计读满一百小时', test: s => s.allMs >= 100 * HOUR },
    { id: 'baiwan', name: '百万', text: '累计读过一百万字', test: s => s.allChars >= 1000000 },
    { id: 'yiqi', name: '一气', text: '一天之内读完一本两万字以上的书', test: s => s.books.some(book => book.done && book.first && book.chars >= 20000 && book.done - book.first < DAY) },
    { id: 'yaji', name: '雅集', text: '和五位书友一起读过书', test: s => s.palMs.length >= 5 },
    { id: 'qianyan', name: '千言', text: '和一位书友聊满一千句', test: s => s.maxSaid >= 1000 },
    { id: 'buyu', name: '不语', text: '和书友共读三小时，一句话没说', test: s => s.palMs.some(pal => pal.ms >= 3 * HOUR && !pal.said) },
    { id: 'chongfeng', name: '重逢', text: '读完一个月后，又翻开同一本', test: s => s.books.some(book => book.done && book.last - book.done >= 30 * DAY) },
    { id: 'jiubie', name: '久别', text: '隔了三十天，还是回来读书了', test: s => s.gapDays >= 30 },
    { id: 'chendu', name: '晨读', text: '五点到七点之间就在读', test: s => s.reading && s.hour >= 5 && s.hour < 7 },
    { id: 'wumeng', name: '午梦', text: '该午睡的时候在读书', test: s => s.reading && s.hour === 13 },
    { id: 'moyu', name: '摸鱼', text: '工作日下午三点，正在读书', test: s => s.reading && s.weekday >= 1 && s.weekday <= 5 && s.hour === 15 },
    { id: 'duishi', name: '对时', text: '十一点十一分，恰好在读', test: s => s.reading && s.hour % 12 === 11 && s.minute === 11 },
    { id: 'qingting', name: '蜻蜓', text: '一天点了五本书的水', test: s => s.dayBooks >= 5 },
    { id: 'duoqing', name: '多情', text: '十本书开了头，一本没读完', test: s => !s.finished && s.books.filter(book => book.ms >= 60000).length >= 10 },
    { id: 'sanfen', name: '三分', text: '一本书读了三分钟，一个月没再碰', test: s => s.books.some(book => !book.done && book.ms >= 3 * 60000 && book.ms < 4 * 60000 && s.at - book.last >= 30 * DAY) },
    { id: 'yuanri', name: '元日', text: '新年第一天就在读书', test: s => s.reading && s.date === '01-01' },
    { id: 'shousui', name: '守岁', text: '一年的最后一天还在读', test: s => s.reading && s.date === '12-31' },
    { id: 'runri', name: '闰日', text: '四年一遇的一天，拿来读书', test: s => s.reading && s.date === '02-29' },
    { id: 'yuanzhou', name: '圆周', text: '三月十四日，读得无穷无尽', test: s => s.reading && s.date === '03-14' },
    { id: 'buqi', name: '不欺', text: '愚人节说在读书，是真的', test: s => s.reading && s.date === '04-01' },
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

/** 上一个读过的日子到今天隔了几天；今天还没读或没有更早的记录时是 0。 */
function gapOf(days, today) {
    if (!(Number(days?.[today]) > 0)) return 0;
    const before = Object.keys(days).filter(key => key < today && Number(days[key]) > 0).sort().pop();
    return before ? Math.round((new Date(`${today}T12:00:00`) - new Date(`${before}T12:00:00`)) / DAY) : 0;
}
const sum = values => Object.values(values || {}).reduce((total, n) => total + (Number(n) || 0), 0);

/** 此刻的几个数（给印记判断）。log：normalizeReaderLog 之后的阅读记录；reading：这一下是不是正在读（看钟点、看日子的只在读着的时候算）。 */
export function markState(log, { at = Date.now(), reading = false } = {}) {
    const wall = at + zoneShift(at, log?.time?.zone), today = dayKey(wall), clock = new Date(wall), books = Object.values(log?.books || {});
    const said = Object.values(log?.pals || {}).map(pal => Number(pal.said) || 0);
    return {
        at, today, reading, books, date: today.slice(5), hour: clock.getHours(), minute: clock.getMinutes(), weekday: clock.getDay(),
        allMs: sum(log?.time?.days), allChars: sum(log?.days),
        finished: books.filter(book => book.done).length,
        streak: streakOf(log?.time?.days, today), gapDays: gapOf(log?.time?.days, today),
        dayMs: Number(log?.time?.days?.[today]) || 0,
        dayChars: Number(log?.days?.[today]) || 0,
        dayBooks: Object.values(log?.daily?.[today] || {}).filter(pair => pair[0] >= 60000).length,
        maxSaid: said.reduce((most, n) => Math.max(most, n), 0),
        palMs: Object.entries(log?.time?.chars || {}).filter(([, pal]) => Number(pal?.ms) >= 60000).map(([key, pal]) => ({ ms: pal.ms, said: Number(log?.pals?.[key]?.said) || 0 })),
        doneWithPal: books.some(book => book.done && book.pals?.length),
    };
}

/** 这一刻新达成的印记（已有的不再算）。返回 [{ id, name, text, at, day }]，调用方存进 log.marks 并提示。 */
export function newMarks(log, options = {}) {
    const state = markState(log, options), have = log?.marks || {}, at = options.at ?? Date.now();
    return READER_MARKS.filter(mark => !have[mark.id] && mark.test(state)).map(mark => ({ id: mark.id, name: mark.name, text: mark.text, at, day: state.today }));
}
