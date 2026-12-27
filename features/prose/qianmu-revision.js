import { indexRevision, revisionHits, replaceRevisionHits, revisionText } from './qianmu-revision-source.js';
import { revisionDOM, clickedRange } from './qianmu-revision-dom.js';
import { openRevisionSession } from './qianmu-revision-save.js';

const empty = () => ({ values: new Map(), removed: new Set() });
const textOf = (draft, p) => draft.values.get(p) ?? p.text;
const excerpt = (text, width = 42) => text.length > width ? text.slice(0, width) + '…' : text;

export function openRevision(options) {
    const { element, button, range, floor, onClose, mountPortal } = options;
    const doc = element.ownerDocument, win = doc.defaultView, viewport = win.visualViewport;
    const prose = element.querySelector('.mes_text'), chat = element.closest('#chat');
    const top = chat.scrollTop, session = openRevisionSession(options, floor);
    const dom = revisionDOM(prose);
    const decoder = doc.createElement('textarea');
    const index = indexRevision(session.original, dom.lines, token => {
        // Only a single &name; or numeric reference can reach this decoder.
        decoder.innerHTML = token;
        return decoder.value;
    });
    const lifetime = new AbortController(), signal = lifetime.signal;
    const modal = doc.createElement('dialog'), strip = doc.createElement('div');
    modal.className = 'qm-revision';
    modal.setAttribute('aria-label', '修订本层正文');
    strip.className = 'qm-revision qm-revision-pick';
    const history = [];
    let draft = empty(), saved = false, closed = false, busy = false, uncertain = false;
    let current, editor, release, picking = false, discard = false, query = '', replacement = '', back, active;
    const dirty = () => draft.removed.size > 0 || [...draft.values].some(([p, text]) => p.text !== text);
    const hasBody = () => index.pieces.some(p => !draft.removed.has(p.line) && value(p).trim());
    const value = p => textOf(draft, p);
    const available = p => p.text.trim() && !draft.removed.has(p.line);
    const first = () => index.pieces.find(p => available(p) && p.line.visible);
    function remember() {
        if (history.length >= 30) history.shift();
        history.push({ draft, current });
        draft = { values: new Map(draft.values), removed: new Set(draft.removed) };
    }

    function node(tag, parent, text, className) {
        const el = doc.createElement(tag);
        if (className) el.className = className;
        if (text != null) el.textContent = text;
        parent.append(el);
        return el;
    }
    function action(parent, label, fn, className) {
        const el = node('button', parent, label, className);
        el.type = 'button';
        el.onclick = () => {
            if (busy || closed) return;
            try { fn(); } catch { notice('请重新核对当前楼层'); }
        };
        return el;
    }
    function fit() {
        const root = picking ? strip : modal;
        root.style.setProperty('--rev-height', (viewport?.height ?? win.innerHeight) + 'px');
        root.style.setProperty('--rev-top', (viewport?.offsetTop || 0) + 'px');
    }
    function close() {
        if (closed) return;
        closed = true;
        lifetime.abort();
        session.close();
        release?.();
        if (modal.open) modal.close();
        modal.remove();
        strip.remove();
        if (element.isConnected && options.getContext().chat?.[floor] === target) {
            button.focus({ preventScroll: true });
            chat.scrollTop = top;
        }
        onClose();
    }
    function requestClose() {
        if (busy) return;
        if (picking || saved || !dirty() || discard) return close();
        discard = true;
        notice('有未保存的修订，再点一次关闭将放弃草稿');
    }
    function notice(text) {
        if (status) status.textContent = text;
    }
    const target = options.getContext().chat[floor];
    let status, body, footer, header;
    function frame(label, previous) {
        picking = false;
        prose.classList.remove('qm-revision-target');
        discard = false;
        back = previous;
        editor = null;
        if (!modal.isConnected) {
            release?.();
            strip.remove();
            doc.body.append(modal);
            release = mountPortal(modal);
        }
        fit();
        modal.replaceChildren();
        header = node('header', modal);
        if (back) action(header, '返回', back);
        node('strong', header, label);
        node('span', header, '第 ' + floor + ' 层', 'rev-muted');
        action(header, '关闭', requestClose, 'rev-close');
        body = node('section', modal);
        status = node('div', modal, '', 'rev-status');
        status.setAttribute('role', 'status');
        footer = node('footer', modal);
        if (!modal.open) modal.showModal();
        active = label;
    }
    function undo() {
        if (!history.length) return;
        ({ draft, current } = history.pop());
        edit(current);
    }
    function previous() { current ? edit(current) : paragraphs(); }
    function tools() {
        action(footer, '撤销', undo).disabled = !history.length;
        const save = action(footer, '保存', () => saveChanges(false), 'rev-primary');
        save.disabled = !dirty();
        return save;
    }
    function neighbor(container, line) {
        if (line?.visible && !draft.removed.has(line)) node('p', container,
            excerpt(line.pieces.map(value).join('')), 'rev-context');
    }
    function around(piece) {
        const row = piece.line.pieces, at = row.indexOf(piece);
        return [row.slice(0, at).map(value).join(''), row.slice(at + 1).map(value).join('')];
    }
    function edit(piece, start = 0, end = start, message = '') {
        if (!piece || !available(piece)) return paragraphs();
        current = piece;
        frame('修订');
        const nav = node('nav', body);
        action(nav, '第 ' + piece.line.number + ' 段', () => paragraphs());
        action(nav, '替换', () => {
            query = editor.value.slice(editor.selectionStart, editor.selectionEnd) || query;
            replace();
        }, 'rev-link');
        const [left, right] = around(piece);
        if (left.trim()) node('p', body, left.slice(-70), 'rev-context');
        else neighbor(body, index.lines[piece.line.number - 2]);
        editor = node('textarea', body);
        editor.setAttribute('aria-label', '本段原文');
        editor.value = value(piece);
        editor.spellcheck = false;
        if (right.trim()) node('p', body, excerpt(right, 70), 'rev-context');
        else neighbor(body, index.lines[piece.line.number]);
        const remove = action(footer, '删所选', () => {
            if (editor.selectionStart === editor.selectionEnd) return;
            typing = false;
            editor.setRangeText('', editor.selectionStart, editor.selectionEnd, 'start');
            sync();
            editor.focus({ preventScroll: true });
            typing = false;
        });
        const removeLine = action(footer, '删本段', () => {
            remember();
            draft.removed.add(piece.line);
            const next = index.pieces.slice(piece.id + 1).find(p => p.line.visible && available(p)) || first();
            if (next) edit(next, 0, 0, '已删第 ' + piece.line.number + ' 段，尚未保存');
            else paragraphs();
        });
        removeLine.disabled = piece.line.locked || !index.pieces.some(p => available(p) && p.line.visible && p.line !== piece.line && value(p).trim());
        const save = tools(), revert = save.previousElementSibling;
        let typing = false;
        function sync() {
            if (!typing) remember();
            typing = true;
            discard = false;
            draft.values.set(piece, editor.value);
            notice('');
            revert.disabled = false;
            save.disabled = !dirty();
            remove.disabled = editor.selectionStart === editor.selectionEnd;
        }
        editor.oninput = sync;
        editor.onblur = () => { typing = false; };
        editor.onselect = editor.onkeyup = editor.onpointerup = () => {
            remove.disabled = editor.selectionStart === editor.selectionEnd;
        };
        editor.addEventListener('selectionchange', editor.onselect);
        remove.onpointerdown = e => e.preventDefault();
        notice(message);
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(start, end);
        remove.disabled = start === end;
        if (start) {
            const mirror = editor.cloneNode();
            mirror.value = editor.value.slice(0, start);
            mirror.style.cssText = 'position:absolute;visibility:hidden;height:0;min-height:0;width:' + editor.clientWidth + 'px';
            body.append(mirror);
            editor.scrollTop = Math.max(0, mirror.scrollHeight - editor.clientHeight / 2);
            mirror.remove();
        }
    }
    function paragraphs(candidates) {
        frame('选择原文', current ? () => edit(current) : null);
        const list = node('div', body, null, 'rev-list');
        const selected = new Set(candidates);
        const rows = index.pieces.filter(p => available(p) && (!selected.size || selected.has(p.line)));
        if (!rows.length) {
            node('p', list, '没有可独立修订的原文');
            action(footer, '转原生编辑', openNative);
        }
        pageRows(list, rows, p => {
            const item = action(list, '', () => edit(p), 'rev-row');
            node('span', item, p.line.number, 'rev-number');
            node('span', item, excerpt(value(p), 100));
        });
        action(footer, '替换', replace);
        tools();
        list.querySelector('button')?.focus({ preventScroll: true });
    }
    function pageRows(list, rows, render) {
        let shown = 0;
        function more() {
            const end = Math.min(shown + 60, rows.length);
            while (shown < end) render(rows[shown], shown++);
            if (shown < rows.length) {
                const load = action(list, '显示更多', () => { load.remove(); more(); });
            }
        }
        more();
    }
    function replace() {
        frame('多处替换', previous);
        const fields = node('div', body, null, 'rev-fields');
        function field(label, text) {
            const row = node('label', fields);
            node('span', row, label, 'rev-muted');
            const input = node('input', row);
            input.type = 'text';
            input.autocomplete = 'off';
            input.value = text;
            return input;
        }
        const find = field('查找', query), into = field('替换为', replacement);
        const controls = node('nav', body), count = node('span', controls, '', 'rev-muted');
        const toggle = action(controls, '全选', () => {
            checked = checked.size === hits.length ? new Set() : new Set(hits);
            for (const row of list.querySelectorAll('[data-hit]')) row.setAttribute('aria-pressed', String(checked.has(hits[row.dataset.hit])));
            update();
        });
        const list = node('div', body, null, 'rev-list');
        let hits = [], checked = new Set(), composing = false;
        const apply = action(footer, '', () => {
            const selected = hits.filter(h => checked.has(h));
            if (!selected.length || composing) return;
            const next = replaceRevisionHits(draft, selected, replacement), hit = selected[0];
            remember();
            draft = next;
            edit(hit.piece, hit.from, hit.from + replacement.length, '已改 ' + selected.length + ' 处，尚未保存');
        }, 'rev-primary');
        function update() {
            count.textContent = '已选 ' + checked.size + ' / ' + hits.length + ' 处';
            toggle.textContent = checked.size && checked.size === hits.length ? '取消全选' : '全选';
            toggle.disabled = !hits.length;
            apply.textContent = !hits.length ? '替换' : (replacement ? '替换 ' : '删除 ') + checked.size + ' 处';
            apply.disabled = !checked.size || replacement === query || composing;
        }
        function refresh() {
            if (composing) return;
            const changed = query !== find.value;
            replacement = into.value;
            query = find.value;
            if (changed || !hits.length) {
                hits = revisionHits(index, draft, query);
                checked = new Set(hits);
            }
            update();
            list.replaceChildren();
            if (changed) list.scrollTop = 0;
            if (!hits.length) node('p', list, query.trim() ? '可核对的正文里没有匹配' : '输入要查找的字句');
            pageRows(list, hits, (hit, i) => {
                const { piece, from, to, text } = hit;
                const row = action(list, '', () => {
                    if (checked.has(hit)) checked.delete(hit);
                    else checked.add(hit);
                    row.setAttribute('aria-pressed', String(checked.has(hit)));
                    update();
                }, 'rev-row');
                row.dataset.hit = String(i);
                row.setAttribute('aria-pressed', String(checked.has(hit)));
                node('span', row, piece.line.number, 'rev-number');
                const sample = node('span', row);
                const [left, right] = around(piece);
                const prefix = left + text.slice(0, from);
                sample.append((prefix.length > 15 ? '…' : '') + prefix.slice(-15));
                node('del', sample, query);
                if (replacement) node('ins', sample, replacement);
                sample.append(excerpt(text.slice(to) + right, 15));
            });
        }
        for (const input of [find, into]) {
            input.oninput = refresh;
            input.oncompositionstart = () => { composing = true; update(); };
            input.oncompositionend = () => { composing = false; refresh(); };
        }
        refresh();
        (query ? into : find).focus({ preventScroll: true });
    }
    function openNative() {
        session.check();
        const entry = element.querySelector('.mes_edit');
        if (!entry || doc.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea')) return notice('请先结束原生编辑');
        if (options.getContext().isGenerating?.()) return notice('请等生成结束');
        if (dirty() && !discard) {
            discard = true;
            notice('请先复制需要的草稿，再点一次转到原生编辑');
            return;
        }
        const offset = (current?.start || 0) + Math.min(editor?.selectionStart || 0, current?.text.length || 0);
        close();
        entry.click();
        win.requestAnimationFrame(() => {
            const area = element.querySelector('.edit_textarea');
            if (area?.value === session.original.replace(/\r\n?/g, '\n')) {
                area.focus();
                const n = session.original.slice(0, offset).replace(/\r\n?/g, '\n').length;
                area.setSelectionRange(n, n);
            }
        });
    }
    async function saveChanges(revert) {
        if (busy || uncertain) return;
        if (!revert && !hasBody()) return notice('请至少保留一段正文');
        busy = true;
        modal.setAttribute('aria-busy', 'true');
        body.inert = true;
        notice(revert ? '正在撤销…' : '正在保存…');
        try {
            await session.commit(revert ? session.original : revisionText(index, draft));
            if (closed) return;
            saved = true;
            frame(revert ? '已撤销修订' : '已保存');
            node('p', body, excerpt(revert ? session.original : revisionText(index, draft), 120), 'rev-preview');
            if (!revert) action(footer, '撤销本次', () => saveChanges(true));
            action(footer, '完成', close, 'rev-primary').focus();
        } catch (error) {
            if (closed) return;
            notice(error.message);
            if (error.code === 'unknown') {
                uncertain = true;
                saved = false;
                footer.replaceChildren();
                body.replaceChildren();
                for (const [label, text] of [['保存前', revert ? revisionText(index, draft) : session.original],
                    ['待保存', revert ? session.original : revisionText(index, draft)]]) {
                    node('p', body, label);
                    const copy = node('textarea', body);
                    copy.readOnly = true;
                    copy.value = text;
                    copy.setAttribute('aria-label', label);
                }
            } else if (error.code === 'native' && !footer.querySelector('.rev-native')) {
                action(footer, '转原生编辑', openNative, 'rev-native');
            }
        } finally {
            busy = false;
            modal.removeAttribute('aria-busy');
            body.inert = false;
        }
    }
    function position(range) {
        const { piece, from, to, candidates } = dom.locate(index, range);
        if (!piece) {
            paragraphs(candidates);
            notice('请点选要修订的原文');
        }
        else edit(piece, from, to);
    }
    function pick() {
        picking = true;
        doc.body.append(strip);
        release = mountPortal(strip);
        fit();
        node('strong', strip, '点正文修订');
        doc.addEventListener('pointerdown', e => {
            if (picking && !strip.contains(e.target) && !element.contains(e.target)) close();
        }, { capture: true, signal });
        action(strip, '选段', () => paragraphs());
        action(strip, '替换', replace);
        action(strip, '取消', close);
        prose.classList.add('qm-revision-target');
        signal.addEventListener('abort', () => prose.classList.remove('qm-revision-target'));
        prose.addEventListener('click', event => {
            if (!picking || event.target.closest('button, a, input, [role=button]')) return;
            event.preventDefault();
            event.stopPropagation();
            try { session.check(); }
            catch { close(); options.notify?.('聊天或回复已变化，请重新打开修订', 'warning'); return; }
            position(clickedRange(prose, event));
        }, { signal, capture: true });
        strip.querySelector('button').focus({ preventScroll: true });
    }
    win.addEventListener('resize', fit, { signal });
    viewport?.addEventListener('resize', fit, { signal });
    viewport?.addEventListener('scroll', fit, { signal });
    doc.addEventListener('keydown', e => {
        if (e.key === 'Escape' && picking) close();
    }, { signal });
    modal.oncancel = e => { e.preventDefault(); if (!busy) (back || requestClose)(); };
    modal.onkeydown = e => {
        e.stopPropagation();
        if (e.isComposing || busy) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (active === '修订' && dirty()) saveChanges(false);
        }
    };
    if (range) position(range);
    else pick();
    return { close, focus: () => (editor || (picking ? strip : modal).querySelector('button'))?.focus() };
}
