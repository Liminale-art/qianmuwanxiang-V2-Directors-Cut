// 新导入的整条流程（宿主只注入依赖）：认格式 → 解析 → 预览（书名、章数、目录、警告；TXT 另有规则与编码）→
// 写各附属仓、最后写书记录 → 书架条目。随阅读块按需载入，不进启动核心；MOBI／FB2／DOCX／HTML／Markdown 的解析另成一块。
// 返回 true 表示已处理（导入成功、取消或报错），false 表示交回旧解析（漫画 EPUB／MOBI、CBZ）。
// 补正文（另一台设备上只有书目）与重新导入（旧书换新文件、笔记与记忆对位）在 qianmu-reader-reimport.js。
import { analyzeEpubImport, epubPreview, buildEpubBook, analyzeTxtImport, resplitTxtImport, txtPreview, buildTxtBook, shelfEntryOf, importFormatOf } from './qianmu-reader-import.js';
import { createReaderImportClient } from './qianmu-reader-import-client.js';
import { importPreviewMarkup, readImportPreview, bindImportPreview } from './qianmu-reader-import-view.js';
import { rasterizeSvgImage } from './qianmu-reader-media.js';
import { parseEpubBook } from './qianmu-reader-epub.js';
import { collectStoryFloors, normalizeStoryMarks, storyChapters, storyFloorParts, storyOptions, storyPicsUsed, storyPreview, storySplits, storyVirtualEpub, STORY_MARK_LIMIT, STORY_STEP_RANGE, STORY_PARSER_VERSION, STORY_TAG } from './qianmu-reader-story-book.js';
import { readStoryPage, storyMarksMarkup, storyPageMarkup, storyPreviewMarkup, storyStatsText, storyTocMarkup } from './qianmu-reader-story-view.js';
import { fetchStoryPictures, storyPictureSource } from './qianmu-reader-story-pictures.js';
import { createSlicer } from './qianmu-reader-tree.js';
import { runReaderReimport, runReaderRefill, findSameNameBook } from './qianmu-reader-reimport.js';

// 浏览器里的解析：XML 解析失败的返回 null（坏的 XHTML 由调用方改按 HTML 读）。DOMParser 出的文档不执行脚本、不加载资源。
export const parseXmlDocument = text => {
  if (text == null) return null;
  const doc = new DOMParser().parseFromString(String(text), 'application/xhtml+xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
};
export const parseHtmlDocument = text => (text == null ? null : new DOMParser().parseFromString(String(text), 'text/html'));

// 书架「＋」外圈的进度：只在百分数变了时碰 DOM（大书有几百个文件）。
let fabShown = null, fabEl = null;
export function fabProgress(ratio) {
  const shown = ratio == null ? null : Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  if (shown === fabShown) return;
  fabShown = shown;
  if (!fabEl?.isConnected) fabEl = document.querySelector('.sd-reader-import-fab');
  if (!fabEl) return;
  fabEl.classList.toggle('sd-reader-import-busy', shown != null);
  if (shown == null) fabEl.style.removeProperty('--sd-import-p'); else fabEl.style.setProperty('--sd-import-p', `${shown}%`);
}

const ERRORS = {
  EPUB_DRM: '这本书有版权保护（DRM），无法导入。', MOBI_DRM: '这本书有版权保护（DRM），无法导入。', PDF_LOCKED: '这个 PDF 设了密码，无法导入。', PDF_SCANNED: '这个 PDF 是扫描图片，没有文字，无法导入。', DOCX_ENCRYPTED: '这个文档设了密码，无法导入。',
  EPUB_TOO_LARGE: '这本书解压后过大（单个文件或总量超出上限），已停止导入。', NO_INFLATE: '当前浏览器内核过旧，无法解压（缺 DecompressionStream）。请升级浏览器。',
  TXT_RULE_TIMEOUT: '分章规则太慢，已停止，请换一条规则。',
};
const FAILED = { epub: 'EPUB 文件结构异常，无法解析。请换一个文件。', mobi: 'MOBI／AZW3 文件结构异常，无法解析。', fb2: 'FB2 文件结构异常，无法解析。', docx: 'DOCX 文件结构异常，无法解析。', pdf: 'PDF 文件结构异常，无法解析。' };
let client = null;
export const importClient = host => (client ||= createReaderImportClient({ onFallback: error => host.warn('reader import worker unavailable, running on the main thread', error) }));

/** 认格式：扩展名、类型加文件头。Markdown 在拿不到 showdown 时按 TXT 导入。 */
export async function detectImportFormat(file) {
  const head = new Uint8Array(await file.slice(0, 68).arrayBuffer());
  const format = importFormatOf(file.name, file.type, head);
  if (format !== 'md') return format;
  const { markdownConverter } = await import('./qianmu-reader-html.js');
  return markdownConverter() ? 'md' : 'txt';
}

/**
 * 解析成「预览＋生成书记录」。返回 { format, preview, build(form, source), onChange } ；漫画返回 null（交回旧解析）。
 * opts: { imageBase }（重新导入时书内图从这个号之后编，不与旧书的图撞号）
 */
export async function prepareImport(file, format, host, bookId, opts = {}) {
  const reader = host.coread(), fallbackChars = reader.fallbackChapterChars;
  const c = importClient(host);
  if (format === 'txt') {
    let analysis = await analyzeTxtImport(file, c, { fallbackChars });
    const view = (a, form = {}) => { const p = txtPreview(a, file); return { ...p, txt: { ...p.txt, ruleChoice: form.rule || 'auto', encodingChoice: a.uncertain || !!form.encoding } }; };
    const prepared = { format, preview: view(analysis) };
    prepared.onChange = async form => {
      const o = { rule: form.rule, custom: form.rule === 'custom' ? form.custom : null, fallbackChars };
      analysis = form.encoding && form.encoding !== analysis.encoding
        ? await analyzeTxtImport(file, c, { ...o, encoding: form.encoding })
        : await resplitTxtImport(analysis, c, o);
      return (prepared.preview = view(analysis, form));
    };
    prepared.build = async (form, source) => buildTxtBook(analysis, { title: form.title || prepared.preview.title, author: form.author, source });
    return prepared;
  }
  const options = { parseXml: parseXmlDocument, parseHtml: parseHtmlDocument, rasterizeSvg: rasterizeSvgImage, fontPrefix: `qmf-${bookId.slice(-8)}`, imageBase: opts.imageBase || 0, onProgress: ({ done, total }) => fabProgress(total ? done / total : 0) };
  let parsed;
  if (format === 'epub') parsed = await analyzeEpubImport(await file.arrayBuffer(), options);
  else {
    const formats = await import('./qianmu-reader-formats.js');
    parsed = await formats.parseFormatBook(format, file, { ...options, markdown: formats.markdownConverter(), fallbackTitle: '' });
  }
  if (parsed.kind === 'comic') return null;
  const preview = epubPreview(parsed, file);
  return { format, preview, onChange: null, build: (form, source) => buildEpubBook(parsed, bookId, { title: form.title || preview.title, author: form.author, source }) };
}

/** 预览弹窗；确认后返回表单（书名、作者、TXT 规则），取消返回 null。 */
export async function confirmImportPreview(prepared, host, popupOptions = undefined) {
  const reader = host.coread();
  const custom = reader.txtRules && typeof reader.txtRules === 'object' ? reader.txtRules : null;
  const wrap = document.createElement('div');
  wrap.innerHTML = importPreviewMarkup(prepared.preview, custom);
  const binding = prepared.onChange ? bindImportPreview(wrap, prepared.onChange) : null;
  let confirmed;
  try { confirmed = await host.popup(wrap, popupOptions); }
  finally { binding?.dispose(); }
  if (!confirmed) return null;
  const form = readImportPreview(wrap);
  await binding?.flush();   // 停在半截、还没算的输入也算进去
  return form;
}

/** 书架条目上存的那一截文件指纹（认重复用）。 */
export const fileFingerprint = async (file, host) => String(await importClient(host).run('sha256', { blob: file })).slice(0, 16);

/** 原书文件、书记录的 source 字段。 */
export async function sourceOf(file, format, sha) {
  const type = file.type || (format === 'epub' ? 'application/epub+zip' : format === 'txt' ? 'text/plain' : 'application/octet-stream');
  return { blob: file.slice(0, file.size, type), name: String(file.name || ''), type: file.type || '', size: file.size, sha256: await sha, importedAt: Date.now() };
}

// 更新过扩展、页面还没刷新时，按需载入的解析文件已经换了名字，取不到
export const isStaleModule = e => /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(e?.message || '');

export function importErrorText(e, format) {
  const em = e?.message || '';
  if (isStaleModule(e)) return '解析组件没有载入，请刷新页面后再导入。';
  return ERRORS[em] || (/^(?:EPUB|MOBI|FB2|DOCX|HTML|PDF)_/.test(em) ? FAILED[format] || FAILED.epub : '读取或解析文件失败。');
}

/** 写各附属仓与书记录 → 书架条目。extra：书架条目上另加的字段。 */
async function shelveBook(bookId, built, source, host, { extra = {}, verb = '已导入', batch = null } = {}) {
  batch?.check();
  await host.blobStore.writeImportedBook(bookId, { ...built, source });
  const meta = { ...shelfEntryOf(bookId, built.record, { hasCover: !!built.cover, imageCount: built.images.length }), ...extra };
  batch?.check();
  const now = host.coread();
  now.books.unshift(meta);
  const active = host.collections().find(collection => collection.id === (batch ? batch.collectionId : now.libCollectionId));
  if (active) { active.bookIds.unshift(bookId); active.updatedAt = Date.now(); }
  host.saveSettings();
  if (built.cover) host.requestCover(bookId);
  if (batch) return;   // 多本导入：提示与重画留到最后一次做
  host.toast(`${verb}《${meta.title}》：${meta.chapterCount} 章 · ${meta.charCount.toLocaleString()} 字。`, 'success');
  host.renderModal();
}

/**
 * 当前聊天 → 书的设置页，画在书架里（root 是宿主留的空位；宿主重画时拿同一份 draft 再调一次，收好的楼层与填过的都在 draft 上）。
 * draft: { story: { chat, title, author, group, origin: {avatar, file, integrity}, tagRules, format(raw, message, index), cover() → Blob|null, isCurrent(),
 *   stages() → 忆幕的阶段 [{title, start, end}]，没有给空, pictures: 取图的原料（见 qianmu-reader-story-pictures.js） } }
 * host 另需 closeStory()。原书文件存的是整理后的楼层（JSON），与别的书的原文件同一个位置。
 */
export function mountStoryPage(root, draft, host) {
  const story = draft.story, STALE = new Error('STORY_STALE');
  const leave = () => { host.closeStory(); host.renderModal(); };
  if (!story.isCurrent()) { host.toast('聊天已经换了，没有成书。', 'warning'); leave(); return; }
  draft.marks ||= normalizeStoryMarks(host.coread().storyMarks);
  draft.form ||= { title: story.title, author: story.author, story: {} };
  let seq = 0, timer = 0, busy = false;
  const data = () => ({ ...story, floors: draft.floors || [], pics: draft.pics || [], stages: draft.stages || [], lastFloor: story.chat.length });
  const options = () => storyOptions(data(), draft.form.story);
  const marksKey = () => JSON.stringify(normalizeStoryMarks(draft.marks).filter(rule => rule.start));
  const bar = ratio => { const el = root.querySelector('.sd-reader-story-bar'); if (el) el.style.setProperty('--p', ratio == null ? '0' : String(Math.max(0, Math.min(1, ratio)))); };
  const refresh = ({ turned = false } = {}) => {
    const preview = draft.floors ? storyPreview(data(), options(), draft.at) : null;
    const stats = root.querySelector('.sd-reader-story-stats'), box = root.querySelector('.sd-reader-story-preview'), make = root.querySelector('.sd-reader-story-make');
    if (!stats) return;
    stats.textContent = storyStatsText(preview);
    if (preview) {
      const toc = root.querySelector('.sd-reader-story-toc'), top = toc.scrollTop, read = box.querySelector('.sd-reader-story-sample')?.scrollTop || 0, same = draft.at === preview.at && !turned;
      draft.at = preview.at;
      toc.innerHTML = storyTocMarkup(preview); toc.scrollTop = top;
      box.innerHTML = storyPreviewMarkup(preview);
      if (same) { const sample = box.querySelector('.sd-reader-story-sample'); if (sample) sample.scrollTop = read; }
    }
    make.disabled = busy || !preview?.chapterCount;
  };
  const paint = () => {
    const d = data();
    root.innerHTML = storyPageMarkup({ title: draft.form.title, author: draft.form.author, you: story.you, options: options(), step: draft.form.story.step, range: STORY_STEP_RANGE, last: d.lastFloor, splits: storySplits(d), hasPics: d.pics.length > 0, marks: draft.marks,
      preview: draft.floors ? storyPreview(d, options(), draft.at) : null });
    refresh();
  };
  const collect = async () => {
    const mine = ++seq, key = marksKey(), slice = createSlicer();
    root.dataset.busy = 'true';
    try {
      const pics = [], stages = draft.stages || Promise.resolve(story.stages?.() ?? []).catch(error => { host.warn('story stages unavailable', error); return []; });
      const floors = await collectStoryFloors(story.chat, { pics, pictures: story.pictures ? storyPictureSource(story.pictures) : null, tagRules: story.tagRules, marks: draft.marks, format: story.format, parseHtml: parseHtmlDocument,
        pause: async () => { await slice(); if (mine !== seq || !root.isConnected) throw STALE; }, onProgress: ({ done, total }) => bar(done / total) });
      const staged = await stages;
      if (mine !== seq) return;
      const first = !draft.floors;
      draft.floors = floors; draft.pics = pics; draft.stages = staged; draft.marksKey = key;
      if (first) paint(); else refresh();   // 头一回才知道有没有日子，分章那一排要重画
    } catch (error) {
      if (error !== STALE) { host.warn('story floors failed', error); host.toast('整理聊天失败。', 'error'); }
    } finally {
      if (mine === seq) { delete root.dataset.busy; bar(null); }
    }
  };
  const read = () => { const form = readStoryPage(root); draft.form = { title: form.title, author: form.author, story: { ...form.story, titles: draft.form.story.titles } }; draft.marks = form.marks; };
  const changed = () => { read(); if (marksKey() !== draft.marksKey) void collect(); else refresh(); };
  const soon = () => { clearTimeout(timer); timer = setTimeout(changed, 400); };
  const repaintMarks = () => { root.querySelector('.sd-reader-story-markbox').innerHTML = storyMarksMarkup(draft.marks); };

  // 改章名：只换章目与上面那一条里的字，正文不重画
  const rename = input => {
    draft.form.story.titles = { ...draft.form.story.titles, [input.dataset.key]: input.value };
    const name = input.value.trim() || input.placeholder;
    for (const el of root.querySelectorAll('.sd-reader-story-toc [aria-current] > span, .sd-reader-story-now > span')) el.textContent = name;
  };
  root.addEventListener('input', event => { if (event.target.matches('.sd-reader-story-name')) rename(event.target); else if (event.target.closest('.sd-reader-story-title, .sd-reader-story-author')) read(); else soon(); });
  root.addEventListener('click', event => {
    const option = event.target.closest('.sd-reader-story-seg > button');
    if (option) {
      for (const button of option.parentElement.children) button.setAttribute('aria-pressed', String(button === option));
      if (option.parentElement.dataset.name === 'split') { const steps = root.querySelector('.sd-reader-story-steps'); steps.hidden = option.dataset.value !== 'custom'; if (!steps.hidden) steps.querySelector('input').focus(); }
      changed(); return;
    }
    // 换章：章目里点一行，或正文上面的前一章、后一章；窄屏时章目从章名那里展开，挑完收起
    const chapter = event.target.closest('[data-chapter]'), side = root.querySelector('.sd-reader-story');
    if (chapter) {
      const at = Number(chapter.dataset.chapter), fromToc = !!chapter.closest('.sd-reader-story-toc');
      draft.at = at; side.classList.remove('is-toc'); refresh({ turned: true });
      const next = fromToc ? root.querySelector(`.sd-reader-story-toc [data-chapter="${at}"]`) : null;
      (next?.offsetParent ? next : root.querySelector('.sd-reader-story-sample'))?.focus({ preventScroll: true });
      root.querySelector('.sd-reader-story-toc [aria-current]')?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const now = event.target.closest('.sd-reader-story-now');
    if (now) { now.setAttribute('aria-expanded', String(side.classList.toggle('is-toc'))); root.querySelector('.sd-reader-story-toc [aria-current]')?.scrollIntoView?.({ block: 'nearest' }); return; }
    const add = event.target.closest('.sd-reader-story-mark-add'), drop = event.target.closest('.sd-reader-story-mark-drop'), mode = event.target.closest('.sd-reader-story-mark-mode');
    if (add || drop || mode) {
      read();
      const index = Number((drop || mode)?.closest('.sd-reader-story-mark').dataset.index);
      if (drop) draft.marks.splice(index, 1);
      else if (mode) draft.marks[index].action = draft.marks[index].action === 'keep' ? 'remove' : 'keep';
      else if (draft.marks.length < STORY_MARK_LIMIT) draft.marks.push({ start: '', end: '', action: 'remove' });
      repaintMarks();
      if (add) root.querySelector('.sd-reader-story-mark:last-child .sd-reader-story-mark-start')?.focus();
      if (mode) root.querySelectorAll('.sd-reader-story-mark-mode')[index]?.focus();
      changed(); return;
    }
    if (event.target.closest('.sd-reader-story-back')) { clearTimeout(timer); seq++; leave(); return; }
    if (event.target.closest('.sd-reader-story-make') && !busy) {
      clearTimeout(timer); read();
      busy = true; refresh(); root.dataset.busy = 'true';
      void (async () => {
        try {
          if (marksKey() !== draft.marksKey) await collect();
          root.dataset.busy = 'true';
          if (await buildStoryBook(draft, host, bar) && root.isConnected) return;
        } catch (error) { host.warn('story book failed', error); host.toast('整理聊天成书失败。', 'error'); }
        busy = false; delete root.dataset.busy; bar(null); refresh();
      })();
    }
  });
  paint();
  if (!draft.floors || marksKey() !== draft.marksKey) void collect();
}

async function buildStoryBook(draft, host, progress) {
  const story = draft.story, floors = draft.floors || [], data = { ...story, floors, stages: draft.stages || [], lastFloor: story.chat.length };
  if (!story.isCurrent()) { host.toast('聊天已经换了，没有成书。', 'warning'); host.closeStory(); host.renderModal(); return true; }
  const options = storyOptions(data, draft.form.story), chapters = storyChapters(floors, options), marks = normalizeStoryMarks(draft.marks).filter(rule => rule.start);
  if (!chapters.length) { host.toast('选的楼层里没有正文。', 'warning'); return false; }
  const bookId = host.uid('book');
  const { built, source, recipe, missed } = await assembleStory(bookId, story, { floors, pics: draft.pics || [], options, chapters, marks, title: draft.form.title || story.title, author: draft.form.author, withCover: true }, host, progress);
  host.coread().storyMarks = marks;   // 状态栏规则跟账户走：下次成书不用再填
  host.closeStory();
  await shelveBook(bookId, built, source, host, { extra: { tags: [STORY_TAG], story: recipe }, verb: '已成书' });
  tellMissedPictures(missed, host);
  return true;
}
export const tellMissedPictures = (missed, host) => { if (missed) host.toast(`有 ${missed} 张图没有取到，书里没有收。`, 'warning'); };

/**
 * 分好的章 → 书记录与原稿。recipe＝来源与成书选项，书记录与书架条目各存一份（书架那份随账户同步，别的设备照它从聊天补正文）。
 * imageBase：续写时书内图接着旧书的号往后编。
 */
export async function assembleStory(bookId, story, { floors, pics, options, chapters, marks, title, author, withCover = false, imageBase = 0 }, host, progress = () => {}) {
  let cover = null;
  if (withCover) try { const blob = await story.cover(); if (blob) cover = { data: new Uint8Array(await blob.arrayBuffer()), type: blob.type }; }
  catch (error) { host.warn('story book cover unavailable', error); }
  const art = options.pics ? await fetchStoryPictures(storyPicsUsed(chapters), pics, { warn: host.warn, onProgress: ({ done, total }) => progress(done / total) }) : null;
  const parsed = await parseEpubBook(null, { container: storyVirtualEpub(chapters, { title, author, group: story.group, cover, pics: art?.pics }), parseXml: parseXmlDocument, parseHtml: parseHtmlDocument,
    rasterizeSvg: rasterizeSvgImage, fontPrefix: `qmf-${bookId.slice(-8)}`, imageBase, onProgress: ({ done, total }) => progress(total ? done / total : 0) });
  parsed.parser = { name: 'story', version: STORY_PARSER_VERSION };
  const file = new File([JSON.stringify({ v: 1, title, author, group: story.group === true, origin: story.origin, options, marks, floors: floors.filter(floor => floor.chars).map(({ text, chars, ...floor }) => ({ ...floor, xhtml: storyFloorParts(floor).map(part => part.xhtml).join('') })) })], `${title}.json`, { type: 'application/json' });
  const source = await sourceOf(file, 'story', importClient(host).run('sha256', { blob: file }));
  const recipe = { ...story.origin, ...options, marks };
  const built = await buildEpubBook(parsed, bookId, { title, author, source: { name: source.name, type: source.type, size: source.size, sha256: source.sha256, story: recipe } });
  return { built, source, recipe, missed: art?.missed || 0 };
}

/**
 * host: { blobStore, coread(), collections(), saveSettings(), renderModal(), requestCover(id), toast(msg, level), uid(prefix),
 *         popup(wrap, options) → Promise<boolean|结果>, warn(message, error), …（重新导入、补正文另见 qianmu-reader-reimport.js） }
 * opts: { refillBookId }：书目在、本机缺正文时补正文。
 * opts.batch: { collectionId, tags, check() }：多本导入里的一本——不预览、不提示、不重画，出错直接抛出，由排队的一方汇总；返回 true 或 'duplicate'。
 */
export async function runReaderImport(file, format, host, opts = {}) {
  const batch = opts.batch || null;
  let detected = format;
  try {
    if (!detected || detected === 'auto') detected = await detectImportFormat(file);
    if (detected === 'legacy') return false;
    if (opts.refillBookId) return await runReaderRefill(file, detected, opts.refillBookId, host);
    fabProgress(0);
    const bookId = host.uid('book');
    const sha = importClient(host).run('sha256', { blob: file });
    const knownSha = batch ? await sha : '';
    if (batch && host.coread().books.some(book => book.srcSha && book.srcSha === String(knownSha).slice(0, 16))) return 'duplicate';
    const prepared = await prepareImport(file, detected, host, bookId);
    fabProgress(null);
    if (!prepared) return false;
    if (batch) {
      const { title, author } = prepared.preview, source = await sourceOf(file, detected, sha);
      const built = await prepared.build({ title, author }, { name: source.name, type: source.type, size: source.size, sha256: source.sha256 });
      await shelveBook(bookId, built, source, host, { extra: { tags: [...batch.tags] }, batch });
      return true;
    }
    const form = await confirmImportPreview(prepared, host);
    if (!form) return true;
    // 书架上有同名的旧格式书：替换（重新导入、对位笔记与记忆）还是另存一本
    const same = findSameNameBook(host.coread().books, form.title || prepared.preview.title, form.author);
    if (same) {
      const wrap = document.createElement('div');
      wrap.textContent = `书架上已有《${same.title}》。`;
      const choice = await host.popup(wrap, { okButton: '替换', cancelButton: '取消', customButtons: [{ text: '另存', result: 2 }], wide: false, raw: true });
      if (choice === true || String(choice) === '1') return await runReaderReimport(file, same.id, host, { format: detected, form });
      if (String(choice) !== '2') return true;
    }
    const source = await sourceOf(file, detected, sha);
    const built = await prepared.build(form, { name: source.name, type: source.type, size: source.size, sha256: source.sha256 });
    if (detected === 'txt' && form.rule === 'custom') host.coread().txtRules = form.custom;
    await shelveBook(bookId, built, source, host);
    return true;
  } catch (e) {
    if (batch) throw e;
    host.warn('import book failed', e);
    host.toast(importErrorText(e, detected), 'error');
    return true;
  } finally {
    fabProgress(null);
  }
}
