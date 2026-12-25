import { notePlaced } from './qianmu-reader-notes.js';

// 记忆与划线怎么写进书友的提示词：书里读到的与你们聊过的分开写、各标章节；原话还在上下文里的对谈记忆不重复带。

/** 这次回复会带上的原话：末尾连续的用户消息（待回复）之前，再往前 count 条。from 是最早那条的下标。 */
export function spokenWindow(messages, count) {
  const list = Array.isArray(messages) ? messages : [];
  let end = list.length;
  while (end > 0 && list[end - 1]?.role === 'user') end--;
  const from = Math.max(0, end - Math.max(1, Math.floor(Number(count) || 1)));
  return { from, history: list.slice(from, end), ids: new Set(list.slice(from).map((m) => m?.id).filter(Boolean).map(String)), length: list.length };
}

/**
 * 这条记忆的原话是否整段都在窗口里。只认纯对谈（阶段总结同样按首尾与消息编号判断）；
 * 用户改过的、已归档的、原话被删过或重新生成过的都算不在。
 */
export function isSpokenMemory(slice, spoken) {
  const p = slice?.provenance;
  if (!spoken || !p || p.source !== 'dialog' || p.dialogArchived || slice.edited) return false;
  if ((p.sources || []).some((source) => source !== 'dialog')) return false;
  if (p.dialogFrom == null || p.dialogTo == null) return false;
  if (Math.min(p.dialogFrom, p.dialogTo) < spoken.from || Math.max(p.dialogFrom, p.dialogTo) >= spoken.length) return false;
  return (p.dialogMessageIds || []).every((id) => spoken.ids.has(String(id)));
}

export function withoutSpoken(slices, spoken) {
  return (slices || []).filter((slice) => !isSpokenMemory(slice, spoken));
}

const chapterName = (chapters, index) => {
  const title = String(chapters?.[index]?.title || '').replace(/\s+/g, ' ').trim();
  return title ? Array.from(title).slice(0, 40).join('') : `第 ${index + 1} 章`;
};
const known = (value) => value != null && Number.isFinite(Number(value));

/** 记忆出自哪里：书中内容写章节（漫画写页），对谈写当时读到哪。查不到就不写。 */
export function memoryPlace(slice, { projection, comic = false } = {}) {
  const p = slice?.provenance || {}, chapters = projection?.chapters || [];
  if (!chapters.length) return '';
  const name = (index) => (comic ? `第 ${index + 1} 页` : chapterName(chapters, index));
  const valid = (index) => Number.isInteger(index) && index >= 0 && index < chapters.length;
  // 正文按字符位现查：改过目录后，记下的章号会过时，字符位不会。漫画的页号不变，直接用。
  const at = (offset) => projection.unitAt(Math.max(0, Number(offset) - 1));
  if (p.source === 'book') {
    const byChar = !comic && known(p.charFrom) && known(p.charTo) && p.charTo > p.charFrom;
    const from = byChar ? projection.unitAt(p.charFrom) : p.chapterFrom, to = byChar ? at(p.charTo) : (p.chapterTo ?? p.chapterFrom);
    if (!valid(from) || !valid(to)) return '';
    return from === to ? name(from) : `${name(from)} 到 ${name(to)}`;
  }
  if (p.source !== 'dialog') return '';
  const index = !comic && known(p.readTo) ? at(p.readTo) : p.readChapter;
  return valid(index) ? `读到 ${name(index)} 时` : '';
}

/** 带上的记忆写成提示词的几段；没有的那一段不出现。书按先后，对谈按时间。 */
export function memorySections(hits, place = {}) {
  const groups = { book: [], dialog: [], other: [] };
  for (const { slice } of hits || []) {
    const source = slice?.provenance?.source || (slice?.src === 'text' ? 'book' : slice?.src);
    (groups[source] || groups.other).push(slice);
  }
  const order = (list, key) => list.map((slice, i) => ({ slice, i, at: key(slice) }))
    .sort((a, b) => (a.at - b.at) || (a.i - b.i)).map((item) => item.slice);
  const write = (title, list) => (list.length ? [`【${title}】\n${list.map((slice, i) => {
    const where = memoryPlace(slice, place);
    return `${i + 1}. ${where ? `〔${where}〕` : ''}${slice.summary || ''}`;
  }).join('\n')}`] : []);
  return [
    ...write('书里读到的（前文内容的摘要·是书中情节，不是你们说过的话）', order(groups.book, (s) => Number(s.provenance?.charFrom ?? s.provenance?.chapterFrom) || 0)),
    ...write('你们以前聊过的（记忆·供你保持连贯·别照搬原话）', order(groups.dialog, (s) => Number(s.provenance?.createdAt ?? s.ts) || 0)),
    ...write('其他记忆（旧记录·书中内容、闲谈与主线正文可能混在一起）', groups.other),
  ];
}

export const NEARBY_NOTES = Object.freeze({ reach: 6000, count: 5, quote: 200, annotation: 300 });
const clip = (text, max) => {
  const chars = Array.from(String(text || '').replace(/⟦img:\d+⟧/g, '').replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
};

/**
 * 当前位置往前 reach 字以内的划线与批注，最多 count 条，写了批注的优先，其余取离得近的；按书中先后写。
 * 读位之后的一律不给，没有确定位置的也不给。返回 { text, count }，没有时 text 为空。
 */
export function nearbyNotes(notes, { projection, readTo, userName = '对方' } = {}) {
  const end = Number(readTo) || 0, start = end - NEARBY_NOTES.reach;
  const picked = (Array.isArray(notes) ? notes : [])
    .filter((note) => note?.kind === 'highlight' && notePlaced(note) && note.to <= end && note.to > start)
    .map((note) => ({ note, quote: clip(note.text, NEARBY_NOTES.quote), said: clip(note.annotation, NEARBY_NOTES.annotation) }))
    .filter((item) => item.quote || item.said)
    .sort((a, b) => (!!b.said - !!a.said) || (b.note.to - a.note.to))
    .slice(0, NEARBY_NOTES.count)
    .sort((a, b) => a.note.from - b.note.from);
  if (!picked.length) return { text: '', count: 0 };
  const rows = picked.map(({ note, quote, said }, i) => {
    const index = projection?.unitAt(note.from);
    const where = index == null ? '' : `〔${chapterName(projection.chapters, index)}〕`;
    return `${i + 1}. ${where}${quote ? `原文：${quote}` : ''}${said ? `${quote ? '\n   ' : ''}${userName}写的批注：${said}` : ''}`;
  });
  return { count: picked.length, text: `【${userName}在附近划过的句子（对方在意的地方·聊到时可以自然提起，不必逐条点评）】\n${rows.join('\n')}` };
}
