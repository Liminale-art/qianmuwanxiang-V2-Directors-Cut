import {isCharacterFloor} from '../prose/qianmu-prose-floor-entries.js?v=1.59.440';

export const TEXT_COLLECTION_FLOOR_STYLESHEET = new URL('./qianmu-text-collection-floor.css', import.meta.url);

const sourceKey = source => source && typeof source.chatId === 'string' && source.chatId
    && typeof source.messageId === 'string' && source.messageId
    ? JSON.stringify([source.chatId, source.messageId]) : null;

// Actions only use confirmed links. Tentative hearts are busy until reconciled. This adapter never
// reads storage or binds global events; the owner delegates its chat click.
export function createTextCollectionFloor({getContext, getSourceMap, getItems, onToggle, onError, applyIcons} = {}) {
    if ([getContext, getSourceMap, getItems, onToggle].some(fn => typeof fn !== 'function')) {
        throw new TypeError('Collection floor tools require their owner');
    }
    let root = null, epoch = 0, disposed = false;
    const records = new Map(), buttons = new Map(), pending = new Set();

    function clear() {
        epoch++;
        for (const {button} of records.values()) button.remove();
        records.clear(); buttons.clear(); pending.clear();
    }

    function messageAt(element, context) {
        const value = element.getAttribute('mesid');
        if (!/^(0|[1-9]\d*)$/.test(value ?? '')) return null;
        const floor = Number(value);
        const message = Number.isSafeInteger(floor) ? context.chat?.[floor] ?? null : null;
        return isCharacterFloor(element, message) ? message : null;
    }

    function snapshot() {
        const context = getContext() || {}, sources = getSourceMap(context);
        const ids = new Map();
        for (const item of getItems() || []) {
            const key = sourceKey(item.source);
            if (key === null) continue;
            if (!ids.has(key)) ids.set(key, []);
            ids.get(key).push(item.id);
        }
        return {context, sources, ids};
    }

    function paint(record, collected) {
        const busy = pending.has(record.message) || record.preview != null;
        if (record.preview != null) record.button.setAttribute('data-preview', String(record.preview));
        else if (record.button.getAttribute('data-preview') != null) record.button.removeAttribute('data-preview');
        if (record.collected !== collected) {
            record.collected = collected;
            // 点心形总是打开选段／全文选择框；实心只表示本层已有收藏。
            record.button.title = '收藏正文';
            record.button.setAttribute('aria-label', '收藏正文');
            record.button.setAttribute('aria-pressed', String(collected));
            record.glyph.setAttribute('fill', collected ? 'currentColor' : 'none');
        }
        if (record.busy !== busy) {
            record.busy = busy;
            record.button.disabled = busy;
            record.button.setAttribute('aria-busy', String(busy));
        }
    }

    // Updating an account file never changes the chat DOM. Repaint existing
    // hearts directly, including rollback, without walking every message again.
    function updateLinks(items, preview = false) {
        if (disposed || !root) return;
        const keys = new Set(items.map(item => sourceKey(item.source)).filter(Boolean));
        for (const record of records.values()) {
            const chosen = keys.has(record.key);
            record.preview = preview && chosen !== record.collected ? chosen : null;
            paint(record, preview ? record.collected : chosen);
        }
    }
    function refresh(nextRoot = root) {
        if (disposed) return;
        if (nextRoot !== root) { clear(); root = nextRoot; }
        if (!root?.querySelectorAll) return;
        const state = snapshot(), seen = new Set();
        for (const element of root.querySelectorAll('.mes')) {
            const message = messageAt(element, state.context);
            // ST uses is_system for "exclude from prompts", not hidden prose.
            // Collection is a local user action and must not inherit API filters.
            if (!message) {
                element.querySelectorAll('.qm-collection-star').forEach(button => button.remove());
                continue;
            }
            const outer = element.querySelector('.mes_buttons');
            const storyboard = outer?.querySelector('.sd-storyboard-message-action');
            const toolbar = storyboard?.parentElement || outer;
            if (!toolbar) continue;
            let record = records.get(element);
            if (!record || record.message !== message || !toolbar.contains(record.button)) {
                if (record) { record.button.remove(); buttons.delete(record.button); }
                const button = root.ownerDocument.createElement('button');
                button.type = 'button'; button.className = 'mes_button interactable qm-collection-star';
                // ST ships only the solid Font Awesome font: fa-regular can
                // resolve to that same solid glyph. One local heart outline
                // keeps both states explicit regardless of the appearance family.
                // The existing DOM/CSS markers remain stable for owned controls.
                const glyph = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
                glyph.setAttribute('class', 'qm-collection-star-glyph');
                glyph.setAttribute('viewBox', '0 0 24 24');
                glyph.setAttribute('stroke', 'currentColor');
                glyph.setAttribute('stroke-width', '2.5');
                glyph.setAttribute('stroke-linejoin', 'round');
                glyph.setAttribute('aria-hidden', 'true');
                glyph.setAttribute('focusable', 'false');
                glyph.setAttribute('data-qianmu-icon-skip', '');
                const heart = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path');
                // A small original cubic contour, not an external icon asset.
                heart.setAttribute('d', 'M12 21C10.2 19.4 2 13.7 2 8.4C2 5.3 4.3 3 7.3 3C9.2 3 10.9 4 12 5.6C13.1 4 14.8 3 16.7 3C19.7 3 22 5.3 22 8.4C22 13.7 13.8 19.4 12 21Z');
                glyph.appendChild(heart);
                button.appendChild(glyph);
                toolbar.insertBefore(button, storyboard || null);
                record = {button, glyph, message, element, collected: null, busy: null};
                records.set(element, record); buttons.set(button, record);
                applyIcons?.(button);
            }
            // A later storyboard injection or host toolbar replacement may move
            // the anchor. Move only our own control, and only when necessary.
            if (storyboard && record.button.nextSibling !== storyboard) toolbar.insertBefore(record.button, storyboard);
            seen.add(element);
            const key = sourceKey(state.sources?.get(message));
            if (record.key !== key) record.preview = null;
            record.key = key;
            paint(record, key !== null && state.ids.has(key));
        }
        for (const [element, record] of records) {
            if (!seen.has(element)) {
                record.button.remove(); buttons.delete(record.button); records.delete(element);
            }
        }
    }

    function handleClick(event) {
        if (disposed || !root) return false;
        const target = event.target?.closest ? event.target : event.target?.parentElement;
        const button = target?.closest?.('button.qm-collection-star');
        const record = buttons.get(button);
        if (!record || !root.contains(button)) return false;
        event.preventDefault(); event.stopPropagation();
        if (record.busy) return true;
        const state = snapshot();
        if (messageAt(record.element, state.context) !== record.message) {
            refresh(); return true;
        }
        const linkedSource = state.sources?.get(record.message), key = sourceKey(linkedSource);
        const source = key === null ? null : linkedSource;
        const ids = key === null ? [] : [...(state.ids.get(key) || [])];
        const operationEpoch = epoch, operationRoot = root;
        pending.add(record.message); paint(record, ids.length > 0);
        const current = () => !disposed && epoch === operationEpoch && root === operationRoot;
        void (async () => {
            try {
                await onToggle({message: record.message, element: record.element, source: source ? {...source} : null, ids});
            } catch (error) {
                if (current()) {
                    if (onError) onError(error);
                    else console.error('[Qianmu] Collection action failed', error);
                }
            } finally {
                // A late operation must not repaint another root/account.
                if (current()) { pending.delete(record.message); refresh(); }
            }
        })();
        return true;
    }

    function dispose() {
        if (disposed) return;
        disposed = true; clear(); root = null;
    }

    return {refresh, updateLinks, handleClick, dispose};
}
