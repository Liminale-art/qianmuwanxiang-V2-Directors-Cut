// MOBI（含插图）与 AZW3／KF8（方案 4.5）：用原样引入的 foliate-js mobi.js 读出各节文档、目录、资源，
// 改写成内存 EPUB 的路径（qianmu-reader-virtual-epub.js），再走 EPUB 同一条解析。
// 不用它为显示生成的 blob 地址：图、样式、字体都按记录号取原始字节，交给 EPUB 管线按文件头定类型、净化、限额。
// 它用 DOMParser，所以在主线程跑，每节之间让出一次。带 DRM 的拒绝导入。
import { MOBI } from '../../vendor/foliate-js-78914aef/mobi.js';
import { attrOf, nameOf, textContentOf, walkElements } from './qianmu-reader-tree.js';
import { buildVirtualEpub, docHref, setAttribute } from './qianmu-reader-virtual-epub.js';
import { sniffImageType, looksLikeSvg } from './qianmu-reader-media.js';

export const MOBI_PARSER_VERSION = 1;
const KINDLE_RESOURCE = /kindle:(flow|embed):(\w+)(?:\?mime=[\w/+.-]+)?/g;
const errorOf = code => Object.assign(new Error(code), { code });

/** PalmDOC 头里的 encryption 不为 0＝有 DRM；不是 BOOKMOBI 的 PDB（比如纯 PalmDoc）不收。 */
export async function assertReadableMobi(file) {
  const head = new Uint8Array(await file.slice(0, 86).arrayBuffer());
  if (head.length < 86 || String.fromCharCode(...head.subarray(60, 68)) !== 'BOOKMOBI') throw errorOf('MOBI_UNSUPPORTED');
  const record0 = new DataView(head.buffer).getUint32(78);
  const palm = new Uint8Array(await file.slice(record0, record0 + 16).arrayBuffer());
  if (palm.length < 16) throw errorOf('MOBI_UNSUPPORTED');
  if (new DataView(palm.buffer).getUint16(12) !== 0) throw errorOf('MOBI_DRM');
}

/** KF8 里 zlib 压缩的字体：用浏览器原生的 DecompressionStream，不引入别的解压库。 */
export async function unzlib(bytes) {
  if (typeof DecompressionStream === 'undefined') throw errorOf('NO_INFLATE');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// MOBI 的落点是解析时插进去的空 <a id>：换成紧跟着的那个元素（注文那一段、注号那个链接），注释才认得出来。
// 中间隔着文字、后面没有元素时仍用空锚点。
function landingOf(el) {
  if (!el || nameOf(el) !== 'a' || el.childNodes?.length || attrOf(el, 'href') || attrOf(el, 'filepos')) return el;
  let next = el.nextSibling;
  while (next && (next.nodeType === 3 ? !String(next.data ?? next.nodeValue ?? '').trim() : next.nodeType === 1 && nameOf(next) === 'a' && !next.childNodes.length)) next = next.nextSibling;
  if (next?.nodeType !== 1) return el;
  if (/^(?:small|sup|font|span|b|i)$/.test(nameOf(next))) { let link = null; walkElements(next, x => { if (!link && nameOf(x) === 'a' && x.childNodes.length) link = x; return !link; }); return link || el; }
  return next;
}

const NOTE_MARK = /^(?:\[\d{1,4}\]|[①-⑳])$/;

const parseError = doc => !doc || !!doc.getElementsByTagName?.('parsererror')?.length;

/**
 * 读 MOBI／KF8 → buildVirtualEpub 的参数。options: { serialize(doc) → XHTML 串, pause() }。
 * 返回 { epub, parser: {name, version}, meta, warnings }。
 */
export async function mobiToVirtualEpub(file, { serialize = doc => new XMLSerializer().serializeToString(doc), pause = async () => {}, MobiClass = MOBI } = {}) {
  await assertReadableMobi(file);
  const book = await new MobiClass({ unzlib }).open(file);
  const kf8 = typeof book.loadFlow === 'function';
  const warnings = [];
  const resources = [], resourceOf = new Map();
  const addResource = (key, data, type, ext) => {
    if (resourceOf.has(key)) return resourceOf.get(key);
    const href = `r${resources.length + 1}.${ext}`;
    resources.push({ href, data, type });
    resourceOf.set(key, href);
    return href;
  };
  const imageResource = async (key, load) => {
    if (resourceOf.has(key)) return resourceOf.get(key);
    let bytes;
    try { bytes = new Uint8Array(await load()); }
    catch (error) { console.warn('[qianmu] reader mobi: resource not readable', key, error); return null; }
    const type = sniffImageType(bytes) || (looksLikeSvg(bytes) ? 'image/svg+xml' : 'application/octet-stream');
    return addResource(key, bytes, type, 'img');
  };
  // kindle:embed:XXXX 是资源记录号（32 进制，从 1 起）；kindle:flow:XXXX 是 FDST 里的第几段（样式、SVG）
  const kindleResource = async (kind, id, { asImage = true } = {}) => {
    const n = parseInt(id, 32);
    if (!Number.isFinite(n)) return null;
    if (kind === 'flow') {
      const raw = await book.loadFlow(n);
      if (!raw) return null;
      return asImage ? imageResource(`flow:${n}`, () => raw) : raw;
    }
    return imageResource(`embed:${n}`, () => book.mobi.loadResource(n - 1));
  };

  // ── 各节文档 ──
  const docs = [], docOf = new Map();
  for (const [index, section] of book.sections.entries()) {
    if (typeof section?.createDocument !== 'function') continue;
    await pause();
    const doc = await section.createDocument();
    if (parseError(doc)) { warnings.push(`第 ${index + 1} 节无法读取，已跳过`); continue; }
    docOf.set(index, docs.length);
    docs.push({ doc, index });
  }
  if (!docs.length) throw errorOf('MOBI_EMPTY');

  // 链接目标：某节文档里的一个元素，没有 id 就补一个
  let anchorSeq = 0;
  const targetHref = async href => {
    let target;
    try { target = await book.resolveHref(href); }
    catch (error) { console.warn('[qianmu] reader mobi: link not resolved', href, error); return null; }
    const di = target ? docOf.get(target.index) : undefined;
    if (di === undefined) return null;
    const el = landingOf(typeof target.anchor === 'function' ? target.anchor(docs[di].doc) : null);
    if (!el) return docHref(di);
    let id = attrOf(el, 'id');
    if (!id) { id = `qm-a${++anchorSeq}`; setAttribute(el, 'id', id); }
    return `${docHref(di)}#${id}`;
  };

  const noteOf = [];
  for (const [at, { doc }] of docs.entries()) {
    const imgs = [], links = [], sheets = [];
    walkElements(doc, el => {
      const name = nameOf(el);
      if (name === 'img' || name === 'image') imgs.push(el);
      else if (name === 'a') links.push(el);
      else if (name === 'link') sheets.push(el);
      return true;
    });
    for (const img of imgs) {
      const recindex = attrOf(img, 'recindex');
      const src = attrOf(img, 'src') || '';
      let href = null;
      if (recindex) href = await imageResource(`embed:${Number(recindex)}`, () => book.mobi.loadResource(Number(recindex) - 1));
      else { const m = /^kindle:(flow|embed):(\w+)/.exec(src); if (m) href = await kindleResource(m[1], m[2]); }
      if (href) setAttribute(img, 'src', href);
    }
    for (const a of links) {
      const filepos = attrOf(a, 'filepos');
      const raw = filepos ? `filepos:${filepos}` : String(attrOf(a, 'href') || '');
      if (!/^(?:filepos|kindle:pos):/.test(raw)) continue;
      const href = await targetHref(raw);
      if (!href) continue;
      setAttribute(a, 'href', href);
      const mark = textContentOf(a).trim();
      if (NOTE_MARK.test(mark) && href.startsWith(`${docHref(at)}#`)) noteOf.push({ doc, a, mark, id: href.split('#')[1] });
    }
    // KF8 的样式在 FDST 段里，里面的 url(kindle:embed:…) 是图或字体
    for (const link of sheets) {
      const m = /^kindle:flow:(\w+)/.exec(String(attrOf(link, 'href') || ''));
      if (!m || !kf8) continue;
      const key = `css:${m[1]}`;
      let href = resourceOf.get(key);
      if (!href) {
        const raw = await kindleResource('flow', m[1], { asImage: false });
        let css = raw ? book.mobi.decode(raw) : '';
        const refs = [...new Set(css.match(KINDLE_RESOURCE) || [])];
        for (const ref of refs) {
          const [, kind, id] = /kindle:(flow|embed):(\w+)/.exec(ref);
          const n = parseInt(id, 32);
          let res = null;
          if (kind === 'embed') {
            const bytes = new Uint8Array(await book.mobi.loadResource(n - 1).catch(error => { console.warn('[qianmu] reader mobi: css resource', ref, error); return new ArrayBuffer(0); }));
            const type = sniffImageType(bytes);
            res = bytes.length ? (resourceOf.get(`embed:${n}`) || addResource(`embed:${n}`, bytes, type || 'font/ttf', type ? 'img' : 'ttf')) : null;
          }
          css = css.split(ref).join(res || '');
        }
        href = addResource(key, css, 'text/css', 'css');
      }
      setAttribute(link, 'href', href);
    }
  }

  // 旧式 MOBI 不带类名：注号指到同一节里以同一个注号开头的段落，就是那一节的注释
  for (const { doc, a, mark, id } of noteOf) {
    let body = null;
    walkElements(doc, el => { if (!body && attrOf(el, 'id') === id) body = el; return !body; });
    if (!body || nameOf(body) !== 'p' || attrOf(body, 'class') || !textContentOf(body).trim().startsWith(mark)) continue;
    let own = a; while (own && own !== body) own = own.parentNode;
    if (!own) setAttribute(body, 'class', 'footnote');
  }

  // ── 目录、地标、封面、元数据 ──
  const mapToc = async items => {
    const out = [];
    for (const item of Array.isArray(items) ? items : []) {
      const href = item?.href ? await targetHref(item.href) : null;
      const children = await mapToc(item?.subitems);
      const label = String(item?.label || '').replace(/\s+/g, ' ').trim();
      if (href || children.length) out.push({ label, href: href || children[0].href, children });
    }
    return out;
  };
  const toc = await mapToc(book.toc);
  const guide = [];
  for (const mark of Array.isArray(book.landmarks) ? book.landmarks : []) {
    const type = (Array.isArray(mark?.type) ? mark.type : []).find(t => ['cover', 'toc', 'text', 'title-page', 'copyright-page', 'preface', 'foreword'].includes(t));
    const href = type && mark.href ? await targetHref(mark.href) : null;
    if (href) guide.push({ type, href });
  }
  let cover = '';
  try {
    const blob = await book.getCover?.();
    if (blob) cover = await imageResource('cover', () => blob.arrayBuffer()) || '';
  } catch (error) { console.warn('[qianmu] reader mobi: cover not readable', error); }
  const md = book.metadata || {};
  const list = v => (Array.isArray(v) ? v : v ? [v] : []).map(x => (typeof x === 'string' ? x : x?.name || '')).filter(Boolean);
  const meta = { title: String(md.title || '').trim(), author: list(md.author).join('、'), lang: String(md.language || ''), identifier: String(md.identifier || ''), publisher: list(md.publisher).join('、') };
  const out = [];
  for (const { doc } of docs) { out.push({ xhtml: serialize(doc) }); await pause(); }
  const epub = buildVirtualEpub({ meta, docs: out, resources, toc, guide, cover, layout: book.rendition?.layout || '', rtl: book.dir === 'rtl' });
  return { epub, meta, warnings, parser: { name: kf8 ? 'kf8' : 'mobi', version: MOBI_PARSER_VERSION } };
}
