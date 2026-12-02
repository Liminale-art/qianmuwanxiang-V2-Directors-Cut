// 伴读改造的收尾清理（S6，用户 2026-12-01 同意）：书架条目里留着的两样旧东西一次清掉——
//   冻结的旧笔记 meta.notes（S1 起笔记在 reader_notes，账户确认后记 notesAt）与派生的读位比例 lastScrollRatio（读位以 lastOffset 为准）。
// 结束条件：书架条目（连同删书后留下的记忆快照）里再没有这两样。每次打开伴读面板只扫一遍设置（很轻），有要清的才动。
// 清之前先导出一次伴读整包（每台设备一次）；导不出就不清，下次再试。
// 旧笔记还没换算的书：先按开书时的老办法换算（账户里已有就用账户那份，否则用本机正文换算并送上账户），
// 账户确认收到后才删；这台设备上没有这本书的正文、或账户没确认的，原样留着，等下次或别的设备。
// 不写 IndexedDB 里的书记录（新书记录里残留的 fullText:'' 无害，新写的不再带）。

/** 要不要清：书架条目或删书快照里还有 notes 数组或 lastScrollRatio。 */
export function readerCleanupDue(coread) {
  const entries = [...(Array.isArray(coread?.books) ? coread.books : []), ...(Array.isArray(coread?.retainedMemoryBooks) ? coread.retainedMemoryBooks : [])];
  return entries.some(entry => entry && typeof entry === 'object' && (Array.isArray(entry.notes) || 'lastScrollRatio' in entry));
}

/**
 * 清一遍。deps：
 *   chapterLength(bookId, chapterIndex) → 本机正文里那一章的长度（没有正文返回 null）；只在旧书只存了比例时用；
 *   migrateNotes(bookId, meta) → true 表示这本书的旧笔记已在 reader_notes 里、账户也确认了（可以删）；
 * 返回 { changed, ratios, notes, kept }：清掉的比例几处、删掉的旧笔记几本、留着的几本。
 */
export async function cleanupReaderShelf(coread, { chapterLength = async () => null, migrateNotes = async () => false } = {}) {
  const out = { changed: false, ratios: 0, notes: 0, kept: 0 };
  for (const meta of Array.isArray(coread?.books) ? coread.books : []) {
    if (!meta || typeof meta !== 'object') continue;
    if ('lastScrollRatio' in meta) {
      const ratio = Number(meta.lastScrollRatio);
      if (!Number.isFinite(meta.lastOffset) && meta.mode !== 'comic') {
        let length = null;
        if (ratio > 0) { try { length = await chapterLength(meta.id, Number(meta.lastChapterIndex) || 0); } catch (error) { console.warn('[千幕] 伴读收尾：读位没折算上', meta.id, error); } }
        meta.lastOffset = Number.isFinite(length) && length > 0 ? Math.max(0, Math.min(length, Math.round(ratio * length))) : 0;
      }
      delete meta.lastScrollRatio; out.ratios++; out.changed = true;
    }
    if (Array.isArray(meta.notes)) {
      let done = !!meta.notesAt || !meta.notes.length;
      if (!done) { try { done = await migrateNotes(meta.id, meta); } catch (error) { console.warn('[千幕] 伴读收尾：旧笔记没换算上', meta.id, error); done = false; } }
      if (done) { delete meta.notes; out.notes++; out.changed = true; } else out.kept++;
    }
  }
  for (const snap of Array.isArray(coread?.retainedMemoryBooks) ? coread.retainedMemoryBooks : []) {
    if (!snap || typeof snap !== 'object' || !('lastScrollRatio' in snap)) continue;
    if (!Number.isFinite(snap.lastOffset)) snap.lastOffset = 0;
    delete snap.lastScrollRatio; out.ratios++; out.changed = true;
  }
  return out;
}
