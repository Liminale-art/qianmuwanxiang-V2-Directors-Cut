// 页底注释：分页时把注释排在注号所在那一页的底部。
// 做法：单元开头放一串浮动块，两两一组——前一块零宽、占住正文的高度，后一块满宽、正好落在那一页的底部，里面就是注文。
// 正文绕开满宽的那块，自然让出位置；正文的节点一个不动，所以坐标、划线、选区都照旧（浮动块带 data-qm-ui，不进映射表）。
// 一页放不下全部注释时，放不下的那个注号连同它的一行推到下一页；单条注释太长就截住，点它在弹窗里看全文。
export const NOTE_MODES = Object.freeze(['', 'end', 'page']);
/** 设置里的值 → ''（只弹窗）｜'end'（章末）｜'page'（页底）；早先存的 true 就是章末。 */
export const noteMode = value => (value === true || value === 'end' ? 'end' : value === 'page' ? 'page' : '');

export const NOTE_MAX_RATIO = 0.4;   // 单条注释最多占页高的几成

/**
 * 一页怎么放。refs：这一页上的注号（按先后）[{key, start, end}]，start／end 是注号那一行沿页高方向的起止；
 * size(key)：注文高；overhead：分隔线与留白；extent：页高；pushed：已经往后推过一次的注号（再放不下就不排，免得推个没完）。
 * 返回 { reserve, keys, taken }：底部留多高、放哪几条、这一页处理掉了几个注号（其余的随正文到下一页）。
 */
export function planPage(refs, { size, overhead = 0, extent, pushed = () => false }) {
  const keys = [];
  let total = 0, taken = 0;
  for (const ref of refs) {
    if (keys.includes(ref.key)) {
      if (ref.end <= extent - total + 0.5) { taken++; continue; }
      break;
    }
    const next = (keys.length ? total : overhead) + size(ref.key);
    if (ref.end <= extent - next + 0.5) { keys.push(ref.key); total = next; taken++; continue; }
    if (pushed(ref)) { taken++; continue; }
    // 推到下一页：底部至少留到这一行的顶上
    return { reserve: Math.min(extent, Math.max(total, Math.ceil(extent - ref.start))), keys, taken };
  }
  return { reserve: Math.ceil(total), keys, taken };
}

export const PAGE_NOTES_CSS = '.qm-footgap{float:left;inline-size:0;margin:0;padding:0;}'
  + '.qm-foot{float:left;clear:both;box-sizing:border-box;inline-size:100%;margin:0;padding:0;overflow:hidden;break-inside:avoid;display:flex;flex-direction:column;justify-content:flex-end;font-size:.82em;line-height:1.5;text-indent:0;}'
  + '.qm-footgap+.qm-footgap,.qm-foot+.qm-footgap{clear:both;}'
  + '.qm-footin{display:block;padding-block-start:1.1em;background:linear-gradient(currentColor,currentColor) no-repeat 0 .55em/5em 1px;}'
  + '.qm-foot.is-vertical .qm-footin{background:linear-gradient(currentColor,currentColor) no-repeat calc(100% - .55em) 0/1px 5em;}'
  + '.qm-footnote{display:flow-root;overflow:hidden;}'
  + '.qm-footnote.is-cut{cursor:pointer;mask-image:linear-gradient(to bottom,#000 calc(100% - 1.5em),transparent);}'
  + '.qm-foot.is-vertical .qm-footnote.is-cut{mask-image:linear-gradient(to left,#000 calc(100% - 1.5em),transparent);}'
  // 书的样式常给注释加缩进、上下留白、藏起来；这几条带 !important 放在底层，压得过书
  + '.qm-footnote :where(.qm-html,.qm-body,aside,ol,ul,li,div,p,section,dl,dd,dt){display:block !important;visibility:visible !important;margin:0 !important;padding:0 !important;border:0 !important;text-indent:0 !important;float:none !important;position:static !important;font-size:inherit !important;line-height:inherit !important;list-style:none !important;}'
  + '.qm-footnote :where(*){color:inherit !important;}'
  + '.qm-foot img{height:1em;width:auto;vertical-align:-0.12em;}'
  // 正文里的 clear 会越过全部占位块，跳到最后一页
  + '.qm-footed .qm-html,.qm-footed .qm-html *{clear:none !important;}';

const box = (cls, vertical) => {
  const el = document.createElement('div');
  el.className = `${cls}${vertical ? ' is-vertical' : ''}`;
  el.setAttribute('data-qm-ui', '');
  return el;
};

/** 注文前面补上注号（注文自己已经以它开头、或注号是图片时不补）。 */
function withLabel(content, label) {
  if (!content || !label || content.textContent.trim().startsWith(label)) return content;
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let first = walker.nextNode();
  while (first && !first.data.trim()) first = walker.nextNode();
  if (!first) return content;
  first.data = first.data.trimStart();
  const mark = document.createElement('span');
  mark.className = 'qm-footmark'; mark.textContent = `${label} `;
  first.before(mark);
  return content;
}

/** 书里自己有浮动的东西（首字下沉、绕排的图）时不能这样排：后来的浮动块不许高过先前的，会被挤到最后。 */
const hasFloats = unit => {
  for (const node of unit.el.querySelectorAll('.qm-html *')) if (getComputedStyle(node).float !== 'none') return true;
  return false;
};

export function clearPageNotes(unit) {
  for (const node of unit.el.querySelectorAll(':scope > .qm-foot, :scope > .qm-footgap')) node.remove();
  unit.el.classList.remove('qm-footed');
}

/**
 * 给一个单元排页底注释（单元须已挂上、不处于冻结）。
 * body(key) → 注文节点（每次新的一份）或 null；geo：pageGeometry()；writing：排版方向。
 * 返回 { ok, notes, layouts }；ok 为 false 时这个单元排不了（书里有浮动），由调用方改排章末。
 */
export function layoutPageNotes(unit, { geo, writing = 'horizontal-tb', body: noteOf }) {
  clearPageNotes(unit);
  const vertical = geo.vertical, extent = vertical ? geo.pageW : geo.pageH;
  const refs = [...unit.el.querySelectorAll('[data-qm-noteref]')].map(node => ({ node, key: node.getAttribute('data-qm-noteref') }));
  if (!refs.length) return { ok: true, notes: 0, layouts: 0 };
  const labels = new Map();
  for (const { key, node } of refs) if (!labels.has(key)) labels.set(key, node.textContent.trim());
  const body = key => withLabel(noteOf(key), labels.get(key));
  if (hasFloats(unit)) return { ok: false, notes: 0, layouts: 0 };

  // 先在一旁量每条注文的高
  const probe = box('qm-foot', vertical), inner = document.createElement('div'), cells = new Map();
  inner.className = 'qm-footin';
  probe.style.cssText = `position:absolute;visibility:hidden;float:none;inline-size:${geo.extent}px;block-size:auto;writing-mode:${writing}`;
  probe.appendChild(inner);
  for (const { key } of refs) {
    if (cells.has(key)) continue;
    const content = body(key), cell = document.createElement('div');
    if (!content) continue;
    cell.className = 'qm-footnote'; cell.appendChild(content); inner.appendChild(cell);
    cells.set(key, { cell, size: 0 });
  }
  if (!cells.size) return { ok: true, notes: 0, layouts: 0 };
  unit.el.parentNode.appendChild(probe);
  const across = node => { const r = node.getBoundingClientRect(); return vertical ? r.width : r.height; };
  let sum = 0;
  const cap = Math.floor(extent * NOTE_MAX_RATIO);
  for (const [key, c] of cells) {
    const size = across(c.cell);
    sum += size;
    c.size = Math.min(size, cap);
    if (size > cap) { c.cell.classList.add('is-cut'); c.cell.setAttribute('data-qm-foot', key); c.cell.style.blockSize = `${cap}px`; }
  }
  const overhead = Math.max(0, across(inner) - sum);
  probe.remove();

  unit.el.classList.add('qm-footed');
  const list = refs.filter(r => cells.has(r.key)), pushed = new Set();
  const place = ref => {
    const rects = [...ref.node.getClientRects()].filter(r => r.width || r.height);
    if (!rects.length) return null;
    const o = unit.el.getBoundingClientRect(), r = rects[0];
    const along = vertical ? r.top - o.top : r.left - o.left;
    const start = !vertical ? r.top - o.top : writing === 'vertical-lr' ? r.left - o.left : o.right - r.right;
    return { page: Math.floor((along + 0.5) / geo.stride), start, end: start + (vertical ? r.width : r.height) };
  };
  let i = 0, done = 0, notes = 0, layouts = 0, last = null;   // done：已经占好位置的页数
  while (i < list.length) {
    const first = place(list[i]);
    if (!first || first.page < done) { i++; continue; }
    const here = [];
    for (let k = i; k < list.length; k++) {
      const at = place(list[k]);
      if (!at) { if (!here.length) i = k + 1; continue; }
      if (at.page !== first.page) break;
      here.push({ key: list[k].key, node: list[k].node, index: k, start: at.start, end: at.end });
    }
    const plan = planPage(here, { extent, overhead, size: key => cells.get(key).size, pushed: ref => pushed.has(ref.node) });
    const rest = here[plan.taken];
    if (rest) pushed.add(rest.node);
    if (plan.reserve <= 0) { i = (here[plan.taken - 1]?.index ?? i) + 1; continue; }
    const gap = box('qm-footgap', vertical), foot = box('qm-foot', vertical);
    gap.style.blockSize = `${(first.page - done) * extent + extent - plan.reserve}px`;
    foot.style.blockSize = `${plan.reserve}px`;
    if (last) last.after(gap, foot); else unit.el.prepend(gap, foot);
    last = foot; done = first.page + 1; layouts++;
    // 让位以后，整块不能拆的东西（带图注的图）可能连注号一起去了下一页：那几条不留在这一页
    const kept = here.slice(0, plan.taken).filter(ref => { const at = place(ref); return at && at.page === first.page; });
    const keys = plan.keys.filter(key => kept.some(ref => ref.key === key));
    if (keys.length) {
      const holder = document.createElement('div');
      holder.className = 'qm-footin';
      for (const key of keys) {
        const { cell } = cells.get(key);
        const copy = cell.cloneNode(false);
        copy.appendChild(body(key));
        holder.appendChild(copy); notes++;
      }
      foot.appendChild(holder);
    }
    const moved = here.slice(0, plan.taken).find(ref => !kept.includes(ref));
    if (moved) { pushed.add(moved.node); i = moved.index; } else i = rest ? rest.index : here[here.length - 1].index + 1;
  }
  return { ok: true, notes, layouts };
}
