// HTML／XHTML 与 Markdown（方案 4.6）：一个文件就是一个 spine 文档，按 h1–h3 切单元、生成目录（规则同 headingToc）。
// HTML 按 text/html 解析，只收文件里内联的 <style>，外链样式与外部图片丢弃（data: 图取成字节，照常过文件头与净化）。
// Markdown 用 ST 自带的 showdown 转成 HTML 后走同一条路；拿不到 showdown 时由调用方改按 TXT 导入。
import { attrOf, nameOf, walkElements, textContentOf } from './qianmu-reader-tree.js';
import { buildVirtualEpub, docHref, headingToc, setAttribute } from './qianmu-reader-virtual-epub.js';
import { sniffImageType } from './qianmu-reader-media.js';
import { decodeDocument } from './qianmu-reader-epub.js';

export const HTML_PARSER_VERSION = 1;
export const MD_PARSER_VERSION = 1;

/** ST 自带的 showdown；没有为 null。 */
export function markdownConverter(libs = globalThis.SillyTavern?.libs) {
  const showdown = libs?.showdown;
  if (typeof showdown?.Converter !== 'function') return null;
  const converter = new showdown.Converter({ tables: true, strikethrough: true, literalMidWordUnderscores: true, ghCodeBlocks: true, noHeaderId: true });
  return text => converter.makeHtml(String(text || ''));
}

function dataUrlBytes(src) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(String(src || ''));
  if (!m) return null;
  if (!m[2]) return new TextEncoder().encode(decodeURIComponent(m[3]));
  const bin = atob(m[3].replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * bytes：文件内容；options: { format: 'html'|'md', parseHtml(text) → Document, serialize(doc), markdown(text) → html, fallbackTitle }。
 * 返回同 mobiToVirtualEpub。
 */
export async function htmlToVirtualEpub(bytes, { format = 'html', parseHtml, serialize = doc => new XMLSerializer().serializeToString(doc), markdown = null, fallbackTitle = '' } = {}) {
  let text = decodeDocument(bytes);
  if (format === 'md') {
    if (typeof markdown !== 'function') throw Object.assign(new Error('MD_UNAVAILABLE'), { code: 'MD_UNAVAILABLE' });
    text = `<!DOCTYPE html><html><head><title></title></head><body>${markdown(text.replace(/^﻿/, ''))}</body></html>`;
  }
  const doc = parseHtml(text);
  if (!doc) throw Object.assign(new Error('HTML_BAD'), { code: 'HTML_BAD' });
  const resources = [], resourceOf = new Map();
  let title = '', firstH1 = '';
  let body = null;
  walkElements(doc, el => {
    const name = nameOf(el);
    if (name === 'title' && !title) title = textContentOf(el).replace(/\s+/g, ' ').trim();
    else if (name === 'body' && !body) body = el;
    else if (name === 'h1' && !firstH1) firstH1 = textContentOf(el).replace(/\s+/g, ' ').trim();
    else if (name === 'link') setAttribute(el, 'href', '');
    else if (name === 'img' || name === 'image') {
      const key = name === 'img' ? 'src' : (attrOf(el, 'href') != null ? 'href' : 'xlink:href');
      const src = attrOf(el, key) || '';
      let href = resourceOf.get(src) || '';
      if (!href) {
        const data = dataUrlBytes(src);
        if (data?.length) { href = `r${resources.length + 1}.img`; resources.push({ href, data, type: sniffImageType(data) || 'application/octet-stream' }); resourceOf.set(src, href); }
      }
      setAttribute(el, key, href);
    }
    return true;
  });
  const toc = headingToc(body || doc, docHref(0));
  const meta = { title: title || (format === 'md' ? firstH1 : '') || fallbackTitle, author: '', lang: attrOf(doc.documentElement, 'lang') || '', identifier: '', publisher: '' };
  return { epub: buildVirtualEpub({ meta, docs: [{ xhtml: serialize(doc) }], resources, toc }), meta, warnings: [], parser: { name: format, version: format === 'md' ? MD_PARSER_VERSION : HTML_PARSER_VERSION } };
}
