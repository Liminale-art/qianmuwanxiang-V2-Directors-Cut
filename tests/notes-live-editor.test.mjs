import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { livePreviewMarks, NOTE_LIST_KEYS } from '../features/notes/qianmu-notes-live-editor.js';
import { EditorState, markdownLanguage, ensureSyntaxTree } from '../vendor/codemirror-6.44.4/codemirror.min.js';

const stateOf = (doc, cursor = doc.length) => {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [markdownLanguage.extension] });
  ensureSyntaxTree(state, doc.length, 5000);
  return state;
};
const describe = (state, options) => livePreviewMarks(state, undefined, options)
  .map(mark => `${mark.type}${mark.cls ? '.' + mark.cls : ''}${mark.type === 'task' ? (mark.checked ? '+' : '-') : ''}:${state.doc.sliceString(mark.from, mark.to)}`);

test('away from the cursor the Markdown markers fold away and the formatting shows', () => {
  const doc = '# 标题 #\n**粗** *斜* ~~删~~ `码` [链](https://a.b "t")\n- 甲\n- [ ] 乙\n- [x] 丙\n1. 一\n> 引\n---\n```js\nx\n```\n末';
  const marks = describe(stateOf(doc));
  for (const expected of ['line.cm-md-h1:', 'hide:# ', 'hide: #', 'hide:**', 'hide:*', 'hide:~~', 'hide:`', 'mark.cm-md-code:`码`', 'mark.cm-md-link:链', 'hide:[', 'hide:](https://a.b "t")',
    'bullet:-', 'hide:- ', 'task-:[ ]', 'task+:[x]', 'mark.cm-md-list-mark:1.', 'line.cm-md-quote:', 'hide:> ', 'rule:---', 'line.cm-md-codeblock:', 'mark.cm-md-fence:```', 'mark.cm-md-fence:js'])
    assert.ok(marks.includes(expected), `${expected} in ${marks.join(' | ')}`);
});

test('the line with the cursor, and an inline span the selection touches, keep their markers', () => {
  const doc = '# 标题\n**粗** 和 *斜*\n- 甲\n---';
  const onHeading = describe(stateOf(doc, 2));
  assert.ok(!onHeading.includes('hide:# '), 'heading marks show on the cursor line');
  assert.ok(onHeading.includes('line.cm-md-h1:'), 'the heading keeps its size while being edited');
  const inBold = describe(stateOf(doc, doc.indexOf('粗')));
  assert.equal(inBold.filter(mark => mark === 'hide:**').length, 0, 'the touched bold span shows its stars');
  assert.ok(inBold.includes('hide:*'), 'the untouched italic span on the same line still folds');
  const onList = describe(stateOf(doc, doc.indexOf('甲')));
  assert.ok(onList.includes('mark.cm-md-list-mark:-') && !onList.includes('bullet:-'), 'the cursor line shows the raw list marker');
  assert.ok(describe(stateOf(doc, 0)).includes('rule:---'));
  assert.ok(!describe(stateOf(doc)).includes('rule:---'), 'the rule shows as text while the cursor is on it');
});

test('without focus no line counts as the cursor line', () => {
  const doc = '# 标题\n- 甲';
  assert.ok(describe(stateOf(doc, 2), { focused: false }).includes('hide:# '));
  assert.ok(describe(stateOf(doc), { focused: false }).includes('bullet:-'));
});

test('Enter continues a list; Enter on an empty item removes its marker instead', () => {
  const enter = NOTE_LIST_KEYS.find(key => key.key === 'Enter').run;
  const press = state => { let next = state; assert.equal(enter({ state, dispatch: tr => { next = tr.state; } }), true); return next; };
  for (const [start, continued] of [['1. 一', '1. 一\n2. '], ['- 甲', '- 甲\n- '], ['- [ ] 甲', '- [ ] 甲\n- [ ] '], ['9. 九', '9. 九\n10. ']]) {
    const once = press(stateOf(start));
    assert.equal(once.doc.toString(), continued);
    assert.equal(press(stateOf(once.doc.toString())).doc.toString(), `${start}\n`, `${start}: a second Enter leaves the list`);
  }
  assert.equal(press(stateOf('- 甲\n  - 乙\n  - ')).doc.toString(), '- 甲\n  - 乙\n- ', 'an empty nested item steps out one level');
  assert.equal(press(stateOf('1. 一\n2. \n3. 三', 8)).doc.toString(), '1. 一\n\n2. 三', 'an empty middle item becomes a blank line and the rest is renumbered');
  let plain = stateOf('普通一行');
  assert.equal(enter({ state: plain, dispatch: () => { plain = null; } }), false, 'outside Markdown structures Enter falls through to a plain newline');
});

test('Backspace right after a list marker turns it into indentation, a second Backspace removes that', () => {
  const backspace = NOTE_LIST_KEYS.find(key => key.key === 'Backspace').run;
  let state = stateOf('- 甲\n- ');
  assert.equal(backspace({ state, dispatch: tr => { state = tr.state; } }), true);
  assert.equal(state.doc.toString(), '- 甲\n  ');
  assert.equal(backspace({ state, dispatch: tr => { state = tr.state; } }), true);
  assert.equal(state.doc.toString(), '- 甲\n');
});

test('the vendored CodeMirror file matches its record and ships with its notices', async () => {
  const root = new URL('../vendor/codemirror-6.44.4/', import.meta.url);
  const record = JSON.parse(await readFile(new URL('VENDOR.json', root), 'utf8'));
  for (const [name, entry] of Object.entries(record.files)) {
    const bytes = await readFile(new URL(name, root));
    assert.equal(bytes.length, entry.bytes, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, name);
  }
  const license = await readFile(new URL('LICENSE', root), 'utf8');
  for (const name of Object.keys(record.packages)) assert.ok(license.includes(`==== ${name}@${record.packages[name].version} ====`), name);
  const release = JSON.parse(await readFile(new URL('../release-files.json', import.meta.url), 'utf8'));
  for (const file of ['codemirror.min.js', 'LICENSE', 'VENDOR.json']) assert.ok(release.files.includes(`vendor/codemirror-6.44.4/${file}`), file);
});
