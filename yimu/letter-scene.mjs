// 来信的两处画面（初稿，用户 2026-12-25）：有没拆的信时，输入框右上方落下一只小信封；点开是一只封着的信封，拆开后信纸展开，可前后翻看旧信。
// 只管画面：信从 state 里来，拆信交给 onAction。界面不带说明小字。
import { createYimuIcon } from './icons.mjs';
import { letterList } from './letter-view.mjs';

const AWAY_KEY = 'yimu:letters-away:v1', OPENING_MS = 1150;
/** 该落信封的信：没拆、寄出了的；故事信件只在它自己的聊天里落，隔界书简在这个角色的哪个聊天都落。 */
export const waitingLetters = (state, away = new Set()) => letterList(state).filter(item => item.openedAt === undefined && !item.unsent && (item.here || item.realm === 'real') && !away.has(item.id));

export function mountLetterScene({ document = globalThis.document, storage = globalThis.localStorage ?? null, onAction = async () => false, onNotice = () => {}, onMailbox = () => {} } = {}) {
    if (!document?.body) throw new TypeError('来信缺少文档容器');
    const view = document.defaultView || globalThis;
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    const iconButton = (label, icon, handler, className = '') => {
        const node = el('button', `ym-mail-button ${className}`.trim()); node.type = 'button'; node.title = label; node.setAttribute('aria-label', label);
        node.append(createYimuIcon(icon, { document })); node.addEventListener('click', event => { event.stopPropagation(); handler(); }); return node;
    };
    const readAway = () => { try { const list = JSON.parse(storage?.getItem(AWAY_KEY) || '[]'); return new Set(Array.isArray(list) ? list.filter(item => typeof item === 'string') : []); } catch { return new Set(); } };
    const away = readAway();
    let state = {}, layer = null, current = null, owner = '', timer = 0, returnFocus = null, destroyed = false;

    // ── 小信封 ──
    const float = el('div', 'ym-mail-float'), face = el('button', 'ym-mail-float-face'); float.hidden = true; face.type = 'button';
    const envelope = realm => {
        const node = el('span', 'ym-envelope'); node.dataset.realm = realm; node.setAttribute('aria-hidden', 'true');
        node.append(el('span', 'ym-envelope-back'), el('span', 'ym-envelope-note'), el('span', 'ym-envelope-front'), el('span', 'ym-envelope-flap'), el('span', 'ym-envelope-seal'));
        return node;
    };
    const dismiss = iconButton('先收起', 'close', () => {
        for (const item of waitingLetters(state, away)) away.add(item.id);
        try { storage?.setItem(AWAY_KEY, JSON.stringify([...away].slice(-200))); } catch { /* 记不下：刷新后会再落一次 */ }
        syncFloat();
    }, 'ym-mail-float-close');
    face.addEventListener('click', () => { const item = waitingLetters(state, away).at(-1); if (item) read(item.id); });
    float.append(face, dismiss); document.body.append(float);
    function place() {
        if (float.hidden) return;
        // 手机上 ST 的 html 带变换又没有高度，按右下定位会落到屏外：一律从左上角算。
        const box = document.getElementById('send_form')?.getBoundingClientRect?.(), width = float.offsetWidth || 62, height = float.offsetHeight || 44;
        const right = box?.width ? box.right : view.innerWidth, top = box?.width ? box.top : view.innerHeight - 60;
        float.style.left = `${Math.max(8, Math.round(Math.min(right, view.innerWidth) - width - 14))}px`; float.style.top = `${Math.max(12, Math.round(top - height - 12))}px`;
    }
    function syncFloat() {
        const items = waitingLetters(state, away), next = items.at(-1), show = Boolean(next) && !layer;
        if (show && float.dataset.id !== next.id) { float.dataset.id = next.id; face.replaceChildren(envelope(next.realm)); }
        if (!show) delete float.dataset.id;
        const label = `${state.snapshot?.name || ''}来信`; face.title = label; face.setAttribute('aria-label', label);
        float.dataset.count = items.length > 1 ? String(items.length) : ''; float.hidden = !show; place();
    }
    view.addEventListener?.('resize', place);
    // 输入框长高、变矮时跟着走
    const watch = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(place) : null, form = document.getElementById?.('send_form'); if (watch && form) watch.observe(form);

    // ── 拆信与读信 ──
    const find = id => letterList(state).find(item => item.id === id);
    const chatOf = value => JSON.stringify([value?.snapshot?.binding?.avatar, value?.snapshot?.binding?.integrity]);
    function close() {
        clearTimeout(timer); timer = 0; if (!layer) return;
        layer.remove(); layer = null; current = null; syncFloat();
        if (returnFocus?.isConnected) returnFocus.focus?.(); returnFocus = null;
    }
    function read(id) {
        const item = find(id); if (destroyed || !item) return false;
        if (!layer) {
            returnFocus = document.activeElement; owner = chatOf(state);
            layer = el('div', 'ym-mail-layer'); layer.tabIndex = -1; layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', '来信');
            layer.addEventListener('click', event => { if (event.target === layer || event.target.classList?.contains('ym-mail-stage')) close(); });
            layer.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } });
            document.body.append(layer);
        }
        clearTimeout(timer); current = id; syncFloat();
        if (item.openedAt === undefined) sealed(item); else sheet(item);
        return true;
    }
    function sealed(item) {
        const stage = el('div', 'ym-mail-stage'), open = el('button', 'ym-mail-sealed'); open.type = 'button'; open.title = '拆信'; open.setAttribute('aria-label', '拆信');
        open.append(envelope(item.realm), el('span', 'ym-mail-label', item.date));
        open.addEventListener('click', async () => {
            if (open.disabled) return; open.disabled = true;
            let done = false; try { done = await onAction('letterOpen', { itemId: item.id, binding: item.binding }); } catch { done = false; }
            if (!layer || current !== item.id) return;
            if (done === false) { open.disabled = false; onNotice('信没有拆开，请再试一次', 'warning'); return; }
            open.dataset.open = 'true';
            const still = view.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
            timer = setTimeout(() => { const fresh = find(item.id); if (layer && fresh) sheet(fresh); }, still ? 0 : OPENING_MS);
        });
        stage.append(open); layer.replaceChildren(stage, iconButton('关闭', 'close', close, 'ym-mail-close')); open.focus?.();
    }
    function sheet(item) {
        const list = letterList(state).filter(entry => entry.openedAt !== undefined), at = list.findIndex(entry => entry.id === item.id), older = list[at + 1], newer = list[at - 1];
        const stage = el('div', 'ym-mail-stage'), paper = el('article', 'ym-mail-paper'), text = el('div', 'ym-mail-text', item.text), bar = el('div', 'ym-mail-bar');
        paper.dataset.realm = item.realm; if (item.unsent) paper.dataset.unsent = 'true';
        text.tabIndex = 0; paper.append(text);
        const back = iconButton('更早的一封', 'up', () => read(older.id)), next = iconButton('更近的一封', 'down', () => read(newer.id)); back.disabled = !older; next.disabled = !newer;
        back.classList.add('ym-mail-older'); next.classList.add('ym-mail-newer');
        bar.append(back, iconButton('全部来信', 'mail', () => { close(); onMailbox(); }), next);
        stage.append(paper, bar); layer.replaceChildren(stage, iconButton('关闭', 'close', close, 'ym-mail-close')); text.focus?.({ preventScroll: true });
    }
    return {
        read,
        update(next) { state = next || {}; if (layer && (owner !== chatOf(state) || !find(current))) close(); else syncFloat(); },
        destroy() { destroyed = true; close(); view.removeEventListener?.('resize', place); watch?.disconnect(); float.remove(); },
    };
}
