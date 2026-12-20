// A decorated message may contain ordinary prose before and after a rich card.
// Move only its ordinary top-level nodes into narrow prose runs; never rebuild HTML.
const RICH_ELEMENTS = new Set([
  'pre', 'code', 'table', 'figure', 'picture',
  'img', 'video', 'audio', 'canvas', 'svg', 'iframe', 'details', 'hr', 'form',
  'fieldset', 'button', 'input', 'select', 'textarea', 'script', 'template', 'noscript',
]);

function tagName(node) {
  return String(node?.localName || node?.tagName || '').toLowerCase();
}

function isProseRun(node) {
  return node?.nodeType === 1 && node.dataset?.sdProseRun === '1'
    && node.classList?.contains('sd-prose-run');
}

function isStyledBlock(node) {
  if (node?.nodeType !== 1 || isProseRun(node)) return false;
  const tag = tagName(node);
  if (node.classList?.contains('np-min-card') || node.hasAttribute?.('data-sd-prose-exempt')) return true;
  // Top-level author HTML is intentionally left to its own CSS. Markdown's plain
  // paragraphs and bare divs continue through the ordinary prose path.
  return (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'p')
    && (node.hasAttribute?.('class') || node.hasAttribute?.('style'));
}

// A paragraph can only hold inline content, so a <style> inside one comes from
// an inline decoration (e.g. a regex that renders annotations) and styles just
// those spans; the paragraph itself is still prose. A <style> inside a bare
// block container still marks that container as an authored card.
function hasNestedRich(node) {
  if (node.querySelector?.('.np-min-card, [data-sd-prose-exempt]')) return true;
  return tagName(node) !== 'p' && !!node.querySelector?.('style');
}

// A top-level <style> renders nothing, so it never splits prose: markdown lifts
// one out of its paragraph when an inline annotation opens a line, and a split
// there would drop the paragraph gap. A run holding only styles is not created.
function isRichBoundary(node) {
  if (node?.nodeType !== 1 || isProseRun(node)) return false;
  const tag = tagName(node);
  if (tag === 'style') return false;
  return isStyledBlock(node) || RICH_ELEMENTS.has(tag) || hasNestedRich(node);
}

export function isRichProse(message) {
  if (!message) return false;
  if (message.querySelector?.('style, .np-min-card, [data-sd-prose-exempt]')) return true;
  return Array.from(message.children || []).some(isStyledBlock);
}

function hasProseContent(nodes) {
  return nodes.some((node) => isProseRun(node)
    || (node.nodeType === 1 && tagName(node) !== 'style')
    || (node.nodeType === 3 && !!node.textContent?.trim()));
}

function wrapProseGroup(message, nodes) {
  if (!nodes.length || !hasProseContent(nodes)) return;
  // Reuse an existing first run without moving it. A new node added before an
  // existing run requires a fresh first-position run to retain exact node order.
  let run = isProseRun(nodes[0]) ? nodes[0] : null;
  if (!run) {
    run = message.ownerDocument.createElement('div');
    run.classList.add('sd-prose-run');
    run.dataset.sdProseRun = '1';
    message.insertBefore(run, nodes[0]);
  }
  for (const node of nodes) {
    if (node === run) continue;
    if (isProseRun(node)) {
      while (node.firstChild) run.appendChild(node.firstChild);
      node.remove();
    } else {
      run.appendChild(node);
    }
  }
}

export function syncRichProseRuns(message) {
  if (!message) return [];
  if (!isRichProse(message)) {
    clearRichProseRuns(message);
    return [message];
  }
  // Set the marker before moving nodes so the old whole-message prose rule
  // cannot briefly style a newly mixed message during a DOM update.
  message.dataset.sdProseMixed = '1';
  // A streaming update may append a new card inside an earlier prose run.
  // Restore that run's original direct children before drawing new boundaries.
  for (const run of Array.from(message.children || []).filter(isProseRun)) {
    if (!Array.from(run.childNodes).some(isRichBoundary)) continue;
    while (run.firstChild) message.insertBefore(run.firstChild, run);
    run.remove();
  }
  let group = [];
  for (const node of Array.from(message.childNodes)) {
    if (isRichBoundary(node)) {
      wrapProseGroup(message, group);
      group = [];
    } else {
      group.push(node);
    }
  }
  wrapProseGroup(message, group);
  return proseLayoutTargets(message);
}

export function clearRichProseRuns(message) {
  if (!message) return;
  for (const run of Array.from(message.children || []).filter(isProseRun)) {
    while (run.firstChild) message.insertBefore(run.firstChild, run);
    run.remove();
  }
  if (message.dataset) delete message.dataset.sdProseMixed;
}

export function proseLayoutTargets(message) {
  if (!message) return [];
  if (message.dataset?.sdProseMixed !== '1') return [message];
  return Array.from(message.children || []).filter(isProseRun);
}

export function prepareRichProseRuns(messages, clearExpanded) {
  for (const message of messages) {
    if (isRichProse(message)) {
      if (message.dataset.sdProseMixed !== '1') clearExpanded(message);
      syncRichProseRuns(message);
    } else if (message.dataset.sdProseMixed === '1') {
      clearExpanded(message);
      clearRichProseRuns(message);
    }
  }
}

// Drop cap: CSS ::first-letter only looks at a paragraph's first line, so it
// silently misses when that line is empty (a wrapper tag such as <content>
// followed by line breaks) or when the first <p> holds no text at all. Pick
// the first paragraph that really has text, and mark the breaks (plus the
// split-break spacers after them) that precede its first character so CSS
// can fold them away. Nothing is moved or rewritten.
const DROP_IGNORE = new Set(['style', 'script', 'template', 'noscript', 'br']);
// Not body paragraphs: headings, quotes, lists and the like are passed over.
const DROP_PASS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'blockquote', 'ul', 'ol', 'table', 'pre', 'details', 'figure', 'img', 'svg', 'iframe']);

function isProseSpacer(node) {
  return node.dataset?.sdProseGap === '1' || node.dataset?.sdProseIndent === '1';
}

function leadingBreaks(paragraph) {
  const lead = [];
  const visit = (node) => {
    for (const child of Array.from(node.childNodes || [])) {
      if (child.nodeType === 3) { if (child.textContent?.trim()) return true; continue; }
      if (child.nodeType !== 1) continue;
      const tag = tagName(child);
      if (tag === 'br' || isProseSpacer(child)) { lead.push(child); continue; }
      if (DROP_IGNORE.has(tag)) continue;
      if (visit(child)) return true;
    }
    return false;
  };
  return visit(paragraph) ? lead : null;
}

// Returns {p, lead}, 'stop' when visible text comes before any paragraph, or null.
function findDropCap(node) {
  for (const child of Array.from(node.childNodes || [])) {
    if (child.nodeType === 3) { if (child.textContent?.trim()) return 'stop'; continue; }
    if (child.nodeType !== 1) continue;
    const tag = tagName(child);
    if (DROP_IGNORE.has(tag) || DROP_PASS.has(tag) || isProseSpacer(child)) continue;
    if (tag === 'p') {
      const lead = leadingBreaks(child);
      if (lead) return { p: child, lead };
      continue;
    }
    const hit = findDropCap(child);
    if (hit) return hit;
  }
  return null;
}

// targets: the message's prose roots/runs in order, or null to clear.
export function syncDropCap(message, targets) {
  let hit = null;
  for (const target of targets || []) {
    const found = findDropCap(target);
    if (found === 'stop') break;
    if (found) { hit = found; break; }
  }
  const keep = new Set(hit ? [hit.p, ...hit.lead] : []);
  message.querySelectorAll?.('[data-sd-prose-drop="1"], [data-sd-prose-lead="1"]').forEach((element) => {
    if (keep.has(element)) return;
    delete element.dataset.sdProseDrop;
    delete element.dataset.sdProseDropLine;
    delete element.dataset.sdProseLead;
  });
  if (!hit) clearDropCapRaise(message);
  if (!hit) return null;
  if (hit.p.dataset.sdProseDrop !== '1') hit.p.dataset.sdProseDrop = '1';
  for (const node of hit.lead) if (node.dataset.sdProseLead !== '1') node.dataset.sdProseLead = '1';
  return hit.p;
}

// The single-line raise lives on the message element and is inherited: an
// inline style on the paragraph itself would make it look like an authored
// card (see isStyledBlock) and push it out of the prose run.
export function setDropCapRaise(message, value) {
  if (message.style?.getPropertyValue?.('--sd-prose-drop-raise') !== value) message.style?.setProperty?.('--sd-prose-drop-raise', value);
}

export function clearDropCapRaise(message) {
  if (!message.style?.getPropertyValue?.('--sd-prose-drop-raise')) return;
  message.style.removeProperty('--sd-prose-drop-raise');
  if (!message.getAttribute?.('style')?.trim()) message.removeAttribute?.('style');
}

// First visible character of the drop paragraph and the first ordinary line
// break after it (the end of the first visual paragraph under split breaks).
export function dropCapStart(paragraph) {
  let start = null, stop = null;
  const visit = (node) => {
    for (const child of Array.from(node.childNodes || [])) {
      if (child.nodeType === 3) {
        if (!start) { const at = child.textContent.search(/\S/); if (at >= 0) start = { node: child, offset: at }; }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = tagName(child);
      if (tag === 'br') { if (start) { stop = child; return true; } continue; }
      if (DROP_IGNORE.has(tag) || isProseSpacer(child)) continue;
      if (visit(child)) return true;
    }
    return false;
  };
  visit(paragraph);
  if (!start) return null;
  const text = start.node.textContent.slice(start.offset);
  // The glyph whose ink decides bottom alignment: skip leading quotes.
  const letter = (text.match(/[\p{L}\p{N}]/u) || [text[0]])[0];
  return { ...start, stop, letter };
}

// Lines of the first visual paragraph in the current layout. The cap's own
// large box is ignored; small boxes are grouped by line.
export function dropCapLines(paragraph, start, fontSize) {
  const range = paragraph.ownerDocument.createRange();
  range.selectNodeContents(paragraph);
  range.setStart(start.node, start.offset);
  if (start.stop) range.setEndBefore(start.stop);
  const tops = [];
  for (const rect of range.getClientRects()) {
    if (!rect.width || !rect.height || rect.height > fontSize * 2) continue;
    if (!tops.some((top) => Math.abs(top - rect.top) < fontSize * 0.6)) tops.push(rect.top);
  }
  return tops.length;
}

export function clearProseBreakMarks(root) {
  root.querySelectorAll?.('[data-sd-prose-gap="1"]').forEach((element) => element.remove());
  root.querySelectorAll?.('[data-sd-prose-indent="1"]').forEach((element) => element.remove());
  root.querySelectorAll?.('br[data-sd-prose-break="1"]').forEach((element) => element.removeAttribute('data-sd-prose-break'));
}

// 换行整理为段落：每个普通 <br> 后补一段段距与一段缩进占位（只增占位节点，不改原文）。
export function markProseBreaks(message, on) {
  if (!on) { clearProseBreakMarks(message); return; }
  const doc = message.ownerDocument;
  for (const text of proseLayoutTargets(message)) text.querySelectorAll('br').forEach((br) => {
    if (br.closest('pre, code, table, thead, tbody, tr, ul, ol, svg, style, script')) return;
    br.dataset.sdProseBreak = '1';
    const next = br.nextSibling?.nodeType === 1 ? br.nextSibling : null;
    if (next?.dataset.sdProseGap === '1') return;
    const gap = doc.createElement('span');
    gap.dataset.sdProseGap = '1';
    gap.setAttribute('aria-hidden', 'true');
    const indent = doc.createElement('span');
    indent.dataset.sdProseIndent = '1';
    indent.setAttribute('aria-hidden', 'true');
    br.after(gap, indent);
  });
}

// 汉字字形比基线往下伸，字越大伸得越多；按基线对齐时大字底会比小字底低。用画布量出这个字在当前字体里
// 伸到基线下的比例，把大字抬回 (大字号 − 正文字号) × 比例。字体载入后清缓存重量。
const dropInk = { context: null, cache: new Map() };
export function clearDropCapInk() { dropInk.cache.clear(); }
function dropCapRaise(paragraph, letter, size) {
  const view = paragraph.ownerDocument.defaultView;
  const capSize = Number.parseFloat(view.getComputedStyle(paragraph, '::first-letter').fontSize) || 0;
  if (!letter || capSize <= size) return 0;
  const style = view.getComputedStyle(paragraph), font = `${style.fontStyle} ${style.fontWeight} 100px ${style.fontFamily}`, key = `${font}\n${letter}`;
  let ratio = dropInk.cache.get(key);
  if (ratio === undefined) {
    dropInk.context ||= paragraph.ownerDocument.createElement('canvas').getContext('2d');
    if (!dropInk.context) return 0;
    dropInk.context.font = font;
    ratio = Math.min(0.4, Math.max(0, Number(dropInk.context.measureText(letter).actualBoundingBoxDescent) || 0) / 100);
    if (dropInk.cache.size > 200) dropInk.cache.clear();
    dropInk.cache.set(key, ratio);
  }
  return ratio * (capSize - size);
}

// 首字下沉落在每层第一段真有字的正文上；须在换行整理之后跑。rows: [{message, on}]。
// 首段（到第一个换行为止）在当前宽度只排一行时，下沉两行会在下面空出一行：改为坐在这一行上、
// 字底与小字字底对齐。先量完全部，再统一写，避免逐段读写交替。抬高量写在 .mes_text 上由段落继承——
// 段落自己带 style 属性会被当成正则作者的卡片挤出正文块。
export function markDropCaps(rows) {
  const marked = [];
  for (const { message, on } of rows) {
    const paragraph = syncDropCap(message, on ? proseLayoutTargets(message) : null);
    if (paragraph) marked.push({ message, paragraph });
  }
  const measured = marked.map(({ message, paragraph }) => {
    const start = dropCapStart(paragraph);
    if (!start) return { message, paragraph, single: false, raise: 0 };
    const size = Number.parseFloat(paragraph.ownerDocument.defaultView.getComputedStyle(paragraph).fontSize) || 16;
    const single = dropCapLines(paragraph, start, size) <= 1;
    return { message, paragraph, single, raise: single ? dropCapRaise(paragraph, start.letter, size) : 0 };
  });
  for (const { message, paragraph, single, raise } of measured) {
    if (single) {
      if (paragraph.dataset.sdProseDropLine !== '1') paragraph.dataset.sdProseDropLine = '1';
      setDropCapRaise(message, `${raise.toFixed(2)}px`);
    } else {
      if (paragraph.dataset.sdProseDropLine === '1') delete paragraph.dataset.sdProseDropLine;
      clearDropCapRaise(message);
    }
  }
}

// 字重往细走的收边滤镜（qianmu-prose-thin.js）平时挂在整个正文块上。可带滤镜的元素会成为里面 position:fixed 元素的定位容器与层叠容器：
// 正则作者的注释气泡、折叠块常在点开后把控件或它旁边的元素 fixed 铺满屏幕当遮罩（点空白关闭），或 fixed 在注释点旁。
// 整块挂了滤镜，遮罩就只剩正文块那么大、还被后面的楼层盖住，点开、关上时浏览器还会把聊天滚回正文块顶上。
// 所以正文块里有交互控件时，样式表不给正文块挂滤镜（与这里同一份控件名单），改由这里把控件以外的字标出来单独挂：
// 控件所在的那一圈（控件的父元素，作者的 :checked ~ ／ + 都落在兄弟上；折叠块只算它自己）原样不动、不收边；
// 从那一圈往上到正文块之间的各层，其余子元素整个标上 data-sd-prose-ink="1"，裸露的字包进 span[data-sd-prose-ink="text"]。
// 千幕自己插在字里的有声小喇叭不算控件。
export const PROSE_INK_CONTROLS = 'input, select, textarea, button:not(.sd-tts-inline), details, [tabindex]';
const INK_PASS = new Set(['style', 'script', 'template', 'noscript', 'br', 'wbr', 'hr', 'img', 'picture', 'video', 'audio', 'canvas', 'iframe', 'svg']);

function inkScopes(block) {
  return Array.from(block.querySelectorAll(PROSE_INK_CONTROLS), (control) => {
    const parent = control.parentElement;
    return tagName(control) === 'details' || !parent || parent === block ? control : parent;
  });
}

function unmarkInk(element) {
  if (element.dataset.sdProseInk === 'text') element.replaceWith(...Array.from(element.childNodes));
  else delete element.dataset.sdProseInk;
}

function clearInkWithin(root) {
  root.querySelectorAll('[data-sd-prose-ink]').forEach(unmarkInk);
}

function markInk(node, scopes) {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      if (!child.data.trim()) continue;
      const span = child.ownerDocument.createElement('span');
      span.dataset.sdProseInk = 'text';
      child.replaceWith(span);
      span.append(child);
      continue;
    }
    if (child.nodeType !== 1 || child.dataset.sdProseInk === 'text') continue;
    if (scopes.includes(child) || INK_PASS.has(tagName(child)) || isProseSpacer(child)) {
      if (child.dataset.sdProseInk) delete child.dataset.sdProseInk;
      clearInkWithin(child);
    } else if (scopes.some((scope) => child.contains(scope))) {
      if (child.dataset.sdProseInk) delete child.dataset.sdProseInk;
      markInk(child, scopes);
    } else {
      if (child.dataset.sdProseInk !== '1') child.dataset.sdProseInk = '1';
      clearInkWithin(child);
    }
  }
}

// on：正文或引用正在收边。已标好的不重写（正文块不变时这一遍不改页面）；块里没了控件、或不再收边，标记全部撤掉。
export function syncProseInk(message, on) {
  if (!message) return;
  const blocks = on ? proseLayoutTargets(message).filter((block) => block.querySelector(PROSE_INK_CONTROLS)) : [];
  message.querySelectorAll('[data-sd-prose-ink]').forEach((element) => {
    if (!blocks.some((block) => block.contains(element))) unmarkInk(element);
  });
  for (const block of blocks) markInk(block, inkScopes(block));
}

// 聊天以外按楼层样子显示正文的容器（正文收藏的阅读页）：跟楼层吃同一套排版。开关取自 body 上已生效的
// 排版类名——样式表也只认这几个类，所以两边总是一致。排版关着时什么都不标（新渲染的容器本来就没有标记）。
export function layoutProseRoot(message) {
  const classes = message?.ownerDocument?.body?.classList;
  if (!classes?.contains('sd-prose-layout')) return;
  prepareRichProseRuns([message], () => {});
  markProseBreaks(message, classes.contains('sd-prose-split-breaks'));
  syncProseInk(message, classes.contains('sd-prose-light') || classes.contains('sd-prose-quote-light'));
  markDropCaps([{ message, on: classes.contains('sd-prose-drop-cap') }]);
}

// 打码（features/chat/qianmu-chat-redact.js）只把字包进／拆出 span.qm-rd，收边只把字包进／拆出 span[data-sd-prose-ink="text"]：
// 段落结构不变，不必重排。往收边的 span 里挪字的那一条记录只有文字，靠记录落在它身上认出来。
const isWrapNode = (node) => node.nodeType === 3 || (node.nodeType === 1 && (node.classList?.contains('qm-rd') || node.dataset?.sdProseInk === 'text'));
function wrapOnly(mutation, added, removed) {
  const nodes = [...added, ...removed];
  if (!nodes.length || !nodes.every(isWrapNode)) return false;
  return nodes.some((node) => node.nodeType === 1) || mutation.target?.dataset?.sdProseInk === 'text';
}

export function changedProseRoots(mutations, layout) {
  const roots = new Set();
  for (const mutation of mutations) {
    const added = Array.from(mutation.addedNodes), removed = Array.from(mutation.removedNodes);
    if (!removed.length && added.length && added.every((node) => node.nodeType === 1
      && (node.dataset?.sdProseGap === '1' || node.dataset?.sdProseIndent === '1'))) continue;
    if (wrapOnly(mutation, added, removed)) continue;
    const owner = mutation.target?.closest?.('.mes_text');
    if (owner) {
      if (mutation.target === owner || layout.splitBreaks || layout.dropCap || layout.contentWidth > 80
        || added.some(isRichBoundary) || removed.some(isRichBoundary)) roots.add(owner);
      continue;
    }
    for (const node of added) {
      if (node.nodeType === 1 && (node.matches?.('.mes_text') || node.querySelector?.('.mes_text'))) roots.add(node);
    }
  }
  return roots;
}
