// 测试里现场生成 EPUB（用已引入的 zip-js 写 zip），内容一律是中性占位文字。复现真书里遇到过的结构：
// 目录标签是文件名、全书挤在一个文件里只有 <p>；多看式图片注号；行内字形小图；不在目录里、<title> 是「未知」的文件；
// 一个 spine 文件一章、带不在目录里的扉页。
import { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } from '../../vendor/zip-js-2.24.0/index-native.min.js';
import { parseXmlOrNull } from './xml-tree.mjs';
import { parseEpubBook } from '../../features/reader/qianmu-reader-epub.js';
import { imageNaturalSize } from '../../features/reader/qianmu-reader-media.js';

export const XHTML_HEAD = '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">';
export const xhtml = (body, { title = '未知', head = '' } = {}) => `${XHTML_HEAD}<head><title>${title}</title>${head}</head><body>${body}</body></html>`;

// 1×1 PNG 与小 SVG（尺寸写在文件头里）
export const PNG_1x1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
export function pngOf(w, h) {
  const bytes = new Uint8Array(PNG_1x1);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(16, w); dv.setUint32(20, h);
  return bytes;
}
export const svgOf = (w, h) => new TextEncoder().encode(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="${w}pt" height="${h}pt" viewBox="0 0 ${w} ${h}"><path d="M0 0h1v1z"/></svg>`);

/**
 * files: { 'OEBPS/a.xhtml': '…', 'OEBPS/img.png': Uint8Array, … }
 * manifest: [{ id, href, type, props? }]；spine: [{ idref, linear?, props? }]；ncx / nav：文件内容（可省）。
 */
export async function buildEpub({ files = {}, manifest = [], spine = [], ncx = null, nav = null, metadata = '', guide = '', opfDir = 'OEBPS', spineAttrs = '' }) {
  const all = { ...files };
  const at = name => (opfDir ? `${opfDir}/${name}` : name);
  const items = manifest.map(m => `<item id="${m.id}" href="${m.href}" media-type="${m.type}"${m.props ? ` properties="${m.props}"` : ''}/>`);
  if (ncx) { all[at('toc.ncx')] = ncx; items.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'); }
  if (nav) { all[at('nav.xhtml')] = nav; items.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'); }
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>占位书名</dc:title><dc:creator>占位作者</dc:creator><dc:identifier id="bookid">urn:uuid:00000000-0000-4000-8000-000000000001</dc:identifier><dc:language>zh</dc:language>${metadata}</metadata>
<manifest>${items.join('')}</manifest>
<spine${ncx ? ' toc="ncx"' : ''}${spineAttrs}>${spine.map(s => `<itemref idref="${s.idref}"${s.linear === false ? ' linear="no"' : ''}${s.props ? ` properties="${s.props}"` : ''}/>`).join('')}</spine>
${guide ? `<guide>${guide}</guide>` : ''}
</package>`;
  all[at('content.opf')] = opf;
  all['META-INF/container.xml'] = `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${at('content.opf')}" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  const writer = new ZipWriter(new BlobWriter('application/epub+zip'), { useWebWorkers: false });
  await writer.add('mimetype', new TextReader('application/epub+zip'), { level: 0 });
  for (const [name, content] of Object.entries(all)) {
    await writer.add(name, typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content));
  }
  const blob = await writer.close();
  return blob.arrayBuffer();
}

export function ncxOf(points) {
  const render = list => list.map((p, i) => `<navPoint id="p${p.id || i}" playOrder="${p.order || i + 1}"><navLabel><text>${p.label}</text></navLabel><content src="${p.src}"/>${p.children ? render(p.children) : ''}</navPoint>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>UnKnown</text></docTitle><navMap>${render(points)}</navMap></ncx>`;
}

export function navOf(items, landmarks = []) {
  const render = list => `<ol>${list.map(i => `<li><a href="${i.href}">${i.label}</a>${i.children ? render(i.children) : ''}</li>`).join('')}</ol>`;
  const marks = landmarks.length ? `<nav epub:type="landmarks"><ol>${landmarks.map(l => `<li><a epub:type="${l.type}" href="${l.href}">${l.label}</a></li>`).join('')}</ol></nav>` : '';
  return xhtml(`<nav epub:type="toc">${render(items)}</nav>${marks}`, { title: '目录' });
}

/**
 * node 里没有画布：SVG 转位图用这个替身（浏览器里是 rasterizeSvgImage，另有浏览器实测）。契约相同：
 * 返回 4 倍像素的 PNG，w／h 是 SVG 的自然尺寸；记下收到的字节，测试可查。
 */
export function fakeRasterizeSvg(calls = []) {
  return async bytes => {
    calls.push(bytes);
    const size = imageNaturalSize(bytes, 'image/svg+xml');
    if (!size) throw new Error('SVG_NO_SIZE');
    return { blob: new Blob([pngOf(size.w * 4, size.h * 4)], { type: 'image/png' }), w: size.w, h: size.h };
  };
}

/** 用测试里的 XML 解析器跑解析（浏览器里是 DOMParser）。 */
export function parseFixture(buffer, options = {}) {
  return parseEpubBook(buffer, { parseXml: text => (text == null ? null : parseXmlOrNull(text)), pause: async () => {}, rasterizeSvg: fakeRasterizeSvg(), ...options });
}

export const filler = (seed, length) => {
  const words = ['甲乙丙丁', '戊己庚辛', '壬癸子丑', '寅卯辰巳', '午未申酉', '戌亥天地', '玄黄宇宙'];
  let out = '';
  for (let i = 0; out.length < length; i++) out += words[(seed + i) % words.length] + (i % 5 === 4 ? '。' : '，');
  return out.slice(0, length - 1) + '。';
};
