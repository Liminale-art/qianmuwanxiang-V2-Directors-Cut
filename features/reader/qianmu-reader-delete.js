// 删书的确认（用户 2026-12-23）：名下没有对话、记忆、笔记、识图、大纲的书直接删；有的只弹一次，列出会一起删掉什么，
// 有记忆（或漫画识图）时多一个「保留」勾选，默认不勾——删除就是全部删掉。读不出名下数据时照样弹窗，不当成没有。
const COMIC = 'comic::';
const size = value => (Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0);

/**
 * 这些书名下的数据。books：书架条目；store：{ listReaderChatKeys, getReaderChat, getReaderAi, getReaderNotes }；dialog：开着的伴读对话（可能还没落盘）。
 * 返回 { talks 对话句数, memories 记忆条数, notes 笔记条数, pages 识图页数, outlines 有大纲或人物, unknown 有读不出的 }。
 */
export async function readerBookTraces(books, { store, dialog = null, warn = () => {} } = {}) {
  const out = { talks: 0, memories: 0, notes: 0, pages: 0, outlines: false, unknown: false };
  const attempt = async job => { try { return await job(); } catch (error) { out.unknown = true; warn(error); return null; } };
  const keys = await attempt(() => store.listReaderChatKeys()) || [];
  for (const book of books) {
    for (const key of keys.filter(item => typeof item === 'string' && item.endsWith(`::${book.id}`))) {
      const saved = await attempt(() => store.getReaderChat(key));
      if (key.startsWith(COMIC)) { out.pages += size(saved?.pages); continue; }
      if (dialog?.loaded && dialog.bucket === key) continue;   // 开着的那段以内存里的为准，下面另数
      out.talks += size(saved?.messages) + size(saved?.assistantMessages);
      out.memories += size(saved?.slices) + size(saved?.stages);
    }
    if (dialog?.loaded && dialog.bookId === book.id) { out.talks += size(dialog.messages); out.memories += size(dialog.slices) + size(dialog.stages); }
    const notes = await attempt(() => store.getReaderNotes(book.id));
    out.notes += Math.max(size(notes?.notes), Number(book.noteCount) || 0, size(book.notes));
    const ai = await attempt(() => store.getReaderAi(book.id));
    if (size(ai?.outlines) || ai?.book || size(ai?.people?.list)) out.outlines = true;
  }
  return out;
}

/** 要不要问、问什么：{ ask, text（会一起删掉的）, keep（勾选的名字，没有可留的为空） }。 */
export function readerDeletePrompt(traces) {
  const items = [[traces.talks, `${traces.talks} 句对话`], [traces.memories, `${traces.memories} 条记忆`], [traces.notes, `${traces.notes} 条笔记`],
    [traces.pages, `${traces.pages} 页识图`], [traces.outlines, '大纲与人物']].filter(([on]) => on).map(([, text]) => text);
  const keep = [(traces.memories || traces.unknown) && '记忆', traces.pages && '识图'].filter(Boolean).join('与');
  return { ask: items.length > 0 || traces.unknown, text: items.length ? items.join(' · ') : traces.unknown ? '对话 · 记忆 · 笔记' : '', keep: keep && `保留${keep}` };
}
