// DOCX（方案 4.6，自写，不引 mammoth）：word/document.xml 与样式、编号、脚注、尾注、关系、media → 一个 XHTML 正文文档
// （注释另成一个 linear="no" 的文档），再走 EPUB 同一条解析。只走抽象树接口，XML 解析由调用方传入。
// 段落样式按名字或大纲级别（Heading 1–3、标题 1–3、w:outlineLvl）对应 h1–h3；加粗、斜体、下划线、删除线、上下标转成内联标签；
// 编号段落转成 ol／ul；w:tbl 转成表格；w:drawing／VML 图转成 img；w:footnoteReference 转成 noteref。
// 不做的：文本框、批注、修订（删除的字不收，插入的照常收）、域代码（只取域结果）、分栏。加密的 DOCX 拒绝导入。
import { openZipIndex, resolveBookHref } from './qianmu-reader-zip.js';
import { attrOf, nameOf, childrenOf, textContentOf } from './qianmu-reader-tree.js';
import { buildVirtualEpub, docHref, esc, xhtmlDocument, tocFromHeadings } from './qianmu-reader-virtual-epub.js';
import { sniffImageType } from './qianmu-reader-media.js';

export const DOCX_PARSER_VERSION = 1;
const TEXT_MAX = 64 * 1048576;
const errorOf = code => Object.assign(new Error(code), { code });
const kids = node => childrenOf(node).filter(c => c.nodeType === 1);
const kid = (node, local) => kids(node).find(c => nameOf(c) === local) || null;
const val = el => attrOf(el, 'w:val');
const on = el => !!el && !/^(?:0|false|off|none)$/i.test(val(el) || '');
const docRoot = doc => doc?.documentElement || kids(doc)[0] || null;

/** 加密的 DOCX 其实是 OLE 复合文件（D0 CF 11 E0）；普通 DOCX 是 zip。 */
export function docxKind(head) {
  if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0) return 'encrypted';
  return head[0] === 0x50 && head[1] === 0x4B ? 'zip' : 'unknown';
}

/** options: { parseXml(text) → Document|null, pause() }。返回同 mobiToVirtualEpub。 */
export async function docxToVirtualEpub(buffer, { parseXml, pause = async () => {} } = {}) {
  const bytes = new Uint8Array(buffer);
  const kind = docxKind(bytes);
  if (kind === 'encrypted') throw errorOf('DOCX_ENCRYPTED');
  if (kind !== 'zip') throw errorOf('DOCX_BAD');
  const zip = openZipIndex(buffer);
  const decoder = new TextDecoder('utf-8');
  const xml = async path => { const b = zip.has(path) ? await zip.read(path, { maxBytes: TEXT_MAX }) : null; return b ? parseXml(decoder.decode(b)) : null; };
  const docPath = 'word/document.xml';
  const document = await xml(docPath);
  if (!document) throw errorOf('DOCX_BAD');

  // ── 关系、样式、编号 ──
  const rels = new Map();
  for (const rel of kids(docRoot(await xml('word/_rels/document.xml.rels')))) rels.set(attrOf(rel, 'Id'), { target: attrOf(rel, 'Target') || '', external: attrOf(rel, 'TargetMode') === 'External' });
  const styles = new Map();
  for (const style of kids(docRoot(await xml('word/styles.xml')))) {
    if (nameOf(style) !== 'style') continue;
    const id = attrOf(style, 'w:styleId');
    const name = String(val(kid(style, 'name')) || '');
    const outline = val(kid(kid(style, 'ppr'), 'outlinelvl'));
    styles.set(id, { name, basedOn: val(kid(style, 'basedon')), outline: outline == null ? null : Number(outline) });
  }
  const headingLevel = (styleId, ppr) => {
    const direct = val(kid(ppr, 'outlinelvl'));
    if (direct != null && Number(direct) < 6) return Number(direct) + 1;
    for (let id = styleId, guard = 0; id && guard < 8; guard++) {
      const s = styles.get(id);
      const m = /^(?:heading|标题)\s*([1-6])$/i.exec(s?.name || id) || /^heading([1-6])$/i.exec(id);
      if (m) return Number(m[1]);
      if (/^title$/i.test(s?.name || '')) return 1;
      if (s?.outline != null && s.outline < 6) return s.outline + 1;
      id = s?.basedOn;
    }
    return 0;
  };
  const abstractFmt = new Map(), numAbstract = new Map();
  for (const el of kids(docRoot(await xml('word/numbering.xml')))) {
    if (nameOf(el) === 'abstractnum') {
      const levels = new Map();
      for (const lvl of kids(el)) if (nameOf(lvl) === 'lvl') levels.set(Number(attrOf(lvl, 'w:ilvl')) || 0, val(kid(lvl, 'numfmt')) || 'decimal');
      abstractFmt.set(attrOf(el, 'w:abstractNumId'), levels);
    } else if (nameOf(el) === 'num') numAbstract.set(attrOf(el, 'w:numId'), val(kid(el, 'abstractnumid')));
  }
  const listTag = (numId, ilvl) => (abstractFmt.get(numAbstract.get(numId))?.get(ilvl) === 'bullet' ? 'ul' : 'ol');

  // ── 图 ──
  const resources = [], resourceOf = new Map();
  const image = async rid => {
    const rel = rels.get(rid);
    if (!rel || rel.external) return null;
    const path = resolveBookHref(docPath, rel.target)?.path;
    if (!path || !zip.has(path)) return null;
    if (resourceOf.has(path)) return resourceOf.get(path);
    const data = await zip.read(path);
    const href = `r${resources.length + 1}.img`;
    resources.push({ href, data, type: sniffImageType(data) || 'application/octet-stream' });
    resourceOf.set(path, href);
    return href;
  };

  // ── 注释：引用处按出现顺序编号，注文进辅助文档 ──
  const noteBodies = { footnote: new Map(), endnote: new Map() };
  for (const [type, path] of [['footnote', 'word/footnotes.xml'], ['endnote', 'word/endnotes.xml']]) {
    for (const el of kids(docRoot(await xml(path)))) {
      if (nameOf(el) !== type || /separator/i.test(attrOf(el, 'w:type') || '')) continue;
      noteBodies[type].set(attrOf(el, 'w:id'), el);
    }
  }
  const notesOut = [];
  let noteSeq = 0;

  // ── 段落与内联 ──
  const runHtml = async (r, ctx) => {
    const rpr = kid(r, 'rpr');
    let out = '';
    for (const c of kids(r)) {
      const n = nameOf(c);
      if (n === 't') out += esc(textContentOf(c));
      else if (n === 'tab') out += '\t';
      else if (n === 'br' || n === 'cr') { if (attrOf(c, 'w:type') !== 'page' && attrOf(c, 'w:type') !== 'column') out += '<br/>'; }
      else if (n === 'nobreakhyphen') out += '‑';
      else if (n === 'drawing' || n === 'pict' || n === 'object') out += await pictureHtml(c);
      else if (n === 'footnotereference' || n === 'endnotereference') out += await noteRef(n === 'footnotereference' ? 'footnote' : 'endnote', attrOf(c, 'w:id'), ctx);
      else if (n === 'footnoteref' || n === 'endnoteref') out += ctx.noteMark ? esc(ctx.noteMark) : '';
    }
    if (!out) return '';
    const vert = val(kid(rpr, 'vertalign'));
    if (on(kid(rpr, 'b'))) out = `<strong>${out}</strong>`;
    if (on(kid(rpr, 'i'))) out = `<em>${out}</em>`;
    if (kid(rpr, 'u') && val(kid(rpr, 'u')) !== 'none') out = `<u>${out}</u>`;
    if (on(kid(rpr, 'strike')) || on(kid(rpr, 'dstrike'))) out = `<s>${out}</s>`;
    if (vert === 'superscript') out = `<sup>${out}</sup>`;
    else if (vert === 'subscript') out = `<sub>${out}</sub>`;
    return out;
  };
  const pictureHtml = async node => {
    let rid = '', alt = '', w = 0, h = 0;
    const walk = el => {
      for (const c of kids(el)) {
        const n = nameOf(c);
        if (n === 'blip' && !rid) rid = attrOf(c, 'r:embed') || '';
        else if (n === 'imagedata' && !rid) rid = attrOf(c, 'r:id') || '';
        else if (n === 'docpr') alt = attrOf(c, 'descr') || attrOf(c, 'title') || '';
        else if (n === 'extent' && !w) { w = Math.round(Number(attrOf(c, 'cx')) / 9525) || 0; h = Math.round(Number(attrOf(c, 'cy')) / 9525) || 0; }
        if (n !== 'txbxcontent') walk(c);   // 文本框不做
      }
    };
    walk(node);
    const src = rid ? await image(rid) : null;
    return src ? `<img src="${src}" alt="${esc(alt)}"${w && h ? ` width="${w}" height="${h}"` : ''}/>` : '';
  };
  const noteRef = async (type, id, ctx) => {
    const body = noteBodies[type].get(id);
    if (!body || ctx.inNote) return '';
    const n = ++noteSeq, key = `${type === 'footnote' ? 'fn' : 'en'}${n}`;
    const inner = await blocksHtml(kids(body), { inNote: true, noteMark: String(n) });
    notesOut.push(`<aside epub:type="${type}" id="${key}">${inner}</aside>`);
    return `<sup><a epub:type="noteref" href="${docHref(1)}#${key}">${n}</a></sup>`;
  };
  const inlineHtml = async (el, ctx) => {
    let out = '';
    for (const c of kids(el)) {
      const n = nameOf(c);
      if (n === 'r') out += await runHtml(c, ctx);
      else if (n === 'hyperlink') {
        const rel = rels.get(attrOf(c, 'r:id'));
        const anchor = attrOf(c, 'w:anchor');
        const inner = await inlineHtml(c, ctx);
        if (rel?.external && /^(?:https?:|mailto:)/i.test(rel.target)) out += `<a href="${esc(rel.target)}">${inner}</a>`;
        else if (anchor) out += `<a href="#bm-${esc(anchor)}">${inner}</a>`;
        else out += inner;
      } else if (n === 'bookmarkstart') {
        const name = attrOf(c, 'w:name') || '';
        if (name && name !== '_GoBack') out += `<span id="bm-${esc(name)}"></span>`;
      } else if (['ins', 'smarttag', 'fldsimple', 'sdt', 'sdtcontent', 'customxml', 'moveto'].includes(n)) out += await inlineHtml(c, ctx);
      // del、moveFrom（修订里删掉的字）、mc:AlternateContent（文本框等）、批注不收
    }
    return out;
  };
  const heads = [];
  const blocksHtml = async (nodes, ctx = {}) => {
    let out = '';
    const lists = [];   // [{tag, level}]
    const closeLists = (level = -1) => { while (lists.length && lists[lists.length - 1].level > level) out += `</li></${lists.pop().tag}>`; };
    for (const el of nodes) {
      const n = nameOf(el);
      if (n === 'p') {
        const ppr = kid(el, 'ppr');
        const numPr = kid(ppr, 'numpr');
        const inner = await inlineHtml(el, ctx);
        const level = ctx.inNote ? 0 : headingLevel(val(kid(ppr, 'pstyle')), ppr);
        const align = val(kid(ppr, 'jc'));
        const style = align === 'center' || align === 'right' ? ` style="text-align:${align}"` : '';
        if (numPr && !level) {
          const ilvl = Number(val(kid(numPr, 'ilvl'))) || 0, numId = val(kid(numPr, 'numid'));
          if (numId && numId !== '0') {
            const tag = listTag(numId, ilvl);
            closeLists(ilvl);
            const top = lists[lists.length - 1];
            if (top && top.level === ilvl && top.tag !== tag) closeLists(ilvl - 1);
            if (lists.length && lists[lists.length - 1].level === ilvl) out += '</li><li>';
            else { out += `<${tag}><li>`; lists.push({ tag, level: ilvl }); }
            out += inner;
            continue;
          }
        }
        closeLists();
        if (!inner.replace(/<br\/>/g, '').trim() && !/<img /.test(inner)) continue;
        if (level) {
          const tag = `h${Math.min(6, level)}`;
          if (level <= 3) { const id = `qm-h${heads.length + 1}`; heads.push({ level, id, label: textContentOf(el).replace(/\s+/g, ' ').trim() }); out += `<${tag} id="${id}"${style}>${inner}</${tag}>`; }
          else out += `<${tag}${style}>${inner}</${tag}>`;
        } else out += `<p${style}>${inner}</p>`;
      } else if (n === 'tbl') {
        closeLists();
        let rows = '';
        for (const tr of kids(el).filter(c => nameOf(c) === 'tr')) {
          let cells = '';
          for (const tc of kids(tr).filter(c => nameOf(c) === 'tc')) {
            const span = Number(val(kid(kid(tc, 'tcpr'), 'gridspan'))) || 1;
            cells += `<td${span > 1 ? ` colspan="${span}"` : ''}>${await blocksHtml(kids(tc), ctx)}</td>`;
          }
          rows += `<tr>${cells}</tr>`;
        }
        out += `<table><tbody>${rows}</tbody></table>`;
      } else if (['sdt', 'sdtcontent', 'customxml', 'ins'].includes(n)) { closeLists(); out += await blocksHtml(kids(el), ctx); }
      await pause();
    }
    closeLists();
    return out;
  };

  const body = kid(docRoot(document), 'body');
  const bodyHtml = await blocksHtml(kids(body));
  const core = docRoot(await xml('docProps/core.xml'));
  const coreText = local => textContentOf(kids(core).find(c => nameOf(c) === local)).replace(/\s+/g, ' ').trim();
  const meta = { title: coreText('title'), author: coreText('creator'), lang: coreText('language'), identifier: coreText('identifier'), publisher: '' };
  const docs = [{ xhtml: xhtmlDocument(bodyHtml, { lang: meta.lang }) }];
  if (notesOut.length) docs.push({ xhtml: xhtmlDocument(notesOut.join('')), linear: false });
  return { epub: buildVirtualEpub({ meta, docs, resources, toc: tocFromHeadings(heads, docHref(0)) }), meta, warnings: [], parser: { name: 'docx', version: DOCX_PARSER_VERSION } };
}
