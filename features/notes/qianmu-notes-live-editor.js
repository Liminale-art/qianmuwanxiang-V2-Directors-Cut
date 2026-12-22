// 便笺编辑器：边写边按 Markdown 显示（不分阅读／编辑两种看法）。
// 光标所在的那一行（选区碰到的那一段行内格式）露出原样的标记，别处的标记收起来，只显示排出来的样子：
// 标题字号、粗斜删、行内代码、链接文字、引用竖线、列表圆点、任务勾选框、分隔线、代码块底色。正文始终是纯文本，存的就是原文。
// 列表里回车自动接下一项（1. → 2.，- → -，任务项接空框），在空的一项上再回车就去掉这一项的标记。
// 用 CodeMirror 6（vendor 里的本地副本，打开便笺编辑时才载入）。
import { EditorState, Transaction, EditorView, keymap, Decoration, ViewPlugin, WidgetType, history, defaultKeymap, historyKeymap,
  syntaxTree, syntaxHighlighting, HighlightStyle, markdownLanguage, insertNewlineContinueMarkupCommand, deleteMarkupBackward, tags } from '../../vendor/codemirror-6.44.4/codemirror.min.js';

const INLINE = new Map([['Emphasis', ['EmphasisMark']], ['StrongEmphasis', ['EmphasisMark']], ['Strikethrough', ['StrikethroughMark']], ['InlineCode', ['CodeMark']]]);
const HEADING = /^(?:ATX|Setext)Heading([1-6])$/;

// 一段文字里该收起或替换的地方，按位置给出（只依赖语法树与选区，可在没有页面的环境里检查）。
// focused：编辑器没有焦点时不算有光标行，整篇都按排好的样子显示。
// 种类：hide 收起；bullet 换成圆点；task 换成勾选框（checked）；rule 换成分隔线；line 给整行加样式（cls）；mark 给一段加样式（cls）。
export function livePreviewMarks(state, ranges = [{ from: 0, to: state.doc.length }], { focused = true } = {}) {
  const { doc, selection } = state, marks = [];
  const touches = (from, to) => focused && selection.ranges.some(range => range.from <= to && range.to >= from);
  const lineOf = pos => doc.lineAt(pos);
  const lineTouched = pos => { const line = lineOf(pos); return touches(line.from, line.to); };
  const eachLine = (from, to, cls) => { for (let n = lineOf(from).number, last = lineOf(to).number; n <= last; n++) marks.push({ type: 'line', from: doc.line(n).from, to: doc.line(n).from, cls }); };
  const spaceAfter = pos => (pos < doc.length && doc.sliceString(pos, pos + 1) === ' ' ? pos + 1 : pos);
  const seen = new Set();
  for (const { from, to } of ranges) syntaxTree(state).iterate({ from, to, enter(ref) {
    const key = `${ref.name}:${ref.from}`;
    if (seen.has(key)) return; seen.add(key);
    const { name } = ref, node = ref.node;
    const heading = HEADING.exec(name);
    if (heading) {
      marks.push({ type: 'line', from: lineOf(ref.from).from, to: lineOf(ref.from).from, cls: `cm-md-h${heading[1]}` });
      if (name.startsWith('ATX') && !lineTouched(ref.from)) for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.name !== 'HeaderMark') continue;
        if (child.from === ref.from) marks.push({ type: 'hide', from: child.from, to: spaceAfter(child.to) });
        else { let start = child.from; while (start > ref.from && doc.sliceString(start - 1, start) === ' ') start--; marks.push({ type: 'hide', from: start, to: child.to }); }
      }
      if (name.startsWith('Setext')) for (let child = node.firstChild; child; child = child.nextSibling) if (child.name === 'HeaderMark') marks.push({ type: 'line', from: lineOf(child.from).from, to: lineOf(child.from).from, cls: 'cm-md-setext-rule' });
      return;
    }
    if (INLINE.has(name)) {
      if (name === 'InlineCode') marks.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'cm-md-code' });
      if (touches(ref.from, ref.to)) return;
      const hidden = INLINE.get(name);
      for (let child = node.firstChild; child; child = child.nextSibling) if (hidden.includes(child.name)) marks.push({ type: 'hide', from: child.from, to: child.to });
      return;
    }
    if (name === 'Link') {
      const parts = []; for (let child = node.firstChild; child; child = child.nextSibling) parts.push(child);
      const open = parts[0], close = parts.find((child, index) => index > 0 && child.name === 'LinkMark' && doc.sliceString(child.from, child.to) === ']');
      if (open?.name !== 'LinkMark' || !close) return;
      marks.push({ type: 'mark', from: open.to, to: close.from, cls: 'cm-md-link' });
      if (!touches(ref.from, ref.to)) { marks.push({ type: 'hide', from: open.from, to: open.to }); marks.push({ type: 'hide', from: close.from, to: ref.to }); }
      return;
    }
    if (name === 'Blockquote') { eachLine(ref.from, ref.to, 'cm-md-quote'); return; }
    if (name === 'QuoteMark') { if (!lineTouched(ref.from)) marks.push({ type: 'hide', from: ref.from, to: spaceAfter(ref.to) }); return; }
    if (name === 'ListMark') {
      const item = node.parent, task = item?.getChild('Task'), bullet = item?.parent?.name === 'BulletList';
      if (lineTouched(ref.from)) { marks.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'cm-md-list-mark' }); return; }
      if (task) marks.push({ type: 'hide', from: ref.from, to: spaceAfter(ref.to) });
      else if (bullet) marks.push({ type: 'bullet', from: ref.from, to: ref.to });
      else marks.push({ type: 'mark', from: ref.from, to: ref.to, cls: 'cm-md-list-mark' });
      return;
    }
    if (name === 'TaskMarker') {
      if (!lineTouched(ref.from)) marks.push({ type: 'task', from: ref.from, to: ref.to, checked: /x/i.test(doc.sliceString(ref.from, ref.to)) });
      return;
    }
    if (name === 'HorizontalRule') { if (!lineTouched(ref.from)) marks.push({ type: 'rule', from: ref.from, to: ref.to }); return; }
    if (name === 'FencedCode' || name === 'CodeBlock') {
      eachLine(ref.from, ref.to, 'cm-md-codeblock');
      for (let child = node.firstChild; child; child = child.nextSibling) if (child.name === 'CodeMark' || child.name === 'CodeInfo') marks.push({ type: 'mark', from: child.from, to: child.to, cls: 'cm-md-fence' });
      return false;
    }
  } });
  return marks;
}

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const span = document.createElement('span'); span.className = 'cm-md-bullet'; span.textContent = '•'; return span; }
}
class RuleWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const span = document.createElement('span'); span.className = 'cm-md-rule'; span.setAttribute('aria-hidden', 'true'); return span; }
}
// 勾选框：点一下就把原文里的 [ ] 与 [x] 互换，光标不跳过去。
class TaskWidget extends WidgetType {
  constructor(checked) { super(); this.checked = checked; }
  eq(other) { return other.checked === this.checked; }
  toDOM(view) {
    // 不用 <input>：ST 给全站复选框定了样式，会把它撑成单独一行。
    const box = document.createElement('span');
    box.className = `cm-md-task${this.checked ? ' is-checked' : ''}`; box.setAttribute('role', 'checkbox'); box.setAttribute('aria-checked', String(this.checked));
    box.addEventListener('mousedown', event => {
      event.preventDefault();
      const at = view.posAtDOM(box), marker = view.state.doc.sliceString(at, at + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: this.checked ? ' ' : 'x' } });
    });
    return box;
  }
  ignoreEvent() { return true; }
}

const WIDGETS = { bullet: Decoration.replace({ widget: new BulletWidget() }), rule: Decoration.replace({ widget: new RuleWidget() }) };
const TASKS = { true: Decoration.replace({ widget: new TaskWidget(true) }), false: Decoration.replace({ widget: new TaskWidget(false) }) };
const HIDE = Decoration.replace({});
const lineDeco = new Map(), markDeco = new Map();
const cached = (map, cls, make) => map.get(cls) || map.set(cls, make(cls)).get(cls);

function decorationsFor(view) {
  const ranges = livePreviewMarks(view.state, view.visibleRanges, { focused: view.hasFocus }).map(mark => {
    if (mark.type === 'line') return cached(lineDeco, mark.cls, cls => Decoration.line({ class: cls })).range(mark.from);
    if (mark.type === 'mark') return mark.from < mark.to ? cached(markDeco, mark.cls, cls => Decoration.mark({ class: cls })).range(mark.from, mark.to) : null;
    if (mark.type === 'task') return TASKS[mark.checked].range(mark.from, mark.to);
    return (WIDGETS[mark.type] || HIDE).range(mark.from, mark.to);
  }).filter(Boolean);
  return Decoration.set(ranges, true);
}

const livePreview = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = decorationsFor(view); }
  update(update) {
    if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = decorationsFor(update.view);
  }
}, { decorations: plugin => plugin.decorations });

const markdownStyle = HighlightStyle.define([
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.heading, fontWeight: '700' },
  { tag: tags.processingInstruction, class: 'cm-md-syntax' },
  { tag: [tags.url, tags.labelName, tags.string], class: 'cm-md-syntax' },
]);

// 回车接续列表、引用的标记；空的一项上回车总是去掉这一项的标记（不改成松散列表）。退格在标记后面时整段删掉标记。
export const NOTE_LIST_KEYS = Object.freeze([
  { key: 'Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
  { key: 'Backspace', run: deleteMarkupBackward },
]);

// parent：放编辑器的元素；doc：原文；onChange(text) 每次改动后调用（外部 setValue 不调用）。
export function createNoteLiveEditor({ parent, doc = '', maxLength = 20000, label = '', selection = null, onChange = () => {}, onBlur = () => {} } = {}) {
  let external = false;
  const length = Math.min(String(doc).length, maxLength);
  const anchor = Number.isInteger(selection?.anchor) ? Math.max(0, Math.min(selection.anchor, length)) : length;
  const head = Number.isInteger(selection?.head) ? Math.max(0, Math.min(selection.head, length)) : anchor;
  const view = new EditorView({ parent, state: EditorState.create({ doc: String(doc).slice(0, maxLength), selection: { anchor, head }, extensions: [
    history(),
    keymap.of([...NOTE_LIST_KEYS, ...defaultKeymap, ...historyKeymap]),
    markdownLanguage.extension,
    syntaxHighlighting(markdownStyle),
    livePreview,
    EditorView.lineWrapping,
    EditorState.transactionFilter.of(tr => (tr.docChanged && tr.newDoc.length > maxLength && tr.newDoc.length > tr.startState.doc.length ? [] : tr)),
    EditorView.contentAttributes.of(label ? { 'aria-label': label } : {}),
    EditorView.updateListener.of(update => { if (update.docChanged && !external) onChange(update.state.doc.toString()); }),
    EditorView.domEventHandlers({ blur: () => { onBlur(); return false; } }),
  ] }) });
  return {
    view,
    get value() { return view.state.doc.toString(); },
    hasFocus: () => view.hasFocus,
    focus: () => view.focus(),
    // 别处（同步、刷新）改了这条便笺：整段换成新原文，光标尽量留在原处。
    setValue(text) {
      const next = String(text ?? '').slice(0, maxLength), current = view.state.doc.toString();
      if (next === current) return;
      const at = Math.min(view.state.selection.main.head, next.length);
      external = true;
      try { view.dispatch({ changes: { from: 0, to: current.length, insert: next }, selection: { anchor: at }, annotations: Transaction.addToHistory.of(false) }); } finally { external = false; }
    },
    remeasure: () => view.requestMeasure(),
    destroy: () => view.destroy(),
  };
}
