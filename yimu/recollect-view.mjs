// 「状态」页里的「亲历」：按人列出各自记得的片段（情绪、强度、勾起它的细节、后知后觉），每人一张可折叠的卡（与记忆页同样式）。
// 角色与用户一直记（没有片段时不列出）；其他人显示「常在」（出现过两批）或「初见」，可设「留驻」或「不录」。点一条片段打开修改表单（记为手写，重新总结时不换掉），删除在表单里（点两下）；可补记。
// 搜索与补记在页顶那一行（与变量共用）。角色记忆没开或还没有片段时留白。界面不带说明小字。
import { createYimuIcon } from './icons.mjs';
import { shownFloor, effectiveSettings } from './contract.mjs';
import { FEELS, FEELS_MAX, STEADY_BATCHES, personKey } from './recollect-contract.mjs';
import { recollectWarmth, canonicalName, laterText } from './recollect-core.mjs';

const CONFIRM_MS = 4000;
/** 点一条片段才算「点」：按下到抬起挪了超过这么多像素是在滑动，按住超过这么久是在选字。 */
const TAP_SLOP = 10, TAP_HOLD_MS = 500;
const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 页面要的分组：角色、用户在前，然后常驻的（按最近的片段排），然后只出现过一批的「待定」，最后「不记」的。 */
export function recollectGroups(state = {}, query = '') {
    const data = state.document?.recollect || { fragments: [], people: [] }, floor = (state.snapshot?.messages?.length || 0) + 1, q = plain(query);
    const char = String(state.snapshot?.name || '').trim(), user = String(state.snapshot?.userName || '').trim();
    const groups = new Map();
    const group = name => { const key = personKey(name); if (!groups.has(key)) groups.set(key, { name, key, items: [], latest: 0 }); return groups.get(key); };
    for (const name of [char, user]) if (name) group(name);
    for (const person of data.people) if (canonicalName(person.name, { char, user }) === person.name) Object.assign(group(person.name), { person });
    for (const item of data.fragments) {
        if (q && !plain(`${item.who}${item.text}${item.gist}${item.cues.join('')}`).includes(q)) continue;
        // 模型写的简称（与角色、用户的名字对得上）归到角色、用户名下，不另成一张卡。
        const warmth = recollectWarmth(item, floor, Number(state.recalledAt?.[`rec:${item.id}`]));
        const target = group(canonicalName(item.who, { char, user })); target.items.push({ ...item, warmth, faded: warmth !== 'fresh' }); target.latest = Math.max(target.latest, item.floor);
    }
    const status = item => item.key === personKey(char) || item.key === personKey(user) ? 'always' : item.person?.mute ? 'mute' : item.person?.pin ? 'pin' : (item.person?.batches.length || 0) >= STEADY_BATCHES ? 'steady' : 'pending';
    const order = { always: 0, pin: 1, steady: 1, pending: 2, mute: 3 };
    return [...groups.values()].map(item => ({ ...item, status: status(item), items: item.items.sort((a, b) => b.floor - a.floor) }))
        .filter(item => !q || item.items.length || plain(item.name).includes(q))
        .filter(item => item.status === 'always' ? item.items.length > 0 : true)
        .sort((a, b) => order[a.status] - order[b.status] || (a.status === 'always' ? (a.key === personKey(char) ? -1 : 1) : 0) || b.latest - a.latest);
}
const STATUS_LABELS = { always: '', pin: '留驻', steady: '常在', pending: '初见', mute: '不录' };

export function mountRecollectView({ document = globalThis.document, onAction = async () => false } = {}) {
    if (!document?.createElement) throw new TypeError('忆幕亲历页缺少文档容器');
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    const button = (label, handler, className = '', icon = '') => {
        const node = el('button', `ym-button ym-small ${icon ? 'ym-icon-button ' : ''}${className}`.trim(), icon ? undefined : label);
        node.type = 'button'; node.setAttribute('aria-label', label); node.title = label;
        if (icon) node.append(createYimuIcon(icon, { document }));
        node.addEventListener('click', event => { event.stopPropagation(); handler(node); });
        return node;
    };
    const run = async (type, payload) => { try { return await onAction(type, payload); } catch { return false; } };
    let state = {}, signature = '', editing = null, query = '';
    const timers = new Set(), opened = new Set();
    const element = el('div', 'ym-var-page ym-rec-page');
    const form = el('form', 'ym-card ym-var-form'); form.hidden = true;
    const field = (name, label, tag = 'input') => { const wrap = el('label', 'ym-field'), input = el(tag); input.name = name; input.setAttribute('aria-label', label); wrap.append(el('span', '', label), input); return { wrap, input }; };
    const who = field('who', '谁'), body = field('text', '记得什么', 'textarea'), gist = field('gist', '大意'), cues = field('cues', '勾起它的细节'), when = field('date', '时间');
    const choose = (name, label, options) => { const wrap = el('label', 'ym-field'), select = el('select'); select.name = name; select.setAttribute('aria-label', label);
        for (const [value, text] of options) { const option = el('option', '', text); option.value = value; select.append(option); } wrap.append(el('span', '', label), select); return { wrap, input: select }; };
    // 情绪：九个小字钮，点的先后就是轻重（先点的在前），至多三种；再点一下取消。
    let picked = [];
    const feelBox = el('div', 'ym-field ym-rec-feels'), feelRow = el('div', 'ym-rec-feel-row'); feelRow.setAttribute('role', 'group'); feelRow.setAttribute('aria-label', '情绪');
    const feelButtons = FEELS.map(name => { const node = el('button', 'ym-button ym-small ym-rec-feel-pick', name); node.type = 'button'; node.dataset.feel = name;
        node.addEventListener('click', () => { picked = picked.includes(name) ? picked.filter(item => item !== name) : picked.length < FEELS_MAX ? [...picked, name] : picked; paintFeels(); }); return node; });
    const paintFeels = () => { for (const node of feelButtons) { const at = picked.indexOf(node.dataset.feel); node.setAttribute('aria-pressed', String(at >= 0)); node.dataset.order = at >= 0 ? String(at + 1) : ''; } };
    feelRow.append(...feelButtons); feelBox.append(el('span', '', '情绪'), feelRow);
    const strength = choose('strength', '难忘程度', [1, 2, 3, 4, 5].map(n => [String(n), String(n)]));
    const pair = el('div', 'ym-rec-pair'); pair.append(strength.wrap);
    const save = el('button', 'ym-button ym-primary ym-small', '存下'); save.type = 'submit';
    // 删除放在表单里、离「存下」最远的一头，要点两下；只在修改已有的一条时出现。
    const remove = button('删除', node => {
        if (!editing) return;
        if (!node.hasAttribute('data-armed')) {
            node.setAttribute('data-armed', 'true'); node.textContent = '再点删除'; node.setAttribute('aria-label', '再点删除'); node.title = '再点删除';
            const timer = setTimeout(() => { timers.delete(timer); disarm(); }, CONFIRM_MS); timers.add(timer);
            return;
        }
        node.disabled = true;
        void run('memRemove', { itemId: editing }).then(done => { node.disabled = false; if (done !== false) hideForm(); });
    }, 'ym-var-remove ym-rec-remove');
    const disarm = () => { remove.removeAttribute('data-armed'); remove.textContent = '删除'; remove.setAttribute('aria-label', '删除'); remove.title = '删除'; };
    const foot = el('div', 'ym-actions ym-var-form-foot'); foot.append(remove, button('算了', () => hideForm()), save);
    form.append(who.wrap, body.wrap, gist.wrap, feelBox, pair, when.wrap, cues.wrap, foot);
    const list = el('div', 'ym-list ym-rec-list');
    element.append(form, list);

    function showForm(item, name = '') {
        editing = item?.id || null;
        who.input.value = item?.who || name; body.input.value = item?.text || ''; gist.input.value = item?.gist || ''; cues.input.value = (item?.cues || []).join('、'); when.input.value = item?.date || '';
        picked = [...(item?.feels || [])]; paintFeels(); strength.input.value = String(item?.strength || 3);
        who.input.disabled = Boolean(item); disarm(); remove.hidden = !item; form.hidden = false;
        // 表单在页顶；点的是下面的一条时先把表单滚到眼前。改已有的一条不自动聚焦：误点时手机不会弹出键盘，要改哪栏点哪栏。
        form.scrollIntoView?.({ block: 'nearest' });
        if (!item) (name ? body.input : who.input).focus?.({ preventScroll: true });
    }
    function hideForm() { form.hidden = true; editing = null; disarm(); }
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const payload = { who: who.input.value.trim(), text: body.input.value.trim(), gist: gist.input.value.trim(), feels: [...picked], strength: Number(strength.input.value) || 3,
            cues: cues.input.value.split(/[、,，;；]/).map(item => item.trim()).filter(Boolean).slice(0, 3),
            ...(when.input.value.trim() ? { date: when.input.value.trim().slice(0, 60) } : {}), ...(editing ? { itemId: editing } : {}) };
        if (!payload.who || !payload.text) { form.dataset.shake = '1'; return; }
        delete form.dataset.shake; save.disabled = true;
        const done = await run('memEdit', payload);
        save.disabled = false;
        if (done !== false) hideForm();
    });
    // 点一条片段打开修改表单（用户 2026-12-11：每条不再挂按钮）。防误触：手指挪过一点（在滑动）、按得久（在选字）、
    // 已经选中了字、或表单正开着（正在改别的，先存下或算了）时都不打开。
    function fragment(item) {
        const node = el('div', `ym-var-row ym-rec-row${item.faded ? ' is-faded' : ''}${item.warmth === 'sunken' ? ' is-sunken' : ''}`); node.dataset.id = item.id;
        node.setAttribute('role', 'button'); node.tabIndex = 0; node.setAttribute('aria-label', `修改：${item.faded && item.gist ? item.gist : item.text}`);
        let down = null;
        node.addEventListener('pointerdown', event => { down = { x: event.clientX, y: event.clientY, at: Date.now() }; });
        node.addEventListener('click', event => {
            const start = down; down = null;
            if (start && (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP || Date.now() - start.at > TAP_HOLD_MS)) return;
            if (String(document.getSelection?.() || '').trim() || !form.hidden) return;
            showForm(item);
        });
        node.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === node && form.hidden) { event.preventDefault(); showForm(item); } });
        const main = el('div', 'ym-var-main');
        if (item.feels?.length) main.append(el('span', 'ym-var-tag ym-rec-feel', item.feels.join('·')));
        main.append(el('span', 'ym-var-value', item.faded && item.gist ? item.gist : item.text), el('span', 'ym-var-from', `#${shownFloor(item.floor)}`));
        node.append(main);
        const meta = [`${'●'.repeat(item.strength)}${'○'.repeat(5 - item.strength)}`, ...item.cues, ...(item.date ? [item.date] : [])];
        node.append(el('p', 'ym-rec-meta', meta.join(' · ')));
        for (const note of item.later || []) node.append(el('p', 'ym-rec-later', `后知后觉：${laterText(note.text)}`));
        return node;
    }
    // 一个人一张卡：收起时一行（名字、几段、状态字、留驻／不录、补记），点名字那一行展开片段。搜索时对上的都展开。
    function person(group) {
        const open = Boolean(query) || opened.has(group.key);
        const card = el('section', `ym-card ym-memory ym-rec-group is-${group.status}`); card.dataset.open = String(open);
        const head = el('div', 'ym-memory-head ym-rec-head'); head.setAttribute('role', 'button'); head.tabIndex = 0; head.setAttribute('aria-expanded', String(open));
        const title = el('div', 'ym-entry-title');
        title.append(el('h3', 'ym-rec-name', group.name));
        if (group.items.length) title.append(el('span', 'ym-rec-count', `${group.items.length} 段`));
        if (STATUS_LABELS[group.status]) title.append(el('span', 'ym-var-tag ym-rec-status', STATUS_LABELS[group.status]));
        const acts = el('div', 'ym-entry-actions ym-rec-acts');
        if (group.status !== 'always') {
            const pinned = group.person?.pin === true, muted = group.person?.mute === true;
            acts.append(button(pinned ? '取消留驻' : '留驻', () => run('memPerson', { name: group.name, pin: !pinned }), `ym-rec-pin${pinned ? ' is-on' : ''}`),
                button(muted ? '恢复记录' : '不录', () => run('memPerson', { name: group.name, mute: !muted }), `ym-rec-mute${muted ? ' is-on' : ''}`));
        }
        acts.append(button(`给${group.name}补记`, () => showForm(null, group.name), 'ym-rec-add', 'plus'));
        head.append(title, acts);
        const toggle = () => { if (opened.has(group.key)) opened.delete(group.key); else opened.add(group.key); draw(true); };
        head.addEventListener('click', event => { if (!event.target.closest?.('button')) toggle(); });
        head.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === head) { event.preventDefault(); toggle(); } });
        card.append(head);
        if (open && group.items.length) { const body = el('div', 'ym-rec-body'); body.append(...group.items.map(fragment)); card.append(body); }
        return card;
    }
    const enabled = () => Boolean(state.document?.enabled) && effectiveSettings(state.document, state.defaults).recollect === true;
    function draw(force = false) {
        const groups = enabled() || state.document?.recollect?.fragments?.length ? recollectGroups(state, query) : [];
        const next = JSON.stringify([groups, [...opened], query]);
        if (!force && next === signature) return;
        signature = next;
        // 没开、或还没有任何片段：留白。
        list.replaceChildren(...(groups.some(group => group.items.length) ? groups.map(person) : []));
    }
    return {
        element,
        /** 页顶那一行的搜索与补记（与变量共用）。 */
        setQuery(value) { query = String(value || ''); draw(true); },
        add() { showForm(null); },
        canAdd: () => Boolean(state.document?.enabled),
        render(next) { state = next || {}; draw(); },
        destroy() { for (const timer of timers) clearTimeout(timer); timers.clear(); element.remove(); },
    };
}
