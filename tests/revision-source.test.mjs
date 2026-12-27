import test from 'node:test';
import assert from 'node:assert/strict';
import { indexRevision, revisionHits, replaceRevisionHits, revisionText } from '../features/prose/qianmu-revision-source.js';

const draft = () => ({ values: new Map(), removed: new Set() });
const build = (raw, rendered = raw) => indexRevision(raw, rendered.split(/\r\n?|\n/).map(text => ({ text })), s => s === '&amp;' ? '&' : s);
test('revision locates a wrapped phrase across emoji and collapsed whitespace without touching the markup', () => {
    const index = build('>  春🌿 &amp;   **微风**。', '春🌿 & 微风。');
    const { piece, from, to } = index.locate(0, 6, 8);
    assert.equal(piece.text.slice(from, to), '微风');
    const d = draft();
    d.values.set(piece, '灯火');
    assert.equal(revisionText(index, d), '>  春🌿 &amp;   **灯火**。');
    assert.equal(index.locate(0, 0, 8).piece, undefined);
});
test('revision refuses ambiguity, generated prose and an unmatched hidden duplicate', () => {
    const identical = build('甲\n甲');
    assert.equal(identical.locate(0, 0, 1).candidates.length, 2);
    const hidden = build('同文\n同文', '同文');
    assert.equal(hidden.locate(0, 0, 2).piece, undefined);
    assert.equal(revisionHits(hidden, draft(), '同文').length, 0);
    const changed = build('原句', '美化后');
    assert.equal(changed.locate(0, 0, 2).piece, undefined);
    assert.equal(revisionHits(changed, draft(), '原句').length, 0);
});
test('a repeated sentence with a unique neighbor identifies the correct source line', () => {
    const index = build('起\n同文\n承\n转\n同文\n合');
    assert.equal(index.locate(4, 1, 2).piece.line.number, 5);
});
test('bulk edits keep protected spans, CRLF, literal dollar signs and other matches unchanged', () => {
    const raw = '红红红\r\n<span hidden>红</span>**红**\n<!--红-->\r{{红}}\n<details>红</details>\n![红](url)\n红';
    const index = build(raw, '红红红\n红\n红');
    const d = draft(), hits = revisionHits(index, d, '红');
    assert.equal(hits.length, 5);
    const next = replaceRevisionHits(d, [hits[0], hits[2], hits[3]], '$&红');
    assert.equal(revisionText(index, next), raw.replace('红红红', '$$&红红$$&红').replace('**红**', '**$$&红**'));
    assert.equal(revisionText(index, d), raw);
    assert.throws(() => replaceRevisionHits(next, hits, '蓝'));
    assert.equal(revisionHits(index, d, '红红').length, 1);
    assert.equal(revisionHits(index, d, '').length, 0);
});
test('delete only the selected original paragraph, leaving mixed separators and metadata intact', () => {
    const index = build('甲\r\n乙\n丙\r<!--留存-->', '甲\n乙\n丙');
    const d = draft();
    d.removed.add(index.lines[1]);
    assert.equal(revisionText(index, d), '甲\r\n丙\r<!--留存-->');
    d.removed.add(index.lines[3]);
    assert.throws(() => revisionText(index, d));
});
test('non-overlap, long lists and emoji boundaries', () => {
    const index = build('🌿a'.repeat(4000));
    const d = draft();
    assert.equal(revisionHits(index, d, '\ud83c').length, 0);
    const hits = revisionHits(index, d, '🌿');
    assert.equal(hits.length, 4000);
    assert.equal(revisionText(index, replaceRevisionHits(d, hits, '')), 'a'.repeat(4000));
});

test('delete a decorated paragraph as a unit, but keep an embedded macro, status or image protected', () => {
    const index = build('第一句\n**第二句**\n旁白 {{user}}\n图片 ![图](url)\n<status>状态</status>\n结尾', '第一句\n第二句\n旁白\n图片\n结尾');
    assert.deepEqual(index.lines.map(line => line.locked), [false, false, true, true, true, false]);
    const d = draft();
    d.removed.add(index.lines[1]);
    assert.equal(revisionText(index, d), index.raw.replace('**第二句**\n', ''));
});
