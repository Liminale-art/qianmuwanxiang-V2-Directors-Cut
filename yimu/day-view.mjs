// 「状态」页里的「日子」：年表候选按需展开，记下后才进入故事里的日子。
// 故事里的存在这个聊天的记忆里，现实里的存在账户那一份。界面不带说明小字。
import { createYimuIcon } from './icons.mjs';
import { TERMS, todayIn, toLunar, lunarText, wantedYears } from './calendar.mjs';
import { DAY_KINDS, DAY_CALENDARS, DAY_LIMITS, FESTIVALS, dayCandidates, nextOccurrence, storyDateNow, storyToday, whenText } from './day-contract.mjs';

const CONFIRM_MS = 4000;
const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const KIND = Object.fromEntries(DAY_KINDS), WEEK = ['日', '一', '二', '三', '四', '五', '六'];

/** 「今天」「还有 12 天」「第 3 天」「已过」；推不出为空。 */
export function leftText(next) {
    if (!next) return '';
    if (next.active) return `第 ${next.dayNo} 天`;
    return next.left === 0 ? '今天' : next.left < 0 ? '已过' : `还有 ${next.left} 天`;
}
/** 页面要的两组：{ realm, today（写给人看的）, items: [{...record, next}] }，与年表里的候选。 */
export function dayGroups(state = {}, query = '', now = Date.now(), includeCandidates = true) {
    const q = plain(query), hit = item => !q || plain(`${item.title}${item.who || ''}${item.note || ''}${whenText(item.when)}`).includes(q);
    const sorted = (records, place) => records.filter(hit).map(item => ({ ...item, next: place(item) }))
        .sort((a, b) => rank(a.next) - rank(b.next) || (a.next?.left ?? 0) - (b.next?.left ?? 0) || a.title.localeCompare(b.title, 'zh'));
    const rank = next => !next ? 2 : next.left < 0 ? 1 : 0;
    const said = storyDateNow(state.document), at = storyToday(said), real = todayIn(state.daybook?.zone, now), lunar = toLunar(real);
    return {
        story: { today: said, items: sorted(state.document?.days?.records || [], item => at?.knows(item) ? nextOccurrence(item, at.day) : null) },
        real: { today: `${real.m}月${real.d}日${lunar ? ` ${lunarText(lunar)}` : ''}`, items: sorted(state.daybook?.days?.records || [], item => nextOccurrence(item, real)) },
        candidates: includeCandidates ? dayCandidates(state.document).filter(item => !q || plain(`${item.title}${item.date}`).includes(q)) : [],
    };
}

export function mountDayView({ document = globalThis.document, onAction = async () => false } = {}) {
    if (!document?.createElement) throw new TypeError('忆幕日子页缺少文档容器');
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    const button = (label, handler, className = '', icon = '') => {
        const node = el('button', `ym-button ym-small ${icon ? 'ym-icon-button ' : ''}${className}`.trim(), icon ? undefined : label);
        node.type = 'button'; node.setAttribute('aria-label', label); node.title = label;
        if (icon) node.append(createYimuIcon(icon, { document }));
        node.addEventListener('click', event => { event.stopPropagation(); handler(node); });
        return node;
    };
    const run = async (type, payload) => { try { return await onAction(type, payload); } catch { return false; } };
    let state = {}, signature = '', visible = false, editing = null, seed = null, query = '';
    const timers = new Set(), asked = new Set(), element = el('div', 'ym-var-page ym-day-page');

    // ── 添加与修改共用一张表：挑了历法与类型才露出用得着的几格 ──
    const form = el('form', 'ym-card ym-var-form ym-day-form'); form.hidden = true;
    const box = (label, input) => { const wrap = el('label', 'ym-field'); input.setAttribute('aria-label', label); wrap.append(el('span', '', label), input); return { wrap, input }; };
    const text = (label, limit) => { const input = el('input'); input.type = 'text'; input.maxLength = limit; return box(label, input); };
    const number = (label, min, max) => { const input = el('input'); input.type = 'number'; input.min = String(min); input.max = String(max); input.inputMode = 'numeric'; return box(label, input); };
    const choose = (label, options) => { const input = el('select'); for (const [value, name] of options) { const option = el('option', '', name); option.value = String(value); input.append(option); } return box(label, input); };
    const tick = label => { const wrap = el('label', 'ym-switch-row'), input = el('input', 'ym-switch'); input.type = 'checkbox'; input.setAttribute('aria-label', label); wrap.append(el('span', '', label), input); return { wrap, input }; };
    const pair = (...fields) => { const wrap = el('div', 'ym-rec-pair'); wrap.append(...fields.map(field => field.wrap)); return { wrap }; };
    const realm = choose('归属', [['story', '故事里'], ['real', '现实里']]), kind = choose('类型', DAY_KINDS), preset = choose('常见节日', [['', '自己写'], ...FESTIVALS.map(([name], index) => [index, name])]);
    const title = text('名称', DAY_LIMITS.title), who = text('谁的', DAY_LIMITS.who), note = text('备注', DAY_LIMITS.note);
    const cal = choose('历法', DAY_CALENDARS), year = number('年', 100, 9999), month = number('月', 1, 12), day = number('日', 1, 31), leap = tick('闰月'), once = tick('只有一次'), letter = tick('来信'), unsent = tick('未寄出');
    const term = choose('节气', TERMS.map(name => [name, name])), nth = choose('第几个', [[1, '第一个'], [2, '第二个'], [3, '第三个'], [4, '第四个'], [5, '最后一个']]), weekday = choose('星期', WEEK.map((name, index) => [index, `星期${name}`]));
    const cycle = number('间隔天数', 2, 400), length = number('持续天数', 1, 399);
    const top = pair(realm, kind), names = pair(title, who), date = pair(year, month, day), weekRow = pair(nth, weekday), turns = pair(cycle, length);
    const save = el('button', 'ym-button ym-primary ym-small', '存下'); save.type = 'submit';
    const foot = el('div', 'ym-actions ym-var-form-foot'); foot.append(button('算了', () => hideForm()), save);
    form.append(top.wrap, preset.wrap, names.wrap, cal.wrap, date.wrap, weekRow.wrap, term.wrap, leap.wrap, turns.wrap, once.wrap, letter.wrap, unsent.wrap, note.wrap, foot);
    const layout = () => {
        const period = kind.input.value === 'period', c = period ? 'solar' : cal.input.value, dated = c === 'solar' || c === 'lunar';
        preset.wrap.hidden = kind.input.value !== 'festival'; cal.wrap.hidden = period; turns.wrap.hidden = !period;
        date.wrap.hidden = c === 'term'; year.wrap.hidden = day.wrap.hidden = !dated; weekRow.wrap.hidden = c !== 'week'; term.wrap.hidden = c !== 'term';
        leap.wrap.hidden = c !== 'lunar'; once.wrap.hidden = period || !dated; unsent.wrap.hidden = !letter.input.checked;
    };
    const fillWhen = when => {
        cal.input.value = when.cal; year.input.value = when.y ?? ''; month.input.value = when.m ?? ''; day.input.value = when.d ?? '';
        leap.input.checked = when.leap === true; term.input.value = when.name || TERMS[0]; nth.input.value = String(when.n ?? 1); weekday.input.value = String(when.w ?? 0);
    };
    for (const input of [kind.input, cal.input, letter.input]) input.addEventListener('change', layout);
    preset.input.addEventListener('change', () => { const found = FESTIVALS[preset.input.value]; if (preset.input.value === '' || !found) return; title.input.value = found[0]; fillWhen(found[1]); layout(); });
    function showForm(where, record, event = null) {
        editing = record?.id || null; seed = event;
        realm.input.value = where; realm.input.disabled = Boolean(editing || event);
        kind.input.value = record?.kind || 'birthday'; preset.input.value = '';
        title.input.value = record?.title || ''; who.input.value = record?.who || ''; note.input.value = record?.note || '';
        fillWhen(record?.when || { cal: 'solar' }); cycle.input.value = record?.cycle ?? 28; length.input.value = record?.length ?? 5; once.input.checked = record?.once === true; letter.input.checked = record?.letter === true; unsent.input.checked = record?.unsent === true;
        delete form.dataset.shake; form.hidden = false; layout(); form.scrollIntoView?.({ block: 'nearest' }); title.input.focus?.();
    }
    function hideForm() { form.hidden = true; editing = seed = null; }
    const int = input => { const value = String(input.value).trim(); return value === '' ? undefined : Number(value); };
    function readForm() {
        const period = kind.input.value === 'period', c = period ? 'solar' : cal.input.value, y = int(year.input), m = int(month.input), d = int(day.input);
        const when = c === 'term' ? { cal: c, name: term.input.value } : c === 'week' ? { cal: c, m, n: Number(nth.input.value), w: Number(weekday.input.value) }
            : { cal: c, ...(y === undefined ? {} : { y }), m, d, ...(c === 'lunar' && leap.input.checked ? { leap: true } : {}) };
        return { kind: kind.input.value, title: title.input.value.trim(), who: who.input.value.trim(), note: note.input.value.trim(), when,
            ...(period ? { cycle: int(cycle.input), length: int(length.input) } : once.input.checked && ['solar', 'lunar'].includes(c) ? { once: true } : {}), ...(letter.input.checked ? { letter: true, ...(unsent.input.checked ? { unsent: true } : {}) } : {}), ...(seed || {}) };
    }
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const item = readForm();
        if (!item.title) { form.dataset.shake = '1'; return; }
        delete form.dataset.shake; save.disabled = true;
        const done = await run('daySet', { realm: realm.input.value, item, ...(editing ? { itemId: editing } : {}) });
        save.disabled = false;
        if (done !== false) hideForm();
    });

    const list = el('div', 'ym-var-list ym-rec-list');
    const zone = el('select', 'ym-day-zone'); zone.setAttribute('aria-label', '时区'); zone.title = '时区';
    const zonePanel = el('div', 'ym-zone-panel'), zoneHead = el('div', 'ym-zone-head');
    const auto = tick('自动设置时区'), status = el('span', 'ym-zone-status');
    const zoneRow = box('时区', zone).wrap;
    zoneRow.className += ' ym-zone-value';
    const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    let lastZone = '', zoneBusy = false, folded = false;
    const expand = button('展开时区选择', () => { folded = !folded; updateZone(); }, 'ym-zone-toggle', 'expand');
    const switchWrap = el('div', 'ym-zone-action');
    switchWrap.append(status, auto.input); auto.wrap.append(switchWrap);
    zoneHead.append(auto.wrap, expand); zonePanel.append(zoneHead, zoneRow);
    function updateZone() {
        const saved = state.daybook?.zone || '';
        if (saved) lastZone = saved;
        auto.input.checked = !saved;
        auto.input.disabled = zoneBusy;
        status.textContent = saved ? '关' : '开';
        expand.hidden = !saved;
        expand.setAttribute('aria-expanded', String(!folded));
        expand.setAttribute('aria-label', folded ? '展开时区选择' : '收起时区选择');
        expand.title = expand.getAttribute('aria-label');
        zoneRow.hidden = folded || !saved;
        zone.disabled = zoneBusy || !saved;
        if (!saved || folded) return;
        if (!Array.from(zone.children).some(node => node.value === saved)) {
            const cities = { 'Asia/Shanghai': '北京、上海', 'Asia/Taipei': '台北', 'Asia/Hong_Kong': '香港',
                'Asia/Singapore': '新加坡', 'Asia/Kuala_Lumpur': '吉隆坡', 'Asia/Tokyo': '东京', 'Asia/Seoul': '首尔',
                'Europe/London': '伦敦', 'America/Los_Angeles': '洛杉矶', 'America/New_York': '纽约', UTC: '协调世界时' };
            let zones = [];
            try { zones = Intl.supportedValuesOf('timeZone'); } catch { /* fallback to common zones */ }
            const now = new Date();
            const choices = [...new Set([saved, deviceZone(), ...Object.keys(cities), ...zones])].map(name => {
                let offset = '';
                try {
                    offset = new Intl.DateTimeFormat('en', { timeZone: name, timeZoneName: 'longOffset' })
                        .formatToParts(now).find(p => p.type === 'timeZoneName').value.replace('GMT', '') || '+00:00';
                } catch { /* older hosts can still select by name */ }
                const option = el('option', '', (offset ? '(UTC' + offset + ') ' : '') + (cities[name] || name.replaceAll('_', ' ')));
                option.value = name;
                return { option, order: Number(offset.replace(':', '')) };
            });
            zone.replaceChildren(...choices.sort((a,b) => a.order - b.order).map(row => row.option));
        }
        zone.value = saved;
    }
    async function saveZone(value) {
        if (zoneBusy) return;
        zoneBusy = true; auto.input.disabled = zone.disabled = true;
        try { await run('dayZone', { zone: value }); }
        finally { zoneBusy = false; folded = false; updateZone(); }
    }
    auto.input.addEventListener('change', () => saveZone(auto.input.checked ? '' : lastZone || deviceZone()));
    zone.addEventListener('change', () => saveZone(zone.value));
    element.append(form, list);

    function removeButton(where, item) {
        return button('删除', node => {
            if (!node.hasAttribute('data-armed')) {
                node.setAttribute('data-armed', 'true'); node.setAttribute('aria-label', '再点删除'); node.title = '再点删除';
                const timer = setTimeout(() => { timers.delete(timer); node.removeAttribute('data-armed'); node.setAttribute('aria-label', '删除'); node.title = '删除'; }, CONFIRM_MS); timers.add(timer);
                return;
            }
            node.disabled = true; void run('dayRemove', { realm: where, itemId: item.id }).then(done => { if (done === false) node.disabled = false; });
        }, 'ym-var-remove', 'trash');
    }
    function row(where, item) {
        const node = el('div', `ym-var-row ym-day-row${item.next && item.next.left >= 0 ? '' : ' is-faded'}`); node.dataset.id = item.id;
        const main = el('div', 'ym-var-main'), body = el('div', 'ym-day-body'), acts = el('div', 'ym-actions ym-var-acts');
        const name = el('div', 'ym-day-title', item.title), meta = el('div', 'ym-rec-meta');
        meta.textContent = [KIND[item.kind], item.who, item.kind === 'period' ? `每 ${item.cycle} 天，${item.length} 天` : whenText(item.when), item.next?.nth ? `第 ${item.next.nth} 年` : '', item.letter ? item.unsent ? '来信（未寄出）' : '来信' : '', item.note].filter(Boolean).join(' · ');
        body.append(name, meta);
        const left = leftText(item.next);
        main.append(body, ...(left ? [el('span', `ym-day-left${item.next.left === 0 ? ' is-now' : ''}`, left)] : []));
        acts.append(button('修改', () => showForm(where, item), '', 'edit'), removeButton(where, item));
        main.append(acts); node.append(main);
        return node;
    }
    function card(where, name, today, rows, extra) {
        const node = el('section', 'ym-card ym-rec-group ym-day-group'), head = el('div', 'ym-day-head');
        node.dataset.realm = where;
        head.append(el('h3', 'ym-rec-name', name), el('span', 'ym-day-today', today), ...(extra ? [extra] : []));
        node.append(head, ...rows);
        return node;
    }
    // 记了农历或节气的日子，才去取用得着的那几年；同一年翻开一次只要一回，没取到的下次翻开再要
    function askYears() {
        if (!visible) return;
        const years = wantedYears().filter(y => !asked.has(y));
        if (!years.length) return;
        for (const y of years) asked.add(y);
        void run('dayYears', { years });
    }
    const picker = el('details', 'ym-day-pick'), pickHead = el('summary', '', '从年表选择'), picked = el('div', 'ym-day-candidates');
    pickHead.append(createYimuIcon('expand', { document }));
    picker.append(pickHead, picked);
    let shown = 6, chat;
    function populate(candidates) {
        const nodes = candidates.slice(0, shown).map(item => {
            const node = el('div', 'ym-var-row ym-day-row'), main = el('div', 'ym-var-main'), body = el('div', 'ym-day-body'), acts = el('div', 'ym-actions ym-var-acts');
            body.append(el('div', 'ym-day-title', item.title), el('div', 'ym-rec-meta', item.date));
            acts.append(button('记下', () => showForm('story', { kind: 'anniversary', title: item.title, when: item.when }, { event: item.event, floor: item.floor }), '', 'check'),
                button('略过', node => { node.disabled = true; void run('dayIgnore', { realm: 'story', event: item.event }).then(done => { if (done === false) node.disabled = false; }); }, '', 'close'));
            main.append(body, acts); node.append(main); return node;
        });
        if (!candidates.length) nodes.push(el('p', 'ym-muted', query ? '没有匹配的日子' : '年表中没有可选的日子'));
        if (candidates.length > shown) nodes.push(button('加载更多', () => { shown += 6; populate(candidates); }));
        picked.replaceChildren(...nodes);
    }
    picker.addEventListener('toggle', () => {
        shown = 6;
        if (picker.open) populate(dayGroups(state, query).candidates);
        else picked.replaceChildren();
    });
    function draw(force = false) {
        const binding = JSON.stringify(state.snapshot?.binding);
        if (chat !== binding) { chat = binding; picker.open = false; picked.replaceChildren(); hideForm(); }
        const groups = dayGroups(state, query, Date.now(), picker.open), open = Boolean(state.document?.enabled);
        const next = JSON.stringify([groups, open, query, state.daybook?.zone, binding]);
        askYears();
        if (!force && next === signature) return;
        signature = next;
        updateZone();
        if (picker.open) populate(groups.candidates);
        const story = card('story', '故事里', groups.story.today, groups.story.items.map(item => row('story', item)));
        if (open) story.append(picker);
        list.replaceChildren(...[
            open || groups.story.items.length ? story : null,
            state.daybook ? card('real', '现实里', groups.real.today, [zonePanel, ...groups.real.items.map(item => row('real', item))]) : null,
        ].filter(Boolean));
    }
    return {
        element,
        setQuery(value) { query = String(value || ''); shown = 6; draw(true); },
        add() { showForm(state.document?.enabled ? 'story' : 'real', null); },
        canAdd: () => Boolean(state.document?.enabled || state.daybook),
        /** 翻到这一段时才去读账户那一份。 */
        shown() { visible = true; asked.clear(); askYears(); void run('dayLoad', {}); },
        render(next) { state = next || {}; draw(); },
        destroy() { for (const timer of timers) clearTimeout(timer); timers.clear(); element.remove(); },
    };
}
