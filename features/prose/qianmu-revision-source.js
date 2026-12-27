// Revision coordinates are UTF-16 offsets into mes. Rendered content supplies
// evidence for locating a range, never the bytes to put back in the chat.
const protectedText = /<!--[\s\S]*?(?:-->|$)|<(script|style|details|iframe|pre|code|think|status|statusbar|summary|svg|audio|video)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<([a-z][\w:-]*)\b[^>]*?(?:\shidden\b|aria-hidden\s*=\s*["']?true|display\s*:\s*none|visibility\s*:\s*hidden)[^>]*>[\s\S]*?(?:<\/\2\s*>|$)|<[^<>\r\n]+>|\{\{[\s\S]*?(?:\}\}|$)|~~~[\s\S]*?(?:~~~|$)|```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[[^\]\r\n]*\]\([^\r\n)]*\)|(?:^|\n)[ \t]*(?:>+|#{1,6}|[-+*])(?=[ \t])|[*~]+|__+/gi;

function projection(text, decode) {
    const offsets = [0];
    let value = '';
    for (const m of text.matchAll(/&(?:#\d+|#x[\da-f]+|[a-z]+);|\s+|./giu)) {
        const token = m[0], part = token.startsWith('&') ? decode(token) : token;
        const display = /^\s+$/u.test(part) ? ' ' : part;
        for (let i = 0; i < display.length; i++) {
            value += display[i];
            offsets.push(i === display.length - 1 ? m.index + token.length
                : part === token ? m.index + i + 1 : null);
        }
    }
    return { value, offsets };
}

const normal = text => text.replace(/\s+/gu, ' ').trim();
function bucket(map, key, item) {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
}

// Each paragraph owns its original line ending. Edits are confined to plain
// runs, so hidden regions, tags and unrelated newline styles survive verbatim.
export function indexRevision(raw, rendered, decode = token => token) {
    const lines = [], pieces = [], sources = new Map(), views = new Map();
    const locks = [...raw.matchAll(protectedText)].map(m => [m.index + Number(m[0].startsWith('\n')), m.index + m[0].length]);
    let at = 0;
    for (const match of raw.matchAll(/([^\r\n]*)(\r\n?|\n|$)/g)) {
        if (!match[0]) continue;
        const start = match.index, end = start + match[1].length;
        const line = { start, end, after: start + match[0].length, number: lines.length + 1, pieces: [], locked: false };
        let pos = start;
        function add(until) {
            if (until <= pos) return;
            const text = raw.slice(pos, until), display = projection(text, decode);
            const piece = { start: pos, end: until, text, display, line, id: pieces.length };
            pieces.push(piece);
            line.pieces.push(piece);
        }
        while (at < locks.length && locks[at][1] <= start) at++;
        for (let k = at; k < locks.length && locks[k][0] < end; k++) {
            const [from, to] = locks[k];
            add(from);
            const syntax = raw.slice(from, to);
            // Pure Markdown delimiters belong to this paragraph. Never extend
            // deletion across a tag, opaque region, image or macro.
            if (from < start || to > end || !/^[ \t]*(?:[*~_]+|>+|#{1,6}|[-+])$/.test(syntax)) line.locked = true;
            pos = Math.max(pos, to);
        }
        add(end);
        const flat = line.pieces.map(p => p.display.value).join('');
        line.key = normal(flat);
        line.leading = flat.length - flat.trimStart().length;
        line.flat = projection(flat, t => t);
        lines.push(line);
        bucket(sources, line.key, line);
    }
    const visible = rendered.map((r, i) => {
        const view = { ...r, i, key: normal(r.text) };
        bucket(views, view.key, view);
        return view;
    });
    const shown = lines.filter(l => l.key);
    shown.forEach((line, i) => {
        line.order = i;
        // An extra copy may be hidden by a display regex. Don't guess which
        // one is safe for bulk editing, even if the text happens to match.
        line.visible = views.get(line.key)?.length === sources.get(line.key).length;
    });

    function locate(i, from, to) {
        const view = visible[i], candidates = sources.get(view?.key) || [];
        if (!view || from < 0 || to < from || to > view.text.length || !candidates.length) return {};
        let line = candidates[0];
        if (!line.visible) return { candidates };
        if (candidates.length > 1) {
            const matches = candidates.filter(l => [-1, 1].some(d => visible[i + d]?.key
                && visible[i + d].key === shown[l.order + d]?.key && visible[i + d].key !== view.key));
            if (matches.length !== 1) return { candidates };
            line = matches[0];
        }
        const mapped = n => {
            const prefix = view.text.slice(0, n).trimStart().replace(/\s+/gu, ' ');
            return line.flat.offsets[Math.min(prefix.length, view.key.length) + Number(line.leading > 0)];
        };
        const a = mapped(from), b = mapped(to);
        let cursor = 0;
        for (const piece of line.pieces) {
            const x = piece.display.offsets[a - cursor], y = piece.display.offsets[b - cursor];
            cursor += piece.display.value.length;
            if (x == null || y == null || !piece.text.trim() || from !== to && x === y) continue;
            if (from === to && !safeBoundary(piece.text, x)) return { piece, from: x - 1, to: x - 1 };
            if (safeBoundary(piece.text, x) && safeBoundary(piece.text, y)) return { piece, from: x, to: y };
        }
        return { candidates };
    }
    return { raw, lines, pieces, locate };
}

function safeBoundary(text, n) {
    return !(/[\uD800-\uDBFF]/.test(text[n - 1]) && /[\uDC00-\uDFFF]/.test(text[n]));
}

export function revisionHits(index, draft, query) {
    const hits = [];
    if (!query.trim()) return hits;
    for (const piece of index.pieces) {
        if (!piece.line.visible || draft.removed.has(piece.line)) continue;
        const text = draft.values.get(piece) ?? piece.text;
        for (let n = 0; (n = text.indexOf(query, n)) !== -1; n += query.length) {
            if (safeBoundary(text, n) && safeBoundary(text, n + query.length))
                hits.push({ piece, from: n, to: n + query.length, text });
        }
    }
    return hits;
}

// Hits are ordered and non-overlapping. Assemble from a frozen snapshot once,
// even when the replacement contains the query or literal "$&".
export function replaceRevisionHits(draft, hits, replacement) {
    let previous, cursor;
    const values = new Map(draft.values);
    for (const hit of hits) {
        const { piece, from, to, text } = hit;
        if ((draft.values.get(piece) ?? piece.text) !== text || draft.removed.has(piece.line)) throw Error('请重新查找');
        if (piece !== previous) {
            if (previous) values.set(previous, values.get(previous) + (draft.values.get(previous) ?? previous.text).slice(cursor));
            cursor = 0;
            previous = piece;
            values.set(piece, '');
        }
        if (from < cursor) throw Error('请重新查找');
        values.set(piece, values.get(piece) + text.slice(cursor, from) + replacement);
        cursor = to;
    }
    if (previous) values.set(previous, values.get(previous) + (draft.values.get(previous) ?? previous.text).slice(cursor));
    return { ...draft, values };
}

export function revisionText({ raw, lines }, draft) {
    let text = '', cursor = 0;
    for (const line of lines) {
        if (draft.removed.has(line)) {
            if (line.locked) throw Error('这一段含有其他内容');
            text += raw.slice(cursor, line.start);
            cursor = line.after;
            continue;
        }
        for (const p of line.pieces) {
            if (!draft.values.has(p)) continue;
            text += raw.slice(cursor, p.start) + draft.values.get(p);
            cursor = p.end;
        }
    }
    return text + raw.slice(cursor);
}
