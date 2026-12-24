// 「章」是什么（方案 2.5）：阅读顺序信 spine，导航信目录。由净化后的 spine 文档与目录树切出阅读单元，
// 再把目录项换算成 {unit, off}。纯函数，只走抽象树接口。
//
// 规则（按顺序）：
// · 目录可信时：每个 linear 文档一个候选单元；同一文档里最浅一层的目录项有两条以上、锚点都在、顺序递增且落在
//   不同的顶层块上，就在这些块处拆开；锚点找不到只放弃这一个文件的拆分（目录项标 broken，指向文档开头）。
//   没有目录项指向的文档：第一个有字的块不是标题、前一个单元来自目录 → 并进前一单元（续篇）；否则自成单元，
//   标题取第一个 h1–h3、landmarks／guide 的类型名，在第一个目录项之前叫「扉页」，其余叫「未加入目录」。不用 <title>。
// · 目录标签多半是文件名或 id（如 text00000、cover1、UnKnown）时判为无效目录。
// · 没有可信目录：有两个以上 h1–h3 就按标题生成目录树（tocSource 'headings'）；连标题也没有，就把每个顶层块的文字
//   当成 TXT 的行跑章名规则，在命中的块处拆单元（tocSource 'rule'）。
// · 目录只有一两条、正文却超过 6 万字（转换软件自动填的「Start」）：先找正文里印着的目录（tocSource 'printed'），再看标题与
//   章名规则；都认不出就仍用原来的目录。
// · 单元投影超过 6 万字、又有两个以上顶层 h1／h2 时，在这些标题处再拆一次。
import { topBlocks, projectBlocks, blockHeading, plainText } from './qianmu-reader-model.js';
import { analyzeTitleRules, pickTitleRule, titleCuts } from './qianmu-reader-txt.js';
import { printedContents } from './qianmu-reader-printed-toc.js';
import { attrOf, walkElements, ELEMENT } from './qianmu-reader-tree.js';

export const LARGE_UNIT_CHARS = 60000;
const THIN_TOC = 2;
const LANDMARK_TITLES = { cover: '封面', titlepage: '扉页', 'title-page': '扉页', 'copyright-page': '版权页', copyright: '版权页', preface: '前言', foreword: '序', toc: '目录', 'table-of-contents': '目录' };
const JUNK_LABEL = /^(?:unknown|untitled|none|null|undefined|未知|无标题|未命名)$/i;
const FILEISH_LABEL = /^(?:text|cover|index|split|part|page|html|xhtml|section|file|item|id|chapter|content|body)[\w-]*\d+$/i;

const baseName = href => String(href || '').split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();

/** 目录标签多数是文件名、manifest id 或「UnKnown」之类时，这份目录不可信。 */
export function tocLooksInvalid(flat, names = []) {
  const labels = flat.map(e => String(e.node.label || '').trim()).filter(Boolean);
  if (!labels.length) return true;
  const known = new Set(names.map(n => String(n || '').toLowerCase()).filter(Boolean));
  let junk = 0;
  for (const label of labels) {
    const lower = label.toLowerCase();
    if (JUNK_LABEL.test(label) || known.has(lower) || known.has(baseName(lower)) || (FILEISH_LABEL.test(label) && !/\s/.test(label))) junk++;
  }
  return junk * 2 > labels.length;
}

export function flattenToc(nodes, depth = 0, out = []) {
  for (const node of nodes || []) {
    out.push({ node, depth });
    flattenToc(node.children, depth + 1, out);
  }
  return out;
}

// 每个文档：顶层块、id → 块号、块的标题信息（惰性）、块文字（惰性）。
function prepareDoc(doc) {
  const { chain, blocks } = topBlocks(doc.root);
  const idBlock = new Map();
  for (const el of chain) { const id = attrOf(el, 'id'); if (id) idBlock.set(id, 0); }
  blocks.forEach((nodes, i) => {
    for (const node of nodes) {
      if (node.nodeType !== ELEMENT) continue;
      const id = attrOf(node, 'id'); if (id && !idBlock.has(id)) idBlock.set(id, i);
      walkElements(node, el => { const inner = attrOf(el, 'id'); if (inner && !idBlock.has(inner)) idBlock.set(inner, i); });
    }
  });
  const headings = [], texts = [];
  return {
    ...doc, blocks, idBlock,
    heading: i => (headings[i] !== undefined ? headings[i] : (headings[i] = blockHeading(blocks[i]))),
    text: i => (texts[i] !== undefined ? texts[i] : (texts[i] = plainText(blocks[i]))),
  };
}

// 第一个有字的块是不是标题（续篇判断）。
function firstTextIsHeading(d) {
  for (let i = 0; i < d.blocks.length; i++) {
    if (!d.text(i).replace(/〔图(?:：[^〕]*)?〕/g, '').trim()) continue;
    return !!d.heading(i) && d.heading(i).level <= 3;
  }
  return false;
}
function firstHeadingTitle(d) {
  for (let i = 0; i < d.blocks.length; i++) {
    const h = d.heading(i);
    if (h && h.level <= 3 && h.text) return h.text.slice(0, 80);
  }
  return '';
}

/**
 * docs: [{ index, href, linear, root（净化后的 body 树）, cover?: true, landmark?: 'cover'|'copyright-page'… }]
 * toc: [{ label, doc, id, href, children }]（doc 为 spine 文档下标；找不到的为 null；id 是加了前缀的 id）
 * opts: { tocSource: 'nav'|'ncx', names: [manifest id 与文件名，判断无效目录用], landmarks: [{type, label, doc, id}] }
 * 返回 { units, chapters, toc, tocSource, landmarks, ruleStats, warnings }。
 */
export function buildUnits(docs, toc, opts = {}) {
  const warnings = [];
  const prepared = docs.map(prepareDoc);
  const linear = prepared.filter(d => d.linear !== false);
  const byIndex = new Map(prepared.map(d => [d.index, d]));
  let flat = flattenToc(toc);
  let tocSource = opts.tocSource || (flat.length ? 'nav' : 'headings');
  if (flat.length && tocLooksInvalid(flat, opts.names || [])) { warnings.push('书里的目录像是文件名，已改为按正文识别章节'); flat = []; }
  const blockLines = () => {
    const lines = [], where = [];
    let total = 0;
    for (const d of linear) if (!d.cover) for (let i = 0; i < d.blocks.length; i++) { const t = d.text(i); lines.push(t); where.push({ doc: d.index, block: i }); total += t.length + 1; }
    return { lines, where, total };
  };
  let body = null, printed = null;
  if (flat.length <= THIN_TOC) {
    body = blockLines();
    printed = printedContents(body.lines);
    if (flat.length && body.total > LARGE_UNIT_CHARS) {
      const headings = linear.reduce((n, d) => n + (d.cover ? 0 : d.blocks.filter((nodes, i) => HEADING_TAG(nodes) && d.heading(i)?.level <= 3).length), 0);
      if (printed || headings > THIN_TOC || pickTitleRule(analyzeTitleRules(body.lines, { totalChars: body.total }).stats)) { warnings.push('书里的目录不完整，已改为按正文识别章节'); flat = []; }
    } else if (flat.length) printed = null;
  }
  const cutsByDoc = new Map();
  const addCut = (doc, cut) => { if (!cutsByDoc.has(doc)) cutsByDoc.set(doc, []); cutsByDoc.get(doc).push(cut); };
  const refs = [];          // 目录项 → {node, doc, block, id, broken}
  let outToc = [];
  let ruleStats = null;

  const untocCut = (d, seenToc) => {
    const heading = firstHeadingTitle(d);
    const landmark = LANDMARK_TITLES[String(d.landmark || '').toLowerCase()] || '';
    return { block: 0, title: heading || landmark || (seenToc ? '未加入目录' : '扉页'), kind: seenToc ? 'untoc' : 'front' };
  };

  if (flat.length) {
    // ── 目录可信 ──
    const entriesByDoc = new Map();
    for (const e of flat) {
      const d = e.node.doc != null ? byIndex.get(e.node.doc) : null;
      const ref = { node: e.node, depth: e.depth, doc: d ? d.index : null, id: e.node.id || '', block: null, broken: !d || d.linear === false };
      if (d) {
        if (ref.id) { const b = d.idBlock.get(ref.id); if (b == null) ref.broken = true; else ref.block = b; }
        else ref.block = 0;
      }
      refs.push(ref);
      if (d && d.linear !== false) { if (!entriesByDoc.has(d.index)) entriesByDoc.set(d.index, []); entriesByDoc.get(d.index).push(ref); }
    }
    let lastKind = '', seenToc = false;
    for (const d of linear) {
      const entries = entriesByDoc.get(d.index) || [];
      if (d.cover) { addCut(d.index, { block: 0, title: '封面', kind: 'cover' }); lastKind = 'cover'; continue; }
      if (!entries.length) {
        if (lastKind === 'toc' && !firstTextIsHeading(d)) continue;   // 续篇：并进前一单元
        const cut = untocCut(d, seenToc);
        addCut(d.index, cut); lastKind = cut.kind; continue;
      }
      const minDepth = Math.min(...entries.map(e => e.depth));
      const top = entries.filter(e => e.depth === minDepth);
      const blocks = top.map(e => e.block);
      const splittable = top.length >= 2 && blocks.every(b => b != null) && blocks.every((b, i) => i === 0 || b > blocks[i - 1]);
      if (splittable) top.forEach((e, i) => addCut(d.index, { block: i === 0 ? 0 : e.block, title: e.node.label, kind: 'toc' }));
      else addCut(d.index, { block: 0, title: top[0].node.label, kind: 'toc' });
      for (const e of entries) if (e.block == null) { e.broken = true; e.block = 0; }
      lastKind = 'toc'; seenToc = true;
    }
  } else {
    // ── 没有可信目录：先看标题，再跑章名规则 ──
    let headingCount = 0;
    for (const d of linear) if (!d.cover) for (let i = 0; i < d.blocks.length && headingCount < 2; i++) if (d.heading(i)?.level <= 3 && HEADING_TAG(d.blocks[i])) headingCount++;
    if (printed) {
      tocSource = 'printed';
      for (const d of linear) if (d.cover) addCut(d.index, { block: 0, title: '封面', kind: 'cover' });
      const firstContent = linear.find(d => !d.cover && d.blocks.length), first = body.where[printed[0].index];
      if (first.doc !== firstContent.index || first.block > 0) addCut(firstContent.index, { block: 0, title: '扉页', kind: 'front' });
      let parent = null, last = -1;
      for (const cut of printed) {
        const at = body.where[cut.index], node = { label: cut.title, children: [] };
        if (cut.depth === 0 || !parent) { outToc.push(node); parent = node; } else parent.children.push(node);
        refs.push({ node, doc: at.doc, block: at.block, id: '', broken: false });
        // 章和它的第一节落在同一行：只分一次，单元用小节的名字，章名在目录里
        if (cut.index === last) cutsByDoc.get(at.doc)[cutsByDoc.get(at.doc).length - 1].title = cut.title;
        else addCut(at.doc, { block: at.block, title: cut.title, kind: 'toc' });
        last = cut.index;
      }
    } else if (headingCount >= 2) {
      tocSource = 'headings';
      let lastKind = '', seenToc = false;
      const stack = [];
      for (const d of linear) {
        if (d.cover) { addCut(d.index, { block: 0, title: '封面', kind: 'cover' }); lastKind = 'cover'; continue; }
        const title = firstHeadingTitle(d);
        if (!title) {
          if (lastKind === 'toc') continue;
          const cut = untocCut(d, seenToc); addCut(d.index, cut); lastKind = cut.kind; continue;
        }
        addCut(d.index, { block: 0, title, kind: 'toc' }); lastKind = 'toc'; seenToc = true;
        for (let i = 0; i < d.blocks.length; i++) {
          const h = d.heading(i);
          if (!h || h.level > 3 || !h.text || !HEADING_TAG(d.blocks[i])) continue;
          const node = { label: h.text.slice(0, 80), children: [] };
          while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
          (stack.length ? stack[stack.length - 1].node.children : outToc).push(node);
          stack.push({ level: h.level, node });
          refs.push({ node, doc: d.index, block: i, id: '', broken: false });
        }
      }
    } else {
      const { lines, where, total } = body || blockLines();
      const analysis = analyzeTitleRules(lines, { totalChars: total });
      ruleStats = analysis.stats;
      const chosen = pickTitleRule(analysis.stats);
      const { cuts, hierarchy } = titleCuts(analysis, chosen);
      if (cuts.length) {
        tocSource = 'rule';
        let started = false, volumeNode = null;
        const firstContent = linear.find(d => !d.cover && d.blocks.length);
        for (const d of linear) if (d.cover) addCut(d.index, { block: 0, title: '封面', kind: 'cover' });
        const first = where[cuts[0].index];
        if (firstContent && (first.doc !== firstContent.index || first.block > 0)) addCut(firstContent.index, { block: 0, title: '扉页', kind: 'front' });
        for (const cut of cuts) {
          const at = where[cut.index];
          const node = { label: cut.title, children: [] };
          if (hierarchy && cut.kind === 'volume') { volumeNode = node; outToc.push(node); }
          else (volumeNode ? volumeNode.children : outToc).push(node);
          addCut(at.doc, { block: at.block, title: cut.title, kind: 'toc' });
          refs.push({ node, doc: at.doc, block: at.block, id: '', broken: false });
          started = true;
        }
        if (!started) tocSource = 'headings';
      } else {
        tocSource = 'headings';
        let lastKind = '';
        for (const d of linear) {
          if (d.cover) { addCut(d.index, { block: 0, title: '封面', kind: 'cover' }); lastKind = 'cover'; continue; }
          addCut(d.index, { block: 0, title: firstHeadingTitle(d), kind: lastKind ? 'untoc' : 'front' }); lastKind = 'untoc';
        }
      }
    }
  }

  // ── 由分割点组出单元 ──
  let units = [];
  let cur = null;
  for (const d of linear) {
    const cuts = (cutsByDoc.get(d.index) || []).sort((a, b) => a.block - b.block)
      .filter((c, i, list) => i === 0 || c.block !== list[i - 1].block);
    const n = d.blocks.length;
    const firstCut = cuts.length ? cuts[0].block : n;
    if (firstCut > 0 && n) {
      if (!cur) { cur = { title: '扉页', kind: 'front', parts: [] }; units.push(cur); }
      cur.parts.push({ doc: d.index, from: 0, to: Math.min(firstCut, n) });
    }
    cuts.forEach((cut, i) => {
      cur = { title: String(cut.title || '').slice(0, 120), kind: cut.kind, parts: [] };
      units.push(cur);
      const to = i + 1 < cuts.length ? cuts[i + 1].block : n;
      if (to > cut.block) cur.parts.push({ doc: d.index, from: cut.block, to });
    });
  }

  // ── 投影；超大单元在顶层 h1／h2 处再拆 ──
  const blocksOf = unit => unit.parts.flatMap(p => byIndex.get(p.doc).blocks.slice(p.from, p.to));
  const projected = [];
  for (const unit of units) {
    let proj = projectBlocks(blocksOf(unit));
    if (proj.text.length > LARGE_UNIT_CHARS) {
      const splits = splitLargeUnit(unit, byIndex);
      if (splits) {
        warnings.push(`「${unit.title || '未命名'}」超过 ${LARGE_UNIT_CHARS} 字，已按其中的标题再分开`);
        for (const piece of splits) projected.push({ unit: piece, proj: projectBlocks(blocksOf(piece)) });
        continue;
      }
    }
    projected.push({ unit, proj });
  }
  // 没有字、也没有目录项指向的单元（空白页）不要
  const blockLoc = new Map();
  const referenced = new Set(refs.filter(r => r.doc != null).map(r => `${r.doc}:${r.block}`));
  const kept = projected.filter(({ unit, proj }) => proj.text.length > 0 || unit.kind === 'cover'
    || unit.parts.some(p => [...Array(p.to - p.from).keys()].some(k => referenced.has(`${p.doc}:${p.from + k}`))));
  let start = 0;
  const outUnits = [], chapters = [];
  kept.forEach(({ unit, proj }, ui) => {
    let k = 0;
    for (const part of unit.parts) for (let b = part.from; b < part.to; b++) blockLoc.set(`${part.doc}:${b}`, { unit: ui, off: proj.blockStarts[k++] ?? 0, ids: proj.ids });
    const out = { title: unit.title, kind: unit.kind, start, length: proj.text.length, parts: unit.parts };
    if (unit.kind === 'cover') out.fullPage = true;
    if (proj.figs.length) out.figs = proj.figs;
    outUnits.push(out);
    chapters.push({ title: unit.title, content: proj.text });
    start += proj.text.length;
  });

  // ── 目录项 → {unit, off} ──
  let lastUnit = 0;
  const locate = ref => {
    const loc = ref.doc != null ? blockLoc.get(`${ref.doc}:${ref.block ?? 0}`) : null;
    if (!loc) return { unit: lastUnit, off: 0, broken: true };
    lastUnit = loc.unit;
    const exact = ref.id && loc.ids.has(ref.id) ? loc.ids.get(ref.id) : loc.off;
    return { unit: loc.unit, off: exact, broken: !!ref.broken };
  };
  const refOf = new Map(refs.map(r => [r.node, r]));
  const mapNodes = (nodes, depth) => (nodes || []).map(node => {
    const ref = refOf.get(node);
    const at = ref ? locate(ref) : { unit: lastUnit, off: 0, broken: true };
    const out = { label: String(node.label || '').replace(/\s+/g, ' ').trim().slice(0, 120), unit: at.unit, off: at.off, depth, children: [] };
    if (node.href) out.href = node.href;
    if (at.broken) out.broken = true;
    out.children = mapNodes(node.children, depth + 1);
    return out;
  });
  const finalToc = mapNodes(flat.length ? toc : outToc, 0);
  const landmarks = (opts.landmarks || []).map(l => {
    const d = l.doc != null ? byIndex.get(l.doc) : null;
    const block = d ? (l.id ? d.idBlock.get(l.id) ?? 0 : 0) : 0;
    const loc = d ? blockLoc.get(`${d.index}:${block}`) : null;
    return loc ? { type: l.type, label: l.label || '', unit: loc.unit, off: loc.off } : null;
  }).filter(Boolean);
  return { units: outUnits, chapters, toc: finalToc, tocSource, landmarks, ruleStats, warnings };
}

// 顶层块本身就是 h1–h3（不是正文里夹着的标题）。
function HEADING_TAG(nodes) {
  return nodes.length === 1 && nodes[0].nodeType === ELEMENT && /^h[1-3]$/.test(String(nodes[0].localName || '').toLowerCase());
}

function splitLargeUnit(unit, byIndex) {
  const marks = [];
  unit.parts.forEach((part, pi) => {
    const d = byIndex.get(part.doc);
    for (let b = part.from; b < part.to; b++) {
      if (pi === 0 && b === part.from) continue;
      const node = d.blocks[b];
      if (node.length === 1 && node[0].nodeType === ELEMENT && /^h[12]$/.test(String(node[0].localName || '').toLowerCase())) marks.push({ pi, b, title: d.text(b) });
    }
  });
  if (marks.length < 2) return null;
  const pieces = [];
  let current = { title: unit.title, kind: unit.kind, parts: [] };
  pieces.push(current);
  unit.parts.forEach((part, pi) => {
    let from = part.from;
    for (const m of marks.filter(x => x.pi === pi)) {
      if (m.b > from) current.parts.push({ doc: part.doc, from, to: m.b });
      current = { title: m.title.slice(0, 120), kind: unit.kind, parts: [] };
      pieces.push(current);
      from = m.b;
    }
    if (part.to > from) current.parts.push({ doc: part.doc, from, to: part.to });
  });
  return pieces;
}

/**
 * 目录抽屉的行：目录树按层级展开，没进目录的单元（扉页、封面、未加入目录）按阅读顺序插在前后。
 * 旧书没有 toc：一章一行。返回 [{label, unit, off, depth, untoc, broken}]。
 */
export function tocDisplayRows(record) {
  const units = Array.isArray(record?.units) ? record.units : null;
  const chapters = Array.isArray(record?.chapters) ? record.chapters : [];
  if (!units || !Array.isArray(record?.toc)) return chapters.map((ch, i) => ({ label: ch?.title || `第 ${i + 1} 节`, unit: i, off: 0, depth: 0, untoc: false, broken: false }));
  const rows = [];
  for (const { node, depth } of flattenToc(record.toc)) rows.push({ label: node.label || `第 ${node.unit + 1} 节`, unit: node.unit, off: node.off || 0, depth, untoc: false, broken: !!node.broken });
  const covered = new Set(rows.map(r => r.unit));
  const out = [];
  let ri = 0;
  units.forEach((unit, i) => {
    while (ri < rows.length && rows[ri].unit < i) out.push(rows[ri++]);
    if (!covered.has(i)) out.push({ label: unit.title || (unit.kind === 'cover' ? '封面' : `第 ${i + 1} 节`), unit: i, off: 0, depth: 0, untoc: unit.kind !== 'toc', broken: false });
  });
  while (ri < rows.length) out.push(rows[ri++]);
  return out;
}
