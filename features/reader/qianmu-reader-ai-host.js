// AI 补缺（R5）在阅读页里的那一半：读写记录、调幕伴小助手的模型、把结果放进目录抽屉的「目录／大纲／人物」三页，
// 正文里点名字弹人物卡，以及幕伴小助手「按情节问」要带的内容。规则与读位硬截止在 qianmu-reader-ai.js。
//
// 宿主（index.js）给的 deps：
//   store { getReaderAi(bookId), putReaderAi(bookId, record) }      call(system, user, {controller}) → 回答文字
//   reading() → { bookId, meta, chapters, projection, readTo } | null（没开书、漫画时为 null）
//   slices(query, n, readTo) → 记忆切片（宿主已按读位滤过；这里再查一次）     config() 幕伴小助手设置（plot 开关）  save() 存设置
//   repaint() 重画正文上的划线与名字      toast(text, kind)  explain(error)  esc(s)  icons(el)  ctx()（ST 的 Popup）
// 记录一本书一条（reader_docs 的 `${bookId}::ai`），读进来先清洗；写入按书排队，后一笔基于前一笔写完的样子。
import * as ai from './qianmu-reader-ai.js';
import { outlineBodyHtml, bookOutlineHtml, peopleHtml, personCardHtml, peoplePreviewHtml } from './qianmu-reader-ai-view.js';

let idSeq = 0;
const makeId = () => `p${Date.now().toString(36)}${(++idSeq).toString(36)}`;
const isAbort = (error, controller) => controller?.signal?.aborted || error?.name === 'AbortError';

export function createReaderAi(deps) {
  const records = new Map();    // bookId → Promise<record>
  const writes = new Map();     // bookId → 上一笔写入
  const jobs = new Map();       // 'ol:书:章' | 'book:书' | 'people:书' → { controller, progress }
  const expanded = new Set();   // 展开着的章节大纲 '书:章'（换外壳后照样展开）
  const markCache = new Map();
  let stage = null, cardOpen = false, openPerson = '', armed = '', armTimer = 0;

  const esc = deps.esc, warn = (message, error) => console.warn(`[qianmu] reader ai: ${message}`, error);
  const fail = (what, error) => deps.toast(`${what}失败：${deps.explain(error)}`, 'error');

  /* ── 记录 ── */

  function load(bookId) {
    if (!records.has(bookId)) {
      const job = Promise.resolve().then(() => deps.store.getReaderAi(bookId)).then(ai.normalizeAiRecord);
      records.set(bookId, job);
      job.catch(error => { records.delete(bookId); warn('load failed', error); });
    }
    return records.get(bookId);
  }
  const loaded = new Map();     // bookId → 已读进来的记录（同步要用：正文上画名字）
  const loadNow = async bookId => { const rec = await load(bookId); loaded.set(bookId, rec); return rec; };

  // 改一笔：在最新的一份上改、写进本机，写成了才换掉内存里的那份
  function update(bookId, mutate) {
    const prev = writes.get(bookId) || Promise.resolve();
    // 上一笔失败已由它的调用方提示过；这一笔照样基于本机存着的那份写
    const job = prev.catch(error => warn('previous write failed, writing on top of the stored record', error)).then(async () => {
      const cur = await loadNow(bookId);
      const next = { ...cur, outlines: { ...cur.outlines }, people: { ...cur.people, list: [...cur.people.list] } };
      mutate(next);
      next.updatedAt = Date.now();
      const clean = ai.normalizeAiRecord(next);
      await deps.store.putReaderAi(bookId, clean);
      records.set(bookId, Promise.resolve(clean)); loaded.set(bookId, clean); markCache.clear();
      return clean;
    });
    writes.set(bookId, job);
    const settle = () => { if (writes.get(bookId) === job) writes.delete(bookId); };
    job.then(settle, settle);   // 失败由调用方提示；这里只把排队的位置让出来
    return job;
  }

  async function ask(prompt, controller) {
    const text = await deps.call(prompt.system, prompt.user, { controller });
    if (controller.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return String(text || '');
  }

  async function confirm(html, okButton = '继续') {
    const context = deps.ctx?.();
    if (context?.Popup && context.POPUP_TYPE) {
      const popup = new context.Popup(html, context.POPUP_TYPE.CONFIRM, '', { okButton, cancelButton: '取消' });
      const result = await (deps.showPopup ? deps.showPopup(popup) : popup.show());
      return result === true || String(result) === '1';
    }
    const text = typeof html === 'string' ? html.replace(/<[^>]+>/g, '') : String(html?.textContent || '');
    return typeof globalThis.confirm === 'function' && globalThis.confirm(text);
  }

  const startJob = key => { const job = { controller: new AbortController(), progress: { done: 0, total: 0 } }; jobs.set(key, job); return job; };
  const endJob = (key, job) => { if (jobs.get(key) === job) jobs.delete(key); };
  const stopJob = key => jobs.get(key)?.controller.abort();

  /* ── 章节大纲 ── */

  async function writeOutline(r, ch, controller) {
    const span = ai.chapterSpan(r.projection, ch, r.readTo);
    if (!span) return false;
    const sig = ai.chapterSig(r.projection, ch), pieces = ai.splitSpan(r.projection, span.from, span.to), points = [];
    for (const [i, piece] of pieces.entries()) {
      const got = ai.parseOutline(await ask(ai.outlinePrompt(r.meta, r.chapters?.[ch]?.title, r.projection.slice(piece.from, piece.to), { part: i + 1, parts: pieces.length }), controller));
      if (!got.length) throw new Error('模型没有给出大纲');
      points.push(...got);
    }
    await update(r.bookId, rec => { rec.outlines[ch] = { sig, from: span.from, to: span.to, points, at: Date.now() }; });
    return true;
  }

  async function generateOutline(ch) {
    const r = deps.reading();
    if (!r) return;
    const key = `ol:${r.bookId}:${ch}`;
    if (jobs.has(key)) return;
    const job = startJob(key);
    paintOutline(r.bookId, ch);
    try { await writeOutline(r, ch, job.controller); }
    catch (error) { if (!isAbort(error, job.controller)) fail('本章大纲', error); }
    finally { endJob(key, job); paintOutline(r.bookId, ch); paintBook(); }
  }

  function outlineView(r, ch) {
    const rec = loaded.get(r.bookId);
    return rec ? ai.outlineState(rec, r.projection, ch, r.readTo) : { status: 'none', points: [] };
  }

  function paintOutline(bookId, ch) {
    const r = deps.reading(), body = stage?.querySelector(`.sd-reader-toc-outline[data-ol-body="${ch}"]`);
    if (!r || r.bookId !== bookId || !body) return;
    body.innerHTML = outlineBodyHtml(outlineView(r, ch), jobs.has(`ol:${bookId}:${ch}`), s => esc(deps.zh(s)));
    deps.icons(body);
  }

  function openOutline(ch) {
    const r = deps.reading(), btn = stage?.querySelector(`[data-ol="${ch}"]`);
    if (!r || !btn) return;
    const row = btn.closest('.sd-reader-toc-row');
    let body = stage.querySelector(`.sd-reader-toc-outline[data-ol-body="${ch}"]`);
    if (!body) {
      body = document.createElement('div');
      body.className = 'sd-reader-toc-outline';
      body.dataset.olBody = String(ch);
      row.after(body);
    }
    btn.classList.add('is-open');
    expanded.add(`${r.bookId}:${ch}`);
    paintOutline(r.bookId, ch);
    const state = outlineView(r, ch);
    if (state.status === 'none' || state.status === 'hidden') void generateOutline(ch);
  }

  function closeOutline(ch) {
    const r = deps.reading();
    stage?.querySelector(`.sd-reader-toc-outline[data-ol-body="${ch}"]`)?.remove();
    stage?.querySelector(`[data-ol="${ch}"]`)?.classList.remove('is-open');
    if (r) expanded.delete(`${r.bookId}:${ch}`);
  }

  // 目录里每章的大纲钮：只在已读到的章上露出；展开着的跟着读位重画
  function paintToc() {
    const r = deps.reading(), root = stage?.querySelector('.sd-reader-ptab-toc');
    if (!root) return;
    const last = r ? ai.lastReadChapter(r.projection, r.readTo) : -1;
    root.querySelectorAll('[data-ol]').forEach(btn => {
      const ch = Number(btn.dataset.ol), show = !!r && ch <= last && !!ai.chapterSpan(r.projection, ch, r.readTo);
      btn.hidden = !show;
      if (!show && stage.querySelector(`.sd-reader-toc-outline[data-ol-body="${ch}"]`)) closeOutline(ch);
    });
    if (r) for (const key of expanded) {
      const [bookId, ch] = [key.slice(0, key.lastIndexOf(':')), Number(key.slice(key.lastIndexOf(':') + 1))];
      if (bookId !== r.bookId) continue;
      if (stage.querySelector(`.sd-reader-toc-outline[data-ol-body="${ch}"]`)) paintOutline(bookId, ch);
      else if (root.querySelector(`[data-ol="${ch}"]:not([hidden])`)) openOutline(ch);
    }
  }

  /* ── 理大纲 ── */

  // 读到的各章里还没有（或不是最新）大纲的，按字数几章并一次写；一章就超过上限的单独拆段写
  function outlineBatches(r, items) {
    const batches = [];
    let cur = [], size = 0;
    for (const item of items) {
      const n = item.span.to - item.span.from;
      if (n > ai.AI_BATCH_CHARS) { batches.push({ single: item }); continue; }
      if (cur.length && size + n > ai.AI_BATCH_CHARS) { batches.push({ group: cur }); cur = []; size = 0; }
      cur.push(item); size += n;
    }
    if (cur.length) batches.push({ group: cur });
    return batches;
  }

  async function runBook() {
    const r = deps.reading();
    if (!r) return;
    const key = `book:${r.bookId}`;
    if (jobs.has(key)) return;
    let rec;
    try { rec = await loadNow(r.bookId); } catch (error) { fail('读取大纲', error); return; }
    const need = ai.readChapters(rec, r.projection, r.chapters, r.readTo).filter(item => item.state.status !== 'ok');
    const batches = outlineBatches(r, need);
    const calls = batches.reduce((n, b) => n + (b.single ? ai.splitSpan(r.projection, b.single.span.from, b.single.span.to).length : 1), 0);
    if (calls > 1 && !await confirm(`<p>先为 ${need.length} 章写大纲，约 ${calls} 次请求，再理成全书大纲。</p>`)) return;
    const job = startJob(key);
    job.progress.total = calls + 1;
    paintBook();
    let missed = 0;
    try {
      for (const batch of batches) {
        if (batch.single) { await writeOutline(r, batch.single.ch, job.controller); job.progress.done += ai.splitSpan(r.projection, batch.single.span.from, batch.single.span.to).length; }
        else {
          const items = batch.group.map(item => ({ ch: item.ch, title: item.title, text: r.projection.slice(item.span.from, item.span.to) }));
          const got = ai.parseOutlineBatch(await ask(ai.outlineBatchPrompt(r.meta, items), job.controller), batch.group.map(item => item.ch));
          missed += batch.group.filter(item => !got[item.ch]).length;
          await update(r.bookId, next => {
            for (const item of batch.group) if (got[item.ch]) next.outlines[item.ch] = { sig: ai.chapterSig(r.projection, item.ch), from: item.span.from, to: item.span.to, points: got[item.ch], at: Date.now() };
          });
          job.progress.done++;
        }
        paintBook();
      }
      const items = ai.readChapters(await loadNow(r.bookId), r.projection, r.chapters, r.readTo);
      const ready = items.filter(item => item.state.points.length);
      if (!ready.length) throw new Error('没有可整理的章节大纲');
      const groups = ai.groupForBook(ready);
      job.progress.total = job.progress.done + groups.length;
      const sections = [];
      for (const group of groups) {
        const got = ai.parseBookOutline(await ask(ai.bookOutlinePrompt(r.meta, group), job.controller));
        if (!got.length) throw new Error('模型没有给出大纲');
        sections.push(...got);
        job.progress.done++;
        paintBook();
      }
      await update(r.bookId, next => { next.book = { to: r.readTo, sig: ai.bookSig(items), sections, at: Date.now() }; });
      if (missed) deps.toast(`有 ${missed} 章没写出大纲，全书大纲里缺这几章。`, 'warning');
    } catch (error) {
      if (!isAbort(error, job.controller)) fail('理大纲', error);
    } finally {
      endJob(key, job);
      paintBook(); paintToc();
    }
  }

  function paintBook() {
    const r = deps.reading(), pane = stage?.querySelector('.sd-reader-ptab-outline');
    if (!r || !pane || pane.hidden) return;
    const rec = loaded.get(r.bookId);
    const state = rec ? ai.bookState(rec, ai.readChapters(rec, r.projection, r.chapters, r.readTo), r.readTo) : { status: 'none', sections: [] };
    const job = jobs.get(`book:${r.bookId}`);
    pane.innerHTML = bookOutlineHtml(state, !!job, job?.progress, s => esc(deps.zh(s)));
    deps.icons(pane);
  }

  /* ── 人物卡 ── */

  async function runPeople() {
    const r = deps.reading();
    if (!r) return;
    const key = `people:${r.bookId}`;
    if (jobs.has(key)) return;
    let rec;
    try { rec = await loadNow(r.bookId); } catch (error) { fail('读取人物卡', error); return; }
    let restart = false, from = rec.people.scannedTo;
    if (from >= r.readTo) {
      if (!await confirm('<p>读到的部分都抽取过了。从头重新抽取？</p>', '重新抽取')) return;
      restart = true; from = 0;
    }
    const pieces = ai.splitSpan(r.projection, from, r.readTo);
    if (!pieces.length) return;
    if (pieces.length > 1 && !await confirm(`<p>分 ${pieces.length} 次读取已读的 ${((r.readTo - from) / 10000).toFixed(1)} 万字。</p>`)) return;
    const job = startJob(key);
    job.progress.total = pieces.length;
    paintPeople();
    let working = restart ? [] : rec.people.list, scanned = from, error = null;
    const changes = [];
    try {
      for (const piece of pieces) {
        const text = r.projection.slice(piece.from, piece.to);
        const known = ai.visiblePeople({ people: { list: working } }, piece.from);
        const found = ai.parsePeople(await ask(ai.peoplePrompt(r.meta, known, text), job.controller));
        const plan = ai.planPeople(working, found, { from: piece.from, to: piece.to, text }, makeId);
        working = ai.applyPeople(working, plan); changes.push(...plan);
        scanned = piece.to; job.progress.done++;
        paintPeople();
      }
    } catch (caught) {
      if (isAbort(caught, job.controller)) { endJob(key, job); paintPeople(); return; }
      error = caught;
    }
    endJob(key, job);
    paintPeople();
    if (error) fail('抽取人物', error);
    if (scanned === from) return;
    // 预览：同一人几段都有改动时只列一次，显示最后的样子；取消就什么都不存
    const byId = new Map();
    for (const c of changes) byId.set(c.id, { id: c.id, isNew: (byId.get(c.id)?.isNew || c.isNew), person: { id: c.id, name: c.name, aliases: c.snap.aliases, identity: c.snap.identity, relations: c.snap.relations } });
    const items = [...byId.values()];
    let accepted = new Set();
    if (items.length) {
      const wrap = document.createElement('div');
      wrap.innerHTML = peoplePreviewHtml(items, s => esc(deps.zh(s)));
      if (!await confirm(wrap, '保存')) return;
      accepted = new Set(items.filter((_, i) => wrap.querySelector(`[data-pick="${i}"]`)?.checked).map(item => item.id));
    } else deps.toast('没有新的人物或变化。', 'info');
    try {
      await update(r.bookId, next => {
        next.people = { scannedTo: scanned, list: ai.applyPeople(restart ? [] : next.people.list, changes.filter(c => accepted.has(c.id))) };
      });
    } catch (caught) { fail('保存人物卡', caught); return; }
    paintPeople(); deps.repaint();
  }

  async function deletePerson(id) {
    const r = deps.reading();
    if (!r) return;
    try { await update(r.bookId, next => { next.people = { ...next.people, list: next.people.list.filter(p => p.id !== id) }; }); }
    catch (error) { fail('删除人物卡', error); return; }
    paintPeople(); deps.repaint();
  }

  function paintPeople() {
    const r = deps.reading(), pane = stage?.querySelector('.sd-reader-ptab-people');
    if (!r || !pane || pane.hidden) return;
    const rec = loaded.get(r.bookId);
    const people = rec ? ai.visiblePeople(rec, r.readTo).sort((a, b) => firstOf(rec, a.id) - firstOf(rec, b.id)) : [];
    const job = jobs.get(`people:${r.bookId}`);
    pane.innerHTML = peopleHtml(people, { busy: !!job, progress: job?.progress, open: openPerson, armed }, s => esc(deps.zh(s)));
    deps.icons(pane);
  }
  const firstOf = (rec, id) => rec.people.list.find(p => p.id === id)?.first ?? 0;

  /* ── 正文里点名字 ── */

  function nameMarks(ch) {
    const r = deps.reading(), rec = r && loaded.get(r.bookId);
    if (!rec?.people.list.length) return [];
    const people = ai.visiblePeople(rec, r.readTo);
    const key = `${r.bookId}:${ch}:${rec.updatedAt}:${people.map(p => `${p.id}.${p.aliases.length}`).join(',')}`;
    if (!markCache.has(key)) {
      if (markCache.size > 24) markCache.clear();
      const from = r.projection.starts[ch] ?? 0;
      markCache.set(key, ai.nameMarks(people, r.projection.slice(from, from + r.projection.lengthOf(ch))));
    }
    return markCache.get(key);
  }

  function openName(hit) {
    const r = deps.reading(), rec = r && loaded.get(r.bookId), el = stage?.querySelector('.sd-reader-namecard');
    const person = rec && ai.visiblePerson(rec.people.list.find(p => `qm-name:${p.id}` === hit?.id), r.readTo);
    if (!person || !el) return false;
    el.innerHTML = personCardHtml(person, s => esc(deps.zh(s)));
    el.hidden = false; cardOpen = true;
    const host = stage.getBoundingClientRect(), rect = hit.rect, narrow = host.width < 480;
    el.classList.toggle('is-sheet', narrow);
    if (narrow) { el.style.left = ''; el.style.top = ''; return true; }
    const w = el.offsetWidth || 280, h = el.offsetHeight || 120;
    let top = rect.bottom - host.top + 8;
    if (top + h > host.height - 12) top = rect.top - host.top - h - 8;
    el.style.left = `${Math.max(8, Math.min(rect.left - host.left + rect.width / 2 - w / 2, host.width - w - 8))}px`;
    el.style.top = `${Math.max(8, top)}px`;
    return true;
  }
  function closeName() {
    if (!cardOpen) return false;
    cardOpen = false;
    const el = stage?.querySelector('.sd-reader-namecard');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    return true;
  }

  /* ── 按情节问 ── */

  async function plotContext(question) {
    const r = deps.reading();
    if (!r) return null;
    let rec;
    try { rec = await loadNow(r.bookId); }
    catch (error) { warn('plot record unreadable, asking without outlines and cards', error); rec = ai.emptyAiRecord(); }
    let slices = [];
    try { slices = await deps.slices(question, 4, r.readTo); }
    catch (error) { warn('plot slice recall failed, asking with passages only', error); }
    const built = ai.buildPlotContext({ question, projection: r.projection, chapters: r.chapters, readTo: r.readTo, record: rec, slices });
    return { meta: r.meta, progress: Number(r.meta?.progress) || 0, visibleText: built.text, label: '与问题相关的已读内容' };
  }

  function paintPlot() {
    const btn = stage?.querySelector('.sd-reader-assistant-plot');
    if (!btn) return;
    const on = !!deps.config().plot;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  /* ── 挂到外壳 ── */

  function mount(root) {
    stage = root; cardOpen = false; openPerson = ''; armed = '';
    const r = deps.reading();
    if (!root || !r) return;
    // 每次开书重读一次：期间可能从备份包恢复过；有任务在跑或在写时留着内存里的那份（它就是最新的）
    if (![...jobs.keys()].some(key => key.includes(`:${r.bookId}`)) && !writes.has(r.bookId)) { records.delete(r.bookId); markCache.clear(); }
    root.querySelector('.sd-reader-ptab-toc')?.addEventListener('click', event => {
      const toggle = event.target.closest?.('[data-ol]');
      const act = event.target.closest?.('[data-ol-act]');
      if (!toggle && !act) return;
      event.stopPropagation();
      if (toggle) { const ch = Number(toggle.dataset.ol); if (stage.querySelector(`.sd-reader-toc-outline[data-ol-body="${ch}"]`)) closeOutline(ch); else openOutline(ch); return; }
      const ch = Number(act.closest('[data-ol-body]')?.dataset.olBody), cur = deps.reading();
      if (!cur || !Number.isInteger(ch)) return;
      if (act.dataset.olAct === 'stop') stopJob(`ol:${cur.bookId}:${ch}`); else void generateOutline(ch);
    });
    root.querySelectorAll('.sd-reader-toc .sd-reader-panel-tabs button').forEach(btn => btn.addEventListener('click', () => {
      if (btn.dataset.ptab === 'outline') paintBook();
      if (btn.dataset.ptab === 'people') paintPeople();
    }));
    root.querySelector('.sd-reader-toc-btn')?.addEventListener('click', () => { paintToc(); paintBook(); paintPeople(); });
    root.querySelector('.sd-reader-ptab-outline')?.addEventListener('click', event => {
      const act = event.target.closest?.('[data-book-act]'), cur = deps.reading();
      if (!act || !cur) return;
      if (act.dataset.bookAct === 'stop') stopJob(`book:${cur.bookId}`); else void runBook();
    });
    root.querySelector('.sd-reader-ptab-people')?.addEventListener('click', event => {
      const act = event.target.closest?.('[data-people-act]'), cur = deps.reading();
      if (!act || !cur) return;
      const id = act.closest('[data-person]')?.dataset.person || '';
      if (act.dataset.peopleAct === 'stop') stopJob(`people:${cur.bookId}`);
      else if (act.dataset.peopleAct === 'run') void runPeople();
      else if (act.dataset.peopleAct === 'toggle') { openPerson = openPerson === id ? '' : id; paintPeople(); }
      else if (act.dataset.peopleAct === 'delete') {
        clearTimeout(armTimer);
        if (armed === id) { armed = ''; void deletePerson(id); return; }
        armed = id; paintPeople();
        armTimer = setTimeout(() => { armed = ''; paintPeople(); }, 4000);
      }
    });
    root.querySelector('.sd-reader-assistant-plot')?.addEventListener('click', event => {
      event.stopPropagation();
      const cfg = deps.config();
      cfg.plot = !cfg.plot;
      deps.save(); paintPlot();
    });
    root.querySelector('.sd-reader-body')?.addEventListener('qm-turn', closeName);
    paintPlot();
    const bookId = r.bookId;
    loadNow(bookId).then(rec => {
      if (deps.reading()?.bookId !== bookId) return;
      paintToc();
      if (rec.people.list.length) deps.repaint();
    }, error => fail('读取大纲与人物卡', error));
  }

  return {
    mount, nameMarks, openName, closeName, plotContext,
    /** 测试与实测：读到的记录、正在跑的任务。 */
    record: bookId => load(bookId), busy: () => [...jobs.keys()],
    runPeople, runBook, generateOutline,
  };
}
