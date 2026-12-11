// 角色记忆的前端逻辑：切片总结里顺带要亲历片段（总结模型读着这段原文，最适合拾）；生成前挑几条带给主模型。
// 挑法（用户 2026-11-30 采纳的六点）：
//   知情边界——只带此刻在场的人自己的片段（角色一直在场，别人要在最近几层里出现过）；
//   触景生情——最近几层正文碰到某条片段的感官细节，就带它，标「被勾起」，带过之后隔几层才再带；
//   情绪着色——与此人眼下心境（他最近一条片段的情绪）相同的优先；
//   褪色——久远的只带大意，强烈的褪得慢；后知后觉（原称「后来才明白」）——加注随片段一起带。
// 数据规则在 recollect-contract.mjs。
import { recollectOf, tracked, personKey, sameName, FEELS, FEELS_MAX, feelsOf, RECOLLECT_LIMITS, STEADY_BATCHES } from './recollect-contract.mjs';
import { recollectPrompt, composePrompt } from './prompt-settings.mjs';
import { filterContextText } from './context-filter.mjs';
import { asksToRemember } from './decay.mjs';

const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
/** 名字是角色或用户的简称时换成他们的正式名字（与名单、页面分组、知情边界用同一个名字）。 */
export const canonicalName = (name, names = {}) => sameName(name, names.char) ? String(names.char).trim() : sameName(name, names.user) ? String(names.user).trim() : name;
/** 补注要的是新明白的那件事本身；模型常在前面再写一遍「后来才明白」，存与显示时都去掉。 */
export const laterText = value => String(value || '').replace(/^\s*(?:后知后觉|后来才明白|后来才知道|后来明白|后来才懂|后来懂了)\s*[：:，,、—\-]*\s*/u, '').trim();
const fill = (text, names) => String(text).replaceAll('{{char}}', String(names?.char || '').trim()).replaceAll('{{user}}', String(names?.user || '').trim() || '用户');
const parseJson = response => { try { return JSON.parse(String(response || '').trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')); } catch { return null; } };
/**
 * 记忆的流动（用户 2026-12-11：像切片那样，不一直带，也不彻底沉掉）：按剧情走了多少层分鲜活、淡去、沉底，
 * 难忘程度 4、5 的褪得慢一倍；被带过一次就回暖，从那一层重新算。淡去与沉底的只带大意。
 */
export const FADE_FLOORS = 120;
export const SINK_FLOORS = 360;
export const WARM_FLOORS = 80;
/** 带过之后这么多层内不再带（设置「冷却间隔层」，默认 6，0＝不冷却）；正文在问「还记得吗」时不受冷却。 */
export const RECALL_COOLDOWN = 6;
export const cooldownOf = settings => Number.isSafeInteger(settings?.recollectCooldown) && settings.recollectCooldown >= 0 ? settings.recollectCooldown : RECALL_COOLDOWN;
const OLD_FOR_LATER = 20;

/** 这一批要给谁记：角色、用户，以及已经常驻或手动常驻的人（不记的除外）。 */
export function recollectPeople(document, names) {
    const recollect = recollectOf(document), list = [names.char, names.user].map(name => String(name || '').trim()).filter(Boolean);
    for (const person of recollect.people) if (tracked(recollect, person.name, names) && !list.some(name => sameName(person.name, name))) list.push(person.name);
    return list;
}

/**
 * 这一段要几条（用户 2026-12-02 采纳）：条数随层数涨——大约每五层一条，每人一批至多 4 条，一批合计至多 12 条
 * （合计按「每人的条数 × 至少三个人」算：名单外有名有姓、在场的人也可以写）。
 */
export function recollectCaps(span, people = 2) {
    const floors = Math.max(1, Math.round(Number(span) || 1));
    const each = Math.min(4, Math.max(1, Math.ceil(floors / 5)));
    return { floors, each, total: Math.min(RECOLLECT_LIMITS.batch, each * Math.max(3, people)) };
}
const RECENT_PER_PERSON = 2;
/** 每人最近记下的两条（全文），给模型接着这个人的心绪往下记。 */
function recentByPerson(recollect, people) {
    return people.flatMap(name => recollect.fragments.filter(item => sameName(item.who, name)).slice(-RECENT_PER_PERSON)
        .map(item => ({ who: item.who, floor: item.floor, text: item.text })));
}

/** 单独存录时一次最多读这么多层（刚打开、或很久没存录时不一下读完整段历史）。 */
export const RECOLLECT_WINDOW = 40;
/** 单独存录的间隔；0＝跟着切片总结一起拾。 */
export const recollectEvery = settings => settings?.recollect === true && Number.isSafeInteger(settings.recollectFloors) && settings.recollectFloors > 0 ? settings.recollectFloors : 0;

/**
 * 单独存录（用户 2026-12-02：设了「每几层存录一次」就按它来）：到了该存录的时候返回要读的楼层段，否则 null。
 * 最新一层还可能被重新生成，不读；读到哪一层记在 recollect.readTo，没有时从最后一条切片之后接着读。
 */
export function recollectDue(document, settings, total) {
    const every = recollectEvery(settings), end = total - 1;
    if (!every || end < 1) return null;
    const recollect = recollectOf(document);
    const summarized = (document?.entries || []).filter(entry => entry.kind === 'summary' && entry.status === 'active' && !entry.origin && entry.source)
        .reduce((max, entry) => Math.max(max, entry.source.end || 0), 0);
    const from = Math.max(Math.min(recollect.readTo ?? summarized, end), end - RECOLLECT_WINDOW);
    return end - from >= every ? { start: from + 1, end } : null;
}

/** 单独存录的整份请求：共用的身份提示词＋私忆存录要求＋这几层原文。没有可读的返回空串。 */
export function recollectTask(settings, names, document, messages, range) {
    const ask = recollectAsk(settings, names, document, { alone: true, span: range.end - range.start + 1 });
    if (!ask) return '';
    // 背景：最近一条切片的大意（只看不记），让这几层接得上前面的事。
    const last = (document?.entries || []).filter(entry => entry.kind === 'summary' && entry.status === 'active' && !entry.origin && entry.source && entry.source.end < range.start)
        .sort((a, b) => b.source.end - a.source.end)[0];
    const background = last ? `此前的经过（只作背景，不从这里拾）：${JSON.stringify({ title: last.title || '', text: String(last.text || '').slice(0, 400) })}` : '';
    const source = messages.slice(range.start - 1, range.end).map((message, i) => ({
        floor: range.start + i, speaker: String(message?.name || ''), role: message?.is_user ? 'user' : 'character', text: filterContextText(message?.mes || '', settings.contextRules),
    })).filter(row => String(row.text).trim());
    if (!source.length) return '';
    return composePrompt(settings, 'state', { only: () => false, protocol: ask.protocol, data: [background, `原文：${JSON.stringify(source)}`, ask.data].filter(Boolean).join('\n') });
}

/** 并进切片总结请求的两段文字；开关关着、没有角色名、或「形迹亲历·角色记忆」提示词被停用／清空时返回 null。alone：单独存录时整份只要这一项；span：这一段几层。 */
export function recollectAsk(settings, names, document, { alone = false, span = 1 } = {}) {
    if (settings?.recollect !== true || !String(names?.char || '').trim()) return null;
    const guide = fill(recollectPrompt(settings) || '', names);
    if (!guide) return null;
    const people = recollectPeople(document, names), recollect = recollectOf(document);
    const old = recollect.fragments.filter(item => people.some(name => sameName(item.who, name))).slice(-OLD_FOR_LATER)
        .map(item => ({ id: item.id, who: item.who, gist: item.gist || item.text }));
    const caps = recollectCaps(span, people.length), recent = recentByPerson(recollect, people);
    const char = String(names.char).trim(), user = String(names.user || '').trim() || '用户';
    return {
        caps,
        protocol: `${alone ? `输出一个JSON对象，不用Markdown：{"memories":[]${old.length ? ',"later":[]' : ''}}。\n"memories"` : '另外返回"memories"'}（私忆存录）：${guide}\n优先给这些人写：${JSON.stringify(people)}；本段里有名有姓、亲身在场的其他人也要写，不论当时和他在一起的是谁——${user}不在场、只有${char}在的段落里遇到的人同样算。这一段共 ${caps.floors} 层，每人至多 ${caps.each} 条、合计至多 ${caps.total} 条：按时间先后散在整段里，各写各的那一刻、各挂自己的楼层，不要都挑最后；平淡的段落可以少写，没有就返回空数组。${recent.length ? '下面「此前的私忆」是这个人最近记下的，接着他的心绪往下记，不要重复已记过的事。' : ''}格式：{"who":"名字","text":"第一人称，不超过60字","gist":"一句大意，不超过20字","feels":[此人当时的情绪，从${FEELS.join('、')}中选，按轻重排，心情复杂或矛盾时写几种，至多${FEELS_MAX}种],"strength":1到5的整数（越难忘越大）,"cues":["会勾起这段记忆的感官细节，如气味、声音、物件、天气，至多3个，每个不超过8字"],"with":["当时在场的人"],"date":"这一刻的故事日期与时间，照原文写（状态栏里写明的也算），原文没写就用空字符串","floor":依据所在楼层整数}。`
            + (old.length ? `\n另外返回"later"：按补注规则为下面的旧条目追加的「后知后觉」补注，每条：{"id":"旧片段编号","text":"直接写此人后来明白的那件事，不要以「后知后觉」「后来才明白」开头，不超过40字"}；没有就返回空数组。` : ''),
        data: [recent.length ? `此前的私忆：${JSON.stringify(recent)}` : '', old.length ? `旧片段：${JSON.stringify(old)}` : ''].filter(Boolean).join('\n'),
    };
}

/**
 * 片段没带日期时从切片的场景里取：先找依据楼层含这一层、此刻正在发生的那一场（回忆、梦里的日子不算），
 * 再退到这一层之前最近的一场正在发生的。原先取切片里第一个写了日期的场景，切片跨了几天或开头是回忆时会错。
 */
export function sceneDate(slices, floor) {
    const slice = (slices || []).find(entry => entry?.source?.start <= floor && entry.source.end >= floor);
    const scenes = (slice?.scenes || []).filter(scene => scene?.date && (!scene.nature || scene.nature === 'present' || scene.nature === 'unknown'));
    const floorsOf = scene => (Array.isArray(scene?.evidence?.floors) ? scene.evidence.floors : []).filter(Number.isSafeInteger);
    const here = scenes.find(scene => floorsOf(scene).includes(floor));
    if (here) return here.date;
    const before = scenes.map(scene => ({ scene, at: Math.max(-1, ...floorsOf(scene).filter(n => n <= floor)) })).filter(row => row.at >= 0).sort((a, b) => b.at - a.at)[0];
    return before?.scene.date || (scenes.length === 1 ? scenes[0].date : '');
}

/** 从切片总结的返回里读出亲历片段。返回 { items, later, seen }：items 只留要记的人（算上这一批的出现），seen 是这一批出现过的名字。caps：每人与合计的条数（recollectCaps）。 */
export function parseRecollect(response, { start, end }, names, document, slices = [], caps = recollectCaps(end - start + 1)) {
    const parsed = parseJson(response);
    if (!parsed || typeof parsed !== 'object') return { items: [], later: [], seen: [] };
    const recollect = recollectOf(document), raw = Array.isArray(parsed.memories) ? parsed.memories : [];
    const clip = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
    const list = (value, limit, each) => (Array.isArray(value) ? value : []).map(item => clip(item, each)).filter(Boolean).slice(0, limit);
    const named = value => canonicalName(value, names);
    const seen = [...new Set(raw.flatMap(item => [named(clip(item?.who, 40)), ...list(item?.with, RECOLLECT_LIMITS.with, 40).map(named)]).filter(Boolean))];
    // 算上这一批：已经出现过一批、这一批又出现的，这一批就开始记。
    const counted = { ...recollect, people: recollect.people.map(person => seen.some(name => personKey(name) === personKey(person.name)) ? { ...person, batches: [...new Set([...person.batches, start])] } : person) };
    const taken = new Map();
    const items = raw.flatMap(item => {
        const who = named(clip(item?.who, 40)), text = clip(item?.text, RECOLLECT_LIMITS.text), floor = Number.isSafeInteger(item?.floor) && item.floor >= start && item.floor <= end ? item.floor : null;
        const strength = Number.isSafeInteger(item?.strength) ? Math.min(5, Math.max(1, item.strength)) : 3;
        if (!who || !text || floor === null || (taken.get(personKey(who)) || 0) >= caps.each || !tracked(counted, who, names)) return [];
        taken.set(personKey(who), (taken.get(personKey(who)) || 0) + 1);
        const date = clip(item?.date, 60) || sceneDate(slices, floor);
        return [{ who, text, gist: clip(item.gist, RECOLLECT_LIMITS.gist), strength, cues: list(item.cues, RECOLLECT_LIMITS.cues, RECOLLECT_LIMITS.cue), with: [...new Set(list(item.with, RECOLLECT_LIMITS.with, 40).map(named))],
            floor, ...((feels => feels.length ? { feels } : {})(feelsOf(Array.isArray(item.feels) ? item.feels : [item.feel]))), ...(date ? { date: String(date).slice(0, 60) } : {}) }];
    }).slice(0, Math.min(caps.total, RECOLLECT_LIMITS.batch));
    const known = new Set(recollect.fragments.filter(item => item.floor < start).map(item => item.id));
    const later = (Array.isArray(parsed.later) ? parsed.later : []).flatMap(note => {
        const text = clip(laterText(note?.text), RECOLLECT_LIMITS.note);
        return typeof note?.id === 'string' && known.has(note.id) && text ? [{ id: note.id, text, floor: end }] : [];
    }).slice(0, RECOLLECT_LIMITS.batch);
    return { items, later, seen };
}

/** 一条片段此刻的冷暖：fresh／fading／sunken。lastRecalled：上次被带入的楼层（本机记录）。用户自己写或改过的不褪。 */
export function recollectWarmth(item, floor, lastRecalled = null) {
    if (item.own) return 'fresh';
    if (Number.isFinite(lastRecalled) && lastRecalled > 0 && floor - lastRecalled <= WARM_FLOORS) return 'fresh';
    const age = floor - item.floor, slow = item.strength >= 4 ? 2 : 1;
    return age <= FADE_FLOORS * slow ? 'fresh' : age <= SINK_FLOORS * slow ? 'fading' : 'sunken';
}
/** 一条片段此刻带全文还是只带大意。 */
export const faded = (item, floor, lastRecalled = null) => recollectWarmth(item, floor, lastRecalled) !== 'fresh';

/** 生成前带进请求的那一段。开关关着、没有可带的返回空。recalledAt：每条片段上次被带入的楼层（rec:编号）。 */
export function recollectInjection(document, settings, snapshot, { type = '', recalledAt = null } = {}) {
    if (settings?.recollect !== true) return { text: '', ids: [] };
    const recollect = recollectOf(document);
    if (!recollect.fragments.length) return { text: '', ids: [] };
    const end = snapshot.messages.length - (type === 'swipe' ? 1 : 0), floor = end + 1;
    const recent = plain(snapshot.messages.slice(Math.max(0, end - Math.max(1, settings.recent || 3)), end).map(message => message.mes || '').join('\n'));
    // 知情边界：角色一直在场；别人（用户除外——用户的话由用户自己写）要在最近几层里被提到。只带此人自己的片段。
    const present = who => { const key = personKey(who); return Boolean(key) && !sameName(who, snapshot.userName) && (sameName(who, snapshot.name) || key.length >= 2 && recent.includes(key)); };
    const mood = new Map();
    for (const item of recollect.fragments) if (item.feels?.length) mood.set(personKey(canonicalName(item.who, { char: snapshot.name, user: snapshot.userName })), new Set(item.feels)); // 片段按楼层排好，留下的是最近一条的那几种情绪
    const lastOf = item => recalledAt?.get?.(`rec:${item.id}`), cooldown = cooldownOf(settings), asked = asksToRemember(recent);
    const cooling = item => { const last = lastOf(item); return cooldown > 0 && Number.isFinite(last) && end - last < cooldown; };
    // 还在保留原文里的那几层，正文就在眼前，不必再带。
    const fresh = end - Math.max(1, settings.recent || 5);
    const picks = recollect.fragments.filter(item => item.floor <= fresh && present(item.who)).map(item => {
        const touched = item.cues.some(cue => plain(cue).length >= 2 && recent.includes(plain(cue)));
        // 心境相近：这一条的情绪与此人眼下的心境有一种相同就算（情绪是叠着的，不要求整组一样）。
        const congruent = Boolean(item.feels?.some(name => mood.get(personKey(canonicalName(item.who, { char: snapshot.name, user: snapshot.userName })))?.has(name)));
        // 点名：正文在问「还记得吗」，同时提到了这段记忆里在场的某个人（与切片「明确点名」同理）。
        const named = asked && item.with.some(name => plain(name).length >= 2 && !sameName(name, item.who) && recent.includes(plain(name)));
        // 冷却：刚带过的这几层内不带；正文在问「还记得吗」、又碰到它的细节或点到它里面的人时破例。
        const cooled = cooling(item) && !(asked && (touched || named));
        return { item, touched, congruent, named, cooled, warmth: recollectWarmth(item, floor, lastOf(item)), score: (touched ? 10 : 0) + (named ? 5 : 0) + (congruent ? 3 : 0) + item.strength };
    // 碰到细节、或被点名，冷暖都能带；心境相近的：鲜活的要难忘程度 3 以上，淡去的要 4 以上，沉底的不因心境浮上来。
    }).filter(({ item, touched, congruent, named, cooled, warmth }) => !cooled && (touched || named || congruent && warmth !== 'sunken' && item.strength >= (warmth === 'fresh' ? 3 : 4)))
        .sort((a, b) => b.score - a.score || b.item.floor - a.item.floor).slice(0, Math.max(1, settings.recollectMax || 3));
    if (!picks.length) return { text: '', ids: [] };
    const lines = picks.sort((a, b) => a.item.floor - b.item.floor).map(({ item, touched, warmth }) => {
        const head = [item.who, touched ? '被勾起' : '', (item.feels || []).join('·')].filter(Boolean).join(' · ');
        const body = warmth !== 'fresh' && item.gist ? `${item.gist}（只记得大概）` : item.text;
        return `【${head}】${body}${(item.later || []).map(note => `\n  后知后觉：${laterText(note.text)}`).join('')}`;
    });
    return { ids: picks.map(({ item }) => `rec:${item.id}`),
        text: `<yimu_recall>\n以下是故事里的人各自亲身记得的片段：只是此人当时看到、听到、感到的，未必是全部真相；每个人只知道自己经历过的事，不知道别人的。只在自然的时候影响此人的言行与心绪，不照着复述。\n${lines.join('\n')}\n</yimu_recall>` };
}
export { STEADY_BATCHES, sameName };
