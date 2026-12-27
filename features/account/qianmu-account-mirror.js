// Mirrors a set of records kept in this browser to ST account files, so they follow the ST account to other
// devices and survive a cleared browser. The browser store stays the working copy; callers keep using it.
//
// One record → one account file (slot `<slotPrefix><sha-256 of the key, 40 hex>`), plus one index file.
// Rules, chosen so that a mistake can cost at most a little network, never a record:
//   • Local only → upload. Account only → download. Both → the side that changed since the last sync wins;
//     if both changed, `order` decides (higher wins, ties keep the local one) and the other version is kept
//     in a local "conflicts" store.
//   • A record that was synced and is now gone locally is remembered as dismissed on this device and is
//     not downloaded again; the account copy stays for other devices. A wiped browser profile loses that
//     memory too, so everything comes back.
//   • A deletion travels only when the caller asks for it with remove(keys) and the store can delete.
//     The account file is then overwritten by a tombstone (no body; the file itself is never removed) and
//     the index entry becomes `{key, deleted:true, at}`. Another device deletes its copy when it meets the
//     tombstone. A copy with changes not yet synced is judged by time: changed after the deletion, it is
//     uploaded again; changed before, it goes too, but is first kept in the local "conflicts" store.
//   • Every remote write is conditional on what was read; a failed or conflicting write is retried on the
//     next round, never forced.
//
// A record type supplies:
//   store      { listKeys(), get(key), put(key, record), delete(key)? }   without delete nothing is ever removed
//   token      record → string|number that changes whenever the record changes
//   order      record → number used to pick a winner when both sides changed, and compared with the time
//              of a deletion (so a mirror that deletes should return the record's last-change time)
//   encode     record → Promise<string|null>   text that carries the record whole; null = leave local
//   decode     text → Promise<record|null>
import { sha256 } from '../../vendor/noble-hashes-2.4.0/sha2.js';
import { createConfiguredStAccountStorage, isStAccountStorageConfigured } from '../../qianmu-st-account-storage.js';

const VERSION = 1, MAX_BYTES = 24 * 1024 * 1024, CONFLICTS_KEPT = 12;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
export const accountMirrorSlot = (prefix, key) => `${prefix}${hex(sha256(new TextEncoder().encode(String(key)))).slice(0, 40)}`;
const canCompress = () => typeof globalThis.CompressionStream === 'function' && typeof globalThis.DecompressionStream === 'function';
export const bytesToBase64 = bytes => { let binary = ''; for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(binary); };
export const base64ToBytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** JSON for a value made only of plain objects, arrays and finite primitives; null for anything JSON would silently alter. */
export function portableJson(value) {
  if (!plain(value)) return null;
  // Walked by hand: JSON.stringify would call toJSON first, so a Date would arrive at a replacer already as a string.
  const seen = new Set();
  const whole = item => {
    // An undefined property is the same as an absent one after a round trip; that is not a loss.
    if (item === null || item === undefined || typeof item === 'string' || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item !== 'object' || seen.has(item)) return false;
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) return false;
    seen.add(item);
    const ok = (Array.isArray(item) ? item : Object.values(item)).every(whole);
    seen.delete(item);
    return ok;
  };
  try {
    if (!whole(value)) return null;
    const json = JSON.stringify(value);
    return typeof json === 'string' && json.length > 2 ? json : null;
  } catch { return null; }
}
async function pack(text, compress) {
  return compress && canCompress() ? { gz: bytesToBase64(await pipe(new TextEncoder().encode(text), new CompressionStream('gzip'))) } : { json: text };
}
async function unpack(body) {
  if (!plain(body)) return null;
  try {
    if (typeof body.gz === 'string') return canCompress() ? new TextDecoder().decode(await pipe(base64ToBytes(body.gz), new DecompressionStream('gzip'))) : null;
    return typeof body.json === 'string' ? body.json : null;
  } catch { return null; }
}

export function createAccountMirror({
  name, label = name, indexSlot, slotPrefix, store, token, order = () => 0, encode, decode, compress = true,
  describe = null, combine = null, checkMissing = false,
  resolveNamespace, isCurrent = () => true, canApply = () => true, onDownloaded = () => {}, onRemoved = () => {}, indexedDB = globalThis.indexedDB,
  storageFactory = createConfiguredStAccountStorage, isConfigured = isStAccountStorageConfigured,
  schedule = setTimeout, cancel = clearTimeout, delay = 6000,
} = {}) {
  if (!store || typeof store.listKeys !== 'function' || typeof store.get !== 'function' || typeof store.put !== 'function') throw new TypeError('Account mirror needs a local store.');
  if (!/^[a-z][a-z0-9-]*$/.test(String(name)) || typeof token !== 'function' || typeof encode !== 'function' || typeof decode !== 'function') throw new TypeError('Account mirror is not fully described.');
  let timer = null, running = null, disposed = false, storagePromise = null, queued = null, pending = new Set(), pendingAll = false;
  const slotOf = key => accountMirrorSlot(slotPrefix, key);
  const canDelete = typeof store.delete === 'function';
  // Deletions asked for while a round is already under way; that round must not overwrite their manifest rows.
  const intents = new Set();
  // Entries and rows written by the first version of the reader-chat mirror used `updatedAt` / `localAt` / `remoteAt`.
  const entryToken = entry => entry?.token ?? entry?.updatedAt ?? null;
  const rowTokens = row => ({ local: row.localToken ?? row.localAt ?? null, remote: row.remoteToken ?? row.remoteAt ?? null });

  // ── this device's memory of what was synced ──────────────────────────────────────────────────────
  async function memory(mode, work) {
    const namespace = String(await resolveNamespace());
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(`qianmu-${name}-sync::${namespace}`, 1);
      request.onupgradeneeded = () => {
        for (const storeName of ['manifest', 'conflicts']) if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error(`${label}同步记录无法打开`));
      request.onblocked = () => reject(new Error(`${label}同步记录被其他页面占用`));
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['manifest', 'conflicts'], mode), result = work(tx.objectStore('manifest'), tx.objectStore('conflicts'));
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error(`${label}同步记录读写失败`));
      });
    } finally { db.close(); }
  }
  async function readManifest() {
    const request = await memory('readonly', manifest => manifest.getAll());
    return new Map((request.result || []).filter(plain).map(row => [row.id, row]));
  }
  const remember = rows => (rows.length ? memory('readwrite', manifest => { for (const row of rows) manifest.put(row); }) : undefined);
  const saveConflict = (key, side, text) => memory('readwrite', (_manifest, conflicts) => {
    conflicts.put({ id: `${Date.now()}::${side}::${key}`, key, side, text, at: Date.now() });
    const all = conflicts.getAllKeys();
    all.onsuccess = () => { for (const id of (all.result || []).sort().slice(0, -CONFLICTS_KEPT)) conflicts.delete(id); };
  });

  // ── account files ────────────────────────────────────────────────────────────────────────────────
  async function storage() {
    if (!isConfigured()) return null;
    storagePromise ||= Promise.resolve().then(() => storageFactory({ maxBytes: MAX_BYTES, documentLayout: 'snapshot', timeoutMs: 60000 }))
      .then(value => (value && typeof value.read === 'function' && typeof value.write === 'function' ? value : null)).catch(() => null);
    const value = await storagePromise;
    if (!value) storagePromise = null;
    return value;
  }
  async function readIndex(target) {
    const result = await target.read(indexSlot);
    // The reader-chat mirror's first version called this map `chats`.
    const value = result?.exists && plain(result.value) && result.value.version === VERSION ? result.value : null;
    if (result?.exists && !plain(value?.entries) && !plain(value?.chats)) throw new Error('无法识别同步索引，已保留原件');
    const entries = plain(value?.entries) ? value.entries : plain(value?.chats) ? value.chats : {};
    return { entries, fingerprint: result?.exists ? result.fingerprint : null };
  }
  const readFile = async (target, key) => {
    const doc = await target.read(slotOf(key));
    if (doc?.exists && (!plain(doc.value) || doc.value.key !== key || doc.value.version !== VERSION)) throw new Error('无法识别同步记录，已保留原件');
    return doc;
  };

  async function reconcile(only = null) {
    const target = await storage();
    if (!target || disposed || !isCurrent()) return { skipped: true };
    const wanted = only ? new Set(only) : null;
    const index = await readIndex(target), manifest = await readManifest(), keys = (await store.listKeys()).map(String);
    const local = new Map();
    for (const key of keys) if (!wanted || wanted.has(key)) { const record = await store.get(key); if (record !== undefined && record !== null) local.set(key, record); }
    const remote = new Map(Object.values(index.entries).filter(entry => plain(entry) && typeof entry.key === 'string').map(entry => [entry.key, entry]));
    const result = { uploaded: 0, downloaded: 0, dismissed: 0, conflicts: 0, unchanged: 0, removed: 0, tombstoned: 0 };
    const rows = [], indexChanges = new Map(), arrived = [], gone = [];
    const asked = new Set([...manifest.values()].filter(row => row.pendingDelete === true).map(row => row.id));
    const forgotten = (key, at) => ({ id: key, deleted: true, at, remoteToken: null });
    const syncedRow = (key, record, remoteToken) => ({ id: key, localToken: token(record), remoteToken, ...(describe ? { base: describe(record) } : {}) });
    const current = () => !disposed && isCurrent();
    const unchanged = async key => {
      const record = await store.get(key);
      return current() && (!intents.has(key) || asked.has(key)) &&
        (local.has(key) ? record != null && token(record) === token(local.get(key)) : record == null);
    };
    const matches = (file, entry) => file?.deleted ? entry?.deleted === true && entry.at === file.deleted :
      !!entry && !entry.deleted && entryToken(file) === entryToken(entry);
    // The record can be ahead of the index after an interrupted write. Never publish a stale
    // decision with the fingerprint of a different body. Repair the index and compare again.
    const checked = async key => {
      const before = await readFile(target, key), file = before?.value;
      if (before?.exists && !matches(file, remote.get(key))) {
        if (file.deleted) indexChanges.set(slotOf(key), { key, deleted: true, at: file.deleted });
        else {
          const text = await unpack(file.body);
          if (text == null || entryToken(file) == null || await decode(text) == null) throw new Error('账户记录无法读取');
          indexChanges.set(slotOf(key), { key, token: entryToken(file), bytes: text.length });
        }
        request(key);
        throw new Error('账户记录已变更');
      }
      return before;
    };

    const upload = async (key, record, text = null) => {
      text ??= await encode(record);
      if (typeof text !== 'string') return false;
      const slot = slotOf(key), body = await pack(text, compress), before = await checked(key), stamp = token(record);
      if (!await unchanged(key)) return false;
      await target.write(slot, { version: VERSION, key, token: stamp, body }, { expectedFingerprint: before?.exists ? before.fingerprint : null, guard: current });
      indexChanges.set(slot, { key, token: stamp, bytes: text.length });
      rows.push(syncedRow(key, record, stamp));
      result.uploaded += 1;
      return true;
    };
    const download = async (key, entry, source = null) => {
      const text = source ?? await unpack((await checked(key))?.value?.body), record = typeof text === 'string' ? await decode(text, entryToken(entry)) : null;
      if (record == null || !await unchanged(key)) { result.incomplete = true; return false; }
      if (!canApply(key)) { result.incomplete = true; request(key); return false; }
      await store.put(key, record);
      const written = await store.get(key);
      if (!written || !current()) return false;
      rows.push(syncedRow(key, written, entryToken(entry)));
      arrived.push(key);
      result.downloaded += 1;
      return true;
    };

    // An upload may have ended between writing the body and publishing its index.
    // Check only explicitly opened keys. No scan of the account on startup.
    if (checkMissing && wanted) for (const key of wanted) {
      if (local.has(key) || remote.has(key) || asked.has(key) || !current()) continue;
      const doc = await readFile(target, key);
      if (!doc?.exists) {
        // No local or remote notes yet. This observed empty baseline lets two readers
        // add their first highlights independently without reviving an old deletion.
        if (combine && !manifest.has(key)) rows.push({ id: key, empty: true, base: {} });
        continue;
      }
      const file = doc.value;
      let entry = { key, deleted: true, at: file.deleted };
      if (!file.deleted) {
        const text = await unpack(file.body);
        if (text == null || entryToken(file) == null || await decode(text, entryToken(file)) == null) throw new Error('账户记录无法读取');
        entry = { key, token: entryToken(file), bytes: text.length };
      }
      indexChanges.set(slotOf(key), entry);
      remote.set(key, entry);
    }

    for (const [key, record] of local) {
      if (disposed || !isCurrent()) break;
      const entry = remote.get(key), known = manifest.get(key), localToken = token(record), remoteToken = entryToken(entry);
      try {
        // Present although its deletion was asked for: it was made again afterwards, so the request is dropped.
        if (!entry) { await upload(key, record); continue; }
        const tokens = known && !known.dismissed && !known.deleted ? rowTokens(known) : null;
        if (entry.deleted === true) {
          if (!canDelete) continue;
          const at = Number(entry.at) || 0;
          // Made again after this device handled the same tombstone: it lives.
          if (known?.deleted && known.at === entry.at) { await upload(key, record); continue; }
          if (!tokens || tokens.local !== localToken) {
            // Changed here since the last sync, or never synced: time decides. Later than the deletion, it lives.
            if (Number(order(record)) > at) { await upload(key, record); continue; }
            // Older work goes, but only once a full copy is safely kept here.
            const text = await encode(record);
            if (typeof text !== 'string') continue;
            await saveConflict(key, 'local', text);
            result.conflicts += 1;
          }
          if (!(await checked(key))?.exists) continue;
          if (!await unchanged(key)) continue;
          if (!canApply(key)) { request(key); continue; }
          await store.delete(key);
          gone.push(key); rows.push(forgotten(key, entry.at)); result.removed += 1;
          continue;
        }
        const localChanged = !tokens || tokens.local !== localToken, remoteChanged = !tokens || tokens.remote !== remoteToken;
        if (!localChanged && !remoteChanged) {
          if (describe && !known.base) rows.push(syncedRow(key, record, remoteToken));
          result.unchanged += 1; continue;
        }
        if (localChanged && !remoteChanged) { await upload(key, record); continue; }
        if (!localChanged && remoteChanged) { await download(key, entry); continue; }
        // Both sides changed since the last sync, or this is their first meeting.
        const localText = await encode(record), remoteText = await unpack((await checked(key))?.value?.body);
        if (typeof localText !== 'string' || typeof remoteText !== 'string') { result.incomplete = true; continue; }
        if (localText === remoteText) { rows.push(syncedRow(key, record, remoteToken)); result.unchanged += 1; continue; }
        result.conflicts += 1;
        const remoteRecord = await decode(remoteText, remoteToken);
        if (remoteRecord == null) { result.incomplete = true; continue; }
        const combined = combine?.(record, remoteRecord, known?.base);
        if (combined) {
          if (!await unchanged(key)) continue;
          await saveConflict(key, 'local', localText);
          await saveConflict(key, 'account', remoteText);
          if (!await unchanged(key)) continue;
          await store.put(key, combined);
          arrived.push(key);
          local.set(key, combined);
          await upload(key, combined);
          continue;
        }
        if (Number(order(record)) >= Number(order(remoteRecord))) {
          await saveConflict(key, 'account', remoteText);
          await upload(key, record, localText);
        } else {
          await saveConflict(key, 'local', localText);
          await download(key, entry, remoteText);
        }
      } catch (error) { result.incomplete = true; console.warn(`[千幕] 一份${label}本轮未同步，稍后重试`, error?.message || error); }
    }
    for (const key of new Set([...remote.keys(), ...asked])) {
      if (disposed || !isCurrent()) break;
      if (local.has(key) || (wanted && !wanted.has(key)) || (!wanted && keys.includes(key))) continue;
      const entry = remote.get(key), known = manifest.get(key), tomb = entry?.deleted === true;
      try {
        if (known?.pendingDelete && canDelete) {
          const slot = slotOf(key), before = await readFile(target, key), file = before?.value;
          if (before?.exists && !file.deleted && (entryToken(file) == null || rowTokens(known).remote !== entryToken(file))) {
            const text = await unpack(file.body), changed = text == null ? null : await decode(text, entryToken(file));
            if (changed == null || entryToken(file) == null) continue;
            // Offline deletes only apply to the observed version. A later (or undated)
            // edit survives, including a body whose index write has not completed.
            if (!Number(order(changed)) || Number(order(changed)) >= known.at) {
              if (!matches(file, entry)) indexChanges.set(slot, { key, token: entryToken(file), bytes: text.length });
              await download(key, file, text);
              continue;
            }
            await saveConflict(key, 'account', text);
            result.conflicts++;
          }
          if (!await unchanged(key)) continue;
          const at = file?.deleted || known.at;
          if (!file?.deleted) await target.write(slot, { version: VERSION, key, deleted: at }, { expectedFingerprint: before?.exists ? before.fingerprint : null, guard: current });
          if (!tomb || entry.at !== at) indexChanges.set(slot, { key, deleted: true, at });
          rows.push(forgotten(key, at)); result.tombstoned += 1;
          continue;
        }
        // Deleted on purpose somewhere: never downloaded, not even by a fresh device.
        if (tomb) { if (!(known?.deleted && known.at === entry.at)) rows.push(forgotten(key, entry.at)); continue; }
        if (!entry) continue;
        // Synced before and gone now without a request: removed on this device only. Remember that; do not bring it back, do not delete it remotely.
        if (known && !known.empty && !known.deleted) { if (!known.dismissed) { rows.push({ ...known, dismissed: true }); result.dismissed += 1; } continue; }
        await download(key, entry);
      } catch (error) { result.incomplete = true; console.warn(`[千幕] 一份${label}本轮未取回，稍后重试`, error?.message || error); }
    }
    if (!current()) return { skipped: true };
    if (indexChanges.size) {
      // Merge into whatever the index is now; a concurrent writer simply causes a retry next round.
      const latest = await readIndex(target), entries = { ...latest.entries };
      for (const [slot, entry] of indexChanges) {
        if (JSON.stringify(entries[slot]) !== JSON.stringify(index.entries[slot]) && !matches((await readFile(target, entry.key))?.value, entry)) throw new Error('账户索引已变更');
        entries[slot] = entry;
      }
      if (!current()) return { skipped: true };
      await target.write(indexSlot, { version: VERSION, entries }, { expectedFingerprint: latest.fingerprint, guard: current });
    }
    if (!current()) return { skipped: true };
    // A deletion asked for after this round read the manifest belongs to the next round; its row is left alone.
    await remember(rows.filter(row => !intents.has(row.id) || asked.has(row.id)));
    for (const key of asked) if (rows.some(row => row.id === key)) intents.delete(key);
    if (arrived.length) { try { onDownloaded(arrived); } catch { /* a view refresh must not fail the round */ } }
    if (gone.length) { try { onRemoved(gone); } catch { /* a view refresh must not fail the round */ } }
    return result;
  }

  function run(only = null) {
    if (disposed) return Promise.resolve({ skipped: true });
    if (running) {
      if (!queued) {
        const next = { keys: new Set(), all: false };
        next.promise = running.then(() => { queued = null; return run(next.all ? null : [...next.keys]); });
        queued = next;
      }
      if (!only) queued.all = true;
      else for (const key of only) queued.keys.add(key);
      return queued.promise;
    }
    running = (async () => {
      try { return await reconcile(only); }
      catch (error) { console.warn(`[千幕] ${label}同步未完成，稍后重试`, error?.message || error); return { failed: true }; }
    })().finally(() => { running = null; });
    return running;
  }
  /** Asks for a background round soon; many requests become one. With a key only that record is looked at. */
  function request(key = null, wait = delay) {
    if (disposed) return;
    if (key) pending.add(String(key)); else pendingAll = true;
    if (timer !== null) return;
    timer = schedule(() => {
      timer = null;
      const only = pendingAll ? null : [...pending];
      pending = new Set(); pendingAll = false;
      void run(only);
    }, wait);
  }
  /** Brings in a newer account copy of one record before it is used. Bounded; the caller never waits longer. */
  function refresh(key, timeoutMs = 2500) {
    if (disposed || !key) return Promise.resolve(false);
    let handle;
    return Promise.race([run([String(key)]).then(result => !result.failed && !result.skipped && !result.incomplete, () => false),
      new Promise(resolve => { handle = schedule(() => resolve(false), timeoutMs); })]).finally(() => cancel(handle));
  }
  /**
   * Carries a deletion the caller has already made locally to the account, so other devices drop the record too.
   * `registered` false: nothing was noted, the account copy stays. `pending`: noted, written on a later round.
   */
  async function remove(keys, { timeoutMs = 8000 } = {}) {
    const ids = [...new Set((Array.isArray(keys) ? keys : [keys]).filter(key => key !== null && key !== undefined && key !== '').map(String))];
    if (!ids.length) return { registered: true, synced: [], pending: [] };
    if (disposed || !canDelete) return { registered: false, synced: [], pending: ids };
    const at = Date.now();
    for (const id of ids) intents.add(id);
    try {
      const previous = await readManifest();
      await remember(ids.map(id => {
        const row = previous.get(id);
        return { id, pendingDelete: true, at: row?.pendingDelete ? row.at : at, remoteToken: rowTokens(row || {}).remote };
      }));
    }
    catch (error) {
      for (const id of ids) intents.delete(id);
      console.warn(`[千幕] ${label}的删除未能登记`, error?.message || error);
      return { registered: false, synced: [], pending: ids };
    }
    const settle = (async () => {
      await run(ids);
      const manifest = await readManifest();
      return ids.filter(id => manifest.get(id)?.deleted === true);
    })().catch(error => { console.warn(`[千幕] ${label}的删除本轮未写入账户，稍后重试`, error?.message || error); return []; });
    let handle = null;
    const synced = await Promise.race([settle, new Promise(resolve => { handle = schedule(() => resolve([]), timeoutMs); })]);
    cancel(handle);
    return { registered: true, synced, pending: ids.filter(id => !synced.includes(id)) };
  }
  /** True when the last round this device took part in left the account holding this record as it is here now. */
  async function synced(key) {
    if (!key) return false;
    const id = String(key), record = await store.get(id);
    if (record === undefined || record === null) return false;
    const row = (await readManifest()).get(id);
    if (!row || row.dismissed || row.deleted || row.pendingDelete) return false;
    const tokens = rowTokens(row);
    return tokens.remote !== null && tokens.local === token(record);
  }
  return Object.freeze({ request, refresh, run, remove, synced, slotOf, dispose() { disposed = true; cancel(timer); timer = null; } });
}
