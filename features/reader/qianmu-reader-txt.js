// TXT 解码与分章（方案 4.4、4.7）。纯函数，不碰 DOM、不读设置，Worker 与主线程共用。
// 分章「宁可漏认」：每条规则都算命中数、序号连续率与平均章长，只有像真章节的规则才用；
// 都不像时按字数切。新书的投影是规整后的全文，单元只是上面的区间，所以换规则不改变任何全局坐标。

/* ---------- 编码 ---------- */

export const TXT_ENCODING_CHOICES = Object.freeze(['utf-8', 'gb18030', 'big5', 'utf-16le', 'utf-16be', 'shift_jis']);

// 常用字（简体前五百左右，加上与之对应的繁体字形）。用来判断 GB18030 与 Big5 哪种解得通：解错时几乎全是生僻字。
const COMMON_HANS = '的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工己话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山五太水万市眼体别处总才场师书比住员九笑性通目华报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战干接它许八特觉望直服毛林题建南度统色字请交爱让认算论百吃义科怎元社术结六功指思非流每青管夫连远资队跟带花快条院变联言权往展该领传近留红治决周保达办运武半候七必城父强步完革深区即求品士转量空甚众技轻程告江语英基派满式李息写呢识极令黄德收脸钱党倒未持取设始版双历越史商千片容研像找友孩站广改议形委早房音火际则首单据导影失拿网香似斯专石若兵弟谁校志飞观争究包组造落视济喜离虽坐集编宝谈府拉黑且随格尽剑讲布杀微怕母调局根曾准团段终乐切级克精哪官示冷';
const COMMON_HANT = '們這個說時會學國對來後經過還發現實點長開關頭問題見間無愛親與東車書當電話麼樣種從應該讓認識讀聽體處難請進動將幾給錢機氣網總區業單導員記議設計歷則們爲為裡裏聲兒氣兩萬東邊聯與們變傳樂軍權產務動達運錢黨歲團隊雖語誰調難響輕鬆風飛馬魚鳥麗';
let commonSet = null;
const common = () => (commonSet ||= new Set([...COMMON_HANS, ...COMMON_HANT]));

/** 解码文本里常用字占汉字的比例，以及替换符的比例。 */
export function textQuality(text) {
  let cjk = 0, hits = 0, bad = 0;
  const set = common();
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c === 0xFFFD) { bad++; continue; }
    if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x20000 && c <= 0x2FFFF)) { cjk++; if (set.has(ch)) hits++; }
  }
  const len = Math.max(1, text.length);
  return { common: cjk ? hits / cjk : 0, cjk, replacement: bad / len };
}

// 取样：前 64 KB、中段 16 KB、尾部 16 KB（多字节编码切在中间时首尾会多一两个替换符，比例不受影响）。
function samples(bytes) {
  const n = bytes.length;
  if (n <= 96 * 1024) return [bytes];
  const mid = Math.floor(n / 2);
  return [bytes.subarray(0, 64 * 1024), bytes.subarray(mid, mid + 16 * 1024), bytes.subarray(n - 16 * 1024)];
}

function decodeWith(encoding, bytes, fatal = false) {
  return new TextDecoder(encoding, fatal ? { fatal: true } : undefined).decode(bytes);
}

/**
 * 判断 TXT 的编码。返回 { encoding, uncertain, bom, scores }；uncertain 时由用户在预览里选。
 * 顺序：BOM → 严格 UTF-8 → 无 BOM 的 UTF-16（NUL 的奇偶分布）→ GB18030 与 Big5 按常用字命中率打分。
 */
export function detectTxtEncoding(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return { encoding: 'utf-8', bom: 3, uncertain: false, scores: {} };
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return { encoding: 'utf-16le', bom: 2, uncertain: false, scores: {} };
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return { encoding: 'utf-16be', bom: 2, uncertain: false, scores: {} };
  // 无 BOM 的 UTF-16 先看：NUL 字节在 UTF-8 里也合法，严格 UTF-8 试解拦不住它
  const head = bytes.subarray(0, Math.min(bytes.length, 4096));
  let evenNul = 0, oddNul = 0;
  for (let i = 0; i < head.length; i++) if (head[i] === 0) { if (i % 2) oddNul++; else evenNul++; }
  const half = Math.max(1, head.length / 2);
  if (oddNul / half > 0.3 && evenNul / half < 0.05) return { encoding: 'utf-16le', bom: 0, uncertain: false, scores: {} };
  if (evenNul / half > 0.3 && oddNul / half < 0.05) return { encoding: 'utf-16be', bom: 0, uncertain: false, scores: {} };
  let utf8 = true;
  try { decodeWith('utf-8', bytes, true); } catch (error) { utf8 = !(error instanceof TypeError); }
  if (utf8) return { encoding: 'utf-8', bom: 0, uncertain: false, scores: {} };
  const scores = {};
  for (const encoding of ['gb18030', 'big5']) {
    const parts = samples(bytes).map(part => textQuality(decodeWith(encoding, part)));
    const cjk = parts.reduce((s, p) => s + p.cjk, 0);
    scores[encoding] = {
      common: cjk ? parts.reduce((s, p) => s + p.common * p.cjk, 0) / cjk : 0,
      replacement: parts.reduce((s, p) => s + p.replacement, 0) / parts.length,
    };
  }
  const gb = scores.gb18030, big5 = scores.big5;
  const pick = gb.common - gb.replacement * 10 >= big5.common - big5.replacement * 10 ? 'gb18030' : 'big5';
  const best = scores[pick], other = scores[pick === 'gb18030' ? 'big5' : 'gb18030'];
  const uncertain = best.replacement > 0.005 || best.common - other.common < 0.10;
  return { encoding: pick, bom: 0, uncertain, scores };
}

export function decodeTxtBytes(input, encoding) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const detected = encoding ? { encoding, bom: 0 } : detectTxtEncoding(bytes);
  let bom = detected.bom || 0;
  if (encoding === 'utf-8' && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) bom = 3;
  if ((encoding === 'utf-16le' && bytes[0] === 0xFF && bytes[1] === 0xFE) || (encoding === 'utf-16be' && bytes[0] === 0xFE && bytes[1] === 0xFF)) bom = 2;
  return decodeWith(detected.encoding, bytes.subarray(bom));
}

/* ---------- 规整（投影规则 6） ---------- */

/** 逐行去掉首尾空白（含全角空格）、\r\n→\n、连续空行压成一行空行、整体 trim。 */
export function normalizeTxt(text) {
  const lines = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let blank = false;
  for (const raw of lines) {
    const line = raw.replace(/^[\s　 ﻿]+|[\s　 ﻿]+$/g, '');
    if (!line) { if (out.length && !blank) { out.push(''); blank = true; } continue; }
    out.push(line); blank = false;
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/* ---------- 章名规则 ---------- */

const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 壹: 1, 贰: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9 };
const CN_UNIT = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };
const EN_NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

/** 序号 → 整数：阿拉伯、全角数字、中文数字（含大写）、罗马数字、英文 one…twenty。认不出为 null。 */
export function sequenceNumber(raw) {
  const s = String(raw || '').trim().replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0));
  if (/^\d+$/.test(s)) return Number(s);
  if (/^[IVXLCDM]+$/i.test(s)) {
    const map = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
    let total = 0;
    const t = s.toLowerCase();
    for (let i = 0; i < t.length; i++) { const v = map[t[i]], next = map[t[i + 1]] || 0; total += v < next ? -v : v; }
    return total;
  }
  const en = EN_NUMBERS.indexOf(s.toLowerCase());
  if (en >= 0) return en;
  if (/^[零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+$/.test(s)) {
    let total = 0, section = 0, digit = 0;
    for (const ch of s) {
      if (ch in CN_DIGIT) digit = CN_DIGIT[ch];
      else if (ch in CN_UNIT) { section += (digit || 1) * CN_UNIT[ch]; digit = 0; }
      else if (ch === '万') { total += (section + digit) * 10000; section = 0; digit = 0; }
    }
    const value = total + section + digit;
    // 「一二三」这类逐字写法：没有位名时按十进制逐位拼
    if (!/[十百千万拾佰仟]/.test(s) && s.length > 1) return Number([...s].map(ch => CN_DIGIT[ch]).join(''));
    return value;
  }
  return null;
}

const NUM = '[0-9０-９零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+';
const SEP = '[ \\t\\u3000:：·、.．—\\-]{0,3}';
const TAIL = `(?:${SEP}(\\S.{0,29}))?`;
const EN_NUM = '(\\d+|[IVXLCDM]+|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Eleven|Twelve|Thirteen|Fourteen|Fifteen|Sixteen|Seventeen|Eighteen|Nineteen|Twenty)';

// kind：chapter 章；volume 卷；special 特殊段（只在章或卷有命中时启用，不计连续率）；weak 弱规则（连续率要 ≥ 90%）。
export const TXT_RULES = Object.freeze([
  { id: 'chapter', label: '第N章', kind: 'chapter', re: new RegExp(`^第[ \\t\\u3000]*(${NUM})[ \\t\\u3000]*[章回节節话話集幕折]${TAIL}$`) },
  { id: 'volume', label: '第N卷', kind: 'volume', re: new RegExp(`^(?:第[ \\t\\u3000]*(${NUM})[ \\t\\u3000]*[卷部册冊]|卷[ \\t\\u3000]*([0-9０-９零〇一二两三四五六七八九十百千]+)|(番外卷|终卷|最终卷))${TAIL}$`) },
  { id: 'special', label: '序章、楔子、后记', kind: 'special', re: /^(?:序章|序言|序|楔子|引子|前言|后记|後記|尾声|尾聲|终章|終章|番外(?:[0-9０-９一二三四五六七八九十]+|篇)?|后序|跋|附录|附錄|作者的话)(?:[ \t　:：·、]{1,2}\S.{0,19})?$/ },
  { id: 'english', label: 'Chapter N', kind: 'chapter', re: new RegExp(`^(?:Chapter|CHAPTER|Part|PART|Book|BOOK)[ \\t]+${EN_NUM}\\b.{0,40}$`) },
  { id: 'english-special', label: 'Prologue、Epilogue', kind: 'special', re: /^(?:Prologue|Epilogue|Preface|Introduction|Afterword|Interlude)\b.{0,30}$/ },
  { id: 'numeric', label: '1、标题', kind: 'weak', re: /^([0-9０-９]{1,4})[、.．]\S.{0,29}$/ },
  { id: 'cn-numeric', label: '一、标题', kind: 'weak', re: /^([零〇一二两三四五六七八九十百千]{1,6})[、.．]\S.{0,29}$/ },
]);
const PRIMARY = ['chapter', 'volume', 'english', 'numeric', 'cn-numeric'];
const SPECIAL_FOR = { chapter: 'special', volume: 'special', english: 'english-special' };

// 整行不超过 40 字、不以句读结尾、不在引号里（方案 4.4）。自定义规则由用户定，不管引号。
function titleShaped(line, custom = false) {
  if (!line || line.length > 40) return false;
  if (/[，,。！？；…!?;]$/.test(line)) return false;
  if (!custom && /^[「『“"‘'（(《〈【]/.test(line)) return false;
  return true;
}

/**
 * 自定义规则：{ mode:'simple', prefix, number:'any'|'arabic'|'chinese', suffix, volumePrefix?, volumeSuffix? }
 * 或 { mode:'regex', chapter:'源码', volume:'源码' }。返回 [{id, label, kind, re}]，写错的正则抛错。
 */
export function compileCustomRules(custom) {
  if (!custom || typeof custom !== 'object') return [];
  const esc = s => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [];
  if (custom.mode === 'regex') {
    if (String(custom.chapter || '').trim()) out.push({ id: 'custom', label: '自定义', kind: 'chapter', re: new RegExp(String(custom.chapter).slice(0, 400)) });
    if (String(custom.volume || '').trim()) out.push({ id: 'custom-volume', label: '自定义卷', kind: 'volume', re: new RegExp(String(custom.volume).slice(0, 400)) });
    return out;
  }
  const num = custom.number === 'arabic' ? '[0-9０-９]+' : custom.number === 'chinese' ? '[零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+' : NUM;
  const prefix = esc(String(custom.prefix || '').slice(0, 20)), suffix = esc(String(custom.suffix || '').slice(0, 20));
  if (prefix || suffix) out.push({ id: 'custom', label: '自定义', kind: 'chapter', re: new RegExp(`^${prefix}[ \\t\\u3000]*(${num})[ \\t\\u3000]*${suffix}${TAIL}$`) });
  const vp = esc(String(custom.volumePrefix || '').slice(0, 20)), vs = esc(String(custom.volumeSuffix || '').slice(0, 20));
  if (vp || vs) out.push({ id: 'custom-volume', label: '自定义卷', kind: 'volume', re: new RegExp(`^${vp}[ \\t\\u3000]*(${num})[ \\t\\u3000]*${vs}${TAIL}$`) });
  return out;
}

function hitOf(rule, line) {
  if (!titleShaped(line, rule.id.startsWith('custom'))) return null;
  const m = rule.re.exec(line);
  if (!m) return null;
  if (rule.kind !== 'special' && m[m.length - 1] && /[，,。！？；…!?;]$/.test(m[m.length - 1])) return null;
  const raw = m.slice(1).find(v => v != null && v !== '' && sequenceNumber(v) != null);
  return { seq: raw != null ? sequenceNumber(raw) : null };
}

function continuity(hits, volumeIndexes) {
  if (hits.length < 2) return 0;
  let ok = 0;
  for (let i = 1; i < hits.length; i++) {
    const a = hits[i - 1].seq, b = hits[i].seq;
    if (a != null && b === a + 1) ok++;
    else if (b === 1 && volumeIndexes?.some(v => v > hits[i - 1].index && v < hits[i].index)) ok++;   // 每卷重新编号
  }
  return ok / (hits.length - 1);
}

/**
 * 对一串行（TXT 的行，或 EPUB 块的文字）统计各规则的命中。lines：字符串数组（已 trim）；totalChars 用来算平均章长。
 * 返回 { stats: [{id, label, kind, count, continuity, avgLength, titles:[前 50]}], hits: {ruleId: [{index, title, seq}]} }。
 */
export function analyzeTitleRules(lines, { totalChars = 0, custom = null } = {}) {
  const rules = [...TXT_RULES, ...compileCustomRules(custom)];
  const hits = Object.fromEntries(rules.map(r => [r.id, []]));
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line || line.length > 40) continue;
    for (const rule of rules) {
      const hit = hitOf(rule, line);
      if (hit) hits[rule.id].push({ index, title: line, seq: hit.seq });
    }
  }
  const total = totalChars || lines.reduce((s, l) => s + l.length + 1, 0);
  const volumeIndexes = [...hits.volume, ...(hits['custom-volume'] || [])].map(h => h.index);
  const stats = rules.map(rule => {
    const list = hits[rule.id];
    return {
      id: rule.id, label: rule.label, kind: rule.kind, count: list.length,
      continuity: rule.kind === 'special' ? 0 : continuity(list, rule.kind === 'chapter' ? volumeIndexes : null),
      avgLength: list.length ? Math.round(total / list.length) : 0,
      titles: list.slice(0, 50).map(h => h.title),
    };
  });
  return { stats, hits };
}

/** 「自动」：n ≥ 2、连续率 ≥ 70%（弱规则 ≥ 90%）、平均章长 ≥ 500 字的规则里取「连续率 × log n」最高的。都不满足为 null。 */
export function pickTitleRule(stats) {
  let best = null, bestScore = -1;
  for (const s of stats) {
    if (!PRIMARY.includes(s.id) && s.id !== 'custom') continue;
    const need = s.kind === 'weak' ? 0.9 : 0.7;
    if (s.count < 2 || s.continuity < need || s.avgLength < 500) continue;
    const score = s.continuity * Math.log(s.count);
    if (score > bestScore) { best = s.id; bestScore = score; }
  }
  return best;
}

/**
 * 按选定规则得出分章点：[{index, title, kind:'chapter'|'volume'}]，按行序。
 * 章规则带上卷规则与特殊段；卷至少 2 个、平均每卷 3 章以上才成层级（hierarchy=true），否则卷名当普通章。
 */
export function titleCuts(analysis, ruleId) {
  const { hits } = analysis;
  if (!ruleId || !hits[ruleId]) return { cuts: [], hierarchy: false };
  const isCustom = ruleId === 'custom';
  const chapter = hits[ruleId].map(h => ({ ...h, kind: 'chapter' }));
  let volume = [];
  if (ruleId === 'chapter') volume = hits.volume.map(h => ({ ...h, kind: 'volume' }));
  if (isCustom) volume = (hits['custom-volume'] || []).map(h => ({ ...h, kind: 'volume' }));
  if (ruleId === 'volume') { volume = []; }
  const special = SPECIAL_FOR[ruleId] ? hits[SPECIAL_FOR[ruleId]].map(h => ({ ...h, kind: 'chapter' })) : [];
  const hierarchy = volume.length >= 2 && chapter.length / volume.length >= 3;
  const byIndex = new Map();
  for (const h of [...special, ...chapter]) byIndex.set(h.index, h);
  for (const h of volume) byIndex.set(h.index, { ...h, kind: hierarchy ? 'volume' : 'chapter' });
  return { cuts: [...byIndex.values()].sort((a, b) => a.index - b.index), hierarchy };
}

/* ---------- TXT 分章 ---------- */

/**
 * 把规整后的全文分成单元。返回 { units: [{title, kind, start, length}], toc, rule, stats, hierarchy }。
 * rule：'auto' | 规则 id | 'custom' | 'length'（按字数）。单元首尾相接、覆盖全文（重新分章不动坐标）。
 */
export function splitTxtUnits(projection, { rule = 'auto', custom = null, fallbackChars = 2400, overrides = null } = {}) {
  const text = String(projection || '');
  const lineStarts = [], lines = [];
  for (let pos = 0; pos <= text.length;) {
    const end = text.indexOf('\n', pos);
    const stop = end < 0 ? text.length : end;
    lineStarts.push(pos); lines.push(text.slice(pos, stop));
    if (end < 0) break;
    pos = end + 1;
  }
  const analysis = analyzeTitleRules(lines, { totalChars: text.length, custom });
  const chosen = rule === 'auto' ? pickTitleRule(analysis.stats) : (rule === 'length' ? null : rule);
  let { cuts, hierarchy } = titleCuts(analysis, chosen);
  // 手动修正（S5）：按整行文字把某几行定为章、卷或正文；文字对不上的行记进 missing（「找不到原位置」）
  const fixes = txtOverrides(overrides), missing = [];
  if (fixes.length) {
    const want = new Map(fixes.map(o => [o.line, o.as])), found = new Set(), byIndex = new Map(cuts.map(c => [c.index, c]));
    lines.forEach((raw, index) => {
      const line = raw.trim(), as = want.get(line);
      if (!as) return;
      found.add(line);
      if (as === 'body') byIndex.delete(index); else byIndex.set(index, { index, title: line, kind: as, seq: null });
    });
    for (const o of fixes) if (!found.has(o.line)) missing.push(o.line);
    cuts = [...byIndex.values()].sort((a, b) => a.index - b.index);
    hierarchy = cuts.some(c => c.kind === 'volume');
  }
  let units = [];
  if (cuts.length) {
    const first = lineStarts[cuts[0].index];
    // 首章前有内容就单独成「扉页」，不论长短（规整后的全文不以空白开头，所以 first > 0 就是有内容）
    if (first > 0) units.push({ title: '扉页', kind: 'front', start: 0, line: 0, cut: null });
    cuts.forEach((cut, i) => units.push({ title: cut.title, kind: 'toc', start: i === 0 && !units.length ? 0 : lineStarts[cut.index], line: cut.index, cut }));
  } else {
    units = splitByLength(text, lineStarts, lines, fallbackChars);
  }
  units.forEach((u, i) => { u.length = (i + 1 < units.length ? units[i + 1].start : text.length) - u.start; });
  // 卷：卷名后面紧接着就是章（中间没有正文）时并进那一章，免得目录里多出一个只有卷名的单元
  if (hierarchy) {
    for (let i = units.length - 2; i >= 0; i--) {
      const u = units[i];
      if (u.cut?.kind !== 'volume' || units[i + 1].cut?.kind === 'volume') continue;
      const body = text.slice(u.start, u.start + u.length).split('\n').slice(1).join('').trim();
      if (body) continue;
      const next = units[i + 1];
      units.splice(i, 2, { ...next, start: u.start, length: u.length + next.length, volume: u.cut, volumeAt: 0, chapterOff: next.start - u.start });
    }
  }
  const toc = [];
  let volumeNode = null;
  units.forEach((u, unit) => {
    if (u.kind === 'front') { volumeNode = null; return; }
    const chapterOff = u.chapterOff ?? 0;
    if (u.volume) {
      volumeNode = { label: u.volume.title, unit, off: 0, depth: 0, children: [] };
      toc.push(volumeNode);
      volumeNode.children.push({ label: u.title, unit, off: chapterOff, depth: 1, children: [] });
      return;
    }
    if (hierarchy && u.cut?.kind === 'volume') { volumeNode = { label: u.title, unit, off: 0, depth: 0, children: [] }; toc.push(volumeNode); return; }
    const node = { label: u.title, unit, off: 0, depth: volumeNode ? 1 : 0, children: [] };
    (volumeNode ? volumeNode.children : toc).push(node);
  });
  return {
    units: units.map(u => ({ title: u.title, kind: u.kind, start: u.start, length: u.length })),
    toc, rule: chosen || 'length', stats: analysis.stats, hierarchy, missing,
  };
}

/** 手动修正表：[{line, as:'chapter'|'volume'|'body'}]，同一行只留最后一次；格式不对的丢掉。 */
export function txtOverrides(list) {
  const byLine = new Map();
  for (const o of Array.isArray(list) ? list : []) {
    const line = typeof o?.line === 'string' ? o.line.trim() : '';
    if (line && line.length <= 200 && ['chapter', 'volume', 'body'].includes(o.as)) { byLine.delete(line); byLine.set(line, o.as); }
  }
  return [...byLine].map(([line, as]) => ({ line, as }));
}

// 按字数切：在行首处切，单元首尾相接。标题「第 N 节」。
function splitByLength(text, lineStarts, lines, target) {
  const size = Math.max(500, Math.min(50000, Number(target) || 2400));
  const units = [{ title: '第 1 节', kind: 'toc', start: 0, line: 0, cut: null }];
  let unitStart = 0;
  for (let i = 1; i < lineStarts.length; i++) {
    if (lineStarts[i] - unitStart >= size) {
      units.push({ title: `第 ${units.length + 1} 节`, kind: 'toc', start: lineStarts[i], line: i, cut: null });
      unitStart = lineStarts[i];
    }
  }
  if (!text) return [{ title: '全文', kind: 'toc', start: 0, line: 0, cut: null }];
  return units;
}

/** 硬换行的英文 TXT：八成以上的行长落在一个窄区间、下一行多以小写开头 → 'reflow'（显示时把行内换行显示成空格）。 */
export function detectTxtWrap(projection) {
  const lines = String(projection || '').split('\n').filter(Boolean).slice(0, 4000);
  if (lines.length < 40) return 'line';
  const lengths = lines.map(l => l.length).sort((a, b) => a - b);
  const p10 = lengths[Math.floor(lengths.length * 0.1)], p90 = lengths[Math.floor(lengths.length * 0.9)];
  let lower = 0;
  for (let i = 1; i < lines.length; i++) if (/^[a-z]/.test(lines[i])) lower++;
  return p90 - p10 <= 20 && p90 >= 50 && lower / lines.length > 0.4 ? 'reflow' : 'line';
}

/** 整个 TXT 流程（Worker 里跑）：解码 → 规整 → 分章。encoding 给定时不再猜。 */
export function analyzeTxtBuffer(buffer, { encoding = '', rule = 'auto', custom = null, fallbackChars = 2400 } = {}) {
  const detected = encoding ? { encoding, uncertain: false, scores: {} } : detectTxtEncoding(buffer);
  const projection = normalizeTxt(decodeTxtBytes(buffer, detected.encoding));
  const split = splitTxtUnits(projection, { rule, custom, fallbackChars });
  return { encoding: detected.encoding, uncertain: !!detected.uncertain, projection, wrap: detectTxtWrap(projection), ...split };
}
