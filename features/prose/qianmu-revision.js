import { indexRevision, revisionWindow, revisionDraft, revisionText, revisionMarks, revisionHits, replaceRevisionHits } from './qianmu-revision-source.js';
import { revisionDOM } from './qianmu-revision-dom.js';
import { openRevisionSession } from './qianmu-revision-save.js';
import { qianmuIconElement } from '../../qianmu-icon-renderer.js?v=1.59.478';

const PAGE = 60, CONTEXT = 14, UNDO = 'qm-regular-arrow-clockwise', SAVE = 'qm-regular-check';
const lf = text => text.replace(/\r\n?/g, '\n');

// One flat dialog: 改写 edits the raw text of the chosen lines, 替换 previews
// replacements across the whole floor. Both feed one draft and one 保存.
export function openRevision(options) {
    const { element, button, range, floor, onClose, mountPortal } = options;
    const doc = element.ownerDocument, win = doc.defaultView, viewport = win.visualViewport;
    const prose = element.querySelector('.mes_text'), chat = element.closest('#chat');
    const top = chat?.scrollTop ?? 0, session = openRevisionSession(options, floor);
    const target = options.getContext().chat[floor], original = session.original;
    // A pointer that types on a hardware keyboard: there a text field can take
    // focus at once. On touch screens focus would raise the soft keyboard.
    const desk = () => Boolean(win.matchMedia?.('(hover: hover) and (pointer: fine)').matches);
    let scope = { start: 0, end: original.length, from: 0, to: 0 };
    if (range && prose) {
        const dom = revisionDOM(prose), decoder = doc.createElement('textarea');
        const index = indexRevision(original, dom.lines, token => {
            // Only a single &name; or numeric reference can reach this decoder.
            decoder.innerHTML = token;
            return decoder.value;
        });
        scope = revisionWindow(index, ...dom.endpoints(range));
    }
    const first = revisionDraft(original, scope);
    let draft = first, current = original;
    const lifetime = new AbortController(), signal = lifetime.signal, history = [];
    let mode = 'edit', closed = false, busy = false, uncertain = false, typing = false, discard = false;
    let nativeNeeded = false, query = '', replacement = '', hits = [], picked = new Set(), shown = 0, composing = false;
    let release = null;

    function node(tag, parent, className, text) {
        const el = doc.createElement(tag);
        if (className) el.className = className;
        if (text != null) el.textContent = text;
        parent?.append(el);
        return el;
    }
    function action(parent, label, fn, className) {
        const el = node('button', parent, className, label);
        el.type = 'button';
        el.addEventListener('click', () => {
            if (busy || closed) return;
            try { fn(); } catch (error) { notice(error?.message || '请重新核对当前楼层'); }
        });
        return el;
    }
    function icon(parent, name, label, fn, className) {
        const el = action(parent, null, fn, className);
        el.setAttribute('aria-label', label);
        el.title = label;
        const glyph = qianmuIconElement(name, { document: doc });
        if (glyph) el.append(glyph); else el.textContent = label;
        return el;
    }

    const modal = node('dialog', null, 'qm-revision');
    modal.setAttribute('aria-label', '修订第 ' + floor + ' 层');
    modal.tabIndex = -1;
    // The editor reads like the floor itself: same face, size, line height
    // and tracking as the rendered prose, with or without the layout on.
    const paragraph = prose && (prose.querySelector(':scope > p, .sd-prose-run > p, .sd-prose-run') || prose);
    if (paragraph) {
        const look = win.getComputedStyle(paragraph), size = parseFloat(look.fontSize), leading = parseFloat(look.lineHeight);
        if (look.fontFamily) modal.style.setProperty('--rev-text-font', look.fontFamily);
        if (size > 0) modal.style.setProperty('--rev-text-size', size + 'px');
        if (size > 0 && leading > 0) modal.style.setProperty('--rev-text-leading', String(Math.round(leading / size * 100) / 100));
        if (look.letterSpacing && look.letterSpacing !== 'normal') modal.style.setProperty('--rev-text-tracking', look.letterSpacing);
    }
    const head = node('header', modal, 'rev-head');
    node('h2', head, 'rev-title', '修订');
    const modes = node('div', head, 'rev-modes');
    modes.setAttribute('role', 'tablist');
    modes.setAttribute('aria-label', '修订方式');
    const tabs = { edit: action(modes, '改写', () => switchTo('edit')), replace: action(modes, '替换', () => switchTo('replace')) };
    icon(head, 'qm-regular-x', '关闭', requestClose, 'rev-close');
    const body = node('div', modal, 'rev-body');
    const panes = { edit: node('div', body, 'rev-pane rev-edit'), replace: node('div', body, 'rev-pane rev-replace') };
    for (const [key, tab] of Object.entries(tabs)) {
        tab.setAttribute('role', 'tab');
        tab.id = 'qm-revision-tab-' + key;
        panes[key].setAttribute('role', 'tabpanel');
        panes[key].setAttribute('aria-labelledby', tab.id);
    }

    // 改写: the textarea's own glyphs are transparent; a mirror behind it with
    // identical metrics paints the same text, markup tinted.
    const frame = node('div', panes.edit, 'rev-editor'), sheet = node('div', frame, 'rev-sheet');
    const mirror = node('pre', sheet, 'rev-mirror');
    mirror.setAttribute('aria-hidden', 'true');
    const editor = node('textarea', sheet, 'rev-input');
    editor.spellcheck = false;
    editor.setAttribute('aria-label', '原文');
    editor.setAttribute('autocomplete', 'off');

    // 替换
    const fields = node('div', panes.replace, 'rev-fields');
    function field(label) {
        const row = node('label', fields, 'rev-field');
        node('span', row, null, label);
        const input = node('input', row);
        input.type = 'text';
        input.autocomplete = 'off';
        input.spellcheck = false;
        return input;
    }
    const find = field('查找'), into = field('替换为');
    const bar = node('div', panes.replace, 'rev-bar');
    const count = node('span', bar, 'rev-count');
    const toggle = icon(bar, 'qm-regular-checks', '全选', () => {
        picked = picked.size === hits.length ? new Set() : new Set(hits);
        for (const row of list.querySelectorAll('[data-hit]')) row.setAttribute('aria-pressed', String(picked.has(hits[row.dataset.hit])));
        update();
    }, 'rev-icon');
    const apply = action(bar, '替换', replaceNow, 'rev-apply');
    const list = node('div', panes.replace, 'rev-hits');

    const foot = node('footer', modal, 'rev-foot');
    const status = node('p', foot, 'rev-status');
    status.setAttribute('role', 'status');
    const native = action(foot, '转原生编辑', () => openNative(), 'rev-native');
    const secondary = icon(foot, UNDO, '撤销', () => undo(), 'rev-icon');
    const primary = icon(foot, SAVE, '保存', () => primaryAction(), 'rev-primary');
    // Icon buttons keep their name in aria-label and the tooltip.
    function label(el, name, text) {
        if (el.dataset.icon !== name) {
            el.replaceChildren(qianmuIconElement(name, { document: doc }) || text);
            el.dataset.icon = name;
        }
        el.setAttribute('aria-label', text);
        el.title = text;
    }

    const text = () => revisionText(draft);
    const dirty = () => text() !== current;
    function sync() { if (draft.body !== editor.value) draft = { ...draft, body: editor.value }; }
    function notice(message) { status.textContent = message || ''; }
    function remember() {
        if (history.length >= 30) history.shift();
        history.push({ draft, from: editor.selectionStart, to: editor.selectionEnd });
    }

    function paint() {
        const value = editor.value, out = doc.createDocumentFragment();
        let at = 0;
        for (const [from, to] of revisionMarks(value)) {
            if (from > at) out.append(value.slice(at, from));
            node('span', out, 'rev-mark', value.slice(from, to));
            at = to;
        }
        // A trailing line break still needs a line box of its own.
        out.append(value.slice(at) + '\u200b');
        mirror.replaceChildren(out);
        editor.scrollTop = 0;
    }
    function rectAt(n) {
        const walker = doc.createTreeWalker(mirror, 4);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
            if (n <= t.length) {
                const r = doc.createRange();
                r.setStart(t, n);
                r.setEnd(t, Math.min(t.length, n + 1));
                return r.getBoundingClientRect();
            }
            n -= t.length;
        }
        return null;
    }
    // Bring the caret into the editor's scroll area.
    function reveal() {
        const at = rectAt(editor.selectionEnd), box = frame.getBoundingClientRect();
        if (!at) return;
        const style = win.getComputedStyle(mirror), line = parseFloat(style.lineHeight) || at.height || 24;
        // Keep the line box plus the editor's own padding in view.
        const y = at.top - box.top + frame.scrollTop - (line - at.height) / 2, below = line + (parseFloat(style.paddingBottom) || 0);
        if (y < frame.scrollTop) frame.scrollTop = Math.max(0, y - (parseFloat(style.paddingTop) || 0));
        else if (y + below > frame.scrollTop + frame.clientHeight) frame.scrollTop = y + below - frame.clientHeight;
    }
    function load(next, from = 0, to = from) {
        draft = next;
        editor.value = draft.body;
        paint();
        editor.setSelectionRange(from, to);
    }

    function render() {
        const changed = dirty();
        for (const [key, tab] of Object.entries(tabs)) {
            tab.setAttribute('aria-selected', String(key === mode));
            tab.tabIndex = key === mode ? 0 : -1;
            panes[key].hidden = key !== mode;
        }
        editor.readOnly = uncertain;
        secondary.hidden = uncertain;
        native.hidden = uncertain || !nativeNeeded;
        if (uncertain) {
            label(primary, 'qm-regular-copy', '复制草稿');
            primary.disabled = false;
            return;
        }
        secondary.disabled = !history.length;
        label(primary, SAVE, '保存');
        primary.disabled = !changed;
    }
    function primaryAction() {
        if (uncertain) return copyDraft();
        if (dirty()) save();
    }
    function undo() {
        const step = history.pop();
        if (!step) return;
        typing = false;
        load(step.draft, step.from, step.to);
        if (mode === 'replace') refresh(true);
        notice('');
        render();
    }

    // A save the host has taken closes the panel; the floor already shows the
    // new text. The file is read back afterwards, and only a miss is reported.
    async function save() {
        if (busy || uncertain) return;
        sync();
        const next = text();
        if (!next.trim()) return notice('请至少保留一段正文');
        busy = true;
        typing = false;
        modal.setAttribute('aria-busy', 'true');
        body.inert = true;
        notice('正在保存…');
        try {
            const { confirmed } = await session.commit(next);
            if (closed) return;
            busy = false;
            close();
            confirmed.catch(error => options.notify?.('第 ' + floor + ' 层' + (error?.message || '修订保存未确认'), 'warning'));
        } catch (error) {
            if (closed) return;
            notice(error?.message || '未能保存');
            if (error?.code === 'unknown') uncertain = true;
            else if (error?.code === 'native') nativeNeeded = true;
        } finally {
            busy = false;
            if (!closed) {
                modal.removeAttribute('aria-busy');
                body.inert = false;
                render();
            }
        }
    }
    async function copyDraft() {
        sync();
        try {
            await win.navigator.clipboard.writeText(text());
            notice('草稿已复制');
        } catch {
            switchTo('edit');
            editor.focus({ preventScroll: true });
            editor.select();
        }
    }
    function openNative() {
        session.check();
        const entry = element.querySelector('.mes_edit');
        if (!entry || doc.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea')) return notice('请先结束原生编辑');
        if (options.getContext().isGenerating?.()) return notice('请等生成结束');
        if (dirty() && !discard) {
            discard = true;
            return notice('请先复制需要的草稿，再点一次转到原生编辑');
        }
        const offset = lf(original.slice(0, draft.head.length)).length + Math.min(editor.selectionStart, editor.value.length);
        close();
        entry.click();
        win.requestAnimationFrame(() => {
            const area = element.querySelector('.edit_textarea');
            if (area?.value !== lf(original)) return;
            area.focus();
            const n = Math.min(offset, area.value.length);
            area.setSelectionRange(n, n);
        });
    }

    function switchTo(next) {
        if (next === mode || busy) return;
        sync();
        typing = false;
        // Words chosen in the editor (or the short passage it opened on)
        // become the search.
        if (next === 'replace') {
            const words = editor.value.slice(editor.selectionStart, editor.selectionEnd);
            if (words.trim() && !/[\r\n]/.test(words) && words.length <= 40) find.value = words;
        }
        mode = next;
        render();
        if (mode === 'replace') refresh(true);
        // The panel takes each pane's own height. Text fields wait for a tap
        // on touch screens, so switching never raises the soft keyboard.
        if (mode === 'replace' && desk()) (find.value ? into : find).focus({ preventScroll: true });
    }
    modes.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        switchTo(mode === 'edit' ? 'replace' : 'edit');
        tabs[mode].focus();
    });

    function context(full, from, to) {
        const start = Math.max(full.lastIndexOf('\n', from - 1) + 1, from - CONTEXT);
        const lineEnd = full.indexOf('\n', to), end = Math.min(lineEnd === -1 ? full.length : lineEnd, to + CONTEXT);
        return [(start > 0 && full[start - 1] !== '\n' ? '…' : '') + full.slice(start, from).replace(/\r/g, ''),
            full.slice(to, end).replace(/\r/g, '') + (end < full.length && full[end] !== '\n' && full[end] !== '\r' ? '…' : '')];
    }
    function refresh(reset = false) {
        if (composing) return;
        sync();
        const changed = reset || query !== find.value;
        query = find.value;
        replacement = into.value;
        const full = draft.head + draft.body + draft.tail;
        if (changed) {
            hits = revisionHits(full, query);
            // Hits inside tags or macros wait for an explicit pick.
            picked = new Set(hits.filter(h => !h.markup));
            list.scrollTop = 0;
        }
        list.replaceChildren();
        shown = 0;
        if (query.trim() && !hits.length) node('p', list, 'rev-empty', '没有找到');
        more(full);
        update();
    }
    function more(full) {
        list.querySelector('.rev-more')?.remove();
        const end = Math.min(shown + PAGE, hits.length);
        for (; shown < end; shown++) {
            const hit = hits[shown], [left, right] = context(full, hit.from, hit.to);
            const row = action(list, null, () => {
                if (picked.has(hit)) picked.delete(hit); else picked.add(hit);
                row.setAttribute('aria-pressed', String(picked.has(hit)));
                update();
            }, 'rev-hit' + (hit.markup ? ' is-markup' : ''));
            row.dataset.hit = String(shown);
            row.setAttribute('aria-pressed', String(picked.has(hit)));
            const sample = node('span', row, 'rev-sample');
            sample.append(left);
            // The found words sit on a tint; with a replacement typed, the old
            // words dim and the new ones follow on the accent tint.
            node('mark', sample, replacement ? 'rev-word is-old' : 'rev-word', query);
            if (replacement) node('mark', sample, 'rev-word is-new', replacement);
            sample.append(right);
        }
        if (shown < hits.length) action(list, '显示更多', () => more(draft.head + draft.body + draft.tail), 'rev-more rev-quiet');
    }
    function update() {
        count.textContent = hits.length ? picked.size + ' / ' + hits.length : '';
        toggle.hidden = !hits.length;
        const all = hits.length > 0 && picked.size === hits.length;
        label(toggle, 'qm-regular-checks', all ? '全不选' : '全选');
        toggle.setAttribute('aria-pressed', String(all));
        apply.textContent = picked.size ? (replacement ? '替换 ' : '删除 ') + picked.size + ' 处' : '替换';
        apply.disabled = !picked.size || composing || replacement === query;
        render();
    }
    function replaceNow() {
        const chosen = hits.filter(h => picked.has(h));
        if (!chosen.length || composing || replacement === query) return;
        sync();
        const next = replaceRevisionHits(draft, chosen, query, replacement);
        remember();
        typing = false;
        load(next);
        notice('已替换 ' + chosen.length + ' 处');
        refresh(true);
    }
    for (const input of [find, into]) {
        input.addEventListener('input', () => refresh());
        input.addEventListener('compositionstart', () => { composing = true; update(); });
        input.addEventListener('compositionend', () => { composing = false; refresh(); });
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (input === find) into.focus(); else replaceNow(); }
        });
    }

    editor.addEventListener('beforeinput', () => {
        if (!typing) remember();
        typing = true;
    });
    editor.addEventListener('input', () => {
        sync();
        paint();
        reveal();
        discard = false;
        nativeNeeded = false;
        notice('');
        render();
    });
    editor.addEventListener('blur', () => { typing = false; });

    // Centred in what is visible; the soft keyboard shrinks that area, so the
    // caret is brought back into view once the panel has settled.
    function fit() {
        modal.style.setProperty('--rev-height', (viewport?.height ?? win.innerHeight) + 'px');
        modal.style.setProperty('--rev-top', (viewport?.offsetTop || 0) + 'px');
        if (!closed && doc.activeElement === editor) win.requestAnimationFrame(() => { if (!closed) reveal(); });
    }
    function requestClose() {
        if (busy) return;
        if (uncertain || !dirty() || discard) return close();
        discard = true;
        notice('有未保存的修订，再点一次关闭将放弃');
    }
    function close() {
        if (closed) return;
        closed = true;
        lifetime.abort();
        session.close();
        release?.();
        if (modal.open) modal.close();
        modal.remove();
        if (element.isConnected && options.getContext().chat?.[floor] === target) {
            if (button?.isConnected) button.focus({ preventScroll: true });
            if (chat) chat.scrollTop = top;
        }
        onClose();
    }
    win.addEventListener('resize', fit, { signal });
    viewport?.addEventListener('resize', fit, { signal });
    viewport?.addEventListener('scroll', fit, { signal });
    modal.addEventListener('cancel', e => { e.preventDefault(); requestClose(); });
    modal.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.isComposing || busy) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (dirty()) save();
        }
    });

    doc.body.append(modal);
    release = mountPortal?.(modal) || null;
    fit();
    const offset = n => lf(original.slice(scope.start, n)).length;
    load(first, offset(scope.from), offset(scope.to));
    render();
    modal.showModal();
    // The dialog itself holds focus: Esc and Tab work, and the soft keyboard
    // stays down until the reader taps the text.
    modal.focus({ preventScroll: true });
    return { close, focus: () => modal.focus({ preventScroll: true }) };
}
