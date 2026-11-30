// 幕伴小助手的「AI 补缺」（R5）：章节大纲、理大纲、人物卡、按情节问。纯函数，不碰 DOM、不调模型、不读设置。
//
// 读位硬截止：凡是要交给模型或拿出来显示的东西，都先按读位（全局字符位 readTo）截过——
//   · 正文只取 [0, readTo) 里的字（chapterSpan、splitSpan、passage 检索都夹在读位之内）；
//   · 存下的大纲、人物卡都记着它依据的正文读到哪（to／at），读位往回退时比读位靠后的那份不显示、不带入；
//   · 记忆切片再查一次它形成时的读位水位（sliceWithin），没有水位的一律不用。
// 提示词里也写了「不写后文」，但那只是第二道；第一道是这里不把后文交出去。
//
// 一本书一条记录，存在 reader_docs 的 `${bookId}::ai`：
//   { v: 1, outlines: { [章号]: {sig, from, to, points[], at} }, book: {to, sig, sections[{title, points[]}], at} | null,
//     people: { scannedTo, list: [{id, name, first, snaps: [{at, aliases[], identity, relations[{name, relation}]}]}] }, updatedAt }
// sig 是那一章全文的指纹：章的文字变了（重新分章、重新导入）那一章的大纲就作废。

export const AI_RECORD_VERSION = 1;
export const AI_BATCH_CHARS = 40000;      // 一次请求最多带多少字正文；多了按句子拆成几次，不截掉
const MAX_POINTS = 80, MAX_PEOPLE = 500, MAX_SNAPS = 16, MAX_ALIASES = 12, MAX_RELATIONS = 20, MAX_SECTIONS = 60;
const SENTENCE_END = /[。！？…!?\n」』”）)]/;

const int = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : fallback);
const str = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
// 旧书正文里的图片占位符不是字，交给模型前去掉
export const cleanText = text => String(text || '').replace(/⟦img:\d+⟧/g, '');

/** 文字指纹：长度＋FNV-1a。只用来判断「这一章的字变没变」。 */
export function hashText(text) {
  const s = String(text || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${s.length}:${h.toString(36)}`;
}

export const chapterSig = (projection, ch) => hashText(projection.slice(projection.starts[ch], projection.starts[ch] + projection.lengthOf(ch)));
export const clampReadTo = (projection, readTo) => Math.max(0, Math.min(projection?.total || 0, int(readTo)));

/* ---------- 记录 ---------- */

export function emptyAiRecord() {
  return { v: AI_RECORD_VERSION, outlines: {}, book: null, people: { scannedTo: 0, list: [] }, updatedAt: 0 };
}

const cleanPoints = list => (Array.isArray(list) ? list : []).map(p => str(p, 600)).filter(Boolean).slice(0, MAX_POINTS);
const cleanRelations = list => (Array.isArray(list) ? list : []).filter(isRecord)
  .map(r => ({ name: str(r.name, 40), relation: str(r.relation ?? r.rel, 120) })).filter(r => r.name && r.relation).slice(0, MAX_RELATIONS);
const cleanAliases = (list, name = '') => [...new Set((Array.isArray(list) ? list : []).map(a => str(a, 40)).filter(a => a && a !== name))].slice(0, MAX_ALIASES);

/** 读进来的记录（本机或备份包，都不可信）：只留认得的字段，数字取整、字符串限长。 */
export function normalizeAiRecord(raw) {
  const out = emptyAiRecord();
  if (!isRecord(raw)) return out;
  if (isRecord(raw.outlines)) {
    for (const [key, o] of Object.entries(raw.outlines)) {
      if (!/^\d{1,6}$/.test(key) || !isRecord(o) || typeof o.sig !== 'string') continue;
      const points = cleanPoints(o.points);
      if (points.length) out.outlines[key] = { sig: o.sig.slice(0, 40), from: int(o.from), to: int(o.to), points, at: int(o.at) };
    }
  }
  if (isRecord(raw.book) && Array.isArray(raw.book.sections)) {
    const sections = raw.book.sections.filter(isRecord).map(s => ({ title: str(s.title, 120), points: cleanPoints(s.points) }))
      .filter(s => s.title || s.points.length).slice(0, MAX_SECTIONS);
    if (sections.length) out.book = { to: int(raw.book.to), sig: str(raw.book.sig, 40), sections, at: int(raw.book.at) };
  }
  if (isRecord(raw.people)) {
    out.people.scannedTo = int(raw.people.scannedTo);
    const seen = new Set();
    for (const p of Array.isArray(raw.people.list) ? raw.people.list : []) {
      if (!isRecord(p)) continue;
      const id = str(p.id, 40), name = str(p.name, 40);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      const snaps = (Array.isArray(p.snaps) ? p.snaps : []).filter(isRecord)
        .map(s => ({ at: int(s.at), aliases: cleanAliases(s.aliases, name), identity: str(s.identity, 400), relations: cleanRelations(s.relations) }))
        .sort((a, b) => a.at - b.at);
      out.people.list.push({ id, name, first: int(p.first), snaps: trimSnaps(snaps) });
      if (out.people.list.length >= MAX_PEOPLE) break;
    }
  }
  out.updatedAt = int(raw.updatedAt);
  return out;
}

// 留第一份和最近的几份：读位退回很早时还有最早那份可看，再早就只显示名字
const trimSnaps = snaps => (snaps.length > MAX_SNAPS ? [snaps[0], ...snaps.slice(-(MAX_SNAPS - 1))] : snaps);

/* ---------- 正文区间 ---------- */

/** 第 ch 章已读的那一段 {from, to, end}；这一章还没读到（或是空章）时为 null。 */
export function chapterSpan(projection, ch, readTo) {
  const count = projection?.starts?.length || 0;
  if (!Number.isInteger(ch) || ch < 0 || ch >= count) return null;
  const from = projection.starts[ch], end = from + projection.lengthOf(ch), cut = clampReadTo(projection, readTo);
  if (end <= from || from >= cut) return null;
  return { from, to: Math.min(end, cut), end };
}

/** 读到哪一章为止（最后一个有已读文字的章号）；什么都没读时为 -1。 */
export function lastReadChapter(projection, readTo) {
  const cut = clampReadTo(projection, readTo);
  if (!cut) return -1;
  return projection.unitAt(cut - 1) ?? -1;
}

/** [from, to) 按句子拆成每段不超过 cap 字的几段（整段不丢）；夹在 [0, total) 里。 */
export function splitSpan(projection, from, to, cap = AI_BATCH_CHARS) {
  const a = clampReadTo(projection, from), b = clampReadTo(projection, to), size = Math.max(200, int(cap, AI_BATCH_CHARS));
  const out = [];
  let start = a;
  while (start < b) {
    let end = Math.min(b, start + size);
    if (end < b) {
      // 在这段最后 1/5 里找句末，找不到就硬切（不丢字）
      const look = projection.slice(Math.max(start, end - Math.floor(size / 5)), end);
      let k = -1;
      for (let i = look.length - 1; i >= 0; i--) if (SENTENCE_END.test(look[i])) { k = i; break; }
      if (k >= 0) end = end - look.length + k + 1;
    }
    out.push({ from: start, to: end });
    start = end;
  }
  return out;
}

/* ---------- 章节大纲 ---------- */

/**
 * 第 ch 章的大纲此刻能不能看：
 *   none   没有或已作废（章的文字变了）；hidden 存着的那份依据了读位之后的字（往回翻了），不显示；
 *   stale  能看，但这一章后来又读了一些，大纲还停在原来的地方；ok 能看。
 */
export function outlineState(record, projection, ch, readTo, sig = null) {
  const span = chapterSpan(projection, ch, readTo);
  if (!span) return { status: 'unread', points: [] };
  const o = record?.outlines?.[ch];
  if (!o || o.sig !== (sig ?? chapterSig(projection, ch))) return { status: 'none', points: [], span };
  if (o.to > span.to) return { status: 'hidden', points: [], span };
  return { status: o.to < span.to ? 'stale' : 'ok', points: o.points, span, to: o.to };
}

const pointCount = chars => Math.max(3, Math.min(12, Math.round(chars / 1500)));
const bookLine = meta => `《${str(meta?.title, 80) || '未命名'}》${meta?.author ? `，${str(meta.author, 60)}` : ''}`;

export function outlinePrompt(meta, title, text, { part = 1, parts = 1 } = {}) {
  const body = cleanText(text);
  return {
    system: `你在为一本书写章节大纲。只依据给出的正文，按情节先后列出要点：发生了什么、谁做了什么、有什么转折。不评论，不推测，不写这段正文之后的事。每条一行，以「- 」开头，不超过 ${pointCount(body.length)} 条，每条不超过 40 字。只输出要点。`,
    user: `${bookLine(meta)}\n【${str(title, 120) || '本章'}${parts > 1 ? `（第 ${part}/${parts} 段）` : ''}】\n${body}`,
  };
}

// 多章合在一次请求里：每章一个编号，回答按编号分开
export function outlineBatchPrompt(meta, items) {
  return {
    system: `你在为一本书写章节大纲。下面有几章正文，每章开头是「【章 编号：章名】」。逐章列出情节要点：发生了什么、谁做了什么、有什么转折。只依据给出的正文，不评论，不推测，不写正文之后的事。每章先写一行「### 编号」，下面每条一行，以「- 」开头，每条不超过 40 字。只输出这些。`,
    user: `${bookLine(meta)}\n${items.map(item => `【章 ${item.ch + 1}：${str(item.title, 120) || '无题'}】\n${cleanText(item.text)}`).join('\n\n')}`,
  };
}

const stripFence = text => String(text || '').replace(/^\s*```[a-z]*\s*$/gim, '').trim();
const BULLET = /^\s*(?:[-*•·]|\d{1,3}[.、)）]|[（(]\d{1,3}[)）])\s*(.+?)\s*$/;

/** 模型写的要点：认「- 」「1.」「（1）」开头的行；一行都不像要点时，取每个非空行。 */
export function parseOutline(text) {
  const lines = stripFence(text).split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^#{1,6}\s/.test(l));
  const bullets = lines.map(l => BULLET.exec(l)?.[1]).filter(Boolean);
  return cleanPoints(bullets.length ? bullets : lines);
}

/** 多章一次的回答 → { [章号]: points[] }；只收请求里有的章号。 */
export function parseOutlineBatch(text, chapters) {
  const want = new Set(chapters), out = {};
  let cur = null, buf = [];
  const flush = () => { if (cur != null && want.has(cur)) { const points = parseOutline(buf.join('\n')); if (points.length) out[cur] = points; } buf = []; };
  for (const line of stripFence(text).split(/\r?\n/)) {
    const head = /^\s*#{1,4}\s*(?:章\s*)?(\d{1,6})\b/.exec(line) || /^\s*【章\s*(\d{1,6})[^】]*】\s*$/.exec(line);
    if (head) { flush(); cur = Number(head[1]) - 1; continue; }
    buf.push(line);
  }
  flush();
  return out;
}

/* ---------- 理大纲（全书） ---------- */

/** 读到的各章：[{ch, title, span, state}]；理大纲先要每一章都有一份截到读位的大纲。 */
export function readChapters(record, projection, chapters, readTo) {
  const last = lastReadChapter(projection, readTo), out = [];
  for (let ch = 0; ch <= last; ch++) {
    const state = outlineState(record, projection, ch, readTo);
    if (state.status === 'unread') continue;
    out.push({ ch, title: String(chapters?.[ch]?.title || ''), span: state.span, state });
  }
  return out;
}

/** 各章大纲的指纹：读进了新的一章、哪章的大纲重写了，全书大纲就要重理。 */
export function bookSig(items) {
  return hashText(items.map(item => `${item.ch}:${item.state.points.length ? item.state.to : '-'}:${item.state.points.join('|')}`).join('\n'));
}

export function bookOutlinePrompt(meta, items) {
  return {
    system: `你在整理一本书的大纲，范围只到读者读到的地方。下面是按章的要点。把它们按情节分成几个部分：每部分一行「## 部分名（第 a–b 章）」，下面 3 到 8 条，每条一行、以「- 」开头，写主线进展、人物关系的变化和关键转折。只依据给出的要点，不推测后文，不评论。只输出大纲。`,
    user: `${bookLine(meta)}\n${items.map(item => `【第 ${item.ch + 1} 章 ${str(item.title, 120)}】\n${item.state.points.map(p => `- ${p}`).join('\n')}`).join('\n\n')}`,
  };
}

/** 「## 标题」分部分，部分下的要点；标题之前的要点归进一个没有标题的部分。 */
export function parseBookOutline(text) {
  const sections = [];
  let cur = null;
  for (const raw of stripFence(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = /^#{1,4}\s*(.+?)\s*#*$/.exec(line);
    if (head) { cur = { title: str(head[1], 120), points: [] }; sections.push(cur); continue; }
    if (!cur) { cur = { title: '', points: [] }; sections.push(cur); }
    const point = BULLET.exec(line)?.[1] || line;
    cur.points.push(str(point, 600));
  }
  return sections.filter(s => s.title || s.points.length).slice(0, MAX_SECTIONS).map(s => ({ ...s, points: s.points.slice(0, MAX_POINTS) }));
}

/** 按字数把各章分成几组（每组的要点合起来不超过 cap 字），一组理一次；整份不丢。 */
export function groupForBook(items, cap = AI_BATCH_CHARS) {
  const groups = [];
  let cur = [], size = 0;
  for (const item of items) {
    const n = item.state.points.join('').length + 40;
    if (cur.length && size + n > cap) { groups.push(cur); cur = []; size = 0; }
    cur.push(item); size += n;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/**
 * 全书大纲此刻（items 是 readChapters 的结果）：none 没有；hidden 依据了读位之后的字（往回翻了），不显示；
 * stale 能看，但读进了新的一章、某章大纲重写了或某章后来又读了一些；ok。
 */
export function bookState(record, items, readTo) {
  const b = record?.book;
  if (!b) return { status: 'none', sections: [] };
  if (b.to > readTo) return { status: 'hidden', sections: [] };
  const fresh = b.sig === bookSig(items) && items.every(item => item.state.status === 'ok');
  return { status: fresh ? 'ok' : 'stale', sections: b.sections };
}

/* ---------- 人物卡 ---------- */

const normName = s => String(s || '').toLowerCase().replace(/[\s·•・．.]/g, '');

/** 此人此刻（读位 readTo）能看的样子：没出场为 null；出场了但最早那份资料也比读位靠后时只有名字。 */
export function visiblePerson(person, readTo) {
  if (!person || !(person.first < readTo)) return null;
  let snap = null;
  for (const s of person.snaps || []) if (s.at <= readTo) snap = s;
  return { id: person.id, name: person.name, aliases: snap?.aliases || [], identity: snap?.identity || '', relations: snap?.relations || [] };
}

export const visiblePeople = (record, readTo) => (record?.people?.list || []).map(p => visiblePerson(p, readTo)).filter(Boolean);

export function peoplePrompt(meta, known, text) {
  const list = known.map(p => `- ${p.name}${p.aliases.length ? `（${p.aliases.join('、')}）` : ''}${p.identity ? `：${p.identity}` : ''}`).join('\n');
  return {
    system: '你在为一本书整理人物卡。只依据给出的这段正文，找出这段里出场或被提到的人物，写到这段末尾为止读者知道的信息，不推测后文。已知人物用已知的称呼作 name，信息有变化时写变化后的样子；不在这段里的人物不要写。用 JSON 数组输出，每项：{"name":"最常用的称呼","aliases":["别名、称号、昵称"],"identity":"身份与处境，一两句","relations":[{"name":"另一人物的称呼","relation":"与之的关系"}]}。只输出 JSON。',
    user: `${bookLine(meta)}\n${list ? `【已知人物】\n${list}\n` : ''}【正文】\n${cleanText(text)}`,
  };
}

/** 模型回的人物 JSON（可能带代码围栏、前后说明）；认不出时抛错，不当成「没有人物」。 */
export function parsePeople(text) {
  const s = stripFence(text), a = s.indexOf('['), b = s.lastIndexOf(']');
  if (a < 0 || b <= a) throw new Error('人物卡格式无法识别');
  let data;
  const body = s.slice(a, b + 1);
  try { data = JSON.parse(body); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    data = JSON.parse(body.replace(/,\s*([\]}])/g, '$1'));   // 末尾多一个逗号是常见的笔误；仍不对就照样抛出
  }
  if (!Array.isArray(data)) throw new Error('人物卡格式无法识别');
  return data.filter(isRecord).map(p => {
    const name = str(p.name, 40);
    return { name, aliases: cleanAliases(p.aliases, name), identity: str(p.identity, 400), relations: cleanRelations(p.relations) };
  }).filter(p => p.name);
}

const findPerson = (list, names) => {
  const keys = new Set(names.map(normName).filter(Boolean));
  return list.find(p => [p.name, ...p.snaps.flatMap(s => s.aliases)].some(n => keys.has(normName(n)))) || null;
};
const sameSnap = (a, b) => !!a && !!b && a.identity === b.identity && JSON.stringify(a.aliases) === JSON.stringify(b.aliases) && JSON.stringify(a.relations) === JSON.stringify(b.relations);

/**
 * 一段正文 [from, to)（text 是这段的字）抽出的人物 → 改动 [{id, name, isNew, first?, snap}]。
 * 名字（或别名）在这段字里找不到的不收；别名只留这段里出现过的或早已知道的；关系只留对方是这段里出现的或已知的人物。
 */
export function planPeople(list, found, { from, to, text }, makeId) {
  const changes = [], body = String(text || '');
  const knownNames = new Set(list.flatMap(p => [p.name, ...p.snaps.flatMap(s => s.aliases)]).map(normName));
  for (const f of found) {
    const hit = findPerson(list, [f.name, ...f.aliases]) || changes.find(c => c.isNew && [c.name, ...c.snap.aliases].some(n => [f.name, ...f.aliases].map(normName).includes(normName(n))));
    const names = [f.name, ...f.aliases];
    const positions = names.map(n => body.indexOf(n)).filter(i => i >= 0);
    if (!positions.length) continue;
    const before = hit?.snaps ? hit.snaps[hit.snaps.length - 1] : hit?.snap;
    const oldAliases = before?.aliases || [];
    const name = hit?.name || f.name;
    const aliases = cleanAliases([...oldAliases, ...[f.name, ...f.aliases].filter(a => body.includes(a) || knownNames.has(normName(a)))], name);
    const relations = f.relations.filter(r => body.includes(r.name) || knownNames.has(normName(r.name)));
    const snap = { at: to, aliases, identity: f.identity || before?.identity || '', relations: relations.length ? relations : (before?.relations || []) };
    if (hit && !hit.isNew && sameSnap(before, snap)) continue;
    if (hit?.isNew) { Object.assign(hit, { snap }); continue; }   // 同一段里重复列了同一人
    if (hit) changes.push({ id: hit.id, name, isNew: false, snap });
    else changes.push({ id: makeId(), name, isNew: true, first: from + Math.min(...positions), snap });
  }
  return changes;
}

/** 把改动并进人物列表（返回新列表，原列表不动）。 */
export function applyPeople(list, changes) {
  const next = list.map(p => ({ ...p, snaps: [...p.snaps] }));
  for (const c of changes) {
    let p = next.find(x => x.id === c.id);
    if (!p) { if (!c.isNew || next.length >= MAX_PEOPLE) continue; p = { id: c.id, name: c.name, first: c.first, snaps: [] }; next.push(p); }
    p.snaps = trimSnaps([...p.snaps.filter(s => s.at !== c.snap.at), c.snap].sort((a, b) => a.at - b.at));
  }
  return next;
}

/** 正文里点名字看卡：这一章里已出场人物的名字与别名（两个字以上）各处的区间；长的先占，不重叠。 */
export function nameMarks(people, text) {
  const body = String(text || ''), terms = [];
  for (const p of people) for (const n of new Set([p.name, ...p.aliases])) if (n && n.length >= 2) terms.push({ n, id: p.id });
  if (!terms.length || !body) return [];
  terms.sort((a, b) => b.n.length - a.n.length);
  const used = new Uint8Array(body.length), out = [];
  for (const { n, id } of terms) {
    for (let i = body.indexOf(n); i >= 0;) {
      let free = true;
      for (let k = i; k < i + n.length; k++) if (used[k]) { free = false; break; }
      if (free) {
        used.fill(1, i, i + n.length);
        out.push({ id: `qm-name:${id}`, from: i, to: i + n.length, name: true });
      }
      i = body.indexOf(n, free ? i + n.length : i + 1);
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

/* ---------- 按情节问 ---------- */

const STOP = new Set('的了是在吗呢吧啊么什怎为何哪谁这那个一不有和与就都也还又要会能说他她它们我你之其把被让给对从到里中上下'.split(''));

/** 问题 → 检索词：汉字两两一组（全是虚字的组不要）、英文与数字整词；提到的人物名整个算一个、加倍。 */
export function queryTerms(question, people = []) {
  const q = String(question || '');
  const terms = new Map();
  const add = (t, w) => { if (t) terms.set(t, Math.max(terms.get(t) || 0, w)); };
  for (const p of people) for (const n of [p.name, ...p.aliases]) if (n && n.length >= 2 && q.includes(n)) add(n, 2);
  for (const run of q.match(/[㐀-鿿豈-﫿]+/g) || []) {
    if (run.length === 1) { if (!STOP.has(run)) add(run, 0.5); continue; }
    for (let i = 0; i < run.length - 1; i++) { const bi = run.slice(i, i + 2); if (!(STOP.has(bi[0]) && STOP.has(bi[1]))) add(bi, 1); }
  }
  for (const w of q.match(/[A-Za-z0-9]{2,}/g) || []) add(w.toLowerCase(), 1);
  return [...terms].map(([t, w]) => ({ t, w }));
}

/** 已读正文 [0, readTo) 切成约 size 字一段（段尾对齐句末）；返回各段的起点（全局位），末尾补 readTo。 */
export function passageStarts(text, size = 600) {
  const starts = [0];
  for (let p = size; p < text.length;) {
    let end = p;
    for (let k = 0; k < 200 && end < text.length; k++, end++) if (SENTENCE_END.test(text[end])) { end++; break; }
    if (end >= text.length) break;
    starts.push(end); p = end + size;
  }
  starts.push(text.length);
  return starts;
}

/**
 * 在已读正文里找与问题最相关的几段（BM25；词频按 indexOf 现数，不建索引）。
 * text 必须已是 [0, readTo) 的字；exclude 是不要的区间（已经整段带上的「读到的地方」）。返回 [{from, to, score}]，按分数。
 */
export function searchPassages(text, terms, { n = 6, size = 600, exclude = null } = {}) {
  if (!terms.length || !text) return [];
  const starts = passageStarts(text, size), count = starts.length - 1;
  const segOf = pos => { let lo = 0, hi = count - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; } return lo; };
  const tf = new Map();   // 段号 → Map(词 → 次数)
  const df = new Map();
  let lowerText = null;   // 有英文词时才转一次小写（长度不变，位置照用）
  for (const { t } of terms) {
    const latin = /[A-Za-z]/.test(t);
    const hay = latin ? (lowerText ??= text.toLowerCase()) : text, needle = latin ? t.toLowerCase() : t;
    const segs = new Set();
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
      const s = segOf(i);
      segs.add(s);
      if (!tf.has(s)) tf.set(s, new Map());
      const m = tf.get(s); m.set(t, (m.get(t) || 0) + 1);
    }
    df.set(t, segs.size);
  }
  const avg = text.length / count, k1 = 1.5, b = 0.75, scored = [];
  for (const [s, m] of tf) {
    const from = starts[s], to = starts[s + 1];
    if (exclude && from < exclude.to && to > exclude.from) continue;
    let score = 0;
    for (const { t, w } of terms) {
      const f = m.get(t) || 0;
      if (!f) continue;
      const d = df.get(t) || 0, idf = Math.log(1 + (count - d + 0.5) / (d + 0.5));
      score += w * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (to - from) / avg));
    }
    if (score > 0) scored.push({ from, to, score });
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, n);
}

/** 记忆切片能不能用：只认它形成时的读位水位（书中内容另以覆盖到的位置为准），没有水位或在读位之后的不用。 */
export function sliceWithin(slice, readTo) {
  const p = slice?.provenance || {};
  const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const book = p.source === 'book' || slice?.src === 'text' || slice?.src === 'book';
  const marks = book ? [num(p.charTo) ?? num(slice?.coveredTo), num(p.readTo)] : [num(p.readTo)];
  if (marks[0] == null) return false;
  return marks.every(v => v == null || v <= readTo);
}

/** 读到的地方：读位往前约 chars 字，起点对齐句界。 */
export function recentSpan(text, chars = 1200) {
  let from = Math.max(0, text.length - chars);
  if (from > 0) { const m = text.slice(from, Math.min(text.length, from + 200)).search(SENTENCE_END); if (m >= 0) from += m + 1; }
  return { from, to: text.length };
}

/**
 * 按情节问要带的内容（只到读位）：全书大纲（有能看的那份时）、命中段落所在章的大纲、相关人物、记忆、相关原文、读到的地方。
 * input: { question, projection, chapters, readTo, record, slices（已检索出的切片） }。返回 { text, passages, people, slices }。
 */
export function buildPlotContext({ question, projection, chapters, readTo, record, slices = [] }) {
  const cut = clampReadTo(projection, readTo);
  const read = projection.slice(0, cut);
  const people = visiblePeople(record, cut);
  const recent = recentSpan(read);
  const hits = searchPassages(read, queryTerms(question, people), { exclude: recent }).sort((a, b) => a.from - b.from);
  const label = pos => { const ch = projection.unitAt(pos); return ch == null ? '' : `第 ${ch + 1} 章${chapters?.[ch]?.title ? ` ${str(chapters[ch].title, 60)}` : ''}`; };
  const parts = [];
  const book = bookState(record, readChapters(record, projection, chapters, cut), cut);
  if (book.status === 'ok' || book.status === 'stale') {
    parts.push(`【已读部分的大纲】\n${book.sections.map(s => `${s.title ? `${s.title}\n` : ''}${s.points.map(p => `- ${p}`).join('\n')}`).join('\n')}`);
  }
  const hitChapters = [...new Set(hits.map(h => projection.unitAt(h.from)))].filter(ch => ch != null);
  const chapterOutlines = hitChapters.map(ch => ({ ch, state: outlineState(record, projection, ch, cut) })).filter(x => x.state.points.length);
  if (chapterOutlines.length) parts.push(`【相关章节的大纲】\n${chapterOutlines.map(x => `${label(projection.starts[x.ch])}\n${x.state.points.map(p => `- ${p}`).join('\n')}`).join('\n')}`);
  const seenText = `${question}\n${hits.map(h => read.slice(h.from, h.to)).join('\n')}\n${read.slice(recent.from)}`;
  const related = people.filter(p => [p.name, ...p.aliases].some(n => n && n.length >= 2 && seenText.includes(n))).slice(0, 8);
  if (related.length) parts.push(`【相关人物】\n${related.map(p => `- ${p.name}${p.aliases.length ? `（${p.aliases.join('、')}）` : ''}${p.identity ? `：${p.identity}` : ''}${p.relations.length ? `；${p.relations.map(r => `${r.name}：${r.relation}`).join('，')}` : ''}`).join('\n')}`);
  const safeSlices = slices.filter(s => sliceWithin(s, cut) && String(s.summary || '').trim());
  if (safeSlices.length) parts.push(`【伴读记忆】\n${safeSlices.map(s => `- ${String(s.summary).trim()}`).join('\n')}`);
  if (hits.length) parts.push(`【相关原文】\n${hits.map(h => `〔${label(h.from)}〕${cleanText(read.slice(h.from, h.to)).trim()}`).join('\n\n')}`);
  parts.push(`【读到的地方】\n${cleanText(read.slice(recent.from)).trim()}`);
  return { text: parts.join('\n\n'), passages: hits, people: related, slices: safeSlices };
}
