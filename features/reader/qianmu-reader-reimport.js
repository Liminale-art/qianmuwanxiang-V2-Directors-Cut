// 重新导入（方案 6.2）与补正文（6.4）。宿主只注入依赖；对位在 Worker 里算（qianmu-reader-reanchor.js），这里换算并提交。
//
// 重新导入：一本书换成新文件（比如旧格式的 TXT 换成 EPUB）。认书、内容核对（24 段、不到 60% 要用户确认）→ 对位 →
// 换算划线与书签、读位、每个伴读对话桶里的记忆切片与阶段（对不上时就近取后面那个锚点，防剧透水位只会往后）→
// 预览「将对位 X 条划线、Y 个书签、Z 条记忆；对不上 N 条」→ 依次写：新的附属仓 → 旧记录拷到 `${bookId}::legacy`、新书记录
// （同一个事务）→ 笔记 → 对话桶 → 设置。任一步失败就停下，书记录没换成时旧书照常能读。阅读记录是累计数，不换算。
//
// 补正文：另一台设备上只有书目。投影签名相同（同一原件、同一解析器）就直接写进去，笔记与切片照用；不同时只能按笔记的原文
// 搜索重挂，读位与切片水位按总长比例放大、向上取整。
import { createProjection, positionAt } from './qianmu-reader-model.js';
import { normalizeNotesRecord, convertLegacyNotes, NOTES_RECORD_VERSION } from './qianmu-reader-notes.js';
import { normalizeForAlign } from './qianmu-reader-reanchor.js';
import { shelfEntryOf } from './qianmu-reader-import.js';
import { readSpansOf } from './qianmu-reader-scope.js';
import { prepareImport, confirmImportPreview, sourceOf, importErrorText, importClient, detectImportFormat } from './qianmu-reader-import-flow.js';

export const NOTE_SEARCH_RADIUS = 5000;
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const titleKey = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** 书架上与这个书名、作者（规整后）相同的旧格式文字书。作者有一边空着时只比书名。 */
export function findSameNameBook(books, title, author) {
  const t = titleKey(title), a = titleKey(author);
  if (!t) return null;
  return (Array.isArray(books) ? books : []).find(b => b && b.fmt !== 2 && b.mode !== 'comic' && titleKey(b.title) === t
    && (!a || !titleKey(b.author) || titleKey(b.author) === a)) || null;
}

/** 书记录里用到的书内图编号（旧书：正文里的 ⟦img:n⟧；新书：images 的键）。 */
export function recordImageNumbers(record) {
  const out = new Set();
  if (plain(record?.images)) for (const key of Object.keys(record.images)) if (Number.isSafeInteger(Number(key))) out.add(Number(key));
  for (const ch of Array.isArray(record?.chapters) ? record.chapters : []) for (const m of String(ch?.content || '').matchAll(/⟦img:(\d+)⟧/g)) out.add(Number(m[1]));
  return [...out].sort((x, y) => x - y);
}

/** 只比较能对得上的字：规整、去空白与插图占位。 */
const same = (a, b) => normalizeForAlign(a).text === normalizeForAlign(b).text;

/** 在新投影 [est-r, est+r] 里找 text（不计空白），返回离 est 最近的 {from, to}；找不到为 null。 */
export function searchNear(projection, text, est, radius = NOTE_SEARCH_RADIUS) {
  const needle = normalizeForAlign(text).text;
  if (!needle) return null;
  const from = Math.max(0, Math.floor(est) - radius), to = Math.min(projection.total, Math.ceil(est) + radius + String(text).length * 2);
  const win = normalizeForAlign(projection.slice(from, to));
  let best = null;
  for (let at = win.text.indexOf(needle); at >= 0; at = win.text.indexOf(needle, at + 1)) {
    const a = from + win.toOrig[at], b = from + win.toOrig[at + needle.length - 1] + 1;
    if (!best || Math.abs(a - est) < Math.abs(best.from - est)) best = { from: a, to: b };
  }
  return best;
}

const unitAt = (projection, pos) => {
  const s = projection.starts;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (s[mid] <= pos) lo = mid; else hi = mid - 1; }
  return Math.max(0, lo);
};

/**
 * 换算笔记。aligner：{map, mapEnd, before, after}（alignProjections 或比例换算）；oldProjection 可缺（补正文时本机没有旧投影）。
 * 返回 { notes, highlights, bookmarks, unmatched: [{text, ch}] }（ch 是旧章号，用来报章名）。
 */
export function reanchorNotes(notes, aligner, { oldProjection = null, newProjection }) {
  const out = [], unmatched = [];
  let highlights = 0, bookmarks = 0;
  const estimate = (from, ch) => {
    if (oldProjection && Number.isInteger(ch) && ch < oldProjection.starts.length) {
      const start = oldProjection.starts[ch];
      return (aligner.map(start) ?? aligner.before(start)) + Math.max(0, from - start);
    }
    return aligner.before(from);
  };
  for (const raw of Array.isArray(notes) ? notes : []) {
    if (!plain(raw)) continue;
    const note = { ...raw };
    delete note.candidates;
    const from = num(raw.from), to = num(raw.to);
    let at = null;
    if (raw.kind === 'bookmark') {
      bookmarks++;
      const m = from == null ? null : aligner.map(from);
      at = m != null ? m : (from != null && raw.text ? searchNear(newProjection, raw.text, estimate(from, raw.ch))?.from ?? null : null);
      if (at != null) { const ch = unitAt(newProjection, at); note.ch = ch; note.from = newProjection.starts[ch]; }
      else { note.from = null; unmatched.push({ text: raw.text, ch: raw.ch }); }
      out.push(note); continue;
    }
    if (raw.kind !== 'highlight') { out.push(note); continue; }
    highlights++;
    if (from != null && to != null && to > from) {
      const a = aligner.map(from), b = aligner.mapEnd(to);
      if (a != null && b != null && b > a && same(newProjection.slice(a, b), raw.text || '')) at = { from: a, to: b };
      else at = searchNear(newProjection, raw.text || '', estimate(from, raw.ch));
    } else if (raw.text) {
      // 旧笔记本来就没定位（「未定位」组）：只有它的候选位置能换算，按第一处候选附近找
      const first = Array.isArray(raw.candidates) ? raw.candidates.find(c => Number.isFinite(c?.from)) : null;
      if (first) at = searchNear(newProjection, raw.text, estimate(first.from, raw.ch));
    }
    if (at) { note.from = at.from; note.to = at.to; note.ch = unitAt(newProjection, at.from); }
    else { note.from = null; note.to = null; unmatched.push({ text: raw.text, ch: raw.ch }); }
    out.push(note);
  }
  return { notes: out, highlights, bookmarks, unmatched };
}

const BOOK_SOURCES = new Set(['book', 'text']);
const isBookSlice = s => BOOK_SOURCES.has(String(s?.provenance?.source || s?.src || ''));

/**
 * 换算一个对话桶的记忆切片与阶段：书中内容的 charFrom/charTo/coveredFrom/coveredTo 与所有切片的 provenance.readTo。
 * 对不上就取后面那个锚点（after），水位只往后推。桶里的 readBoundary 是读者自己的读位，对不上取前面那个（before）。
 * 返回 { record, memories, snapped: [{text, at}] }（at 是旧位置，用来报章名）。
 */
export function reanchorChatRecord(record, aligner, { newTotal = null } = {}) {
  if (!plain(record)) return { record, memories: 0, snapped: [] };
  const snapped = [];
  let memories = 0;
  const later = p => { const m = aligner.map(p); return m != null ? { v: m, snap: false } : { v: aligner.after(p), snap: true }; };
  const convertOne = s => {
    if (!plain(s)) return s;
    const next = { ...s }, prov = plain(s.provenance) ? { ...s.provenance } : null;
    let touched = false, snap = false;
    const conv = (obj, key) => {
      const p = num(obj?.[key]);
      if (p == null) return;
      const r = later(p);
      obj[key] = r.v; touched = true; snap ||= r.snap;
    };
    if (isBookSlice(s)) { conv(next, 'coveredFrom'); conv(next, 'coveredTo'); if (prov) { conv(prov, 'charFrom'); conv(prov, 'charTo'); } }
    if (prov) conv(prov, 'readTo');
    if (isBookSlice(s)) {
      if (num(next.coveredFrom) != null && num(next.coveredTo) != null && next.coveredTo < next.coveredFrom) next.coveredFrom = next.coveredTo;
      if (prov && num(prov.charFrom) != null && num(prov.charTo) != null && prov.charTo < prov.charFrom) prov.charFrom = prov.charTo;
    }
    if (prov) next.provenance = prov;
    if (touched) memories++;
    if (snap) snapped.push({ text: String(s.summary || ''), at: num(s.provenance?.charFrom ?? s.coveredFrom ?? s.provenance?.readTo) ?? 0 });
    return next;
  };
  const out = { ...record };
  if (Array.isArray(record.slices)) out.slices = record.slices.map(convertOne);
  if (Array.isArray(record.stages)) out.stages = record.stages.map(convertOne);
  if (plain(record.readBoundary) && num(record.readBoundary.readTo) != null) {
    const p = num(record.readBoundary.readTo), m = aligner.map(p);
    out.readBoundary = { ...record.readBoundary, readTo: m != null ? m : aligner.before(p), ...(newTotal != null ? { totalChars: newTotal } : {}) };
  }
  return { record: out, memories, snapped };
}

/** 补正文、解析器版本不同：本机没有旧投影，只能按总长比例放大并向上取整（保守）。 */
export function scaleAligner(oldTotal, newTotal) {
  const ratio = oldTotal > 0 ? newTotal / oldTotal : 1;
  const f = p => Math.min(newTotal, Math.ceil(Math.max(0, Number(p) || 0) * ratio));
  return { map: f, mapEnd: f, before: f, after: f };
}

/** Worker 结果（按查询顺序的数组）→ 与 alignProjections 同样的接口；没查过的位置是程序错误，直接抛。 */
export function alignerFromQueries(queries, result) {
  const index = new Map(queries.map((q, i) => [`${q.p}:${q.end ? 1 : 0}`, i]));
  const at = (p, end) => {
    const i = index.get(`${p}:${end ? 1 : 0}`);
    if (i === undefined) throw new Error(`reanchor: position ${p} was not aligned`);
    return i;
  };
  return {
    map: p => { const v = result.exact[at(p, false)]; return v < 0 ? null : v; },
    mapEnd: p => { const v = result.exact[at(p, true)]; return v < 0 ? null : v; },
    before: p => result.before[at(p, false)],
    after: p => result.after[at(p, false)],
  };
}

/** 要换算的全部位置（去重）。 */
export function reanchorQueries({ notes = [], chats = [], readPos = null, linkReadTo = null, spans = [], oldProjection }) {
  const set = new Map();
  const add = (p, end = false) => { const v = num(p); if (v == null) return; const k = `${v}:${end ? 1 : 0}`; if (!set.has(k)) set.set(k, { p: v, end }); };
  for (const s of oldProjection.starts) add(s);
  for (const n of notes) {
    if (!plain(n)) continue;
    add(n.from);
    if (n.kind === 'highlight') add(n.to, true);
    for (const c of Array.isArray(n.candidates) ? n.candidates : []) add(c?.from);
  }
  for (const { record } of chats) {
    for (const s of [...(record?.slices || []), ...(record?.stages || [])]) {
      if (!plain(s)) continue;
      if (isBookSlice(s)) { add(s.coveredFrom); add(s.coveredTo); add(s.provenance?.charFrom); add(s.provenance?.charTo); }
      add(s.provenance?.readTo);
    }
    add(record?.readBoundary?.readTo);
  }
  add(readPos); add(linkReadTo);
  for (const p of spans.flat()) add(p);
  return [...set.values()];
}

/** 读位：章号与章内偏移 → 全局位置。 */
export function metaReadPos(meta, projection) {
  const ci = Math.max(0, Math.min(Number(meta?.lastChapterIndex) || 0, Math.max(0, projection.starts.length - 1)));
  const off = Number(meta?.lastOffset) || 0;
  return positionAt(projection, ci, off);
}

/** 读到过的最远处与真正翻看过的各段换到新书：对不上的往回收，不把没看过的算成看过。 */
export function reanchorReach(reach, aligner) {
  const back = p => aligner.map(p) ?? aligner.before(p);
  return { readMax: back(reach.readMax), readSpans: reach.readSpans.map(([from, to]) => [aligner.map(from) ?? aligner.after(from), back(to)]).filter(([from, to]) => to > from) };
}

/** 新读位写回书架条目（章号、章内偏移、按字数的百分比）。reach：换算好的「读到过的最远处」，不给就作废重记。 */
function applyReadPos(meta, projection, pos, reach = null) {
  const p = Math.max(0, Math.min(projection.total, pos));
  const ch = Math.min(unitAt(projection, p), Math.max(0, projection.starts.length - 1));
  const len = projection.lengthOf(ch), off = Math.max(0, Math.min(len, p - projection.starts[ch]));
  meta.lastChapterIndex = ch; meta.lastOffset = off;
  delete meta.readMax; delete meta.readSpans; // 读到过的最远处按旧书的字算，换了文件就作废，下次读时重记
  if (reach) Object.assign(meta, reach);
  meta.progress = projection.total ? Math.round((p / projection.total) * 100) : 0;
}

function shelfPatch(meta, bookId, record, built) {
  const entry = shelfEntryOf(bookId, record, { hasCover: !!built.cover || !!meta.hasCover, imageCount: built.images.length });
  for (const key of ['chapterCount', 'charCount', 'hasCover', 'imageCount', 'fmt', 'projSig', 'srcSha', 'writing']) meta[key] = entry[key];
  meta.mode = 'text'; meta.pageCount = 0;
}

const clip = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > 30 ? `${t.slice(0, 30)}…` : t; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 预览：「将对位 X 条划线、Y 个书签、Z 条记忆；对不上 N 条」，每条对不上的给前 30 字与所在章名。 */
export function reimportReportMarkup({ highlights, bookmarks, memories, unmatched }) {
  const rows = unmatched.map(u => `<li><span>${esc(clip(u.text) || '（无文字）')}</span>${u.chapter ? `<em>${esc(u.chapter)}</em>` : ''}</li>`).join('');
  return `<div class="sd-reader-reimport"><p>将对位 ${highlights} 条划线、${bookmarks} 个书签、${memories} 条记忆；对不上 ${unmatched.length} 条</p>${rows ? `<ul class="sd-reader-reimport-miss">${rows}</ul>` : ''}</div>`;
}

const textWrap = text => { const wrap = document.createElement('div'); wrap.textContent = text; return wrap; };
const accepted = r => r === true || String(r) === '1';

/** 旧记录的读者笔记：本机那份（先向账户取一次），没有而设置里还有未换算的旧笔记时由旧投影换算。 */
async function loadNotes(bookId, meta, oldProjection, host) {
  await host.notesSync.refresh(bookId);
  const record = normalizeNotesRecord(await host.blobStore.getReaderNotes(bookId));
  if (record) return record;
  if (Array.isArray(meta.notes) && meta.notes.length && !meta.notesAt) return convertLegacyNotes(meta.notes, oldProjection);
  return null;
}

async function loadChats(bookId, host) {
  const keys = (await host.blobStore.listReaderChatKeys()).filter(k => typeof k === 'string' && k.endsWith(`::${bookId}`) && !k.startsWith('comic::'));
  const out = [];
  for (const key of keys) { const record = await host.chatSync.get(key); if (plain(record)) out.push({ key, record }); }
  return out;
}

/** 新一版书内图从哪个号之后编：不与现在这版、也不与留着的上一版撞号。 */
export async function nextImageBase(bookId, old, host) {
  const previous = await host.blobStore.getReaderDoc(`${bookId}::legacy`);
  return [...recordImageNumbers(old), ...recordImageNumbers(previous?.record), ...(Array.isArray(previous?.images) ? previous.images : [])].reduce((max, n) => Math.max(max, Number(n) || 0), 0);
}

/**
 * 重新导入。host 在导入的基础上另有：blobStore（getBook、getReaderDoc、getReaderNotes、listReaderChatKeys、writeReimportedBook）、
 * notesSync {refresh, put}、chatSync {get, put}、isOpen(bookId)、captureLink(bookId)、linkStatus(selection)、offerLink(captured, status)、
 * dropDialog(bookId)。opts: { format, form }（从同名导入转过来时已有预览结果）。
 */
export async function runReaderReimport(file, bookId, host, opts = {}) {
  let format = opts.format || '';
  try {
    const meta = host.coread().books.find(b => b.id === bookId);
    if (!meta) return true;
    if (meta.mode === 'comic') { host.toast('漫画不支持重新导入。', 'warning'); return true; }
    if (host.isOpen(bookId)) { host.toast('请先关上这本书。', 'warning'); return true; }
    const old = await host.blobStore.getBook(bookId);
    if (!Array.isArray(old?.chapters) || !old.chapters.length) { host.toast('这本书在本机没有正文，请用「补正文」。', 'warning'); return true; }
    if (!format) format = await detectImportFormat(file);
    if (format === 'legacy') { host.toast('不支持的格式。', 'warning'); return true; }
    const imageBase = await nextImageBase(bookId, old, host);
    const sha = importClient(host).run('sha256', { blob: file });
    const prepared = await prepareImport(file, format, host, bookId, { imageBase });
    if (!prepared) { host.toast('漫画不支持重新导入。', 'warning'); return true; }
    const form = opts.form || await confirmImportPreview(prepared, host, { okButton: '继续' });
    if (!form) return true;
    const source = await sourceOf(file, format, sha);
    const built = await prepared.build(form, { name: source.name, type: source.type, size: source.size, sha256: source.sha256 });
    if (!await replaceBook(bookId, { old, built, source }, host)) return true;
    host.toast(`已重新导入《${meta.title}》：${built.record.units.length} 章。`, 'success');
    return true;
  } catch (e) {
    host.warn('reimport book failed', e);
    host.toast(importErrorText(e, format), 'error');
    return true;
  }
}

/**
 * 书换成新的一版（重新导入、故事书续写共用）：对位 → 预览 → 依次写。返回换没换成。
 * opts: { okButton, quiet（全对得上就不出预览）, keepReach（读到过的最远处一起换算，不作废）,
 *   settled（账户里的笔记与读位已经是新这一版的：别的设备先换过，这里只换正文）, base（笔记与读位所在的那一版，与本机旧正文不同时给）, extra（书架条目上另改的字段） }
 */
export async function replaceBook(bookId, { old, built, source }, host, { okButton = '替换', quiet = false, keepReach = false, settled = false, base = old, extra = {} } = {}) {
  const meta = host.coread().books.find(b => b.id === bookId);
  if (!meta) return false;
  const oldImages = recordImageNumbers(old);
  const swap = () => host.blobStore.writeReimportedBook(bookId, { ...built, source }, { legacy: { v: 1, savedAt: Date.now(), record: old, images: oldImages }, expectSavedAt: old.savedAt ?? null });
  const finish = change => {
    const now = host.coread().books.find(b => b.id === bookId);
    if (now) { shelfPatch(now, bookId, built.record, built); Object.assign(now, extra); change?.(now); }
    host.saveSettings();
    if (built.cover) host.requestCover(bookId);
    host.renderModal();
  };
  const closed = () => { if (!host.isOpen(bookId)) return true; host.toast('请先关上这本书。', 'warning'); return false; };
  if (settled) { if (!closed()) return false; await swap(); finish(); return true; }
  const oldProjection = createProjection(base.chapters), newProjection = createProjection(built.record.chapters);

  // ── 要换算的东西 ──
  const notesRecord = await loadNotes(bookId, meta, oldProjection, host);
  const chats = await loadChats(bookId, host);
  const readPos = metaReadPos(meta, oldProjection);
  const captured = host.captureLink(bookId);
  let link = null;
  if (captured) {
    try { link = await host.linkStatus(captured.selection); }
    catch (error) { host.warn('reader reimport: link status unavailable', error); }
  }
  const linkReadTo = link?.linked && Number.isSafeInteger(link.confirmedReadTo) ? link.confirmedReadTo : null;
  const reach = keepReach && Number(meta.readMax) > 0 ? { readMax: Number(meta.readMax), readSpans: readSpansOf(meta) } : null;
  const queries = reanchorQueries({ notes: notesRecord?.notes || [], chats, readPos, linkReadTo, spans: reach ? [[reach.readMax], ...reach.readSpans] : [], oldProjection });
  const result = await importClient(host).run('align', { old: oldProjection.slice(0, oldProjection.total), next: newProjection.slice(0, newProjection.total), queries });
  if (result.overlap < 0.6) {
    if (!accepted(await host.popup(textWrap('内容差别较大，仍要替换吗？'), { okButton: '继续', cancelButton: '取消', wide: false, raw: true }))) return false;
  }
  const aligner = alignerFromQueries(queries, result);
  const notes = notesRecord ? reanchorNotes(notesRecord.notes, aligner, { oldProjection, newProjection }) : { notes: [], highlights: 0, bookmarks: 0, unmatched: [] };
  const convertedChats = chats.map(({ key, record }) => ({ key, ...reanchorChatRecord(record, aligner, { newTotal: newProjection.total }) }));
  const chapterAt = pos => base.chapters[unitAt(oldProjection, pos)]?.title || '';
  const unmatched = [
    ...notes.unmatched.map(u => ({ text: u.text, chapter: base.chapters[u.ch]?.title || '' })),
    ...convertedChats.flatMap(c => c.snapped.map(s => ({ text: s.text, chapter: chapterAt(s.at) }))),
  ];
  const memories = convertedChats.reduce((s, c) => s + c.memories, 0);
  if (!quiet || unmatched.length) {
    const report = document.createElement('div');
    report.innerHTML = reimportReportMarkup({ highlights: notes.highlights, bookmarks: notes.bookmarks, memories, unmatched });
    if (!accepted(await host.popup(report, { okButton, cancelButton: '取消', wide: false, raw: true }))) return false;
  }
  if (!closed()) return false;

  // ── 提交：附属仓 → 旧记录拷贝＋新书记录 → 笔记 → 对话桶 → 设置。任一步失败就停 ──
  await swap();
  if (notesRecord) await host.notesSync.put(bookId, { v: NOTES_RECORD_VERSION, notes: notes.notes, updatedAt: Date.now() });
  for (const { key, record } of convertedChats) await host.chatSync.put(key, record);
  host.dropDialog(bookId);
  finish(now => {
    applyReadPos(now, newProjection, aligner.map(readPos) ?? aligner.before(readPos), reach && reanchorReach(reach, aligner));
    if (notesRecord) now.noteCount = notes.notes.length;
  });
  // 忆幕：用换算后的读位问一次要不要更新关联（关联里记的旧水位也换到新坐标、取后面的锚点）
  if (captured && link?.linked) {
    const readTo = aligner.map(readPos) ?? aligner.before(readPos);
    const status = { ...link, ...(linkReadTo != null ? { confirmedReadTo: aligner.map(linkReadTo) ?? aligner.after(linkReadTo) } : {}) };
    void host.offerLink({ ...captured, confirmedReadTo: Math.max(0, Math.min(newProjection.total, readTo)) }, status);
  }
  return true;
}

/**
 * 补正文（书目在、本机缺正文，书架条目是新格式）。投影签名相同 → 直接写；不同 → 笔记按原文搜索重挂，
 * 读位与切片水位按总长比例放大、向上取整。返回 true（已处理）或 false（漫画，交回旧解析）。
 */
export async function runReaderRefill(file, format, bookId, host) {
  const meta = host.coread().books.find(b => b.id === bookId);
  if (!meta) return true;
  const sha = importClient(host).run('sha256', { blob: file });
  const prepared = await prepareImport(file, format, host, bookId);
  if (!prepared) return false;
  const source = await sourceOf(file, format, sha);
  const built = await prepared.build({ title: meta.title, author: meta.author }, { name: source.name, type: source.type, size: source.size, sha256: source.sha256 });
  return refillBook(bookId, { built, source }, host);
}

/** 解析好的正文写回只有书目的那本书，写完打开（从文件补、从聊天补共用）。extra：书架条目上另改的字段。 */
export async function refillBook(bookId, { built, source }, host, { extra = {} } = {}) {
  const meta = host.coread().books.find(b => b.id === bookId);
  if (!meta) return true;
  const record = { ...built.record, meta: { ...built.record.meta, title: meta.title, author: meta.author || '' } };
  const identical = !!meta.projSig && record.sig === meta.projSig;
  const newProjection = createProjection(record.chapters);
  let notes = null, chats = [];
  const oldTotal = Number(meta.charCount) || 0;
  const aligner = scaleAligner(oldTotal, newProjection.total);
  if (!identical) {
    await host.notesSync.refresh(bookId);
    const current = normalizeNotesRecord(await host.blobStore.getReaderNotes(bookId));
    if (current) notes = reanchorNotes(current.notes, aligner, { newProjection });
    chats = (await loadChats(bookId, host)).map(({ key, record: rec }) => ({ key, ...reanchorChatRecord(rec, aligner, { newTotal: newProjection.total }) }));
  }
  await host.blobStore.writeImportedBook(bookId, { ...built, record, source });
  if (notes) await host.notesSync.put(bookId, { v: NOTES_RECORD_VERSION, notes: notes.notes, updatedAt: Date.now() });
  for (const { key, record: rec } of chats) await host.chatSync.put(key, rec);
  if (chats.length) host.dropDialog(bookId);
  const now = host.coread().books.find(b => b.id === bookId);
  if (now) {
    const ch = Math.min(Number(now.lastChapterIndex) || 0, Math.max(0, newProjection.starts.length - 1));
    const off = Number.isFinite(now.lastOffset) ? now.lastOffset : 0;
    shelfPatch(now, bookId, record, built);
    Object.assign(now, extra);
    if (!identical) applyReadPos(now, newProjection, Math.min(newProjection.starts[ch] + newProjection.lengthOf(ch), newProjection.starts[ch] + Math.ceil(off * (oldTotal > 0 ? newProjection.total / oldTotal : 1))));
    else now.lastChapterIndex = ch;
    if (notes) now.noteCount = notes.notes.length;
  }
  host.saveSettings();
  if (built.cover) host.requestCover(bookId);
  host.toast(identical ? `已补全《${meta.title}》正文：${record.units.length} 章。` : `已补全《${meta.title}》正文：${record.units.length} 章。和原来的版本不完全相同，划线与读位已按原文重挂，请核对。`, identical ? 'success' : 'warning');
  host.openBook(bookId);
  return true;
}
