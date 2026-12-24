// PDF → 内存 EPUB：用原样引入的 pdf.js 取出文字、书签、链接，拼回段落后走 parseEpubBook，与别的格式同一套后续。
// PDF 只有一行行摆好位置的字，没有「段落」：按行距、首行缩进、上一行有没有写满来接；重复的页眉页脚与页码去掉；
// 比正文大的短行当标题。没有字的页、带插图的页把图截下来。整本没有字（扫描件）的不收。
// pdf.js 不进启动包，导入 PDF 时才下载；Worker 由它自己起。
import { buildVirtualEpub, xhtmlDocument, docHref, esc } from './qianmu-reader-virtual-epub.js';

export const PDF_PARSER_VERSION = 1;
const BASE = '../../vendor/pdfjs-dist-5.7.284/';
const DOC_CHARS = 30000, IMAGE_LIMIT = 300, RENDER_WIDTH = 1200;
const errorOf = code => Object.assign(new Error(code), { code });
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f“”‘’—…]/;
const MARKER = /\[\d{1,4}\]|[①-⑳]|\d{1,3}/g;
const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

async function loadPdfjs() {
  const url = path => new URL(BASE + path, import.meta.url).href;
  const lib = await import(url('pdf.min.mjs'));
  lib.GlobalWorkerOptions.workerSrc = url('pdf.worker.min.mjs');
  return { lib, cMapUrl: url('cmaps/') };
}

/** 一页的文字项 → 行：[{ text, x, right, y, size, items }]。同一条基线上（含上标）的并成一行，顺序照文件里的。 */
export function pdfLines(items) {
  const lines = [];
  let line = null;
  for (const it of items) {
    if (!it?.str) continue;
    const [, , c, d, x, y] = it.transform, size = Math.hypot(c, d) || it.height || 1;
    const item = { str: it.str, x, y, size, right: x + (it.width || 0) };
    const near = line && Math.abs(line.y - y) < Math.max(line.size, size) * 0.6 && x >= line.right - line.size * 2;
    if (!near) { if (!it.str.trim()) continue; line = { y, size, x, right: item.right, items: [] }; lines.push(line); }
    if (size > line.size) { line.size = size; line.y = y; }
    line.items.push(item);
    line.right = Math.max(line.right, item.right);
  }
  for (const l of lines) l.text = l.items.map(i => i.str).join('').replace(/\s+/g, ' ').trim();
  return lines.filter(l => l.text);
}

const shape = text => text.replace(/\s/g, '').replace(/\d+|[ivxlc]{1,6}(?=$)/gi, '#');

/** 页眉、页脚、页码：每页头两行、末两行里，数字抹掉后在好几页同样位置重复的。返回要去掉的行的集合。 */
export function repeatedLines(pages) {
  const seen = new Map(), out = new Set();
  const edges = page => [...new Set([...page.lines.slice(0, 2), ...page.lines.slice(-2)])];
  for (const page of pages) for (const l of edges(page)) {
    const edge = l.y > page.height * 0.88 || l.y < page.height * 0.12;
    if (!edge || l.text.length > 60) continue;
    const key = `${shape(l.text)}@${Math.round(l.y / 6)}`;
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(l);
  }
  const need = Math.max(3, Math.min(8, pages.length * 0.05));
  for (const list of seen.values()) if (list.length >= need && (/#/.test(shape(list[0].text)) || new Set(list.map(l => l.text)).size === 1)) for (const l of list) out.add(l);
  return out;
}

const joinText = (a, b) => {
  if (!a) return b;
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  return CJK.test(a[a.length - 1]) || CJK.test(b[0]) ? a + b : `${a} ${b}`;
};

/**
 * 各页的行 → 段落：[{ kind: 'p'|'h', level, lines }]；图片块 { kind: 'img', page, y, … } 由调用方事先放进 page.figures。
 * 段落分界：行距明显变大、字号变了、首行缩进、上一行没写满且以句读结尾。跨页时上一段写满而且没说完才接着。
 */
export function pdfBlocks(pages) {
  const all = pages.flatMap(p => p.lines), weight = new Map();
  for (const l of all) { const s = Math.round(l.size * 2) / 2; weight.set(s, (weight.get(s) || 0) + l.text.length); }
  const body = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] || 12;
  const bodyLines = all.filter(l => Math.abs(l.size - body) < 0.6);
  const lefts = new Map();
  for (const l of bodyLines) { const x = Math.round(l.x); lefts.set(x, (lefts.get(x) || 0) + 1); }
  const left = Math.min(...[...lefts].filter(([, n]) => n >= bodyLines.length * 0.1).map(([x]) => x), Infinity);
  const rights = bodyLines.map(l => l.right).sort((a, b) => a - b), right = rights[Math.floor(rights.length * 0.8)] || 0;
  const gaps = [];
  for (const p of pages) for (let i = 1; i < p.lines.length; i++) { if (Math.abs(p.lines[i].size - body) >= 0.6 || Math.abs(p.lines[i - 1].size - body) >= 0.6) continue; const g = p.lines[i - 1].y - p.lines[i].y; if (g > 0 && g < body * 4) gaps.push(Math.round(g * 2) / 2); }
  // 行距取较小的那一种（段距比行距大，短段多的书中位数会落在段距上）
  const tally = new Map(); for (const g of gaps) tally.set(g, (tally.get(g) || 0) + 1);
  const pitch = Math.min(...[...tally].filter(([, n]) => n >= gaps.length * 0.1).map(([g]) => g), median(gaps) || body * 1.5);
  const sizes = [...new Set(all.filter(l => l.size > body * 1.15 && l.text.length <= 60).map(l => Math.round(l.size)))].sort((a, b) => b - a);
  const levelOf = l => (l.size > body * 1.15 && l.text.length <= 60 ? Math.min(3, sizes.indexOf(Math.round(l.size)) + 1) : 0);
  const full = l => l.right >= right - body * 2.2;
  const ended = l => /[。！？!?…”」』）)：:.]$/.test(l.text);
  const noteLine = l => l.size < body * 0.95 && /^(?:\[\d{1,4}\]|[①-⑳]|\*)/.test(l.text);   // 小字、以注号开头：一条注释
  const blocks = [];
  let cur = null, prev = null;
  for (const page of pages) {
    const figures = [...(page.figures || [])].sort((a, b) => b.y - a.y);
    let first = true;
    for (const [i, l] of page.lines.entries()) {
      while (figures.length && figures[0].y > l.y) { blocks.push({ kind: 'img', ...figures.shift() }); cur = null; }
      const level = levelOf(l), indent = l.x - left > body * 0.8 && l.x - left < body * 4;
      let fresh = !cur || cur.level !== level;
      if (!fresh) {
        const gap = prev.y - l.y;
        const below = page.lines[i + 1] ? l.y - page.lines[i + 1].y : 0;
        // 页首的独立短行（下面空得比行距大、又没说完）是小节名，不接上一页
        const alone = first && !level && l.text.length <= 40 && !ended(l) && !full(l) && below > pitch * 1.35;
        if (noteLine(l) || alone) fresh = true;
        else if (cur.note) fresh = Math.abs(l.size - prev.size) > 0.6 || (!first && gap > pitch * 1.35);   // 注释第二行是悬挂缩进，不算新段
        else if (first) fresh = indent || (level ? false : !full(prev) || ended(prev) && !full(prev));
        else fresh = gap < 0 || gap > pitch * 1.35 || (!level && indent && prev.x - left < body * 0.8) || (!level && indent && ended(prev));
      }
      if (fresh) { cur = { kind: level ? 'h' : 'p', level, note: noteLine(l), lines: [] }; blocks.push(cur); }
      l.block = cur; cur.lines.push(l); prev = l; first = false;
    }
    for (const f of figures) { blocks.push({ kind: 'img', ...f }); cur = null; }
  }
  return blocks;
}

// 页上某个位置（PDF 坐标，y 向上）对应的行：基线在它下方的第一行
const lineAt = (page, y) => page?.lines.find(l => l.y <= (y ?? Infinity) + 1) || page?.lines[page.lines.length - 1] || null;

// 注号：链接框里的 [1]、①。在那几个文字项里找位置对得上的那一处
function markLink(page, rect, href, id) {
  const [x0, y0, x1, y1] = rect, mid = (x0 + x1) / 2;
  let best = null;
  for (const l of page.lines) for (const it of l.items) {
    if (it.right < x0 || it.x > x1 || it.y > y1 || it.y + it.size < y0) continue;
    for (const m of it.str.matchAll(MARKER)) {
      const per = (it.right - it.x) / it.str.length, at = it.x + per * (m.index + m[0].length / 2), off = Math.abs(at - mid);
      if (off < it.size * 1.5 && (!best || off < best.off)) best = { off, l, it, m };
    }
  }
  if (!best || (/^\d+$/.test(best.m[0]) && best.it.str.trim() !== best.m[0])) return null;
  (best.it.links ||= []).push({ at: best.m.index, end: best.m.index + best.m[0].length, href, id });
  return best.l;
}

const itemHtml = it => {
  if (!it.links) return esc(it.str);
  let out = '', pos = 0;
  for (const k of [...it.links].sort((a, b) => a.at - b.at)) { if (k.at < pos) continue; out += `${esc(it.str.slice(pos, k.at))}<a id="${k.id}" href="${k.href}">${esc(it.str.slice(k.at, k.end))}</a>`; pos = k.end; }
  return out + esc(it.str.slice(pos));
};
const blockHtml = block => {
  let html = '', text = '';
  for (const l of block.lines) {
    const next = l.items.map(i => i.str).join('').trim();
    const joined = joinText(text, next), cut = text && joined.length < text.length + next.length;
    if (cut) html = html.slice(0, -1);
    html += (text && joined.length > text.length + next.length ? ' ' : '') + l.items.map(itemHtml).join('').trim();
    text = joined;
  }
  return html;
};

// 页上图片的外框：跟着画图指令里的坐标变换走
function imageBoxes(ops, OPS) {
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [], out = [];
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (args?.[0]) ctm = mul(ctm, args[0]); }
    else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const xs = [ctm[4], ctm[4] + ctm[0], ctm[4] + ctm[2], ctm[4] + ctm[0] + ctm[2]], ys = [ctm[5], ctm[5] + ctm[1], ctm[5] + ctm[3], ctm[5] + ctm[1] + ctm[3]];
      out.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
  });
  return out;
}

async function renderBox(page, box) {
  const base = page.getViewport({ scale: 1 }), scale = Math.min(3, RENDER_WIDTH / base.width), view = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: view, background: '#fff' }).promise;
  let out = canvas;
  if (box) {
    const [ax, ay, bx, by] = view.convertToViewportRectangle(box);
    const x = Math.max(0, Math.floor(Math.min(ax, bx))), y = Math.max(0, Math.floor(Math.min(ay, by)));
    const w = Math.min(canvas.width - x, Math.ceil(Math.abs(bx - ax))), h = Math.min(canvas.height - y, Math.ceil(Math.abs(by - ay)));
    if (w < 8 || h < 8) return null;
    out = document.createElement('canvas'); out.width = w; out.height = h;
    out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
  }
  const blob = await new Promise(resolve => out.toBlob(resolve, 'image/jpeg', 0.88));
  canvas.width = canvas.height = 0;
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

/** options: { pause(), onProgress({done,total}), load（测试注入）, render（测试注入） }。返回同 mobiToVirtualEpub。 */
export async function pdfToVirtualEpub(data, { pause = async () => {}, onProgress = null, load = loadPdfjs, render = renderBox } = {}) {
  const { lib, cMapUrl } = await load();
  let task, pdf;
  try {
    task = lib.getDocument({ data: new Uint8Array(data), cMapUrl, cMapPacked: true, isEvalSupported: false, enableXfa: false, verbosity: 0 });
    pdf = await task.promise;
  } catch (error) {
    await task?.destroy?.();
    if (error?.name === 'PasswordException') throw errorOf('PDF_LOCKED');
    if (/dynamically imported module/i.test(error?.message || '')) throw error;
    console.warn('[qianmu] reader pdf: not readable', error); throw errorOf('PDF_UNSUPPORTED');
  }
  const warnings = [], resources = [];
  try {
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n), content = await page.getTextContent();
      pages.push({ n, height: page.view[3] - page.view[1], lines: pdfLines(content.items), figures: [], links: (await page.getAnnotations()).filter(a => a.subtype === 'Link' && a.dest) });
      page.cleanup();
      onProgress?.({ done: n, total: pdf.numPages });
      await pause();
    }
    const withText = pages.filter(p => p.lines.length).length;
    if (!withText || withText < pages.length * 0.2) throw errorOf('PDF_SCANNED');
    const drop = repeatedLines(pages);
    for (const p of pages) p.lines = p.lines.filter(l => !drop.has(l));

    // ── 图 ──
    let cover = '', failedImages = 0;
    for (const p of pages) {
      if (resources.length >= IMAGE_LIMIT) { warnings.push(`插图超过 ${IMAGE_LIMIT} 张，后面的没有导入`); break; }
      const page = await pdf.getPage(p.n);
      try {
        const area = p.height * (page.view[2] - page.view[0]);
        const boxes = imageBoxes(await page.getOperatorList(), lib.OPS).filter(b => (b[2] - b[0]) * (b[3] - b[1]) > area * 0.01);
        const whole = boxes.length && !p.lines.length;
        for (const box of whole ? [null] : boxes.filter(b => (b[2] - b[0]) * (b[3] - b[1]) < area * 0.9)) {
          const bytes = await render(page, box);
          if (!bytes) continue;
          const href = `p${resources.length + 1}.jpg`;
          resources.push({ href, data: bytes, type: 'image/jpeg' });
          if (p.n === 1 && whole) cover = href; else p.figures.push({ href, y: box ? box[3] : p.height });
        }
      } catch (error) { failedImages++; console.warn('[qianmu] reader pdf: page image', p.n, error); }
      page.cleanup();
      await pause();
    }
    if (failedImages) warnings.push(`${failedImages} 页的插图没有读出来`);

    // ── 段落、书签、注号 ──
    const blocks = pdfBlocks(pages);
    const place = async dest => {
      try {
        const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
        if (!Array.isArray(d) || !d[0]) return null;
        const page = pages[typeof d[0] === 'number' ? d[0] : await pdf.getPageIndex(d[0])];
        const y = d[1]?.name === 'XYZ' ? d[3] : /^FitB?H$/.test(d[1]?.name) ? d[2] : null;
        return page ? { page, line: lineAt(page, y) } : null;
      } catch (error) { console.warn('[qianmu] reader pdf: destination', error); return null; }
    };
    let seq = 0;
    const idOf = block => (block.id ||= `b${++seq}`);
    const starts = new Set();
    const outline = async (nodes, depth) => {
      const out = [];
      for (const node of nodes || []) {
        const at = await place(node.dest), children = await outline(node.items, depth + 1);
        const label = String(node.title || '').replace(/\s+/g, ' ').trim();
        // 书签常落在标题上方一点：标题行自己就是目标
        let block = at?.line?.block || null;
        const same = at?.page.lines.find(l => l.text.replace(/\s/g, '') === label.replace(/\s/g, ''));
        if (same) block = same.block;
        if (block) { idOf(block); if (depth === 0) starts.add(block); }
        if (label && (block || children.length)) out.push({ label, block: block || children[0].block, children });
      }
      return out;
    };
    const tree = await outline(await pdf.getOutline().catch(error => { console.warn('[qianmu] reader pdf: outline', error); return null; }), 0);
    const links = [];
    for (const p of pages) for (const a of p.links) {
      const to = await place(a.dest);
      if (!to?.line?.block) continue;
      const id = `l${++seq}`, link = { href: '', id }, line = markLink(p, a.rect, '', id);
      if (line) { link.line = line; link.page = p; link.to = to; links.push(link); }
    }

    // ── 分成几个文档：大书签处，或满三万字后的下一段 ──
    const docs = [[]];
    let chars = 0;
    for (const block of blocks) {
      if (docs[docs.length - 1].length && (starts.has(block) || chars > DOC_CHARS)) { docs.push([]); chars = 0; }
      docs[docs.length - 1].push(block); block.doc = docs.length - 1;
      chars += block.lines ? block.lines.reduce((n, l) => n + l.text.length, 0) : 0;
    }
    // 注释开头的注号指回正文里那个注号；别的链接指到段落
    for (const link of links) {
      const inNote = link.line.block.lines.includes(link.line) && /^(?:\[\d{1,4}\]|[①-⑳]|\d{1,3}\s)/.test(link.line.text);
      const back = inNote ? links.find(o => o !== link && o.page === link.to.page && o.to.line.block === link.line.block) : null;
      if (back) { for (const it of link.line.items) for (const k of it.links || []) if (k.id === link.id) k.href = `${docHref(back.line.block.doc)}#${back.id}`; continue; }
      const target = idOf(link.to.line.block);
      for (const it of link.line.items) for (const k of it.links || []) if (k.id === link.id) k.href = `${docHref(link.to.line.block.doc)}#${target}`;
    }
    const render1 = b => (b.kind === 'img' ? `<p><img src="${b.href}" alt=""/></p>` : `<${b.level ? `h${b.level}` : 'p'}${b.id ? ` id="${b.id}"` : ''}${b.note && b.id ? ' class="footnote"' : ''}>${blockHtml(b)}</${b.level ? `h${b.level}` : 'p'}>`);
    const toToc = nodes => nodes.map(n => ({ label: n.label, href: `${docHref(n.block.doc)}#${n.block.id}`, children: toToc(n.children) }));
    const info = (await pdf.getMetadata().catch(error => { console.warn('[qianmu] reader pdf: metadata', error); return null; }))?.info || {};
    const meta = { title: String(info.Title || '').trim(), author: String(info.Author || '').split(/\s*[&;；]\s*/).filter(Boolean).join('、') };
    const epub = buildVirtualEpub({ meta, docs: docs.map(list => ({ xhtml: xhtmlDocument(list.map(render1).join('\n')) })), resources, toc: toToc(tree), cover });
    return { epub, meta, warnings, parser: { name: 'pdf', version: PDF_PARSER_VERSION } };
  } finally { await task.destroy(); }
}
