// 千幕 · 通用二进制存储层（IndexedDB）
// 服务 TTS 音频缓存 / 收藏夹；伴读电子书模块复用（书正文/封面/会话/检索日志）。
// 与 index.js 完全解耦：不反向依赖、不读 settings，纯键值存取。
// localStorage 存不下二进制大对象，故独立走 IndexedDB；存 Blob，播放时再 createObjectURL。

const DB_NAME = 'qianmu-blobstore';
// 16 起不能回退：IndexedDB 不允许以更低版本号打开（会报 VersionError，本机资料全打不开）。回退只能是保留 16 与建仓代码的新提交。
const DB_VERSION = 16;
const STORE_AUDIO = 'audio';         // key: 缓存键   value: { blob, meta, createdAt }
const STORE_FAVORITES = 'favorites'; // key: 收藏 id  value: { blob, meta, label, createdAt }
// ── 伴读模块（v2 新增）──
const STORE_BOOKS = 'reader_books';        // key: bookId   value: { meta:{title,author,...}, fullText, chapters:[], createdAt }（重正文，懒取）
const STORE_COVERS = 'reader_covers';      // key: bookId   value: Blob（封面图）
const STORE_CHATS = 'reader_chats';        // key: bucketKey value: { messages:[], summaries:[], cursor, names, updatedAt }（陪读会话）
const READER_BOOK_RECORD_PREFIX = 'comic::';   // 同仓里按书存的漫画页稿（键 comic::书，见 features/reader/qianmu-reader-comic.js），不属于任何聊天
const STORE_RETLOG = 'reader_retlog';      // key: 自增id    value: { bookId, query, candidates:[], injected:[], at }（检索日志·环形）
// ── 伴读模块（v3 新增）──
const STORE_IMAGES = 'reader_images';      // key: `${bookId}::${n}` value: Blob（书内插图·正文占位符 ⟦img:n⟧ 引用）
// ── 伴读模块（v4 新增）──
const STORE_VECTORS = 'reader_vectors';    // key: bucketKey value: { dim, model, vecs:{ sliceId:[...] }, fps:{ sliceId:指纹 } }（切片嵌入向量·独立于会话·仅变化时写）
// ── 配音模块（v5 新增）──
const STORE_TTS_LINES = 'tts_lines';       // key: chatKey value: { lines:{contentKey:[]}, keyByMes:{mesid:contentKey}, updatedAt }
// ── 便笺模块（v6 新增）──
const STORE_NOTES = 'notes';               // key: noteId value: QianmuNote（只存 pinned=true；临时便笺留在本次页面运行态）
// ── 分镜模块（v7 新增）──
const STORE_STORYBOARD_INBOX = 'storyboard_inbox'; // namespaced metadata and bounded original-image Blob keys
const STORE_STORYBOARD_PIPELINE_LOGS = 'storyboard_pipeline_logs'; // key: pipelineId value: 已结束的完整生成流水；轻摘要仍留设置
const STORE_STORYBOARD_SNAPSHOTS = 'storyboard_snapshots'; // key: chatKey + recordId value: 阅片记录的完整精确重绘快照
const STORE_STORYBOARD_PLAN_ARCHIVES = 'storyboard_plan_archives'; // key: chatKey + planId value: 已结束分镜计划的完整重数据
// ── 动态镜头模块（v11 新增）──
const STORE_VIDEO_TASKS = 'video_tasks'; // key: taskId value: 轻量异步任务合同；不含密钥、提示词、媒体或结果外链
const STORE_VIDEO_BUDGET = 'video_budget'; // key: reservationId value: 视频费用预留/结算流水
const STORE_VIDEO_MEDIA = 'video_media'; // key: assetId value: 本地成片 Blob + 白名单元数据；不保留远端地址、密钥或提示词
const STORE_VIDEO_DRAFTS = 'video_drafts'; // key: draftId value: 动态镜头本地编辑草稿；只含稳定引用与配置
const STORE_VIDEO_TIMELINES = 'video_timelines'; // key: timelineId value: 完整影片顺序草稿；只含稳定媒体引用与播放配置
const STORE_VIDEO_POSTPRODUCTION = 'video_postproduction'; // key: timelineId value: 完整影片字幕/声轨/转场决策；不含媒体本体
// ── 伴读新内容模型（v16 新增，一次建齐）。除 reader_notes 外，S2 起才有数据 ──
const STORE_READER_DOCS = 'reader_docs';       // key: `${bookId}::d${i}` / `${bookId}::notes` / `${bookId}::legacy` value: 净化后的文档、脚注表、重新导入前的旧记录
const STORE_READER_ASSETS = 'reader_assets';   // key: `${bookId}::css::${n}` / `${bookId}::font::${n}` value: 书内样式 {text} / 字体 {blob, family, weight, style}
const STORE_READER_SOURCES = 'reader_sources'; // key: bookId value: { blob, name, type, size, sha256, importedAt } 原书文件
const STORE_READER_NOTES = 'reader_notes';     // key: bookId value: { v:1, notes:[…], updatedAt } 划线、批注、书签（随账户镜像）

const STORAGE_STORE_INFO = Object.freeze({
  [STORE_AUDIO]: { label: '语音缓存', category: 'audio', recoverable: true },
  [STORE_FAVORITES]: { label: '语音收藏', category: 'audio', recoverable: false },
  [STORE_BOOKS]: { label: '伴读书籍', category: 'reader', recoverable: false },
  [STORE_COVERS]: { label: '书籍封面', category: 'reader', recoverable: false },
  [STORE_CHATS]: { label: '伴读会话', category: 'reader', recoverable: false },
  [STORE_RETLOG]: { label: '伴读检索日志', category: 'logs', recoverable: true },
  [STORE_IMAGES]: { label: '书内插图', category: 'images', recoverable: false },
  [STORE_VECTORS]: { label: '伴读检索向量', category: 'reader', recoverable: false },
  [STORE_TTS_LINES]: { label: '台词提取缓存', category: 'cache', recoverable: true },
  [STORE_NOTES]: { label: '旧版便笺（本机）', category: 'notes', recoverable: false },
  [STORE_STORYBOARD_INBOX]: { label: '分镜待归档', category: 'images', recoverable: false },
  [STORE_STORYBOARD_PIPELINE_LOGS]: { label: '分镜详细日志', category: 'logs', recoverable: true },
  [STORE_STORYBOARD_SNAPSHOTS]: { label: '阅片重绘快照', category: 'cache', recoverable: false },
  [STORE_STORYBOARD_PLAN_ARCHIVES]: { label: '分镜历史计划', category: 'cache', recoverable: false },
  [STORE_VIDEO_TASKS]: { label: '动态镜头任务', category: 'video', recoverable: false },
  [STORE_VIDEO_BUDGET]: { label: '视频费用流水', category: 'video', recoverable: false },
  [STORE_VIDEO_MEDIA]: { label: '动态镜头成片', category: 'video', recoverable: false },
  [STORE_VIDEO_DRAFTS]: { label: '动态镜头草稿', category: 'video', recoverable: false },
  [STORE_VIDEO_TIMELINES]: { label: '影片时间线', category: 'video', recoverable: false },
  [STORE_VIDEO_POSTPRODUCTION]: { label: '影片后期分层', category: 'video', recoverable: false },
  [STORE_READER_DOCS]: { label: '书籍排版', category: 'reader', recoverable: false },
  [STORE_READER_ASSETS]: { label: '书内样式与字体', category: 'reader', recoverable: false },
  [STORE_READER_SOURCES]: { label: '原书文件', category: 'reader', recoverable: false },
  [STORE_READER_NOTES]: { label: '伴读笔记', category: 'reader', recoverable: false },
});

// ── 按 ST 账户隔离 ───────────────────────────────────────────────────────────────────────────────
// 这个库原先不带账户：同一浏览器换 ST 账户登录，读到的是同一份书、对话、成片与日志。
// 现在由入口注入「当前账户」的解析器；不搬任何数据：
//   · 升级后第一个打开千幕的账户认领现有库（库名不变），单账户用户完全无感；
//   · 其他账户各用以账户为后缀的独立新库；
//   · 账户暂时无法确认时，操作直接失败而不回落到别人的库。
// 没有注入解析器的环境（单元测试、独立脚本）沿用原库名，行为不变。认领记录放在本浏览器的 localStorage，
// 与 IndexedDB 同属一个浏览器配置；若它被单独清掉，下一个打开的账户会重新认领。
const OWNER_KEY = 'qianmu.blobstore.owner.v1';
let accountResolver = null, ownerStorage = null, blockedHandler = null;
// onBlocked：升级库版本时别的标签页还开着旧版本连接，打开会一直等到它们关掉；宿主借此提示用户。
export function configureBlobStoreAccount({ resolveNamespace, storage, onBlocked } = {}) {
  accountResolver = typeof resolveNamespace === 'function' ? resolveNamespace : null;
  ownerStorage = storage || null;
  blockedHandler = typeof onBlocked === 'function' ? onBlocked : null;
  dbPromises.clear();
}
export function blobStoreDatabaseName(namespace, storage = ownerStorage ?? globalThis.localStorage) {
  const account = String(namespace || '');
  if (!account) throw new Error('当前 ST 账户未确认，本机资料暂不可用');
  let owner = null;
  try { owner = storage?.getItem(OWNER_KEY) || null; } catch { owner = null; }
  if (!owner) {
    try { storage?.setItem(OWNER_KEY, account); owner = storage?.getItem(OWNER_KEY) || null; } catch { owner = null; }
    // 认领写不进去（存储被禁用）时不能假装认领成功，否则每个账户都会各自「认领」同一个库。
    if (owner !== account) return `${DB_NAME}::${account}`;
  }
  return owner === account ? DB_NAME : `${DB_NAME}::${account}`;
}

const dbPromises = new Map();

async function openDB() {
  const name = accountResolver ? blobStoreDatabaseName(await accountResolver()) : DB_NAME;
  const opened = dbPromises.get(name);
  if (opened) return opened;
  const dbPromise = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(name, DB_VERSION); }
    catch (e) { dbPromises.delete(name); reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUDIO)) db.createObjectStore(STORE_AUDIO);
      if (!db.objectStoreNames.contains(STORE_FAVORITES)) db.createObjectStore(STORE_FAVORITES);
      if (!db.objectStoreNames.contains(STORE_BOOKS)) db.createObjectStore(STORE_BOOKS);
      if (!db.objectStoreNames.contains(STORE_COVERS)) db.createObjectStore(STORE_COVERS);
      if (!db.objectStoreNames.contains(STORE_CHATS)) db.createObjectStore(STORE_CHATS);
      if (!db.objectStoreNames.contains(STORE_RETLOG)) db.createObjectStore(STORE_RETLOG, { autoIncrement: true });
      if (!db.objectStoreNames.contains(STORE_IMAGES)) db.createObjectStore(STORE_IMAGES);
      if (!db.objectStoreNames.contains(STORE_VECTORS)) db.createObjectStore(STORE_VECTORS);
      if (!db.objectStoreNames.contains(STORE_TTS_LINES)) db.createObjectStore(STORE_TTS_LINES);
      if (!db.objectStoreNames.contains(STORE_NOTES)) db.createObjectStore(STORE_NOTES);
      if (!db.objectStoreNames.contains(STORE_STORYBOARD_INBOX)) db.createObjectStore(STORE_STORYBOARD_INBOX);
      if (!db.objectStoreNames.contains(STORE_STORYBOARD_PIPELINE_LOGS)) db.createObjectStore(STORE_STORYBOARD_PIPELINE_LOGS);
      if (!db.objectStoreNames.contains(STORE_STORYBOARD_SNAPSHOTS)) db.createObjectStore(STORE_STORYBOARD_SNAPSHOTS);
      if (!db.objectStoreNames.contains(STORE_STORYBOARD_PLAN_ARCHIVES)) db.createObjectStore(STORE_STORYBOARD_PLAN_ARCHIVES);
      if (!db.objectStoreNames.contains(STORE_VIDEO_TASKS)) db.createObjectStore(STORE_VIDEO_TASKS);
      if (!db.objectStoreNames.contains(STORE_VIDEO_BUDGET)) db.createObjectStore(STORE_VIDEO_BUDGET);
      if (!db.objectStoreNames.contains(STORE_VIDEO_MEDIA)) db.createObjectStore(STORE_VIDEO_MEDIA);
      if (!db.objectStoreNames.contains(STORE_VIDEO_DRAFTS)) db.createObjectStore(STORE_VIDEO_DRAFTS);
      if (!db.objectStoreNames.contains(STORE_VIDEO_TIMELINES)) db.createObjectStore(STORE_VIDEO_TIMELINES);
      if (!db.objectStoreNames.contains(STORE_VIDEO_POSTPRODUCTION)) db.createObjectStore(STORE_VIDEO_POSTPRODUCTION);
      for (const name of [STORE_READER_DOCS, STORE_READER_ASSETS, STORE_READER_SOURCES, STORE_READER_NOTES]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // 以后别的标签页要升级时，这边主动让出连接，免得挡住它；下次用到时按新版本重开。
      const forget = () => { if (dbPromises.get(name) === dbPromise) dbPromises.delete(name); };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;   // 浏览器自己断开（存储进程重启、切后台被回收）：下次用到时重开
      dbPromise.opened = db;
      resolve(db);
    };
    // 被挡住时请求仍在等，其他标签页关掉后会自己继续；这里只通知宿主。
    req.onblocked = () => {
      if (!blockedHandler) { console.warn('[千幕] 本机资料库升级被其他标签页挡住，关掉或刷新它们后会继续。'); return; }
      try { blockedHandler(); } catch (error) { console.warn('[千幕] 资料库升级提示失败', error); }
    };
    req.onerror = () => { dbPromises.delete(name); reject(req.error); };
  });
  dbPromises.set(name, dbPromise);
  return dbPromise;
}

// 把单个 IDBRequest 包成 Promise
function reqP(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function store(name, mode) {
  const db = await openDB();
  try { return db.transaction(name, mode).objectStore(name); }
  catch (error) {
    if (!connectionLost(error)) throw error;
    dropConnection(db);
    return (await openDB()).transaction(name, mode).objectStore(name);
  }
}
// 连接已断（不是数据有问题）：扔掉这条连接重开一次就好。
const connectionLost = (error) => error?.name === 'InvalidStateError' || error?.name === 'UnknownError';
function dropConnection(db) {
  dbPromises.forEach((promise, name) => { if (promise.opened === db) dbPromises.delete(name); });
  try { db.close(); } catch (_) {}
}
// 只读一条：读到一半断线时重来一次。
async function readOne(name, key) {
  try { return await reqP((await store(name, 'readonly')).get(key)); }
  catch (error) {
    if (!connectionLost(error)) throw error;
    return reqP((await store(name, 'readonly')).get(key));
  }
}

// ── 音频缓存 ──────────────────────────────────────────────

export async function putAudio(key, blob, meta) {
  const s = await store(STORE_AUDIO, 'readwrite');
  await reqP(s.put({ blob, meta: meta || {}, createdAt: Date.now() }, key));
  return key;
}

export async function getAudio(key) {
  const s = await store(STORE_AUDIO, 'readonly');
  return reqP(s.get(key));
}

export async function hasAudio(key) {
  const s = await store(STORE_AUDIO, 'readonly');
  const k = await reqP(s.getKey ? s.getKey(key) : s.get(key));
  return k !== undefined && k !== null;
}

export async function deleteAudio(key) {
  const s = await store(STORE_AUDIO, 'readwrite');
  await reqP(s.delete(key));
}

export async function clearAudioCache() {
  const s = await store(STORE_AUDIO, 'readwrite');
  await reqP(s.clear());
}

// ── 配音：台词提取缓存 ──────────────────────────────────────
// 台词文本不再全量塞进聊天 metadata；按聊天分桶存在本机 IndexedDB，避免长聊天每次保存都重复序列化。
export async function putTtsLineCache(chatKey, record) {
  const s = await store(STORE_TTS_LINES, 'readwrite');
  await reqP(s.put({ ...record, updatedAt: Date.now() }, String(chatKey || 'default')));
  return chatKey;
}

export async function getTtsLineCache(chatKey) {
  const s = await store(STORE_TTS_LINES, 'readonly');
  return reqP(s.get(String(chatKey || 'default')));
}

export async function deleteTtsLineCache(chatKey) {
  const s = await store(STORE_TTS_LINES, 'readwrite');
  await reqP(s.delete(String(chatKey || 'default')));
}

// 缓存上限裁剪：按 createdAt 保留最新 maxEntries 条，其余删除（近似 LRU）
// 裁剪音频缓存到 maxEntries 条。source 传入时只统计/裁剪该来源的条目
// （meta.source==='coread' 为伴读语音·其余/无标记视作配音 tts）——两套缓存各计各的、互不吃对方额度。
export async function pruneAudio(maxEntries, source = null) {
  if (!maxEntries || maxEntries < 1) return;
  const s = await store(STORE_AUDIO, 'readwrite');
  const match = (v) => {
    const src = (v && v.meta && v.meta.source) || 'tts';
    if (source == null) return true;              // 不分来源：全量（旧行为·向后兼容）
    if (source === 'tts') return src !== 'coread'; // 配音额度：非 coread 都算
    return src === source;                          // 指定来源：精确匹配
  };
  const entries = [];
  await new Promise((resolve, reject) => {
    const cur = s.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) { resolve(); return; }
      if (match(c.value)) entries.push({ key: c.key, createdAt: (c.value && c.value.createdAt) || 0 });
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  });
  if (entries.length <= maxEntries) return;
  entries.sort((a, b) => b.createdAt - a.createdAt); // 新→旧
  const doomed = entries.slice(maxEntries);
  for (const e of doomed) await reqP(s.delete(e.key));
}

// 列出全部音频缓存（含 blob）：用于导出。返回 [{ key, blob, meta, createdAt }]
export async function listAudio() {
  const s = await store(STORE_AUDIO, 'readonly');
  const out = [];
  await new Promise((resolve, reject) => {
    const cur = s.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) { resolve(); return; }
      const v = c.value || {};
      out.push({ key: c.key, blob: v.blob, meta: v.meta || {}, createdAt: v.createdAt || 0 });
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  });
  return out;
}

// 批量写入音频缓存（用于导入）：entries=[{ key, blob, meta, createdAt }]，已存在的 key 跳过（不覆盖本地新生成的）。
// 返回 { added, skipped }
export async function bulkPutAudio(entries) {
  let added = 0, skipped = 0;
  if (!Array.isArray(entries) || !entries.length) return { added, skipped };
  const s = await store(STORE_AUDIO, 'readwrite');
  for (const e of entries) {
    if (!e || !e.key || !e.blob) { skipped++; continue; }
    const existing = await reqP(s.getKey ? s.getKey(e.key) : s.get(e.key));
    if (existing !== undefined && existing !== null) { skipped++; continue; }
    await reqP(s.put({ blob: e.blob, meta: e.meta || {}, createdAt: e.createdAt || Date.now() }, e.key));
    added++;
  }
  return { added, skipped };
}

// ── 收藏夹 ────────────────────────────────────────────────

export async function addFavorite(favId, blob, meta, label) {
  const s = await store(STORE_FAVORITES, 'readwrite');
  await reqP(s.put({ blob, meta: meta || {}, label: label || '', createdAt: Date.now() }, favId));
  return favId;
}

// Import must never replace an existing original or report an aborted request as saved.
export async function importFavorite(favId, blob, meta, label, {check = () => {}} = {}) {
  check();
  if (!blobStoreAvailable()) throw new Error('语音收藏存储不可用，未导入。');
  const db = await openDB();
  check();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_FAVORITES, 'readwrite');
    const error = event => event?.target?.error || transaction.error || new Error('语音收藏未能完成保存。');
    transaction.oncomplete = resolve;
    transaction.onerror = event => reject(error(event));
    transaction.onabort = event => reject(error(event));
    transaction.objectStore(STORE_FAVORITES).add({blob, meta:meta || {}, label:label || '', createdAt:Date.now()}, favId);
  });
  return favId;
}

// Writes a favourite exactly as given, keeping its original time (used when a favourite arrives from the account mirror).
export async function restoreFavorite(favId, record) {
  const s = await store(STORE_FAVORITES, 'readwrite');
  await reqP(s.put({ blob: record.blob, meta: record.meta || {}, label: record.label || '', createdAt: Number(record.createdAt) || Date.now() }, favId));
  return favId;
}

export async function getFavorite(favId) {
  const s = await store(STORE_FAVORITES, 'readonly');
  return reqP(s.get(favId));
}

export async function hasFavorite(favId) {
  const s = await store(STORE_FAVORITES, 'readonly');
  const k = await reqP(s.getKey ? s.getKey(favId) : s.get(favId));
  return k !== undefined && k !== null;
}

// 只修改收藏标题/分类等轻元数据，保留原 Blob 与收藏时间。
export async function updateFavorite(favId, patch = {}) {
  const s = await store(STORE_FAVORITES, 'readwrite');
  const current = await reqP(s.get(favId));
  if (!current) return false;
  const next = {
    ...current,
    meta: patch.meta === undefined ? (current.meta || {}) : (patch.meta || {}),
    label: patch.label === undefined ? (current.label || '') : (patch.label || ''),
    createdAt: current.createdAt || Date.now(),
  };
  await reqP(s.put(next, favId));
  return true;
}

export async function removeFavorite(favId) {
  const s = await store(STORE_FAVORITES, 'readwrite');
  await reqP(s.delete(favId));
}

// 列出收藏（含 blob，便于直接播放）。返回 [{ id, blob, meta, label, createdAt }]
export async function listFavorites({requireCommit = false} = {}) {
  if (requireCommit && !blobStoreAvailable()) throw new Error('语音收藏储存不可用，未读取备份目录。');
  const s = await store(STORE_FAVORITES, 'readonly');
  const out = [];
  await new Promise((resolve, reject) => {
    if (requireCommit) {
      s.transaction.oncomplete = resolve;
      s.transaction.onerror = () => reject(s.transaction.error || new Error('语音收藏目录读取失败。'));
      s.transaction.onabort = () => reject(s.transaction.error || new Error('语音收藏目录读取中止。'));
    }
    const cur = s.openCursor();
    cur.onsuccess = () => {
      try {
      const c = cur.result;
      if (!c) { if (!requireCommit) resolve(); return; }
      const v = c.value || {};
      out.push({ id: c.key, blob: v.blob, meta: v.meta || {}, label: v.label || '', createdAt: v.createdAt || 0 });
      c.continue();
      } catch (error) { reject(error); }
    };
    cur.onerror = () => reject(cur.error);
  });
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

// 探活：环境是否支持 IndexedDB（个别隐私模式/旧内核可能没有）
export function blobStoreAvailable() {
  try { return typeof indexedDB !== 'undefined' && !!indexedDB; }
  catch (_) { return false; }
}

// ── 伴读：书籍正文（重，懒取）────────────────────────────────
// Backup and maintenance reads must not publish results from an aborted transaction.
export function createReaderPackageReader({check = () => {}} = {}) {
  const get = async (name, key) => {
    check();
    if (!blobStoreAvailable()) throw new Error('伴读存储不可用，未读取备份原件。');
    const db = await openDB();
    check();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(name, 'readonly');
      const failure = event => event?.target?.error || transaction.error || new Error('伴读原件读取未能完成。');
      transaction.onerror = event => reject(failure(event));
      transaction.onabort = event => reject(failure(event));
      const request = transaction.objectStore(name).get(key);
      transaction.oncomplete = () => { try { check(); resolve(request.result); } catch (error) { reject(error); } };
    });
  };
  const scan = async (name, project, keysOnly = false) => {
    check();
    if (!blobStoreAvailable()) throw new Error('伴读存储不可用，未读取备份目录。');
    const db = await openDB();
    check();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(name, 'readonly'), result = [];
      const storage = transaction.objectStore(name);
      let scanError;
      const failure = event => scanError || event?.target?.error || transaction.error || new Error('伴读目录扫描未能完成。');
      transaction.onerror = event => reject(failure(event));
      transaction.onabort = event => reject(failure(event));
      transaction.oncomplete = () => { try { check(); resolve(result); } catch (error) { reject(error); } };
      const request = keysOnly ? storage.openKeyCursor() : storage.openCursor();
      request.onsuccess = () => {
        try {
          check();
          const cursor = request.result;
          if (!cursor) return;
          result.push(project(cursor.key, keysOnly ? undefined : cursor.value));
          cursor.continue();
        } catch (error) {
          scanError = error;
          try { transaction.abort(); } catch (_) { reject(error); }
        }
      };
    });
  };
  // 某本书在某个附属仓里的全部条目（键以 `${bookId}::` 开头）：[{key, value}]，同一事务里读完。
  const scanPrefix = async (name, bookId) => {
    check();
    if (!blobStoreAvailable()) throw new Error('伴读存储不可用，未读取备份原件。');
    const db = await openDB();
    check();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(name, 'readonly'), result = [];
      const failure = event => event?.target?.error || transaction.error || new Error('伴读原件读取未能完成。');
      transaction.onerror = event => reject(failure(event));
      transaction.onabort = event => reject(failure(event));
      transaction.oncomplete = () => { try { check(); resolve(result); } catch (error) { reject(error); } };
      const request = transaction.objectStore(name).openCursor(IDBKeyRange.bound(`${bookId}::`, `${bookId}::￿`));
      request.onsuccess = () => { const cursor = request.result; if (!cursor) return; result.push({ key: String(cursor.key), value: cursor.value }); cursor.continue(); };
    });
  };
  return {
    getBook: key => get(STORE_BOOKS, key), getCover: key => get(STORE_COVERS, key),
    listBookIds: () => scan(STORE_BOOKS, key => key, true),
    getReaderChat: key => get(STORE_CHATS, key), getReaderVectors: key => get(STORE_VECTORS, key),
    listReaderChatKeys: () => scan(STORE_CHATS, key => key, true),
    listReaderImages: () => scan(STORE_IMAGES, (key, blob) => ({key:String(key), blob})),
    listReaderVectorKeys: () => scan(STORE_VECTORS, key => key, true),
    getReaderNotes: key => get(STORE_READER_NOTES, key),
    getSource: key => get(STORE_READER_SOURCES, key),
    listDocs: bookId => scanPrefix(STORE_READER_DOCS, bookId),
    listAssets: bookId => scanPrefix(STORE_READER_ASSETS, bookId),
    listAudio: () => scan(STORE_AUDIO, (key, value) => ({key,blob:value?.blob,meta:value?.meta || {},createdAt:value?.createdAt || 0})),
    listRetLog: async () => (await scan(STORE_RETLOG, (id, value) => ({id,...(value || {})}))).sort((a,b)=>(b.at || 0)-(a.at || 0)),
  };
}

// Import-only adapter. Daily reader writes retain their existing public behavior.
export function createReaderPackageWriter({check = () => {}} = {}) {
  const put = async (name, key, value, companions = []) => {
    check();
    if (!blobStoreAvailable()) throw new Error('伴读存储不可用，未写入。');
    const db = await openDB();
    check();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction([name, ...companions.map(([storeName]) => storeName)], 'readwrite');
      let writeError;
      const failure = event => writeError || event?.target?.error || transaction.error || new Error('伴读数据未能完成保存。');
      transaction.oncomplete = resolve;
      transaction.onerror = event => reject(failure(event));
      transaction.onabort = event => reject(failure(event));
      try {
        for (const [storeName, record] of [[name, value], ...companions]) {
          check();
          const request = transaction.objectStore(storeName).put(record, key);
          // Request success is still before commit: a stale page can preserve the old originals here.
          request.onsuccess = () => {
            try { check(); }
            catch (error) { writeError = error; try { transaction.abort(); } catch (_) { reject(error); } }
          };
        }
      } catch (error) { writeError = error; try { transaction.abort(); } catch (_) { reject(error); } }
    });
    return key;
  };
  return {
    putBook: (key, record) => put(STORE_BOOKS, key, {...record, savedAt:Date.now()}),
    // Book and supplied cover either both commit or both keep the recipient's originals.
    // A missing cover in an old pack does not delete the existing local cover.
    putBookWithCover: (key, record, cover) => put(STORE_BOOKS, key, {...record, savedAt:Date.now()}, cover ? [[STORE_COVERS, stampedCover(cover)]] : []),
    putCover: (key, blob) => put(STORE_COVERS, key, stampedCover(blob)),
    putReaderChat: (key, record) => put(STORE_CHATS, key, {...record, updatedAt:Date.now()}),
    putReaderImageByKey: (key, blob) => put(STORE_IMAGES, String(key), blob),
    putReaderVectors: (key, record) => put(STORE_VECTORS, key, {...record, updatedAt:Date.now()}),
    // 恢复出来的笔记算作此刻写入：账户里较旧的一份进冲突留底，不把刚恢复的覆盖掉。
    putReaderNotes: (key, record) => put(STORE_READER_NOTES, String(key), {...record, updatedAt:Date.now()}),
    putReaderDoc: (key, value) => put(STORE_READER_DOCS, String(key), value),
    putReaderAsset: (key, value) => put(STORE_READER_ASSETS, String(key), value),
    putReaderSource: (key, value) => put(STORE_READER_SOURCES, String(key), value),
    async bulkPutAudio(entries, {onProgress = () => {}} = {}) {
      check();
      if (!blobStoreAvailable()) throw new Error('伴读存储不可用，未导入音频。');
      const db = await openDB();
      check();
      const result = {added:0, skipped:0, failed:0};
      for (const entry of entries) {
        check();
        try {
          const added = await new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE_AUDIO, 'readwrite');
            const audio = transaction.objectStore(STORE_AUDIO);
            let inserted = false, guardError;
            const failure = event => guardError || event?.target?.error || transaction.error || new Error('伴读音频未能完成保存。');
            transaction.oncomplete = () => resolve(inserted);
            transaction.onerror = event => reject(failure(event));
            transaction.onabort = event => reject(failure(event));
            const lookup = audio.getKey(entry.key);
            lookup.onsuccess = () => {
              try {
                check();
                if (lookup.result !== undefined) return;
                const write = audio.add({blob:entry.blob, meta:entry.meta || {}, createdAt:entry.createdAt || Date.now()}, entry.key);
                write.onsuccess = () => {
                  try { check(); }
                  catch (error) { guardError = error; try { transaction.abort(); } catch (_) { reject(error); } }
                };
                inserted = true;
              } catch (error) { guardError = error; try { transaction.abort(); } catch (_) { reject(error); } }
            };
          });
          result[added ? 'added' : 'skipped']++;
        } catch (error) { check(); result.failed++; }
        // Publish committed progress before checking whether the next row may start.
        onProgress({...result});
        check();
      }
      return result;
    },
    async pushRetLog(record, maxEntries = 50) {
      check();
      if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) throw new Error('检索记录保留数量无效，未导入。');
      if (!blobStoreAvailable()) throw new Error('伴读存储不可用，未导入检索记录。');
      const db = await openDB();
      check();
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_RETLOG, 'readwrite');
        const logs = transaction.objectStore(STORE_RETLOG);
        let guardError;
        const failure = event => guardError || event?.target?.error || transaction.error || new Error('检索记录未能完成保存。');
        transaction.oncomplete = resolve;
        transaction.onerror = event => reject(failure(event));
        transaction.onabort = event => reject(failure(event));
        try {
          logs.add({...record, at:record?.at || Date.now()});
          const lookup = logs.getAllKeys();
          lookup.onsuccess = () => {
            try {
              check();
              // Keep the existing insertion-order ring; insertion and trimming commit together.
              for (const key of lookup.result.slice(0, Math.max(0, lookup.result.length - maxEntries))) logs.delete(key);
            } catch (error) { guardError = error; try { transaction.abort(); } catch (_) { reject(error); } }
          };
        } catch (error) { guardError = error; try { transaction.abort(); } catch (_) { reject(error); } }
      });
    },
  };
}

// 轻重分离：书架列表只读 settings 里的轻元数据（标量长度/标题等），正文仅在打开阅读器时按 id 取。

export async function putBook(bookId, record) {
  const s = await store(STORE_BOOKS, 'readwrite');
  await reqP(s.put({ ...record, savedAt: Date.now() }, bookId));
  return bookId;
}

export async function getBook(bookId) {
  const s = await store(STORE_BOOKS, 'readonly');
  return reqP(s.get(bookId));
}

// 书记录上的附带几项（漫画的图片尺寸与裁边缓存 comicPages）：同一事务里读改写，不动正文与 savedAt。没有这本书时返回 false。
export async function patchBookRecord(bookId, patch = {}) {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOKS, 'readwrite'), target = tx.objectStore(STORE_BOOKS);
  let found = false;
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(found);
    tx.onerror = () => reject(tx.error || new Error('书记录保存未完成'));
    tx.onabort = () => reject(tx.error || new Error('书记录保存被中止'));
    const request = target.get(bookId);
    request.onsuccess = () => {
      const current = request.result;
      if (!current) return;
      found = true;
      target.put({ ...current, ...patch }, bookId);
    };
  });
}

// 编辑书名/作者只更新已存在的正文记录；不以弹窗打开时的旧副本覆盖新正文。
// isCurrent 由调用方提供同步身份检查；updated 表示事务已提交，不代表当前 UI 仍归原编辑者所有。
export async function updateBookMetadata(bookId, patch = {}, { isCurrent = () => true } = {}) {
  if (typeof bookId !== 'string' || !bookId.trim() || typeof patch?.title !== 'string' || !patch.title.trim()
    || (patch.author !== undefined && typeof patch.author !== 'string')) {
    throw new TypeError('书名和作者格式无效');
  }
  const title = patch.title.trim().slice(0, 120), author = (patch.author || '').trim().slice(0, 80);
  if (!isCurrent()) return { status: 'stale' };
  const db = await openDB();
  if (!isCurrent()) return { status: 'stale' };
  const transaction = db.transaction(STORE_BOOKS, 'readwrite');
  return new Promise((resolve, reject) => {
    let result = { status: 'missing' }, failure;
    const error = () => failure || transaction.error || new Error('书籍信息保存未完成');
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(error());
    transaction.onabort = () => result.status === 'stale' && !failure ? resolve(result) : reject(error());
    const abort = cause => {
      failure = cause;
      try { transaction.abort(); } catch (_) { reject(cause); }
    };
    const stale = () => {
      if (isCurrent()) return false;
      result = { status: 'stale' };
      transaction.abort();
      return true;
    };
    try {
      const target = transaction.objectStore(STORE_BOOKS), request = target.get(bookId);
      request.onsuccess = () => {
        try {
          if (stale()) return;
          const current = request.result;
          if (!current) return;
          const write = target.put({ ...current, meta: { ...current.meta, title, author }, savedAt: Date.now() }, bookId);
          result = { status: 'updated', title, author };
          write.onsuccess = () => { try { stale(); } catch (cause) { abort(cause); } };
        } catch (cause) { abort(cause); }
      };
    } catch (cause) { abort(cause); }
  });
}

export async function deleteBook(bookId) {
  const s = await store(STORE_BOOKS, 'readwrite');
  await reqP(s.delete(bookId));
  try { const c = await store(STORE_COVERS, 'readwrite'); await reqP(c.delete(bookId)); } catch (_) {}
}

// Destructive shelf removal is one transaction, not a series of successful requests.
// The synchronous archive callback sees the latest bucket under the same write lock.
export async function deleteReaderBookData(bookId, { deleteMemory = false, archiveSlices, sliceSchemaVersion, isCurrent = () => true } = {}) {
  if (typeof bookId !== 'string' || !bookId.trim() || (!deleteMemory && typeof archiveSlices !== 'function')) {
    throw new TypeError('书籍清理参数无效');
  }
  if (!isCurrent()) return { status: 'stale' };
  const db = await openDB();
  if (!isCurrent()) return { status: 'stale' };
  const stores = [STORE_BOOKS, STORE_COVERS, STORE_IMAGES, STORE_CHATS, STORE_READER_DOCS, STORE_READER_ASSETS, STORE_READER_SOURCES, STORE_READER_NOTES, ...(deleteMemory ? [STORE_VECTORS] : [])];
  const tx = db.transaction(stores, 'readwrite');
  return new Promise((resolve, reject) => {
    let stale = false, failure;
    const counts = { books: 0, covers: 0, images: 0, conversations: 0, buckets: 0, vectors: 0, docs: 0, assets: 0, sources: 0, notes: 0 };
    // 删除记忆时实际删掉的档案键（含 comic::书），供账户端一并删除。
    const chatKeys = [];
    const error = () => failure || tx.error || new Error('书籍资源清理未提交');
    tx.oncomplete = () => resolve({ status: 'committed', counts, chatKeys });
    tx.onerror = () => { if (!stale || failure) reject(error()); };
    tx.onabort = () => stale && !failure ? resolve({ status: 'stale' }) : reject(error());
    const abort = cause => { failure = cause; try { tx.abort(); } catch (_) { reject(cause); } };
    const guard = () => {
      if (isCurrent()) return true;
      stale = true; tx.abort(); return false;
    };
    const watch = request => { request.onsuccess = () => { try { guard(); } catch (cause) { abort(cause); } }; };
    const exact = (storeName, field) => {
      const target = tx.objectStore(storeName), request = target.getKey(bookId);
      request.onsuccess = () => {
        try { if (guard() && request.result !== undefined) { counts[field]++; watch(target.delete(bookId)); } }
        catch (cause) { abort(cause); }
      };
    };
    const scan = (storeName, field, matches) => {
      // Key cursors avoid loading image Blobs and vector arrays merely to delete them.
      const target = tx.objectStore(storeName);
      const range = [STORE_IMAGES, STORE_READER_DOCS, STORE_READER_ASSETS].includes(storeName) ? IDBKeyRange.bound(`${bookId}::`, `${bookId}::\uffff`) : undefined;
      const request = target.openKeyCursor(range);
      request.onsuccess = () => {
        try {
          if (!guard()) return;
          const cursor = request.result;
          if (!cursor) return;
          if (typeof cursor.key === 'string' && matches(cursor.key)) {
            // 漫画页稿（comic::书）不是对话档案：保留记忆时原样留下，删除记忆时一并删掉但不计入档案数。
            const bookRecord = storeName === STORE_CHATS && cursor.key.startsWith(READER_BOOK_RECORD_PREFIX);
            if (bookRecord) { if (deleteMemory) { watch(target.delete(cursor.key)); chatKeys.push(cursor.key); } }
            else if (storeName === STORE_CHATS && !deleteMemory) {
              const key = cursor.key, read = target.get(key);
              read.onsuccess = () => {
                try {
                  if (!guard() || !read.result) return;
                  const rec = read.result, slices = archiveSlices(rec.slices || [], bookId, key);
                  if (!Array.isArray(slices)) throw new TypeError('记忆归档必须同步返回切片');
                  if (rec.messages?.length || rec.assistantMessages?.length) counts.conversations++;
                  watch(target.put({ ...rec, messages: [], assistantMessages: [], slices, cursor: 0, summaryFloor: 0,
                    lastInjected: null, sliceSchemaVersion, updatedAt: Date.now() }, key));
                } catch (cause) { abort(cause); }
              };
            } else { watch(target.delete(cursor.key)); counts[field]++; if (storeName === STORE_CHATS) chatKeys.push(cursor.key); }
          }
          cursor.continue();
        } catch (cause) { abort(cause); }
      };
    };
    try {
      exact(STORE_BOOKS, 'books'); exact(STORE_COVERS, 'covers');
      exact(STORE_READER_SOURCES, 'sources'); exact(STORE_READER_NOTES, 'notes');
      scan(STORE_IMAGES, 'images', key => key.startsWith(`${bookId}::`));
      scan(STORE_READER_DOCS, 'docs', key => key.startsWith(`${bookId}::`));
      scan(STORE_READER_ASSETS, 'assets', key => key.startsWith(`${bookId}::`));
      scan(STORE_CHATS, 'buckets', key => key.endsWith(`::${bookId}`));
      if (deleteMemory) scan(STORE_VECTORS, 'vectors', key => key.endsWith(`::${bookId}`));
    } catch (cause) { abort(cause); }
  });
}

export async function listBookIds() {
  return createReaderPackageReader().listBookIds();
}

// ── 伴读新导入（S2）：先写附属仓，书记录最后写；书记录写成才算导入成功 ──
// docs：[[`${bookId}::d${i}` | `${bookId}::notes`, value]]；assets：[[`${bookId}::css::n` | `${bookId}::font::n`, value]]；
// images：[{n, blob}]；source：{blob, name, type, size, sha256, importedAt}；cover：Blob | null。
// 中途失败：已写的附属条目按书的键前缀删掉（书记录还没写，这本书从没出现过），再把错误抛给调用方。
const IMPORT_IMAGE_BATCH = 24;
function putAll(db, storeName, entries) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(`${storeName} write failed`));
    tx.onabort = () => reject(tx.error || new Error(`${storeName} write aborted`));
    const target = tx.objectStore(storeName);
    for (const [key, value] of entries) target.put(value, key);
  });
}
async function removeImportedParts(db, bookId) {
  await new Promise((resolve, reject) => {
    const stores = [STORE_READER_DOCS, STORE_READER_ASSETS, STORE_IMAGES, STORE_READER_SOURCES, STORE_COVERS];
    const tx = db.transaction([STORE_BOOKS, ...stores], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('import cleanup aborted'));
    const check = tx.objectStore(STORE_BOOKS).getKey(bookId);
    check.onsuccess = () => {
      if (check.result !== undefined) return;   // 书记录在：不是这次导入半途留下的，不动
      const range = IDBKeyRange.bound(`${bookId}::`, `${bookId}::￿`);
      for (const name of [STORE_READER_DOCS, STORE_READER_ASSETS, STORE_IMAGES]) tx.objectStore(name).delete(range);
      tx.objectStore(STORE_READER_SOURCES).delete(bookId);
      tx.objectStore(STORE_COVERS).delete(bookId);
    };
  });
}
export async function writeImportedBook(bookId, { record, docs = [], assets = [], images = [], source = null, cover = null }, { onProgress = () => {} } = {}) {
  if (typeof bookId !== 'string' || !bookId || !record || record.format !== 2) throw new TypeError('书记录无效');
  const prefix = `${bookId}::`;
  if ([...docs, ...assets].some(([key]) => typeof key !== 'string' || !key.startsWith(prefix))) throw new TypeError('附属条目的键不属于这本书');
  const db = await openDB();
  try {
    if (docs.length) await putAll(db, STORE_READER_DOCS, docs);
    if (assets.length) await putAll(db, STORE_READER_ASSETS, assets);
    for (let i = 0; i < images.length; i += IMPORT_IMAGE_BATCH) {
      await putAll(db, STORE_IMAGES, images.slice(i, i + IMPORT_IMAGE_BATCH).map(({ n, blob }) => [imageKey(bookId, n), blob]));
      onProgress({ images: Math.min(images.length, i + IMPORT_IMAGE_BATCH), total: images.length });
    }
    if (source) await putAll(db, STORE_READER_SOURCES, [[bookId, source]]);
    if (cover) await putAll(db, STORE_COVERS, [[bookId, stampedCover(cover)]]);
    await putAll(db, STORE_BOOKS, [[bookId, { ...record, savedAt: Date.now() }]]);
  } catch (error) {
    try { await removeImportedParts(db, bookId); }
    catch (cleanupError) { console.warn('[qianmu] reader import cleanup failed', cleanupError); }
    throw error;
  }
  return bookId;
}

// ── 重新导入（方案 6.2）：书内图按新编号先写（不与旧书的图撞号）；然后一个事务里：删掉这本书旧的排版文档与样式字体、
// 写新的、把旧书记录拷到 `${bookId}::legacy`、写原书文件与封面、最后写新书记录。事务没提交就什么都没换，旧书照常能读。
// legacy：{ v, savedAt, record（旧书记录）, images（旧记录用到的图号） }。上一份拷贝里、旧记录已不用的图一并删掉。
// expectSavedAt：书记录在这期间被改过（另一个标签页）就放弃，报 READER_BOOK_CHANGED。
export async function writeReimportedBook(bookId, { record, docs = [], assets = [], images = [], source = null, cover = null }, { legacy, expectSavedAt = null } = {}) {
  if (typeof bookId !== 'string' || !bookId || !record || record.format !== 2 || !legacy?.record) throw new TypeError('书记录无效');
  const prefix = `${bookId}::`;
  if ([...docs, ...assets].some(([key]) => typeof key !== 'string' || !key.startsWith(prefix))) throw new TypeError('附属条目的键不属于这本书');
  const db = await openDB();
  const written = [];
  try {
    for (let i = 0; i < images.length; i += IMPORT_IMAGE_BATCH) {
      const batch = images.slice(i, i + IMPORT_IMAGE_BATCH);
      await putAll(db, STORE_IMAGES, batch.map(({ n, blob }) => [imageKey(bookId, n), blob]));
      written.push(...batch.map(({ n }) => n));
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_BOOKS, STORE_READER_DOCS, STORE_READER_ASSETS, STORE_READER_SOURCES, STORE_COVERS, STORE_IMAGES], 'readwrite');
      let failure = null;
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(failure || tx.error || new Error('reimport write failed'));
      tx.onabort = () => reject(failure || tx.error || new Error('reimport write aborted'));
      const books = tx.objectStore(STORE_BOOKS), docStore = tx.objectStore(STORE_READER_DOCS);
      const current = books.get(bookId), aiRecord = docStore.get(`${bookId}::ai`), previous = docStore.get(`${bookId}::legacy`);
      previous.onsuccess = () => {
        if ((current.result?.savedAt ?? null) !== expectSavedAt) { failure = Object.assign(new Error('READER_BOOK_CHANGED'), { code: 'READER_BOOK_CHANGED' }); tx.abort(); return; }
        const keep = new Set([...(legacy.images || []), ...Object.keys(record.images || {}).map(Number)]);
        for (const n of Array.isArray(previous.result?.images) ? previous.result.images : []) if (!keep.has(Number(n))) tx.objectStore(STORE_IMAGES).delete(imageKey(bookId, n));
        const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
        docStore.delete(range);
        tx.objectStore(STORE_READER_ASSETS).delete(range);
        for (const [key, value] of docs) docStore.put(value, key);
        for (const [key, value] of assets) tx.objectStore(STORE_READER_ASSETS).put(value, key);
        docStore.put(legacy, `${bookId}::legacy`);
        // AI 补缺的记录不随排版文档换掉：大纲按章的指纹自己作废，人物卡留着（全局位置与笔记一样大致对得上）
        if (aiRecord.result !== undefined) docStore.put(aiRecord.result, `${bookId}::ai`);
        if (source) tx.objectStore(STORE_READER_SOURCES).put(source, bookId);
        if (cover) tx.objectStore(STORE_COVERS).put(stampedCover(cover), bookId);
        books.put({ ...record, savedAt: Date.now() }, bookId);
      };
    });
  } catch (error) {
    // 书记录没换：刚写的新图没人用，删掉（旧书用的是别的编号，不受影响）
    if (written.length) {
      try { await new Promise((resolve, reject) => { const tx = db.transaction(STORE_IMAGES, 'readwrite'); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); for (const n of written) tx.objectStore(STORE_IMAGES).delete(imageKey(bookId, n)); }); }
      catch (cleanupError) { console.warn('[qianmu] reader reimport cleanup failed', cleanupError); }
    }
    throw error;
  }
  return bookId;
}

// 重新导入前的旧版正文（reader_docs 里 `${bookId}::legacy`）在数据管理里单列一项、可单独清除；清除时连同只有旧版才用的图。
export const READER_LEGACY_ITEM = 'reader_docs_legacy';
const isLegacyDocKey = key => typeof key === 'string' && key.endsWith('::legacy');
async function clearReaderLegacy() {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_READER_DOCS, STORE_BOOKS, STORE_IMAGES], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('legacy cleanup aborted'));
    const docStore = tx.objectStore(STORE_READER_DOCS), cursor = docStore.openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return;
      if (isLegacyDocKey(c.key)) {
        const bookId = c.key.slice(0, -'::legacy'.length), images = Array.isArray(c.value?.images) ? c.value.images : [];
        const current = tx.objectStore(STORE_BOOKS).get(bookId);
        current.onsuccess = () => {
          const used = new Set(Object.keys(current.result?.images || {}).map(Number));
          for (const n of images) if (!used.has(Number(n))) tx.objectStore(STORE_IMAGES).delete(imageKey(bookId, n));
        };
        docStore.delete(c.key);
      }
      c.continue();
    };
  });
}

export async function getReaderDoc(key) {
  const s = await store(STORE_READER_DOCS, 'readonly');
  return reqP(s.get(String(key)));
}

// ── 伴读 AI 补缺（R5）：章节大纲、全书大纲、人物卡，一本书一条，键 `${bookId}::ai`，与排版文档同仓 ──
// 同仓是为了删书时按前缀一起删、整包按书导出；重新导入时这一条留下（见 writeReimportedBook）。
const readerAiKey = bookId => `${String(bookId)}::ai`;
export async function getReaderAi(bookId) {
  const s = await store(STORE_READER_DOCS, 'readonly');
  return reqP(s.get(readerAiKey(bookId)));
}
export async function putReaderAi(bookId, record) {
  const s = await store(STORE_READER_DOCS, 'readwrite');
  await reqP(s.put(record, readerAiKey(bookId)));
  return bookId;
}

export async function getReaderAsset(key) {
  const s = await store(STORE_READER_ASSETS, 'readonly');
  return reqP(s.get(String(key)));
}

// 阅读主题的背景图：同在这个仓里，键以 reader-theme:: 开头，不属于哪本书（清孤儿时跳过）。
const THEME_IMAGE_OWNER = 'reader-theme';
export async function putReaderThemeImage(key, blob) {
  if (!String(key).startsWith(`${THEME_IMAGE_OWNER}::`)) throw new TypeError('主题图片的键不对');
  const s = await store(STORE_READER_ASSETS, 'readwrite');
  await reqP(s.put({ blob }, String(key)));
}
export async function deleteReaderThemeImage(key) {
  if (!String(key).startsWith(`${THEME_IMAGE_OWNER}::`)) return;
  const s = await store(STORE_READER_ASSETS, 'readwrite');
  await reqP(s.delete(String(key)));
}

export async function getReaderSource(bookId) {
  const s = await store(STORE_READER_SOURCES, 'readonly');
  return reqP(s.get(String(bookId)));
}


// 封面、书内插图、伴读对话图显示前先过这一道（按文件头重新封成位图类型，认不出的为 null）：
// 库里的 Blob 可能来自书或备份包，类型不可信；带 SVG／HTML 类型的同源 blob: 地址单独打开会执行脚本。
export { safeImageBlob } from './features/reader/qianmu-reader-media.js';

// ── 伴读：封面图 ─────────────────────────────────────────────

// File is still a Blob, and IndexedDB preserves lastModified. Distinguish same-size
// replacements without loading and hashing every original image on every sync.
let coverStamp = 0;
function stampedCover(blob) {
  if (typeof File !== 'function' || !(blob instanceof Blob)) return blob;
  coverStamp = Math.max(Date.now(), coverStamp + 1);
  return new File([blob], 'cover', { type: blob.type, lastModified: coverStamp });
}

export async function putCover(bookId, blob) {
  const s = await store(STORE_COVERS, 'readwrite');
  await reqP(s.put(stampedCover(blob), bookId));
  return bookId;
}

export async function getCover(bookId) {
  const s = await store(STORE_COVERS, 'readonly');
  return reqP(s.get(bookId));
}

export async function listCoverKeys() {
  const s = await store(STORE_COVERS, 'readonly');
  return (await reqP(s.getAllKeys())).map(String);
}

export async function deleteCover(bookId) {
  const s = await store(STORE_COVERS, 'readwrite');
  await reqP(s.delete(bookId));
}

// ── 伴读：书内插图 ───────────────────────────────────────────
// 正文里以占位符 ⟦img:n⟧ 引用；每张图按 `${bookId}::${n}` 存 Blob，阅读器渲染时懒取 objectURL。

function imageKey(bookId, n) {
  return `${bookId}::${Number(n) || 0}`;
}

export async function putReaderImage(bookId, n, blob) {
  const s = await store(STORE_IMAGES, 'readwrite');
  await reqP(s.put(blob, imageKey(bookId, n)));
  return n;
}

export async function getReaderImage(bookId, n) {
  return readOne(STORE_IMAGES, imageKey(bookId, n));
}

export async function deleteReaderImage(bookId, n) {
  const s = await store(STORE_IMAGES, 'readwrite');
  await reqP(s.delete(imageKey(bookId, n)));
}

// 全量列出书内插图（伴读整包导出用）。返回 [{ key, blob }]。
export async function listReaderImages() {
  const s = await store(STORE_IMAGES, 'readonly');
  const out = [];
  await new Promise((resolve, reject) => {
    const cur = s.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) { resolve(); return; }
      out.push({ key: String(c.key), blob: c.value });
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  });
  return out;
}

export async function putReaderImageByKey(key, blob) {
  const s = await store(STORE_IMAGES, 'readwrite');
  await reqP(s.put(blob, String(key)));
  return key;
}

// 删除某本书的全部插图（按 `${bookId}::` 前缀清理）。
export async function deleteReaderImages(bookId) {
  const prefix = `${bookId}::`;
  const s = await store(STORE_IMAGES, 'readwrite');
  await new Promise((resolve, reject) => {
    const cur = s.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) { resolve(); return; }
      if (typeof c.key === 'string' && c.key.startsWith(prefix)) c.delete();
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  });
}

// ── 伴读：笔记（一本书一条，键＝书的编号）────────────────────
// 原样存取，不改 updatedAt：它是账户镜像判断「哪边改过」的依据，由调用方在改动时写。

export async function getReaderNotes(bookId) {
  return readOne(STORE_READER_NOTES, String(bookId));
}

export async function putReaderNotes(bookId, record) {
  const s = await store(STORE_READER_NOTES, 'readwrite');
  await reqP(s.put(record, String(bookId)));
  return bookId;
}

export async function deleteReaderNotes(bookId) {
  const s = await store(STORE_READER_NOTES, 'readwrite');
  await reqP(s.delete(String(bookId)));
}

export async function listReaderNoteKeys() {
  const s = await store(STORE_READER_NOTES, 'readonly');
  return (await reqP(s.getAllKeys())).map(String);
}

// ── 伴读：陪读会话 bucket（消息/总结/游标）──────────────────

export async function putReaderChat(bucketKey, record) {
  const s = await store(STORE_CHATS, 'readwrite');
  await reqP(s.put({ ...record, updatedAt: Date.now() }, bucketKey));
  return bucketKey;
}

export async function getReaderChat(bucketKey) {
  const s = await store(STORE_CHATS, 'readonly');
  return reqP(s.get(bucketKey));
}

export async function deleteReaderChat(bucketKey) {
  const s = await store(STORE_CHATS, 'readwrite');
  await reqP(s.delete(bucketKey));
}

export async function listReaderChatKeys() {
  const s = await store(STORE_CHATS, 'readonly');
  const keys = await reqP(s.getAllKeys ? s.getAllKeys() : s.getAll());
  return Array.isArray(keys) ? keys : [];
}

// ── 伴读：切片嵌入向量 bucket（独立于会话·避免每轮对话都写大数组）──

export async function getReaderVectors(bucketKey) {
  const s = await store(STORE_VECTORS, 'readonly');
  return reqP(s.get(bucketKey));
}

export async function putReaderVectors(bucketKey, record) {
  const s = await store(STORE_VECTORS, 'readwrite');
  await reqP(s.put({ ...record, updatedAt: Date.now() }, bucketKey));
  return bucketKey;
}

export async function deleteReaderVectors(bucketKey) {
  const s = await store(STORE_VECTORS, 'readwrite');
  await reqP(s.delete(bucketKey));
}

export async function listReaderVectorKeys() {
  const s = await store(STORE_VECTORS, 'readonly');
  const keys = await reqP(s.getAllKeys ? s.getAllKeys() : s.getAll());
  return Array.isArray(keys) ? keys : [];
}

// ── 伴读：检索日志（环形，保留最近 maxEntries 条）──────────

export async function pushRetLog(record, maxEntries = 50) {
  const s = await store(STORE_RETLOG, 'readwrite');
  await reqP(s.add({ ...record, at: record?.at || Date.now() }));
  // 裁剪：autoIncrement key 递增，删除最小的若干个
  const keys = await reqP(s.getAllKeys ? s.getAllKeys() : s.getAll());
  if (Array.isArray(keys) && keys.length > maxEntries) {
    const doomed = keys.slice(0, keys.length - maxEntries);
    for (const k of doomed) await reqP(s.delete(k));
  }
}

export async function listRetLog() {
  const s = await store(STORE_RETLOG, 'readonly');
  const out = [];
  await new Promise((resolve, reject) => {
    const cur = s.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) { resolve(); return; }
      out.push({ id: c.key, ...(c.value || {}) });
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  });
  out.sort((a, b) => (b.at || 0) - (a.at || 0));   // 新→旧
  return out;
}

export async function clearRetLog() {
  const s = await store(STORE_RETLOG, 'readwrite');
  await reqP(s.clear());
}

// ── 便笺：仅固定条目跨 ST 重启持久保存 ───────────────────────

export async function putNote(noteId, record) {
  const s = await store(STORE_NOTES, 'readwrite');
  await reqP(s.put({ ...record, id: String(noteId), pinned: true, updatedAt: Date.now() }, String(noteId)));
  return noteId;
}

// Imported originals are create-only and count as saved only after commit.
export async function addNote(noteId, record, {check = () => {}} = {}) {
  check();
  const db = await openDB();
  check();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NOTES, 'readwrite');
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('Note import aborted'));
    transaction.objectStore(STORE_NOTES).add({ ...record, id:String(noteId), pinned:true, updatedAt:Date.now() }, String(noteId));
  });
  return noteId;
}

export async function deleteNote(noteId) {
  const s = await store(STORE_NOTES, 'readwrite');
  await reqP(s.delete(String(noteId)));
}

export async function listNotes({requireCommit = false} = {}) {
  if (requireCommit && !blobStoreAvailable()) throw new Error('旧版便笺储存不可用，未读取备份目录。');
  const s = await store(STORE_NOTES, 'readonly');
  const out = [];
  await new Promise((resolve, reject) => {
    if (requireCommit) {
      s.transaction.oncomplete = resolve;
      s.transaction.onerror = () => reject(s.transaction.error);
      s.transaction.onabort = () => reject(s.transaction.error || new Error('Note inventory aborted'));
    }
    const cursor = s.openCursor();
    cursor.onsuccess = () => {
      try {
      const current = cursor.result;
      if (!current) { if (!requireCommit) resolve(); return; }
      out.push({ ...(current.value || {}), id: String(current.key), pinned: true });
      current.continue();
      } catch (error) { reject(error); }
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return out.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

// ── 分镜：跨聊天/账户待归档收片箱 ───────────────────────
// Metadata and original-image Blobs use separate key prefixes so listing never
// deserializes large images. Unnamespaced old entries are intentionally invisible.
const deliveryScope = (namespace, taskId) => {
  const owner = String(namespace || '').trim(), id = String(taskId || '').trim();
  if (!owner || owner.length > 512 || !id || id.length > 160 || /[\u0000-\u001f\u007f]/.test(owner + id))
    throw new Error('storyboard delivery owner or task id is invalid');
  return `${encodeURIComponent(owner)}\u241f${encodeURIComponent(id)}`;
};
const deliveryMetaKey = (namespace, taskId) => `m:${deliveryScope(namespace, taskId)}`;
const deliveryImageKey = (namespace, taskId, index) => {
  if (!Number.isInteger(index) || index < 0 || index > 7) throw new Error('storyboard delivery image index is invalid');
  return `i:${deliveryScope(namespace, taskId)}\u241f${index}`;
};
export async function putStoryboardDelivery(taskId, record) {
  const id = String(taskId || '').trim();
  const namespace = String(record?.namespace || '').trim(), key = deliveryMetaKey(namespace, id);
  const s = await store(STORE_STORYBOARD_INBOX, 'readwrite');
  await reqP(s.put({ ...(record || {}), namespace, taskId: id, createdAt: Number(record?.createdAt) || Date.now(), updatedAt: Date.now() }, key));
  return id;
}

export async function putStoryboardPendingOriginals(taskId, record, originals) {
  const namespace = String(record?.namespace || '').trim(), id = String(taskId || '').trim();
  const metaKey = deliveryMetaKey(namespace, id);
  if (record?.originalOnly !== true || !String(record?.chatKey || '').trim() || record?.imageCount !== originals?.length)
    throw new Error('storyboard pending original metadata is invalid');
  if (!Array.isArray(originals) || !originals.length || originals.length > 8 || originals.some(blob =>
    !(blob instanceof Blob) || !/^image\/(?:png|jpeg|webp|gif)$/i.test(blob.type) || !blob.size || blob.size > 24 * 1024 * 1024)
    || originals.reduce((sum, blob) => sum + blob.size, 0) > 64 * 1024 * 1024)
    throw new Error('storyboard pending originals exceed the bounded image allowance');
  const pending = (await listStoryboardDeliveries(namespace)).filter(item => item.originalOnly);
  if (pending.length >= 8 && !pending.some(item => item.taskId === id))
    throw new Error('此账户待领取原图已达 8 项，请先领取旧图');
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_STORYBOARD_INBOX, 'readwrite');
    const s = transaction.objectStore(STORE_STORYBOARD_INBOX);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('pending originals write aborted'));
    for (let index = 0; index < originals.length; index++)
      s.put({ namespace, taskId: id, index, blob: originals[index] }, deliveryImageKey(namespace, id, index));
    s.put({ namespace, taskId: id, chatKey: String(record.chatKey), target: String(record.target || 'gallery'),
      source: String(record.source || ''), logId: String(record.logId || ''), planId: String(record.planId || ''),
      shotId: String(record.shotId || ''), imageCount: originals.length, originalOnly: true,
      createdAt: Number(record.createdAt) || Date.now(), updatedAt: Date.now() }, metaKey);
  });
  return id;
}

export async function getStoryboardPendingImage(namespace, taskId, index) {
  const key = deliveryImageKey(namespace, taskId, index);
  const s = await store(STORE_STORYBOARD_INBOX, 'readonly');
  const row = await reqP(s.get(key));
  return row?.namespace === namespace && row.taskId === taskId && row.index === index && row.blob instanceof Blob ? row.blob : null;
}

export async function listStoryboardDeliveries(namespace, chatKey = '') {
  const owner = String(namespace || '').trim();
  deliveryScope(owner, 'scope-check');
  const prefix = `m:${encodeURIComponent(owner)}\u241f`;
  const expected = String(chatKey || '');
  const s = await store(STORE_STORYBOARD_INBOX, 'readonly');
  const out = [];
  await new Promise((resolve, reject) => {
    const cursor = s.openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const value = current.value || {};
      if (value.namespace === owner && (!expected || String(value.chatKey || '') === expected)) out.push(value);
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return out.sort((left, right) => Number(left.createdAt || 0) - Number(right.createdAt || 0));
}

export async function deleteStoryboardDelivery(taskId, namespace) {
  const key = deliveryMetaKey(namespace, taskId);
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_STORYBOARD_INBOX, 'readwrite');
    const s = transaction.objectStore(STORE_STORYBOARD_INBOX);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('pending originals delete aborted'));
    s.delete(key);
    for (let index = 0; index < 8; index++) s.delete(deliveryImageKey(namespace, taskId, index));
  });
}

// ── 分镜：已结束的详细流水日志 ──────────────────────────────
// 生成中的流水仍由内存/settings 运行态持有；只有终态日志成功写入这里后，调用方才会
// 收缩 settings 中的完整 stages。该顺序保证 IndexedDB 不可用时仍保留旧数据。
export async function putStoryboardPipelineLogs(records = [], { preserveExisting = false } = {}) {
  const normalized = (Array.isArray(records) ? records : [])
    .filter((item) => item && String(item.id || '').trim())
    .map((item) => ({ ...item, id: String(item.id), archivedAt: Date.now() }));
  if (!normalized.length) return { stored: [] };
  const captured = preserveExisting ? structuredClone(normalized) : normalized;
  const db = await openDB();
  if (preserveExisting) {
    const { writePreservedPipelineLogs } = await import('./qianmu-plan-archive-write.js');
    return writePreservedPipelineLogs(db, STORE_STORYBOARD_PIPELINE_LOGS, captured);
  }
  const transaction = db.transaction(STORE_STORYBOARD_PIPELINE_LOGS, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('storyboard pipeline archive failed'));
    transaction.onabort = () => reject(transaction.error || new Error('storyboard pipeline archive aborted'));
  });
  const target = transaction.objectStore(STORE_STORYBOARD_PIPELINE_LOGS);
  try {
    for (const record of normalized) target.put(record, record.id);
  } catch (error) {
    try { transaction.abort(); } catch (_) {}
    await done.catch(() => {});
    throw error;
  }
  await done;
  return { stored: normalized.map((item) => item.id) };
}

export async function getStoryboardPipelineLogs(ids = []) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 200);
  if (!unique.length) return [];
  const target = await store(STORE_STORYBOARD_PIPELINE_LOGS, 'readonly');
  const values = await Promise.all(unique.map((id) => reqP(target.get(id))));
  return values.filter(Boolean);
}

export async function deleteStoryboardPipelineLogs(ids = []) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 200);
  if (!unique.length) return { deleted: [] };
  const db = await openDB();
  const transaction = db.transaction(STORE_STORYBOARD_PIPELINE_LOGS, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('storyboard pipeline delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('storyboard pipeline delete aborted'));
  });
  const target = transaction.objectStore(STORE_STORYBOARD_PIPELINE_LOGS);
  for (const id of unique) target.delete(id);
  await done;
  return { deleted: unique };
}

export async function clearStoryboardPipelineLogs() {
  const target = await store(STORE_STORYBOARD_PIPELINE_LOGS, 'readwrite');
  await reqP(target.clear());
}

// ── 分镜：阅片记录的完整精确重绘快照 ────────────────────────
// 图片 URL、正文锚点与可视参数继续留在聊天 metadata；这里只承接 profile、connection、
// payload 等体积较大的可重放请求。调用方必须在事务成功后才移除旧内联 snapshot。
export async function putStoryboardSnapshots(records = [], { preserveExisting = false } = {}) {
  const normalized = (Array.isArray(records) ? records : [])
    .filter((item) => item && String(item.key || '').trim() && item.snapshot && typeof item.snapshot === 'object')
    .map((item) => ({
      key: String(item.key), chatKey: String(item.chatKey || ''), recordId: String(item.recordId || ''),
      snapshot: item.snapshot, updatedAt: Number(item.updatedAt) || Date.now(),
    }));
  if (!normalized.length) return { stored: [] };
  const captured = preserveExisting ? structuredClone(normalized) : normalized;
  const db = await openDB();
  if (preserveExisting) {
    const { writePreservedSnapshotArchives } = await import('./qianmu-plan-archive-write.js');
    return writePreservedSnapshotArchives(db, STORE_STORYBOARD_SNAPSHOTS, captured);
  }
  const transaction = db.transaction(STORE_STORYBOARD_SNAPSHOTS, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('storyboard snapshot archive failed'));
    transaction.onabort = () => reject(transaction.error || new Error('storyboard snapshot archive aborted'));
  });
  const target = transaction.objectStore(STORE_STORYBOARD_SNAPSHOTS);
  try {
    for (const record of normalized) target.put(record, record.key);
  } catch (error) {
    try { transaction.abort(); } catch (_) {}
    await done.catch(() => {});
    throw error;
  }
  await done;
  return { stored: normalized.map((item) => item.key) };
}

export async function getStoryboardSnapshots(keys = []) {
  const unique = [...new Set((Array.isArray(keys) ? keys : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 500);
  if (!unique.length) return [];
  const target = await store(STORE_STORYBOARD_SNAPSHOTS, 'readonly');
  const values = await Promise.all(unique.map((key) => reqP(target.get(key))));
  return values.filter(Boolean);
}

export async function deleteStoryboardSnapshots(keys = []) {
  const unique = [...new Set((Array.isArray(keys) ? keys : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 500);
  if (!unique.length) return { deleted: [] };
  const db = await openDB();
  const transaction = db.transaction(STORE_STORYBOARD_SNAPSHOTS, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('storyboard snapshot delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('storyboard snapshot delete aborted'));
  });
  const target = transaction.objectStore(STORE_STORYBOARD_SNAPSHOTS);
  for (const key of unique) target.delete(key);
  await done;
  return { deleted: unique };
}

// ── 分镜：结束态计划重数据 ───────────────────────────────
export async function putStoryboardPlanArchives(records = [], {preserveExisting = false} = {}) {
  const normalized = (Array.isArray(records) ? records : [])
    .filter((item) => item && String(item.key || '').trim() && item.plan && typeof item.plan === 'object')
    .map((item) => ({
      key: String(item.key), chatKey: String(item.chatKey || ''), planId: String(item.planId || ''),
      plan: item.plan, updatedAt: Number(item.updatedAt) || Date.now(),
    }));
  if (!normalized.length) return { stored: [] };
  const db = await openDB();
  if (preserveExisting) {
    const {writePreservedPlanArchives} = await import('./qianmu-plan-archive-write.js');
    return writePreservedPlanArchives(db, STORE_STORYBOARD_PLAN_ARCHIVES, normalized);
  }
  const transaction = db.transaction(STORE_STORYBOARD_PLAN_ARCHIVES, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('storyboard plan archive failed'));
    transaction.onabort = () => reject(transaction.error || new Error('storyboard plan archive aborted'));
  });
  const target = transaction.objectStore(STORE_STORYBOARD_PLAN_ARCHIVES);
  try {
    for (const record of normalized) target.put(record, record.key);
  } catch (error) {
    try { transaction.abort(); } catch (_) {}
    await done.catch(() => {});
    throw error;
  }
  await done;
  return { stored: normalized.map((item) => item.key) };
}

export async function getStoryboardPlanArchives(keys = []) {
  const unique = [...new Set((Array.isArray(keys) ? keys : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 300);
  if (!unique.length) return [];
  const target = await store(STORE_STORYBOARD_PLAN_ARCHIVES, 'readonly');
  const values = await Promise.all(unique.map((key) => reqP(target.get(key))));
  return values.filter(Boolean);
}

export async function deleteStoryboardPlanArchives(keys = []) {
  const unique = [...new Set((Array.isArray(keys) ? keys : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 300);
  if (!unique.length) return { deleted: [] };
  const db = await openDB();
  const transaction = db.transaction(STORE_STORYBOARD_PLAN_ARCHIVES, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('storyboard plan archive delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('storyboard plan archive delete aborted'));
  });
  const target = transaction.objectStore(STORE_STORYBOARD_PLAN_ARCHIVES);
  for (const key of unique) target.delete(key);
  await done;
  return { deleted: unique };
}

export async function clearStoryboardPlanArchives() {
  const target = await store(STORE_STORYBOARD_PLAN_ARCHIVES, 'readwrite');
  await reqP(target.clear());
}

// ── 动态镜头：任务与费用检查点 ─────────────────────────────
// 调用方先把任务和费用记录规整为白名单合同；本层只负责让两类数据在一个事务内共同落盘。
export async function putVideoRuntimeCheckpoint(taskValue, reservationsValue = []) {
  const task = taskValue && typeof taskValue === 'object' ? taskValue : {};
  const taskId = String(task.taskId || '').trim().slice(0, 200);
  const chatKey = String(task.owner?.chatKey || '').trim().slice(0, 512);
  if (!taskId || !chatKey) throw new Error('video task checkpoint requires taskId and chatKey');
  const reservations = (Array.isArray(reservationsValue) ? reservationsValue : [])
    .filter((item) => item && String(item.taskId || '').trim() === taskId && String(item.reservationId || '').trim())
    .slice(0, 100);
  const db = await openDB();
  const transaction = db.transaction([STORE_VIDEO_TASKS, STORE_VIDEO_BUDGET], 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('video runtime checkpoint failed'));
    transaction.onabort = () => reject(transaction.error || new Error('video runtime checkpoint aborted'));
  });
  const taskStore = transaction.objectStore(STORE_VIDEO_TASKS);
  const budgetStore = transaction.objectStore(STORE_VIDEO_BUDGET);
  const updatedAt = Math.max(0, Number(task.timing?.updatedAt) || Date.now());
  try {
    taskStore.put({
      schema: 'qianmu.video-task-record.v1', taskId, chatKey,
      state: String(task.state || ''), attempt: Math.max(1, Number(task.attempt) || 1), updatedAt, task,
    }, taskId);
    for (const reservation of reservations) {
      const reservationId = String(reservation.reservationId).trim().slice(0, 200);
      budgetStore.put({
        schema: 'qianmu.video-budget-record.v1', reservationId, taskId,
        chatKey: String(reservation.chatKey || chatKey).trim().slice(0, 512),
        dayKey: String(reservation.dayKey || '').trim().slice(0, 20),
        settlement: String(reservation.settlement || ''), updatedAt, reservation,
      }, reservationId);
    }
  } catch (error) {
    try { transaction.abort(); } catch (_) {}
    await done.catch(() => {});
    throw error;
  }
  await done;
  return { taskId, reservations: reservations.map((item) => String(item.reservationId)) };
}

export async function getVideoRuntimeTask(taskId) {
  const id = String(taskId || '').trim().slice(0, 200);
  if (!id) return null;
  const target = await store(STORE_VIDEO_TASKS, 'readonly');
  return (await reqP(target.get(id))) || null;
}

export async function listVideoRuntimeTasks(chatKey = '', options = {}) {
  const expected = String(chatKey || '').trim().slice(0, 512);
  const limit = Math.min(1000, Math.max(1, Math.round(Number(options.limit) || 300)));
  const target = await store(STORE_VIDEO_TASKS, 'readonly');
  const records = [];
  await new Promise((resolve, reject) => {
    const cursor = target.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const value = current.value || {};
      if (!expected || String(value.chatKey || '') === expected) records.push(value);
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return records.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)).slice(0, limit);
}

export async function listVideoBudgetRecords(filters = {}, options = {}) {
  const expectedTask = String(filters?.taskId || '').trim().slice(0, 200);
  const expectedChat = String(filters?.chatKey || '').trim().slice(0, 512);
  const expectedDay = String(filters?.dayKey || '').trim().slice(0, 20);
  const limit = Math.min(5000, Math.max(1, Math.round(Number(options.limit) || 2000)));
  const target = await store(STORE_VIDEO_BUDGET, 'readonly');
  const records = [];
  let overflow = false;
  await new Promise((resolve, reject) => {
    const cursor = target.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const value = current.value || {};
      if ((!expectedTask || String(value.taskId || '') === expectedTask)
        && (!expectedChat || String(value.chatKey || '') === expectedChat)
        && (!expectedDay || String(value.dayKey || '') === expectedDay)) {
        if (records.length >= limit) { overflow = true; resolve(); return; }
        records.push(value);
      }
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  if (overflow) throw new Error('video budget ledger exceeds the safe scan limit');
  return records.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0));
}

export async function deleteVideoRuntimeTasks(taskIds = []) {
  const ids = [...new Set((Array.isArray(taskIds) ? taskIds : [])
    .map((value) => String(value || '').trim().slice(0, 200)).filter(Boolean))].slice(0, 500);
  if (!ids.length) return { deleted: [], budgetDeleted: 0 };
  const idSet = new Set(ids);
  const db = await openDB();
  const transaction = db.transaction([STORE_VIDEO_TASKS, STORE_VIDEO_BUDGET], 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('video runtime delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('video runtime delete aborted'));
  });
  const taskStore = transaction.objectStore(STORE_VIDEO_TASKS);
  const budgetStore = transaction.objectStore(STORE_VIDEO_BUDGET);
  let budgetDeleted = 0;
  for (const id of ids) taskStore.delete(id);
  const cursor = budgetStore.openCursor();
  cursor.onsuccess = () => {
    const current = cursor.result;
    if (!current) return;
    if (idSet.has(String(current.value?.taskId || ''))) {
      current.delete();
      budgetDeleted++;
    }
    current.continue();
  };
  cursor.onerror = () => {
    try { transaction.abort(); } catch (_) {}
  };
  await done;
  return { deleted: ids, budgetDeleted };
}

// ── 动态镜头：本地编辑草稿 ───────────────────────────────
// 即使调用方误传额外字段，本层也只允许草稿合同的白名单字段落盘。
function boundedVideoDraftText(value, max = 1000) {
  return String(value ?? '').trim().slice(0, max);
}

function videoDraftStorageId(value) {
  const result = boundedVideoDraftText(value, 200);
  return /^[A-Za-z0-9._:-]+$/.test(result) ? result : '';
}

function normalizeStoredVideoDraft(value = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const owner = raw.owner && typeof raw.owner === 'object' ? raw.owner : {};
  const source = raw.source && typeof raw.source === 'object' ? raw.source : {};
  const selection = raw.selection && typeof raw.selection === 'object' ? raw.selection : {};
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const timing = raw.timing && typeof raw.timing === 'object' ? raw.timing : {};
  const roles = selection.referenceRoles && typeof selection.referenceRoles === 'object' ? selection.referenceRoles : {};
  const labels = selection.subjectLabels && typeof selection.subjectLabels === 'object' ? selection.subjectLabels : {};
  const rawFloor = owner.floor;
  const floor = Number(rawFloor);
  const draftId = videoDraftStorageId(raw.draftId || raw.draft_id || raw.id);
  return {
    schema: 'qianmu.video-draft.v1',
    draftId,
    revision: Math.min(9999, Math.max(1, Math.round(Number(raw.revision) || 1))),
    owner: {
      chatKey: boundedVideoDraftText(owner.chatKey || owner.chat_key, 512),
      floor: rawFloor !== '' && rawFloor !== null && rawFloor !== undefined && Number.isInteger(floor) && floor >= 0 ? Math.min(1_000_000, floor) : null,
      messageId: videoDraftStorageId(owner.messageId || owner.message_id),
      paragraphAnchorId: videoDraftStorageId(owner.paragraphAnchorId || owner.paragraph_anchor_id),
    },
    source: {
      kind: ['storyboard_frame', 'inline_frame', 'director_frame', 'blank'].includes(source.kind) ? source.kind : 'blank',
      track: ['main_camera', 'second_camera'].includes(source.track) ? source.track : 'main_camera',
      recordId: videoDraftStorageId(source.recordId || source.record_id),
      sourceShotId: videoDraftStorageId(source.sourceShotId || source.source_shot_id),
    },
    selection: {
      firstRecordId: videoDraftStorageId(selection.firstRecordId || selection.first_record_id),
      lastRecordId: videoDraftStorageId(selection.lastRecordId || selection.last_record_id),
      referenceRecordIds: [...new Set((Array.isArray(selection.referenceRecordIds || selection.reference_record_ids)
        ? (selection.referenceRecordIds || selection.reference_record_ids) : []).map(videoDraftStorageId).filter(Boolean))].slice(0, 32),
      referenceRoles: Object.fromEntries(Object.entries(roles).slice(0, 32).flatMap(([key, value]) => {
        const id = videoDraftStorageId(key);
        const allowed = [...new Set((Array.isArray(value) ? value : []).map((item) => boundedVideoDraftText(item, 80))
          .filter((role) => ['subject_reference', 'style_reference', 'motion_reference'].includes(role)))].slice(0, 3);
        return id && allowed.length ? [[id, allowed]] : [];
      })),
      subjectLabels: Object.fromEntries(Object.entries(labels).slice(0, 16).flatMap(([key, value]) => {
        const id = videoDraftStorageId(key);
        const label = boundedVideoDraftText(value, 80);
        return id && /^<Subject [1-9]\d*>$/.test(label) ? [[id, label]] : [];
      })),
    },
    settings: {
      requestedMode: ['auto', 't2va', 'i2va', 'fl2va', 'l2va', 'ref2va'].includes(settings.requestedMode || settings.requested_mode)
        ? (settings.requestedMode || settings.requested_mode) : 'auto',
      durationSeconds: Math.min(15, Math.max(4, Math.round(Number(settings.durationSeconds ?? settings.duration_seconds) || 6))),
      resolution: ['768p', '2k'].includes(String(settings.resolution || '').toLowerCase()) ? String(settings.resolution).toLowerCase() : '768p',
      aspectRatio: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(String(settings.aspectRatio || settings.aspect_ratio || '').toLowerCase())
        ? String(settings.aspectRatio || settings.aspect_ratio).toLowerCase() : '16:9',
      fps: Math.min(60, Math.max(1, Math.round(Number(settings.fps) || 24))),
    },
    direction: boundedVideoDraftText(raw.direction || raw.userDirection || raw.user_direction, 1600),
    timing: {
      createdAt: Math.max(0, Math.round(Number(timing.createdAt || timing.created_at || raw.createdAt || raw.created_at) || 0)),
      updatedAt: Math.max(0, Math.round(Number(timing.updatedAt || timing.updated_at || raw.updatedAt || raw.updated_at) || 0)),
    },
  };
}

export async function putVideoDraft(value = {}) {
  const draft = normalizeStoredVideoDraft(value);
  if (!draft.draftId || !draft.owner.chatKey) throw new Error('video draft requires draftId and chatKey');
  const now = Date.now();
  const createdAt = draft.timing.createdAt || now;
  const updatedAt = Math.max(createdAt, draft.timing.updatedAt || now);
  draft.timing = { createdAt, updatedAt };
  const target = await store(STORE_VIDEO_DRAFTS, 'readwrite');
  await reqP(target.put({
    schema: 'qianmu.video-draft-record.v1', draftId: draft.draftId,
    chatKey: draft.owner.chatKey, updatedAt, draft,
  }, draft.draftId));
  return { draftId: draft.draftId, chatKey: draft.owner.chatKey, updatedAt };
}

export async function getVideoDraft(draftIdValue) {
  const draftId = videoDraftStorageId(draftIdValue);
  if (!draftId) return null;
  const target = await store(STORE_VIDEO_DRAFTS, 'readonly');
  return (await reqP(target.get(draftId))) || null;
}

export async function listVideoDrafts(chatKey = '', options = {}) {
  const expectedChat = boundedVideoDraftText(chatKey, 512);
  const limit = Math.min(500, Math.max(1, Math.round(Number(options.limit) || 100)));
  const target = await store(STORE_VIDEO_DRAFTS, 'readonly');
  const records = [];
  await new Promise((resolve, reject) => {
    const cursor = target.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const value = current.value || {};
      if (!expectedChat || String(value.chatKey || '') === expectedChat) records.push(value);
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return records.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)).slice(0, limit);
}

export async function deleteVideoDrafts(draftIds = []) {
  const ids = [...new Set((Array.isArray(draftIds) ? draftIds : []).map(videoDraftStorageId).filter(Boolean))].slice(0, 500);
  if (!ids.length) return { deleted: [] };
  const db = await openDB();
  const transaction = db.transaction(STORE_VIDEO_DRAFTS, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('video draft delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('video draft delete aborted'));
  });
  const target = transaction.objectStore(STORE_VIDEO_DRAFTS);
  for (const draftId of ids) target.delete(draftId);
  await done;
  return { deleted: ids };
}

// ── 完整影片：时间线草稿 ─────────────────────────────────
// 时间线仅保存本地素材的稳定引用与播放顺序。媒体 Blob、对象 URL、提示词及连接信息均不进入本仓。
function normalizeStoredVideoTimeline(value = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rawOwner = raw.owner && typeof raw.owner === 'object' ? raw.owner : {};
  const ownerFloor = Number(rawOwner.floor);
  const chatKey = boundedVideoDraftText(rawOwner.chatKey || rawOwner.chat_key, 512);
  const clips = (Array.isArray(raw.clips) ? raw.clips : []).slice(0, 120).map((value, index) => {
    const clip = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const clipOwner = clip.owner && typeof clip.owner === 'object' ? clip.owner : {};
    const source = clip.source && typeof clip.source === 'object' ? clip.source : {};
    const playback = clip.playback && typeof clip.playback === 'object' ? clip.playback : {};
    const kind = clip.kind === 'motion' ? 'motion' : 'still';
    const clipFloor = Number(clipOwner.floor);
    const duration = Number(playback.durationSeconds ?? playback.duration_seconds);
    return {
      clipId: videoDraftStorageId(clip.clipId || clip.clip_id) || `clip-${index + 1}`,
      kind,
      title: boundedVideoDraftText(clip.title, 160),
      source: {
        assetId: kind === 'motion' ? videoDraftStorageId(source.assetId || source.asset_id) : '',
        recordId: videoDraftStorageId(source.recordId || source.record_id),
        posterRecordId: videoDraftStorageId(source.posterRecordId || source.poster_record_id),
      },
      owner: {
        chatKey: boundedVideoDraftText(clipOwner.chatKey || clipOwner.chat_key, 512),
        floor: Number.isInteger(clipFloor) && clipFloor >= 0 ? Math.min(1_000_000, clipFloor) : null,
        messageId: videoDraftStorageId(clipOwner.messageId || clipOwner.message_id),
      },
      playback: {
        durationSeconds: Number.isFinite(duration) ? Math.min(3600, Math.max(0.1, duration)) : (kind === 'motion' ? 0.1 : 3),
        audio: kind === 'motion' && playback.audio !== 'mute' ? 'native' : 'mute',
      },
    };
  });
  const createdAt = Math.max(0, Math.round(Number(raw.createdAt || raw.created_at) || 0));
  const updatedAt = Math.max(createdAt, Math.round(Number(raw.updatedAt || raw.updated_at) || createdAt));
  return {
    schema: 'qianmu.video-timeline.v1',
    timelineId: videoDraftStorageId(raw.timelineId || raw.timeline_id || raw.id),
    title: boundedVideoDraftText(raw.title, 160),
    owner: {
      chatKey,
      floor: Number.isInteger(ownerFloor) && ownerFloor >= 0 ? Math.min(1_000_000, ownerFloor) : null,
      messageId: videoDraftStorageId(rawOwner.messageId || rawOwner.message_id),
    },
    status: raw.status === 'ready' ? 'ready' : 'draft',
    playbackMode: 'sequential',
    clips,
    durationSeconds: Number(clips.reduce((sum, clip) => sum + clip.playback.durationSeconds, 0).toFixed(3)),
    createdAt,
    updatedAt,
  };
}

export async function putVideoTimeline(value = {}) {
  const timeline = normalizeStoredVideoTimeline(value);
  if (!timeline.timelineId || !timeline.owner.chatKey || !timeline.clips.length) {
    throw new Error('video timeline requires timelineId, chatKey and clips');
  }
  const now = Date.now();
  timeline.createdAt = timeline.createdAt || now;
  timeline.updatedAt = Math.max(timeline.createdAt, timeline.updatedAt || now);
  const target = await store(STORE_VIDEO_TIMELINES, 'readwrite');
  await reqP(target.put({
    schema: 'qianmu.video-timeline-record.v1',
    timelineId: timeline.timelineId,
    chatKey: timeline.owner.chatKey,
    updatedAt: timeline.updatedAt,
    timeline,
  }, timeline.timelineId));
  return { timelineId: timeline.timelineId, chatKey: timeline.owner.chatKey, updatedAt: timeline.updatedAt };
}

export async function getVideoTimeline(timelineIdValue) {
  const timelineId = videoDraftStorageId(timelineIdValue);
  if (!timelineId) return null;
  const target = await store(STORE_VIDEO_TIMELINES, 'readonly');
  return (await reqP(target.get(timelineId))) || null;
}

export async function listVideoTimelines(chatKey = '', options = {}) {
  const expectedChat = boundedVideoDraftText(chatKey, 512);
  const limit = Math.min(500, Math.max(1, Math.round(Number(options.limit) || 100)));
  const target = await store(STORE_VIDEO_TIMELINES, 'readonly');
  const records = [];
  await new Promise((resolve, reject) => {
    const cursor = target.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const value = current.value || {};
      if (!expectedChat || String(value.chatKey || '') === expectedChat) records.push(value);
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return records.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)).slice(0, limit);
}

// Compare and remove the approved timeline and its sidecar in one transaction.
// No media stores are opened; a failed/aborted transaction retains both records.
export async function deleteVideoTimelineSnapshot(value, { guard } = {}) {
  const expected = normalizeStoredVideoTimeline(value);
  if (!expected.timelineId || !expected.owner.chatKey || !expected.clips.length || typeof guard !== 'function') {
    throw new Error('film deletion requires a snapshot and owner guard');
  }
  const fingerprint = JSON.stringify(expected), db = await openDB();
  if (!guard()) return { deleted: [] };
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_VIDEO_TIMELINES, STORE_VIDEO_POSTPRODUCTION], 'readwrite');
    const timelines = transaction.objectStore(STORE_VIDEO_TIMELINES), posts = transaction.objectStore(STORE_VIDEO_POSTPRODUCTION);
    let removed = false, failure = null, remaining = 2;
    transaction.oncomplete = () => resolve({ deleted: removed ? [expected.timelineId] : [] });
    transaction.onerror = transaction.onabort = () => reject(failure || transaction.error || new Error('film deletion aborted'));
    const timelineRequest = timelines.get(expected.timelineId), postRequest = posts.get(expected.timelineId);
    const inspect = () => {
      if (--remaining) return;
      try {
        const record = timelineRequest.result, post = postRequest.result;
        if (!guard() || !record || record.chatKey !== expected.owner.chatKey
          || JSON.stringify(normalizeStoredVideoTimeline(record.timeline)) !== fingerprint
          || (post && (post.chatKey !== expected.owner.chatKey || post.project?.owner?.chatKey !== expected.owner.chatKey))) return;
        timelines.delete(expected.timelineId);
        posts.delete(expected.timelineId);
        removed = true;
      } catch (error) { failure = error; transaction.abort(); }
    };
    timelineRequest.onsuccess = postRequest.onsuccess = inspect;
  });
}

export async function deleteVideoTimelines(timelineIds = []) {
  const ids = [...new Set((Array.isArray(timelineIds) ? timelineIds : []).map(videoDraftStorageId).filter(Boolean))].slice(0, 500);
  if (!ids.length) return { deleted: [] };
  const db = await openDB();
  const transaction = db.transaction(STORE_VIDEO_TIMELINES, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('video timeline delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('video timeline delete aborted'));
  });
  const target = transaction.objectStore(STORE_VIDEO_TIMELINES);
  for (const timelineId of ids) target.delete(timelineId);
  await done;
  return { deleted: ids };
}

// ── 动态镜头：本地成片仓 ─────────────────────────────────
// 成片只保存在浏览器 IndexedDB；远端下载地址、API Key、提示词和供应商原始响应均不落盘。
// 上方时间线结束；下方先定义完整影片后期分层仓，只保存毫秒时间码和稳定资产编号。
// ── 完整影片：后期分层决策仓 ──
function storedPostproductionNumber(value, min = 0, max = Number.MAX_SAFE_INTEGER, fallback = min) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function normalizeStoredVideoPostproduction(value = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rawOwner = raw.owner && typeof raw.owner === 'object' ? raw.owner : {};
  const durationMs = Math.round(storedPostproductionNumber(raw.durationMs ?? raw.duration_ms, 0, 432_000_000, 0));
  const transitions = (Array.isArray(raw.transitions) ? raw.transitions : []).slice(0, 119).map((value, index) => {
    const item = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const type = ['cut', 'crossfade', 'dip_black'].includes(item.type) ? item.type : 'cut';
    return {
      transitionId: videoDraftStorageId(item.transitionId || item.transition_id) || `transition-${index + 1}`,
      fromClipId: videoDraftStorageId(item.fromClipId || item.from_clip_id),
      toClipId: videoDraftStorageId(item.toClipId || item.to_clip_id),
      type,
      durationMs: type === 'cut' ? 0 : Math.round(storedPostproductionNumber(item.durationMs ?? item.duration_ms, 100, 2000, 400)),
    };
  });
  const subtitles = (Array.isArray(raw.subtitles) ? raw.subtitles : []).slice(0, 500).map((value, index) => {
    const item = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const source = item.source && typeof item.source === 'object' ? item.source : {};
    const startMs = Math.round(storedPostproductionNumber(item.startMs ?? item.start_ms, 0, durationMs, 0));
    return {
      cueId: videoDraftStorageId(item.cueId || item.cue_id || item.id) || `subtitle-${index + 1}`,
      startMs,
      endMs: Math.round(storedPostproductionNumber(item.endMs ?? item.end_ms, 0, durationMs, startMs)),
      text: boundedVideoDraftText(item.text, 1200),
      language: boundedVideoDraftText(item.language, 40),
      speakerId: videoDraftStorageId(item.speakerId || item.speaker_id),
      kind: ['dialogue', 'narration', 'caption'].includes(item.kind) ? item.kind : 'dialogue',
      source: { kind: source.kind === 'dialogue' ? 'dialogue' : 'manual', refId: videoDraftStorageId(source.refId || source.ref_id) },
    };
  });
  const rawAudio = raw.audio && typeof raw.audio === 'object' && !Array.isArray(raw.audio) ? raw.audio : {};
  let remainingAudio = 500;
  const audio = {};
  for (const role of ['dialogue', 'ambience', 'music']) {
    const items = (Array.isArray(rawAudio[role]) ? rawAudio[role] : []).slice(0, Math.min(240, remainingAudio));
    audio[role] = items.map((value, index) => {
      const item = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      const source = item.source && typeof item.source === 'object' ? item.source : {};
      const startMs = Math.round(storedPostproductionNumber(item.startMs ?? item.start_ms, 0, durationMs, 0));
      const endMs = Math.round(storedPostproductionNumber(item.endMs ?? item.end_ms, 0, durationMs, startMs));
      const span = Math.max(0, endMs - startMs);
      return {
        audioId: videoDraftStorageId(item.audioId || item.audio_id || item.id) || `${role}-${index + 1}`,
        role,
        label: boundedVideoDraftText(item.label, 160),
        source: { kind: 'audio_asset', assetId: videoDraftStorageId(source.assetId || source.asset_id) },
        startMs,
        endMs,
        sourceOffsetMs: Math.round(storedPostproductionNumber(item.sourceOffsetMs ?? item.source_offset_ms, 0, 86_400_000, 0)),
        gainDb: Number(storedPostproductionNumber(item.gainDb ?? item.gain_db, -60, 12, 0).toFixed(2)),
        fadeInMs: Math.round(storedPostproductionNumber(item.fadeInMs ?? item.fade_in_ms, 0, span, 0)),
        fadeOutMs: Math.round(storedPostproductionNumber(item.fadeOutMs ?? item.fade_out_ms, 0, span, 0)),
        loop: role !== 'dialogue' && Boolean(item.loop),
        duckUnderDialogue: role !== 'dialogue' && item.duckUnderDialogue !== false,
        speakerId: role === 'dialogue' ? videoDraftStorageId(item.speakerId || item.speaker_id) : '',
        dialogueText: role === 'dialogue' ? boundedVideoDraftText(item.dialogueText || item.dialogue_text, 1200) : '',
      };
    });
    remainingAudio -= audio[role].length;
  }
  const rawMix = raw.mix && typeof raw.mix === 'object' && !Array.isArray(raw.mix) ? raw.mix : {};
  const createdAt = Math.max(0, Math.round(Number(raw.createdAt || raw.created_at) || 0));
  const updatedAt = Math.max(createdAt, Math.round(Number(raw.updatedAt || raw.updated_at) || createdAt));
  return {
    schema: 'qianmu.video-postproduction.v1',
    timelineId: videoDraftStorageId(raw.timelineId || raw.timeline_id || raw.id),
    owner: { chatKey: boundedVideoDraftText(rawOwner.chatKey || rawOwner.chat_key, 512) },
    durationMs,
    mode: raw.mode === 'layered' ? 'layered' : 'native_only',
    transitions,
    subtitles,
    audio,
    mix: {
      nativeAudio: 'timeline',
      duckMusicOnDialogue: rawMix.duckMusicOnDialogue !== false,
      masterGainDb: Number(storedPostproductionNumber(rawMix.masterGainDb ?? rawMix.master_gain_db, -24, 6, 0).toFixed(2)),
    },
    createdAt,
    updatedAt,
  };
}

export async function putVideoPostproduction(value = {}) {
  const project = normalizeStoredVideoPostproduction(value);
  if (!project.timelineId || !project.owner.chatKey || !project.durationMs) throw new Error('video postproduction requires timelineId, chatKey and duration');
  const now = Date.now();
  project.createdAt = project.createdAt || now;
  project.updatedAt = Math.max(project.createdAt, project.updatedAt || now);
  const target = await store(STORE_VIDEO_POSTPRODUCTION, 'readwrite');
  await reqP(target.put({
    schema: 'qianmu.video-postproduction-record.v1',
    timelineId: project.timelineId,
    chatKey: project.owner.chatKey,
    updatedAt: project.updatedAt,
    project,
  }, project.timelineId));
  return { timelineId: project.timelineId, chatKey: project.owner.chatKey, updatedAt: project.updatedAt };
}

export async function getVideoPostproduction(timelineIdValue) {
  const timelineId = videoDraftStorageId(timelineIdValue);
  if (!timelineId) return null;
  const target = await store(STORE_VIDEO_POSTPRODUCTION, 'readonly');
  return (await reqP(target.get(timelineId))) || null;
}

export async function deleteVideoPostproduction(timelineIds = []) {
  const ids = [...new Set((Array.isArray(timelineIds) ? timelineIds : []).map(videoDraftStorageId).filter(Boolean))].slice(0, 500);
  if (!ids.length) return { deleted: [] };
  const db = await openDB();
  const transaction = db.transaction(STORE_VIDEO_POSTPRODUCTION, 'readwrite');
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('video postproduction delete failed'));
    transaction.onabort = () => reject(transaction.error || new Error('video postproduction delete aborted'));
  });
  const target = transaction.objectStore(STORE_VIDEO_POSTPRODUCTION);
  for (const timelineId of ids) target.delete(timelineId);
  await done;
  return { deleted: ids };
}

// 动态成片媒体从此处开始；与上方只含决策的后期分层仓严格隔离。
export const VIDEO_MEDIA_MAX_BYTES = 768 * 1024 * 1024;
const VIDEO_MEDIA_MIME_TYPES = new Set([
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'application/octet-stream',
]);

function videoMediaId(value, field = 'assetId') {
  const id = String(value || '').trim();
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(id)) throw new Error(`video media ${field} is invalid`);
  return id;
}

function boundedVideoMediaNumber(value, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(0, number)) : 0;
}

export function normalizeVideoMediaMeta(value = {}) {
  const raw = value && typeof value === 'object' ? value : {};
  const floorValue = raw.floor;
  const floorNumber = Number(floorValue);
  const remoteTaskId = String(raw.remoteTaskId || raw.remote_task_id || '').trim().slice(0, 400);
  const aiGenerated = raw.aiGenerated === true || raw.ai_generated === true || Boolean(remoteTaskId);
  const generator = String(raw.generator || (remoteTaskId ? 'MiniMax H3' : '')).trim().slice(0, 120);
  return {
    schema: 'qianmu.video-media.v1',
    recordId: String(raw.recordId || raw.record_id || '').trim().slice(0, 200),
    taskId: String(raw.taskId || raw.task_id || '').trim().slice(0, 200),
    draftId: String(raw.draftId || raw.draft_id || '').trim().slice(0, 200),
    sourceRecordId: String(raw.sourceRecordId || raw.source_record_id || '').trim().slice(0, 200),
    shotId: String(raw.shotId || raw.shot_id || '').trim().slice(0, 200),
    versionRootId: String(raw.versionRootId || raw.version_root_id || '').trim().slice(0, 200),
    parentRecordId: String(raw.parentRecordId || raw.parent_record_id || '').trim().slice(0, 200),
    manifestId: String(raw.manifestId || raw.manifest_id || '').trim().slice(0, 200),
    budgetReservationId: String(raw.budgetReservationId || raw.budget_reservation_id || '').trim().slice(0, 200),
    attempt: Math.round(Math.min(99, Math.max(1, Number(raw.attempt) || 1))),
    chatKey: String(raw.chatKey || raw.chat_key || '').trim().slice(0, 512),
    floor: floorValue !== '' && floorValue !== null && floorValue !== undefined && Number.isInteger(floorNumber) && floorNumber >= 0
      ? Math.min(1_000_000, floorNumber) : null,
    messageId: String(raw.messageId || raw.message_id || '').trim().slice(0, 200),
    remoteTaskId,
    durationSeconds: boundedVideoMediaNumber(raw.durationSeconds || raw.duration_seconds, 3600),
    resolution: String(raw.resolution || '').trim().slice(0, 40),
    ratio: String(raw.ratio || '').trim().slice(0, 40),
    audioMode: String(raw.audioMode || raw.audio_mode || '').trim().slice(0, 80),
    aiGenerated,
    generator,
    referenceAssetIds: [...new Set((Array.isArray(raw.referenceAssetIds || raw.reference_asset_ids)
      ? (raw.referenceAssetIds || raw.reference_asset_ids) : [])
      .map((item) => String(item || '').trim().slice(0, 200)).filter(Boolean))].slice(0, 12),
    mimeType: String(raw.mimeType || raw.mime_type || '').trim().toLowerCase().slice(0, 100),
    size: Math.round(boundedVideoMediaNumber(raw.size, VIDEO_MEDIA_MAX_BYTES)),
    createdAt: Math.round(boundedVideoMediaNumber(raw.createdAt || raw.created_at, Number.MAX_SAFE_INTEGER)),
    updatedAt: Math.round(boundedVideoMediaNumber(raw.updatedAt || raw.updated_at, Number.MAX_SAFE_INTEGER)),
  };
}

export async function putVideoMedia(assetIdValue, blob, metaValue = {}) {
  const assetId = videoMediaId(assetIdValue);
  if (typeof Blob === 'undefined' || !(blob instanceof Blob)) throw new Error('video media must be a Blob');
  if (!blob.size || blob.size > VIDEO_MEDIA_MAX_BYTES) throw new Error('video media size is invalid');
  const mimeType = String(blob.type || metaValue?.mimeType || '').trim().toLowerCase().split(';')[0];
  if (!VIDEO_MEDIA_MIME_TYPES.has(mimeType)) throw new Error('video media type is invalid');
  const now = Date.now();
  const meta = normalizeVideoMediaMeta({ ...metaValue, mimeType, size: blob.size });
  const createdAt = meta.createdAt || now;
  const updatedAt = now;
  const target = await store(STORE_VIDEO_MEDIA, 'readwrite');
  await reqP(target.put({
    schema: 'qianmu.video-media-record.v1', assetId, blob,
    meta: { ...meta, createdAt, updatedAt }, createdAt, updatedAt,
  }, assetId));
  return { assetId, recordId: meta.recordId, size: blob.size, mimeType };
}

export async function hasVideoMedia(assetIdValue) {
  const assetId = videoMediaId(assetIdValue);
  const target = await store(STORE_VIDEO_MEDIA, 'readonly');
  const key = await reqP(target.getKey ? target.getKey(assetId) : target.get(assetId));
  return key !== undefined && key !== null;
}

export async function getVideoMedia(assetIdValue) {
  const assetId = videoMediaId(assetIdValue);
  const target = await store(STORE_VIDEO_MEDIA, 'readonly');
  return (await reqP(target.get(assetId))) || null;
}

export async function listVideoMedia(chatKey = '', options = {}) {
  const expectedChat = String(chatKey || '').trim().slice(0, 512);
  const limit = Math.min(1000, Math.max(1, Math.round(Number(options.limit) || 300)));
  const target = await store(STORE_VIDEO_MEDIA, 'readonly');
  const records = [];
  await new Promise((resolve, reject) => {
    const cursor = target.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const value = current.value || {};
      const meta = normalizeVideoMediaMeta(value.meta);
      if (!expectedChat || meta.chatKey === expectedChat) {
        records.push({
          assetId: String(current.key), recordId: meta.recordId, meta,
          size: Math.max(0, Number(value.blob?.size) || meta.size),
          mimeType: String(value.blob?.type || meta.mimeType || ''),
          createdAt: Math.max(0, Number(value.createdAt) || meta.createdAt),
          updatedAt: Math.max(0, Number(value.updatedAt) || meta.updatedAt),
        });
      }
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return records.sort((left, right) => right.updatedAt - left.updatedAt).slice(0, limit);
}

export async function deleteVideoMedia(assetIdValue) {
  const assetId = videoMediaId(assetIdValue);
  const target = await store(STORE_VIDEO_MEDIA, 'readwrite');
  await reqP(target.delete(assetId));
  return { deleted: assetId };
}

// ── 存储治理：只读盘点与严格白名单清理 ──────────────────────

function readerImageBookId(key) {
  const value = String(key ?? '');
  const separator = value.lastIndexOf('::');
  return separator > 0 ? value.slice(0, separator) : '';
}

async function auditOrphanedStore(name, kind, bookIdForKey, books) {
  const s = await store(name, 'readonly');
  const records = [];
  await new Promise((resolve, reject) => {
    const cursor = s.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) { resolve(); return; }
      const bookId = bookIdForKey(current.key);
      if (!bookId || !books.has(bookId)) {
        records.push({
          store: name,
          key: current.key,
          bookId,
          kind,
          bytes: estimateStoredValueBytes(current.key) + estimateStoredValueBytes(current.value),
          reason: bookId ? '对应书籍主体已不存在' : '无法识别书籍引用',
        });
      }
      current.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return records;
}

// 仅将“已无 reader_books 主体”的封面、书内插图、排版文档、样式字体、原书文件与笔记判为孤儿。
// 伴读会话/向量可以在删书后作为用户保留的记忆继续存在，故绝不自动判孤。
// shelfBookIds：书架里仍有的书。封面与笔记随账户同步，另一台设备上只有它们没有正文，这些不算孤儿。
const readerDocBookId = (key) => { const value = String(key ?? ''), at = value.indexOf('::'); return at > 0 ? value.slice(0, at) : ''; };
const shelfBookSet = (shelfBookIds) => new Set(Array.from(shelfBookIds || [], (value) => String(value ?? '')).filter(Boolean));
export async function auditOrphanedReaderBlobs({shelfBookIds = []} = {}) {
  if (!blobStoreAvailable()) return { available: false, records: [], count: 0, bytes: 0, scannedAt: Date.now() };
  const bookIds = await listBookIds();
  const books = new Set(bookIds.map((value) => String(value)));
  const shelf = shelfBookSet(shelfBookIds);
  const withShelf = new Set([...books, ...shelf]);
  const groups = await Promise.all([
    auditOrphanedStore(STORE_COVERS, 'cover', (key) => String(key ?? ''), withShelf),
    auditOrphanedStore(STORE_IMAGES, 'image', readerImageBookId, books),
    auditOrphanedStore(STORE_READER_DOCS, 'doc', readerDocBookId, books),
    auditOrphanedStore(STORE_READER_ASSETS, 'asset', readerDocBookId, new Set([...books, THEME_IMAGE_OWNER])),
    auditOrphanedStore(STORE_READER_SOURCES, 'source', (key) => String(key ?? ''), books),
    auditOrphanedStore(STORE_READER_NOTES, 'notes', (key) => String(key ?? ''), withShelf),
  ]);
  const records = groups.flat();
  return {
    available: true,
    records,
    count: records.length,
    bytes: records.reduce((sum, item) => sum + Math.max(0, Number(item.bytes) || 0), 0),
    scannedAt: Date.now(),
  };
}

// Recheck the book and remove its orphan in one transaction: a concurrent import
// must not slip between a separate readonly check and the resource deletion.
async function deleteOrphanedReaderBlob(item, check, shelf = new Set()) {
  check();
  if ((item.store === STORE_COVERS || item.store === STORE_READER_NOTES) && item.bookId && shelf.has(String(item.bookId))) return false;
  const db = await openDB();
  check();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BOOKS, item.store], 'readwrite');
    let removed = false, failure;
    transaction.oncomplete = () => resolve(removed);
    transaction.onerror = () => reject(failure || transaction.error);
    transaction.onabort = () => reject(failure || transaction.error || new Error('Reader resource cleanup aborted'));
    const removeIfOrphan = (book) => {
      try {
        check();
        if (book) return;
        transaction.objectStore(item.store).delete(item.key);
        removed = true;
      } catch (error) { failure = error; transaction.abort(); }
    };
    if (item.bookId) {
      const request = transaction.objectStore(STORE_BOOKS).get(item.bookId);
      request.onsuccess = () => removeIfOrphan(request.result);
    } else removeIfOrphan(null);
  });
}

// 删除前逐项重查书籍主体；若盘点后书籍被重新导入，该资源会被跳过。
export async function clearOrphanedReaderBlobs({check = () => {}, shelfBookIds = []} = {}) {
  if (!blobStoreAvailable()) throw new Error('当前浏览器储存不可用，未清理阅读资源。');
  check();
  const shelf = shelfBookSet(shelfBookIds);
  const audit = await auditOrphanedReaderBlobs({shelfBookIds: shelf});
  check();
  const cleared = [];
  const skipped = [];
  const failed = [];
  for (const item of audit.records) {
    try {
      if (!await deleteOrphanedReaderBlob(item, check, shelf)) {
        skipped.push({ ...item, reason: '书籍已恢复，保留资源' });
        continue;
      }
      cleared.push(item);
    } catch (error) {
      failed.push({ ...item, error: error?.message || String(error) });
    }
  }
  const remainingAudit = await auditOrphanedReaderBlobs({shelfBookIds: shelf});
  return {
    cleared,
    skipped,
    failed,
    beforeBytes: audit.bytes,
    remaining: remainingAudit.count,
  };
}

function utf8ByteLength(value) {
  let bytes = 0;
  for (const char of String(value || '')) {
    const code = char.codePointAt(0);
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

// 浏览器配额是“当前 ST 站点来源”的动态预算，不是 VPS/磁盘容量。
// 这里只给出高水位信号，绝不自动删除、降级或申请持久化权限。
export function classifyStoragePressure(estimate = {}) {
  const usage = Math.max(0, Number(estimate?.usage) || 0);
  const quota = Math.max(0, Number(estimate?.quota) || 0);
  if (!quota) return { available: false, level: 'unknown', usage, quota, ratio: 0, freeBytes: 0 };
  const ratio = usage / quota;
  const level = ratio >= 0.9 ? 'critical' : ratio >= 0.8 ? 'warning' : 'normal';
  return {
    available: true,
    level,
    usage,
    quota,
    ratio,
    freeBytes: Math.max(0, quota - usage),
  };
}

// Legacy chat keys are opaque local bucket labels, not account/character identity.
// Never repair or truncate one into a different deletion target.
function exactStorageChatKey(value) {
  if (typeof value !== 'string' || !value || value !== value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) return '';
  for (const char of value) if (char.length === 1 && /[\ud800-\udfff]/u.test(char)) return '';
  return value;
}

function readerBucketScope(key, value = {}) {
  const rawKey = exactStorageChatKey(key);
  if (!rawKey || rawKey.startsWith(READER_BOOK_RECORD_PREFIX)) return '';   // 按书存的漫画页稿不归任何聊天，不进「按聊天清理」
  if (value && Object.hasOwn(value, 'bookId')) {
    const bookId = exactStorageChatKey(value.bookId);
    const suffix = bookId ? `::${bookId}` : '';
    return suffix && rawKey.endsWith(suffix) ? exactStorageChatKey(rawKey.slice(0, -suffix.length)) : '';
  }
  // Older vectors omit bookId. Only a single separator is unambiguous; do not
  // guess where a compound imported key splits or override a conflicting bookId.
  const separator = rawKey.indexOf('::');
  return separator > 0 && separator === rawKey.lastIndexOf('::') && exactStorageChatKey(rawKey.slice(separator + 2))
    ? exactStorageChatKey(rawKey.slice(0, separator)) : '';
}

function storageRecordChatKey(name, key, value) {
  if (name === STORE_TTS_LINES) return exactStorageChatKey(key);
  if (name === STORE_CHATS || name === STORE_VECTORS) return readerBucketScope(key, value);
  if (name === STORE_STORYBOARD_INBOX) return ''; // No unscoped A/B chat inventory for pending originals.
  if (name === STORE_STORYBOARD_SNAPSHOTS) return exactStorageChatKey(value?.chatKey);
  if (name === STORE_STORYBOARD_PLAN_ARCHIVES) return exactStorageChatKey(value?.chatKey);
  if (name === STORE_VIDEO_TASKS || name === STORE_VIDEO_BUDGET || name === STORE_VIDEO_DRAFTS || name === STORE_VIDEO_TIMELINES || name === STORE_VIDEO_POSTPRODUCTION) return exactStorageChatKey(value?.chatKey);
  if (name === STORE_VIDEO_MEDIA) return exactStorageChatKey(value?.meta?.chatKey);
  if (name === STORE_AUDIO) return exactStorageChatKey(value?.meta?.chatKey);
  return '';
}

// 估算 structured-clone 值的有效载荷大小。Blob/ArrayBuffer 使用真实字节数，
// 普通对象逐字段累加，不把二进制 stringify 成巨型字符串。仅用于容量可视化，
// 浏览器最终占用仍以 navigator.storage.estimate() 的整个 ST 来源统计为准。
export function estimateStoredValueBytes(value, seen = new WeakSet()) {
  if (value == null) return 0;
  if (typeof value === 'string') return utf8ByteLength(value);
  if (typeof value === 'number' || typeof value === 'bigint' || value instanceof Date) return 8;
  if (typeof value === 'boolean') return 1;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return Number(value.size) || 0;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (typeof value !== 'object') return 0;
  if (seen.has(value)) return 0;
  seen.add(value);
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + estimateStoredValueBytes(item, seen), 0);
  if (value instanceof Map) {
    let bytes = 0;
    for (const [key, item] of value) bytes += estimateStoredValueBytes(key, seen) + estimateStoredValueBytes(item, seen);
    return bytes;
  }
  if (value instanceof Set) {
    let bytes = 0;
    for (const item of value) bytes += estimateStoredValueBytes(item, seen);
    return bytes;
  }
  return Object.entries(value).reduce((sum, [key, item]) => (
    sum + utf8ByteLength(key) + estimateStoredValueBytes(item, seen)
  ), 0);
}

async function estimateStoreUsage(name, divert = null) {
  const info = STORAGE_STORE_INFO[name] || { label: name, category: 'other', recoverable: false };
  const s = await store(name, 'readonly');
  let count = 0;
  let bytes = 0;
  const side = { count: 0, bytes: 0 };
  const scopeMap = new Map();
  await new Promise((resolve, reject) => {
    const cursor = s.openCursor();
    cursor.onsuccess = () => {
      try {
        const current = cursor.result;
        if (!current) return;
        const recordBytes = estimateStoredValueBytes(current.key) + estimateStoredValueBytes(current.value);
        if (divert?.(current.key)) { side.count++; side.bytes += recordBytes; current.continue(); return; }
        count++;
        bytes += recordBytes;
        const chatKey = storageRecordChatKey(name, current.key, current.value);
        if (chatKey) {
          const scope = scopeMap.get(chatKey) || { chatKey, count: 0, bytes: 0 };
          scope.count++;
          scope.bytes += recordBytes;
          scopeMap.set(chatKey, scope);
        }
        current.continue();
      } catch (error) {
        reject(error);
        try { s.transaction.abort(); } catch { /* already aborted */ }
      }
    };
    cursor.onerror = () => reject(cursor.error);
    s.transaction.oncomplete = () => resolve();
    s.transaction.onerror = () => reject(s.transaction.error || new Error(`${name} inventory failed`));
    s.transaction.onabort = () => reject(s.transaction.error || new Error(`${name} inventory aborted`));
  });
  return { name, ...info, count, bytes, scopes: [...scopeMap.values()].sort((left, right) => right.bytes - left.bytes), ...(divert ? { diverted: side } : {}) };
}

export async function estimateBlobStoreUsage() {
  if (!blobStoreAvailable()) return { available: false, stores: [], categories: [], totalBytes: 0, recoverableBytes: 0 };
  const stores = [];
  for (const name of Object.keys(STORAGE_STORE_INFO)) {
    const usage = await estimateStoreUsage(name, name === STORE_READER_DOCS ? isLegacyDocKey : null);
    const { diverted, ...item } = usage;
    stores.push(item);
    if (diverted) stores.push({ name: READER_LEGACY_ITEM, label: '重新导入前的旧版正文', category: 'reader', recoverable: false, count: diverted.count, bytes: diverted.bytes, scopes: [] });
  }
  const categoryMap = new Map();
  const chatScopeMap = new Map();
  for (const item of stores) {
    const current = categoryMap.get(item.category) || { category: item.category, count: 0, bytes: 0, recoverableBytes: 0 };
    current.count += item.count;
    current.bytes += item.bytes;
    if (item.recoverable) current.recoverableBytes += item.bytes;
    categoryMap.set(item.category, current);
    for (const scope of item.scopes || []) {
      const currentScope = chatScopeMap.get(scope.chatKey) || { chatKey: scope.chatKey, count: 0, bytes: 0, stores: [] };
      currentScope.count += scope.count;
      currentScope.bytes += scope.bytes;
      currentScope.stores.push({ name: item.name, label: item.label, count: scope.count, bytes: scope.bytes, recoverable: item.recoverable });
      chatScopeMap.set(scope.chatKey, currentScope);
    }
  }
  return {
    available: true,
    stores,
    categories: [...categoryMap.values()],
    chatScopes: [...chatScopeMap.values()].sort((left, right) => right.bytes - left.bytes),
    totalBytes: stores.reduce((sum, item) => sum + item.bytes, 0),
    recoverableBytes: stores.reduce((sum, item) => sum + (item.recoverable ? item.bytes : 0), 0),
  };
}

// “安全清理”只允许进入此处写死的可再生数据；调用者不能传 store 名扩大范围。
export async function clearRecoverableStorage() {
  if (!blobStoreAvailable()) return { cleared: [], beforeBytes: 0 };
  const before = await estimateBlobStoreUsage();
  const recoverableNames = Object.entries(STORAGE_STORE_INFO)
    .filter(([, info]) => info.recoverable)
    .map(([name]) => name);
  const cleared = [];
  for (const name of recoverableNames) {
    const s = await store(name, 'readwrite');
    await reqP(s.clear());
    cleared.push(name);
  }
  return { cleared, beforeBytes: before.recoverableBytes };
}

// 按用户明确勾选的模块清理可再生数据。类别与 recoverable 双重白名单，
// 调用方无法借此触及收藏、书籍、图片、便笺等不可恢复内容。
export async function clearRecoverableCategories(categories = []) {
  if (!blobStoreAvailable()) return { cleared: [], beforeBytes: 0 };
  const allowedCategories = new Set(['audio', 'logs', 'cache']);
  const selected = new Set((Array.isArray(categories) ? categories : [])
    .map((value) => String(value || ''))
    .filter((value) => allowedCategories.has(value)));
  if (!selected.size) return { cleared: [], beforeBytes: 0 };
  const before = await estimateBlobStoreUsage();
  const targets = before.stores.filter((item) => item.recoverable && selected.has(item.category));
  const cleared = [];
  for (const item of targets) {
    const targetStore = await store(item.name, 'readwrite');
    await reqP(targetStore.clear());
    cleared.push(item.name);
  }
  return {
    cleared,
    beforeBytes: targets.reduce((sum, item) => sum + Math.max(0, Number(item.bytes) || 0), 0),
  };
}

// 储存管理页按 IndexedDB 项目逐项清理。目标仍只能来自本模块登记过的 store，
// 但不再替用户隐去不可恢复项目；是否删除由界面上的风险说明与用户勾选决定。
export async function clearStorageItems(storeNames = [], {check = () => {}} = {}) {
  const allowedNames = new Set([...Object.keys(STORAGE_STORE_INFO).filter(name => name !== STORE_STORYBOARD_INBOX), READER_LEGACY_ITEM]);
  const selected = new Set((Array.isArray(storeNames) ? storeNames : [])
    .map((value) => String(value || ''))
    .filter((value) => allowedNames.has(value)));
  if (!selected.size) return { cleared: [], failed: [], beforeBytes: 0, clearedBytes: 0 };
  if (!blobStoreAvailable()) throw new Error('当前浏览器储存不可用，未清理所选内容。');
  check();
  const before = await estimateBlobStoreUsage();
  check();
  const targets = before.stores.filter((item) => selected.has(item.name));
  const cleared = [];
  const failed = [];
  let clearedBytes = 0;
  for (const item of targets) {
    try {
      check();
      if (item.name === READER_LEGACY_ITEM) {
        await clearReaderLegacy();
        cleared.push(item.name);
        clearedBytes += Math.max(0, Number(item.bytes) || 0);
        continue;
      }
      const db = await openDB();
      check();
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(item.name, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || new Error(`${item.name} cleanup aborted`));
        transaction.objectStore(item.name).clear();
      });
      cleared.push(item.name);
      clearedBytes += Math.max(0, Number(item.bytes) || 0);
    } catch (error) {
      failed.push({ name: item.name, error: error?.message || String(error) });
    }
  }
  return {
    cleared,
    failed,
    beforeBytes: targets.reduce((sum, item) => sum + Math.max(0, Number(item.bytes) || 0), 0),
    clearedBytes,
  };
}

const CHAT_SCOPED_CLEARABLE_STORES = Object.freeze([
  STORE_AUDIO,
  STORE_TTS_LINES,
  STORE_CHATS,
  STORE_VECTORS,
  STORE_STORYBOARD_SNAPSHOTS,
  STORE_STORYBOARD_PLAN_ARCHIVES,
  STORE_VIDEO_TASKS,
  STORE_VIDEO_BUDGET,
  STORE_VIDEO_MEDIA,
  STORE_VIDEO_DRAFTS,
  STORE_VIDEO_TIMELINES,
  STORE_VIDEO_POSTPRODUCTION,
]);

async function clearStoreChatScope(name, chatKey, check) {
  check();
  const db = await openDB();
  check();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, 'readwrite');
    const target = transaction.objectStore(name);
    let count = 0;
    let bytes = 0;
    let stopped;
    const checkTransaction = () => {
      if (stopped) return false;
      try { check(); return true; }
      catch (error) { stopped = error; transaction.abort(); return false; }
    };
    const cursor = target.openCursor();
    cursor.onsuccess = () => {
      if (!checkTransaction()) return;
      const current = cursor.result;
      if (!current) return;
      if (storageRecordChatKey(name, current.key, current.value) === chatKey) {
        count++;
        bytes += estimateStoredValueBytes(current.key) + estimateStoredValueBytes(current.value);
        current.delete().onsuccess = checkTransaction;
      }
      current.continue();
    };
    cursor.onerror = () => { if (!stopped) reject(cursor.error); };
    transaction.oncomplete = () => resolve({ name, chatKey, count, bytes });
    transaction.onerror = () => { if (!stopped) reject(transaction.error); };
    transaction.onabort = () => reject(stopped || transaction.error || new Error(`${name} cleanup aborted`));
  });
}

// 按聊天删除只接受已盘点且有明确 chatKey 的可安全分桶记录。
// 分镜收片箱即使能识别 chatKey 也不进白名单，避免删掉未归档成片。
export function normalizeChatScopedStorageSelections(selections = []) {
  const allowed = new Set(CHAT_SCOPED_CLEARABLE_STORES);
  const unique = new Map();
  for (const selection of Array.isArray(selections) ? selections : []) {
    const chatKey = exactStorageChatKey(selection?.chatKey);
    const name = String(selection?.name || selection?.store || '');
    if (!chatKey || !allowed.has(name)) continue;
    unique.set(`${name}\n${chatKey}`, { name, chatKey });
  }
  return [...unique.values()];
}

export async function clearChatScopedStorage(selections = [], {check = () => {}} = {}) {
  const normalized = normalizeChatScopedStorageSelections(selections);
  if (!normalized.length) return { cleared: [], failed: [], count: 0, bytes: 0 };
  if (!blobStoreAvailable()) throw new Error('当前浏览器储存不可用，未清理所选内容。');
  const cleared = [];
  const failed = [];
  for (const selection of normalized) {
    try { cleared.push(await clearStoreChatScope(selection.name, selection.chatKey, check)); }
    catch (error) { failed.push({ ...selection, error: error?.message || String(error) }); }
  }
  return {
    cleared,
    failed,
    count: cleared.reduce((sum, item) => sum + item.count, 0),
    bytes: cleared.reduce((sum, item) => sum + item.bytes, 0),
  };
}
