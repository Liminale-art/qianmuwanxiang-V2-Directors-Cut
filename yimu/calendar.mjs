// 历法：公历 ↔ 农历、二十四节气。程序里不带对照表：用到哪一年，由服务端向香港天文台取那一年的公历与农历对照表（按北京时间）并存下，
// 前端拿到后用 learnYears 记住。没取到的年份一律推不出，不猜；也不用浏览器的 Intl——它的农历是天文近似，个别年份差一天。
export const YEAR_FIRST = 1901, YEAR_LAST = 2100, CALENDAR_BATCH = 6;
export const TERMS = Object.freeze(['小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至']);
const DAY = 864e5, serial = (y, m, d) => Date.UTC(y, m - 1, d) / DAY;
const dateOf = n => { const at = new Date(n * DAY); return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() }; };
/** 公历日子 → 连续的天数，两个相减就是差几天。 */
export const dayNumber = ({ y, m, d }) => serial(y, m, d);
export const dayFromNumber = dateOf;
export const monthDays = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isDay = (y, m, d) => Number.isInteger(y) && m >= 1 && m <= 12 && Number.isInteger(m) && Number.isInteger(d) && d >= 1 && d <= monthDays(y, m);
export const weekday = day => new Date(dayNumber(day) * DAY).getUTCDay();

/* ── 一年的对照表：{ starts: [[月, 是否闰, 离元旦几天]], terms: [二十四个节气各在当月几号] } ── */
export const inRange = y => Number.isInteger(y) && y >= YEAR_FIRST && y <= YEAR_LAST;
export const tableUrl = y => `https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T${y}c.txt`;
const NAMES = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const TRADITIONAL = { 驚蟄: '惊蛰', 穀雨: '谷雨', 小滿: '小满', 芒種: '芒种', 處暑: '处暑' };
/** 核对一年的对照表，不合历法的不收。 */
export function validateYear(y, value) {
    const { starts, terms } = value || {}, bad = () => { throw new Error(`${y} 年的历法数据无效`); };
    if (!inRange(y) || !Array.isArray(starts) || !Array.isArray(terms) || starts.length < 12 || starts.length > 13 || terms.length !== 24) bad();
    starts.forEach((item, k) => {
        if (!Array.isArray(item) || item.length !== 3 || !item.every(Number.isInteger) || item[0] < 1 || item[0] > 12 || ![0, 1].includes(item[1]) || item[2] < 0 || item[2] > 365) bad();
        const prior = starts[k - 1];
        if (!prior ? item[2] > 29 : ![29, 30].includes(item[2] - prior[2]) || (item[1] ? item[0] !== prior[0] || prior[1] : item[0] !== prior[0] % 12 + 1)) bad();
    });
    if (!starts.some(item => item[0] === 1 && !item[1])) bad();
    terms.forEach((d, k) => { if (!Number.isInteger(d) || (k % 2 ? d < 17 || d > 25 : d < 2 || d > 10)) bad(); });
    return { starts: starts.map(item => [...item]), terms: [...terms] };
}
/** 天文台的年表文本 → 一年的对照表；缺一天或认不出都报错。 */
export function parseYearTable(y, text) {
    const starts = [], terms = [], first = serial(y, 1, 1); let count = 0;
    for (const line of String(text).split(/\r?\n/)) {
        const row = /^\s*(\d{4})年(\d{1,2})月(\d{1,2})日\s+(\S+)\s+\S+\s*(\S*)/.exec(line);
        if (!row) continue;
        const month = Number(row[2]), d = Number(row[3]), leap = /^[閏闰]/.test(row[4]), k = NAMES.indexOf(leap ? row[4].slice(1) : row[4]);
        if (Number(row[1]) !== y || serial(y, month, d) !== first + count) throw new Error(`${y} 年的历法数据不完整`);
        if (k >= 0) starts.push([k + 1, leap ? 1 : 0, count]);
        if (row[5]) { if ((TRADITIONAL[row[5]] || row[5]) !== TERMS[terms.length] || month !== (terms.length >> 1) + 1) throw new Error(`${y} 年的节气数据无效`); terms.push(d); }
        count++;
    }
    if (first + count !== serial(y + 1, 1, 1)) throw new Error(`${y} 年的历法数据不完整`);
    return validateYear(y, { starts, terms });
}

const known = new Map(), wanted = new Set();
/** 记住取来的年份：{ 2026: 一年的对照表, … }。 */
export function learnYears(years) {
    for (const [key, value] of Object.entries(years || {})) { const y = Number(key); known.set(y, validateYear(y, value)); wanted.delete(y); }
}
export function forgetYears() { known.clear(); wanted.clear(); }
/** 推算时用到、手上还没有的年份。 */
export const wantedYears = () => [...wanted].sort((a, b) => a - b);
const has = (...years) => { const missing = years.filter(y => !known.has(y)); for (const y of missing) wanted.add(y); return !missing.length; };
// 公历这一年里开始的各个农历月；正月之前的冬月、腊月属于上一个农历年
function monthsIn(y) {
    const { starts } = known.get(y), turn = starts.findIndex(item => item[0] === 1), first = serial(y, 1, 1);
    return starts.map(([m, leap, at], k) => ({ y: k < turn ? y - 1 : y, m, leap: leap === 1, start: first + at }));
}
/** 公历 → 农历 { y, m, d, leap }；手上没有这一年时为 null，也不去要（只是顺带显示）。 */
export function toLunar(day) {
    if (!known.has(day.y)) return null;
    const n = dayNumber(day), month = [...(known.has(day.y - 1) ? monthsIn(day.y - 1) : []), ...monthsIn(day.y)].findLast(item => item.start <= n);
    return month ? { y: month.y, m: month.m, d: n - month.start + 1, leap: month.leap } : null;
}
/** 农历 → 公历。这一年没有这个闰月就按平月，这个月没有三十就按廿九（除夕写十二月三十即可）；表外为 null，还没取到为 undefined。 */
export function fromLunar({ y, m, d, leap = false }) {
    if (!inRange(y) || !inRange(y + 1)) return null;
    if (!has(y, y + 1)) return undefined;
    const months = [...monthsIn(y), ...monthsIn(y + 1)], find = want => months.findIndex(item => item.y === y && item.m === m && item.leap === want);
    const at = leap && find(true) >= 0 ? find(true) : find(false);
    return dateOf(months[at].start + Math.min(d, months[at + 1].start - months[at].start) - 1);
}
/** 某年某个节气是哪一天；表外为 null，还没取到为 undefined。 */
export function termDay(y, name) {
    const k = TERMS.indexOf(name);
    if (k < 0 || !inRange(y)) return null;
    return has(y) ? { y, m: (k >> 1) + 1, d: known.get(y).terms[k] } : undefined;
}
const MONTH = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'], DIGIT = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
/** 「闰六月初三」。 */
export const lunarText = ({ m, d, leap }) => `${leap ? '闰' : ''}${MONTH[m - 1]}月${d <= 10 ? `初${DIGIT[d - 1]}` : d < 20 ? `十${DIGIT[d - 11]}` : d === 20 ? '二十' : d < 30 ? `廿${DIGIT[d - 21]}` : '三十'}`;
/** 此刻在某个时区是哪一天；时区认不出时按系统的。 */
export function todayIn(zone = '', now = Date.now()) {
    let parts;
    try { parts = new Intl.DateTimeFormat('en-US', { timeZone: zone || undefined, year: 'numeric', month: 'numeric', day: 'numeric', calendar: 'gregory', numberingSystem: 'latn' }).formatToParts(now); }
    catch { return todayIn('', now); }
    const of = type => Number(parts.find(part => part.type === type).value);
    return { y: of('year'), m: of('month'), d: of('day') };
}
