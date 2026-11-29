// 目录手动修正（S5）。只改目录树或单元分割，投影（全书文字）一个字不动，所以全局坐标不变：
// · 目录树（EPUB 与 TXT 都有）：升一级、降一级、删去；EPUB 另可按 h1–h3 重建。只换 record.toc，单元不变。
// · TXT：把某一行定为章、卷或正文，按整行文字存进 record.txt.overrides，按原规则重新分章。单元边界与章号会变，
//   所以读位、笔记的 ch、书签要经全局位置换算到新单元（换算在 retargetPositions）。
//   TXT 上的「升一级／降一级／删去」就是「设为卷／设为章／设为正文」，重新分章后仍有效。
// · 旧书（fmt 1，只有 chapters、没有目录树）：不提供修正，要先重新导入（S6）。
// 记忆切片、阅读记录、忆幕 confirmedReadTo 只用全局位置，不受影响；切片里记的 chapterFrom/To 只是显示用的章号。
import { flattenToc } from './qianmu-reader-units.js';
import { splitTxtUnits, txtOverrides } from './qianmu-reader-txt.js';
import { createProjection, topBlocks, projectBlocks, blockHeading } from './qianmu-reader-model.js';
import { sanitizeBookDocument } from './qianmu-reader-sanitize.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
const isTxt = record => record?.format === 2 && record?.parser?.name === 'txt';
/** 这本书能不能修正目录：新格式（有单元与目录树）的书才能。 */
export const tocEditable = record => record?.format === 2 && Array.isArray(record?.units) && Array.isArray(record?.toc) && record.units.length === record.chapters?.length;

/** 目录树 → 平铺的行 [{label, unit, off, depth, broken}]。 */
export const tocFlat = toc => flattenToc(toc).map(({ node, depth }) => ({ label: String(node.label || ''), unit: node.unit, off: node.off || 0, depth, broken: !!node.broken }));

/** 平铺的行 → 目录树。深度规整：不小于 0，不比上一行深一级以上。 */
export function tocTree(rows) {
  const out = [], stack = [];
  let prev = -1;
  for (const row of rows) {
    const depth = Math.max(0, Math.min(prev + 1, Math.floor(Number(row.depth) || 0)));
    const node = { label: row.label, unit: row.unit, off: row.off || 0, depth, children: [] };
    if (row.broken) node.broken = true;
    stack.length = depth;
    (depth ? stack[depth - 1].children : out).push(node);
    stack[depth] = node;
    prev = depth;
  }
  return out;
}

// 第 i 行连同它的子孙（后面比它深的行）
const subtreeEnd = (rows, i) => { let j = i + 1; while (j < rows.length && rows[j].depth > rows[i].depth) j++; return j; };

/** 目录树上的一步：act 'up'（升一级）｜'down'（降一级）｜'delete'（删去，子项升上来）。做不了返回 null。 */
export function tocTreeOp(toc, index, act) {
  const rows = tocFlat(toc);
  const row = rows[index];
  if (!row) return null;
  const end = subtreeEnd(rows, index);
  if (act === 'up') {
    if (row.depth === 0) return null;
    for (let k = index; k < end; k++) rows[k].depth--;
  } else if (act === 'down') {
    if (index === 0 || rows[index - 1].depth < row.depth) return null;
    for (let k = index; k < end; k++) rows[k].depth++;
  } else if (act === 'delete') {
    for (let k = index + 1; k < end; k++) rows[k].depth--;
    rows.splice(index, 1);
  } else return null;
  return tocTree(rows);
}

/**
 * 按 h1–h3 重建目录。unitBlocks[i]：第 i 个单元的顶层块（与渲染、投影同一套），没有就跳过。
 * 块投影出来的字与 chapters[i] 对不上的单元也跳过（宁可少，不指错位置）。用到的标题级别依次排成 0、1、2 层。
 */
export function headingToc(unitBlocks, chapters) {
  const found = [];
  unitBlocks.forEach((blocks, unit) => {
    if (!Array.isArray(blocks) || !blocks.length) return;
    const projected = projectBlocks(blocks);
    if (projected.text !== String(chapters?.[unit]?.content ?? '')) return;
    blocks.forEach((block, b) => {
      const h = blockHeading(block);
      if (h && h.level <= 3 && h.text) found.push({ label: h.text.slice(0, 120), unit, off: projected.blockStarts[b], level: h.level });
    });
  });
  const levels = [...new Set(found.map(f => f.level))].sort((a, b) => a - b);
  return tocTree(found.map(f => ({ label: f.label, unit: f.unit, off: f.off, depth: levels.indexOf(f.level) })));
}

/** 浏览器里：读出一个单元的顶层块（库里存的 XHTML → 再净化 → topBlocks，与阅读视图相同）。 */
export async function storedUnitBlocks(record, bookId, getDoc) {
  const trees = new Map();
  const tree = async i => {
    if (!trees.has(i)) {
      const rec = await getDoc(`${bookId}::d${i}`);
      if (!rec || typeof rec.xhtml !== 'string') { trees.set(i, null); return null; }
      const parsed = new DOMParser().parseFromString(`<body xmlns="${XHTML}">${rec.xhtml}</body>`, 'application/xhtml+xml');
      trees.set(i, parsed.getElementsByTagName('parsererror').length ? null : sanitizeBookDocument(parsed.documentElement, { doc: i, mode: 'stored', resolveCssUrl: () => null }).root);
    }
    return trees.get(i);
  };
  const out = [];
  for (const unit of record.units) {
    const blocks = [];
    for (const part of Array.isArray(unit.parts) ? unit.parts : []) {
      const root = await tree(part.doc);
      if (!root) { blocks.length = 0; break; }
      blocks.push(...topBlocks(root).blocks.slice(part.from, part.to));
    }
    out.push(blocks.length ? blocks : null);
  }
  return out;
}

/**
 * TXT 重新分章：按原规则加上修正表。返回 { record（新）, missing }。投影不变（各章首尾相接，拼起来是同一段全文）。
 * custom：用户自写规则（coread.txtRules），原规则是 custom 时要用。
 */
export function resplitTxtRecord(record, overrides, { custom = null, fallbackChars = 2400 } = {}) {
  const text = record.chapters.map(c => String(c?.content || '')).join('');
  const fixes = txtOverrides(overrides);
  const split = splitTxtUnits(text, { rule: record.txt?.rule || 'auto', custom, fallbackChars, overrides: fixes });
  const chapters = split.units.map(u => ({ title: u.title, content: text.slice(u.start, u.start + u.length) }));
  if (chapters.map(c => c.content).join('') !== text) throw new Error('txt resplit changed the projection');
  return {
    record: { ...record, chapters, units: split.units.map(u => ({ title: u.title, kind: u.kind, start: u.start, length: u.length, parts: [] })), toc: split.toc, txt: { ...(record.txt || {}), overrides: fixes } },
    missing: split.missing,
  };
}

/** TXT：单元 ch 里偏移 off 所在的那一整行（已规整、去了首尾空白）。 */
export function txtLineAt(chapters, ch, off) {
  const text = String(chapters?.[ch]?.content || '');
  const at = Math.max(0, Math.min(text.length, Math.floor(Number(off) || 0)));
  const start = text.lastIndexOf('\n', at - 1) + 1, end = text.indexOf('\n', at);
  return text.slice(start, end < 0 ? text.length : end).trim();
}

/** 修正表里对不上任何一行的（「找不到原位置」）。 */
export function txtMissing(record) {
  const lines = new Set(record.chapters.map(c => String(c?.content || '')).join('').split('\n').map(l => l.trim()));
  return txtOverrides(record.txt?.overrides).filter(o => !lines.has(o.line));
}

/**
 * 单元分割变了以后：读位 {ch, off}、笔记（划线的 ch，书签的 ch）按全局位置换到新单元。全局位置本身不变。
 * 书签没有 from 的（旧数据）按旧单元的起点换。返回 { pos, notes }（notes 为 null 表示没给）。
 */
export function retargetPositions(oldChapters, newChapters, { pos = null, notes = null } = {}) {
  const a = createProjection(oldChapters), b = createProjection(newChapters);
  const place = g => { const ch = b.unitAt(g) ?? 0; return { ch, off: Math.max(0, Math.min(b.lengthOf(ch), g - b.starts[ch])) }; };
  const global = p => (a.starts[Math.max(0, Math.min(a.starts.length - 1, Math.floor(Number(p?.ch) || 0)))] || 0) + Math.max(0, Math.floor(Number(p?.off) || 0));
  const nextPos = pos ? place(Math.min(a.total, global(pos))) : null;
  const nextNotes = Array.isArray(notes) ? notes.map(n => {
    const g = Number.isFinite(n?.from) ? n.from : global({ ch: n?.ch, off: 0 });
    return { ...n, ch: place(g).ch };
  }) : null;
  return { pos: nextPos, notes: nextNotes };
}

/**
 * 一次修正：op = { kind:'tree', index, act } | { kind:'line', line, as } | { kind:'unmark', line } | { kind:'headings' }。
 * ctx：{ custom, unitBlocks?: () => Promise<blocks[]> }。返回 { record, resplit, missing } 或 null（做不了）。
 */
export async function editRecordToc(record, op, ctx = {}) {
  if (!tocEditable(record)) return null;
  const txt = isTxt(record);
  if (txt && (op.kind === 'line' || op.kind === 'unmark' || op.kind === 'tree')) {
    const fixes = txtOverrides(record.txt?.overrides);
    let line = op.line, as = op.as;
    if (op.kind === 'tree') {
      const row = tocFlat(record.toc)[op.index];
      if (!row) return null;
      line = row.label; as = op.act === 'up' ? 'volume' : op.act === 'down' ? 'chapter' : op.act === 'delete' ? 'body' : '';
    }
    line = String(line || '').trim();
    if (!line) return null;
    const rest = fixes.filter(o => o.line !== line);
    const next = op.kind === 'unmark' ? rest : (['chapter', 'volume', 'body'].includes(as) ? [...rest, { line, as }] : null);
    if (!next) return null;
    const { record: rec, missing } = resplitTxtRecord(record, next, ctx);
    return { record: rec, resplit: true, missing };
  }
  if (op.kind === 'tree') {
    const toc = tocTreeOp(record.toc, op.index, op.act);
    return toc ? { record: { ...record, toc }, resplit: false, missing: [] } : null;
  }
  if (op.kind === 'headings' && !txt && typeof ctx.unitBlocks === 'function') {
    const toc = headingToc(await ctx.unitBlocks(), record.chapters);
    return toc.length ? { record: { ...record, toc, tocSource: 'headings' }, resplit: false, missing: [] } : null;
  }
  return null;
}

/* ── 目录抽屉里的编辑模式（标记与委托点击；没有说明文字） ── */

/** 编辑列表的标记。rows：tocFlat；missing：「找不到原位置」的修正 [{line}]；txt：TXT 书（图标含义是卷／章／正文）。 */
export function renderTocEditor({ rows, missing = [], txt = false, headings = false }, esc) {
  const t = txt ? ['设为卷', '设为章', '设为正文'] : ['升一级', '降一级', '删去'];
  const btn = (act, i, icon, title) => `<button type="button" data-toc-act="${act}" data-i="${i}" title="${title}" aria-label="${title}"><i class="fa-solid ${icon}"></i></button>`;
  const list = rows.map((r, i) => `<div class="sd-reader-tocedit-row" style="--depth:${Math.min(4, r.depth || 0)}"><span>${esc(r.label)}</span>${btn('up', i, 'fa-arrow-left', t[0])}${btn('down', i, 'fa-arrow-right', t[1])}${btn('delete', i, 'fa-xmark', t[2])}</div>`).join('');
  const lost = missing.map((m, i) => `<div class="sd-reader-tocedit-row is-missing"><span>${esc(m.line)}</span><em>找不到原位置</em><button type="button" data-toc-act="unmark" data-i="${i}" title="移除" aria-label="移除"><i class="fa-solid fa-xmark"></i></button></div>`).join('');
  return `<div class="sd-reader-tocedit-bar">${headings ? '<button type="button" data-toc-act="headings">按标题重建</button>' : ''}<button type="button" data-toc-act="done">完成</button></div>${list}${lost}`;
}

/** 目录页顶上的「编辑目录」钮（能修正的书才有）。 */
export const tocEditToggle = record => (tocEditable(record) ? '<div class="sd-reader-tocedit-bar"><button type="button" class="sd-reader-toc-edit-btn" title="编辑目录" aria-label="编辑目录"><i class="fa-solid fa-pen"></i></button></div>' : '');

/**
 * 阅读中的一次修正：读库、改、存。TXT 重新分章时把 view（宿主的 readerView）的读位与笔记章号换到新单元。
 * 返回 { cache: {chapters, units, toc, projection}, resplit, notesMoved } 或 null（做不了）。store：blobstore 模块。
 */
export async function applyReaderTocEdit(op, { view, store, custom = null }) {
  const id = view.bookId, rec = await store.getBook(id);
  const out = await editRecordToc(rec, op, { custom, unitBlocks: () => storedUnitBlocks(rec, id, k => store.getReaderDoc(k)) });
  if (!out) return null;
  await store.putBook(id, out.record);
  const { chapters, units, toc } = out.record;
  let notesMoved = false;
  if (out.resplit) {
    const moved = retargetPositions(rec.chapters, chapters, { pos: { ch: view.chapterIndex, off: view.offset }, notes: view.notes?.notes });
    view.chapterIndex = moved.pos.ch; view.offset = moved.pos.off; view.seenTo = null;
    if (moved.notes && view.notes) { view.notes = { ...view.notes, notes: moved.notes }; notesMoved = true; }
  }
  return { cache: { chapters, units, toc, projection: createProjection(chapters) }, resplit: out.resplit, notesMoved };
}

/**
 * 目录页里的编辑模式。tab：.sd-reader-ptab-toc；外壳重建后重新绑一次，编辑状态记在 view.tocEditing 上。ctx：
 *   view()            → 宿主的 readerView
 *   store             blobstore 模块（读书记录）
 *   stage             外壳根（找划线工具条里的「设为章名」，只在编辑 TXT 目录时露出）
 *   apply(op)         → Promise（做完修正；宿主随后重建外壳）
 *   done()            退出编辑（宿主重画目录）
 *   esc               转义
 */
export function bindTocEditor(tab, ctx) {
  if (!tab) return () => {};
  let busy = false, rows = [], missing = [];
  const setEditing = (on, txt = false) => {
    const view = ctx.view(); if (view) view.tocEditing = on;
    const heading = ctx.stage?.querySelector('[data-act="heading"]'); if (heading) heading.hidden = !(on && txt);
  };
  const paint = async () => {
    const record = await ctx.store.getBook(ctx.view()?.bookId);
    if (!tab.isConnected) return;
    if (!tocEditable(record)) { setEditing(false); return; }
    const txt = isTxt(record);
    setEditing(true, txt);
    rows = tocFlat(record.toc); missing = txt ? txtMissing(record) : [];
    tab.innerHTML = renderTocEditor({ rows, missing, txt, headings: !txt && record.units.some(u => Array.isArray(u.parts) && u.parts.length) }, ctx.esc);
  };
  const repaint = () => paint().catch(error => console.warn('[qianmu] toc edit', error));
  const onClick = async event => {
    if (event.target.closest?.('.sd-reader-toc-edit-btn')) { event.stopPropagation(); await repaint(); return; }
    const btn = ctx.view()?.tocEditing ? event.target.closest?.('[data-toc-act]') : null;
    if (!btn) return;
    event.stopPropagation();
    const act = btn.dataset.tocAct, i = Number(btn.dataset.i);
    if (act === 'done') { setEditing(false); ctx.done(); return; }
    if (busy) return;
    busy = true;
    try { await ctx.apply(act === 'headings' ? { kind: 'headings' } : act === 'unmark' ? { kind: 'unmark', line: missing[i]?.line } : { kind: 'tree', index: i, act }); }
    finally { busy = false; }
  };
  tab.addEventListener('click', onClick);
  if (ctx.view()?.tocEditing) void repaint();
  return () => tab.removeEventListener('click', onClick);
}
