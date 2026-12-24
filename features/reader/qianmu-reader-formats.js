// MOBI／AZW3、FB2、DOCX、HTML、Markdown 的导入（方案 4.5、4.6）：各适配器把文件转成内存 EPUB，再走 parseEpubBook，
// 所以书记录、单元、投影、注释、样式、字体、图片规则与 EPUB 完全相同。按需载入（导入这些格式时才下载），不进启动核心。
import { parseEpubBook } from './qianmu-reader-epub.js';
import { mobiToVirtualEpub } from './qianmu-reader-mobi.js';
import { fb2ToVirtualEpub } from './qianmu-reader-fb2.js';
import { docxToVirtualEpub } from './qianmu-reader-docx.js';
import { htmlToVirtualEpub, markdownConverter } from './qianmu-reader-html.js';
import { pdfToVirtualEpub } from './qianmu-reader-pdf.js';
import { createSlicer } from './qianmu-reader-tree.js';

export { markdownConverter };
export const OTHER_FORMATS = Object.freeze(['mobi', 'fb2', 'docx', 'html', 'md', 'pdf']);

/**
 * format: OTHER_FORMATS 之一；file：File／Blob。options 同 parseEpubBook（parseXml、parseHtml、rasterizeSvg、fontPrefix、
 * imageBase、onProgress），另有 serialize(doc)（默认 XMLSerializer）、markdown(text) → html、fallbackTitle。
 * 返回 parseEpubBook 的结果（kind 'comic' 或 'book'），book 另带 parser。
 */
export async function parseFormatBook(format, file, options = {}) {
  const pause = options.pause || createSlicer();
  const common = { pause, ...(options.serialize ? { serialize: options.serialize } : {}) };
  let v;
  if (format === 'mobi') v = await mobiToVirtualEpub(file, common);
  else if (format === 'fb2') v = await fb2ToVirtualEpub(file, { ...common, makeFB2: options.makeFB2 || null });
  else if (format === 'docx') v = await docxToVirtualEpub(await file.arrayBuffer(), { parseXml: options.parseXml, pause });
  else if (format === 'html' || format === 'md') v = await htmlToVirtualEpub(new Uint8Array(await file.arrayBuffer()), { ...common, format, parseHtml: options.parseHtml, markdown: options.markdown, fallbackTitle: options.fallbackTitle || '' });
  else if (format === 'pdf') v = await pdfToVirtualEpub(await file.arrayBuffer(), { pause, onProgress: options.onProgress, ...(options.pdf || {}) });
  else throw new Error(`unknown format ${format}`);
  const parsed = await parseEpubBook(null, { ...options, pause, container: v.epub });
  if (parsed.kind !== 'book') return parsed;
  parsed.parser = v.parser;
  for (const key of ['title', 'author', 'lang', 'identifier', 'publisher']) if (v.meta[key]) parsed.meta[key] = v.meta[key];
  // 单文档格式的目录是按正文标题生成的；内存 EPUB 里的文件名不出现在警告里
  if (['docx', 'html', 'md'].includes(format) && parsed.tocSource === 'nav') parsed.tocSource = 'headings';
  parsed.warnings = [...v.warnings, ...parsed.warnings.filter(w => !/「d\d+\.xhtml」/.test(w))];
  return parsed;
}
