// One traversal, only after the user activates this message. Keep text node
// offsets for caret/Range mapping; never flatten the DOM into a save payload.
const skip = 'button,input,textarea,select,script,style,template,svg,iframe,img,video,audio,details,pre,code,[hidden],[inert],[aria-hidden="true"],[role="button"],[data-qianmu-transient],.sd-storyboard-inline,.sd-tts-inline,.mes_reasoning,.mes_media,.mes_bias';
const block = 'p,div,li,blockquote,tr,h1,h2,h3,h4,h5,h6';
export function revisionDOM(prose) {
    const doc = prose.ownerDocument, view = doc.defaultView;
    const lines = [], nodes = new Map();
    let text = '', parts = [];
    function flush() {
        if (text.trim()) {
            for (const p of parts) p.line = lines.length;
            lines.push({ text });
        }
        text = '';
        parts = [];
    }
    function walk(node) {
        if (node.nodeType === 3) {
            const ranges = [];
            for (const m of node.data.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
                if (!m[0]) continue;
                const part = { start: m.index, end: m.index + m[1].length, offset: text.length };
                ranges.push(part);
                parts.push(part);
                text += m[1];
                if (m[0] !== m[1]) flush();
            }
            nodes.set(node, ranges);
            return;
        }
        if (node.nodeType !== 1 || node.matches(skip)) return;
        const style = view.getComputedStyle(node);
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return;
        const boundary = node.matches(block) || node.tagName === 'BR';
        if (boundary) flush();
        for (const child of node.childNodes) walk(child);
        if (boundary) flush();
    }
    walk(prose);
    flush();
    function point(node, n) {
        const p = nodes.get(node)?.find(r => r.start <= n && n <= r.end);
        return p?.line == null ? null : { line: p.line, n: p.offset + n - p.start };
    }
    function locate(index, range) {
        if (!range) return {};
        const a = point(range.startContainer, range.startOffset), b = point(range.endContainer, range.endOffset);
        if (!a || a.line !== b?.line || !range.collapsed && range.toString() !== lines[a.line].text.slice(a.n, b.n)) return {};
        return index.locate(a.line, a.n, b.n);
    }
    return { lines, locate };
}

export function clickedRange(prose, e) {
    const doc = prose.ownerDocument, selection = doc.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed && prose.contains(selection.getRangeAt(0).commonAncestorContainer))
        return selection.getRangeAt(0);
    const caret = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
    if (!caret) return doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    const range = doc.createRange();
    range.setStart(caret.offsetNode, caret.offset);
    range.collapse(true);
    return range;
}
