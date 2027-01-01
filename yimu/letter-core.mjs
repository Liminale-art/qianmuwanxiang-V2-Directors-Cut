// 来信的前端逻辑：哪些日子该写信、写信时交给模型的资料、信带回正文。写法全在「形迹亲历」的三条提示词里（用户 2026-12-25 定稿），
// 这里只给资料、落款日期与字数上限。数据规则在 letter-contract.mjs。
import { variableContinuity } from './variable-core.mjs';
import { letterKey } from './letter-contract.mjs';
import { dayFromNumber, dayNumber, lunarText, toLunar, todayIn } from './calendar.mjs';
import { nextOccurrence, storyDateNow, storyToday } from './day-contract.mjs';
import { letterPrompts } from './prompt-settings.mjs';
import { filterContextText } from './context-filter.mjs';

const KINDS = { birthday: '生日', festival: '节日', anniversary: '纪念日', period: '周期', custom: '' };
const RECENT_FLOORS = 6, OLD_LETTERS = 2, CARRY_FULL = 3;
const falls = (record, day) => { const next = nextOccurrence(record, day); return next && next.left === 0 && (!next.active || next.dayNo === 1) ? next : null; };
const about = (record, next) => ({ title: record.title, ...(KINDS[record.kind] ? { kind: KINDS[record.kind] } : {}), ...(record.who ? { who: record.who } : {}), ...(next.nth ? { nth: `第 ${next.nth} 年` } : {}), ...(record.note ? { note: record.note } : {}) });
/** 同一天的几个日子合成一封；其中有一个要寄出，这封就寄出。 */
function letterOn(realm, day, date, records) {
    const hits = records.map(record => ({ record, next: falls(record, day) })).filter(item => item.next);
    return hits.length ? { realm, key: letterKey(realm, day), date, days: hits.map(({ record, next }) => about(record, next)).slice(0, 10), unsent: hits.every(({ record }) => record.unsent === true) } : null;
}
export const wantsLetter = holder => (holder?.days?.records || []).filter(record => record.letter === true);

/** 故事时钟正停在要写信的那天：返回那一封，否则 null。 */
export function storyLetterDue(document) {
    const records = wantsLetter(document); if (!records.length) return null;
    const said = storyDateNow(document), at = storyToday(said);
    const due = at && letterOn('story', at.day, String(said).trim().slice(0, 80), records.filter(record => at.knows(record)));
    return due && !(document.letters?.done || []).includes(due.key) ? due : null;
}
/** 现实里今天该写的；开了补写再往前看几天（只补记下这个日子之后的）。早的在前。 */
export function realLettersDue(daybook, { catchup = 0, done = [], now = Date.now() } = {}) {
    const records = wantsLetter(daybook); if (!records.length) return [];
    const today = dayNumber(todayIn(daybook.zone, now)), have = new Set(done), result = [];
    for (let back = Math.min(30, Math.max(0, catchup)); back >= 0; back--) {
        const day = dayFromNumber(today - back), lunar = toLunar(day);
        const due = letterOn('real', day, `${day.y}年${day.m}月${day.d}日${lunar ? `（农历${lunarText(lunar)}）` : ''}`, records.filter(record => !back || dayNumber(todayIn(daybook.zone, record.at)) <= today - back));
        if (due && !have.has(due.key)) result.push(due);
    }
    return result;
}

const fill = (text, names) => String(text).replaceAll('{{char}}', names.char).replaceAll('{{user}}', names.user);
/** 这封信的提示词；对应的那条（或未寄之笺）被停用、清空时返回空串，就不写。 */
export function letterSystem(settings, due, names) {
    const prompts = letterPrompts(settings), main = prompts[due.realm];
    return main && (!due.unsent || prompts.unsent) ? fill([main, due.unsent ? prompts.unsent : ''].filter(Boolean).join('\n\n'), names) : '';
}
/** 写信用的记忆：阶段总结，加上还没并进阶段的切片，按先后排；失效的不用。 */
export function letterMemories(document, invalid = []) {
    const live = (document?.entries || []).filter(entry => entry.status === 'active' && !entry.replacedBy && ['summary', 'stage', 'manual'].includes(entry.kind) && !invalid.includes(entry.id));
    const staged = new Set(live.filter(entry => entry.kind === 'stage').flatMap(entry => (entry.source?.parents || []).map(parent => parent.id)));
    const order = new Map((document?.entryOrder || []).map((entryId, index) => [entryId, index]));
    return live.filter(entry => !staged.has(entry.id)).sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9)).map(entry => ({ title: entry.title || '', text: entry.text }));
}
/** 交给模型的资料。放不下时从最早的记忆开始减，直到 fits 说放得下。 */
export function letterRequest({ due, document, snapshot, settings, names, card = {}, invalid = [], fits = () => true }) {
    const memories = letterMemories(document, invalid), heart = document?.heart || {}, plain = value => String(value || '').trim();
    const mine = (document?.recollect?.fragments || []).filter(item => plain(item.who) === names.char).slice(-10).map(item => item.text);
    const state = (settings.variables ? document?.variables?.records || [] : []).filter(variableContinuity(document, snapshot.messages.length + 1)).map(item => ({ of: item.entity, item: item.key, now: item.value })).slice(0, 80);
    const recent = snapshot.messages.slice(-RECENT_FLOORS).map(message => ({ speaker: message.name || '', text: filterContextText(message.mes || '', settings.contextRules) })).filter(row => row.text.trim());
    // 隔界书简只在「写现实信时参考以往的现实来信」开着时交给以后的隔界书简；故事信件读不到它们，免得现实的事漏进故事。
    const old = (document?.letters?.items || []).filter(item => item.realm === 'story' ? !item.unsent && item.openedAt !== undefined : due.realm === 'real' && settings.letterMemory === true)
        .slice(-OLD_LETTERS).map(item => ({ date: item.date, text: item.text }));
    const section = (label, value) => (Array.isArray(value) ? value.length : value && Object.keys(value).length) ? `${label}：${JSON.stringify(value)}` : '';
    const build = kept => [
        section(`${names.char}的设定`, Object.fromEntries(Object.entries({ description: card.description, personality: card.personality, scenario: card.scenario }).filter(([, value]) => plain(value)))),
        section(`${names.user}的设定`, plain(card.persona) ? { persona: card.persona } : {}),
        section('两人的经过', kept), section('关系年表', (heart.events || []).slice(-30).map(item => ({ date: item.date || '', title: item.title, text: item.text }))),
        section(`${names.char}心里的看法`, [...(heart.impressions || []).slice(-10), ...(heart.thoughts || []).slice(-3)].map(item => ({ about: item.about, text: item.text }))),
        section(`${names.char}亲历的片段`, mine), section('眼下的状态', state), section('最近的正文', recent), section('此前的信', old),
        section('写信的缘由', due.days), `落款日期：${due.date}`, `全文不超过 ${settings.letterChars} 字。`,
    ].filter(Boolean).join('\n\n');
    let kept = memories, prompt = build(kept);
    while (kept.length && !fits(prompt)) { kept = kept.slice(Math.max(1, Math.ceil(kept.length / 5))); prompt = build(kept); }
    if (!fits(prompt)) throw new Error('写信要用的资料超过此连接的可用输入容量');
    return prompt;
}
/** 回复里只留信：去掉思考与代码围栏。超出字数上限的不截断，照原样收下。 */
export const letterText = response => String(response || '').replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, '').trim().replace(/^```[^\n]*\n([\s\S]*?)\n?```$/, '$1').trim();

/** USER 已经拆开的故事信件是故事里的事，每一轮带给正文：近三封带全文，再早的只带开头。隔界书简与未寄出的从不带。 */
export function letterInjection(document, names, total) {
    const read = (document?.letters?.items || []).filter(item => item.realm === 'story' && !item.unsent && item.openedAt !== undefined && item.openedFloor <= total);
    if (!read.length) return '';
    const body = read.slice(-20).map((item, index, list) => ({ date: item.date, text: index >= list.length - CARRY_FULL ? item.text : `${item.text.replace(/\s+/g, ' ').slice(0, 60)}…` }));
    return `<yimu_letters>\n以下是${names.char}写给${names.user}的信，${names.user}已经读过，是故事里发生过的事；只在自然的时候提到，不照着复述。\n${JSON.stringify(body)}\n</yimu_letters>`;
}
