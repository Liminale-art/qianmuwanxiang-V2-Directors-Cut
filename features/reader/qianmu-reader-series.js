// 系列：从书名认出同一套书（分卷、上中下、番外，或「系列名 分册名」），不另存归属——书名改了、书删了，叠自然跟着变。
// 书上的 series 字段只在用户动过时才有：字符串＝手定的系列名，空串＝这本单独放。只管数据，不碰界面。

const CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const NUM = '(?:\\d{1,3}(?:\\.\\d)?|[零〇一二两三四五六七八九十百]{1,5})';
const SEP = '[\\s:·・—–\\-_,，、~/|]';
const UNIT = '[卷部册冊集辑輯季]';
const RULES = [
  // 第三卷、卷03、三部、vol.3
  { re: new RegExp(`^(.+?)${SEP}*(?:第\\s*(${NUM})\\s*${UNIT}|${UNIT}\\s*(${NUM})|(${NUM})\\s*${UNIT}|(?:vol(?:ume)?|book|part)\\.?\\s*(\\d{1,3})|#\\s*(\\d{1,3}))(?:之|${SEP})*(.*)$`, 'i'), read: m => ({ n: numberOf(m[2] || m[3] || m[4] || m[5] || m[6]), rest: m[7] }) },
  // 番外、外传、特典（可带序号）
  { re: new RegExp(`^(.+?)${SEP}*(番外|外传|外傳|前传|前傳|后传|後傳|特典|别册|別冊|设定集|設定集)[篇集]?${SEP}*(${NUM})?${SEP}*(.*)$`), read: m => ({ n: 1000 + (m[3] ? numberOf(m[3]) : 0), rest: [m[2], m[3], m[4]].filter(Boolean).join(' ') }) },
  // 上、中、下：要么带「册」，要么前面有分隔
  { re: new RegExp(`^(.+?)(?:${SEP}+([上中下])${UNIT}?|([上中下])${UNIT})$`), read: m => ({ n: '上中下'.indexOf(m[2] || m[3]) + 1, rest: `${m[2] || m[3]}册` }) },
  // 书名后直接跟数字，后面可再有分册名：三体2：黑暗森林
  { re: new RegExp(`^(.*[^\\d.\\s:·・—–\\-_,，、~/|])${SEP}*(\\d{1,3})(?:${SEP}+(.*))?$`), read: m => ({ n: Number(m[2]), rest: m[3] || '' }) },
  { re: new RegExp(`^(.+?)${SEP}+([一二三四五六七八九十]{1,3})$`), read: m => ({ n: numberOf(m[2]), rest: '' }) },
  // 罗马数字：三体III、Dune II
  { re: new RegExp(`^(.*[\\u3040-\\u30ff\\u3400-\\u9fff]|.+?${SEP}+)${SEP}*(I{1,3}|IV|VI{0,3}|IX|X)(?:${SEP}+(.*))?$`), read: m => ({ n: ROMAN.indexOf(m[2]) + 1, rest: m[3] || '' }) },
];
const NOISE = /^(?:漫画|小说|轻小说|完结|已完结|全本|精校|精校版|校对版|电子书|扫图|汉化|中文版|epub|mobi|txt|azw3|cbz)$/i;
const GENERIC = /^(?:漫画|小说|全集|图解|文集|选集|未命名书籍)$/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;

function numberOf(text) {
  if (/^\d/.test(text)) return Number(text);
  let total = 0, digit = 0;
  for (const ch of String(text)) {
    if (ch === '百') { total += (digit || 1) * 100; digit = 0; } else if (ch === '十') { total += (digit || 1) * 10; digit = 0; } else digit = CN[ch] ?? 0;
  }
  return total + digit;
}
const trimSep = s => String(s || '').replace(new RegExp(`^${SEP}+|${SEP}+$`, 'g'), '').trim();
const keyOf = s => trimSep(s).toLowerCase().replace(/[\s·・:\-—–_]+/g, '');

/** 括号：分卷留下，「漫画」「完结」之类去掉；书名全在括号里时取括号里的字。hint：括号里写着「系列名＋第几卷」。 */
function unwrap(title) {
  const text = String(title || '').normalize('NFKC').replace(/[《》]/g, ' ');
  const inner = [];
  let hint = null;
  const outside = text.replace(/[([【「『]([^)\]】」』]*)[)\]】」』]/g, (_, raw) => {
    const body = raw.trim();
    if (!body || NOISE.test(body)) return ' ';
    if (new RegExp(`^(?:第?\\s*${NUM}\\s*${UNIT}?|${UNIT}\\s*${NUM}|[上中下]${UNIT}?|(?:番外|外传|特典)[篇集]?\\s*\\d*)$`).test(body)) return ` ${body} `;
    const parsed = parseVolume(body);
    if (parsed && keyOf(parsed.base).length >= 2) hint ||= parsed; else inner.push(body);
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  const bare = parseVolume(`〇${outside}`)?.base === '〇' || !trimSep(outside);   // 括号外只剩卷号
  return { text: bare && inner.length ? `${inner.at(-1)} ${outside}`.trim() : outside, hint };
}

function parseVolume(text) {
  for (const { re, read } of RULES) {
    const m = re.exec(text);
    if (!m) continue;
    const base = trimSep(m[1]), out = read(m);
    if (!base || /^\d+$/.test(base) || base === '第') continue;
    return { base, n: out.n, rest: trimSep(out.rest) };
  }
  return null;
}

/** 「系列名 分册名」里的系列名；空格只在中文之间算分隔。 */
function prefixOf(text) {
  const m = /^(.+?)(\s*[:·・—–]+\s*|\s+-\s+|(?<=[\u3040-\u30ff\u3400-\u9fff])\s+(?=[\u3040-\u30ff\u3400-\u9fff]))(.+)$/.exec(text);
  if (!m) return null;
  const [, head, sep, rest] = m;
  if (keyOf(head).length < (CJK.test(head) ? 2 : 3) || GENERIC.test(head)) return null;
  return { base: trimSep(head), rest: trimSep(rest), dot: /[·・]/.test(sep) };
}

const authorKey = author => String(author || '').normalize('NFKC').replace(/[([【][^)\]】]*[)\]】]/g, '').replace(/[\s·・.,，、]|著|编|绘/g, '').toLowerCase();
const sameAuthor = (a, b) => !a || !b || a.includes(b) || b.includes(a);
const partOf = rest => { const m = /(?:^|\s)([上中下])[卷部册冊]?$/.exec(rest || ''); return m ? '上中下'.indexOf(m[1]) + 1 : 0; };

function commonName(items, fallback) {
  const [first, ...others] = items.map(item => item.text);
  let end = first.length;
  for (const text of others) { let i = 0; while (i < end && text[i] === first[i]) i++; end = i; }
  const name = trimSep(first.slice(0, end)).replace(/[与和之的]$/, '');
  return CJK.test(name) && name.length > fallback.length ? trimSep(name) : fallback;
}

/** 返回 Map<书 id, { key, name, n, part, label }>；不成系列的书不在里面。 */
export function detectSeries(books) {
  const items = (Array.isArray(books) ? books : []).filter(book => book?.id).map(book => {
    const { text, hint } = unwrap(book.title), own = parseVolume(text);
    return { book, text, volume: hint ? { ...hint, rest: text } : own, prefix: prefixOf(text), kind: book.mode === 'comic' ? 'c' : 't', author: authorKey(book.author), auto: null };
  });
  const authors = new Set(items.map(item => item.author).filter(author => author.length >= 2));
  // 分组：同一种书、同名、作者不冲突
  const gather = (list, baseOf) => {
    const groups = [];
    for (const item of list) {
      const base = baseOf(item); if (!base) continue;
      const key = keyOf(base); if (!key) continue;
      let group = groups.find(g => g.key === key && g.kind === item.kind && sameAuthor(g.author, item.author));
      if (!group) groups.push(group = { key, kind: item.kind, author: item.author, name: base, items: [] });
      group.author ||= item.author; group.items.push(item);
    }
    return groups;
  };
  const settle = (group, placeOf) => {
    for (const item of group.items) item.auto = { key: `${group.kind}:${group.key}:${group.author}`, base: group.key, name: group.name, ...placeOf(item) };
  };
  const byVolume = item => ({ n: item.volume.n, part: partOf(item.volume.rest), rest: item.volume.rest });
  const settled = [];
  for (const group of gather(items, item => item.volume?.base)) {
    if (new Set(group.items.map(item => `${item.volume.n}/${item.volume.rest}`)).size < 2) continue;
    settle(group, byVolume); settled.push(group);
  }
  // 名字正好是系列名的（没写卷号的第一本），以及「系列名 分册名」
  for (const item of items) {
    if (item.auto) continue;
    const mine = [item.volume?.base, item.prefix?.base, item.text];
    const home = settled.find(g => g.kind === item.kind && sameAuthor(g.author, item.author) && mine.some(base => base && keyOf(base) === g.key));
    if (!home) continue;
    const exact = keyOf(item.text) === home.key;
    item.auto = { ...home.items[0].auto, n: exact ? 0.5 : item.volume && keyOf(item.volume.base) === home.key ? item.volume.n : 900, part: 0, rest: exact ? '' : item.volume?.rest || item.prefix?.rest || '' };
  }
  const usable = item => !item.auto && item.prefix && ![...authors].some(a => a.includes(keyOf(item.prefix.base)) || keyOf(item.prefix.base) === a);
  for (const group of gather(items.filter(usable), item => item.prefix.base)) {
    if (new Set(group.items.map(item => keyOf(item.prefix.rest))).size < 2) continue;
    if (group.key.length < 3 && group.items.every(item => item.prefix.dot && !item.author)) continue;   // 多半是人名里的间隔号
    group.name = commonName(group.items, group.name);
    settle(group, item => ({ n: item.volume?.n ?? 900, part: 0, rest: trimSep(item.text.slice(group.name.length)) || item.prefix.rest }));
  }
  // 用户手定的：改过名的系列，后来的分卷也跟过去；空串的单独放
  const renamed = new Map();
  for (const { book, auto } of items) if (auto && typeof book.series === 'string' && book.series.trim()) renamed.set(auto.key, book.series.trim());
  const out = new Map();
  for (const { book, auto, volume, text } of items) {
    if (book.series === '') continue;
    const manual = typeof book.series === 'string' ? book.series.trim() : auto ? renamed.get(auto.key) || '' : '';
    if (!manual && !auto) continue;
    const n = auto?.n ?? volume?.n ?? 900, rest = auto ? auto.rest : volume?.rest || '';
    out.set(book.id, { key: manual ? `m:${manual.toLowerCase()}` : auto.key, name: manual || auto.name, n, part: auto?.part || 0,
      label: rest || (n >= 1 && n < 900 ? `第 ${n} 卷` : text) });
  }
  return out;
}

/** 一层书架里要摆的：单本 { book } 或一叠 { series: { key, name, books, labels } }。叠放在它最靠前那一本的位置，叠里按卷序。 */
export function shelveSeries(sortedBooks, series) {
  const groups = new Map();
  for (const book of sortedBooks) { const at = series.get(book.id); if (at) (groups.get(at.key) || groups.set(at.key, []).get(at.key)).push(book); }
  const out = [], placed = new Set();
  for (const book of sortedBooks) {
    const at = series.get(book.id), list = at && groups.get(at.key);
    if (!list || list.length < 2) { out.push({ book }); continue; }
    if (placed.has(at.key)) continue;
    placed.add(at.key);
    const books = [...list].sort((a, b) => { const x = series.get(a.id), y = series.get(b.id); return x.n - y.n || x.part - y.part || (a.addedAt || 0) - (b.addedAt || 0); });
    out.push({ series: { key: at.key, name: at.name, books, labels: books.map(item => series.get(item.id).label) } });
  }
  return out;
}

/** 编辑书籍里填的系列名 → 存到书上的值：undefined＝照书名自动认。 */
export function seriesFieldValue(input, book, books) {
  const name = String(input || '').trim().slice(0, 60);
  const auto = detectSeries(books.map(item => (item.id === book.id ? { ...item, series: undefined } : item))).get(book.id)?.name || '';
  return name === auto ? undefined : name;
}
