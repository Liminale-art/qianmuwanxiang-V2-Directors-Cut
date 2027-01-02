import test from 'node:test';
import assert from 'node:assert/strict';
import { indexRevision, revisionWindow, deletionWindow, revisionDraft, revisionText, revisionMarks, revisionHits, replaceRevisionHits, replacedSpans } from '../features/prose/qianmu-revision-source.js';

const build = (raw, rendered = raw) => indexRevision(raw, rendered.split(/\r\n?|\n/).filter(t => t.trim()).map(text => ({ text })), s => s === '&amp;' ? '&' : s);
const at = (line, n) => ({ line, n, exact: true });
const slice = (index, a, b) => {
    const w = revisionWindow(index, a, b);
    return { ...w, text: index.raw.slice(w.start, w.end), picked: index.raw.slice(w.from, w.to) };
};

test('a rendered offset maps back across entities, emoji, collapsed spaces and emphasis markers', () => {
    const index = build('>  春🌿 &amp;   **微风**。', '春🌿 & 微风。');
    assert.equal(index.raw.slice(index.place(0, 6), index.place(0, 8, true)), '微风');
    assert.equal(index.lineOf(0).index, 0);
});

test('ambiguous, hidden-duplicate and display-rewritten lines are never guessed', () => {
    assert.equal(build('甲\n甲').lineOf(0), null);
    assert.equal(build('同文\n同文', '同文').lineOf(0), null);
    assert.equal(build('原句', '美化后').lineOf(0), null);
    assert.equal(build('起\n同文\n承\n转\n同文\n合').lineOf(4).index, 4);
});

test('a selection opens exactly the chosen characters; whole lines as seen open the raw lines with their markup', () => {
    const raw = '第一段\n\n第二段**重点**\n\n第三段\n\n第四段';
    const index = build(raw, '第一段\n第二段重点\n第三段\n第四段');
    // Across paragraphs, cut at both characters.
    const w = slice(index, at(1, 1), at(2, 2));
    assert.equal(w.text, '二段**重点**\n\n第三');
    assert.equal(w.picked, w.text);
    // Inside one paragraph: only those words, emphasis markers left outside.
    assert.equal(slice(index, at(1, 3), at(1, 5)).text, '重点');
    assert.equal(slice(index, at(1, 1), at(1, 4)).text, '二段**重');
    // A whole paragraph, as seen: the whole raw line, both markers included.
    assert.equal(slice(index, at(1, 0), at(1, 5)).text, '第二段**重点**');
    assert.equal(slice(index, at(0, 0), at(1, 5)).text, '第一段\n\n第二段**重点**');
    // Reaching only one line edge is still a cut at the characters; markers
    // right at a cut come along only to close a pair opened inside.
    assert.equal(slice(index, at(1, 2), at(1, 5)).text, '段**重点**');
    assert.equal(slice(index, at(0, 0), at(1, 2)).text, '第一段\n\n第二');
    const bold = build('甲**重点**乙 *轻声*', '甲重点乙 轻声');
    assert.equal(slice(bold, at(0, 1), at(0, 4)).text, '**重点**乙');
    assert.equal(slice(bold, at(0, 1), at(0, 3)).text, '重点');
    assert.equal(slice(bold, at(0, 2), at(0, 7)).text, '点**乙 *轻声*');
});

test('an endpoint in a card or generated text widens to the nearest matched neighbour', () => {
    const raw = '开头\n<status>HP 10</status>\n正文一\n正文二\n结尾';
    const index = build(raw, '开头\n状态卡\n正文一\n正文二\n结尾');
    const w = slice(index, at(1, 0), at(2, 3));
    assert.equal(w.text, '<status>HP 10</status>\n正文一');
    assert.equal(w.from, w.start);
    // A skipped element at the start: { line: next rendered line, exact: false }.
    assert.equal(slice(index, { line: 2, exact: false }, at(3, 3)).text, '<status>HP 10</status>\n正文一\n正文二');
    // The matched end still cuts at its character.
    assert.equal(slice(index, { line: 2, exact: false }, at(3, 1)).text, '<status>HP 10</status>\n正文一\n正');
    // Nothing matched at all on one side: run to the edge of the message.
    assert.equal(slice(index, at(3, 0), { line: 4, exact: false }).text, '正文二\n结尾');
    assert.equal(slice(index, at(3, 1), { line: 4, exact: false }).text, '文二\n结尾');
});

test('a window never cuts a multi-line tag block, and blank edge lines are left outside', () => {
    const raw = 'a\n<details>\n摘要\n</details>后文\n\nb';
    const index = build(raw, 'a\n后文\nb');
    assert.equal(slice(index, at(1, 0), at(1, 2)).text, '<details>\n摘要\n</details>后文');
    assert.equal(slice(index, at(1, 0), at(2, 1)).text, '<details>\n摘要\n</details>后文\n\nb');
    const whole = revisionWindow(index, null, null);
    assert.deepEqual([whole.start, whole.end], [0, raw.length]);
});

test('saving keeps untouched bytes, restores CRLF in an edited CRLF window, and clearing deletes the lines', () => {
    const raw = '甲\r\n乙\r\n丙\n<!--留存-->';
    const window = { start: 0, end: raw.indexOf('\n丙') - 1 };
    const draft = revisionDraft(raw, window);
    assert.equal(draft.body, '甲\n乙');
    assert.equal(revisionText(draft), raw);
    assert.equal(revisionText({ ...draft, body: '甲\n乙二' }), '甲\r\n乙二\r\n丙\n<!--留存-->');
    const text = 'P1\n\nP2\n\nP3';
    assert.equal(revisionText({ ...revisionDraft(text, { start: 4, end: 6 }), body: '' }), 'P1\n\nP3');
    assert.equal(revisionText({ ...revisionDraft(text, { start: 8, end: 10 }), body: ' ' }), 'P1\n\nP2');
    assert.equal(revisionText({ ...revisionDraft(text, { start: 0, end: 2 }), body: '' }), 'P2\n\nP3');
    // Clearing part of a line removes only those characters.
    assert.equal(revisionText({ ...revisionDraft(text, { start: 5, end: 6 }), body: '' }), 'P1\n\nP\n\nP3');
    assert.equal(revisionText({ ...revisionDraft(text, { start: 4, end: 5 }), body: '' }), 'P1\n\n2\n\nP3');
});

test('markup is tinted, not locked: tags, macros, comments and markers are marked spans', () => {
    const text = '旁白 {{user}} <b>强</b> **重**\n> 引文 <!--注-->';
    assert.deepEqual(revisionMarks(text).map(([a, b]) => text.slice(a, b)), ['{{user}}', '<b>', '</b>', '**', '**', '>', '<!--注-->']);
});

test('replace previews hits across the floor, leaves markup hits unpicked and replaces from one snapshot', () => {
    const raw = '红红\n<span class="红">红</span>\n红尾';
    const draft = revisionDraft(raw, { start: raw.indexOf('<span'), end: raw.indexOf('\n红尾') });
    const full = draft.head + draft.body + draft.tail, hits = revisionHits(full, '红');
    assert.deepEqual(hits.map(h => h.markup), [false, false, true, false, false]);
    assert.throws(() => replaceRevisionHits(draft, hits, '红蓝', '蓝'));
    const done = replaceRevisionHits(draft, hits.filter(h => !h.markup), '红', '$&蓝');
    assert.equal(done.head + done.body + done.tail, '$&蓝$&蓝\n<span class="红">$&蓝</span>\n$&蓝尾');
    assert.equal(done.head, '$&蓝$&蓝\n');
    assert.equal(done.tail, '\n$&蓝尾');
    assert.throws(() => replaceRevisionHits(done, hits, '红', '蓝'));
    assert.equal(revisionHits(full, '').length, 0);
    assert.equal(revisionHits(full, '红\n').length, 0);
});

test('emoji boundaries and long hit lists', () => {
    const text = '🌿a'.repeat(4000), draft = revisionDraft(text, { start: 0, end: text.length });
    assert.equal(revisionHits(text, '\ud83c').length, 0);
    const hits = revisionHits(text, '🌿');
    assert.equal(hits.length, 4000);
    const next = replaceRevisionHits(draft, hits, '🌿', '');
    assert.equal(revisionText(next), 'a'.repeat(4000));
});

test('replaced spans point at each replacement inside the edited window', () => {
    const text = '甲红乙\n\n丙红丁红戊\n\n红尾', draft = revisionDraft(text, { start: text.indexOf('丙'), end: text.indexOf('戊') + 1 });
    const full = draft.head + draft.body + draft.tail, hits = revisionHits(full, '红');
    const start = draft.head.length, inside = hits.filter(h => h.from >= start && h.to <= start + draft.body.length);
    assert.equal(inside.length, 2);
    const spans = replacedSpans(draft, hits, '红', '蓝色'), next = replaceRevisionHits(draft, inside, '红', '蓝色');
    assert.deepEqual(spans, [[1, 3], [4, 6]], 'hits outside the window are skipped');
    for (const [from, to] of spans) assert.equal(next.body.slice(from, to), '蓝色');
    assert.deepEqual(replacedSpans(draft, inside, '红', ''), [], 'a deletion leaves nothing to show');
});
test('direct deletion needs exact, unambiguous source coordinates and a nonempty result', () => {
    const remove = (index, a, b) => {
        const span = deletionWindow(index, a, b);
        return span && revisionText({...revisionDraft(index.raw, span), body: ''});
    };
    assert.equal(remove(build('甲**乙**丙', '甲乙丙'), at(0, 1), at(0, 2)), '甲丙');
    assert.equal(remove(build('甲\r\n乙\r\n丙'), at(1, 0), at(1, 1)), '甲\r\n丙');
    assert.equal(remove(build('甲乙丙'), at(0, 0), at(0, 3)), null);
    assert.equal(remove(build('前\n甲\n甲\n后'), at(2, 0), at(2, 1)), null);
    assert.equal(remove(build('甲\n<!--隐藏-->\n乙丙', '甲\n乙丙'), at(0, 0), at(1, 1)), null);
    assert.equal(remove(build('前<status>秘密</status>后文', '前后文'), at(0, 0), at(0, 2)), null);
    assert.equal(remove(build('甲乙丙'), {line:0, exact:false}, at(0, 2)), null);
    assert.equal(remove(build('甲乙丙', '甲乙丁'), at(0, 0), at(0, 1)), null);
    assert.equal(remove(build('甲🌿乙'), at(0, 1), at(0, 2)), null);
});

const deleted = (index, a, b) => {
    const scope = deletionWindow(index, a, b);
    return scope && revisionText({ ...revisionDraft(index.raw, scope), body: '' });
};

test('whole prose edits keep adjacent, chained and multiline comments, formatting and CRLF verbatim', () => {
    for (const [left, right] of [
        ['<!--甲-->', '<!--乙-->'],
        [' <!--甲--> \t<!--乙--> ', ' <!--丙--> <!--丁--> '],
        ['<!--甲\r\n 乙 --> ', ' <!-- 丙\r\n丁-->'],
        ['<!--甲-->\r\n', '\r\n<!--乙-->'],
    ]) {
        const head = '前文\r\n' + left, tail = right + '\r\n后文';
        const index = build(head + '**门开了**' + tail, '前文\n门开了\n后文');
        const part = slice(index, at(1, 0), at(1, 3));
        assert.equal(part.text, '**门开了**');
        assert.equal(part.picked, '门开了');
        assert.equal(revisionText({ ...revisionDraft(index.raw, part), body: '风进来' }), head + '风进来' + tail);
        assert.equal(deleted(index, at(1, 0), at(1, 3)), head.endsWith('\r\n') ? head + tail.slice(2) : head + tail);
        assert.equal(slice(index, at(1, 1), at(1, 2)).text, '开');
    }
});

test('only an exact, unambiguous visible comment edge may anchor a prose selection', () => {
    const head = '前文\n<!--甲\n\n乙 -->', tail = '<!-- 丙\n\n丁-->\n后文';
    const raw = head + '门开了' + tail;
    const index = build(raw, '前文\n乙 -->门开了<!-- 丙\n后文');
    assert.equal(slice(index, at(1, 5), at(1, 8)).text, '门开了');
    assert.equal(deleted(index, at(1, 5), at(1, 8)), head + tail);
    assert.equal(deleted(index, at(1, 0), at(1, 8)), null);
    assert.equal(deleted(index, at(1, 5), at(1, 9)), null);
    assert.equal(deleted(build(raw, '前文\n假 -->门开了\n后文'), at(1, 5), at(1, 8)), null);
    assert.equal(deleted(build(raw + '\n' + raw, '乙 -->门开了'), at(0, 5), at(0, 8)), null);
    assert.equal(deleted(build('<!--先-->门开了<!--后-->', '门开了'), at(0, 0), at(0, 3)), null);
    assert.equal(deleted(build('前\n门<!--中-->开了', '前\n门开了'), at(1, 0), at(1, 3)), null);
});

test('ordered items map generated digits and complete bold headings back to the source', () => {
    const lines = [{text: '上项', ordered: true}, {text: '标题', ordered: true}, {text: '他说“风停了。”'}, {text: '下项', ordered: true}];
    const index = indexRevision('4. 上项\r\n  15.  **标题**  \r\n他说“风停了。”\r\n6. 下项', lines);
    assert.equal(slice(index, at(1, 0), at(1, 1)).text, '标');
    assert.equal(deleted(index, at(1, 0), at(2, 8)), '4. 上项\r\n6. 下项');
    assert.equal(deleted(index, at(1, 0), at(1, 2)), '4. 上项\r\n他说“风停了。”\r\n6. 下项');
    assert.equal(deleted(index, at(1, 0), at(1, 1)), '4. 上项\r\n  15.  **题**  \r\n他说“风停了。”\r\n6. 下项');
    assert.equal(deleted(index, at(2, 0), at(2, 8)), '4. 上项\r\n  15.  **标题**  \r\n6. 下项');
    assert.equal(deleted(index, at(1, 1), at(2, 8)), null, 'would leave the bold opening marker');
    const separate = indexRevision('5. **标题**\n他说“风停了。”\r\n\r\n下文', [lines[1], lines[2], {text:'下文'}]);
    assert.equal(deleted(separate, at(1, 0), at(1, 8)), '5. **标题**\r\n\r\n下文');
});

test('numbered or plain prose can include complete emphasis pairs without consuming adjacent ones', () => {
    const index = build('前\n5. **标题**\n内容有**重点**和*其他*。\n后', '前\n5. 标题\n内容有重点和其他。\n后');
    assert.equal(deleted(index, at(1, 0), at(2, 9)), '前\n后');
    assert.equal(deleted(index, at(1, 3), at(2, 9)), '前\n5. \n后', 'literal digits were not selected');
    assert.equal(deleted(index, at(2, 0), at(2, 5)), '前\n5. **标题**\n和*其他*。\n后');
    assert.equal(deleted(index, at(2, 0), at(2, 4)), null);
    assert.equal(deleted(build('**甲**中**乙**', '甲中乙'), at(0, 1), at(0, 2)), '**甲****乙**');
    assert.equal(deleted(build('**标题**\n内容\n后', '标题\n内容\n后'), at(0, 0), at(1, 2)), '后');
});

test('ordered deletion refuses hidden, rewritten, ambiguous, unbalanced and empty results', () => {
    const title = {text: '标题', ordered: true}, body = {text: '正文'}, end = {text: '后'};
    const cut = (raw, lines = [title, body, end]) => deleted(indexRevision(raw, lines), at(0, 0), at(1, 2));
    assert.equal(cut('5. **标题**\n正文', [title, body]), null);
    assert.equal(cut('5. **标题**\n正文\n后', [{text: '标题'}, body, end]), null);
    assert.equal(cut('5. **原文**\n正文\n后'), null);
    assert.equal(cut('5. **标题**\n正文\n6. **标题**\n后', [title, body, title, end]), null);
    assert.equal(cut('5. **标题**\n正文\n6. **标题**\n后'), null);
    for (const hidden of ['<!--注-->', '{{user}}', '<status>值</status>', '`code`', '[链接](网址)', '**']) {
        assert.equal(cut('5. **标题**' + hidden + '\n正文\n后'), null, hidden);
    }
});
