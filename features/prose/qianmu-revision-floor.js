import { qianmuIconElement } from '../../qianmu-icon-renderer.js?v=1.59.478';

const ICON = 'qm-regular-pencil-simple', HEART = 'qm-signature-bookmarks';
const SETTLE = 160, TOUCH_SETTLE = 420;
const elementOf = node => node?.nodeType === 1 ? node : node?.parentElement;

// Keep the editor, text index and host imports off the chat rendering path.
// The chip sits near the selection end: platform menus and other selection
// tools sit above a selection, so it goes below, and moves if the spot is
// already taken. Each button follows its own switch: 修订 the 「正文修订」 on
// the 排版 page, 收藏 the 正文收藏 switch (via collection.can).
// options.collection: { can(element), save(element, text) }.
export function createRevisionFloor(options) {
    let root, frozen, active, pending = false, chip = null, release = null, held = null, dialog = null;
    let pointer = false, timer = 0, frame = 0, events = null;
    // 「正文修订」 on the 排版 page: off removes the floor icon and the chip's 修订.
    const enabled = () => options.assistantSettings?.()?.proseLayout?.selectionRevision === true;
    const collectable = element => { try { return options.collection?.can?.(element) === true; } catch { return false; } };
    const view = () => root?.ownerDocument?.defaultView || globalThis;

    function selected() {
        const doc = root?.ownerDocument, selection = doc?.getSelection?.();
        if (!selection?.rangeCount || selection.isCollapsed) return null;
        if (doc.activeElement?.matches?.('textarea, input, [contenteditable=""], [contenteditable="true"]')) return null;
        const range = selection.getRangeAt(0), prose = elementOf(range.commonAncestorContainer)?.closest?.('.mes_text');
        const element = prose?.closest('.mes');
        if (!element || !root.contains(element) || !/^\d+$/.test(element.getAttribute('mesid') || '')
            || element.querySelector('.edit_textarea') || !range.toString().trim()) return null;
        return { element, range };
    }
    function hide() {
        clearTimeout(timer);
        if (frame) view().cancelAnimationFrame(frame);
        timer = frame = 0;
        release?.();
        chip?.remove();
        chip = release = held = null;
    }
    function schedule(delay = SETTLE) {
        clearTimeout(timer);
        timer = setTimeout(show, delay);
    }
    // The editor can be closed visually while ST is still writing. Let a new
    // selection be collected immediately, but never queue a destructive tap.
    function syncActions() {
        if (!chip) return;
        const locked = Boolean(active?.saving || dialog?.isRevisionUndoing());
        for (const button of chip.querySelectorAll('[data-action="delete"], [data-action="revise"]')) button.disabled = locked;
    }
    function show() {
        timer = 0;
        const found = !pointer && (!active || active.saving) && !pending && options.isCurrent() ? selected() : null;
        const revise = Boolean(found) && enabled(), keep = Boolean(found) && collectable(found.element);
        if (!revise && !keep) return hide();
        if (chip && held?.element === found.element) { held = found; syncActions(); return place(); }
        hide();
        const doc = root.ownerDocument;
        chip = doc.createElement('div');
        chip.className = 'qm-revision-chip';
        chip.setAttribute('role', 'group');
        chip.setAttribute('aria-label', '所选文字');
        chip.setAttribute('data-qianmu-transient', '');
        const action = (name, label, title, glyph, run) => {
            const button = doc.createElement('button');
            button.type = 'button';
            button.dataset.action = name;
            button.title = title;
            button.setAttribute('aria-label', label);
            if (glyph) button.append(glyph); else button.textContent = title;
            button.addEventListener('click', () => {
                const now = selected() || held;
                hide();
                if (now) run(now);
            });
            chip.append(button);
        };
        if (revise) action('delete', '删除所选文字', '删除', qianmuIconElement('qm-regular-trash', { document: doc }),
            now => launch(now.element, now.range.cloneRange(), true));
        if (revise) action('revise', '修订所选文字', '修订', qianmuIconElement(ICON, { document: doc }), now => launch(now.element, now.range.cloneRange()));
        if (keep) action('collect', '收藏所选文字', '收藏', qianmuIconElement(HEART, { document: doc }), now => collect(now));
        if (keep && options.collection.excerpt) action('excerpt', '书摘成图', '书摘成图', qianmuIconElement('qm-duotone-image', { document: doc }),
            now => collect(now, true));
        chip.style.visibility = 'hidden';
        // Keep the reader's selection: a press on the chip must not collapse it.
        chip.addEventListener('pointerdown', e => e.preventDefault());
        doc.body.append(chip);
        syncActions();
        release = options.mountPortal?.(chip) || null;
        held = found;
        place();
    }
    function place() {
        if (!chip || !held) return;
        const doc = chip.ownerDocument, view = doc.defaultView, viewport = view.visualViewport;
        const rects = [...held.range.getClientRects()].filter(r => r.width || r.height);
        if (!rects.length) return hide();
        const first = rects[0], last = rects.at(-1);
        const box = held.element.closest('#chat')?.getBoundingClientRect();
        const left = Math.max(box?.left ?? 0, viewport?.offsetLeft || 0), top = Math.max(box?.top ?? 0, viewport?.offsetTop || 0);
        const right = Math.min(box?.right ?? Infinity, (viewport?.offsetLeft || 0) + (viewport?.width ?? view.innerWidth));
        const bottom = Math.min(box?.bottom ?? Infinity, (viewport?.offsetTop || 0) + (viewport?.height ?? view.innerHeight));
        const width = chip.offsetWidth, height = chip.offsetHeight, edge = 6;
        // Leave room for the platform's selection handles on touch screens.
        const gap = view.matchMedia?.('(pointer: coarse)').matches ? 26 : 8;
        const spot = (x, y, strict) => {
            if (strict && (y < top + edge || y > bottom - height - edge)) return null;
            return [Math.min(Math.max(x, left + edge), right - width - edge), Math.min(Math.max(y, top + edge), bottom - height - edge)];
        };
        // Another floating layer already there (a selection tool, a Qianmu
        // board): try the next spot instead of stacking on top of it.
        const undo = doc.querySelector('.qm-revision-undo')?.getBoundingClientRect();
        const clearOfUndo = ([x, y]) => !undo || x + width <= undo.left || x >= undo.right || y + height <= undo.top || y >= undo.bottom;
        const free = ([x, y]) => {
            const hit = doc.elementFromPoint(x + width / 2, y + height / 2);
            return !hit || hit === chip || chip.contains(hit) || Boolean(hit.closest('#chat'));
        };
        const spots = [spot(last.right - width / 2, last.bottom + gap, true), spot(first.left - width / 2, first.top - gap - height, true),
            spot(last.right + gap, last.top + (last.height - height) / 2, false)].filter(Boolean);
        if (undo) spots.push(spot(last.right - width / 2, undo.top - height - edge, false));
        const [x, y] = spots.find(p => clearOfUndo(p) && free(p)) || spots.find(clearOfUndo) || spots.at(-1);
        chip.style.left = Math.round(x) + 'px';
        chip.style.top = Math.round(y) + 'px';
        chip.style.visibility = '';
    }
    function follow() {
        if (!chip || frame) return;
        frame = view().requestAnimationFrame(() => {
            frame = 0;
            const now = selected();
            if (!now || now.element !== held?.element) return hide();
            held = now;
            place();
        });
    }
    function listen() {
        const doc = root.ownerDocument, view = doc?.defaultView;
        // The chip needs live selection events; without them only the floor icon works.
        if (typeof doc?.addEventListener !== 'function' || typeof view?.addEventListener !== 'function') return;
        events = new AbortController();
        const signal = events.signal;
        doc.addEventListener('pointerdown', e => {
            if (chip?.contains(e.target)) return;
            pointer = true;
            hide();
        }, { capture: true, passive: true, signal });
        const up = e => {
            pointer = false;
            schedule(e.pointerType === 'touch' ? TOUCH_SETTLE : SETTLE);
        };
        doc.addEventListener('pointerup', up, { capture: true, passive: true, signal });
        doc.addEventListener('pointercancel', up, { capture: true, passive: true, signal });
        doc.addEventListener('selectionchange', () => {
            if (pointer) return;
            if (!selected()) return hide();
            // Touch handles move the selection without pointer events.
            if (chip) return follow();
            if (!timer) schedule(TOUCH_SETTLE);
        }, { signal });
        doc.addEventListener('keyup', e => { if (e.key === 'Shift' || e.shiftKey) schedule(); }, { signal });
        doc.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, { capture: true, signal });
        doc.addEventListener('scroll', follow, { capture: true, passive: true, signal });
        view.addEventListener('resize', follow, { signal });
        view.visualViewport?.addEventListener('resize', follow, { signal });
        view.visualViewport?.addEventListener('scroll', follow, { signal });
    }

    function freeze(event) {
        const button = event.target.closest?.('.qm-revision-entry');
        if (!button) return;
        const now = selected();
        frozen = null;
        if (now?.element === button.closest('.mes')) {
            frozen = { button, range: now.range.cloneRange() };
            event.preventDefault();
        }
    }
    function open(event) {
        const button = event.target.closest?.('.qm-revision-entry');
        if (!button) return;
        const range = frozen?.button === button ? frozen.range : null;
        frozen = null;
        launch(button.closest('.mes'), range);
    }
    // One tap keeps the selected words as a 选段 in 正文收藏. The text is the
    // selection as the reader sees it, taken at the tap.
    async function collect({ element, range }, excerpt = false) {
        const selection = element.ownerDocument.getSelection();
        const text = (selection?.rangeCount && selection.getRangeAt(0).intersectsNode(element) ? selection.toString() : range.toString()).trim();
        if (!text || !collectable(element)) return;
        selection?.removeAllRanges();
        try {
            if (excerpt) return await options.collection.excerpt(element, text);
            if (await options.collection.save(element, text) === true) options.notify?.('已收藏', 'success');
        } catch {
            options.notify?.('收藏未能完成，请重试。', 'warning');
        }
    }
    async function launch(element, range, remove = false) {
        const id = element?.getAttribute('mesid');
        if (pending || !enabled() || !options.isCurrent() || !/^\d+$/.test(id || '')) return;
        const floor = Number(id), message = options.getContext().chat?.[floor];
        if (typeof message?.mes !== 'string') return;
        if (active) { active.focus(); return; }
        const text = message.mes, swipe = message.swipe_id, owner = root;
        const selectedText = range?.toString();
        const button = element.querySelector('.qm-revision-entry');
        pending = true;
        button?.setAttribute('aria-busy', 'true');
        try {
            dialog = await import('./qianmu-revision.js');
            const { openRevision } = dialog;
            if (!enabled() || !options.isCurrent() || owner !== root || !root?.contains(element)
                || options.getContext().chat?.[floor] !== message || message.mes !== text || message.swipe_id !== swipe) return;
            if (remove && (!selectedText?.trim() || range.toString() !== selectedText || !element.contains(range.commonAncestorContainer))) return;
            element.ownerDocument.getSelection()?.removeAllRanges();
            active = openRevision({ ...options, element, floor, button, range, remove,
                selecting: () => pointer || selected()?.element === element,
                onUndoChange: syncActions, onReopen: hide,
                onClose: () => { active = null; syncActions(); follow(); } });
        } catch {
            options.notify?.('无法打开修订，请核对当前聊天', 'warning');
        } finally {
            pending = false;
            button?.removeAttribute('aria-busy');
        }
    }
    function dispose() {
        hide();
        pointer = false;
        events?.abort();
        events = null;
        root?.removeEventListener?.('pointerdown', freeze, true);
        root?.removeEventListener?.('click', open);
        root?.querySelectorAll?.('.qm-revision-entry').forEach(b => b.remove());
        active?.close();
        dialog?.endRevisionUndo();
        root = frozen = null;
    }
    function refresh(next, id) {
        if (!next?.querySelectorAll || !next.addEventListener || !options.isCurrent()) return;
        if (next !== root) {
            dispose();
            root = next;
            root.addEventListener('pointerdown', freeze, true);
            root.addEventListener('click', open);
            listen();
        }
        if (chip && Boolean(chip.querySelector('[data-action="collect"]')) !== collectable(held.element)) hide();
        const prefix = Number.isSafeInteger(id) ? '.mes[mesid="' + id + '"] ' : '.mes ';
        if (!enabled()) {
            // A chip that only collects stays; its 收藏 has its own switch.
            if (chip?.querySelector('[data-action="revise"]')) hide();
            root.querySelectorAll(prefix + '.qm-revision-entry').forEach(b => b.remove());
            return;
        }
        for (const bar of root.querySelectorAll(prefix + '.mes_buttons')) {
            // Right before the collection heart. The heart can arrive after this
            // icon (another refresh path), so an existing icon is moved up to it.
            const heart = [...bar.children].find(child => child.matches('.qm-collection-star'));
            const placed = bar.querySelector('.qm-revision-entry');
            if (placed) {
                if (heart && placed.nextElementSibling !== heart) heart.before(placed);
                continue;
            }
            const native = bar.querySelector('.mes_edit');
            if (!native) continue;
            const doc = bar.ownerDocument, button = doc.createElement('button');
            button.type = 'button';
            button.className = 'mes_button interactable qm-revision-entry';
            button.title = '修订';
            button.setAttribute('aria-label', '修订本层正文');
            const icon = qianmuIconElement(ICON, { document: doc });
            if (icon) button.append(icon); else button.textContent = '修订';
            // Without a heart, right after ST's own edit icon.
            if (heart) heart.before(button); else native.after(button);
        }
    }
    return { refresh, dispose };
}
