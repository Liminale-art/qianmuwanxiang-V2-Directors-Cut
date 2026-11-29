// EPUB 解析（方案 4.2）：OPF → spine 与 manifest → 目录树（nav 优先，残缺时用 NCX）→ 逐个 spine 文档解析、净化、
// 识别注释 → 切单元、生成投影。XML 解析由调用方传入（浏览器里是 DOMParser，测试里是小型 XML 解析器），本模块只走抽象树。
// 书内 CSS 收进书的样式（净化后，url 改成 qm-img:n／qm-font:n 占位），字体按 encryption.xml 解混淆；其他加密视为 DRM，拒绝导入。
import { openZipIndex, resolveBookHref } from './qianmu-reader-zip.js';
import { ELEMENT, OPS_NS, nameOf, attrOf, childrenOf, textContentOf, serializeChildren, createSlicer } from './qianmu-reader-tree.js';
import { sanitizeBookDocumentAsync, prefixedId } from './qianmu-reader-sanitize.js';
import { sanitizeBookCss, collectFontFaces, createCssBudget } from './qianmu-reader-css.js';
import { detectFootnotes } from './qianmu-reader-footnotes.js';
import { buildUnits } from './qianmu-reader-units.js';
import { imageNaturalSize, sniffImageType, looksLikeSvg, deobfuscateFont, FONT_OBFUSCATION } from './qianmu-reader-media.js';
import { decodeTxtBytes } from './qianmu-reader-txt.js';

export const EPUB_PARSER_VERSION = 1;
// 单个文本文件（XHTML、OPF、NCX、CSS）解出的上限；整本书的累计上限见 ZIP_LIMITS
export const EPUB_TEXT_MAX_BYTES = 64 * 1048576;
const HTML_TYPES = /^(?:application\/xhtml\+xml|text\/html|application\/x-dtbook\+xml)$/i;
const FONT_EXT = { 'font/ttf': 'ttf', 'font/otf': 'otf', 'font/woff': 'woff', 'font/woff2': 'woff2', 'application/font-sfnt': 'ttf', 'application/vnd.ms-opentype': 'otf', 'application/x-font-ttf': 'ttf', 'application/x-font-otf': 'otf', 'application/font-woff': 'woff' };

const findAll = (root, localName) => {
  const out = [], local = localName.toLowerCase();
  const walk = node => { for (const c of childrenOf(node)) if (c.nodeType === ELEMENT) { if (nameOf(c) === local) out.push(c); walk(c); } };
  if (root) walk(root);
  return out;
};
const findFirst = (root, local) => findAll(root, local)[0] || null;
const childElements = (node, local) => childrenOf(node).filter(c => c.nodeType === ELEMENT && (!local || nameOf(c) === local.toLowerCase()));
const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const docRoot = doc => doc?.documentElement || childrenOf(doc).find(c => c.nodeType === ELEMENT) || null;

// 文档字节 → 文字：XML 声明、meta charset 为准，没有就严格 UTF-8，不行再嗅探。
export function decodeDocument(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const declared = /<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(head)?.[1] || /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] || '';
  if (declared) {
    try { return new TextDecoder(declared.toLowerCase()).decode(bytes); }
    catch (error) { if (!(error instanceof RangeError)) throw error; }   // 声明了浏览器不认的编码：往下嗅探
  }
  return decodeTxtBytes(bytes);
}

const LANDMARK_TYPE = { cover: 'cover', 'title-page': 'titlepage', titlepage: 'titlepage', copyright: 'copyright-page', 'copyright-page': 'copyright-page', preface: 'preface', foreword: 'foreword', toc: 'toc', 'bodymatter': 'bodymatter', text: 'bodymatter' };

/**
 * 解析 EPUB。options:
 *   parseXml(text) → Document | null           严格 XML（OPF、NCX、nav、XHTML）
 *   parseHtml(text) → Document | null          XML 解析失败时的退路（text/html）
 *   fontPrefix                                 书内字体的命名空间前缀（qmf-<书短号>）
 *   onProgress({done, total})                  逐个 spine 文档
 *   pause()                                    分片让出（默认每 12 ms 一次）
 *   rasterizeSvg(bytes) → {blob, w, h}         SVG 图转成位图（浏览器里是 rasterizeSvgImage）；不给时 SVG 图不收
 *   zipLimits                                  解压预算（默认 ZIP_LIMITS）
 *   container                                  代替 zip 的文件组（其他格式转成的内存 EPUB）
 *   imageBase                                  书内图的起始编号（默认 0，第一张是 1）
 * 返回 { kind:'comic' } 或完整的解析结果（见文末 return）。
 */
export async function parseEpubBook(buffer, options = {}) {
  const parseXml = options.parseXml;
  const parseHtml = options.parseHtml || (() => null);
  const pause = options.pause || createSlicer();
  const onProgress = options.onProgress || (() => {});
  const fontPrefix = options.fontPrefix || 'qmf';
  const rasterizeSvg = typeof options.rasterizeSvg === 'function' ? options.rasterizeSvg : null;
  if (typeof parseXml !== 'function') throw new TypeError('parseXml is required');
  const warnings = [];
  // container：其他格式转成的内存 EPUB（createMemoryContainer）；imageBase：图从 imageBase+1 编号（重新导入时不与旧书的图撞号）
  const zip = options.container || openZipIndex(buffer, options.zipLimits);
  const imageBase = Math.max(0, Math.floor(Number(options.imageBase) || 0));
  const readText = async path => { const bytes = await zip.read(path, { maxBytes: EPUB_TEXT_MAX_BYTES }); return bytes ? decodeDocument(bytes) : null; };

  // ── container.xml → OPF ──
  let opfPath = '';
  const container = await readText('META-INF/container.xml');
  if (container) opfPath = attrOf(findFirst(parseXml(container), 'rootfile'), 'full-path') || '';
  if (!opfPath || !zip.has(opfPath)) opfPath = zip.names.find(n => /\.opf$/i.test(n)) || '';
  if (!opfPath) throw new Error('EPUB_NO_OPF');
  const opf = parseXml(await readText(opfPath));
  if (!opf) throw new Error('EPUB_NO_OPF');
  const pkg = docRoot(opf);
  const metadata = findFirst(pkg, 'metadata');
  const metaText = local => clean(textContentOf(findFirst(metadata, local)));
  const uniqueId = attrOf(pkg, 'unique-identifier');
  const identifierEl = findAll(metadata, 'identifier').find(el => attrOf(el, 'id') === uniqueId) || findFirst(metadata, 'identifier');
  const identifier = clean(textContentOf(identifierEl));
  const meta = { title: metaText('title'), author: metaText('creator'), lang: metaText('language'), identifier, publisher: metaText('publisher') };
  const layout = findAll(metadata, 'meta').find(el => attrOf(el, 'property') === 'rendition:layout');
  const prePaginated = clean(textContentOf(layout)) === 'pre-paginated';

  const manifest = new Map(), byPath = new Map();
  for (const item of findAll(findFirst(pkg, 'manifest'), 'item')) {
    const id = attrOf(item, 'id'), href = attrOf(item, 'href');
    if (!id || !href) continue;
    const resolved = resolveBookHref(opfPath, href);
    if (!resolved) continue;
    const entry = { id, href, path: resolved.path, type: String(attrOf(item, 'media-type') || '').toLowerCase(), props: String(attrOf(item, 'properties') || '').split(/\s+/).filter(Boolean) };
    manifest.set(id, entry);
    byPath.set(entry.path, entry);
  }
  const spineEl = findFirst(pkg, 'spine');
  const pageProgression = attrOf(spineEl, 'page-progression-direction') === 'rtl' ? 'rtl' : 'ltr';
  const spineDocs = [];
  for (const ref of childElements(spineEl, 'itemref')) {
    const item = manifest.get(attrOf(ref, 'idref'));
    if (!item || !(HTML_TYPES.test(item.type) || /\.x?html?$/i.test(item.path))) continue;
    if (!zip.has(item.path) || spineDocs.some(d => d.path === item.path)) continue;
    spineDocs.push({ index: spineDocs.length, path: item.path, href: item.href, id: item.id, linear: attrOf(ref, 'linear') !== 'no', props: String(attrOf(ref, 'properties') || '').split(/\s+/).filter(Boolean) });
  }
  if (!spineDocs.length) throw new Error('EPUB_NO_SPINE');
  const docByPath = new Map(spineDocs.map(d => [d.path, d]));

  // ── 加密：只认字体混淆，其他视为 DRM ──
  const obfuscated = new Map();
  const encryption = await readText('META-INF/encryption.xml');
  if (encryption) {
    const enc = parseXml(encryption);
    for (const data of findAll(enc, 'EncryptedData')) {
      const algorithm = attrOf(findFirst(data, 'EncryptionMethod'), 'Algorithm') || '';
      const uri = attrOf(findFirst(data, 'CipherReference'), 'URI') || '';
      const path = resolveBookHref('', uri)?.path || '';
      if (algorithm === FONT_OBFUSCATION.idpf || algorithm === FONT_OBFUSCATION.adobe) obfuscated.set(path, algorithm);
      else throw new Error('EPUB_DRM');
    }
  }

  // ── 读出 spine 文档的文字；先判断是不是漫画（几乎每页只有一张图、没有字）──
  for (const d of spineDocs) d.text = await readText(d.path);
  const imageOnly = d => {
    const html = String(d.text || '');
    const body = (/<body[\s\S]*?>([\s\S]*)<\/body>/i.exec(html) || [])[1] ?? html;
    const images = (body.match(/<(?:img|image)\b/gi) || []).length;
    const text = body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/gi, '').trim();
    return images === 1 && !text;
  };
  const linearDocs = spineDocs.filter(d => d.linear);
  const imagePages = linearDocs.filter(imageOnly).length;
  if (linearDocs.length >= 3 && imagePages / linearDocs.length >= 0.8) return { kind: 'comic' };
  if (prePaginated) warnings.push('固定版式的书本阶段按重排显示');

  // ── 目录：nav（EPUB3）与 NCX（EPUB2）──
  const linkTarget = (base, href) => {
    const resolved = resolveBookHref(base, href);
    if (!resolved) return null;
    const d = docByPath.get(resolved.path) || docByPath.get([...docByPath.keys()].find(p => p.toLowerCase() === resolved.path.toLowerCase()));
    return d ? { doc: d.index, id: resolved.fragment ? prefixedId(d.index, resolved.fragment) : '', href } : { doc: null, id: '', href };
  };
  let navToc = [], navLandmarks = [];
  const navItem = [...manifest.values()].find(m => m.props.includes('nav'));
  if (navItem && zip.has(navItem.path)) {
    const nav = parseXml(await readText(navItem.path)) || parseHtml(await readText(navItem.path));
    const navs = findAll(nav, 'nav');
    const typeOf = el => String(attrOf(el, 'epub:type') || el?.getAttributeNS?.(OPS_NS, 'type') || attrOf(el, 'role') || '');
    const tocNav = navs.find(n => /\btoc\b|doc-toc/.test(typeOf(n))) || navs[0];
    const walkOl = ol => childElements(ol, 'li').map(li => {
      const label = childElements(li).find(c => nameOf(c) === 'a' || nameOf(c) === 'span');
      const sub = childElements(li, 'ol')[0];
      const target = label && nameOf(label) === 'a' ? linkTarget(navItem.path, attrOf(label, 'href')) : null;
      return { label: clean(textContentOf(label)), ...(target || { doc: null, id: '', href: '' }), children: sub ? walkOl(sub) : [] };
    }).filter(n => n.label || n.children.length);
    if (tocNav) { const ol = childElements(tocNav, 'ol')[0] || findFirst(tocNav, 'ol'); if (ol) navToc = walkOl(ol); }
    const landmarksNav = navs.find(n => /\blandmarks\b/.test(typeOf(n)));
    if (landmarksNav) for (const a of findAll(landmarksNav, 'a')) {
      const target = linkTarget(navItem.path, attrOf(a, 'href'));
      const type = LANDMARK_TYPE[String(typeOf(a)).split(/\s+/).pop()] || '';
      if (target?.doc != null && type) navLandmarks.push({ type, label: clean(textContentOf(a)), doc: target.doc, id: target.id });
    }
  }
  let ncxToc = [];
  const ncxItem = manifest.get(attrOf(spineEl, 'toc')) || [...manifest.values()].find(m => /dtbncx/.test(m.type) || /\.ncx$/i.test(m.path));
  if (ncxItem && zip.has(ncxItem.path)) {
    const ncx = parseXml(await readText(ncxItem.path));
    const walkPoints = parent => childElements(parent, 'navPoint')
      .map((point, i) => ({ point, order: Number(attrOf(point, 'playOrder')) || i + 100000 }))
      .sort((a, b) => a.order - b.order)
      .map(({ point }) => {
        const label = clean(textContentOf(findFirst(childElements(point, 'navLabel')[0], 'text')));
        const target = linkTarget(ncxItem.path, attrOf(childElements(point, 'content')[0], 'src'));
        return { label, ...(target || { doc: null, id: '', href: '' }), children: walkPoints(point) };
      });
    const navMap = findFirst(ncx, 'navMap');
    if (navMap) ncxToc = walkPoints(navMap);
  }
  const count = nodes => nodes.reduce((s, n) => s + 1 + count(n.children), 0);
  let toc = navToc, tocSource = 'nav';
  if (!navToc.length || (ncxToc.length && count(navToc) < count(ncxToc) / 2)) { toc = ncxToc; tocSource = 'ncx'; }
  if (!toc.length) tocSource = 'headings';

  // guide（EPUB2）：封面、版权页等的类型名
  const guide = new Map();
  for (const ref of findAll(findFirst(pkg, 'guide'), 'reference')) {
    const target = linkTarget(opfPath, attrOf(ref, 'href'));
    const type = LANDMARK_TYPE[String(attrOf(ref, 'type') || '').toLowerCase()] || '';
    if (target?.doc != null && type && !guide.has(target.doc)) guide.set(target.doc, type);
  }
  for (const l of navLandmarks) if (!guide.has(l.doc) && !l.id) guide.set(l.doc, l.type);

  // ── 封面图 ──
  const imageItem = m => /^image\//.test(m?.type || '') || /\.(jpe?g|png|gif|webp|svg)$/i.test(m?.path || '');
  let coverItem = [...manifest.values()].find(m => m.props.includes('cover-image') && imageItem(m));
  if (!coverItem) {
    const coverMeta = findAll(metadata, 'meta').find(el => attrOf(el, 'name') === 'cover');
    const viaMeta = coverMeta ? manifest.get(attrOf(coverMeta, 'content')) : null;
    if (imageItem(viaMeta)) coverItem = viaMeta;
  }
  if (!coverItem) coverItem = [...manifest.values()].find(m => imageItem(m) && (/cover/i.test(m.id) || /cover/i.test(m.path)));

  // ── 资源登记：图、样式、字体 ──
  const images = new Map();     // path → n
  const imageFor = (base, src) => {
    const resolved = resolveBookHref(base, src);
    if (!resolved || !zip.has(resolved.path)) return null;
    const path = zip.get(resolved.path).name;
    if (!images.has(path)) images.set(path, imageBase + images.size + 1);
    return images.get(path);
  };
  const coverN = coverItem && zip.has(coverItem.path) ? imageFor('', coverItem.path) : null;
  const cssSources = [];        // {key, base, text}
  const cssByPath = new Map();
  const fonts = new Map();      // path → {n, ...}
  const addCssFile = async (base, href) => {
    const resolved = resolveBookHref(base, href);
    if (!resolved || !zip.has(resolved.path)) return;
    const path = zip.get(resolved.path).name;
    if (cssByPath.has(path)) return;
    cssByPath.set(path, true);
    const text = await readText(path);
    if (text) cssSources.push({ base: path, text });
  };

  // ── 逐个文档：解析 → 净化 ──
  const docs = [];
  for (const d of spineDocs) {
    onProgress({ done: d.index, total: spineDocs.length });
    await pause();
    let dom = d.text != null ? parseXml(d.text) : null;
    if (!dom && d.text != null) { dom = parseHtml(d.text); if (dom) warnings.push(`「${d.href}」不是规范的 XHTML，已按 HTML 读取`); }
    d.text = null;   // 原文不再需要，放掉
    const html = docRoot(dom);
    if (!html) { warnings.push(`「${d.href}」无法读取，已跳过`); docs.push({ ...d, root: { nodeType: 1, localName: 'body', attributes: [], childNodes: [] }, lang: '', dir: '', htmlClass: '', bodyClass: '' }); continue; }
    const head = findFirst(html, 'head');
    for (const link of findAll(head, 'link')) if (/\bstylesheet\b/i.test(attrOf(link, 'rel') || '') && attrOf(link, 'href')) await addCssFile(d.path, attrOf(link, 'href'));
    // 文档里自带的 <style> 只管这一个文档（渲染时 qm-html 上带 qm-d<下标>），免得封面页的 body{text-align:center} 把全书都居中
    for (const style of findAll(head, 'style')) cssSources.push({ base: d.path, text: textContentOf(style), scope: d.index });
    const body = findFirst(html, 'body') || html;
    const result = await sanitizeBookDocumentAsync(body, {
      doc: d.index, mode: 'import',
      resolveLink: href => {
        const raw = String(href || '').trim();
        if (/^(?:https?:\/\/|mailto:)/i.test(raw)) return { ext: raw };
        if (raw.startsWith('#')) return { doc: d.index, id: resolveBookHref(d.path, raw)?.fragment || '' };
        const t = linkTarget(d.path, raw);
        if (!t || t.doc == null) return null;
        return { doc: t.doc, id: resolveBookHref(d.path, raw)?.fragment || '' };
      },
      resolveImage: src => imageFor(d.path, src),
      resolveCssUrl: url => { const n = imageFor(d.path, url); return n ? `qm-img:${n}` : null; },
    }, pause);
    for (const text of result.styles) cssSources.push({ base: d.path, text, scope: d.index });
    for (const w of result.warnings) if (!warnings.includes(w)) warnings.push(w);
    // qm- 开头的类名是千幕自己的（外壳、单元、划线层），书里的一律不收
    const cls = el => String(attrOf(el, 'class') || '').split(/\s+/).filter(w => /^[A-Za-z0-9_-]{1,64}$/.test(w) && !/^qm-/i.test(w)).slice(0, 16).join(' ');
    docs.push({ ...d, root: result.root, lang: attrOf(html, 'xml:lang') || attrOf(html, 'lang') || '', dir: attrOf(html, 'dir') || '', htmlClass: cls(html), bodyClass: cls(body) });
  }
  onProgress({ done: spineDocs.length, total: spineDocs.length });

  // ── 注释 ──
  await pause();
  const footnotes = detectFootnotes(docs.map(d => ({ index: d.index, root: d.root })));

  // ── 封面文档：guide／landmarks 标了 cover，或整页只有那张封面图 ──
  for (const d of docs) {
    const imgs = [], texts = [];
    const scan = n => { for (const c of childrenOf(n)) { if (c.nodeType === ELEMENT) { if (nameOf(c) === 'img') imgs.push(c); scan(c); } else if (String(c.data || '').trim()) texts.push(c); } };
    scan(d.root);
    const solo = imgs.length === 1 && !texts.length;
    d.cover = guide.get(d.index) === 'cover' && (solo || !texts.length) || (solo && coverN != null && Number(attrOf(imgs[0], 'data-qm-img')) === coverN && d.index <= 2);
    d.landmark = guide.get(d.index) || '';
  }

  // ── 单元与目录 ──
  await pause();
  const names = [...manifest.values()].flatMap(m => [m.id, m.path.split('/').pop(), m.path.split('/').pop().replace(/\.[^.]+$/, '')]);
  const built = buildUnits(docs.map(d => ({ index: d.index, href: d.href, linear: d.linear, root: d.root, cover: d.cover, landmark: d.landmark })), toc, { tocSource, names, landmarks: navLandmarks });
  for (const w of built.warnings) warnings.push(w);

  // ── 样式与字体 ──
  await pause();
  const faces = [];
  for (const src of cssSources) for (const face of collectFontFaces(src.text)) faces.push({ ...face, base: src.base });
  const familyMap = new Map();
  const fontList = [];
  for (const face of faces) {
    const key = face.family.toLowerCase();
    if (!familyMap.has(key)) familyMap.set(key, `${fontPrefix}-f${familyMap.size + 1}`);
    for (const url of face.src) {
      const resolved = resolveBookHref(face.base, url);
      if (!resolved || !zip.has(resolved.path)) continue;
      const path = zip.get(resolved.path).name;
      if (fonts.has(path)) break;
      let bytes = await zip.read(path);
      if (!bytes) break;
      const algorithm = obfuscated.get(path);
      if (algorithm) { bytes = deobfuscateFont(bytes, algorithm, identifier); if (!bytes) { warnings.push('有字体无法解开，已略过'); break; } }
      const n = fontList.length + 1;
      const mime = byPath.get(path)?.type || 'font/ttf';
      const entry = { n, family: familyMap.get(key), weight: face.weight, style: face.style, bytes, blob: new Blob([bytes], { type: mime }), mime, ext: FONT_EXT[mime] || path.split('.').pop().toLowerCase().slice(0, 5) || 'ttf' };
      fonts.set(path, entry); fontList.push(entry);
      break;
    }
  }
  const css = [];
  const cssBudget = createCssBudget();   // 全书共用一份：字节与规则数跨表累计
  for (const src of cssSources) {
    const text = sanitizeBookCss(src.text, {
      familyMap, scope: Number.isInteger(src.scope) ? `qm-d${src.scope}` : '', budget: cssBudget,
      resolveUrl: url => { const n = imageFor(src.base, url); return n ? `qm-img:${n}` : null; },
      warn: w => { if (!warnings.includes(w)) warnings.push(w); },
    });
    if (text) css.push({ n: css.length + 1, text });
    await pause();
  }
  const writing = css.some(c => /\.qm-(?:html|body)\{[^}]*writing-mode:vertical-(rl|lr)/.test(c.text))
    ? (css.find(c => /writing-mode:vertical-lr/.test(c.text)) ? 'vertical-lr' : 'vertical-rl') : 'horizontal-tb';

  // ── 图：字节、类型、自然尺寸 ──
  // 类型只看文件头（清单里的 media-type 与扩展名都不信）；SVG 转成 PNG；认不出的不收，正文里的那张图不显示
  const imageList = [];
  let unknownImages = 0, svgFailed = 0;
  for (const [path, n] of images) {
    const bytes = await zip.read(path);
    if (!bytes || !bytes.length) continue;
    const mime = sniffImageType(bytes);
    if (mime) {
      const size = imageNaturalSize(bytes, mime);
      // 读一张就封成 Blob、放掉字节：一次性封几十 MB 会是一个长任务，也省一份内存
      imageList.push({ n, blob: new Blob([bytes], { type: mime }), mime, href: path, w: size?.w || 0, h: size?.h || 0 });
    } else if (looksLikeSvg(bytes) && rasterizeSvg) {
      try {
        const raster = await rasterizeSvg(bytes);
        imageList.push({ n, blob: new Blob([raster.blob], { type: 'image/png' }), mime: 'image/png', href: path, w: raster.w, h: raster.h });
      } catch (error) {
        svgFailed++;
        console.warn('[qianmu] reader import: svg image not converted', path, error);
      }
    } else if (looksLikeSvg(bytes)) svgFailed++;
    else unknownImages++;
    await pause();
  }
  if (svgFailed) warnings.push(`有 ${svgFailed} 张矢量图无法转换，已略过`);
  if (unknownImages) warnings.push(`有 ${unknownImages} 张图认不出格式，已略过`);
  const coverImage = coverN != null ? imageList.find(i => i.n === coverN) : null;

  return {
    kind: 'book',
    meta, tocSource: built.tocSource, toc: built.toc, units: built.units, chapters: built.chapters, landmarks: built.landmarks, ruleStats: built.ruleStats,
    spine: docs.map(d => ({ doc: d.index, href: d.href, linear: d.linear, props: d.props })),
    docs: docs.map(d => ({ index: d.index, href: d.href, lang: d.lang, dir: d.dir, htmlClass: d.htmlClass, bodyClass: d.bodyClass, root: d.root })),
    pageProgression, writing, css, fonts: fontList, images: imageList,
    cover: coverImage ? { blob: coverImage.blob, mime: coverImage.mime } : null,
    footnotes, warnings,
  };
}

/** 一个文档存进 reader_docs 的值：净化后 body 内部的 XHTML 串，加上块数与投影字数。 */
export function serializeBookDoc(doc, stats = {}) {
  return { href: doc.href, lang: doc.lang || '', dir: doc.dir || '', htmlClass: doc.htmlClass || '', bodyClass: doc.bodyClass || '', xhtml: serializeChildren(doc.root), blocks: stats.blocks ?? 0, chars: stats.chars ?? 0 };
}
