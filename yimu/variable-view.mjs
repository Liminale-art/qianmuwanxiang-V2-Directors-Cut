// 「状态」页：变量记录。按对象分组列出每一项当前的值与从第几层起成立；点一项看它以前的值。
// 可以补记、改（记为用户改的，删楼与重新生成不撤回）、锁定（模型改不动）、删除（点两下）。界面不带说明小字。
import { createYimuIcon } from './icons.mjs';
import { shownFloor } from './contract.mjs';
import { variableContinuity } from './variable-core.mjs';

const CONFIRM_MS = 4000;
const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 页面要的分组：角色、用户在前，其余按最近一次变化排；每组里按最近变化排。清空了的放在组末。 */
export function variableGroups(state = {}, query = '') {
    const records = state.document?.variables?.records || [], floor = (state.snapshot?.messages?.length || 0) + 1;
    const isLive = variableContinuity(state.document, floor);
    const q = plain(query), self = [plain(state.snapshot?.name), plain(state.snapshot?.userName)];
    const groups = new Map();
    for (const record of records) {
        if (q && !plain(`${record.entity}${record.key}${record.value}`).includes(q)) continue;
        const name = plain(record.entity);
        if (!groups.has(name)) groups.set(name, { entity: record.entity, latest: 0, items: [] });
        const group = groups.get(name);
        group.latest = Math.max(group.latest, record.from);
        const live = isLive(record);
        group.items.push({ ...record, live, expired: Boolean(record.value && !live) });
    }
    const rank = group => { const index = self.indexOf(plain(group.entity)); return index < 0 ? 2 : index; };
    return [...groups.values()].sort((a, b) => rank(a) - rank(b) || b.latest - a.latest).map(group => ({ ...group,
        items: group.items.sort((a, b) => Number(!a.live) - Number(!b.live) || b.from - a.from) }));
}

export function mountVariableView({ document = globalThis.document, onAction = async () => false } = {}) {
    if (!document?.createElement) throw new TypeError('忆幕状态页缺少文档容器');
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    const button = (label, handler, className = '', icon = '') => {
        const node = el('button', `ym-button ym-small ${icon ? 'ym-icon-button ' : ''}${className}`.trim(), icon ? undefined : label);
        node.type = 'button'; node.setAttribute('aria-label', label); node.title = label;
        if (icon) node.append(createYimuIcon(icon, { document }));
        node.addEventListener('click', event => { event.stopPropagation(); handler(node); });
        return node;
    };
    let state = {}, signature = '', editing = null, query = '';
    const open = new Set(), timers = new Set();
    const element = el('div', 'ym-var-page');
    // 补记与修改共用一张小表：对象、项目、值，另可勾「一时的」。
    const form = el('form', 'ym-card ym-var-form'); form.hidden = true;
    const field = (name, label) => { const wrap = el('label', 'ym-field'), input = el('input'); input.name = name; input.setAttribute('aria-label', label); wrap.append(el('span', '', label), input); return { wrap, input }; };
    const entity = field('entity', '对象'), key = field('key', '项目'), value = field('value', '值');
    const tempRow = el('label', 'ym-switch-row'), temp = el('input', 'ym-switch'); temp.type = 'checkbox'; temp.setAttribute('aria-label', '临时');
    tempRow.append(el('span', '', '临时'), temp);
    const save = el('button', 'ym-button ym-primary ym-small', '存下'); save.type = 'submit';
    const cancel = button('算了', () => hideForm());
    const foot = el('div', 'ym-actions ym-var-form-foot'); foot.append(cancel, save);
    form.append(entity.wrap, key.wrap, value.wrap, tempRow, foot);
    const list = el('div', 'ym-var-list');
    element.append(form, list);

    function showForm(record) {
        editing = record?.id || null;
        entity.input.value = record?.entity || ''; key.input.value = record?.key || ''; value.input.value = record?.value || ''; temp.checked = record?.temp === true;
        form.hidden = false; form.dataset.mode = editing ? 'edit' : 'add';
        (record ? value.input : entity.input).focus?.();
    }
    function hideForm() { form.hidden = true; editing = null; }
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const payload = { entity: entity.input.value.trim(), key: key.input.value.trim(), value: value.input.value.trim(), temp: temp.checked, ...(editing ? { itemId: editing } : {}) };
        if (!payload.entity || !payload.key || !payload.value) { form.dataset.shake = '1'; return; }
        delete form.dataset.shake; save.disabled = true;
        const done = await run('varEdit', payload);
        save.disabled = false;
        if (done !== false) hideForm();
    });
    const run = async (type, payload) => { try { return await onAction(type, payload); } catch { return false; } };

    function row(item) {
        const node = el('div', `ym-var-row${item.live ? '' : ' is-faded'}`); node.dataset.id = item.id;
        node.setAttribute('role', 'button'); node.tabIndex = 0; node.setAttribute('aria-expanded', String(open.has(item.id)));
        const main = el('div', 'ym-var-main');
        main.append(el('span', 'ym-var-key', item.key), el('span', 'ym-var-value', item.value || '—'));
        if ((item.temp || item.expired) && item.value) main.append(el('span', 'ym-var-tag', item.expired ? '已过' : '临时'));
        if (item.lock) main.append(el('span', 'ym-var-tag is-lock', '锁定'));
        if (item.from > 0) main.append(el('span', 'ym-var-from', `#${shownFloor(item.from)}`));
        const acts = el('div', 'ym-actions ym-var-acts');
        acts.append(button('修改', () => showForm(item), '', 'edit'),
            button(item.lock ? '解锁' : '锁定', () => run('varLock', { itemId: item.id, lock: !item.lock }), `ym-var-lock${item.lock ? ' is-on' : ''}`),
            button('删除', node => {
                if (!node.hasAttribute('data-armed')) {
                    node.setAttribute('data-armed', 'true'); node.setAttribute('aria-label', '再点删除'); node.title = '再点删除';
                    const timer = setTimeout(() => { timers.delete(timer); node.removeAttribute('data-armed'); node.setAttribute('aria-label', '删除'); node.title = '删除'; }, CONFIRM_MS); timers.add(timer);
                    return;
                }
                node.disabled = true; void run('varRemove', { itemId: item.id });
            }, 'ym-var-remove', 'trash'));
        main.append(acts);
        node.append(main);
        if (open.has(item.id) && item.history.length) {
            const past = el('ol', 'ym-var-history');
            for (const old of [...item.history].reverse()) past.append(el('li', '', `${old.value || '—'}${old.from > 0 ? `  #${shownFloor(old.from)}` : ''}${old.by === 'user' ? '  · 手改' : ''}`));
            node.append(past);
        }
        const toggle = () => { if (!item.history.length) return; if (open.has(item.id)) open.delete(item.id); else open.add(item.id); draw(true); };
        node.addEventListener('click', event => { if (!event.target.closest?.('button')) toggle(); });
        node.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === node) { event.preventDefault(); toggle(); } });
        return node;
    }
    function draw(force = false) {
        const groups = variableGroups(state, query), next = JSON.stringify([groups, [...open], query]);
        if (!force && next === signature) return;
        signature = next;
        list.replaceChildren(...groups.map(group => {
            const card = el('section', 'ym-card ym-var-group');
            card.append(el('h3', 'ym-var-entity', group.entity), ...group.items.filter(item => item.live).map(row));
            const inactive = group.items.filter(item => !item.live);
            if (inactive.length) {
                const past = el('details', 'ym-inactive');
                past.open = Boolean(query || inactive.some(item => open.has(item.id)));
                past.append(el('summary', '', '已结束或过期 · ' + inactive.length), ...inactive.map(row));
                card.append(past);
            }
            return card;
        }));
    }
    return {
        element,
        /** 页顶那一行的搜索与补记（与亲历共用）。没有记录时留白。 */
        setQuery(value) { query = String(value || ''); draw(true); },
        add() { showForm(null); },
        canAdd: () => Boolean(state.document?.enabled),
        render(next) { state = next || {}; draw(); },
        destroy() { for (const timer of timers) clearTimeout(timer); timers.clear(); element.remove(); },
    };
}
