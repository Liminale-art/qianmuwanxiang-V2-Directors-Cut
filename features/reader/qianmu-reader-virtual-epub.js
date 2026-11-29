// 其他格式（MOBI／KF8、FB2、DOCX、HTML、Markdown）→ 内存里的 EPUB 文件组（OPF、nav、XHTML 文档、资源），
// 再交给 parseEpubBook：同一个净化器、注释识别、单元与投影、CSS／字体预算、图片规则（类型只看文件头、SVG 转位图）。
// 本模块只拼文件，不解析、不碰 DOM；各格式的适配器负责把自己的文档改写成引用这里的路径。
import { createMemoryContainer } from './qianmu-reader-zip.js';
import { attrOf, nameOf, textContentOf, walkElements } from './qianmu-reader-tree.js';

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const docHref = i => `d${i}.xhtml`;

/** 一个完整的 XHTML 文档（body 内部已是合法的 XML 片段）。 */
export function xhtmlDocument(bodyInner, { lang = '', head = '' } = {}) {
  return `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"${lang ? ` xml:lang="${esc(lang)}"` : ''}><head><title></title>${head}</head><body>${bodyInner}</body></html>`;
}

/** 元素上设属性：浏览器 DOM 与测试里的抽象树都行。 */
export function setAttribute(el, name, value) {
  if (typeof el.setAttribute === 'function') { el.setAttribute(name, String(value)); return; }
  const list = el.attributes;
  for (const a of list) if (a.name === name) { a.value = String(value); return; }
  list.push({ name, value: String(value), localName: name, namespaceURI: null });
}

/**
 * 正文里的 h1–h3 → 目录树与拆分点（单文档格式用：HTML、Markdown、DOCX）。
 * 拆分层＝出现两次以上的最浅一级（只有一个 h1 的书名不拆）；比它浅的标题也当顶层，深的进子目录。
 * 没有 id 的标题补一个 qm-h<n>。返回 [{label, href, children}]（nav 用）。
 */
export function headingToc(root, href) {
  const heads = [];
  walkElements(root, el => {
    const m = /^h([1-3])$/.exec(nameOf(el));
    if (!m) return true;
    const label = textContentOf(el).replace(/\s+/g, ' ').trim();
    if (!label) return false;
    let id = attrOf(el, 'id');
    if (!id) { id = `qm-h${heads.length + 1}`; setAttribute(el, 'id', id); }
    heads.push({ level: Number(m[1]), label, id });
    return false;
  });
  return tocFromHeadings(heads, href);
}

/** heads: [{level 1–3, label, id}] → 目录树（规则同 headingToc）。 */
export function tocFromHeadings(heads, href) {
  const counts = [0, 0, 0, 0];
  for (const h of heads) counts[h.level]++;
  const split = [1, 2, 3].find(l => counts[l] >= 2) || 0;
  if (!split) return [];
  const toc = [];
  let parent = null;
  for (const h of heads) {
    const node = { label: String(h.label).slice(0, 120), href: `${href}#${h.id}`, children: [] };
    if (h.level <= split || !parent) { toc.push(node); parent = node; }
    else parent.children.push(node);
  }
  return toc;
}

const navList = items => `<ol>${items.map(i => `<li><a href="${esc(i.href)}">${esc(i.label)}</a>${i.children?.length ? navList(i.children) : ''}</li>`).join('')}</ol>`;

/**
 * 拼一个内存 EPUB。
 *   meta: { title, author, lang, identifier, publisher }
 *   docs: [{ xhtml, linear?: false }]               第 i 个文档的路径是 d<i>.xhtml
 *   resources: [{ href, data: Uint8Array|string, type }]   图、样式、字体（href 不带目录）
 *   toc: [{ label, href, children }]                href 形如 d3.xhtml#id
 *   guide: [{ type, href }]；cover：封面图的 href；layout：'pre-paginated' 时照 EPUB 记一条警告；rtl：从右到左
 */
export function buildVirtualEpub({ meta = {}, docs = [], resources = [], toc = [], guide = [], cover = '', layout = '', rtl = false }) {
  const files = [];
  const items = [];
  docs.forEach((d, i) => { files.push([docHref(i), d.xhtml]); items.push(`<item id="d${i}" href="${docHref(i)}" media-type="application/xhtml+xml"/>`); });
  resources.forEach((r, i) => {
    files.push([r.href, r.data]);
    items.push(`<item id="r${i}" href="${esc(r.href)}" media-type="${esc(r.type || 'application/octet-stream')}"${r.href === cover ? ' properties="cover-image"' : ''}/>`);
  });
  if (toc.length) {
    files.push(['nav.xhtml', xhtmlDocument(`<nav epub:type="toc">${navList(toc)}</nav>`)]);
    items.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  }
  const dc = (tag, value) => (value ? `<dc:${tag}>${esc(value)}</dc:${tag}>` : '');
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="qmid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${dc('title', meta.title)}${dc('creator', meta.author)}<dc:identifier id="qmid">${esc(meta.identifier || '')}</dc:identifier>${dc('language', meta.lang)}${dc('publisher', meta.publisher)}${layout === 'pre-paginated' ? '<meta property="rendition:layout">pre-paginated</meta>' : ''}</metadata>
<manifest>${items.join('')}</manifest>
<spine${rtl ? ' page-progression-direction="rtl"' : ''}>${docs.map((d, i) => `<itemref idref="d${i}"${d.linear === false ? ' linear="no"' : ''}/>`).join('')}</spine>${guide.length ? `<guide>${guide.map(g => `<reference type="${esc(g.type)}" href="${esc(g.href)}"/>`).join('')}</guide>` : ''}</package>`;
  files.push(['content.opf', opf]);
  files.push(['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>']);
  return createMemoryContainer(files);
}
