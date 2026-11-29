// FB2（方案 4.6）：用原样引入的 foliate-js fb2.js 把 <section> 转成 XHTML 节、<a type="note"> 转成 noteref，
// 再把节内的 data: 图（来自 <binary>）取成字节、链接改成内存 EPUB 的路径，走 EPUB 同一条解析。
// 第一个 body 之后的 body（注释）是 linear="no" 的辅助文档：不进投影，注号照样能弹出注文。.fb2.zip 先解压。
import { attrOf, nameOf, walkElements } from './qianmu-reader-tree.js';
import { buildVirtualEpub, docHref, setAttribute } from './qianmu-reader-virtual-epub.js';
import { sniffImageType } from './qianmu-reader-media.js';
import { openZipIndex } from './qianmu-reader-zip.js';

export const FB2_PARSER_VERSION = 1;
const FB2_MAX_BYTES = 64 * 1048576;

const loadMakeFB2 = async () => (await import('../../vendor/foliate-js-78914aef/fb2.js')).makeFB2;

function dataUrlBytes(src) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(String(src || ''));
  if (!m) return null;
  if (!m[2]) return new TextEncoder().encode(decodeURIComponent(m[3]));
  const bin = atob(m[3].replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** .fb2.zip → 里面第一个 .fb2；其他照原样。 */
export async function fb2Blob(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!(head[0] === 0x50 && head[1] === 0x4B)) return file;
  const zip = openZipIndex(await file.arrayBuffer());
  const name = zip.names.find(n => /\.fb2$/i.test(n));
  if (!name) throw Object.assign(new Error('FB2_NOT_FOUND'), { code: 'FB2_NOT_FOUND' });
  return new Blob([await zip.read(name, { maxBytes: FB2_MAX_BYTES })], { type: 'application/x-fictionbook+xml' });
}

/** options: { serialize(doc), pause(), makeFB2（测试注入） }。返回同 mobiToVirtualEpub。 */
export async function fb2ToVirtualEpub(file, { serialize = doc => new XMLSerializer().serializeToString(doc), pause = async () => {}, makeFB2 = null } = {}) {
  const make = makeFB2 || await loadMakeFB2();
  const book = await make(await fb2Blob(file));
  const resources = [], resourceOf = new Map();
  const docs = book.sections.map(section => ({ doc: section.createDocument(), linear: section.linear !== 'no' }));
  // 节内 id → 所在节（注号链接只写 #id）；目录项的锚点是 data-foliate-id
  const idDoc = new Map();
  docs.forEach(({ doc }, i) => walkElements(doc, el => { const id = attrOf(el, 'id'); if (id && !idDoc.has(id)) idDoc.set(id, i); return true; }));
  for (const [i, { doc }] of docs.entries()) {
    await pause();
    walkElements(doc, el => {
      const name = nameOf(el);
      if (name === 'img') {
        const src = attrOf(el, 'src') || '';
        if (resourceOf.has(src)) { setAttribute(el, 'src', resourceOf.get(src)); return true; }
        const bytes = dataUrlBytes(src);
        if (bytes?.length) {
          const href = `r${resources.length + 1}.img`;
          resources.push({ href, data: bytes, type: sniffImageType(bytes) || 'application/octet-stream' });
          resourceOf.set(src, href);
          setAttribute(el, 'src', href);
        } else setAttribute(el, 'src', '');
      } else if (name === 'a') {
        const href = String(attrOf(el, 'href') || '');
        if (href.startsWith('#')) {
          const di = idDoc.get(href.slice(1));
          if (di !== undefined) setAttribute(el, 'href', `${docHref(di)}${href}`);
        }
      } else if (name === 'link') setAttribute(el, 'href', '');   // fb2.js 自带的样式是 blob 地址，不收
      const tocId = attrOf(el, 'data-foliate-id');
      if (tocId != null && !attrOf(el, 'id')) setAttribute(el, 'id', `qm-t${i}-${tocId}`);
      return true;
    });
  }
  const tocHref = href => {
    const [a, b] = String(href || '').split('#');
    const di = Number(a);
    if (!Number.isInteger(di) || !docs[di]?.linear) return null;   // 注释那几个 body 不进目录
    return b == null ? docHref(di) : `${docHref(di)}#qm-t${di}-${b}`;
  };
  const mapToc = items => (Array.isArray(items) ? items : []).map(item => {
    const children = mapToc(item?.subitems);
    const href = tocHref(item?.href) || children[0]?.href;
    return href ? { label: String(item?.label || '').replace(/\s+/g, ' ').trim(), href, children } : null;
  }).filter(Boolean);
  // 只有一节、或目录项都没有字时交给 EPUB 管线按标题／章名规则认
  const toc = mapToc(book.toc).filter(item => item.label || item.children.length);
  let cover = '';
  try {
    const blob = await book.getCover?.();
    if (blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const sameAs = r => r.data.length === bytes.length && r.data.every((b, i) => b === bytes[i]);
      cover = resources.find(sameAs)?.href || '';   // 封面图常常也出现在正文里：同一张只收一次
      if (!cover && bytes.length) { cover = `r${resources.length + 1}.img`; resources.push({ href: cover, data: bytes, type: sniffImageType(bytes) || 'application/octet-stream' }); }
    }
  } catch (error) { console.warn('[qianmu] reader fb2: cover not readable', error); }
  const md = book.metadata || {};
  const people = v => (Array.isArray(v) ? v : []).map(p => (typeof p === 'string' ? p : p?.name || '')).filter(Boolean).join('、');
  const meta = { title: String(md.title || '').trim(), author: people(md.author), lang: String(md.language || ''), identifier: String(md.identifier || ''), publisher: String(md.publisher || '') };
  const out = [];
  for (const { doc, linear } of docs) { out.push({ xhtml: serialize(doc), linear }); await pause(); }
  book.destroy?.();
  return { epub: buildVirtualEpub({ meta, docs: out, resources, toc, cover }), meta, warnings: [], parser: { name: 'fb2', version: FB2_PARSER_VERSION } };
}
