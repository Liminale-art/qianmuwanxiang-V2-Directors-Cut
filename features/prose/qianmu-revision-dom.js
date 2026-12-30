// One traversal, only after the user opens the editor. Keep text node offsets
// to map a selection; never flatten the DOM into a save payload.
const skip = 'button,input,textarea,select,script,style,template,svg,iframe,img,video,audio,details,pre,code,[hidden],[inert],[aria-hidden="true"],[role="button"],[data-qianmu-transient],.sd-storyboard-inline,.sd-tts-inline,.mes_reasoning,.mes_media,.mes_bias';
const block = 'p,div,li,blockquote,tr,h1,h2,h3,h4,h5,h6';

export function revisionDOM(prose) {
    const view = prose.ownerDocument.defaultView;
    const lines = [], order = [];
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
            order.push({ node, ranges });
            return;
        }
        if (node.nodeType !== 1) return;
        // A paragraph selection can start before our empty indentation or
        // end after the next gap. They have no source characters. Never skip
        // actual hidden content or an arbitrary aria-hidden element this way.
        if (!node.hasChildNodes() && node.matches('span[aria-hidden="true"]')
            && (node.matches('br[data-sd-prose-break="1"] + span[data-sd-prose-gap="1"]')
                || node.matches('br[data-sd-prose-break="1"] + span[data-sd-prose-gap="1"] + span[data-sd-prose-indent="1"]'))) return;
        const style = view.getComputedStyle(node);
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return;
        // Content the source can't be matched to: a selection that starts or
        // ends here widens to the neighbouring lines.
        if (node.matches(skip)) {
            order.push({ node, gap: true, next: lines.length, prev: lines.length - 1 + Number(Boolean(text.trim())) });
            return;
        }
        const boundary = node.matches(block) || node.tagName === 'BR';
        if (boundary) flush();
        const first = lines.length;
        for (const child of node.childNodes) walk(child);
        if (boundary) flush();
        // The browser paints an ordered list marker outside the selectable
        // text. Only the first rendered line of the item owns that marker.
        if (node.tagName === 'LI' && node.parentElement?.tagName === 'OL' && lines[first]) lines[first].ordered = true;
    }
    walk(prose);
    flush();

    // The selection as two endpoints { line, n, exact }, or null outside prose.
    function endpoints(range) {
        if (!range || range.collapsed || !prose.contains(range.commonAncestorContainer)) return [null, null];
        let first = null, last = null;
        for (const entry of order) {
            if (!range.intersectsNode(entry.node)) continue;
            if (entry.gap) {
                first ||= { line: entry.next, exact: false };
                last = { line: entry.prev, exact: false };
                continue;
            }
            const node = entry.node;
            const a = node === range.startContainer ? range.startOffset : 0;
            const b = node === range.endContainer ? range.endOffset : node.length;
            const hit = entry.ranges.filter(p => p.line != null && Math.max(a, p.start) < Math.min(b, p.end)
                && node.data.slice(Math.max(a, p.start), Math.min(b, p.end)).trim());
            if (!hit.length) continue;
            const p = hit[0], q = hit.at(-1);
            first ||= { line: p.line, n: p.offset + Math.max(0, a - p.start), exact: true };
            last = { line: q.line, n: q.offset + Math.min(b, q.end) - q.start, exact: true };
        }
        return [first, last];
    }
    return { lines, endpoints };
}
