// 调度（推演重构第 2 步）：每次正文生成前，从幕后账本里挑此刻能浮现的一点点。
// 只看程序能核对的：状态是待浮现、硬条件满足、冷却与频率有余量；对不对味由推演在标待浮现时判断过。
// 纯函数：不读写 ST、不调模型、不碰界面。给出的那一拍记回账本的 beats，由调用方存。
import { currentLedger, normalizeLedger, foldAffair, storyRows } from './qianmu-director-ledger.js?v=1.59.742';

// 露出频率（导演意图做好前固定「适中」）：约每几层至多一拍。层＝ST 的楼层，用户与角色各算一层。
export const BEAT_INTERVALS = Object.freeze({ 少: 6, 适中: 4, 多: 3 });
export const BEAT_COOLDOWN = 8;
export const BEAT_MAX = 2;
const PRESENCE_ROWS = 3;
const NO_BEAT_TYPES = new Set(['impersonate', 'quiet']);

const str = value => typeof value === 'string' ? value.trim() : '';
const canonical = value => str(value).normalize('NFKC').replace(/\s+/gu, '').toLocaleLowerCase();
const mentions = (text, name) => Boolean(canonical(name)) && text.includes(canonical(name));

// 这一次生成的回复会落在第几层：换 swipe 与续写落在最后一层，其余接在最后一层之后。
export function beatFloor(chat, type) {
  const length = storyRows(chat).length;
  return type === 'swipe' || type === 'continue' ? Math.max(0, length - 1) : length;
}

// 本轮用户输入里提到了这件事：点到了 CHAR 以外的当事人，或标题里至少两处相连的两个字。
function inputMentions(view, input, characterNames) {
  if (!input) return false;
  if (view.owner.some(name => !characterNames.has(canonical(name)) && mentions(input, name))) return true;
  const title = canonical(view.title).replace(/[^\p{L}\p{N}]/gu, '');
  const pairs = new Set();
  for (let i = 0; i + 1 < title.length; i++) if (input.includes(title.slice(i, i + 2))) pairs.add(title.slice(i, i + 2));
  return pairs.size >= 2;
}

function ripeFloor(affair) {
  let floor = -1;
  for (const patch of affair.patches) if (patch.state) floor = patch.floor;
  return floor;
}

/**
 * 挑这一拍。options：{ type, characterNames, personaNames, interval, cooldown, date, at }
 * 返回 { floor, picks:[{ view, way }], text, ledger, changed }。ledger 是记上这一拍之后的原始账本，
 * 只动 beats：这一层及之后的旧记录沉没（重新生成、换 swipe），再记这一次给的。续写沿用这一层已给的那一拍。
 */
export function scheduleBeat(raw, chat, options = {}) {
  const type = str(options.type) || 'normal', floor = beatFloor(chat, type);
  const none = { floor, picks: [], text: '', ledger: null, changed: false };
  if (NO_BEAT_TYPES.has(type)) return none;
  const { ledger } = currentLedger(raw, chat), rows = storyRows(chat);
  const affairs = new Map(ledger.affairs.map(affair => [affair.id, affair]));
  const views = new Map(ledger.affairs.map(affair => [affair.id, foldAffair(affair)]));
  if (type === 'continue') {
    const picks = ledger.beats.filter(beat => beat.floor === floor && views.has(beat.affair)).map(beat => ({ view: views.get(beat.affair), way: beat.way }));
    return { ...none, picks, text: beatText(picks, options) };
  }
  const characterNames = new Set((options.characterNames || []).map(canonical));
  const prior = ledger.beats.filter(beat => beat.floor < floor);
  const interval = Number(options.interval) || BEAT_INTERVALS.适中, cooldown = Number(options.cooldown) || BEAT_COOLDOWN;
  const lastFloor = prior.reduce((max, beat) => Math.max(max, beat.floor), -1);
  const credit = lastFloor < 0 ? 1 : Math.min(BEAT_MAX, Math.floor((floor - lastFloor) / interval));
  let picks = [];
  if (credit > 0) {
    const recentRows = rows.slice(Math.max(0, floor - PRESENCE_ROWS), floor);
    const input = canonical([...recentRows].reverse().find(row => row?.is_user)?.mes);
    const sceneText = recentRows.map(row => canonical(row?.mes)).join('\n');
    const present = name => characterNames.has(canonical(name)) || (options.personaNames || []).some(persona => canonical(persona) === canonical(name)) || mentions(sceneText, name);
    const lastBeatOf = affairId => prior.filter(beat => beat.affair === affairId).reduce((max, beat) => Math.max(max, beat.floor), -1);
    const ownerLast = view => Math.min(...view.owner.map(name => prior
      .filter(beat => views.get(beat.affair)?.owner.some(other => canonical(other) === canonical(name)))
      .reduce((max, beat) => Math.max(max, beat.floor), -1)));
    const candidates = [...views.values()].filter(view => view.state === '待浮现' && !view.vetoed && view.ways.length
      && (lastBeatOf(view.id) < 0 || floor - lastBeatOf(view.id) >= cooldown)
      && view.gates.present.every(present)
      && view.gates.after.every(id => ['浮现', '落定'].includes(views.get(id)?.state)))
      .map(view => ({ view, mentioned: inputMentions(view, input, characterNames), ripe: ripeFloor(affairs.get(view.id)), ownerLast: ownerLast(view),
        seq: Number(view.id.slice(1)) || 0 }))
      .sort((a, b) => a.view.priority - b.view.priority || Number(b.mentioned) - Number(a.mentioned)
        || a.ripe - b.ripe || a.ownerLast - b.ownerLast || a.seq - b.seq);
    for (const candidate of candidates) {
      if (picks.length >= credit) break;
      const owners = new Set(candidate.view.owner.map(canonical));
      if (picks.some(pick => pick.view.owner.some(name => owners.has(canonical(name))))) continue;
      const used = prior.filter(beat => beat.affair === candidate.view.id).length;
      picks.push({ view: candidate.view, way: candidate.view.ways[used % candidate.view.ways.length] });
    }
  }
  const next = normalizeLedger(raw);
  const before = JSON.stringify(next.beats);
  next.beats = next.beats.filter(beat => beat.floor < floor).concat(picks.map(({ view, way }) => ({
    affair: view.id, floor, way, ...(str(options.date) ? { date: str(options.date) } : {}), ...(str(options.at) ? { at: str(options.at) } : {}),
  })));
  return { floor, picks, text: beatText(picks, options), ledger: next, changed: JSON.stringify(next.beats) !== before };
}

// 给正文的样子（方案 5.2，用户 12-19 定名「此刻浮现」）：可以不用；用就只浮出这一点，不点破。
export function beatText(picks, options = {}) {
  if (!picks?.length) return '';
  const users = new Set(['user', '{{user}}', '<user>', '用户', ...(options.personaNames || [])].map(canonical));
  const lines = picks.map(({ view, way }) => {
    const knowers = view.known.length ? view.known : view.owner;
    const others = knowers.some(name => users.has(canonical(name))) ? '其他人只看得到表现' : '旁人与 {{user}} 只看得到表现';
    return `- ${view.owner.join('、')}：${way}\n  实情：${view.title.replace(/[。.]+$/u, '')}。只有${knowers.join('、')}知道；${others}。`;
  });
  return `【此刻浮现】（可以不用；用就只浮出这一点，不点破）\n${lines.join('\n')}`;
}
