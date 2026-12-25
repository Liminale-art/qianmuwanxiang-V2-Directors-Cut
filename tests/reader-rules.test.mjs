// 阅读页的高亮规则：规整、匹配、算好再画、慢规则停用。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReaderRules, matchRule, rulesFor, ruleImageKeys, ruleError, createRuleMarks, RULE_TEMPLATES, RULE_LIMIT, RULE_HITS } from '../features/reader/qianmu-reader-rules.js';
import { highlightGroup, highlightCss } from '../features/reader/qianmu-reader-typography.js';
import { lineBoxes, pictureBoxStyle } from '../features/reader/qianmu-reader-hl-pics.js';

const template = id => RULE_TEMPLATES.find(t => t.id === id);
const hits = (text, rule) => matchRule(text, rule).map(([a, b]) => text.slice(a, b));
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

test('rules are normalised: unknown kinds, bad ids and repeats go, twenty at most', () => {
  assert.deepEqual(normalizeReaderRules([{ id: 'a', kind: 'word', pattern: 'x', color: 'red', style: 'blink' }, { id: 'a', kind: 'word' }, { id: 'b c', kind: 'word' }, { id: 'd', kind: 'eval' }, null]),
    [{ id: 'a', name: '高亮', on: true, kind: 'word', pattern: 'x', style: 'color', color: '' }]);
  assert.equal(normalizeReaderRules(Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, kind: 'quote' }))).length, RULE_LIMIT);
  assert.equal(normalizeReaderRules(RULE_TEMPLATES).length, RULE_TEMPLATES.length, 'every template is a valid rule');
  for (const t of RULE_TEMPLATES) assert.equal(ruleError(t), '', t.name);
});

test('templates find quotes, bracketed asides, note paragraphs and book titles', () => {
  const text = '他说：“走吧。”（低声）\n《诗经》里有。\n［1］ 见前文。\n注：原稿缺页。\n正文[2]不算。';
  assert.deepEqual(hits(text, template('quote')), ['“走吧。”']);
  assert.deepEqual(hits(text, template('bracket')), ['（低声）']);
  assert.deepEqual(hits(text, template('noteline')), ['［1］ 见前文。', '注：原稿缺页。']);
  assert.deepEqual(hits(text, template('title')), ['《诗经》']);
});

test('keywords are literal, longest first; empty matches and broken patterns are harmless; hits are capped', () => {
  assert.deepEqual(hits('a.b 永恒之人 永恒', { kind: 'word', pattern: '永恒，永恒之人、a.b' }), ['a.b', '永恒之人', '永恒']);
  assert.deepEqual(matchRule('axb', { kind: 'word', pattern: 'a.b' }), []);
  assert.deepEqual(matchRule('abc', { kind: 'regex', pattern: 'x*' }), []);
  assert.deepEqual(matchRule('abc', { kind: 'regex', pattern: '(' }), []);
  assert.notEqual(ruleError({ kind: 'regex', pattern: '(' }), '');
  assert.equal(matchRule('a'.repeat(RULE_HITS + 50), { kind: 'regex', pattern: 'a' }).length, RULE_HITS);
});

test('a chapter is matched once, painted when ready; switching off needs no new match; a slow rule is paused until rewritten', async () => {
  let rules = [{ id: 'q', kind: 'word', pattern: 'b' }, { id: 'n', kind: 'noteref' }], runs = 0, ready = 0, slow = [];
  const marks = createRuleMarks({ rules: () => rules, text: () => 'abcb', ready: () => ready++, slow: r => slow.push(r.pattern), warn: (m, e) => { throw e; },
    run: async ({ text, rule }) => { runs++; if (rule.pattern === 'slow') throw Object.assign(new Error('x'), { code: 'TXT_RULE_TIMEOUT' }); return matchRule(text, rule); } });
  assert.deepEqual(marks.marks('book', 0).map(m => m.element), ['[data-qm-noteref]'], 'text hits come later');
  marks.marks('book', 0); await settled();
  assert.deepEqual([runs, ready], [1, 1]);
  assert.deepEqual(marks.marks('book', 0).filter(m => !m.element).map(m => [m.from, m.to, m.rule]), [[1, 2, 1], [3, 4, 1]]);
  rules = [{ ...rules[0], on: false }]; assert.deepEqual(marks.marks('book', 0), []); assert.equal(runs, 1);
  rules = [{ id: 's', kind: 'regex', pattern: 'slow' }]; marks.marks('book', 0); await settled(); marks.marks('book', 1); await settled();
  assert.deepEqual([slow, runs], [['slow'], 2], 'paused for the next chapter too');
  rules = [{ id: 's', kind: 'regex', pattern: 'a' }]; marks.marks('book', 0); await settled();
  assert.equal(marks.marks('book', 0).length, 1);
});

test('a rule paints text colour from the accent unless it has its own, below the reader’s own highlights', () => {
  const plain = highlightGroup({ rule: 2, hlStyle: 'color' }), own = highlightGroup({ rule: 3, hlStyle: 'wavy', color: '#112233' });
  assert.equal(plain.order, 2);
  assert.equal(highlightCss([{ name: 'a', group: plain }]), '::highlight(a){color:var(--sd-accent,#d8a657);}');
  assert.match(highlightCss([{ name: 'b', group: own }]), /underline wavy #112233/);
  assert.equal(highlightGroup({ id: 'x', hlStyle: 'mark' }).order, undefined);
});

test('rules may belong to one theme; the limit counts per theme; pictures are normalised', () => {
  const list = [{ id: 'g', kind: 'quote' }, { id: 'a', kind: 'quote', theme: 'mine', style: 'pic', pic: { key: 'reader-theme::x', slice: 99 } }, { id: 'b', kind: 'quote', theme: 'other', pic: { key: 'https://x/y.png' } }];
  assert.deepEqual(rulesFor(list, 'mine').map(r => r.id), ['g', 'a']);
  assert.deepEqual(rulesFor(list, 'white').map(r => r.id), ['g']);
  assert.deepEqual(normalizeReaderRules(list)[1].pic, { key: 'reader-theme::x', slice: 45, pad: 10 });
  assert.equal(normalizeReaderRules(list)[2].pic, undefined);
  assert.deepEqual(ruleImageKeys(list), ['reader-theme::x']);
  const many = theme => Array.from({ length: 25 }, (_, i) => ({ id: `${theme}${i}`, kind: 'quote', theme }));
  assert.equal(normalizeReaderRules([...many('p'), ...many('q')]).length, RULE_LIMIT * 2);
});

test('a picture rule hands the view its picture, waits for one, and only recolours text when asked', () => {
  const rules = [{ id: 'e', kind: 'noteref', style: 'pic', pic: { key: 'reader-theme::x' } }, { id: 'f', kind: 'noteref', style: 'pic' }];
  const marks = createRuleMarks({ rules: () => rules, text: () => '', ready() {}, slow() {}, warn() {}, run: async () => [] }).marks('b', 0);
  assert.equal(marks.length, 1); assert.deepEqual(marks[0].pic, { name: '--rd-rule-e', slice: 0, pad: 10 });
  assert.equal(highlightGroup(marks[0]).color, '');
  assert.equal(highlightCss([{ name: 'a', group: highlightGroup({ ...marks[0], color: '#112233' }) }]), '::highlight(a){color:#112233;}');
});

test('one picture box per line: pieces of a line join, wrapped lines and other columns do not', () => {
  const r = (left, top, right, bottom) => ({ left, top, right, bottom });
  assert.deepEqual(lineBoxes([r(0, 0, 40, 20), r(40, 2, 80, 18), r(0, 30, 50, 50), r(500, 30, 560, 50), r(9, 9, 9, 20)]), [r(0, 0, 80, 20), r(0, 30, 50, 50), r(500, 30, 560, 50)]);
  assert.deepEqual(lineBoxes([r(100, 0, 120, 40), r(100, 40, 120, 90), r(70, 0, 90, 30)], true), [r(100, 0, 120, 90), r(70, 0, 90, 30)]);
  assert.equal(pictureBoxStyle(r(10, 10, 110, 30), { name: '--rd-rule-a', slice: 0, pad: 10 }), 'left:8px;top:8px;width:104px;height:24px;background:var(--rd-rule-a,none) center/100% 100% no-repeat;');
  assert.match(pictureBoxStyle(r(0, 0, 100, 20), { name: '--rd-rule-a', slice: 25, pad: 0 }), /border-image:var\(--rd-rule-a,none\) 25% fill \/ 5px calc\(5px \* var\(--rd-rule-a-ar,1\)\) stretch;/);
});
