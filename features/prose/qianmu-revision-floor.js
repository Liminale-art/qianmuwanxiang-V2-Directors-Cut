// Keep the editor, text index and host imports off the chat rendering path.
export function createRevisionFloor(options) {
    let root, frozen, active, pending = false;
    function freeze(event) {
        const button = event.target.closest?.('.qm-revision-entry');
        if (!button) return;
        const selection = button.ownerDocument.getSelection();
        frozen = null;
        if (!selection?.rangeCount || selection.isCollapsed) return;
        const range = selection.getRangeAt(0);
        const prose = button.closest('.mes')?.querySelector('.mes_text');
        if (prose?.contains(range.commonAncestorContainer)) {
            frozen = { button, range: range.cloneRange() };
            event.preventDefault();
        }
    }
    async function open(event) {
        const button = event.target.closest?.('.qm-revision-entry');
        if (!button || pending || !options.isCurrent()) return;
        const element = button.closest('.mes'), id = element?.getAttribute('mesid');
        const range = frozen?.button === button ? frozen.range : null;
        frozen = null;
        if (!/^\d+$/.test(id)) return;
        const floor = Number(id), message = options.getContext().chat?.[floor];
        if (typeof message?.mes !== 'string') return;
        if (active) { active.focus(); return; }
        const text = message.mes, swipe = message.swipe_id, owner = root;
        pending = true;
        button.setAttribute('aria-busy', 'true');
        try {
            const { openRevision } = await import('./qianmu-revision.js');
            if (!options.isCurrent() || owner !== root || !root?.contains(button)
                || options.getContext().chat?.[floor] !== message || message.mes !== text || message.swipe_id !== swipe) return;
            active = openRevision({ ...options, element, floor, button, range, onClose: () => { active = null; } });
        } catch {
            options.notify?.('无法打开修订，请核对当前聊天', 'warning');
        } finally {
            pending = false;
            button.removeAttribute('aria-busy');
        }
    }
    function dispose() {
        root?.removeEventListener?.('pointerdown', freeze, true);
        root?.removeEventListener?.('click', open);
        root?.querySelectorAll?.('.qm-revision-entry').forEach(b => b.remove());
        active?.close();
        root = frozen = null;
    }
    function refresh(next, id) {
        if (!next?.querySelectorAll || !next.addEventListener || !options.isCurrent()) return;
        if (next !== root) {
            dispose();
            root = next;
            root.addEventListener('pointerdown', freeze, true);
            root.addEventListener('click', open);
        }
        const prefix = Number.isSafeInteger(id) ? '.mes[mesid="' + id + '"] ' : '.mes ';
        for (const bar of root.querySelectorAll(prefix + '.mes_buttons')) {
            if (bar.querySelector('.qm-revision-entry')) continue;
            const native = bar.querySelector('.mes_edit');
            if (!native) continue;
            const button = bar.ownerDocument.createElement('button');
            button.type = 'button';
            button.className = 'mes_button interactable qm-revision-entry';
            button.textContent = '修订';
            button.title = '修订本层正文';
            native.before(button);
        }
    }
    return { refresh, dispose };
}
