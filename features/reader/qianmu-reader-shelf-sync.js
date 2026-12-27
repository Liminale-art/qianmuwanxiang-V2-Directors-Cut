// 书架（书目与合集归属）跟随 ST 账户，逐条合并。
//
// 书目与合集存在 settings.coread，ST 每次保存都把整份设置写回去，最后写的那台说了算：手机上早先打开的页面随手一存，
// 电脑刚导入的书、刚建的合集就没了。这里在账户里另放一份书架，两边按条合并，谁也冲不掉谁。
//   • 一条记录的修改时间记在 coread.shelfStamps，与书目同在设置里：设置被旧的一份盖回去时，时间也跟着变旧，合并时自然让账户那份赢。
//   • 页面开着的时候内存里的书架只有用户自己会动，所以「刚才还在、现在不在」就是删除，记一条删除时间；
//     载入页面时就缺着的不算删除，从账户补回来。
//   • 读到哪儿看 lastReadAt，与书名、标签、合集分开比。
// 正文、封面、笔记、对话各有各的去处，不在这里。
import { createConfiguredStAccountStorage, isStAccountStorageConfigured } from '../../qianmu-st-account-storage.js';
import { mergeReadSpans, readSpansOf } from './qianmu-reader-spans.js';

export const READER_SHELF_SLOT = 'reader-shelf';
const VERSION = 1, MAX_BYTES = 8 * 1024 * 1024, GONE_KEPT = 4000, TRIES = 4;
const POSITION = ['lastReadAt', 'lastChapterIndex', 'lastOffset', 'progress'];
const PROGRESS = [...POSITION, 'readMax', 'readSpans', 'noteCount', 'noteCountAt', 'coverAt'];
const APART = new Set([...PROGRESS, 'readMs', 'hasCover', 'notes', 'id']);   // 不算「改过书目」的项；notes 是等着换算的旧笔记，不外传
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const stable = value => JSON.stringify(value, (_key, item) => (plain(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item));
const table = value => (plain(value) ? value : {});
const copy = value => JSON.parse(JSON.stringify(value));

function stampsOf(coread) {
  const s = plain(coread.shelfStamps) ? coread.shelfStamps : (coread.shelfStamps = {});
  for (const key of ['books', 'cols', 'goneBooks', 'goneCols', 'items', 'goneItems']) if (!plain(s[key])) s[key] = {};
  return s;
}
const describe = (book, col) => stable([Object.fromEntries(Object.entries(book).filter(([key]) => !APART.has(key))), col]);
const place = book => stable(PROGRESS.map(key => book[key] ?? null));

// Only reading data. Never mirror the whole coread object (connections, permission
// switches, current identity, transient dialogs and device geometry live there too).
const lists = {
  retainedMemoryBooks: item => item?.id, companionSessions: item => item?.scope,
  readerRules: item => item?.id, readerThemes: item => item?.id,
  tagExtra: item => typeof item === 'string' && item,
};
const maps = ['tagColors', 'readerThemeTweaks'];
const fields = ['homeCards', 'readGoal', 'typeScope', 'fontSizePx', 'lineHeight', 'paraSpacing', 'letterSpacing', 'indent',
  'justify', 'writingMode', 'headAlign', 'headSize', 'contentWidthRem', 'padTop', 'padBottom', 'bodyFont', 'quoteFont',
  'headFont', 'readerPaper', 'readerMode', 'showNotes', 'zhConvert', 'hlColor'];
function readItems(coread) {
  const result = new Map();
  function add(kind, id, value) {
    if (typeof id === 'string' && id && !Object.hasOwn(Object.prototype, id)) result.set(JSON.stringify([kind, id]), value);
  }
  for (const [kind, key] of Object.entries(lists)) for (const value of Array.isArray(coread[kind]) ? coread[kind] : []) add(kind, key(value), value);
  for (const kind of maps) for (const [key, value] of Object.entries(table(coread[kind]))) add(kind, key, value);
  for (const kind of fields) if (coread[kind] != null) add(kind, kind, coread[kind]);
  return result;
}
function applyItems(coread, items) {
  const groups = new Map();
  for (const [key, item] of Object.entries(table(items))) {
    if (!plain(item) || item.value == null) continue;
    let tuple;
    try { tuple = JSON.parse(key); } catch { continue; }
    if (!Array.isArray(tuple)) continue;
    const [kind, id] = tuple;
    if (typeof id !== 'string' || !id || Object.hasOwn(Object.prototype, id)) continue;
    if (!groups.has(kind)) groups.set(kind, new Map());
    groups.get(kind).set(id, item.value);
  }
  let changed = false;
  function set(kind, value) {
    if (stable(coread[kind]) !== stable(value)) { coread[kind] = copy(value); changed = true; }
  }
  for (const [kind, key] of Object.entries(lists)) {
    const group = groups.get(kind) || new Map(), next = [];
    // Retain the local display order, including legacy records without a key.
    for (const old of Array.isArray(coread[kind]) ? coread[kind] : []) {
      const id = key(old);
      if (!id) next.push(old);
      else if (group.has(id)) { next.push(group.get(id)); group.delete(id); }
    }
    for (const [id, value] of group) if (key(value) === id) next.push(value);
    if (next.length || coread[kind]?.length) set(kind, next);
  }
  for (const kind of maps) if (groups.has(kind) || coread[kind]) set(kind, Object.fromEntries(groups.get(kind) || []));
  for (const kind of fields) if (groups.has(kind) || coread[kind] != null) set(kind, groups.get(kind)?.get(kind) ?? null);
  return changed;
}

/** 设置里的书架 → { books: Map<id,{e,c,at}>, cols: Map<id,{name,createdAt,at}> }。 */
function readShelf(coread) {
  const stamps = stampsOf(coread), owner = new Map(), cols = new Map(), books = new Map();
  for (const col of Array.isArray(coread.collections) ? coread.collections : []) {
    if (!col?.id || !col.name) continue;
    cols.set(String(col.id), { name: String(col.name), createdAt: num(col.createdAt), at: num(stamps.cols[col.id]) });
    for (const id of Array.isArray(col.bookIds) ? col.bookIds : []) if (!owner.has(String(id))) owner.set(String(id), String(col.id));
  }
  for (const book of Array.isArray(coread.books) ? coread.books : []) if (book?.id) books.set(String(book.id), { e: book, c: owner.get(String(book.id)) || '', at: num(stamps.books[book.id]) });
  return { books, cols };
}

function mergeBook(a, b) {   // a 本机，b 账户
  let main = a.at > b.at ? a : b;
  const e = { ...copy(main.e) }, c = a.at === b.at ? b.c || a.c : main.c;
  // 换过版本（重新导入）的，读位跟着那一版走，不拿旧版的位置来对
  const sameText = (a.e.projSig || '') === (b.e.projSig || '');
  const at = sameText ? (num(a.e.lastReadAt) > num(b.e.lastReadAt) ? a : num(a.e.lastReadAt) < num(b.e.lastReadAt) ? b : main) : main;
  for (const key of PROGRESS) if (at.e[key] === undefined) delete e[key]; else e[key] = copy(at.e[key]);
  if (sameText) {
    if (a.e.readMax !== undefined || b.e.readMax !== undefined) e.readMax = Math.max(num(a.e.readMax), num(b.e.readMax));
    if (a.e.readSpans || b.e.readSpans) e.readSpans = mergeReadSpans([...readSpansOf(a.e), ...readSpansOf(b.e)]);
    if (a.e.readMs !== undefined || b.e.readMs !== undefined) e.readMs = Math.max(num(a.e.readMs), num(b.e.readMs));
    if (a.e.noteCountAt || b.e.noteCountAt) {
      const notes = num(a.e.noteCountAt) > num(b.e.noteCountAt) ? a.e : b.e;
      e.noteCount = num(notes.noteCount); e.noteCountAt = notes.noteCountAt;
    }
  }
  const cover = num(a.e.coverAt) > num(b.e.coverAt) ? a.e : b.e;
  if (cover.coverAt) { e.coverAt = cover.coverAt; e.hasCover = !!cover.hasCover; }
  else e.hasCover = !!(a.e.hasCover || b.e.hasCover);
  delete e.notes;
  return { e, c, at: Math.max(a.at, b.at) };
}
const later = (a, b) => { const out = { ...table(a) }; for (const [id, at] of Object.entries(table(b))) out[id] = Math.max(num(out[id]), num(at)); return out; };
const trim = gone => Object.fromEntries(Object.entries(gone).sort((a, b) => b[1] - a[1]).slice(0, GONE_KEPT));

/** 本机书架与账户那份合成一份；只算，不写。remote 为 null＝账户里还没有。 */
export function mergeShelf(coread, remote) {
  const local = readShelf(coread), stamps = stampsOf(coread), theirs = plain(remote) && remote.v === VERSION ? remote : {};
  const goneBooks = trim(later(stamps.goneBooks, theirs.goneBooks)), goneCols = trim(later(stamps.goneCols, theirs.goneCols));
  const cols = {}, books = {};
  const remoteCols = table(theirs.cols), remoteBooks = table(theirs.books);
  for (const id of new Set([...local.cols.keys(), ...Object.keys(remoteCols)])) {
    const a = local.cols.get(id), b = plain(remoteCols[id]) ? remoteCols[id] : null, win = !b ? a : !a ? b : a.at > b.at ? a : b;
    if (!win || (goneCols[id] !== undefined && goneCols[id] >= Math.max(num(win.at), num(win.createdAt)))) continue;
    cols[id] = { name: String(win.name || ''), createdAt: num(win.createdAt), at: num(win.at) };
  }
  for (const id of new Set([...local.books.keys(), ...Object.keys(remoteBooks)])) {
    const a = local.books.get(id), b = plain(remoteBooks[id]?.e) ? remoteBooks[id] : null;
    const win = a && b ? mergeBook(a, { e: b.e, c: String(b.c || ''), at: num(b.at) }) : a ? mergeBook(a, a) : b ? { e: copy(b.e), c: String(b.c || ''), at: num(b.at) } : null;
    if (!win) continue;
    if (goneBooks[id] !== undefined && goneBooks[id] >= Math.max(win.at, num(win.e.addedAt), num(win.e.lastReadAt))) continue;
    if (win.c && !cols[win.c]) win.c = '';
    books[id] = win;
  }
  const goneItems = trim(later(stamps.goneItems, theirs.goneItems)), items = {};
  const ours = readItems(coread), other = table(theirs.items);
  for (const key of new Set([...ours.keys(), ...Object.keys(other)])) {
    if (!key.startsWith('[')) continue;
    const at = num(stamps.items[key]), b = other[key];
    const win = ours.has(key) && (!plain(b) || at > num(b.at)) ? { value: ours.get(key), at } : b;
    if (!plain(win) || win.value == null || (goneItems[key] !== undefined && goneItems[key] >= num(win.at))) continue;
    items[key] = copy(win);
  }
  return { v: VERSION, books, cols, goneBooks, goneCols, items, goneItems };
}

/** 把合好的一份放回设置。条目原地改（别处握着它们）；keepPlace(id)：正开着的书不动读位，也不从眼前拿走。返回 { changed, shape }，shape＝书架上看得出来。 */
export function applyShelf(coread, merged, { keepPlace = () => false } = {}) {
  const stamps = stampsOf(coread), before = readShelf(coread);
  let changed = false, shape = false;
  if (!Array.isArray(coread.books)) coread.books = [];
  if (!Array.isArray(coread.collections)) coread.collections = [];
  for (const [id, item] of Object.entries(merged.books)) {
    const had = before.books.get(id);
    if (!had) { coread.books.push({ ...copy(item.e), id }); changed = shape = true; continue; }
    const target = had.e, old = describe(target, had.c), oldPlace = place(target), oldCover = !!target.hasCover, oldMs = target.readMs;
    for (const key of Object.keys(target)) if (!APART.has(key) && item.e[key] === undefined) delete target[key];
    for (const [key, value] of Object.entries(item.e)) if (!APART.has(key)) target[key] = value;
    for (const key of PROGRESS) {
      if (keepPlace(id) && POSITION.includes(key)) continue;
      if (item.e[key] === undefined) delete target[key]; else target[key] = item.e[key];
    }
    if (item.e.readMs !== undefined) target.readMs = item.e.readMs;
    target.hasCover = item.e.hasCover;
    if (describe(target, item.c) !== old || oldCover !== !!target.hasCover) changed = shape = true;
    else if (place(target) !== oldPlace || oldMs !== target.readMs) changed = true;
  }
  for (let i = coread.books.length - 1; i >= 0; i--) { const id = coread.books[i]?.id; if (id && !merged.books[id] && !keepPlace(id)) { coread.books.splice(i, 1); changed = shape = true; } }
  const members = new Map(Object.keys(merged.cols).map(id => [id, []]));
  for (const [id, item] of Object.entries(merged.books)) if (item.c) members.get(item.c)?.push(id);
  const shown = new Map(coread.collections.filter(col => col?.id).map(col => [String(col.id), col]));
  for (const [id, col] of Object.entries(merged.cols)) {
    const target = shown.get(id), ids = members.get(id);
    if (!target) { coread.collections.push({ id, name: col.name, bookIds: ids, createdAt: col.createdAt, updatedAt: col.at || col.createdAt }); changed = shape = true; continue; }
    const kept = (Array.isArray(target.bookIds) ? target.bookIds.map(String) : []).filter(one => ids.includes(one)), next = [...kept, ...ids.filter(one => !kept.includes(one))];
    if (target.name !== col.name || stable(next) !== stable(target.bookIds)) { target.name = col.name; target.bookIds = next; changed = shape = true; }
  }
  if (coread.collections.some(col => !merged.cols[col?.id])) { coread.collections = coread.collections.filter(col => merged.cols[col?.id]); changed = shape = true; }
  if (applyItems(coread, merged.items)) changed = shape = true;
  const next = { items: Object.fromEntries(Object.entries(merged.items).filter(([, item]) => item.at).map(([id, item]) => [id, item.at])), goneItems: merged.goneItems,
    books: Object.fromEntries(Object.entries(merged.books).filter(([, item]) => item.at).map(([id, item]) => [id, item.at])),
    cols: Object.fromEntries(Object.entries(merged.cols).filter(([, item]) => item.at).map(([id, item]) => [id, item.at])), goneBooks: merged.goneBooks, goneCols: merged.goneCols };
  if (stable(next) !== stable(stamps)) { Object.assign(stamps, next); changed = true; }
  return { changed, shape };
}

/**
 * getCoread()：此刻的 settings.coread（没有就返回 null）。save()：保存设置。onChanged()：书架上看得出变化时叫一次。
 * adopt(coread)：第一次见到这份设置时记下原样，之后的改动才认作用户改的；notice()：设置要保存了，看看书架动没动。
 */
export function createReaderShelfSync({ getCoread, save, onChanged = () => {}, keepPlace = () => false, isCurrent = () => true,
  storageFactory = createConfiguredStAccountStorage, isConfigured = isStAccountStorageConfigured, now = Date.now,
  schedule = setTimeout, cancel = clearTimeout, delay = 1500, placeDelay = 20000 } = {}) {
  let owner = null, seen = null, queued = false, timer = null, due = 0, ranAt = -Infinity, running = null, again = false, disposed = false, storagePromise = null;
  const look = coread => { const shelf = readShelf(coread); return { books: new Map([...shelf.books].map(([id, b]) => [id, { said: describe(b.e, b.c), place: place(b.e) }])), cols: new Map([...shelf.cols].map(([id, col]) => [id, col.name])), items: new Map([...readItems(coread)].map(([key, value]) => [key, stable(value)])) }; };
  function adopt(coread) { if (coread && coread !== owner) { owner = coread; seen = look(coread); } }
  /** 与上次见到的比：动过的记时间，不见了的记删除。返回 '' | 'place' | 'shelf'。 */
  function mark() {
    const coread = getCoread();
    if (!coread || coread !== owner) { adopt(coread); return ''; }
    const stamps = stampsOf(coread), next = look(coread), at = now();
    let what = '';
    const one = (kind, gone, list, was, same) => {
      for (const [id, value] of list) if (!was.has(id) || !same(was.get(id), value)) { stamps[kind][id] = at; what = 'shelf'; }
      for (const id of was.keys()) if (!list.has(id)) { stamps[gone][id] = at; delete stamps[kind][id]; what = 'shelf'; }
    };
    one('books', 'goneBooks', next.books, seen.books, (a, b) => a.said === b.said);
    one('cols', 'goneCols', next.cols, seen.cols, (a, b) => a === b);
    one('items', 'goneItems', next.items, seen.items, (a, b) => a === b);
    if (!what) for (const [id, value] of next.books) if (seen.books.get(id).place !== value.place) { what = 'place'; break; }
    seen = next;
    return what;
  }
  function notice() {
    if (queued || disposed) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (disposed) return;
      const what = mark();
      if (what) request(what === 'place' ? placeDelay : delay);
    });
  }
  async function storage() {
    if (!isConfigured()) return null;
    storagePromise ||= Promise.resolve().then(() => storageFactory({ maxBytes: MAX_BYTES, documentLayout: 'snapshot', timeoutMs: 30000 }))
      .then(value => (typeof value?.read === 'function' && typeof value.write === 'function' ? value : null)).catch(() => null);
    const value = await storagePromise;
    if (!value) storagePromise = null;
    return value;
  }
  async function reconcile() {
    const target = await storage();
    if (!target) return { skipped: true };
    for (let turn = 1; ; turn++) {
      const doc = await target.read(READER_SHELF_SLOT), coread = getCoread();
      if (disposed || !isCurrent() || !coread) return { skipped: true };
      if (doc?.exists && (doc.value?.v !== VERSION || !plain(doc.value.books) || !plain(doc.value.cols))) return { skipped: true };
      mark();   // 读账户的这段时间里可能又动过
      const merged = mergeShelf(coread, doc?.exists ? doc.value : null);
      const written = !doc?.exists || stable(doc.value) !== stable(merged);
      if (written) {
        const current = () => !disposed && isCurrent() && getCoread() === coread;
        const before = stable(mergeShelf(coread, null));
        try { await target.write(READER_SHELF_SLOT, merged, { expectedFingerprint: doc?.exists ? doc.fingerprint : null, guard: current }); }
        catch (error) { if (turn >= TRIES) throw error; continue; }
        if (!current()) return { skipped: true };
        // A rename, page turn or deletion made during upload belongs to a new round.
        if (stable(mergeShelf(coread, null)) !== before) { request(); return { changed: false, shape: false, written }; }
      }
      const result = applyShelf(coread, merged, { keepPlace });
      seen = look(coread);
      if (result.changed) save();
      if (result.shape) { try { onChanged(); } catch (error) { console.warn('[千幕] 书架重画失败', error); } }
      return { ...result, written };
    }
  }
  function run() {
    if (disposed) return Promise.resolve({ skipped: true });
    if (running) { again = true; return running; }
    ranAt = now();
    running = reconcile().catch(error => { console.warn('[千幕] 书架同步未完成，稍后重试', error?.message || error); return { failed: true }; })
      .finally(() => { running = null; if (again && !disposed) { again = false; request(); } });
    return running;
  }
  function request(wait = delay) {
    if (disposed) return;
    const at = now() + wait;
    if (timer !== null) { if (at >= due) return; cancel(timer); }
    due = at;
    timer = schedule(() => { timer = null; void run(); }, wait);
  }
  /** 回到页面、打开书架时看一眼账户；半分钟内看过就不看。 */
  function glance() { if (now() - ranAt > 30000) request(200); }
  return Object.freeze({ adopt, notice, request, run, glance, dispose() { disposed = true; if (timer !== null) cancel(timer); timer = null; } });
}

/* ── 本机有正文、书架上没有的书 ── */

/** 书记录 → 书架条目：读位、标签这些书记录里没有，从头算。 */
export function shelfEntryFromRecord(id, record, { hasCover = false } = {}) {
  const chapters = Array.isArray(record?.chapters) ? record.chapters : [], comic = record?.meta?.mode === 'comic';
  return {
    id, title: String(record?.meta?.title || '').trim() || '未命名书籍', author: String(record?.meta?.author || ''), addedAt: num(record?.savedAt) || Date.now(), lastReadAt: 0,
    chapterCount: Array.isArray(record?.units) && record.units.length ? record.units.length : chapters.length, charCount: chapters.reduce((sum, chapter) => sum + String(chapter?.content || '').length, 0),
    tags: [], boundChar: '', progress: 0, lastChapterIndex: 0, lastOffset: 0, noteCount: 0, ragEnabled: false, hasCover, imageCount: comic ? chapters.length : Object.keys(table(record?.images)).length,
    mode: comic ? 'comic' : 'text', pageCount: comic ? chapters.length : 0,
    ...(record?.format === 2 ? { fmt: 2, projSig: record.sig, srcSha: String(record.source?.sha256 || '').slice(0, 16), writing: record.writing || 'horizontal-tb' } : {}),
  };
}
/** 本机有正文而书架上没有的编号：主动删过的、只留了记忆的都不算。 */
export function strayBookIds(coread, ids) {
  const stamps = stampsOf(coread), known = new Set([...(coread.books || []), ...(coread.retainedMemoryBooks || [])].map(book => String(book?.id)));
  return (ids || []).map(String).filter(id => !known.has(id) && stamps.goneBooks[id] === undefined);
}
