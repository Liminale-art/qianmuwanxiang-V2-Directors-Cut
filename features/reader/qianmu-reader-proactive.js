// 伴读·书友主动开口：什么时候开口（读完一章、停下来一会）、隔多久、这次开口的提示语，以及设定卡。
// 不调模型、不读写存储；index.js 负责接线与真正生成。经 qianmu-reader.js 一并导出。
import { flattenToc } from './qianmu-reader-units.js';

export const PROACTIVE_DEFAULTS = Object.freeze({ enabled: false, chapterEnd: true, pause: true, gapMinutes: 15, sound: '', volume: 80 });
export const PROACTIVE_PAUSE_MS = 180000;    // 同一页停满三分钟才算「停下来一会」
export const PROACTIVE_SETTLE_MS = 5000;     // 翻进下一章后稍等再开口，不抢在翻页动作上
const CHAPTER_MIN_CHARS = 400;               // 扉页、卷首这类短页不算一章

const whole = (value, min, max, fallback) => (value !== '' && value !== null && Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Math.round(Number(value)))) : fallback);

/** sound：''＝不响；'preset:编号'／'local:编号'／'url'＝沿用聊天通知里的铃声，但选择单独存在这里。 */
export function normalizeProactive(raw) {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    enabled: v.enabled === true, chapterEnd: v.chapterEnd !== false, pause: v.pause !== false,
    gapMinutes: whole(v.gapMinutes, 1, 1440, PROACTIVE_DEFAULTS.gapMinutes),
    sound: /^(?:(?:preset|local):[\w-]{1,64}|url)$/.test(v.sound) ? v.sound : '',
    volume: whole(v.volume, 0, 100, PROACTIVE_DEFAULTS.volume),
  };
}

/** 距离可以开口还差多少毫秒；没聊过（或旧消息没记时间）就不用等。 */
export function proactiveWait(config, messages, now) {
  const last = (messages || []).reduce((max, m) => Math.max(max, Number(m?.ts) || 0), 0);
  return last ? Math.max(0, last + config.gapMinutes * 60000 - now) : 0;
}

/**
 * 这一次移动是不是顺着读完了一章。prev＝移动前 { ch, seenCh, seenTo }，loc＝书视图报来的新位置。
 * 从目录跳走、往回翻都不算。漫画一页就是一个单元，按目录里的话来分；没有目录就只认整本读完。
 * 返回 null 或 { index, label, last }。
 */
export function finishedChapter({ cache, comic = false, prev, loc } = {}) {
  const chapters = cache?.chapters || [], total = chapters.length;
  if (!total || !loc?.start || !loc.end || !prev || !Number.isInteger(prev.seenCh)) return null;
  const size = (i) => cache.projection?.lengthOf?.(i) ?? String(chapters[i]?.content || '').length;
  const reached = (ch, off, i) => ch > i || (ch === i && (comic || off >= size(i) - 20));
  const from = prev.ch, to = loc.start.ch;
  if (reached(loc.end.ch, loc.end.off, total - 1) && !reached(prev.seenCh, prev.seenTo, total - 1) && loc.end.ch <= prev.seenCh + 2) return { index: total - 1, label: '', last: true };
  if (to <= from || to > prev.seenCh + 1 || !reached(prev.seenCh, prev.seenTo, to - 1)) return null;
  if (comic) {
    const rows = flattenToc(cache.toc).map(({ node }) => node).filter((node) => !node.broken && Number.isInteger(node.unit)).sort((a, b) => a.unit - b.unit);
    if (rows.length < 2 || rows.length > total / 3) return null;   // 目录一页一条的，不当作话
    const next = rows.findIndex((row) => row.unit > from && row.unit <= to);
    return next > 0 ? { index: rows[next].unit - 1, label: rows[next - 1].label || '', last: false } : null;
  }
  for (let i = to - 1; i >= from; i--) if (size(i) >= CHAPTER_MIN_CHARS) return { index: i, label: String(chapters[i]?.title || ''), last: false };
  return null;
}

/**
 * 盯着时机。config()＝当前设定；messages()＝这本书的对话；ready()＝'yes'｜'later'（在打字、页面没露面，过会再看）｜'no'；
 * speak(opener)＝真正开口。停在同一页只开口一次，翻页后重新计时；一章在一次打开里只算读完一次。
 */
export function createProactive({ config, messages, ready, speak, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) }) {
  let pauseTimer = null, chapterTimer = null, seq = 0;
  const done = new Set();
  const fire = (opener) => { clearTimer(pauseTimer); pauseTimer = null; void speak({ id: `${now().toString(36)}-${++seq}`, ...opener }); };
  function armPause(ms = PROACTIVE_PAUSE_MS) { clearTimer(pauseTimer); pauseTimer = setTimer(onPause, ms); }
  function onPause() {
    pauseTimer = null;
    const cfg = config();
    if (!cfg.enabled || !cfg.pause) return;
    const wait = proactiveWait(cfg, messages(), now()), state = wait ? 'later' : ready();
    if (state === 'later') armPause(wait || PROACTIVE_PAUSE_MS); else if (state === 'yes') fire({ kind: 'pause' });
  }
  function onChapter(chapter) {
    chapterTimer = null;
    const cfg = config();
    if (cfg.enabled && cfg.chapterEnd && !proactiveWait(cfg, messages(), now()) && ready() === 'yes') fire({ kind: 'chapter', label: chapter.label, last: chapter.last });
  }
  return Object.freeze({
    moved(chapter = null) {
      armPause();
      if (!chapter || done.has(chapter.index)) return;
      done.add(chapter.index); clearTimer(chapterTimer);
      chapterTimer = setTimer(() => onChapter(chapter), PROACTIVE_SETTLE_MS);
    },
    rearm: () => armPause(),
    stop() { clearTimer(pauseTimer); clearTimer(chapterTimer); pauseTimer = chapterTimer = null; done.clear(); },
  });
}

/** 主动开口时代替「对方刚说」的那一段。 */
export function proactiveCue(opener, user, rangeHint) {
  const scene = opener?.kind === 'chapter'
    ? opener.last ? `${user}刚把这本书读到最后一页，还没说话。` : `${user}刚读完${opener.label ? `「${opener.label}」` : '一章'}，还没说话。`
    : `${user}在眼前这一页停了一会儿，没有说话。`;
  return `【此刻】\n${scene}这次由你先开口。\n\n（从刚读到的内容里挑一处你自己在意的，随口说起。只谈已经读到的部分。别问${user}为什么停下、读得怎么样，别催着往下读，也别重复前面聊过的话。用${rangeHint}句话，一句一行，就是你本人在发消息。`;
}

/** 提示音下拉：不响、聊天通知里的预设、链接、本地铃声。选中的那个已被移除时回到「不响」。 */
function soundOptions(sound, { presets = [], localSounds = [], hasUrl = false }, esc) {
  const option = (value, label) => `<option value="${esc(value)}"${value === sound ? ' selected' : ''}>${esc(label)}</option>`;
  const groups = new Map();
  for (const item of presets) groups.set(item.group, (groups.get(item.group) || '') + option(`preset:${item.id}`, item.label));
  if (localSounds.length) groups.set('本地铃声', localSounds.map((item) => option(`local:${item.id}`, item.name)).join(''));
  return option('', '不响') + (hasUrl ? option('url', '链接铃声') : '') + [...groups].map(([name, rows]) => `<optgroup label="${esc(name)}">${rows}</optgroup>`).join('');
}

export function renderProactiveCard(config, sounds, toggle, esc) {
  const row = (key, label) => `<div class="sd-reader-mrow"><span class="sd-reader-mrow-lab">${label}</span>${toggle(`sd-reader-proactive-${key}`, config[key])}</div>`;
  return `<section class="sd-reader-center-section sd-reader-proactive">
      <div class="sd-reader-center-section-head"><span><i class="fa-solid fa-bell"></i><b>书友主动对话</b></span>${toggle('sd-reader-proactive-enabled', config.enabled)}</div>
      ${config.enabled ? `${row('chapterEnd', '读完一章')}
      ${row('pause', '停下来一会')}
      <div class="sd-reader-setup-compact-grid">
        <label class="sd-reader-setup-compact"><span>间隔（分钟）</span><input type="number" class="sd-reader-setup-num sd-reader-proactive-gapMinutes" min="1" max="1440" step="1" value="${config.gapMinutes}"></label>
        <label class="sd-reader-setup-compact"><span>音量</span><input type="number" class="sd-reader-setup-num sd-reader-proactive-volume" min="0" max="100" step="5" value="${config.volume}"></label>
        <label class="sd-reader-setup-compact sd-reader-proactive-soundrow"><span>提示音</span><select class="sd-reader-minput sd-reader-proactive-sound">${soundOptions(config.sound, sounds, esc)}</select></label>
      </div>` : ''}
    </section>`;
}

/** 设定卡里动了哪一项：返回 { key, config }，不是这张卡的返回 null。数字框写回夹好的值。 */
export function readProactiveField(target, config) {
  const key = Object.keys(PROACTIVE_DEFAULTS).find((name) => target?.classList?.contains(`sd-reader-proactive-${name}`));
  if (!key) return null;
  const next = normalizeProactive({ ...config, [key]: typeof PROACTIVE_DEFAULTS[key] === 'boolean' ? !!target.checked : target.value });
  if (typeof PROACTIVE_DEFAULTS[key] === 'number') target.value = String(next[key]);
  return { key, config: next };
}
