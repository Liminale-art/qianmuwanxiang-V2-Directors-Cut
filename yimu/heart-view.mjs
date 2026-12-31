// 心迹与观察日记：全屏的独立页面。每套主题各是一份完整的页面，放在 iframe 里，
// 所以不受千幕、忆幕本体主题的影响；左上角退出，右上角换主题，选过的主题记在本机。
// 记着的主题已经不在了（比如被撤掉的那套），就用排在第一的默认主题。
// 这里只负责开合、换主题与把数据交给页面；页面长什么样全在 yimu/heart/ 的主题文件里。
import { bindingKey } from './contract.mjs';
import { growthPage } from './growth-core.mjs';
import { HEART_THEMES } from './heart-themes.mjs';
import { gradeOf, SURE_WORDS, citedTraces } from './heart-contract.mjs';
import { fillPlan, FILL_BATCH_FLOORS } from './core.mjs';
import { heartItemState } from './heart-core.mjs';
import { createFilmStore, isFilmSlot, isFilmPicture } from './heart-film.mjs';

const THEME_KEY = 'yimu:heart-theme:v1', FILL_PER_KEY = 'yimu:heart-fill-per:v1';
// 明暗：暗场（默认）或纸上，在心迹页右上角换，两套主题共用，记在本机；心脏开场也跟着它。
const MODE_KEY = 'yimu:heart-mode:v1';
export const heartModeOf = value => value === 'paper' ? 'paper' : 'dark';
// 千幕发行的心脏开场（页面与字体在千幕的 assets/heart-opening/）：装了千幕才有。心迹页的楷体先用它带的那份本地子集。
export const HEART_OPENING = Symbol.for('qianmu.heart-opening.v1');
export const heartOpeningBase = () => { const base = globalThis[HEART_OPENING]?.base; return typeof base === 'string' && base ? base : ''; };
/** 手机顶上刘海、前置摄像头那一条的高度（px）。ST 的页面铺到刘海底下（viewport-fit=cover），
 *  可内嵌页面里 env(safe-area-inset-top) 是 0，所以在外面量好，写进心迹页与开场的 --ym-safe-top，顶栏照它往下让。 */
export function safeTopOf(document) {
    try {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
        document.body.append(probe);
        const value = Math.round(probe.getBoundingClientRect?.().height || 0);
        probe.remove();
        return Number.isFinite(value) && value > 0 ? value : 0;
    } catch { return 0; }
}
/** 把量好的高度写进内嵌页面的根上（同源页面才写得进去）。 */
export function applySafeTop(frame, document) {
    const root = frame?.contentDocument?.documentElement;
    if (root?.style?.setProperty) root.style.setProperty('--ym-safe-top', `${safeTopOf(document)}px`);
}
/** 补全每批几层：用户自己定，1–200，记在本机。 */
export const fillPerOf = value => { const n = Number(value); return Number.isSafeInteger(n) && n >= 1 && n <= 200 ? n : FILL_BATCH_FLOORS; };
const realDay = at => { const d = new Date(at); return `${d.getMonth() + 1}月${d.getDate()}日`; };
const dayOf = item => item.date || realDay(item.at);

/** 页面要的数据。每一项都带记下的时刻（at，系统时间），页面按它做日期筛选。
 *  impressions：存照（最近有动静的在前）。days 是它的依据：引过印象的就是那几条印象（basis: 'notes'），否则是记下它的那几天；
 *  loose：印象——还没被哪条存照引作依据的痕迹，以及还没成存照的旧印象（新的在前）；
 *  story：故事里的日子（记下时给了才有），与系统日期并列显示。
 *  thoughts：心迹（新的在前）；events：关系年表（按楼层倒着排，最新的在前）。
 *  stale：主模型写下它的那一层此刻对不上了——edited 正文改过、swiped 停在了另一页滑动、gone 那一层不在了；等用户确认，不自动删。
 *  存照引作依据的印象（basis 'notes'）每条带着痕迹的标识、写的是谁与故事日期：[日子, 内容, 标识, 谁, 故事日期]，可以就地改、删。 */
export function heartData(state = {}, floors = null, { fillPer = FILL_BATCH_FLOORS } = {}) {
    const document = state.document || {}, heart = document.heart || {};
    const observations = Array.isArray(document.observations) ? document.observations : [];
    const messages = Array.isArray(state.snapshot?.messages) ? state.snapshot.messages : [];
    const stale = item => { const value = heartItemState(messages, item); return value === 'edited' || value === 'swiped' || value === 'gone' ? { stale: value } : {}; };
    const graded = (heart.impressions || []).map(item => ({ item, sure: gradeOf(item) })), cited = citedTraces(heart), traceById = new Map(observations.map(item => [item.id, item]));
    const loose = [
        ...observations.filter(item => !item.used && !cited.has(item.id)).map(item => ({ kind: 'trace', id: item.id, about: item.about, text: item.text, day: dayOf(item), floor: item.floor, at: item.at, ...(item.date ? { story: item.date } : {}) })),
        ...graded.filter(({ sure }) => sure === 0).map(({ item }) => ({ kind: 'impression', id: item.id, about: item.about, text: item.text, day: item.days.at(-1).day, at: item.updatedAt, ...(item.date ? { story: item.date } : {}) })),
    ].sort((a, b) => b.at - a.at).slice(0, 60);
    return {
        char: state.snapshot?.name || '', user: state.snapshot?.userName || '', avatar: state.snapshot?.avatarUrl || '',
        // 楼层计数：这个聊天多少层、和这个角色一共多少层（所有聊天合计，只增不减）。
        ...(floors?.total > 0 ? { floors: { chat: floors.chat || 0, total: floors.total } } : {}),
        // 补全：能不能做、大约几次请求、正在做到第几批。
        // last：能补到的最后一层（页面上从 0 数）；per：每批几层，页面据此估算请求次数。
        tools: (() => { const plan = document.enabled === true ? fillPlan(document, state.snapshot?.messages || []) : [];
            return { ready: document.enabled === true, pending: observations.filter(item => !item.used && !cited.has(item.id)).length, batches: plan.length, first: plan.length ? plan[0].start - 1 : 0, last: plan.length ? plan.at(-1).end - 1 : 0, per: fillPer,
                fill: state.fillJob ? { done: state.fillJob.done, total: state.fillJob.total } : null, floors: state.snapshot?.messages?.length || 0 }; })(),
        impressions: graded.filter(({ sure }) => sure >= 1).sort((a, b) => b.item.updatedAt - a.item.updatedAt).map(({ item, sure }) => {
            const notes = (item.traces || []).map(ref => traceById.get(ref)).filter(Boolean);
            return { id: item.id, about: item.about, say: item.text, sure, word: SURE_WORDS[sure], ...(item.own ? { own: true } : {}),
                basis: notes.length ? 'notes' : 'days', days: notes.length ? notes.map(note => [dayOf(note), note.text, note.id, note.about, note.date || '']) : item.days.map(day => [day.day, day.text]),
                stamps: item.days.map(day => day.at), ...(item.was ? { was: item.was } : {}), ...(item.date ? { story: item.date } : {}), ...stale(item), at: item.updatedAt };
        }),
        loose,
        thoughts: [...(heart.thoughts || [])].reverse().map(item => ({ id: item.id, group: item.group, about: THOUGHT_LABELS[item.group](item.about), who: item.about, say: item.text, when: realDay(item.at), ...(item.date ? { story: item.date } : {}), ...stale(item), floor: item.floor, at: item.at })),
        // 存的时候按楼层从早到晚排好（同层按记下的先后），这里整体倒过来。
        events: [...(heart.events || [])].reverse().map(item => ({ id: item.id, title: item.title, text: item.text, date: item.date || '', when: realDay(item.at), floor: item.floor, at: item.at })),
    };
}
/** 读到了这个聊天的记忆，而心迹页上什么都没有（存照、还没凝定的印象、心迹、年表都没有）：面板上的心迹入口不显示。读不到记忆时不算空。 */
export function heartEmpty(state = {}) {
    const document = state.document;
    if (!document || typeof document !== 'object' || state.error) return false;
    const heart = document.heart || {}, has = list => Array.isArray(list) && list.length > 0;
    return !document.growth && !has(heart.selfTraces) && !has(heart.impressions) && !has(heart.thoughts) && !has(heart.events) && !(Array.isArray(document.observations) && document.observations.some(item => !item.used));
}
const THOUGHT_LABELS = { you: name => `对${name}`, self: () => '对自己', others: name => `对${name}`, books: name => `读${/[《》]/.test(name) ? name : `《${name}》`}` };

const REMOVABLE = new Set(['impression', 'thought', 'event', 'trace']);
const EDITABLE = new Set(['impression', 'thought', 'event', 'trace']); // trace：待凝定里还没归进印象的痕迹，只能改、不能补记
const line = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
/** 页面交来的表单：只取认识的字段。楼层在页面上从 0 数，存的时候从 1 数；没填就不带。 */
function heartFields(kind, raw = {}) {
    const floor = /^\d+$/.test(String(raw.floor ?? '').trim()) ? Number(raw.floor) + 1 : undefined;
    if (kind === 'event') return { title: line(raw.title, 60), text: line(raw.text, 600), date: line(raw.date, 60), ...(floor ? { floor } : {}) };
    return { about: line(raw.about, 120), text: line(raw.text, kind === 'thought' ? 2000 : kind === 'trace' ? 300 : 400), ...(kind === 'thought' && floor ? { floor } : {}),
        ...(raw.date !== undefined ? { date: line(raw.date, 60) } : {}) };
}

export const HEART_EXPORT_FORMAT = 'yimu-heart';
/** 把当前主题的页面连同数据做成一份单独的网页：离线能看，日期筛选照常可用；里面带着原始资料，日后可以再导入。 */
export function heartExportHtml(theme, data, heart = null, { at = Date.now(), film = null } = {}) {
    // This shareable page only includes the three visible sections.
    if (data?.growth) { data = { ...data }; delete data.growth; }
    if (heart?.base || heart?.selfTraces) { heart = { ...heart }; delete heart.base; delete heart.selfTraces; }
    const payload = JSON.stringify({ format: HEART_EXPORT_FORMAT, version: 1, exportedAt: at, theme: theme.id, data, heart, ...(film?.some(Boolean) ? { film } : {}) }).replace(/</g, '\\u003c');
    const tail = `<script type="application/json" id="yimu-heart-export">${payload}</script>\n<script>document.body.dataset.standalone = '1'; { const saved = JSON.parse(document.getElementById('yimu-heart-export').textContent); if (saved.data.mode) document.documentElement.dataset.mode = saved.data.mode; window.yimuRender(saved.data); if (saved.film) window.yimuFilm?.(saved.film); }</script>\n`;
    const at2 = theme.html.lastIndexOf('</body>');
    if (at2 < 0) throw new Error('主题页面不完整，无法导出');
    return theme.html.slice(0, at2) + tail + theme.html.slice(at2);
}
/** 从一份导出的网页里取回原始资料；不是忆幕导出的、或里面没有资料时说明原因。 */
export function parseHeartExport(text) {
    const match = String(text || '').match(/<script type="application\/json" id="yimu-heart-export">([\s\S]*?)<\/script>/);
    if (!match) throw new Error('这不是忆幕导出的心迹页');
    let value; try { value = JSON.parse(match[1]); } catch { throw new Error('这份心迹页读不出来'); }
    if (value?.format !== HEART_EXPORT_FORMAT || value.version !== 1) throw new Error('这不是忆幕导出的心迹页');
    if (!value.heart || typeof value.heart !== 'object') throw new Error('这份心迹页里没有可并入的内容');
    return value.heart;
}
const pad2 = value => String(value).padStart(2, '0');
async function inlineImage(url, view) {
    if (!url || typeof view.fetch !== 'function' || typeof view.FileReader !== 'function') return '';
    const response = await view.fetch(url);
    if (!response.ok) return '';
    const blob = await response.blob();
    return new Promise((resolve, reject) => { const reader = new view.FileReader(); reader.onload = () => resolve(String(reader.result || '')); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
}
function saveFile(name, text, document) {
    const view = document.defaultView || globalThis, url = view.URL.createObjectURL(new view.Blob([text], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = name; link.style.display = 'none';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => view.URL.revokeObjectURL(url), 30000);
}

export function mountHeartView({ document = globalThis.document, storage = globalThis.localStorage ?? null, getState = () => ({}), getGrowthCard = null, getFloors = () => null, onAction = async () => false, themes = HEART_THEMES, save = saveFile, onNotice = () => {}, film = createFilmStore() } = {}) {
    if (!document?.createElement) throw new TypeError('心迹页缺少文档容器');
    const view = document.defaultView || globalThis;
    let layer = null, frame = null, opened = false, fed = '', floors = null, replay = null, entry = null;
    // 这一次打开的方式（心脏开场打开时才有）：source 取状态、theme 这次用哪套、hidden 先在底下备着、prepare 让页面停在哪一栏（heart／diary）并交出位置
    let session = {}, prepared = false, ticket = 0, resume = null;
    function rememberPosition() {
        const position = frame?.contentWindow?.yimuGrowthPosition?.();
        resume = position && session.scope ? { scope: session.scope, position } : null;
    }
    const saved = () => { try { return storage?.getItem(THEME_KEY) || ''; } catch { return ''; } };
    let mode = (() => { try { return heartModeOf(storage?.getItem(MODE_KEY)); } catch { return 'dark'; } })();
    let themeId = themes.some(theme => theme.id === saved()) ? saved() : themes[0].id;
    const current = () => themes.find(theme => theme.id === (session.theme || themeId)) || themes[0];
    const fontFace = () => {
        const base = heartOpeningBase(), doc = frame?.contentDocument;
        if (!base || !doc?.head || doc.getElementById?.('ym-qm-font')) return;
        const style = doc.createElement('style'); style.id = 'ym-qm-font';
        style.textContent = `@font-face { font-family: "QM WenKai"; src: url("${new URL('fonts/wenkai-400.woff2', base).href}") format("woff2"); font-weight: 400; font-display: swap; }`;
        doc.head.append(style);
    };
    const fillPer = () => { try { return fillPerOf(storage?.getItem(FILL_PER_KEY)); } catch { return FILL_BATCH_FLOORS; } };
    // 把数据交给页面。changedOnly：只在数据与上次交出去的不同时才交（面板每次刷新都会来问一遍，页面不必跟着重画）。
    // renders：页面实际重画的次数。动作做完若期间一次都没重画（没删成、改了个寂寞），就补交一次，让页面退出「处理中」。
    let renders = 0;
    // 显影版头的图：页面认得（yimuFilm）才取。取不到只是没有图，不影响别的。
    const feedFilm = async () => {
        const at = frame;
        if (typeof at?.contentWindow?.yimuFilm !== 'function') return;
        try { const pictures = await film.all(); if (opened && frame === at) at.contentWindow.yimuFilm(pictures); }
        catch (error) { console.warn('[忆幕] 版头的图没取到', error); }
    };
    const feed = async ({ changedOnly = false } = {}) => {
        if (!opened || typeof frame?.contentWindow?.yimuRender !== 'function') return;
        const request = ++ticket, target = frame;
        try {
            const state = (session.source || getState)();
            const data = { ...heartData(state, floors, { fillPer: fillPer() }), mode, ...(replay && heartOpeningBase() ? { opening: true } : {}) };
            if (getGrowthCard) {
                const binding = state.snapshot?.binding, scope = binding && bindingKey(binding);
                if (session.scope && session.scope !== scope) { close(); resume = null; return; }
                if (scope && state.document?.binding && bindingKey(state.document.binding) === scope) {
                    session.scope = scope;
                    const fields = getGrowthCard(binding);
                    const previous = session.page;
                    if (!previous || previous.doc !== state.document || previous.snapshot !== state.snapshot
                        || previous.defaults !== state.defaults || previous.invalid !== state.invalidSourceIds
                        || previous.description !== fields?.description || previous.personality !== fields?.personality
                        || previous.lore !== fields?.lore || previous.world !== fields?.world) {
                        session.page = { doc: state.document, snapshot: state.snapshot, defaults: state.defaults,
                            invalid: state.invalidSourceIds, description: fields?.description, personality: fields?.personality,
                            lore: fields?.lore, world: fields?.world,
                            value: growthPage(state, fields) };
                    }
                    data.growth = await session.page.value;
                    if (!opened || target !== frame || request !== ticket) return;
                    const currentFields = getGrowthCard(binding);
                    if (fields?.description !== currentFields?.description || fields?.personality !== currentFields?.personality
                        || fields?.lore !== currentFields?.lore || fields?.world !== currentFields?.world) return feed();
                }
            }
            const signature = JSON.stringify(data);
            if (changedOnly && signature === fed) return;
            fontFace(); applySafeTop(frame, document);
            frame.contentWindow.yimuRender(data); fed = signature; renders++;
            if (data.growth && resume) {
                if (resume.scope === session.scope && !session.prepare) frame.contentWindow.yimuRestoreGrowth?.(resume.position);
                resume = null;
            }
            if (session.prepare && !prepared && typeof frame.contentWindow.yimuPrepare === 'function') { prepared = true; frame.contentWindow.yimuPrepare(session.prepare); }
        } catch { /* 页面还没准备好：等它的 load */ }
    };
    function show() {
        if (!layer) return;
        const next = document.createElement('iframe');
        next.className = 'ym-heart-frame'; next.setAttribute('title', `心迹 · ${current().name}`); next.dataset.theme = current().id;
        // 页面脚本一跑完就发 ready，这时就把数据交过去；load 要等字体文件都下完（新内容里的新字要另取字体分片），
        // 等它才交会让页面空着好几秒。load 只做兜底：ready 已经交过就不重画。
        next.addEventListener('load', () => feed({ changedOnly: true }));
        // 明暗在页面一出来时就对（不等数据交过去再换，免得闪一下）
        next.srcdoc = current().html.replace('<html', `<html data-mode="${mode}"`);
        if (frame) frame.remove();
        frame = next; fed = ''; prepared = false; layer.append(frame);
    }
    function onMessage(event) {
        if (!opened || !frame || event.source !== frame.contentWindow) return;
        const type = event.data?.yimuHeart;
        if (type === 'ready') { feed(); void feedFilm(); }
        else if (type === 'film') {
            const { slot, picture } = event.data;
            if (!isFilmSlot(slot)) return;
            if (picture !== '' && !isFilmPicture(picture)) { onNotice('这张图片读不出来，换一张试试', 'warning'); return; }
            Promise.resolve().then(() => film.put(slot, picture)).then(feedFilm, error => { console.warn('[忆幕] 版头的图没有存下', error); onNotice('图片没有存下', 'error'); });
        }
        else if (type === 'exit') close();
        else if (type === 'geometry') { if (session.prepare) session.onGeometry?.(event.data.geo); }
        else if (type === 'opening') replay?.();
        else if (type === 'mode') {
            // 页面自己已经换好了；这里记下，之后交的数据与开场都照它
            mode = heartModeOf(event.data.mode);
            try { storage?.setItem(MODE_KEY, mode); } catch { /* 记不下就只在这次生效 */ }
            feed({ changedOnly: true });
        }
        else if (type === 'export') void exportPage();
        else if (type === 'growth' && session.scope) {
            const target = frame, { action, itemId, expectedRevision, text, date, floor } = event.data;
            const payload = { scope: session.scope, action, itemId, expectedRevision, text, date, floor };
            const finish = message => {
                if (opened && target === frame) {
                    target.contentWindow.yimuGrowthResult?.(message);
                    void feed({ changedOnly: true });
                }
            };
            Promise.resolve().then(() => onAction('heartGrowth', payload))
                .then(done => finish(done === true ? '' : '未确认保存，请核对后再试'), error => finish(error?.message || '未确认保存，请核对后再试'));
        }
        else if (type === 'remove') {
            const { kind, id } = event.data;
            if (!REMOVABLE.has(kind) || typeof id !== 'string' || !id) return;
            // 删掉之后把最新的数据交给页面（状态变化时多半已经交过）；没删成就原样重交一次，让页面上那个按钮复原。
            const drawn = renders;
            Promise.resolve().then(() => onAction('heartRemove', { kind, itemId: id }))
                .catch(error => { console.warn('[忆幕] 心迹条目没有删掉', error); return false; })
                .then(done => { if (done === false) onNotice('没有删掉，请再试一次', 'error'); if (opened && renders === drawn) feed(); });
        }
        else if (type === 'accept') {
            // 出处对不上的那一条点了保留
            const { kind, id } = event.data;
            if (!['impression', 'thought'].includes(kind) || typeof id !== 'string' || !id) return;
            const drawn = renders;
            Promise.resolve().then(() => onAction('heartAccept', { kind, itemId: id }))
                .catch(error => { console.warn('[忆幕] 心迹条目没有保留成', error); return false; })
                .then(done => { if (done === false) onNotice('没有保留成，请再试一次', 'error'); if (opened && renders === drawn) feed(); });
        }
        else if (type === 'clear' || type === 'clearLoose') {
            const drawn = renders;
            Promise.resolve().then(() => onAction('heartClear', type === 'clearLoose' ? { scope: 'loose' } :
                    session.scope ? { expectedRevision: event.data.expectedRevision, chat: session.scope } : {}))
                .catch(error => { console.warn('[忆幕] 心迹页没有清空', error); return false; })
                .then(done => { if (done === false) onNotice('没有清空，请再试一次', 'error'); if (opened && renders === drawn) feed(); });
        }
        else if (type === 'edit' || type === 'add') {
            const { kind, id } = event.data;
            if (!EDITABLE.has(kind) || type === 'add' && kind === 'trace' || type === 'edit' && (typeof id !== 'string' || !id)) return;
            const fields = heartFields(kind, event.data.fields);
            if (!fields.text || kind === 'event' && !fields.title || kind !== 'event' && !fields.about) { onNotice('还有没填的地方', 'warning'); if (opened) feed(); return; }
            const drawn = renders;
            Promise.resolve().then(() => type === 'edit' ? onAction('heartEdit', { kind, itemId: id, ...fields }) : onAction('heartAdd', { kind, item: fields }))
                .catch(error => { console.warn('[忆幕] 心迹条目没有存下', error); return false; })
                .then(done => { if (done === false) onNotice('没有存下，请再试一次', 'error'); if (opened && renders === drawn) feed(); });
        }
        else if (type === 'bind') {
            // 「待凝定的印象」旁的合订：把还没看过的留意合订成日记。做不成的原因由面板的提示说明。
            Promise.resolve().then(() => onAction('heartDiary', {}))
                .catch(error => { console.warn('[忆幕] 合订没有完成', error); return false; })
                .then(() => { if (opened) feed(); });
        }
        else if (type === 'fill' || type === 'fillStop') {
            // 页面上的楼层从 0 数；给了范围就只补那一段。
            const floorAt = value => /^\d+$/.test(String(value ?? '').trim()) ? Number(value) + 1 : null, start = floorAt(event.data.start), end = floorAt(event.data.end);
            const per = fillPerOf(event.data.per);
            if (type === 'fill') try { storage?.setItem(FILL_PER_KEY, String(per)); } catch { /* 记不下就只在这次生效 */ }
            Promise.resolve().then(() => onAction(type === 'fill' ? 'heartFill' : 'stop', type === 'fill' ? { perBatch: per, ...(start && end && end >= start ? { range: { start, end } } : {}) } : {}))
                .catch(error => { console.warn('[忆幕] 补全没有开始', error); return false; })
                .then(() => { if (opened) feed(); });
        }
        else if (type === 'theme') {
            rememberPosition();
            const index = themes.findIndex(theme => theme.id === current().id);
            themeId = themes[(index + 1) % themes.length].id; session = { ...session, theme: '' };
            try { storage?.setItem(THEME_KEY, themeId); } catch { /* 记不下就只在这次生效 */ }
            show();
        }
    }
    async function exportPage() {
        try {
            const state = (session.source || getState)(), data = { ...heartData(state, floors), mode }, now = new Date();
            // 头像换成内嵌的图，离线也能看；取不到就不带头像。
            try { data.avatar = await inlineImage(data.avatar, view); } catch (error) { console.warn('[忆幕] 导出时没取到头像', error); data.avatar = ''; }
            let pictures = null;
            if (current().id === 'xianying') try { pictures = await film.all(); } catch (error) { console.warn('[忆幕] 导出时没取到版头的图', error); }
            const name = `心迹-${String(data.char || '未名').replace(/[\\/:*?"<>|]/g, '_')}-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}.html`;
            save(name, heartExportHtml(current(), data, state.document?.heart || null, { at: now.getTime(), film: pictures }), document);
            onNotice('已导出为网页', 'success');
        } catch (error) { console.warn('[忆幕] 心迹页没有导出成', error); onNotice(`导出未完成：${error?.message || '未知错误'}`, 'error'); }
    }
    /** options（心脏开场用）：getState 这次从哪取状态；theme 这次用哪套（不记）；hidden 先在底下备着；
     *  prepare 让页面停在心迹并把位置交出来（onGeometry 收）。都不给就是平常从面板点开。 */
    function open(options = {}) {
        // 打开时数一次楼层；别的聊天窗口的条数取回来后再补一次。数不出来（群聊、宿主不给）就不显示这一行。
        try { floors = getFloors(next => { floors = next; if (opened) feed({ changedOnly: true }); }); } catch (error) { console.warn('[忆幕] 楼层计数没取到', error); floors = null; }
        if (opened) return;
        opened = true;
        session = { source: typeof options.getState === 'function' ? options.getState : null, theme: themes.some(theme => theme.id === options.theme) ? options.theme : '',
            prepare: options.prepare === 'heart' || options.prepare === 'diary' ? options.prepare : '', onGeometry: typeof options.onGeometry === 'function' ? options.onGeometry : null };
        layer = document.createElement('div'); layer.className = 'ym-heart-layer'; layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-label', '心迹与心间存照');
        if (options.hidden === true) { layer.style.visibility = 'hidden'; layer.style.pointerEvents = 'none'; }
        // 直接放进页面：忆幕面板自己是一层（z 2147482000，里面又是 z 1 的层叠），放进面板里就盖不过千幕的便笺浮层（2147483002）
        document.body.append(layer);
        view.addEventListener?.('message', onMessage);
        show();
    }
    function close() {
        if (!opened) return;
        rememberPosition();
        opened = false; view.removeEventListener?.('message', onMessage);
        layer?.remove(); layer = null; frame = null; fed = ''; session = {}; prepared = false;
    }
    /** 心脏开场落定：备着的页面显出来，接着开场那一刻的红线（arrival：lOff 线长、c 秒数）。 */
    function reveal(arrival = {}) {
        if (!opened || !layer) return false;
        layer.style.visibility = ''; layer.style.pointerEvents = '';
        session = { ...session, prepare: '', onGeometry: null };
        try { frame?.contentWindow?.yimuArrive?.(arrival); } catch (error) { console.warn('[忆幕] 心迹页没有接上开场', error); }
        return true;
    }
    /** 面板状态变了就来问一次：页面开着、数据确实变了才重交。 */
    const update = () => { if (opened) feed({ changedOnly: true }); };
    /** 从面板的心迹入口打开：心脏开场今天要放就放（它会在底下备好心迹页），否则直接打开。 */
    function enter() {
        let played = false;
        try { played = entry?.() === true; } catch (error) { console.warn('[忆幕] 心脏开场没有放起来', error); }
        if (!played) open();
    }
    return { open, close, update, reveal, enter, get opened() { return opened; }, get theme() { return themeId; }, get mode() { return mode; }, get hidden() { return !!layer && layer.style.visibility === 'hidden'; },
        // 心迹页上「再看一次开场」：给了才显那个小图标；entry：入口点开时先问它要不要放开场
        set replay(fn) { replay = typeof fn === 'function' ? fn : null; }, set entry(fn) { entry = typeof fn === 'function' ? fn : null; }, destroy: close };
}
