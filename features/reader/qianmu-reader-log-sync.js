// 阅读统计独立于整份 ST 设置。旧记录取并集，每个页面新产生的增量只结算一次。
// 账户只存汇总和各页已结算的流水号，不存操作明细、书籍正文或其他插件配置。
import { createConfiguredStAccountStorage, isStAccountStorageConfigured } from '../../qianmu-st-account-storage.js';
import { normalizeReaderLog } from './qianmu-reader-log.js';
import { newMarks } from './qianmu-reader-marks.js';

export const READER_LOG_SLOT = 'reader-log';
const plain = v => v != null && typeof v === 'object' && !Array.isArray(v);
const safe = s => typeof s === 'string' && !!s && s !== 'prototype' && !Object.hasOwn(Object.prototype, s);
const number = v => Number.isSafeInteger(v) && v > 0 ? v : 0;
const first = (a, b) => a && b ? Math.min(a, b) : a || b || 0;
const stable = value => JSON.stringify(value, (_, v) => plain(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const keys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(safe);
const join = (a, b, combine) => Object.fromEntries(keys(a, b).map(id => [id, combine(a[id], b[id])]));
const max = (a, b) => Math.max(a || 0, b || 0);
const recent = (a = {}, b = {}) => {
  const [old, fresh] = (a.last || 0) > (b.last || 0) ? [b, a] : [a, b];
  return { ...old, ...fresh, ...(old.name && !fresh.name ? { name: old.name } : {}) };
};
function counters(log, row, sign) {
  const { book, pal, day, hour } = row;
  const ms = sign * number(row.ms), chars = sign * number(row.chars), said = sign * number(row.said);
  const bump = (object, key, delta) => {
    if (object && delta) object[key] = Math.max(0, (object[key] || 0) + delta);
  };
  if (safe(pal)) {
    bump(log.pals[pal], 'said', said);
    bump(log.pals[pal], 'chars', chars);
    bump(log.time.chars[pal], 'ms', ms);
  }
  if (!safe(book) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  bump(log.books[book], 'ms', ms);
  bump(log.books[book], 'chars', chars);
  bump(log.days, day, chars);
  bump(log.time.days, day, ms);
  if (Number.isInteger(hour) && hour >= 0 && hour < 24) bump(log.time.hours, hour, ms);
  const pair = log.daily[day]?.[book];
  bump(pair, 0, ms); bump(pair, 1, chars);
}

// Strip this page's pending counters before merging already-settled history. In particular,
// neither summing two complete logs nor taking their maximum preserves concurrent reading.
export function mergeReaderLogs(value, account, { now = Date.now(), keepPending = false } = {}) {
  const a = normalizeReaderLog(value), b = normalizeReaderLog(account?.log);
  const seen = { ...account?.seen }, pending = [], last = new Map();
  for (const r of Array.isArray(value?.pending) ? value.pending : []) {
    if (!safe(r?.writer) || r.writer.length > 80 || !number(r.seq) || r.seq <= (last.get(r.writer) || 0)) continue;
    last.set(r.writer, r.seq);
    counters(a, r, -1);
    if (r.seq <= (seen[r.writer] || 0)) continue;
    pending.push(r);
    seen[r.writer] = r.seq;
  }
  const time = {
    since: first(a.time.since, b.time.since),
    days: join(a.time.days, b.time.days, max),
    hours: a.time.hours.map((v, i) => max(v, b.time.hours[i])),
    chars: join(a.time.chars, b.time.chars, (x, y) => ({ ...recent(x, y), ms: max(x?.ms, y?.ms) })),
  };
  const log = {
    time, days: join(a.days, b.days, max),
    daily: join(a.daily, b.daily, (x = {}, y = {}) => join(x, y, (p, q) => [max(p?.[0], q?.[0]), max(p?.[1], q?.[1])])),
    books: join(a.books, b.books, (x = {}, y = {}) => {
      const preferred = recent(x, y);
      return { ...preferred, first: first(x.first, y.first), done: first(x.done, y.done),
        ms: max(x.ms, y.ms), chars: max(x.chars, y.chars), mark: max(x.mark, y.mark),
        pals: [...new Set([...(preferred.pals || []), ...(x.pals || []), ...(y.pals || [])])] };
    }),
    pals: join(a.pals, b.pals, (x, y) => ({ ...recent(x, y), chars: max(x?.chars, y?.chars), said: max(x?.said, y?.said) })),
    marks: join(a.marks, b.marks, (x, y) => !y || x?.at < y.at ? x : y),
    talk: (a.talk?.at || 0) > (b.talk?.at || 0) ? a.talk : b.talk || a.talk,
    quotes: [...new Map([...b.quotes, ...a.quotes].sort((x, y) => x.at - y.at)
      .map(q => [JSON.stringify([q.bookId, q.text]), q])).values()].sort((x, y) => x.at - y.at),
  };
  for (const row of pending) {
    // A second screen can turn the same pages. Count only the part beyond the account's watermark.
    const old = safe(row.book) && b.books[row.book];
    const chars = old && number(row.end) ? Math.min(number(row.chars), Math.max(0, row.end - old.mark)) : row.chars;
    counters(log, { ...row, chars }, 1);
  }
  const result = normalizeReaderLog(log);
  // Match the reader and usage tracker's retention limits on a union of old profiles.
  for (const [map, limit] of [[result.books, 600], [result.pals, 400], [result.time.chars, 400]]) {
    const ids = Object.keys(map);
    if (ids.length > limit) for (const id of ids.sort((a, b) => map[b].last - map[a].last).slice(limit)) delete map[id];
  }
  for (const map of [result.days, result.time.days, result.daily]) {
    const days = Object.keys(map);
    if (days.length > 800) for (const day of days.sort().slice(0, -800)) delete map[day];
  }
  if (a.time.zone) result.time.zone = a.time.zone;
  if (pending.length) for (const mark of newMarks(result, { at: now, reading: false })) result.marks[mark.id] = { at: mark.at, day: mark.day };
  if (keepPending && pending.length) result.pending = pending;
  if (!keepPending) delete result.time.zone;
  return { v: 1, log: result, seen };
}

// A failed ST settings save and a failed account write can happen together when a phone
// goes offline. Keep one unsent checkpoint per page until a verified account round.
async function checkpoint(indexedDB, namespace, work) {
  if (!namespace || !indexedDB) return;
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('qianmu-reader-log-sync::' + namespace, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pending');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite'), request = work(tx.objectStore('pending'));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function createReaderLogSync({ log, save, onChanged = () => {}, isCurrent = () => true, indexedDB = globalThis.indexedDB,
  storageFactory = createConfiguredStAccountStorage, isConfigured = isStAccountStorageConfigured,
  now = Date.now, schedule = setTimeout, cancel = clearTimeout } = {}) {
  let storage, timer, due = 0, running, again = false, disposed = false, ranAt = -Infinity;
  const page = globalThis.crypto?.randomUUID?.() || String(now()) + Math.random();
  let revision = 0, savedRevision = 0, dirty = false, recovered = false, lastBackup = -Infinity, opening;
  let confirmation = null;
  async function openStorage() {
    if (storage) return storage;
    opening ||= Promise.resolve().then(() => storageFactory({ maxBytes: 8 * 1024 * 1024, documentLayout: 'snapshot', timeoutMs: 30000 }))
      .finally(() => { opening = null; });
    return storage = await opening;
  }
  const local = work => checkpoint(indexedDB, storage?.namespace, work).catch(error => {
    console.warn('[千幕] 阅读记录本机暂存未完成', error?.message || error);
  });
  async function preserve() {
    if (!isCurrent() || disposed || !dirty || !isConfigured() || !indexedDB) return;
    try { if (!storage) await openStorage(); } catch { return; }
    if (!storage?.namespace || !isCurrent() || disposed || !dirty) return;
    lastBackup = now();
    const row = { page, revision: ++revision, data: JSON.parse(JSON.stringify(log.data)) };
    await local(store => store.put(row, page));
  }
  function notice(wait) {
    dirty = true;
    if (wait < 1000 || (globalThis.navigator?.onLine === false && now() - lastBackup >= 5000)) void preserve();
    request(wait);
  }
  function request(wait = 15000) {
    if (disposed || !isConfigured() || (timer != null && due <= now() + wait)) return;
    if (timer != null) cancel(timer);
    due = now() + wait;
    timer = schedule(() => { timer = null; void run(); }, wait);
  }
  async function reconcile() {
    if (!isConfigured() || !isCurrent()) return { skipped: true };
    const owner = log.data, current = () => !disposed && isCurrent() && log.data === owner;
    await openStorage();
    if (!storage || !current()) return { skipped: true };
    const saved = !recovered ? await local(store => store.getAll()) : [];
    const checkpointRevision = revision;
    for (let attempt = 0; attempt < 4 && current(); attempt++) {
      const doc = await storage.read(READER_LOG_SLOT);
      if (!current()) return { skipped: true };
      if (doc?.exists && (doc.value?.v !== 1 || !plain(doc.value.log) || !plain(doc.value.seen))) {
        await preserve(); return { skipped: true };
      }
      const before = doc?.exists ? doc.value : null;
      let base = before;
      // ST verifies a snapshot after upload, but a second, already in-flight upload can
      // still land afterwards. Recheck the last increment batch on an independent read.
      const unconfirmed = confirmation?.owner === owner ? confirmation.batches.filter(batch =>
        batch.pending.some(row => number(row?.seq) > (before?.seen?.[row.writer] || 0))) : [];
      const recoveredLogs = (saved || []).filter(row => row.page !== page && plain(row.data)).map(row => row.data);
      for (const batch of [...unconfirmed, ...recoveredLogs]) base = mergeReaderLogs(batch, base, { now: now() });
      const next = mergeReaderLogs(owner, base, { now: now() });
      const snapshot = stable(owner);
      const written = before ? stable(before) !== stable(next) : !!(next.log.talk || next.log.quotes.length ||
        [next.log.books, next.log.pals, next.log.marks, next.log.days, next.log.time.days, next.log.time.chars].some(v => Object.keys(v).length));
      if (written) {
        try { await storage.write(READER_LOG_SLOT, next, { expectedFingerprint: doc?.exists ? doc.fingerprint : null, guard: current }); }
        catch (error) { if (attempt === 3) throw error; continue; }
      }
      if (!current()) return { skipped: true };
      // A page turn, quote or new message may have landed during the write.
      dirty = stable(owner) !== snapshot;
      const batches = [...unconfirmed, ...recoveredLogs.filter(row => row.pending?.length)];
      if (written && owner.pending?.length) batches.push(JSON.parse(snapshot));
      confirmation = written && batches.length ? { owner, batches } : null;
      if (confirmation) request(5000);
      const merged = mergeReaderLogs(owner, next, { now: now(), keepPending: true }).log;
      const changed = stable(merged) !== stable(owner);
      if (changed) { log.adopt(merged); save(log.data); onChanged(); }
      if (merged.pending?.length || dirty) request();
      if (saved) recovered = true;
      if (saved?.length || checkpointRevision > savedRevision) await local(store => {
        for (const row of [...(saved || []), { page, revision: checkpointRevision }]) {
          const read = store.get(row.page);
          read.onsuccess = () => { if (read.result?.revision === row.revision) store.delete(row.page); };
        }
      });
      savedRevision = checkpointRevision;
      return { written, changed };
    }
    return { skipped: true };
  }
  function run() {
    if (disposed) return Promise.resolve({ skipped: true });
    if (running) { again = true; return running; }
    ranAt = now();
    running = reconcile().catch(async error => {
      await preserve();
      console.warn('[千幕] 阅读记录同步未完成，保留本机记录', error?.message || error);
      return { failed: true };
    }).finally(() => { running = null; if (again) { again = false; request(250); } });
    return running;
  }
  return { run, request, notice, preserve, glance() { if (now() - ranAt > 30000) request(200); },
    dispose() { disposed = true; if (timer != null) cancel(timer); } };
}
