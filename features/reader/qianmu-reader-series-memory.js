// 同系列跨卷记忆：读后面一卷时，带上同一位书友陪读前几卷留下的记忆。只读现成的档案，不调用模型。
// 本模块只管挑哪几卷、挑哪几条、怎么写；读档案与按关键词找由调用方给。
import { detectSeries } from './qianmu-reader-series.js';

export const SERIES_MEMORY = Object.freeze({ volumes: 6, base: 4, hits: 2 });

/** 排在这本之前的几卷，近的在前。序号分不出先后的（同一卷的两份、没有卷号的分册）不算。 */
export function earlierVolumes(books, bookId, limit = SERIES_MEMORY.volumes) {
  const list = (books || []).filter((book) => book?.id), series = detectSeries(list), here = series.get(bookId);
  if (!here) return [];
  return list.map((book) => ({ book, at: series.get(book.id) }))
    .filter(({ at }) => at?.key === here.key && (at.n < here.n || (at.n === here.n && at.part < here.part)))
    .sort((a, b) => (b.at.n - a.at.n) || (b.at.part - a.at.part)).slice(0, limit)
    .map(({ book }) => ({ id: book.id, title: String(book.title || '').trim() || '未命名书籍' }));
}

const place = (slice) => Number(slice.provenance?.charTo ?? slice.provenance?.chapterTo) || 0;
const isBook = (slice) => slice.provenance?.source === 'book';

/**
 * volumes：[{ title, pool }]，近的在前；pool 是那一卷可用的记忆（阶段已顶替细的）。
 * 每次都带：各卷的阶段总结（每卷至多两条），没有阶段的卷带结尾（最近一卷两条，再往前各一条）；
 * 另按话题 search(pool, n) 找几条，聊过的也在内。返回 [{ title, slice, volume }]。
 */
export function pickSeriesMemories(volumes, search = () => []) {
  const list = (volumes || []).filter((volume) => volume?.pool?.length), picked = [];
  list.forEach(({ title, pool }, i) => {
    const book = pool.filter((slice) => isBook(slice) && String(slice.summary || '').trim()).sort((a, b) => place(a) - place(b));
    const stages = book.filter((slice) => slice.stage === true);
    const own = stages.length ? stages.slice(-2) : book.slice(i ? -1 : -2);
    const room = SERIES_MEMORY.base - picked.length;
    if (room > 0) picked.push(...own.slice(-room).map((slice) => ({ title, slice, volume: i })));
  });
  const used = new Set(picked.map((item) => item.slice));
  const from = new Map(list.flatMap(({ title, pool }, volume) => pool.map((slice) => [slice, { title, volume }])));
  const rest = [...from.keys()].filter((slice) => !used.has(slice) && String(slice.summary || '').trim());
  const hits = rest.length ? search(rest, SERIES_MEMORY.hits).slice(0, SERIES_MEMORY.hits) : [];
  // 写的时候从最早的一卷写起，卷内按先后
  return [...picked, ...hits.map((slice) => ({ ...from.get(slice), slice }))]
    .sort((a, b) => (b.volume - a.volume) || (place(a.slice) - place(b.slice)));
}

/** 写成提示词的几段；没有的那一段不出现。 */
export function seriesSections(items) {
  const write = (title, list) => (list.length ? [`【${title}】\n${list.map((item, i) => `${i + 1}. 〔《${item.title.replace(/[《》]/g, '')}》〕${item.slice.summary}`).join('\n')}`] : []);
  return [
    ...write('同系列前几卷的内容（你们一起读过·是书中情节，不是你们说过的话）', (items || []).filter((item) => isBook(item.slice))),
    ...write('读前几卷时你们聊过的（记忆·别照搬原话）', (items || []).filter((item) => !isBook(item.slice))),
  ];
}
