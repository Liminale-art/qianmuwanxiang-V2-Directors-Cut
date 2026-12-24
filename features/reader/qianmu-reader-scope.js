// 伴读·书友知道多少（按书选：只到读过的地方／整本书），以及「读到过的最远处」怎么算。
// 纯逻辑与页面片段：不读设置、不碰存储；坐标都是全书字符位（qianmu-reader-model.js 的投影）。
import { queryTerms, searchPassages } from './qianmu-reader-ai.js';

export const COREAD_KNOWS = Object.freeze([['read', '只到读过的地方'], ['all', '整本书']]);

const SPAN_MAX = 60;

/**
 * 停稳一次记一次：meta.readMax＝读到过的最远处（只增不减，跳着看也算），meta.readSpans＝真正翻看过的各段 [[from, to]…]，相邻的并成一段。
 * 边读边总结只整理 readSpans 里的内容；跳过没看的那些由用户手动补。slack 约一屏，翻得快、中间漏记一屏仍算连着。
 */
export function trackReading(meta, from, to, slack = 1500) {
  if (!meta || !Number.isFinite(from) || !Number.isFinite(to) || to < from) return;
  meta.readMax = Math.max(Number(meta.readMax) || 0, to);
  if (to === from) return;
  const merged = [];
  for (const [f, t] of [...readSpansOf(meta), [from, to]].sort((x, y) => x[0] - y[0])) {
    const last = merged.at(-1);
    if (last && f <= last[1] + slack) last[1] = Math.max(last[1], t); else merged.push([f, t]);
  }
  while (merged.length > SPAN_MAX) merged.splice(merged.reduce((least, r, i) => (r[1] - r[0] < merged[least][1] - merged[least][0] ? i : least), 0), 1);
  meta.readSpans = merged;
}

export function readSpansOf(meta) {
  return (Array.isArray(meta?.readSpans) ? meta.readSpans : [])
    .filter((r) => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0]).map((r) => [r[0], r[1]]);
}

/** 书友知道整本书（漫画没有这一项：没识图的页谁也不知道）。 */
export const knowsWholeBook = (meta) => meta?.knows === 'all' && meta.mode !== 'comic';

/** 手动总结「第几章到第几章」（1 起，含两端，写反了自动对调）换成字符区间；末章正读到一半时止于读到的地方。 */
export function chapterRange(projection, first, last, readTo = 0) {
  const count = projection?.starts?.length || 0;
  if (!count) return null;
  const at = (n) => Math.max(1, Math.min(count, Math.floor(Number(n) || 1))) - 1;
  const [a, b] = [at(first), at(last)].sort((x, y) => x - y);
  const from = projection.starts[a], start = projection.starts[b], end = start + projection.lengthOf(b);
  return [from, readTo > start && readTo < end ? readTo : end];
}

/** 手动总结默认填的章号（1 起）：第一处没总结的章，到读到的那一章。gaps 为没总结的区间。 */
export function defaultChapterRange(projection, gaps, readTo) {
  const last = (projection.unitAt(Math.max(0, readTo - 1)) ?? 0) + 1;
  return [gaps.length ? Math.min(last, (projection.unitAt(gaps[0].from) ?? 0) + 1) : last, last];
}

/** 区间 ranges（{from,to}）落在 spans（[[from,to]…]）里的部分；短于 min 字的零碎丢掉。 */
export function clipRanges(ranges, spans, min = 1) {
  return ranges.flatMap((r) => spans.map(([from, to]) => ({ from: Math.max(r.from, from), to: Math.min(r.to, to) })))
    .filter((r) => r.to - r.from >= min).sort((x, y) => x.from - y.from);
}

/**
 * 「整本书」时额外带的内容：目录，加上全书里与眼下话题最相关的几段原文（按书中先后，标明章名与是否读到）。
 * exclude 是已经整段带上的那一截。什么都没有时 text 为空。
 */
export function wholeBookContext({ projection, chapters, query, readTo = 0, exclude = null, tocMax = 2000 }) {
  const total = projection?.total || 0;
  if (!total) return { text: '', passages: [] };
  const text = projection.slice(0, total);
  const passages = searchPassages(text, queryTerms(query), { n: 5, exclude }).sort((a, b) => a.from - b.from);
  const name = (ch) => `第 ${ch + 1} 章${chapters?.[ch]?.title ? ` ${String(chapters[ch].title).trim().slice(0, 60)}` : ''}`;
  const toc = (chapters || []).map((_, ch) => name(ch)).join('\n');
  const parts = [];
  if (toc && chapters.length > 1 && toc.length <= tocMax) parts.push(`【全书目录】\n${toc}`);
  if (passages.length) {
    parts.push(`【书中相关原文】\n${passages.map((p) => `〔${name(projection.unitAt(p.from) ?? 0)}${p.to > readTo ? '·还没读到' : ''}〕${text.slice(p.from, p.to).trim()}`).join('\n\n')}`);
  }
  return { text: parts.join('\n\n'), passages };
}

/** 书友提示词里的【视野边界】一段。 */
export function companionScopeRule(knowsAll, userName) {
  const manner = '不做生硬总结，不端姿态，无须每句都用反问收尾。有感想便直说，观点自然落定即可，不必刻意留话头。';
  return knowsAll
    ? `【视野边界】这本书你已通读，${userName}正读到「当前读到的段落」。可以联系全书讲解、答疑、梳理脉络；${userName}还没读到的关键转折，对方没问就不主动说破。书里没有的内容不编造。${manner}`
    : `【视野边界】认知严格限定于「当前读到的段落」，不得预知、提及或暗示后续剧情。${manner}`;
}

/** 幕伴小助手提示词里的同一条规则。 */
export function assistantScopeRule(knowsAll) {
  return knowsAll
    ? '可以依据全书内容作答；引用读者还没读到的部分时先说明，不虚构书中没有的事实。'
    : '严格止于当前已读范围。不得透露、暗示或利用后文信息；若问题必须依赖未读内容，直接说明需要继续阅读。';
}

/** 伴读设定里的一行。漫画没有这一项：没识图的页谁也不知道。 */
export function renderKnowsRow(knowsAll) {
  return `<label class="sd-reader-setup-compact sd-reader-knows-row"><span>书友知道多少</span><select class="sd-reader-minput sd-reader-knows">${COREAD_KNOWS.map(([value, label]) => `<option value="${value}"${(value === 'all') === !!knowsAll ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`;
}
