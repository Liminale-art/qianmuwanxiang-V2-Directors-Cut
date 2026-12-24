// 多本导入：一张小面板（本数、总大小、合集、标签）→ 一本一本排队导入。同一时刻只解析一本，内存里不会同时摊开几本书；
// 单本失败、重复都不打断后面的，结束时汇总一次。解析与写库由宿主注入的 importOne 做，这里只管排队与面板。
import { isStaleModule } from './qianmu-reader-import-flow.js';
import { bookEditMarkup, bindBookEdit, readBookEdit } from './qianmu-reader-bookedit-view.js';

export const IMPORT_BATCH_LIMIT = 100;
const SUPPORTED = /\.(txt|text|epub|mobi|azw3?|prc|kf8|fb2|fb2\.zip|docx|html?|xhtml|md|markdown|pdf|cbz|zip)$/i;
const NAMES_SHOWN = 3;

export const batchSizeText = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** 按文件名里的数字顺序排（第 2 卷在第 10 卷前）；认不出的格式、同名同大小的重复、超出上限的分别记数。 */
export function planImportBatch(files, limit = IMPORT_BATCH_LIMIT) {
  const seen = new Set(), usable = [];
  let unsupported = 0;
  for (const file of files || []) {
    if (!file) continue;
    if (!SUPPORTED.test(String(file.name || ''))) { unsupported++; continue; }
    const key = `${file.name}\n${file.size}\n${file.lastModified || 0}`;
    if (seen.has(key)) continue;
    seen.add(key); usable.push(file);
  }
  usable.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh', { numeric: true }));
  const picked = usable.slice(0, limit);
  return { files: picked, bytes: picked.reduce((sum, file) => sum + (Number(file.size) || 0), 0), unsupported, over: usable.length - picked.length };
}

/** 面板：model 同书籍信息面板的合集与标签两项；tools: { esc, color, icons } */
export function importBatchMarkup(plan, model, tools) {
  const notes = [];
  if (plan.over) notes.push(`超出 ${IMPORT_BATCH_LIMIT} 本的 ${plan.over} 本不导入`);
  if (plan.unsupported) notes.push(`${plan.unsupported} 个文件格式不支持`);
  const holder = document.createElement('div');
  holder.innerHTML = bookEditMarkup({ id: '', title: '', author: '', hasCover: false, stat: '', tags: [], allTags: model.allTags, collections: model.collections, collectionId: model.collectionId, accept: '' }, { ...tools, placeholder: () => '' });
  holder.querySelector('.sd-reader-bookedit-top')?.remove();
  return `<div class="sd-reader-batchin-head"><strong>${plan.files.length} 本</strong><span>${tools.esc(batchSizeText(plan.bytes))}</span></div>
    ${notes.length ? `<div class="sd-reader-batchin-note">${tools.esc(notes.join(' · '))}</div>` : ''}${holder.innerHTML}`;
}

/** 弹出面板；确认返回 { collectionId, tags }，取消返回 null。 */
export async function confirmImportBatch(plan, model, tools, popup) {
  const wrap = document.createElement('div');
  wrap.className = 'sd-reader-bookedit-form sd-reader-batchin';
  wrap.innerHTML = importBatchMarkup(plan, model, tools);
  bindBookEdit(wrap, tools);
  if (!await popup(wrap, { wide: false })) return null;
  const { collectionId, tags } = readBookEdit(wrap);
  return { collectionId, tags: tags || [] };
}

/**
 * 排队：state = { total, at, name, stopped }，由宿主画成书架上方那一条；onStep 每换一本调一次。
 * importOne(file) → 'done' | 'duplicate'，抛错算失败。isCurrent() 变假（换账户、关扩展）就不再开始下一本。
 */
export async function runImportBatch(files, state, { importOne, onStep = () => {}, isCurrent = () => true, warn = () => {}, pause = () => new Promise(resolve => setTimeout(resolve, 0)) }) {
  const result = { done: 0, duplicate: 0, failed: [], left: 0 };
  state.total = files.length;
  for (let i = 0; i < files.length; i++) {
    if (state.stopped || !isCurrent()) { result.left = files.length - i; break; }
    state.at = i; state.name = String(files[i].name || '');
    onStep(state);
    await pause();   // 让进度先画出来，也给点按留空
    try { if (await importOne(files[i]) === 'duplicate') result.duplicate++; else result.done++; }
    catch (error) { warn('batch import item failed', error); result.failed.push({ name: state.name, error }); }
  }
  return result;
}

export function importBatchSummary(result) {
  const parts = [`已导入 ${result.done} 本`];
  if (result.duplicate) parts.push(`${result.duplicate} 本已在书架上`);
  if (result.left) parts.push(`${result.left} 本未导入`);
  if (result.failed.length) {
    const names = result.failed.slice(0, NAMES_SHOWN).map(item => `《${item.name}》`).join('');
    parts.push(`${result.failed.length} 本失败：${names}${result.failed.length > NAMES_SHOWN ? '等' : ''}`);
  }
  const reload = result.failed.some(item => isStaleModule(item.error)) ? '解析组件没有载入，请刷新页面后再导入。' : '';
  return { text: `${parts.join('，')}。${reload}`, level: result.failed.length ? 'warning' : result.done ? 'success' : 'info' };
}
