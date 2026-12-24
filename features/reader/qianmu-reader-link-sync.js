// 伴读总结出新记忆后自动更新到已关联的故事；那个故事聊天没打开就记下，下次打开时补上。
const sameStory = (a, b) => !!a && !!b && ['avatar', 'file', 'integrity'].every((key) => a[key] && a[key] === b[key]);
// 聊天改名后文件名变了、身份没变：仍认得出是同一个故事。
const renamed = (a, b) => !!a && !!b && a.avatar === b.avatar && a.integrity === b.integrity && a.file !== b.file;
const LINKS_MAX = 60, FAILS = 3;

export function normalizeStoryLinks(value) {
  return (Array.isArray(value) ? value : []).filter((row) => row?.selection?.key && row.story?.avatar && row.story.file && row.story.integrity
    && Number.isSafeInteger(row.confirmedReadTo) && row.confirmedReadTo >= 0).slice(-LINKS_MAX);
}

/**
 * links()/save(rows)：记住的关联（哪本书、哪个故事聊天、有没有等着更新的）。story()：此刻打开的故事聊天。
 * sync(captured, options) → 'updated' | 'unchanged' | 'unlinked' | 'unavailable' | 'failed'。
 * busy()：主线或书友正在生成、正在总结时先不写。failed()：连续失败时提示一次。changed()：状态变了，重画记忆页。
 */
export function createLinkSync({ links, save, story, sync, busy = () => false, failed = () => {}, changed = () => {}, updated = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout, delays = { settle: 1500, busy: 2000, retry: 30000, open: [1500, 4000, 10000, 20000] } } = {}) {
  const queue = new Map(), states = new Map();
  let timer = null, openTimer = null, running = false, disposed = false, openRun = 0;
  const stateKey = (key, at) => JSON.stringify([key, at?.avatar, at?.integrity]);
  const setState = (key, at, value) => { const id = stateKey(key, at); if (states.get(id)?.value === value.value && states.get(id)?.fails === value.fails) return; states.set(id, value); changed(); };
  const arm = (ms) => { if (disposed) return; clearTimer(timer); timer = setTimer(() => { timer = null; void run(); }, ms); };
  const rowsOf = () => normalizeStoryLinks(links());
  const remember = (captured, at, due) => {
    const rows = rowsOf(), old = rows.find((row) => row.selection.key === captured.selection.key && (sameStory(row.story, at) || renamed(row.story, at)));
    const row = { selection: { ...captured.selection }, story: { avatar: at.avatar, file: at.file, integrity: at.integrity },
      confirmedReadTo: captured.confirmedReadTo, readLabel: captured.readLabel || '', due };
    if (old && JSON.stringify(old) === JSON.stringify(row)) return;
    save([...rows.filter((item) => item !== old), row].slice(-LINKS_MAX));
  };
  const forget = (key, at) => { const rows = rowsOf(), kept = rows.filter((row) => !(row.selection.key === key && sameStory(row.story, at))); if (kept.length !== rows.length) save(kept); };

  async function run() {
    if (running || disposed || !queue.size) return;
    if (busy()) { arm(delays.busy); return; }
    running = true;
    const [key, job] = queue.entries().next().value, at = story();
    queue.delete(key);
    let retry = false;
    try {
      if (at) {
        const row = rowsOf().find((item) => item.selection.key === key && sameStory(item.story, at));
        let result;
        try { result = await sync(job.captured, { removed: row?.due === true, ...(job.status ? { status: job.status } : {}) }); } catch (_) { result = 'failed'; }
        if (disposed) return;
        // 写的途中换了聊天：结果算在原来那个故事头上，新打开的由 opened 另行核对。
        if (result === 'updated' || result === 'unchanged') {
          // 途中又有了新记忆（已重新排队）的，仍然算等着更新。
          remember(job.captured, at, queue.has(key)); setState(key, at, { value: 'synced', fails: 0 });
          if (result === 'updated') updated();
        } else if (result === 'unlinked') { forget(key, at); setState(key, at, { value: '', fails: 0 }); }
        else if (result === 'failed') {
          remember(job.captured, at, true);
          const fails = (states.get(stateKey(key, at))?.fails || 0) + 1;
          setState(key, at, { value: 'failed', fails });
          if (fails === FAILS) failed();
          if (fails < FAILS && !queue.has(key)) { queue.set(key, job); retry = true; }
        }
      }
    } finally { running = false; if (queue.size) arm(retry ? delays.retry : 0); }
  }

  return Object.freeze({
    // captured：{selection, confirmedReadTo, readLabel}。due：记忆真的变了（新增、改过、删掉）；没给就只核对一次有没有落下的。
    queue(captured, { due = false, status = null } = {}) {
      if (disposed || !captured?.selection?.key || !Number.isSafeInteger(captured.confirmedReadTo)) return;
      const key = captured.selection.key;
      if (due) {
        const rows = rowsOf();
        if (rows.some((row) => row.selection.key === key)) save(rows.map((row) => row.selection.key === key
          ? { ...row, due: true, ...(captured.confirmedReadTo >= row.confirmedReadTo ? { confirmedReadTo: captured.confirmedReadTo, readLabel: captured.readLabel || '' } : {}) } : row));
        const at = story(), id = stateKey(key, at);
        if (states.get(id)?.fails) states.set(id, { value: states.get(id).value, fails: 0 });
      }
      queue.set(key, { captured, status: status || queue.get(key)?.status || null });
      arm(delays.settle);
    },
    // 打开了一个聊天：有等着更新到它的就补上。忆幕读好这个聊天要一点时间，隔一会儿再试几次。
    opened() {
      clearTimer(openTimer); const turn = ++openRun;
      const attempt = (index) => {
        if (disposed || turn !== openRun || index >= delays.open.length) return;
        openTimer = setTimer(() => {
          if (disposed || turn !== openRun) return;
          const at = story(), due = at ? rowsOf().filter((row) => row.due && (sameStory(row.story, at) || renamed(row.story, at))) : [];
          for (const row of due) if (!queue.has(row.selection.key)) queue.set(row.selection.key, { captured: { selection: row.selection, confirmedReadTo: row.confirmedReadTo, readLabel: row.readLabel }, status: null });
          if (due.length) arm(0);
          if (due.length || !at) attempt(index + 1);
        }, delays.open[index]);
      };
      attempt(0);
    },
    // '' 不说；synced 已跟上；waiting 等打开故事聊天后更新；failed 更新失败。
    state(key) {
      const at = story(), here = at ? states.get(stateKey(key, at))?.value : '';
      if (here) return here;
      return rowsOf().some((row) => row.selection.key === key && row.due && !sameStory(row.story, at)) ? 'waiting' : '';
    },
    // 手动更新、关联或解除之后，按结果记下。
    settled(captured, result) {
      const at = story(); if (!at || !captured?.selection?.key) return;
      if (result === 'updated' || result === 'linked') { queue.delete(captured.selection.key); remember(captured, at, false); setState(captured.selection.key, at, { value: 'synced', fails: 0 }); updated(); }
      else if (result === 'failed') setState(captured.selection.key, at, { value: 'failed', fails: 0 });
    },
    dispose() { disposed = true; clearTimer(timer); clearTimer(openTimer); queue.clear(); },
  });
}

export const LINK_STATE_TEXT = Object.freeze({ synced: '已跟上', waiting: '等打开故事聊天后更新', failed: '更新失败' });
