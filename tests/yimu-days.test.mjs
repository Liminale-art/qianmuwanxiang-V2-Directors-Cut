// 日子表：历法（农历、节气）、推算还有几天、故事日期的认法、存取规则、续接与合并、账户那一份、状态页的分组。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDocument, applyOperation, validateDocument } from '../yimu/contract.mjs';
import { TERMS, toLunar, fromLunar, termDay, todayIn, lunarText, dayNumber, learnYears, forgetYears, wantedYears, parseYearTable, validateYear } from '../yimu/calendar.mjs';
import { applyDaybookOperation, carryDays, createDaybook, dayCandidates, mergeDays, nextOccurrence, parseStoryDay, storyDateNow, storyToday, validateDays, whenText, FESTIVALS, DAY_LIMITS } from '../yimu/day-contract.mjs';
import { dayGroups, leftText } from '../yimu/day-view.mjs';
import { createYimuStore } from '../yimu/server-store.mjs';

const YEARS = JSON.parse(await fs.readFile(new URL('./fixtures/calendar-years.json', import.meta.url), 'utf8'));
learnYears(YEARS);
const binding = { avatar: 'Day.png', file: 'Day-chat', integrity: 'day_identity' };
const fresh = () => ({ ...createDocument(binding), enabled: true });
let seq = 0;
const apply = (doc, op) => applyOperation(doc, { id: `op_${++seq}`, at: 1000 + seq, ...op }).document;
const on = (y, m, d) => ({ y, m, d }), solar = (m, d, y) => ({ cal: 'solar', ...(y ? { y } : {}), m, d }), lunar = (m, d, more = {}) => ({ cal: 'lunar', m, d, ...more });
const birthday = (when, more = {}) => ({ kind: 'birthday', title: '生日', when, ...more });

// 照年表的样子写回文本：正月初一那天写月名，其余写日子，节气写在行末
const DIGITS = '一二三四五六七八九十', dayName = d => d <= 10 ? `初${DIGITS[d - 1]}` : d < 20 ? `十${DIGITS[d - 11]}` : d === 20 ? '二十' : d < 30 ? `廿${DIGITS[d - 21]}` : '三十';
const monthName = m => `${['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'][m - 1]}月`;
function tableText(y) {
    const { starts, terms } = YEARS[y], rows = [`${y}年公曆與農曆日期對照表`, '', '公曆日期              農曆日期    星期        節氣'];
    for (let n = 0, first = Date.UTC(y, 0, 1), end = (Date.UTC(y + 1, 0, 1) - first) / 864e5; n < end; n++) {
        const at = new Date(first + n * 864e5), m = at.getUTCMonth(), d = at.getUTCDate(), month = starts.findLast(item => item[2] <= n), k = [m * 2, m * 2 + 1].find(k => terms[k] === d);
        rows.push(`${y}年${m + 1}月${d}日          ${!month ? '十三' : month[2] === n ? `${month[1] ? '閏' : ''}${monthName(month[0])}` : dayName(n - month[2] + 1)}        星期一      ${k === undefined ? '' : { 惊蛰: '驚蟄', 谷雨: '穀雨', 小满: '小滿', 芒种: '芒種', 处暑: '處暑' }[TERMS[k]] || TERMS[k]}`);
    }
    return `\ufeff${rows.join('\r\n')}\r\n`;
}

test('历法：春节、闰月、节气与公布的对照表一致；来回换算不变；表外不猜', () => {
    for (const [y, m, d] of [[2024, 2, 10], [2025, 1, 29], [2026, 2, 17], [2027, 2, 6], [2033, 1, 31], [2034, 2, 19]]) assert.deepEqual(fromLunar({ y, m: 1, d: 1 }), on(y, m, d), `${y} 年春节`);
    assert.deepEqual(toLunar(on(2025, 7, 25)), { y: 2025, m: 6, d: 1, leap: true }); assert.deepEqual(toLunar(on(2033, 12, 22)), { y: 2033, m: 11, d: 1, leap: true });
    assert.deepEqual([termDay(2026, '清明'), termDay(2026, '冬至'), termDay(2027, '立春')], [on(2026, 4, 5), on(2026, 12, 22), on(2027, 2, 4)]);
    for (let n = dayNumber(on(2024, 1, 1)), end = dayNumber(on(2028, 12, 31)); n <= end; n++) { const at = new Date(n * 864e5), day = on(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()); assert.deepEqual(fromLunar(toLunar(day)), day); }
    assert.equal(fromLunar({ y: 2200, m: 1, d: 1 }), null); assert.equal(termDay(1900, '冬至'), null);
    assert.equal(lunarText({ m: 6, d: 23, leap: true }), '闰六月廿三');
});

test('历法没取到时不推也不猜，只记下要哪几年；公历的日子不受影响，也不去取', t => {
    forgetYears(); t.after(() => learnYears(YEARS));
    assert.equal(nextOccurrence(birthday(solar(3, 4)), on(2026, 12, 25)).left, 69); assert.equal(toLunar(on(2026, 12, 25)), null); assert.deepEqual(wantedYears(), []);
    assert.equal(nextOccurrence(birthday(lunar(8, 15)), on(2026, 12, 25)), null); assert.deepEqual(wantedYears(), [2025, 2026, 2027, 2028]);
    learnYears({ 2025: YEARS[2025], 2026: YEARS[2026], 2028: YEARS[2028] });
    assert.equal(nextOccurrence(birthday(lunar(8, 15)), on(2026, 12, 25)), null, '缺一年时不跳到后一年'); assert.deepEqual(wantedYears(), [2027]);
    learnYears({ 2027: YEARS[2027] }); assert.deepEqual(nextOccurrence(birthday(lunar(8, 15)), on(2026, 12, 25)).day, on(2027, 9, 15)); assert.deepEqual(wantedYears(), []);
});

test('年表文本：繁体节气与闰月都认；缺一天、节气不对、不合历法的不收', () => {
    for (const y of [2025, 2026, 2033]) assert.deepEqual(parseYearTable(y, tableText(y)), YEARS[y]);
    assert.throws(() => parseYearTable(2026, tableText(2026).replace(/2026年5月9日[^\n]*\n/, '')), /不完整/); assert.throws(() => parseYearTable(2026, tableText(2025)), /不完整/);
    assert.throws(() => parseYearTable(2026, tableText(2026).replace('驚蟄', '春分')), /节气/); assert.throws(() => parseYearTable(2026, '<html></html>'), /不完整/);
    assert.throws(() => validateYear(2026, { ...YEARS[2026], terms: YEARS[2026].terms.slice(1) }), /无效/); assert.throws(() => learnYears({ 1800: YEARS[2026] }), /无效/);
});

test('今天按时区算：同一刻两地可以差一天；认不出的时区退回系统', () => {
    const now = Date.UTC(2026, 11, 25, 20);
    assert.deepEqual([todayIn('Asia/Shanghai', now), todayIn('America/New_York', now)], [on(2026, 12, 26), on(2026, 12, 25)]);
    assert.deepEqual(todayIn('不存在/哪里', now), todayIn('', now));
});

test('还有几天：跨年、当天、第几年、二月廿九、农历、没有三十的腊月、节气、第几个星期几', () => {
    const left = (record, today) => { const next = nextOccurrence(record, today); return [next.left, next.nth]; };
    assert.deepEqual(left(birthday(solar(3, 4)), on(2026, 12, 25)), [69, undefined]); assert.deepEqual(left(birthday(solar(12, 25)), on(2026, 12, 25)), [0, undefined]);
    assert.deepEqual(left(birthday(solar(12, 31, 2020)), on(2026, 12, 25)), [6, 6]); assert.deepEqual(left(birthday(solar(1, 1, 2030)), on(2026, 12, 25)), [1103, undefined], '还没到头一年');
    assert.deepEqual(nextOccurrence(birthday(solar(2, 29)), on(2027, 2, 1)).day, on(2027, 2, 28)); assert.deepEqual(nextOccurrence(birthday(solar(2, 29)), on(2028, 2, 1)).day, on(2028, 2, 29));
    assert.deepEqual(nextOccurrence(birthday(lunar(12, 30)), on(2027, 1, 20)).day, on(2027, 2, 5), '这年腊月只有廿九');
    assert.deepEqual(nextOccurrence(birthday(lunar(6, 3, { leap: true })), on(2025, 7, 1)).day, on(2025, 7, 27)); assert.deepEqual(nextOccurrence(birthday(lunar(6, 3, { leap: true })), on(2026, 7, 1)).day, on(2026, 7, 16), '没有闰月的年份按平月');
    const day = name => nextOccurrence({ kind: 'festival', when: FESTIVALS.find(([key]) => key === name)[1] }, on(2026, 5, 1)).day;
    assert.deepEqual([day('母亲节'), day('端午'), day('感恩节'), day('冬至'), day('除夕')], [on(2026, 5, 10), on(2026, 6, 19), on(2026, 11, 26), on(2026, 12, 22), on(2027, 2, 5)]);
    assert.equal(nextOccurrence({ kind: 'custom', when: solar(5, 1, 2026), once: true }, on(2026, 5, 3)).left, -2);
});

test('周期：正在其中说第几天，之后说离下一次几天，起点还没到就等起点', () => {
    const record = { kind: 'period', when: solar(12, 1, 2026), cycle: 28, length: 5 };
    const at = d => { const next = nextOccurrence(record, d); return [next.active, next.dayNo, next.left]; };
    assert.deepEqual([at(on(2026, 12, 1)), at(on(2026, 12, 5)), at(on(2026, 12, 6)), at(on(2026, 12, 29)), at(on(2026, 11, 20))], [[true, 1, 0], [true, 5, 0], [false, undefined, 23], [true, 1, 0], [false, undefined, 11]]);
    assert.deepEqual([leftText(nextOccurrence(record, on(2026, 12, 3))), leftText({ left: 0 }), leftText({ left: 9 }), leftText({ left: -1 }), leftText(null)], ['第 3 天', '今天', '还有 9 天', '已过', '']);
});

test('故事日期：公历农历都认；季节、第几天、几个月后不猜；年号不当公历年份；没写年份只推同一种历法的', () => {
    const cases = { '2026-03-04 傍晚': solar(3, 4, 2026), '三月四日': solar(3, 4), '二〇二六年十二月二十五日': solar(12, 25, 2026), '景元12年4月5日': solar(4, 5), '永和三年三月初四': lunar(3, 4), '腊月初八 夜': lunar(12, 8), '闰六月初三': lunar(6, 3, { leap: true }) };
    for (const [said, want] of Object.entries(cases)) assert.deepEqual(parseStoryDay(said), want, said);
    for (const said of ['', null, '初夏', '第三天', '五个月后', '十二月', '2月30日']) assert.equal(parseStoryDay(said), null, String(said));
    const at = storyToday('三月四日');
    assert.equal(at.knows({ when: solar(3, 9) }), true); assert.equal(at.knows({ when: lunar(3, 9) }), false); assert.equal(at.knows({ when: solar(3, 9, 2020) }), false);
    assert.equal(nextOccurrence({ kind: 'birthday', when: solar(3, 9) }, at.day).left, 5); assert.equal(storyToday('初夏'), null);
    assert.equal(nextOccurrence({ kind: 'festival', when: lunar(12, 30) }, storyToday('腊月廿八').day).left, 2);
});

test('记、改、删、略过：校验严格，年表认下的只记一次，删掉或略过后不再作候选', () => {
    let doc = apply(fresh(), { type: 'daySet', item: { ...birthday(solar(3, 4), { who: ' 林夏 ' }) } });
    assert.deepEqual([doc.days.records[0].title, doc.days.records[0].who], ['生日', '林夏']);
    doc.heart = { impressions: [], thoughts: [], events: [{ id: 'e1', title: '初遇', text: '桥边', floor: 3, at: 1, date: '2026年3月4日' }, { id: 'e2', title: '同行', text: '山路', floor: 9, at: 2, date: '初夏' }, { id: 'e3', title: '表白', text: '灯下', floor: 12, at: 3, date: '腊月初八' }], eventFloor: 12, thoughtFloor: 0 };
    doc = validateDocument(doc);
    assert.deepEqual(dayCandidates(doc).map(item => [item.event, item.when.cal]), [['e3', 'lunar'], ['e1', 'solar']]);
    const adopt = { kind: 'anniversary', title: '初遇', when: solar(3, 4, 2026), event: 'e1', floor: 3 };
    doc = apply(doc, { type: 'daySet', item: adopt }); doc = apply(doc, { type: 'dayIgnore', event: 'e3' });
    assert.deepEqual(dayCandidates(doc), []); assert.throws(() => apply(doc, { type: 'daySet', item: adopt }), /已经记过/);
    const id = doc.days.records[1].id;
    doc = apply(doc, { type: 'daySet', itemId: id, item: { ...adopt, title: '桥边初遇', event: 'x', floor: 99 } });
    assert.deepEqual([doc.days.records[1].id, doc.days.records[1].title, doc.days.records[1].event, doc.days.records[1].floor], [id, '桥边初遇', 'e1', 3], '来处不随修改变');
    doc = apply(doc, { type: 'dayRemove', itemId: id }); assert.deepEqual(doc.days.ignored, ['e3', 'e1']); assert.deepEqual(dayCandidates(doc), []);
    assert.throws(() => apply(doc, { type: 'dayRemove', itemId: id }), /不在了/);
    for (const item of [birthday(solar(2, 30)), birthday({ cal: 'solar', m: 1.5, d: 1 }), birthday({ cal: 'term', name: '春天' }), birthday(solar(1, 1), { title: ' ' }), birthday(solar(1, 1), { once: true }), { kind: 'period', title: 'x', when: solar(1, 1), cycle: 28, length: 5 }, { kind: 'period', title: 'x', when: solar(1, 1, 2026), cycle: 5, length: 5 }, { ...birthday(solar(1, 1)), kind: 'x' }]) assert.throws(() => apply(fresh(), { type: 'daySet', item }), /无效|写明/);
    assert.throws(() => validateDays({ records: Array.from({ length: DAY_LIMITS.records + 1 }, (_, i) => ({ id: `d${i}`, at: 1, ...birthday(solar(1, 1)) })) }), /太多/);
});

test('清空记忆：留自定义切片时日子表也留下，全清时一并清掉', () => {
    const doc = apply(fresh(), { type: 'daySet', item: birthday(solar(3, 4)) }), purge = keepManual => apply(doc, { type: 'purge', scope: 'all', keepManual, expectedRevision: doc.revision });
    assert.equal(purge(true).days.records.length, 1); assert.equal(purge(false).days, undefined);
});

test('续接只带续接点之前认下的，自己写的都带；合并只补没有的', () => {
    const days = { records: [{ id: 'a', at: 1, ...birthday(solar(3, 4)) }, { id: 'b', at: 1, kind: 'anniversary', title: '初遇', when: solar(5, 1), event: 'e1', floor: 30 }] };
    assert.deepEqual(carryDays(days, 10).records.map(item => item.id), ['a']); assert.equal(carryDays(days, 30).records.length, 2); assert.equal(carryDays(undefined, 5), undefined);
    const merged = mergeDays({ records: [days.records[0]] }, { records: [{ ...days.records[0], id: 'same' }, days.records[1]], ignored: ['e9'] });
    assert.deepEqual([merged.records.map(item => item.id), merged.ignored], [['a', 'b'], ['e9']]);
});

test('账户那一份：时区与现实的日子，同一操作只算一次；没打开聊天也能存，另一台设备读得到，不混进聊天文件列表', async t => {
    let book = applyDaybookOperation(createDaybook(), { id: 'z1', type: 'dayZone', zone: 'Asia/Shanghai' }).daybook;
    assert.equal(applyDaybookOperation(book, { id: 'z1', type: 'dayZone', zone: 'Asia/Shanghai' }).outcome, 'duplicate'); assert.throws(() => applyDaybookOperation(book, { id: 'z1', type: 'dayZone', zone: '' }), /不同内容/);
    assert.throws(() => applyDaybookOperation(book, { id: 'z2', type: 'dayZone', zone: '不存在/哪里' }), /时区/);
    const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'yimu-days-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const account = path.join(root, 'data', 'alpha'), chats = path.join(account, 'chats'); await fs.mkdir(chats, { recursive: true });
    const request = { user: { profile: { handle: 'alpha' }, directories: { root: account, chats } } }, store = createYimuStore({ hostCwd: root });
    assert.deepEqual((await store.days(request)).daybook, createDaybook());
    const operation = { id: 'd1', type: 'daySet', at: 5, item: birthday(lunar(8, 15), { who: '我' }) };
    await store.days(request, operation); assert.equal((await store.days(request, operation)).outcome, 'duplicate');
    const read = (await createYimuStore({ hostCwd: root }).days(request)).daybook;
    assert.deepEqual([read.revision, read.days.records.length, read.days.records[0].who], [1, 1, '我']);
    assert.deepEqual((await store.manageList(request)).items, []);
});

test('日子页：故事里按变量记录钉住的日期排，现实里按时区的今天排，两边不相通；故事日期认不出时不推', () => {
    let doc = apply(fresh(), { type: 'daySet', item: birthday(solar(3, 9)) }); doc = apply(doc, { type: 'daySet', item: { kind: 'festival', title: '元宵', when: lunar(1, 15) } }); doc = apply(doc, { type: 'daySet', item: { kind: 'custom', title: '考试', when: solar(3, 5) } });
    const book = { zone: 'Asia/Shanghai', days: { records: [{ id: 'r', at: 1, ...birthday(solar(12, 26)) }] } }, now = Date.UTC(2026, 11, 25, 20);
    const pinned = apply(doc, { type: 'varEdit', entity: '世界', key: '日期', value: '三月四日 夜', floor: 2 });
    const groups = dayGroups({ document: pinned, daybook: book }, '', now);
    assert.equal(storyDateNow(pinned), '三月四日 夜');
    assert.deepEqual(groups.story.items.map(item => [item.title, item.next?.left ?? null]), [['考试', 1], ['生日', 5], ['元宵', null]]);
    assert.deepEqual([groups.real.today, groups.real.items[0].next.left], ['12月26日 冬月十八', 0]);
    assert.deepEqual(dayGroups({ document: doc }, '', now).story.items.map(item => item.next), [null, null, null]); assert.equal(dayGroups({ document: pinned }, '考', now).story.items.length, 1);
    assert.deepEqual([whenText(lunar(6, 23)), whenText({ cal: 'week', m: 5, n: 2, w: 0 }), whenText(solar(3, 4, 2026))], ['农历六月廿三', '5月第二个星期日', '2026年3月4日']);
});

test('服务端取历法：只取要的年份，取到就存下不再联网；取不到时说明白，已取到的照样留下', async t => {
    const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'yimu-calendar-test-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
    const account = path.join(root, 'data', 'alpha'), chats = path.join(account, 'chats'); await fs.mkdir(chats, { recursive: true });
    const request = { user: { profile: { handle: 'alpha' }, directories: { root: account, chats } } }, asked = []; let down = false;
    const fetcher = async url => { const y = Number(/T(\d{4})c/.exec(url)[1]); asked.push(y); return down || y === 2028 ? new Response('', { status: 503 }) : new Response(tableText(y)); };
    const store = createYimuStore({ hostCwd: root, fetcher });
    assert.deepEqual((await store.calendar(request, [2026, 2027])).years, { 2026: YEARS[2026], 2027: YEARS[2027] }); assert.deepEqual(asked.sort(), [2026, 2027]);
    await assert.rejects(store.calendar(request, [2025, 2028]), /没有取到/);
    down = true; asked.length = 0;
    assert.deepEqual(Object.keys((await createYimuStore({ hostCwd: root, fetcher }).calendar(request, [2025, 2026, 2027])).years), ['2025', '2026', '2027']); assert.deepEqual(asked, []);
    for (const years of [undefined, [], ['2026'], [1900], [2101], [2020, 2021, 2022, 2023, 2024, 2025, 2026]]) await assert.rejects(store.calendar(request, years), /年份无效/);
    assert.deepEqual((await store.manageList(request)).items, []);
});
