// 正文里印着的目录（「标题/页码」「标题……页码」一条条排在书前）→ 分章点。扫描件转成的电子书常常没有可用的导航目录，
// 标题也只是普通段落，但印刷目录还留在正文里：拿它的条目去后文找一字不差的独立短行。纯函数。
const ENTRY = /(.+?)\s*(?:[\/／]|[.．·…⋯]{2,}|\s{2,}|\t)\s*(\d{1,4})(?=\s|$)/g;
const CHAPTER = /^第\s*[0-9０-９零〇一二两三四五六七八九十百\s]+\s*[章卷部编篇]/;
const MIN_ENTRIES = 6, MIN_FOUND = 0.8, MAX_GAP = 4, MAX_TITLE = 40;

const fold = s => String(s || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
const tidy = s => String(s || '').replace(/\s+/g, ' ').trim();

// 一行里的条目：整行都要由「标题＋页码」组成，正文里偶然出现的「3/4」不算
function entriesOf(line) {
  if (!line || line.length > 160) return [];
  const out = [];
  let used = 0;
  for (const m of line.matchAll(ENTRY)) {
    const title = tidy(m[1]);
    if (!title || title.length > MAX_TITLE || !fold(title)) return [];
    out.push({ title, page: Number(m[2]) });
    used = m.index + m[0].length;
  }
  return out.length && !line.slice(used).trim() ? out : [];
}

// 最长的一段目录：条目之间最多隔几行（空行、单独的「第一章」），页码不往回走
function findRun(lines) {
  let best = null, run = null;
  const close = () => { if (run && run.entries.length >= MIN_ENTRIES && (!best || run.entries.length > best.entries.length)) best = run; run = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = tidy(lines[i]), found = entriesOf(lines[i]);
    if (run && i - run.last > MAX_GAP) close();
    if (!found.length) {
      if (CHAPTER.test(line) && line.length <= MAX_TITLE) { run ||= { entries: [], last: i, page: 0 }; run.entries.length || (run.last = i); run.group = line; }
      continue;
    }
    if (run && found[0].page < run.page) close();
    run ||= { entries: [], last: i, page: 0 };
    for (const e of found) {
      const group = CHAPTER.exec(e.title);
      if (group) { run.group = ''; run.entries.push({ ...e, chapter: true, name: tidy(e.title.slice(group[0].length)) || e.title }); }
      else { run.entries.push({ ...e, group: run.group || '' }); run.group = ''; }
      run.page = e.page;
    }
    run.last = i;
  }
  close();
  return best;
}

/**
 * lines：全书各块的文字。返回 [{ index, title, depth }]（按行序；depth 0 是章、1 是章里的小节），认不出返回 null。
 * 同名的短行有好几处时，按页码推算的位置取最近的一处，并保持先后次序。
 */
export function printedContents(lines) {
  const run = findRun(lines);
  if (!run) return null;
  const starts = [0];
  for (const line of lines) starts.push(starts[starts.length - 1] + String(line || '').length + 1);
  const where = new Map();
  for (let i = run.last + 1; i < lines.length; i++) {
    const line = String(lines[i] || '');
    if (!line || line.length > MAX_TITLE + 10) continue;
    const key = fold(line);
    if (key) { if (!where.has(key)) where.set(key, []); where.get(key).push(i); }
  }
  const hitsOf = e => [...new Set([...(where.get(fold(e.title)) || []), ...(e.name ? where.get(fold(e.name)) || [] : [])])].sort((a, b) => a - b);
  const first = run.entries[0].page, last = run.entries[run.entries.length - 1].page;
  const from = starts[run.last + 1], size = starts[lines.length] - from;
  const perPage = size / Math.max(1, last - first + (last - first) / run.entries.length);
  // 每条在候选里选一处：次序不乱、找到的最多，其次离推算位置最近
  let states = [{ at: run.last, found: 0, cost: 0, prev: null, entry: null }];
  for (const e of run.entries) {
    const guess = from + (e.page - first) * perPage, next = [...states];
    for (const at of hitsOf(e)) {
      let from0 = null;
      for (const s of states) if (s.at < at && (!from0 || s.found > from0.found || (s.found === from0.found && s.cost < from0.cost))) from0 = s;
      if (from0) next.push({ at, found: from0.found + 1, cost: from0.cost + Math.abs(starts[at] - guess), prev: from0, entry: e });
    }
    states = next;
  }
  let end = states.reduce((a, b) => (b.found > a.found || (b.found === a.found && b.cost < a.cost) ? b : a));
  if (end.found < MIN_ENTRIES || end.found < run.entries.length * MIN_FOUND) return null;
  const at = new Map();
  for (; end.entry; end = end.prev) at.set(end.entry, end.at);
  const out = [];
  let group = '', inChapter = false;
  for (const e of run.entries) {
    if (e.group) group = e.group;
    if (e.chapter) inChapter = true;
    if (!at.has(e)) continue;
    if (group) { out.push({ index: at.get(e), title: group, depth: 0 }); group = ''; inChapter = true; }   // 「第一章」自己没有页码：落在它的第一节
    out.push({ index: at.get(e), title: e.title, depth: e.chapter || !inChapter ? 0 : 1 });
  }
  return out;
}
