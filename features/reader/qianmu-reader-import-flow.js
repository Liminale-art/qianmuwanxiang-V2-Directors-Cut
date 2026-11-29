// S2 新导入的整条流程（宿主只注入依赖）：解析 → 预览（书名、章数、目录、警告；TXT 另有规则与编码）→
// 写各附属仓、最后写书记录 → 书架条目。随阅读块按需载入，不进启动核心。
// 返回 true 表示已处理（导入成功、取消或报错），false 表示交回旧解析（漫画 EPUB）。
import { analyzeEpubImport, epubPreview, buildEpubBook, analyzeTxtImport, resplitTxtImport, txtPreview, buildTxtBook, shelfEntryOf } from './qianmu-reader-import.js';
import { createReaderImportClient } from './qianmu-reader-import-client.js';
import { importPreviewMarkup, readImportPreview, bindImportPreview } from './qianmu-reader-import-view.js';
import { rasterizeSvgImage } from './qianmu-reader-media.js';

// 浏览器里的解析：XML 解析失败的返回 null（坏的 XHTML 由调用方改按 HTML 读）。DOMParser 出的文档不执行脚本、不加载资源。
export const parseXmlDocument = text => {
  if (text == null) return null;
  const doc = new DOMParser().parseFromString(String(text), 'application/xhtml+xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
};
export const parseHtmlDocument = text => (text == null ? null : new DOMParser().parseFromString(String(text), 'text/html'));

// 书架「＋」外圈的进度：只在百分数变了时碰 DOM（大书有几百个文件）。
let fabShown = null, fabEl = null;
function fabProgress(ratio) {
  const shown = ratio == null ? null : Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  if (shown === fabShown) return;
  fabShown = shown;
  if (!fabEl?.isConnected) fabEl = document.querySelector('.sd-reader-import-fab');
  if (!fabEl) return;
  fabEl.classList.toggle('sd-reader-import-busy', shown != null);
  if (shown == null) fabEl.style.removeProperty('--sd-import-p'); else fabEl.style.setProperty('--sd-import-p', `${shown}%`);
}

const ERRORS = { EPUB_DRM: '这本书有版权保护（DRM），无法导入。', EPUB_TOO_LARGE: '这个 EPUB 解压后过大（单个文件或总量超出上限），已停止导入。', NO_INFLATE: '当前浏览器内核过旧，无法解压 EPUB（缺 DecompressionStream）。请升级浏览器。', TXT_RULE_TIMEOUT: '分章规则太慢，已停止，请换一条规则。' };
let client = null;

/**
 * host: { blobStore, coread(), collections(), saveSettings(), renderModal(), requestCover(id), toast(msg, level), uid(prefix),
 *         popup(wrap) → Promise<boolean>, warn(message, error) }
 */
export async function runReaderImport(file, format, host) {
  const reader = host.coread();
  const mark = name => { if (reader.debugImportTiming) performance.mark(`import:${name}`); };
  try {
    mark('read');
    fabProgress(0);
    client ||= createReaderImportClient({ onFallback: error => host.warn('reader import worker unavailable, running on the main thread', error) });
    const bookId = host.uid('book'), fallbackChars = reader.fallbackChapterChars;
    const sha = client.run('sha256', { blob: file });
    const custom = reader.txtRules && typeof reader.txtRules === 'object' ? reader.txtRules : null;
    let preview, build, onChange = null;
    if (format === 'epub') {
      const parsed = await analyzeEpubImport(await file.arrayBuffer(), { parseXml: parseXmlDocument, parseHtml: parseHtmlDocument, rasterizeSvg: rasterizeSvgImage, fontPrefix: `qmf-${bookId.slice(-8)}`, onProgress: ({ done, total }) => fabProgress(total ? done / total : 0) });
      if (parsed.kind === 'comic') return false;
      preview = epubPreview(parsed, file);
      build = (form, source) => buildEpubBook(parsed, bookId, { title: form.title || preview.title, author: form.author, source });
    } else {
      mark('decode');
      let analysis = await analyzeTxtImport(file, client, { fallbackChars });
      mark('split');
      const view = (a, form = {}) => { const p = txtPreview(a, file); return { ...p, txt: { ...p.txt, ruleChoice: form.rule || 'auto', encodingChoice: a.uncertain || !!form.encoding } }; };
      preview = view(analysis);
      onChange = async form => {
        const opts = { rule: form.rule, custom: form.rule === 'custom' ? form.custom : null, fallbackChars };
        analysis = form.encoding && form.encoding !== analysis.encoding
          ? await analyzeTxtImport(file, client, { ...opts, encoding: form.encoding })
          : await resplitTxtImport(analysis, client, opts);
        return (preview = view(analysis, form));
      };
      build = async (form, source) => buildTxtBook(analysis, { title: form.title || preview.title, author: form.author, source });
    }
    fabProgress(null);
    const wrap = document.createElement('div');
    wrap.innerHTML = importPreviewMarkup(preview, custom);
    const binding = onChange ? bindImportPreview(wrap, onChange) : null;
    let confirmed;
    try { confirmed = await host.popup(wrap); }
    finally { binding?.dispose(); }
    if (!confirmed) return true;
    const form = readImportPreview(wrap);
    await binding?.flush();   // 停在半截、还没算的输入也算进去
    mark('write');
    const source = { blob: file.slice(0, file.size, file.type || (format === 'epub' ? 'application/epub+zip' : 'text/plain')), name: String(file.name || ''), type: file.type || '', size: file.size, sha256: await sha, importedAt: Date.now() };
    const built = await build(form, { name: source.name, type: source.type, size: source.size, sha256: source.sha256 });
    await host.blobStore.writeImportedBook(bookId, { ...built, source });
    const meta = shelfEntryOf(bookId, built.record, { hasCover: !!built.cover, imageCount: built.images.length });
    const now = host.coread();
    now.books.unshift(meta);
    const active = host.collections().find(collection => collection.id === now.libCollectionId);
    if (active) { active.bookIds.unshift(bookId); active.updatedAt = Date.now(); }
    if (format === 'txt' && form.rule === 'custom') now.txtRules = form.custom;
    host.saveSettings();
    if (built.cover) host.requestCover(bookId);
    mark('done');
    host.toast(`已导入《${meta.title}》：${meta.chapterCount} 章 · ${meta.charCount.toLocaleString()} 字。`, 'success');
    host.renderModal();
    return true;
  } catch (e) {
    host.warn('import book failed', e);
    const em = e?.message || '';
    host.toast(ERRORS[em] || (/^EPUB_/.test(em) ? 'EPUB 文件结构异常，无法解析。请换一个文件。' : '读取或解析文件失败。'), 'error');
    return true;
  } finally {
    fabProgress(null);
  }
}
