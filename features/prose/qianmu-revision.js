import { indexRevision, revisionWindow, deletionWindow, revisionDraft, revisionText, revisionMarks, revisionHits, replaceRevisionHits, replacedSpans } from './qianmu-revision-source.js';
import { revisionDOM } from './qianmu-revision-dom.js';
import { openRevisionSession } from './qianmu-revision-save.js';
import { qianmuIconElement } from '../../qianmu-icon-renderer.js?v=1.59.478';

const PAGE = 60, CONTEXT = 14, UNDO = 'qm-regular-arrow-clockwise', SAVE = 'qm-regular-check';
const UNDO_TIME = 4000;
const lf = text => text.replace(/\r\n?/g, '\n');
// Only the latest save can be taken back; opening another revision ends it.
let takeBack = null, undoing = false;
export const endRevisionUndo = () => takeBack?.();
export const isRevisionUndoing = () => undoing;

// One flat dialog: 改写 edits the raw text of the chosen lines, 替换 previews
// replacements across the whole floor. Both feed one draft and one 保存.
export function openRevision(options) {
    if (undoing) return null;
    takeBack?.();
    const { element, button, range, floor, onClose, mountPortal } = options;
    const doc = element.ownerDocument, win = doc.defaultView, viewport = win.visualViewport;
    const prose = element.querySelector('.mes_text'), chat = element.closest('#chat');
    const session = openRevisionSession({ ...options, renderMessage }, floor);
    const target = options.getContext().chat[floor], original = session.original;
    // A pointer that types on a hardware keyboard: there a text field can take
    // focus at once. On touch screens focus would raise the soft keyboard.
    const desk = () => Boolean(win.matchMedia?.('(hover: hover) and (pointer: fine)').matches);
    let scope = { start: 0, end: original.length, from: 0, to: 0 };
    let deletion = null;
    if (range && prose) {
        const dom = revisionDOM(prose), decoder = doc.createElement('textarea');
        const index = indexRevision(original, dom.lines, token => {
            // Only a single &name; or numeric reference can reach this decoder.
            decoder.innerHTML = token;
            return decoder.value;
        });
        const points = dom.endpoints(range);
        if (options.remove) deletion = deletionWindow(index, ...points);
        scope = deletion || revisionWindow(index, ...points);
    }
    const first = revisionDraft(original, scope);
    let draft = first, current = original;
    const lifetime = new AbortController(), signal = lifetime.signal, history = [];
    let mode = 'edit', closed = false, busy = false, uncertain = false, typing = false, discard = false;
    let nativeNeeded = false, query = '', replacement = '', hits = [], picked = new Set(), shown = 0, composing = false;
    // Where the last replacement landed in the editor; tinted until the next edit.
    let fresh = [];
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
    const controller = { close, get saving() { return busy && !modal.open; },
        focus: () => { if (modal.open) modal.focus({ preventScroll: true }); } };
    // Exact cuts have no user-entered draft. Skip mounting, measuring and
    // painting both editing panes, including their copy of the selected text.
    if (deletion) {
        void save(true);
        return controller;
    }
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
    const warning = node('div', modal, 'rev-warning');
    warning.setAttribute('role', 'alert');
    warning.hidden = true;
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
    function notice(message) {
        status.textContent = message || '';
        if (!uncertain) { warning.hidden = true; warning.textContent = ''; }
    }
    // Native modal dialogs cover the host toast layer. Keep the failure in
    // the dialog, above the draft and visible even while the editor scrolls.
    function failed(message, unknown = false) {
        status.textContent = '';
        warning.hidden = false;
        warning.textContent = unknown ? '保存未确认，请先复制草稿，再重新打开聊天核对。'
            : '未保存。' + message;
    }
    function remember() {
        if (history.length >= 30) history.shift();
        history.push({ draft, from: editor.selectionStart, to: editor.selectionEnd });
    }

    // Markup is tinted text; freshly replaced words sit on a tint. The two can
    // overlap, so the text is cut at every edge of either.
    function paint() {
        const value = editor.value, out = doc.createDocumentFragment(), marks = revisionMarks(value);
        const edges = [...new Set([0, value.length, ...[...marks, ...fresh].flat()])]
            .filter(n => n >= 0 && n <= value.length).sort((a, b) => a - b);
        const inside = (list, from, to) => list.some(([a, b]) => a <= from && to <= b);
        for (let i = 1; i < edges.length; i++) {
            const from = edges[i - 1], to = edges[i], piece = value.slice(from, to);
            const names = [inside(marks, from, to) && 'rev-mark', inside(fresh, from, to) && 'rev-done'].filter(Boolean);
            if (names.length) node('span', out, names.join(' '), piece); else out.append(piece);
        }
        // A trailing line break still needs a line box of its own.
        out.append('\u200b');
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
        tabs.replace.disabled = uncertain;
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
        fresh = [];
        load(step.draft, step.from, step.to);
        if (mode === 'replace') refresh(true);
        notice('');
        render();
    }

    // Only compensate within the synchronous redraw. Never replay a position
    // captured before an edit, network wait, keyboard resize or user scroll.
    function renderMessage(message) {
        const attached = chat?.isConnected && chat.contains(element);
        const top = attached ? chat.scrollTop : 0;
        const before = attached && element.getBoundingClientRect();
        const above = attached && before.bottom <= chat.getBoundingClientRect().top;
        options.getContext().updateMessageBlock(floor, message);
        if (attached && chat.contains(element)) {
            const targetTop = top + (above ? element.getBoundingClientRect().height - before.height : 0);
            if (Math.abs(chat.scrollTop - targetTop) > 1) chat.scrollTo({top: targetTop, behavior: 'instant'});
        }
    }
    function preview(message) {
        renderMessage(message);
        // Keep the actual ST nodes, including selection handles, when the
        // editing event leaves the preview and its formatting inputs intact.
        const first = prose?.firstChild;
        return () => first && prose.isConnected && (first === prose.firstChild || options.selecting?.())
            && target.name === message.name && target.is_user === message.is_user && target.is_system === message.is_system;
    }
    // Close visually as soon as local checks pass. Keep the draft and the
    // session alive until the server copy has also been checked.
    async function save(direct = false) {
        if (busy || uncertain) return;
        if (!direct) sync();
        const next = direct ? revisionText({ ...first, body: '' }) : text();
        if (!next.trim()) return failed('请至少保留一段正文。');
        busy = true;
        typing = false;
        if (!direct) {
            modal.setAttribute('aria-busy', 'true');
            body.inert = true;
            notice('');
        }
        const cancel = new AbortController();
        let bar;
        try {
            const writing = session.commit(next, { verbatim: direct, signal: cancel.signal, onPreview: message => {
                const current = preview(message);
                if (modal.open) modal.close();
                bar = offerUndo(writing, cancel);
                return current;
            } });
            const { confirmed } = await writing;
            // ST can resolve saveChat even after an HTTP error. Do not
            // discard the only copy of an edit on that acknowledgement.
            await confirmed;
            if (closed) return;
            busy = false;
            close(Boolean(bar && takeBack === bar));
        } catch (error) {
            if (closed) {
                if (error?.code === 'unknown') options.notify?.('第 ' + floor + ' 层保存未确认，请重新打开聊天核对', 'warning');
                return;
            }
            bar?.();
            if (error?.code === 'cancelled') {
                close();
                return;
            }
            if (direct) {
                close();
                const message = error?.code === 'unknown' ? '删除结果未确认，请重新打开聊天核对'
                    : error?.code === 'unverified' ? '未能核对聊天，未删除，请稍后重试'
                    : error?.code === 'unsubmitted' ? '未能提交删除，请核对原文' : error?.message || '删除未完成';
                options.notify?.(message, 'warning');
                return;
            }
            if (!options.isCurrent() || options.getContext().chat?.[floor] !== target) {
                close();
                options.notify?.(error?.message || '修订未完成', 'warning');
                return;
            }
            if (!modal.open) { options.onReopen?.(); modal.showModal(); }
            discard = false;
            uncertain = error?.code === 'unknown';
            if (uncertain) {
                // Replace can affect text outside the original selection.
                // Keep the whole draft selectable even without clipboard access.
                mode = 'edit';
                fresh = [];
                load(revisionDraft(next, { start: 0, end: next.length }));
                frame.scrollTop = 0;
            }
            nativeNeeded = error?.code === 'native';
            failed(error?.message || '草稿已保留，请稍后重试。', uncertain);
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
            discard = true;
            warning.hidden = true;
            notice('草稿已复制');
        } catch {
            switchTo('edit');
            editor.focus({ preventScroll: true });
            editor.select();
            notice('已选中草稿，请手动复制');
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
        if (next === mode || busy || uncertain) return;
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
        // The first replaced spot scrolls into view (the caret was put there).
        else if (fresh.length) reveal();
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
        if (busy || uncertain) return;
        const chosen = hits.filter(h => picked.has(h));
        if (!chosen.length || composing || replacement === query) return;
        sync();
        const next = replaceRevisionHits(draft, chosen, query, replacement);
        remember();
        typing = false;
        // Back on 改写 the new words show where they went, until the next edit.
        fresh = replacedSpans(draft, chosen, query, replacement);
        load(next, fresh[0]?.[0] ?? 0);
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
        fresh = [];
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
        if (!dirty() || discard) return close();
        discard = true;
        notice('有未保存的修订，再点一次关闭将放弃');
    }
    // Keep the session open while the reader can still reverse the edit.
    function close(keep = false) {
        if (closed) return;
        closed = true;
        lifetime.abort();
        if (!keep) session.close();
        release?.();
        const restoreFocus = modal.open;
        if (restoreFocus) modal.close();
        modal.remove();
        // A late receipt must not steal focus from a new selection.
        if (restoreFocus && element.isConnected && options.getContext().chat?.[floor] === target) {
            if (button?.isConnected) button.focus({ preventScroll: true });
        }
        onClose();
    }
    // Keep the same target during preflight, the confirmed undo window and reversal.
    function offerUndo(writing, cancel) {
        const bar = node('div', null, 'qm-revision-undo');
        bar.setAttribute('role', 'status');
        bar.setAttribute('data-qianmu-transient', '');
        bar.setAttribute('aria-busy', 'true');
        const back = node('button', bar, 'rev-undo-action');
        back.type = 'button';
        const saving = node('span', back, 'rev-saving');
        for (const char of '保存中') node('span', saving, '', char);
        const label = node('span', back, 'rev-back-label', '撤回');
        back.setAttribute('aria-label', '保存中，点击撤回本次修订');
        back.title = '撤回本次修订';
        const watch = new AbortController(), host = options.getContext(), types = host.eventTypes || host.event_types;
        const changes = [types?.CHAT_CHANGED, types?.MESSAGE_DELETED, types?.MESSAGE_SWIPED].filter(Boolean);
        let timer = 0, ended = false, unmount = null, motion = null;
        let remaining = UNDO_TIME, startedAt = 0, hovering = false, focused = false;
        function end() {
            if (ended) return;
            ended = true;
            clearTimeout(timer);
            motion?.cancel();
            watch.abort();
            for (const type of changes) host.eventSource?.removeListener?.(type, end);
            bar.remove();
            unmount?.();
            if (closed) session.close();
            if (takeBack === end) takeBack = null;
        }
        function countdown() {
            if (ended || back.disabled || bar.hasAttribute('aria-busy')) return;
            if (focused || hovering) {
                if (!timer) return;
                remaining = Math.max(0, remaining - win.performance.now() + startedAt);
                clearTimeout(timer);
                timer = 0;
                motion?.pause();
            } else if (!timer) {
                startedAt = win.performance.now();
                timer = setTimeout(end, remaining);
                motion?.play();
            }
        }
        function startClock() {
            if (ended || back.disabled) return;
            back.setAttribute('aria-label', '撤回本次修订');
            bar.removeAttribute('aria-busy');
            if (!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
                const ns = 'http://www.w3.org/2000/svg';
                const outline = doc.createElementNS(ns, 'svg'), rect = doc.createElementNS(ns, 'rect');
                outline.setAttribute('aria-hidden', 'true');
                outline.setAttribute('class', 'rev-undo-clock');
                rect.setAttribute('pathLength', '1');
                rect.setAttribute('width', '100%');
                rect.setAttribute('height', '100%');
                outline.append(rect);
                bar.append(outline);
                motion = rect.animate?.([{strokeDashoffset: '0'}, {strokeDashoffset: '1'}], {duration: UNDO_TIME, fill: 'forwards'});
                motion?.pause();
            }
            countdown();
        }
        function place() {
            const box = chat?.getBoundingClientRect(), top = viewport?.offsetTop || 0, left = viewport?.offsetLeft || 0;
            const from = Math.max(box?.left ?? 0, left), to = Math.min(box?.right ?? Infinity, left + (viewport?.width ?? win.innerWidth));
            const bottom = Math.min(box?.bottom ?? Infinity, top + (viewport?.height ?? win.innerHeight));
            bar.style.left = Math.round(Math.max(from, (from + to - bar.offsetWidth) / 2)) + 'px';
            bar.style.top = Math.round(bottom - bar.offsetHeight - 16) + 'px';
        }
        back.addEventListener('click', async () => {
            if (back.disabled || ended) return;
            back.disabled = true;
            label.textContent = '撤回中';
            back.setAttribute('aria-label', '撤回中');
            back.title = '撤回中';
            undoing = true;
            options.onUndoChange?.();
            cancel.abort();
            bar.setAttribute('aria-busy', 'true');
            clearTimeout(timer);
            motion?.cancel();
            bar.querySelector('.rev-undo-clock')?.remove();
            let started = false;
            try {
                // A tap during preflight cancels the write. Once sent, wait for
                // its receipt before issuing the reverse edit.
                const saved = await writing;
                await saved.confirmed;
                if (ended) return;
                started = true;
                const undone = await session.commit(original, { verbatim: true, onPreview: preview });
                await undone.confirmed;
            } catch (error) {
                if (started) options.notify?.('未能撤回：' + (error?.message || '请核对本层正文'), 'warning');
            } finally {
                undoing = false;
                options.onUndoChange?.();
                end();
            }
        });
        bar.addEventListener('pointerenter', e => { hovering = e.pointerType !== 'touch' && desk(); countdown(); });
        bar.addEventListener('pointerleave', () => { hovering = false; countdown(); });
        bar.addEventListener('focusin', () => { focused = true; countdown(); });
        bar.addEventListener('focusout', () => { focused = false; countdown(); });
        for (const type of changes) host.eventSource?.on?.(type, end);
        win.addEventListener('resize', place, { signal: watch.signal });
        viewport?.addEventListener('resize', place, { signal: watch.signal });
        // A save the read-back could not confirm is reported instead; nothing to take back.
        writing.then(({ confirmed }) => confirmed.then(startClock)).catch(end);
        takeBack = end;
        doc.body.append(bar);
        unmount = mountPortal?.(bar) || null;
        place();
        return end;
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
    if (options.remove) notice('无法精确删除，请核对原文后修改');
    modal.showModal();
    // The dialog itself holds focus: Esc and Tab work, and the soft keyboard
    // stays down until the reader taps the text.
    if (modal.open) modal.focus({ preventScroll: true });
    return controller;
}
