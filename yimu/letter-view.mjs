// 「状态」页里的「来信」：这个角色写来的信，新的在前；点一封就展开来读（画面在 letter-scene.mjs）。别的聊天里写的也列出，标出是哪个聊天。界面不带说明小字。
import { createYimuIcon } from './icons.mjs';

const CONFIRM_MS = 4000;
const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
/** 当前聊天的信以手上的记忆文件为准，别的聊天的来自信箱汇总；续接带过去的同一封只列一次。 */
export function letterList(state = {}, query = '') {
    const binding = state.snapshot?.binding; if (!binding) return [];
    const own = (state.document?.letters?.items || []).map(item => ({ ...item, binding, here: true })), ids = new Set(own.map(item => item.id)), q = plain(query);
    const others = (state.letterBox?.avatar === binding.avatar ? state.letterBox.items : []).filter(item => (item.binding.file !== binding.file || item.binding.integrity !== binding.integrity) && !ids.has(item.id) && ids.add(item.id));
    return [...own, ...others].filter(item => !q || plain(`${item.days.join('')}${item.date}${item.openedAt === undefined ? '' : item.text}`).includes(q)).sort((a, b) => b.at - a.at);
}

export function mountLetterView({ document = globalThis.document, onAction = async () => false, onRead = () => false } = {}) {
    if (!document?.createElement) throw new TypeError('忆幕来信页缺少文档容器');
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    const button = (label, handler, className = '', icon = '') => {
        const node = el('button', `ym-button ym-small ${icon ? 'ym-icon-button ' : ''}${className}`.trim(), icon ? undefined : label);
        node.type = 'button'; node.setAttribute('aria-label', label); node.title = label;
        if (icon) node.append(createYimuIcon(icon, { document }));
        node.addEventListener('click', event => { event.stopPropagation(); handler(node); });
        return node;
    };
    const run = async (type, payload) => { try { return await onAction(type, payload); } catch { return false; } };
    let state = {}, signature = '', query = '';
    const timers = new Set(), element = el('div', 'ym-var-page ym-letter-page'), list = el('div', 'ym-var-list ym-rec-list');
    element.append(list);

    function removeButton(item) {
        return button('删除', node => {
            if (!node.hasAttribute('data-armed')) {
                node.setAttribute('data-armed', 'true'); node.setAttribute('aria-label', '再点删除'); node.title = '再点删除';
                const timer = setTimeout(() => { timers.delete(timer); node.removeAttribute('data-armed'); node.setAttribute('aria-label', '删除'); node.title = '删除'; }, CONFIRM_MS); timers.add(timer);
                return;
            }
            node.disabled = true; void run('letterRemove', { itemId: item.id, binding: item.binding }).then(done => { if (done === false) node.disabled = false; });
        }, 'ym-var-remove', 'trash');
    }
    function row(item) {
        const sealed = item.openedAt === undefined;
        const node = el('section', `ym-card ym-letter${sealed ? ' is-sealed' : ''}`); node.dataset.id = item.id;
        const head = el('div', 'ym-var-main'), face = el('button', 'ym-letter-face'), acts = el('div', 'ym-actions ym-var-acts');
        face.type = 'button'; face.setAttribute('aria-label', `${sealed ? '拆信' : '读信'}：${item.days.join('、')}`);
        face.append(el('span', 'ym-day-title', item.days.join('、')), el('span', 'ym-rec-meta', [item.date, item.unsent ? '未寄出' : '', item.here ? '' : item.binding.file].filter(Boolean).join(' · ')));
        face.addEventListener('click', () => onRead(item));
        acts.append(removeButton(item)); head.append(face, acts); node.append(head);
        if (!sealed) node.append(el('p', 'ym-letter-peek', item.text.replace(/\s+/g, ' ').slice(0, 80)));
        return node;
    }
    let picker = null, lastChat = '';
    function choices(chats) {
        const box = el('details', 'ym-card ym-letter-chats');
        box.open = picker?.open === true;
        picker = box;
        const summary = el('summary', '', '现实来信 · 选择聊天');
        summary.append(el('span', 'ym-rec-meta', '已选 ' + chats.filter(c => c.pin).length), createYimuIcon('expand', { document }));
        box.append(summary);
        for (const chat of chats) {
            const row = el('label', 'ym-chat-choice'), input = el('input');
            input.type = 'checkbox'; input.checked = chat.pin === true;
            const name = (chat.here ? '当前 · ' : '') + (chat.binding?.file ?? chat.file);
            if (chat.disabled) {
                input.disabled = true;
                input.setAttribute('aria-label', '现实来信 · ' + name + ' · ' + chat.disabled);
                row.append(input, el('span', '', name), el('small', 'ym-chat-reason', chat.disabled));
                box.append(row); continue;
            }
            input.setAttribute('aria-label', '现实来信 · ' + name);
            input.addEventListener('change', async () => {
                input.disabled = true;
                const saved = await run('letterPin', { pin: input.checked, binding: chat.binding });
                if (saved === false) input.checked = chat.pin;
                input.disabled = false;
            });
            row.append(input, el('span', '', name)); box.append(row);
        }
        return box;
    }
    function draw(force = false) {
        const items = letterList(state, query), work = state.letterWork || {}, binding = state.snapshot?.binding;
        const key = JSON.stringify(binding);
        if (key !== lastChat) { lastChat = key; picker = null; }
        const chats = binding && state.letterBox?.avatar === binding.avatar ? [...(state.letterBox.chats || [])] : [];
        const here = chats.findIndex(c => (c.binding?.file ?? c.file) === binding?.file);
        if (here >= 0) {
            const [row] = chats.splice(here, 1);
            if (row.binding && row.binding.integrity !== binding.integrity) chats.unshift({file: binding.file, disabled: '请重新打开聊天', here: true});
            else chats.unshift({ ...row, here: true });
        }
        const next = JSON.stringify([items, work, chats, query]);
        if (!force && next === signature) return;
        signature = next;
        const bar = el('div', 'ym-actions ym-letter-bar');
        if (work.writing) bar.append(el('span', 'ym-day-left', '正在写信'));
        if (work.failed) bar.append(button('重写没写成的信', node => { node.disabled = true; void run('letterRetry', {}); }));
        list.replaceChildren(...(chats.length ? [choices(chats)] : []), ...(bar.children.length ? [bar] : []), ...items.map(row));
    }
    return {
        element,
        setQuery(value) { query = String(value || ''); draw(true); },
        add() {}, canAdd: () => false,
        shown() { if (state.snapshot?.binding) void run('letterLoad', {}); },
        collapse() { if (picker) picker.open = false; },
        render(next) { state = next || {}; draw(); },
        unread: () => letterList(state).filter(item => item.openedAt === undefined).length,
        destroy() { for (const timer of timers) clearTimeout(timer); timers.clear(); element.remove(); },
    };
}
