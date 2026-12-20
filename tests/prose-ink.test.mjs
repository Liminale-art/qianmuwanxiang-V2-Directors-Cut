import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { syncProseInk, layoutProseRoot, changedProseRoots, PROSE_INK_CONTROLS } from '../features/prose/qianmu-prose-rich-compat.js';

const css = await readFile(new URL('../style.css', import.meta.url), 'utf8');

// 只够收边标记用的最小 DOM：按标签、标签:not(.类)、[属性] 与 [data-sd-prose-ink] 查找，记 DOM 变动次数。
function dom() {
  const doc = { changes: 0, createElement: (tag) => el(tag) };
  const camel = (name) => name.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  function attach(parent, child, index) {
    if (child.parentNode) { const list = child.parentNode.childNodes; list.splice(list.indexOf(child), 1); }
    parent.childNodes.splice(index, 0, child); child.parentNode = parent; doc.changes++;
  }
  const base = {
    ownerDocument: doc, parentNode: null,
    get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; },
    replaceWith(...nodes) {
      const parent = this.parentNode, at = parent.childNodes.indexOf(this);
      parent.childNodes.splice(at, 1); this.parentNode = null; doc.changes++;
      nodes.forEach((node, i) => attach(parent, node, at + i));
    },
  };
  function text(data) { return Object.assign(Object.create(base), { nodeType: 3, data, get textContent() { return this.data; }, childNodes: [] }); }
  function el(tag, attrs = {}, ...kids) {
    const node = Object.assign(Object.create(base), { nodeType: 1, localName: tag, childNodes: [], attrs: { ...attrs }, dataset: {} });
    for (const [name, value] of Object.entries(attrs)) if (name.startsWith('data-')) node.dataset[camel(name)] = value;
    node.classList = { contains: (name) => String(node.attrs.class || '').split(/\s+/).includes(name) };
    node.append = (...nodes) => nodes.forEach((child) => attach(node, typeof child === 'string' ? text(child) : child, node.childNodes.length));
    node.contains = (other) => { for (let n = other; n; n = n.parentNode) if (n === node) return true; return false; };
    Object.defineProperty(node, 'children', { get: () => node.childNodes.filter((child) => child.nodeType === 1) });
    Object.defineProperty(node, 'textContent', { get: () => node.childNodes.map((child) => child.textContent).join('') });
    const matches = (target, selector) => selector.split(',').map((part) => part.trim()).some((part) => {
      if (part === '[data-sd-prose-ink]') return target.dataset.sdProseInk !== undefined;
      const attr = part.match(/^\[([a-z-]+)\]$/); if (attr) return attr[1] in target.attrs;
      const [, name, not] = part.match(/^([a-z]+)(?::not\(\.([a-z-]+)\))?$/) || [];
      return name === target.localName && !(not && target.classList.contains(not));
    });
    node.querySelectorAll = (selector) => { const found = []; const visit = (parent) => parent.children.forEach((child) => { if (matches(child, selector)) found.push(child); visit(child); }); visit(node); return found; };
    node.querySelector = (selector) => node.querySelectorAll(selector)[0] || null;
    node.append(...kids);
    return node;
  }
  return { doc, el, text };
}

// 正则作者的注释气泡：label 里一个 checkbox、注释点、面板；同一段还带着它的 <style>。
function annotationRun(d) {
  const lead = d.text('她抬起头。'), tail = d.text('风停了。');
  const input = d.el('input', { type: 'checkbox', class: 'custom-er-chk' });
  const panel = d.el('span', { class: 'custom-er-panel' }, d.el('span', { class: 'custom-er-title' }, '小屋'), d.el('span', { class: 'custom-er-body' }, '屋后有一口井。'));
  const label = d.el('label', { 'data-st-anno-er': 'v3' }, input, d.el('span', { class: 'custom-er-dot' }, '注'), panel);
  const quote = d.el('q', {}, '走吧。');
  const style = d.el('style', {}, '.x{}');
  const annotated = d.el('p', {}, lead, style, label, quote, tail);
  const plain = d.el('p', {}, '第二段。', d.el('q', {}, '天黑了。'));
  const run = d.el('div', { class: 'sd-prose-run', 'data-sd-prose-run': '1' }, annotated, plain);
  const message = d.el('div', { class: 'mes_text', 'data-sd-prose-mixed': '1' }, run);
  return { message, run, annotated, plain, label, input, panel, quote, style, lead, tail };
}

test('a block without interactive controls keeps the whole-block filter and gets no marks', () => {
  const d = dom();
  const message = d.el('div', { class: 'mes_text' }, d.el('p', {}, '第一段。', d.el('q', {}, '走吧。')), d.el('p', {}, '第二段。'));
  const before = d.doc.changes;
  syncProseInk(message, true);
  assert.equal(d.doc.changes, before);
  assert.equal(message.querySelectorAll('[data-sd-prose-ink]').length, 0);
});

test('the control\'s own circle stays untouched; the rest of the prose is marked or wrapped', () => {
  const d = dom(), f = annotationRun(d);
  syncProseInk(f.message, true);
  assert.equal(f.annotated.dataset.sdProseInk, undefined, '装着控件的段落不挂滤镜');
  assert.equal(f.run.dataset.sdProseInk, undefined);
  assert.equal(f.plain.dataset.sdProseInk, '1', '没有控件的段落整段挂');
  assert.equal(f.quote.dataset.sdProseInk, '1', '同段里的引号整个挂');
  for (const node of [f.lead, f.tail]) {
    assert.equal(node.parentNode.localName, 'span');
    assert.equal(node.parentNode.dataset.sdProseInk, 'text', '裸露的字包一层');
    assert.equal(node.parentNode.parentNode, f.annotated);
  }
  assert.equal(f.label.dataset.sdProseInk, undefined, '控件所在的那一圈原样不动');
  assert.equal(f.label.querySelectorAll('[data-sd-prose-ink]').length, 0);
  assert.equal(f.style.parentNode, f.annotated); assert.equal(f.style.dataset.sdProseInk, undefined);
  assert.deepEqual(f.annotated.childNodes.map((node) => node.localName), ['span', 'style', 'label', 'q', 'span']);
});

test('marking twice changes nothing; dropping the control or the thinning restores the original nodes', () => {
  const d = dom(), f = annotationRun(d);
  syncProseInk(f.message, true);
  const settled = d.doc.changes;
  syncProseInk(f.message, true);
  assert.equal(d.doc.changes, settled, '已标好的不重写');
  syncProseInk(f.message, false);
  assert.equal(f.message.querySelectorAll('[data-sd-prose-ink]').length, 0);
  assert.equal(f.lead.parentNode, f.annotated, '原来的文字节点放回原处');
  assert.deepEqual(f.annotated.childNodes, [f.lead, f.style, f.label, f.quote, f.tail]);
  syncProseInk(f.message, true);
  f.label.replaceWith(d.text('（注释）'));
  syncProseInk(f.message, true);
  assert.equal(f.message.querySelectorAll('[data-sd-prose-ink]').length, 0, '块里没了控件，改回整块挂');
});

test('a quote holding the annotation is opened up; Qianmu\'s inline voice buttons are not controls', () => {
  const d = dom();
  const words = d.text('他说');
  const label = d.el('label', {}, d.el('input', { type: 'checkbox' }), d.el('span', { class: 'custom-dot' }, '注'));
  const quote = d.el('q', {}, words, label);
  const message = d.el('div', { class: 'mes_text' }, d.el('p', {}, quote));
  syncProseInk(message, true);
  assert.equal(quote.dataset.sdProseInk, undefined);
  assert.equal(words.parentNode.dataset.sdProseInk, 'text');

  const voiced = d.el('div', { class: 'mes_text' }, d.el('p', {}, '台词', d.el('span', { class: 'sd-tts-glue' }, '。', d.el('button', { class: 'sd-tts-play sd-tts-inline' }))));
  syncProseInk(voiced, true);
  assert.equal(voiced.querySelectorAll('[data-sd-prose-ink]').length, 0, '有声小喇叭不让整块拆开');
});

test('a fold block is its own circle; a focusable widget takes its parent with it', () => {
  const d = dom();
  const fold = d.el('details', {}, d.el('summary', {}, '展开'), d.el('p', {}, '里面的字'));
  const host = d.el('span', { class: 'custom-tip' }, d.el('span', { tabindex: '0' }, '词'), d.el('span', { class: 'custom-pop' }, '解释'));
  const outside = d.el('p', {}, '外面的字', host);
  const message = d.el('div', { class: 'mes_text' }, d.el('blockquote', {}, fold), outside);
  syncProseInk(message, true);
  assert.equal(fold.querySelectorAll('[data-sd-prose-ink]').length, 0);
  assert.equal(fold.parentNode.dataset.sdProseInk, undefined);
  assert.equal(host.querySelectorAll('[data-sd-prose-ink]').length, 0, '可聚焦元素的父元素整圈不动');
  assert.equal(outside.childNodes[0].dataset?.sdProseInk, 'text');
});

test('the reading view outside the chat marks with the body thinning classes', () => {
  const d = dom(), f = annotationRun(d);
  const classes = new Set(['sd-prose-layout', 'sd-prose-light']);
  d.doc.body = { classList: { contains: (name) => classes.has(name) } };
  f.message.attrs.class = 'qm-collection-text';
  layoutProseRoot(f.message);
  assert.equal(f.plain.dataset.sdProseInk, '1');
  classes.delete('sd-prose-light');
  layoutProseRoot(f.message);
  assert.equal(f.plain.dataset.sdProseInk, undefined);
});

test('the layout observer ignores the mutations of wrapping text for thinning', () => {
  const owner = { dataset: {} };
  const node = (extra) => ({ nodeType: 1, dataset: {}, classList: { contains: () => false }, ...extra });
  const wrapper = node({ dataset: { sdProseInk: 'text' }, closest: () => owner });
  const textNode = { nodeType: 3 };
  const paragraph = { closest: () => owner, dataset: {} };
  const layout = { splitBreaks: true, dropCap: true, contentWidth: 100 };
  assert.equal(changedProseRoots([{ target: paragraph, addedNodes: [wrapper], removedNodes: [textNode] }], layout).size, 0);
  assert.equal(changedProseRoots([{ target: wrapper, addedNodes: [textNode], removedNodes: [] }], layout).size, 0);
  assert.equal(changedProseRoots([{ target: paragraph, addedNodes: [textNode], removedNodes: [] }], layout).size, 1, '别处新写的字照常重排');
});

test('the stylesheet skips the whole-block filter for exactly the controls the script opens up', () => {
  const at = css.indexOf('/* 字重往细走（滑杆负值）');
  const rules = css.slice(at, css.indexOf('@media screen and (max-width: 720px)', at));
  const has = `:not(:has(${PROSE_INK_CONTROLS}))`;
  assert.equal(rules.split(`${has} { filter: url(#sd-prose-thin) !important; }`).length - 1, 1);
  assert.equal(rules.split(has).length - 1, 4, '整块与引用两条规则的两种正文块都排除控件');
  assert.match(rules, /\[data-sd-prose-ink\] \{ filter: url\(#sd-prose-thin\) !important; \}/);
  assert.match(rules, /:not\(\[data-sd-prose-ink\]\):not\(:has\([^)]*\)[^{]*\{ filter: url\(#sd-prose-quote-thin\) !important; \}/);
  assert.match(rules, /\{ filter: url\(#sd-prose-thin\) url\(#sd-prose-quote-thin\) !important; \}/);
});
