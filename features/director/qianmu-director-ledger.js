// 幕后账本（推演重构第 1 步）：每个人正在做、还没做完的事，跨推演续存在聊天元数据里。
// 每件事由一串改动（patch）叠出当前样子，每条改动记着是哪一次推演写的；
// 每次推演记下它当时的正文落点（层数＋最后一层的指纹）。删楼、重新生成或换 swipe 让落点对不上时，
// 那次推演写的改动整批撤回；同一落点再推一次，替换上一次而不累积。
// 调度每轮给正文的那一拍（beat）也记在这里：记着给的是哪一层；那一层不在了或被重新生成，就不算。
// 用户在世界页的修改（改一句、搁置、否掉）也是改动，标着 user，不属于哪一次推演，撤回推演时不跟着撤；
// 但一件事只剩用户改动、开出它的推演已撤回时，整件事一起不算。
// 纯函数：不读写 ST、不调模型、不碰界面。
export const LEDGER_STATES = Object.freeze(['萌发', '上浮', '搁置', '待浮现', '浮现', '落定', '沉没']);
export const LEDGER_OPEN_STATES = Object.freeze(['萌发', '上浮', '搁置', '待浮现', '浮现']);
export const LEDGER_HORIZONS = Object.freeze(['近', '中', '远']);
export const LEDGER_LIMITS = Object.freeze({ char: 4, other: 2, min: 1, max: 8 });
export const LEDGER_STEPS_PER_RUN = 3;
export const LEDGER_RIPE_PER_RUN = 2;   // 每轮至多新标几件待浮现（导演意图的节奏：慢热 1／适中 2／紧凑 3）
export const LEDGER_INITIAL_MIN = 3;
const OPENING_STATES = new Set(['萌发', '上浮', '待浮现']);
// 界面上显示的状态词集中在这里，措辞定了只改这一处（推演提示词与正文注入另随同一批改）。
export const LEDGER_STATE_LABELS = Object.freeze({ 萌发: '萌发', 上浮: '上浮', 搁置: '搁置', 待浮现: '待浮现', 浮现: '浮现', 落定: '落定', 沉没: '沉没', 否掉: '否掉' });
export const ledgerStateLabel = view => LEDGER_STATE_LABELS[view?.vetoed ? '否掉' : view?.state] || String(view?.state || '');
const PROMPT_STEP_TAIL = 4;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = value => typeof value === 'string' ? value.trim() : '';
const canonical = value => str(value).normalize('NFKC').replace(/\s+/gu, '').toLocaleLowerCase();
const list = value => (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).map(str).filter(Boolean);
const uniq = values => [...new Map(values.map(value => [canonical(value), value])).values()];
const clone = value => structuredClone(value);
const PLACEHOLDER = /^(?:无|暂无|无变化|待定|略|n\/?a|none|null|tbd|\.\.\.|…|—|-)$/iu;
const substantive = value => Boolean(str(value)) && !PLACEHOLDER.test(str(value).replace(/[。.!！]+$/u, ''));

function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
// 与世界格局的节点一致：千幕自己塞进去的注入楼层不算正文。
export const storyRows = chat => (Array.isArray(chat) ? chat : []).filter(message => message?.extra?.qianmu_injected !== true);
const messageHash = message => hash(JSON.stringify([String(message?.name || ''), Boolean(message?.is_user), Boolean(message?.is_system), String(message?.mes || '')]));

export function ledgerAnchor(chat) {
  const rows = storyRows(chat);
  return { length: rows.length, hash: rows.length ? messageHash(rows.at(-1)) : '' };
}

export function emptyLedger() {
  return { version: 1, runSeq: 0, affairSeq: 0, runs: [], affairs: [], beats: [] };
}

export function normalizeLedger(raw) {
  if (!isObject(raw) || raw.version !== 1) return emptyLedger();
  const runs = (Array.isArray(raw.runs) ? raw.runs : []).filter(run => isObject(run) && str(run.id)
    && Number.isInteger(run.length) && run.length >= 0 && typeof run.hash === 'string');
  const known = new Set(runs.map(run => run.id));
  const affairs = (Array.isArray(raw.affairs) ? raw.affairs : []).filter(isObject).map(affair => ({
    ...affair, owner: list(affair.owner),
    patches: (Array.isArray(affair.patches) ? affair.patches : []).filter(patch => isObject(patch) && (patch.user === true || known.has(patch.run))),
  })).filter(affair => str(affair.id) && affair.owner.length && affair.patches.some(isRunPatch));
  const beats = (Array.isArray(raw.beats) ? raw.beats : []).filter(beat => isObject(beat) && str(beat.affair) && str(beat.way)
    && Number.isInteger(beat.floor) && beat.floor >= 0)
    .map(({ check, ...beat }) => isObject(check) && str(check.run) ? { ...beat, check: { run: check.run, used: check.used === true } } : beat);
  return { version: 1, runSeq: Math.max(0, Number(raw.runSeq) || 0), affairSeq: Math.max(0, Number(raw.affairSeq) || 0), runs, affairs, beats };
}

const isRunPatch = patch => patch.user !== true;

// 一个落点（{length, hash}）在当前正文行里还对不对得上；长线也用它。
export function ledgerAnchorHolds(run, rows) {
  return run.length <= rows.length && (run.length === 0 ? run.hash === '' : messageHash(rows[run.length - 1]) === run.hash);
}

function dropRuns(ledger, ids) {
  if (!ids.size) return ledger;
  ledger.runs = ledger.runs.filter(run => !ids.has(run.id));
  ledger.affairs = ledger.affairs
    .map(affair => ({ ...affair, patches: affair.patches.filter(patch => patch.user === true || !ids.has(patch.run)) }))
    .filter(affair => affair.patches.some(isRunPatch));
  ledger.beats = ledger.beats.map(({ check, ...beat }) => check && !ids.has(check.run) ? { ...beat, check } : beat);
  return ledger;
}

// 照当前正文取账本：从最近一次推演往前找，第一处落点还对得上的推演及更早的都留下，之后的撤回。
// 只看最后一层的指纹：改错字改到更早的楼层不撤账，删楼、重新生成或换 swipe 才撤。
// 给过的那一拍只留已经落成回复的（层数在正文以内）、且那件事还在的；核对记号属于已撤回的推演时当作没核对过。
export function currentLedger(raw, chat) {
  const ledger = normalizeLedger(raw), rows = storyRows(chat), stale = new Set();
  for (let i = ledger.runs.length - 1; i >= 0 && !ledgerAnchorHolds(ledger.runs[i], rows); i--) stale.add(ledger.runs[i].id);
  dropRuns(ledger, stale);
  const affairs = new Set(ledger.affairs.map(affair => affair.id)), runs = new Set(ledger.runs.map(run => run.id));
  ledger.beats = ledger.beats.filter(beat => affairs.has(beat.affair) && beat.floor < rows.length)
    .map(({ check, ...beat }) => check && runs.has(check.run) ? { ...beat, check } : beat);   // 原始数据里可能留着已撤回推演的记号
  return { ledger, dropped: [...stale] };
}

// 本次推演的底稿：在 currentLedger 之上，若正文自上次推演后没动（同一落点），上次那次也撤回，由本次替换。
export function prepareLedgerRun(raw, chat) {
  const { ledger, dropped } = currentLedger(raw, chat), anchor = ledgerAnchor(chat);
  const last = ledger.runs.at(-1);
  if (last && last.length === anchor.length && last.hash === anchor.hash) {
    dropRuns(ledger, new Set([last.id]));
    return { base: ledger, anchor, mode: 'reroll', dropped: [...dropped, last.id] };
  }
  return { base: ledger, anchor, mode: ledger.runs.length ? 'advance' : 'initial', dropped };
}

export function foldAffair(affair) {
  const view = { id: affair.id, owner: [...affair.owner], origin: affair.origin || affair.patches[0]?.run || '',
    title: '', horizon: '近', state: '萌发', steps: [], known: [], ripeWhen: '', ways: [], gates: { present: [], after: [] },
    priority: 2, touched: '', floor: -1, held: false, vetoed: false, edited: false, shown: false };
  let heldFrom = '';
  for (const patch of affair.patches) {
    if (patch.user === true) {
      // 用户搁置：记下搁置前的状态，「继续」时回到它（原本就是推演标的搁置则回到进行）。
      if (patch.title) { view.title = patch.title; view.edited = true; }
      if (patch.hold === true && !view.held) { view.held = true; heldFrom = view.state; view.state = '搁置'; }
      else if (patch.hold === false && view.held) { view.held = false; view.state = heldFrom === '搁置' ? '上浮' : heldFrom; }
      if (patch.state) view.state = patch.state;
      if (typeof patch.vetoed === 'boolean') view.vetoed = patch.vetoed;
      continue;
    }
    if (patch.title) view.title = patch.title;
    if (patch.horizon) view.horizon = patch.horizon;
    if (patch.state) { if (view.held) heldFrom = patch.state; else view.state = patch.state; }
    if (patch.state === '浮现' || patch.state === '落定') view.shown = true;
    if (patch.known) view.known = [...patch.known];
    if (patch.ripeWhen !== undefined) view.ripeWhen = patch.ripeWhen;
    if (patch.ways) view.ways = [...patch.ways];
    if (patch.gates) view.gates = { present: [...(patch.gates.present || [])], after: [...(patch.gates.after || [])] };
    if (patch.priority) view.priority = patch.priority;
    if (patch.step) view.steps.push({ text: patch.step, date: patch.date || '', floor: patch.floor, run: patch.run });
    view.touched = patch.run; view.floor = patch.floor;
  }
  return view;
}

export const ledgerAffairs = ledger => normalizeLedger(ledger).affairs.map(foldAffair);
export const isOpenAffair = view => LEDGER_OPEN_STATES.includes(view.state) && !view.vetoed;

/**
 * 用户在世界页改一件事：{ title } 改一句、{ hold: true|false } 搁置／继续、{ vetoed: true|false } 否掉／恢复。
 * context：{ floor, at }。返回 { ledger, changed, problem }；没变化或不能改时 changed 为 false，账本原样。
 */
export function ledgerUserPatch(raw, id, change = {}, context = {}) {
  const ledger = clone(normalizeLedger(raw)), affair = ledger.affairs.find(item => item.id === str(id));
  const fail = problem => ({ ledger, changed: false, problem });
  if (!affair) return fail('这件事已经不在了');
  const view = foldAffair(affair), patch = { user: true, floor: Number.isInteger(context.floor) ? context.floor : view.floor, ...(str(context.at) ? { at: str(context.at) } : {}) };
  if (change.title !== undefined) {
    const title = str(change.title);
    if (!substantive(title)) return fail('这一句不能为空');
    if (title === view.title) return fail('');
    patch.title = title;
  }
  if (change.hold === true) {
    if (!isOpenAffair(view) || view.state === '搁置') return fail('');
    patch.hold = true;
  } else if (change.hold === false) {
    if (view.vetoed || view.state !== '搁置') return fail('');
    if (view.held) patch.hold = false; else patch.state = '上浮';
  }
  if (typeof change.vetoed === 'boolean') {
    if (change.vetoed === view.vetoed || (change.vetoed && !LEDGER_OPEN_STATES.includes(view.state))) return fail('');
    patch.vetoed = change.vetoed;
  }
  if (Object.keys(patch).every(key => ['user', 'floor', 'at'].includes(key))) return fail('');
  affair.patches.push(patch);
  return { ledger, changed: true, problem: '' };
}

// 上限按「谁的事」计：单人的事算在这个人名下；两三人之间的事按这一组人计，用「其他人」的上限。
export const ledgerOwnerKey = owner => owner.map(canonical).sort().join('+');
function limitFor(owner, characterNames, limits) {
  if (owner.length !== 1) return limits.other;
  return characterNames.has(canonical(owner[0])) ? limits.char : limits.other;
}
export function normalizeLedgerLimits(raw = {}) {
  const pick = (value, fallback) => Number.isInteger(value) ? Math.min(LEDGER_LIMITS.max, Math.max(LEDGER_LIMITS.min, value)) : fallback;
  return { char: pick(raw.char, LEDGER_LIMITS.char), other: pick(raw.other, LEDGER_LIMITS.other) };
}

function nameSets(options = {}) {
  return {
    characters: new Set(list(options.characterNames).map(canonical)),
    users: new Set(['user', '{{user}}', '<user>', '用户', ...list(options.personaNames).map(canonical)]),
  };
}

// 一条交回的改动是否成立（给输出契约与合并共用）。ids：账本里此刻还在进行的事。
export function ledgerItemProblem(item, options = {}) {
  if (!isObject(item)) return '条目不是有效对象';
  const { users } = nameSets(options);
  const owner = list(item.owner);
  if (item.state !== undefined && !LEDGER_STATES.includes(item.state)) return `状态须为 ${LEDGER_STATES.join('/')} 之一`;
  if (item.horizon !== undefined && str(item.horizon) && !LEDGER_HORIZONS.includes(item.horizon)) return '远近须为 近/中/远 之一';
  const ids = new Set(list(options.ledgerIds));
  if (str(item.id) && ids.has(str(item.id))) {
    // 已有的事只改内容，主人不随改动变更，这里不再核主人。
    const changes = ['title', 'state', 'step', 'ripe_when', 'priority', 'horizon'].some(key => item[key] !== undefined && item[key] !== '')
      || ['known', 'ways'].some(key => list(item[key]).length) || isObject(item.gates);
    return changes ? '' : '没有交回任何变化';
  }
  if (!owner.length) return '新开的事缺少主人';
  if (owner.some(name => users.has(canonical(name)))) return 'USER 不做幕后事务的主人';
  if (owner.length > 3) return '一件事至多属于三个人';
  if (!substantive(item.title) || !substantive(item.step)) return '新开的事须有标题与第一步';
  if (item.state !== undefined && !OPENING_STATES.has(item.state)) return '新开的事只能是萌发、上浮或待浮现';
  return '';
}

function sanitizeGates(raw, liveIds) {
  if (!isObject(raw)) return undefined;
  return { present: uniq(list(raw.present)), after: list(raw.after).filter(id => liveIds.has(id)) };
}
const sanitizePriority = value => [1, 2, 3].includes(Number(value)) ? Number(value) : undefined;

/**
 * 把本次推演交回的改动并进底稿（prepareLedgerRun 的 base），返回新账本与一份收录报告。
 * context：{ anchor, date, at, limits, characterNames, personaNames }
 * 先处理已有的事（落定、沉没会空出名额），再按上限收新开的；超过上限的新事不收，记在报告里。
 */
export function applyLedgerDelta(base, ops, context = {}) {
  const ledger = clone(normalizeLedger(base)), limits = normalizeLedgerLimits(context.limits);
  const { characters } = nameSets(context);
  const anchor = context.anchor || { length: 0, hash: '' };
  const run = { id: `r${++ledger.runSeq}`, length: anchor.length, hash: anchor.hash, at: str(context.at) };
  ledger.runs.push(run);
  const floor = Math.max(0, anchor.length - 1), fallbackDate = str(context.date);
  const report = { run: run.id, opened: [], updated: [], rejected: [] };
  const views = new Map(ledger.affairs.map(affair => [affair.id, foldAffair(affair)]));
  const byId = new Map(ledger.affairs.map(affair => [affair.id, affair]));
  const liveIds = new Set([...views.values()].filter(isOpenAffair).map(view => view.id));
  const optionIds = { ...context, ledgerIds: [...liveIds] };
  const findExisting = item => {
    const id = str(item.id);
    if (id && byId.has(id)) return byId.get(id);
    const owner = ledgerOwnerKey(list(item.owner)), title = canonical(item.title);
    if (!owner || !title) return null;
    return ledger.affairs.find(affair => liveIds.has(affair.id) && ledgerOwnerKey(affair.owner) === owner && canonical(views.get(affair.id).title) === title) || null;
  };
  const patchFrom = (item, view) => {
    const patch = { run: run.id, floor };
    if (substantive(item.title) && str(item.title) !== view?.title) patch.title = str(item.title);
    if (LEDGER_HORIZONS.includes(item.horizon) && item.horizon !== view?.horizon) patch.horizon = item.horizon;
    if (LEDGER_STATES.includes(item.state) && item.state !== view?.state) patch.state = item.state;
    if (substantive(item.step)) { patch.step = str(item.step); patch.date = str(item.date) || fallbackDate; }
    if (Array.isArray(item.known) || typeof item.known === 'string') patch.known = uniq(list(item.known));
    if (typeof item.ripe_when === 'string') patch.ripeWhen = str(item.ripe_when);
    if (Array.isArray(item.ways) || typeof item.ways === 'string') patch.ways = list(item.ways).slice(0, 2);
    const gates = sanitizeGates(item.gates, liveIds); if (gates) patch.gates = gates;
    const priority = sanitizePriority(item.priority); if (priority && priority !== view?.priority) patch.priority = priority;
    return patch;
  };
  const ripeLimit = Number(context.ripePerRun) || LEDGER_RIPE_PER_RUN;
  let ripeMarked = 0;
  const opens = [];
  for (const item of Array.isArray(ops) ? ops : []) {
    if (!isObject(item)) continue;
    const affair = findExisting(item);
    if (!affair) { opens.push(item); continue; }
    const view = views.get(affair.id);
    if (!isOpenAffair(view)) { report.rejected.push({ title: view.title, reason: view.vetoed ? '用户否掉了这件事' : '这件事已经落定或沉没' }); continue; }
    if (view.held) { report.rejected.push({ title: view.title, reason: '用户搁置了这件事' }); continue; }
    const patch = patchFrom(item, view);
    if (patch.state === '待浮现' && !(patch.ways || view.ways).length) {
      delete patch.state;
      report.rejected.push({ title: view.title, reason: '标待浮现缺少迹象，状态未改' });
    }
    if (patch.state === '待浮现' && ++ripeMarked > ripeLimit) {
      delete patch.state;
      report.rejected.push({ title: view.title, reason: `本轮新标待浮现已满 ${ripeLimit} 件，状态未改` });
    }
    if (Object.keys(patch).length <= 2) continue;
    affair.patches.push(patch);
    views.set(affair.id, foldAffair(affair));
    report.updated.push(affair.id);
  }
  const counts = new Map();
  for (const view of views.values()) if (isOpenAffair(view)) counts.set(ledgerOwnerKey(view.owner), (counts.get(ledgerOwnerKey(view.owner)) || 0) + 1);
  const vetoed = new Set([...views.values()].filter(view => view.vetoed).map(view => `${ledgerOwnerKey(view.owner)}|${canonical(view.title)}`));
  for (const item of opens) {
    const problem = ledgerItemProblem({ ...item, id: '' }, optionIds);
    if (problem) { report.rejected.push({ title: str(item.title), reason: problem }); continue; }
    const owner = uniq(list(item.owner)), key = ledgerOwnerKey(owner), limit = limitFor(owner, characters, limits);
    if (vetoed.has(`${key}|${canonical(item.title)}`)) { report.rejected.push({ title: str(item.title), reason: '用户否掉过这件事' }); continue; }
    if ((counts.get(key) || 0) >= limit) {
      report.rejected.push({ title: str(item.title), reason: `${owner.join('、')} 手上的事已到上限 ${limit} 件` });
      continue;
    }
    const patch = patchFrom(item, null);
    patch.state ||= '萌发';
    patch.horizon ||= '近';
    if (patch.state === '待浮现' && (!(patch.ways || []).length || ++ripeMarked > ripeLimit)) patch.state = '上浮';
    const affair = { id: `a${++ledger.affairSeq}`, owner, origin: run.id, patches: [patch] };
    ledger.affairs.push(affair);
    views.set(affair.id, foldAffair(affair));
    counts.set(key, (counts.get(key) || 0) + 1);
    report.opened.push(affair.id);
  }
  // 上次推演以来给过的那几拍：这一次对账后，那件事浮现或落定了就算用上，否则记作没用上。
  report.shown = []; report.unused = [];
  for (const beat of ledger.beats) {
    if (beat.check || beat.floor >= anchor.length) continue;
    const used = ['浮现', '落定'].includes(views.get(beat.affair)?.state);
    beat.check = { run: run.id, used };
    (used ? report.shown : report.unused).push(beat.affair);
  }
  return { ledger, report };
}

export function ledgerCounts(views, options = {}) {
  const limits = normalizeLedgerLimits(options.limits), { characters } = nameSets(options), counts = new Map();
  for (const view of views) {
    if (!isOpenAffair(view)) continue;
    const key = ledgerOwnerKey(view.owner), entry = counts.get(key) || { owner: view.owner, open: 0, limit: limitFor(view.owner, characters, limits) };
    entry.open++; counts.set(key, entry);
  }
  return [...counts.values()];
}

// 推演请求里的账本段：只发还在进行的事，每件带最近几步。
export function ledgerPromptSegment(raw, options = {}) {
  const ledger = normalizeLedger(raw), all = ledger.affairs.map(foldAffair), views = all.filter(isOpenAffair);
  const limits = normalizeLedgerLimits(options.limits), steps = Number(options.stepsPerRun) || LEDGER_STEPS_PER_RUN, ripe = Number(options.ripePerRun) || LEDGER_RIPE_PER_RUN;
  const vetoedTitles = all.filter(view => view.vetoed).map(view => `- ${view.owner.join('、')}：${view.title}`);
  const vetoed = vetoedTitles.length ? `\n用户否掉了下面这些事，不要再开出来，也不要换个说法再开：\n${vetoedTitles.join('\n')}` : '';
  if (!views.length) {
    return `【幕后账本】\n账本还是空的。从角色卡、正文与有效记忆里，把此刻已经在进行的事开出来：至少 ${LEDGER_INITIAL_MIN} 件，其中至少 1 件属于 CHAR，并有配角各自的事或配角之间的事。每件事上限：CHAR 每人 ${limits.char} 件，其他人每人 ${limits.other} 件，两三人之间的事每组 ${limits.other} 件。${vetoed}`;
  }
  const last = ledger.runs.at(-1);
  const affairs = views.map(view => ({
    id: view.id, owner: view.owner, title: view.title, horizon: view.horizon, state: view.state, priority: view.priority,
    steps: view.steps.slice(-PROMPT_STEP_TAIL).map(step => ({ date: step.date, floor: step.floor, text: step.text })),
    ...(view.steps.length > PROMPT_STEP_TAIL ? { earlier_steps: view.steps.length - PROMPT_STEP_TAIL } : {}),
    known: view.known, ripe_when: view.ripeWhen, ways: view.ways, gates: view.gates,
    ...(view.held ? { user_held: true } : {}), ...(view.edited ? { user_edited: true } : {}),
  }));
  const userMarks = views.some(view => view.held || view.edited)
    ? '\nuser_held 为 true 的是用户搁置的事，这一轮不要交回它的改动；user_edited 为 true 的标题是用户改过的，以它为准。' : '';
  const counts = ledgerCounts(views, options).map(entry => `${entry.owner.join('、')} ${entry.open}/${entry.limit}`).join('；');
  const given = ledger.beats.filter(beat => !beat.check).map(beat => `- ${beat.affair} 第 ${beat.floor} 层：${beat.way}`);
  const beats = given.length ? `\n上次推演以来，这几件事的表现交给过正文（可以不用）。对照正文：写出来了，就把那件事标为浮现；没写出来的照旧。\n${given.join('\n')}` : '';
  return `【幕后账本】\n以下是此前推演记下、仍在进行的事（落定与沉没的不再列出）。这是幕后记录，不等于正文已发生；与正文或用户修正冲突时以正文为准。沿用已有 id，只交回本轮有变化的事。\n上次推演停在第 ${Math.max(0, (last?.length || 1) - 1)} 层，此后的正文与记忆是本轮对账的依据。本轮至多 ${steps} 件事各走一步，至多 ${ripe} 件新标为待浮现。\n每件事上限：CHAR 每人 ${limits.char} 件，其他人每人 ${limits.other} 件，两三人之间的事每组 ${limits.other} 件；满了先落定或沉没一件才能新开。目前：${counts}。${userMarks}${vetoed}${beats}\n${JSON.stringify(affairs)}`;
}

// 世界页现有的三栏（此间一人／各自人间／关系暗涌）在窗改版前照旧显示：从账本里还在进行的事投影出来。
export function ledgerSections(raw, options = {}) {
  const { characters } = nameSets(options);
  const views = normalizeLedger(raw).affairs.map(foldAffair).filter(isOpenAffair)
    .sort((a, b) => a.priority - b.priority || b.floor - a.floor);
  const sections = { character_dynamics: [], npc_updates: [], relation_undercurrents: [] };
  for (const view of views) {
    const step = view.steps.at(-1)?.text || '';
    const meta = { ledgerId: view.id, ledgerState: view.state };
    if (view.owner.length > 1) sections.relation_undercurrents.push({ parties: view.owner, tension: view.title, drift: step, ...meta });
    else if (characters.has(canonical(view.owner[0]))) sections.character_dynamics.push({ name: view.owner[0], title: view.title, content: step, ...meta });
    else sections.npc_updates.push({ name: view.owner[0], title: view.title, current_goal: view.title, content: step, ...meta });
  }
  return sections;
}
