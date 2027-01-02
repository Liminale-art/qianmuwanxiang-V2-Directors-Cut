// Revision coordinates are UTF-16 offsets into mes. Rendered content only
// tells which raw lines the reader meant; the editor always edits raw text.
const markup = /<!--[\s\S]*?(?:-->|$)|<(script|style|details|iframe|pre|code|think|status|statusbar|summary|svg|audio|video)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<([a-z][\w:-]*)\b[^>]*?(?:\shidden\b|aria-hidden\s*=\s*["']?true|display\s*:\s*none|visibility\s*:\s*hidden)[^>]*>[\s\S]*?(?:<\/\2\s*>|$)|<[^<>\r\n]+>|\{\{[\s\S]*?(?:\}\}|$)|~~~[\s\S]*?(?:~~~|$)|```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[[^\]\r\n]*\]\([^\r\n)]*\)|(?:^|\n)[ \t]*(?:>+|#{1,6}|[-+*])(?=[ \t])|[*~]+|__+/gi;

// Tags, macros, comments, code and Markdown markers. They stay editable and
// are only tinted in the editor; the reader never sees them as prose.
export function revisionMarks(text) {
    const marks = [];
    for (const m of text.matchAll(markup)) {
        const from = m.index + Number(m[0].startsWith('\n')), to = m.index + m[0].length;
        if (to > from) marks.push([from, to]);
    }
    return marks;
}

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
const lf = text => text.replace(/\r\n?/g, '\n');
function bucket(map, key, item) {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
}
function safeBoundary(text, n) {
    return !(/[\uD800-\uDBFF]/.test(text[n - 1]) && /[\uDC00-\uDFFF]/.test(text[n]));
}

// A source line is matched to a rendered line by its visible text. Markup is
// cut out before comparing, so a tagged or emphasised line still matches.
export function indexRevision(raw, rendered, decode = token => token) {
    const lines = [], sources = new Map(), views = new Map(), marks = revisionMarks(raw);
    const ordered = new Set();
    const visible = rendered.map((r, i) => {
        const view = { text: r.text, i, key: normal(r.text), ordered: !!r.ordered };
        if (view.ordered) ordered.add(view.key);
        bucket(views, view.key, view);
        return view;
    });
    let at = 0;
    for (const match of raw.matchAll(/([^\r\n]*)(\r\n?|\n|$)/g)) {
        if (!match[0]) continue;
        const start = match.index, end = start + match[1].length;
        const line = { start, end, after: start + match[0].length, index: lines.length, pieces: [] };
        let pos = start;
        const add = until => {
            if (until <= pos) return;
            const text = raw.slice(pos, until);
            line.pieces.push({ start: pos, text, display: projection(text, decode) });
        };
        while (at < marks.length && marks[at][1] <= start) at++;
        let limit = at;
        while (limit < marks.length && marks[limit][0] < end) {
            const [x, y] = marks[limit++];
            add(x);
            pos = Math.max(pos, y);
        }
        add(end);
        const flat = line.pieces.map(p => p.display.value).join('');
        line.key = normal(flat);
        // Keep outer comments and their separators outside a whole-line edit.
        // Walk in from each edge, stopping at the first non-comment or prose.
        if (line.key && limit > at) {
            let before = start, after = end;
            for (let k = at; k < limit; k++) {
                const [x, y] = marks[k];
                if (!raw.startsWith('<!--', x) || !raw.endsWith('-->', y) || raw.slice(before, x).trim()) break;
                before = y;
            }
            for (let k = limit - 1; k >= at; k--) {
                const [x, y] = marks[k];
                if (!raw.startsWith('<!--', x) || !raw.endsWith('-->', y) || raw.slice(y, after).trim()) break;
                after = x;
            }
            if (before > start) line.bodyStart = before + raw.slice(before, end).match(/^[ \t]*/)[0].length;
            if (after < end) line.bodyEnd = after - raw.slice(start, after).match(/[ \t]*$/)[0].length;
        }
        line.leading = Number(/^\s/u.test(flat));
        // Keep literal "5. " in ordinary paragraphs. Skip it in coordinates
        // only when an actual <ol> item matches everything after the marker.
        const marker = ordered.size && /^[ \t]*(\d{1,9}\.)[ \t]+/.exec(match[1]);
        if (marker && !views.has(line.key)) {
            const skip = marker[1].length + 1, title = line.key.slice(skip);
            if (ordered.has(title)) {
                line.key = title;
                line.leading += skip;
                line.markerEnd = start + marker[0].length;
            }
        }
        line.flat = projection(flat, t => t);
        lines.push(line);
        bucket(sources, line.key, line);
    }
    // Some Markdown renders show a literal edge of a comment (notably a
    // multi-paragraph comment). Accept only an exact, unique source match
    // including that fragment. Never map points inside the comment to prose.
    const fragments = new Map();
    for (const line of lines) {
        if (!line.key || views.has(line.key) || sources.get(line.key).length !== 1) continue;
        const left = line.bodyStart == null ? '' : normal(raw.slice(line.start, line.bodyStart));
        const right = line.bodyEnd == null ? '' : normal(raw.slice(line.bodyEnd, line.end));
        if (!left && !right) continue;
        const candidates = [];
        for (const prefix of left ? ['', left, left + ' '] : ['']) {
            for (const suffix of right ? ['', right, ' ' + right] : ['']) {
                const key = prefix + line.key + suffix;
                if (views.has(key) && !sources.has(key)) candidates.push({key, skip: prefix.length});
            }
        }
        for (const { key, skip } of candidates) bucket(fragments, key, { line, skip, unique: candidates.length === 1 });
    }
    for (const [key, matches] of fragments) {
        if (matches.length !== 1 || !matches[0].unique || views.get(key).length !== 1) continue;
        const [{ line, skip }] = matches;
        line.proseLength = line.key.length;
        line.skip = skip;
        line.key = key;
        bucket(sources, key, line);
    }
    const shown = lines.filter(l => l.key);
    shown.forEach((line, i) => {
        line.order = i;
        // An extra copy may be hidden by a display regex. Don't guess which
        // copy the reader meant, even if the text happens to match.
        line.visible = views.get(line.key)?.length === sources.get(line.key).length;
        line.unique = sources.get(line.key).length === 1;
    });

    function lineOf(i) {
        const view = visible[i], candidates = sources.get(view?.key);
        if (!candidates?.[0].visible) return null;
        const sameKind = line => view.ordered === Boolean(line.markerEnd);
        if (candidates.length === 1) return sameKind(candidates[0]) ? candidates[0] : null;
        const matches = candidates.filter(l => sameKind(l) && [-1, 1].some(d => visible[i + d]?.key
            && visible[i + d].key === shown[l.order + d]?.key && visible[i + d].key !== view.key));
        return matches.length === 1 ? matches[0] : null;
    }
    // Rendered offset n inside rendered line i, as a raw offset; null when
    // the point can't be placed exactly. Between two runs, a start belongs
    // after the markup and an end before it.
    function place(i, n, end = false) {
        const line = lineOf(i), view = visible[i];
        if (!line) return null;
        const prefix = view.text.slice(0, n).trimStart().replace(/\s+/gu, ' ');
        const offset = Math.min(prefix.length, view.key.length) - (line.skip || 0);
        if (offset < 0 || offset > (line.proseLength ?? view.key.length)) return null;
        const a = line.flat.offsets[offset + line.leading];
        if (a == null) return null;
        const runs = end ? line.pieces : [...line.pieces].reverse();
        let cursor = end ? 0 : line.pieces.reduce((sum, p) => sum + p.display.value.length, 0);
        for (const piece of runs) {
            const length = piece.display.value.length;
            if (!end) cursor -= length;
            const x = a >= cursor && a <= cursor + length ? piece.display.offsets[a - cursor] : null;
            if (x != null && safeBoundary(piece.text, x)) return piece.start + x;
            if (end) cursor += length;
        }
        return null;
    }
    return { raw, lines, marks, views: visible.length, lineOf, place };
}

// Endpoints are { line: rendered line, n, exact }. Matched endpoints cut the
// window at the chosen characters. A selection of whole lines as seen (each
// end at the visible edge of its line, or in content that can't be matched)
// opens those raw lines, markup included. An endpoint that can't be matched
// widens the window to the nearest matched neighbour, so cards and generated
// text the reader touched are always included.
export function revisionWindow(index, a, b) {
    const { raw, lines, marks } = index, whole = { start: 0, end: raw.length, from: 0, to: 0 };
    if (!a || !b || !lines.length) return whole;
    let first = a.exact ? index.lineOf(a.line) : null, last = b.exact ? index.lineOf(b.line) : null;
    let from = first ? index.place(a.line, a.n) : null, to = last ? index.place(b.line, b.n, true) : null;
    const head = from == null ? null : index.place(a.line, 0), tail = to == null ? null : index.place(b.line, Infinity, true);
    const lineEdges = (from == null || head != null && from <= head) && (to == null || tail != null && to >= tail);
    let cutStart = !lineEdges && from != null, cutEnd = !lineEdges && to != null;
    if (!first) {
        let p = null;
        for (let j = a.line - 1; j >= 0 && !p; j--) p = index.lineOf(j);
        first = p ? lines[p.index + 1] : lines[0];
    }
    if (!last) {
        let q = null;
        for (let j = b.line + 1; j < index.views && !q; j++) q = index.lineOf(j);
        last = q ? lines[q.index - 1] : lines.at(-1);
    }
    if (!first || !last || first.index > last.index) return whole;
    let s = first.index, e = last.index;
    while (s < e && !raw.slice(lines[s].start, lines[s].end).trim()) s++;
    while (e > s && !raw.slice(lines[e].start, lines[e].end).trim()) e--;
    if (cutStart && cutEnd && from >= to) cutStart = cutEnd = false;
    let start = cutStart ? from : lines[s].start, end = cutEnd ? to : lines[e].end;
    if (lineEdges && from != null && to != null) {
        if (lines[s].bodyStart <= from) start = lines[s].bodyStart;
        if (lines[e].bodyEnd >= to) end = lines[e].bodyEnd;
    }
    const owner = n => lines.find(l => l.start <= n && n < l.after) || lines.at(-1);
    // Never cut a tag block, comment or fence in half. A cut at a character
    // moves only to the edge of that block; a line edge stays a line edge.
    for (let moved = true; moved;) {
        moved = false;
        for (const [x, y] of marks) {
            if (x < start && start < y) { start = cutStart ? x : owner(x).start; moved = true; }
            if (x < end && end < y) { end = cutEnd ? y : owner(y - 1).end; moved = true; }
        }
    }
    // A cut right beside emphasis markers takes them in when that closes a
    // pair left open inside the window: 「段**重点」 opens as 「段**重点**」.
    const unpaired = mark => (raw.slice(start, end).match(/\*+|~~/g) || []).filter(run => run === mark).length % 2 === 1;
    const after = cutEnd && /^(?:\*+|~~)/.exec(raw.slice(end));
    if (after && unpaired(after[0])) end += after[0].length;
    const before = cutStart && /(?:\*+|~~)$/.exec(raw.slice(0, start));
    if (before && unpaired(before[0])) start -= before[0].length;
    if (from == null || from < start || from > end) from = start;
    if (to == null || to < from || to > end) to = from;
    return { start, end, from, to };
}

// Direct deletion must never inherit the editor's expanded fallback window.
// Require every selected line to match in order. Hidden markup or a cut
// through emphasis is a reason to let the reader review the raw text first.
export function deletionWindow(index, a, b) {
    if (!a?.exact || !b?.exact || a.line > b.line) return null;
    const { raw } = index;
    let start = index.place(a.line, a.n), end = index.place(b.line, b.n, true);
    if (start == null || end == null || start >= end) return null;
    let last = -1;
    for (let i = a.line; i <= b.line; i++) {
        const line = index.lineOf(i);
        if (!line?.unique || line.index <= last) return null;
        if (last >= 0 && raw.slice(index.lines[last].after, line.start).trim()) return null;
        last = line.index;
    }
    // Pair emphasis in source order, including markers just outside a cut.
    // A complete title may be followed by more selected text. A cut through
    // just one side of a pair still needs review in the editor.
    const first = index.lineOf(a.line), final = index.lines[last];
    let open = null;
    for (const [x, y] of index.marks) {
        if (y <= first.start) continue;
        if (x >= final.end) break;
        const token = raw.slice(x, y);
        if (!/^(?:\*{1,3}|~~|__)$/.test(token)) {
            if (x < end && y > start) return null;
            continue;
        }
        if (!open) { open = {x, y, token}; continue; }
        if (token !== open.token || /[\r\n]/.test(raw.slice(open.y, x))) return null;
        if (start <= open.y && end >= x) {
            if (start === open.y) start = open.x;
            if (end === x) end = y;
        } else if ((start < open.y && end > open.x) || (start < y && end > x)) return null;
        open = null;
    }
    if (open && open.x < end && open.y > start) return null;
    // A complete list heading takes its generated number, never a partial word.
    if (start === first.markerEnd && !raw.slice(end, first.end).trim()) start = first.start;
    if (start <= final.start && end < final.end && !raw.slice(end, final.end).trim()) end = final.end;
    const body = raw.slice(start, end);
    if (!body.trim() || /[<>{}]/.test(body)) return null;
    const scope = { start, end, from: start, to: end };
    const remaining = revisionText({ ...revisionDraft(raw, scope), body: '' });
    return hasRevisionBody(remaining) ? scope : null;
}

export function hasRevisionBody(text) {
    return !!text.replace(/<!--[\s\S]*?(?:-->|$)/g, '').trim();
}

// The editor shows `body` with LF line breaks. Outside it, the raw text is
// kept verbatim, including other newline styles and hidden content.
export function revisionDraft(raw, { start, end }) {
    const source = raw.slice(start, end);
    return { head: raw.slice(0, start), body: lf(source), tail: raw.slice(end), source };
}

export function revisionText({ head, body, tail, source }) {
    let middle = body === lf(source) ? source
        : /\r\n/.test(source) && !/\r(?!\n)|(?<!\r)\n/.test(source) ? body.replace(/\n/g, '\r\n') : body;
    // Clearing a window of whole lines deletes them together with one
    // separator; clearing part of a line leaves the line break alone.
    if (!middle.trim() && (head || tail) && (!head || /[\r\n]$/.test(head)) && (!tail || /^[\r\n]/.test(tail))) {
        middle = '';
        // Keep the wider paragraph break when joining neighbours. Removing
        // the last line of a list item must not pull the next paragraph into it.
        const before = head.match(/[\r\n]+$/)?.[0] || '', after = tail.match(/^[\r\n]+/)?.[0] || '';
        if (before && tail.length > after.length && lf(before).length < lf(after).length) {
            head = head.slice(0, -before.length);
        } else {
            tail = tail.slice(after.length);
            if (!tail && before) head = head.slice(0, -before.length);
        }
    }
    return head + middle + tail;
}

// Hits over head + body + tail. A query has no line break and the three parts
// meet at line breaks, so a hit never spans two parts.
export function revisionHits(text, query, marks = revisionMarks(text)) {
    const hits = [];
    if (!query.trim() || /[\r\n]/.test(query)) return hits;
    let k = 0;
    for (let n = 0; (n = text.indexOf(query, n)) !== -1; n += query.length) {
        if (!safeBoundary(text, n) || !safeBoundary(text, n + query.length)) continue;
        const to = n + query.length;
        while (k < marks.length && marks[k][1] <= n) k++;
        hits.push({ from: n, to, markup: k < marks.length && marks[k][0] < to });
    }
    return hits;
}

// Where the new words sit in the edited window (body) after replaceRevisionHits
// with the same hits, in body offsets. Hits outside the window are not shown
// there; a deletion leaves nothing to point at.
export function replacedSpans(draft, hits, query, replacement) {
    if (!replacement) return [];
    const start = draft.head.length, end = start + draft.body.length, shift = replacement.length - query.length;
    const spans = [];
    for (const hit of hits) {
        if (hit.from < start || hit.to > end) continue;
        const from = hit.from - start + spans.length * shift;
        spans.push([from, from + replacement.length]);
    }
    return spans;
}

export function replaceRevisionHits(draft, hits, query, replacement) {
    const parts = [draft.head, draft.body, draft.tail], text = parts.join('');
    if (hits.some(h => text.slice(h.from, h.to) !== query)) throw Error('请重新查找');
    const bounds = [parts[0].length, parts[0].length + parts[1].length];
    const out = ['', '', ''];
    let cursor = 0, part = 0;
    const flush = until => {
        while (part < 2 && until >= bounds[part]) {
            out[part] += text.slice(cursor, bounds[part]);
            cursor = bounds[part++];
        }
        out[part] += text.slice(cursor, until);
        cursor = until;
    };
    for (const hit of hits) {
        if (hit.from < cursor) throw Error('请重新查找');
        flush(hit.from);
        out[part] += replacement;
        cursor = hit.to;
    }
    flush(text.length);
    return { ...draft, head: out[0], body: out[1], tail: out[2] };
}
