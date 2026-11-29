// 重新导入时的对位（方案 6.2）：旧投影 → 新投影的位置换算。纯函数，不碰 DOM，在 Worker 里跑（主线程退路同一组函数）。
//
// 两边都做 NFKC 规整、去空白、去插图占位（⟦img:n⟧、〔图〕、〔图：…〕），并留着回到原坐标的下标表；
// 以 24 字为窗口取哈希，只取在两边都恰好出现一次的窗口作锚点（长书按内容抽样，两边抽到的是同一批窗口）；
// 按锚点位置求最长递增子序列，得到单调的锚链，相邻锚点在同一对角线上就连成一段，再向两边逐字延伸；
// 段与段之间的空隙，两边长度相差在 20% 以内就线性插值，否则整段对不上。
// 输出 map(oldPos) → newPos | null，另有 before(p)（前面最近一个对得上的位置）与 after(p)（后面最近一个）。
export const ALIGN_WINDOW = 24;
export const GAP_TOLERANCE = 0.2;
export const OVERLAP_SAMPLES = 24, OVERLAP_SAMPLE_CHARS = 40, OVERLAP_MIN = 0.6;

const PLACEHOLDER = /⟦img:\d+⟧|〔图(?:：[^〕\n]*)?〕/g;
const SPACE = /\s/;

/** 规整：返回 { text, toNorm（原位置 p → 规整串里 p 之前有几个字，长 n+1）, toOrig（规整串第 k 个字来自原串哪一位，长 m+1） }。 */
export function normalizeForAlign(source) {
  const s = String(source || ''), n = s.length;
  const skip = new Uint8Array(n);
  for (const m of s.matchAll(PLACEHOLDER)) skip.fill(1, m.index, m.index + m[0].length);
  const toNorm = new Int32Array(n + 1), origOf = [];
  const cache = new Map();
  let out = '';
  for (let i = 0; i < n; i++) {
    toNorm[i] = out.length;
    const c = s[i];
    if (skip[i] || SPACE.test(c)) continue;
    let piece = c;
    const code = c.charCodeAt(0);
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < n) piece = c + s[i + 1];
    let folded = cache.get(piece);
    if (folded === undefined) { folded = piece.normalize('NFKC').replace(/\s+/g, ''); cache.set(piece, folded); }
    for (let k = 0; k < folded.length; k++) origOf.push(i);
    out += folded;
    if (piece.length === 2) { i++; toNorm[i] = out.length - folded.length; }
  }
  toNorm[n] = out.length;
  const toOrig = new Int32Array(out.length + 1);
  for (let k = 0; k < origOf.length; k++) toOrig[k] = origOf[k];
  toOrig[out.length] = n;
  return { text: out, toNorm, toOrig };
}

/** 内容核对：从旧投影均匀取 24 段、每段 40 字（规整后），在新投影里找到的比例。旧书太短时按 1 算。 */
export function contentOverlap(oldNorm, newNorm, { samples = OVERLAP_SAMPLES, size = OVERLAP_SAMPLE_CHARS } = {}) {
  if (oldNorm.length < size) return newNorm.includes(oldNorm) ? 1 : 0;
  let found = 0;
  const span = oldNorm.length - size;
  for (let i = 0; i < samples; i++) {
    const at = Math.floor(span * (samples === 1 ? 0.5 : i / (samples - 1)));
    if (newNorm.includes(oldNorm.slice(at, at + size))) found++;
  }
  return found / samples;
}

const B = 0x01000193;
function windowHashes(text, w) {
  const n = text.length - w + 1;
  if (n <= 0) return new Uint32Array(0);
  const out = new Uint32Array(n);
  let pow = 1;
  for (let i = 0; i < w - 1; i++) pow = Math.imul(pow, B);
  let h = 0;
  for (let i = 0; i < w; i++) h = (Math.imul(h, B) + text.charCodeAt(i)) | 0;
  out[0] = h;
  for (let i = 1; i < n; i++) {
    h = (Math.imul(h - Math.imul(text.charCodeAt(i - 1), pow), B) + text.charCodeAt(i + w - 1)) | 0;
    out[i] = h;
  }
  return out;
}
const mix = h => { h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return (h ^ (h >>> 13)) >>> 0; };

// 只在两边都出现一次的窗口。长书按哈希抽样（每 K 个取一个，两边按内容选，所以抽到同一批）。
function uniqueAnchors(a, b, w) {
  const ha = windowHashes(a, w), hb = windowHashes(b, w);
  const total = ha.length + hb.length;
  const k = total > 2000000 ? 8 : total > 400000 ? 4 : 1;
  const count = (hashes) => {
    const map = new Map();
    for (let i = 0; i < hashes.length; i++) {
      const h = hashes[i];
      if (k > 1 && mix(h) % k) continue;
      const seen = map.get(h);
      map.set(h, seen === undefined ? i : -1);
    }
    return map;
  };
  const ma = count(ha), mb = count(hb);
  const anchors = [];
  for (const [h, pa] of ma) {
    if (pa < 0) continue;
    const pb = mb.get(h);
    if (pb === undefined || pb < 0) continue;
    if (a.substr(pa, w) !== b.substr(pb, w)) continue;   // 哈希碰撞
    anchors.push(pa, pb);
  }
  const pairs = [];
  for (let i = 0; i < anchors.length; i += 2) pairs.push([anchors[i], anchors[i + 1]]);
  pairs.sort((x, y) => x[0] - y[0]);
  return pairs;
}

// 按旧位置排好的锚点，取新位置严格递增的最长子序列。
function longestChain(pairs) {
  const n = pairs.length, tails = [], prev = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const v = pairs[i][1];
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][1] < v) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const chain = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) chain.push(pairs[i]);
  return chain.reverse();
}

/**
 * 规整串上的对位：返回 runs（[a, b, len] 三元组的平铺 Int32Array，按 a、b 都递增、互不重叠）与 gapOk（第 i 段之前那个空隙能否插值，
 * 末尾多一个表示最后一段之后的空隙）。
 */
export function alignNormalized(a, b, w = ALIGN_WINDOW) {
  const chain = longestChain(uniqueAnchors(a, b, w));
  const runs = [];
  for (const [pa, pb] of chain) {
    const last = runs[runs.length - 1];
    if (last && pa - last[0] === pb - last[1] && pa <= last[0] + last[2]) { last[2] = Math.max(last[2], pa + w - last[0]); continue; }
    if (last && (pa < last[0] + last[2] || pb < last[1] + last[2])) {   // 与上一段重叠但不在同一对角线：截掉重叠部分
      const cut = Math.max(last[0] + last[2] - pa, last[1] + last[2] - pb);
      if (cut >= w) continue;
      runs.push([pa + cut, pb + cut, w - cut]);
      continue;
    }
    runs.push([pa, pb, w]);
  }
  // 逐字延伸：先全部向前（到上一段末尾），再全部向后（到下一段开头）。先向前，空隙两边相同的字（如「第」）归后一段，
  // 对不上的位置取前位、后位时才不会越过下一段真正对得上的字。
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i], prev = runs[i - 1];
    const minA = prev ? prev[0] + prev[2] : 0, minB = prev ? prev[1] + prev[2] : 0;
    while (r[0] > minA && r[1] > minB && a.charCodeAt(r[0] - 1) === b.charCodeAt(r[1] - 1)) { r[0]--; r[1]--; r[2]++; }
  }
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i], next = runs[i + 1];
    const maxA = next ? next[0] : a.length, maxB = next ? next[1] : b.length;
    while (r[0] + r[2] < maxA && r[1] + r[2] < maxB && a.charCodeAt(r[0] + r[2]) === b.charCodeAt(r[1] + r[2])) r[2]++;
  }
  // 合并延伸后首尾相接、同一对角线的段
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last[0] + last[2] === r[0] && last[1] + last[2] === r[1]) last[2] += r[2]; else merged.push(r);
  }
  const flat = new Int32Array(merged.length * 3);
  merged.forEach((r, i) => flat.set(r, i * 3));
  const gapOk = new Uint8Array(merged.length + 1);
  for (let i = 0; i <= merged.length; i++) {
    const a0 = i ? merged[i - 1][0] + merged[i - 1][2] : 0, b0 = i ? merged[i - 1][1] + merged[i - 1][2] : 0;
    const a1 = i < merged.length ? merged[i][0] : a.length, b1 = i < merged.length ? merged[i][1] : b.length;
    const ga = a1 - a0, gb = b1 - b0;
    gapOk[i] = ga > 0 && gb > 0 && Math.abs(ga - gb) <= GAP_TOLERANCE * Math.max(ga, gb) ? 1 : 0;
  }
  return { runs: flat, gapOk, lengths: [a.length, b.length] };
}

// 规整串上的查询：q 是旧串里的字位（0..a.length）。
function locate(al, q) {
  const { runs } = al, count = runs.length / 3;
  let lo = 0, hi = count;   // 第一个 a 起点 > q 的段
  while (lo < hi) { const mid = (lo + hi) >> 1; if (runs[mid * 3] <= q) lo = mid + 1; else hi = mid; }
  return lo;   // 段 lo-1 的起点 ≤ q
}
function mapNorm(al, q) {
  const { runs, gapOk, lengths } = al, count = runs.length / 3;
  const i = locate(al, q) - 1;
  if (i >= 0 && q < runs[i * 3] + runs[i * 3 + 2]) return runs[i * 3 + 1] + (q - runs[i * 3]);
  const g = i + 1;   // q 在第 g 个空隙里（段 i 之后、段 g 之前）
  const a0 = i >= 0 ? runs[i * 3] + runs[i * 3 + 2] : 0, b0 = i >= 0 ? runs[i * 3 + 1] + runs[i * 3 + 2] : 0;
  const a1 = g < count ? runs[g * 3] : lengths[0], b1 = g < count ? runs[g * 3 + 1] : lengths[1];
  if (q === a0 && i >= 0) return b0;               // 紧接在一段之后（区间的末端）
  if (!gapOk[g]) return null;
  return b0 + Math.round((q - a0) * (b1 - b0) / (a1 - a0));
}
function beforeNorm(al, q) {
  const m = mapNorm(al, q);
  if (m != null) return m;
  const { runs } = al, i = locate(al, q) - 1;
  return i >= 0 ? runs[i * 3 + 1] + runs[i * 3 + 2] : 0;
}
function afterNorm(al, q) {
  const m = mapNorm(al, q);
  if (m != null) return m;
  const { runs, lengths } = al, g = locate(al, q), count = runs.length / 3;
  return g < count ? runs[g * 3 + 1] : lengths[1];
}

/**
 * 旧投影 → 新投影（都是原样的拼接正文）。返回 { map(p), mapEnd(p), before(p), after(p), overlap, stats }，p 是旧串里的位置，
 * 结果是新串里的位置；map／mapEnd 对不上时为 null。mapEnd 用于区间末端（p 是末字之后）：换算末字再加一，不会吞进新串里的空白。
 */
export function alignProjections(oldText, newText) {
  const A = normalizeForAlign(oldText), Bn = normalizeForAlign(newText);
  const al = alignNormalized(A.text, Bn.text);
  const oldLen = String(oldText || '').length, newLen = String(newText || '').length;
  const clamp = p => Math.max(0, Math.min(oldLen, Math.floor(Number(p) || 0)));
  const out = q => Bn.toOrig[Math.max(0, Math.min(Bn.text.length, q))];
  const map = p => { const m = mapNorm(al, A.toNorm[clamp(p)]); return m == null ? null : out(m); };
  const mapEnd = p => {
    const q = A.toNorm[clamp(p)];
    if (q <= 0) return map(p);
    const m = mapNorm(al, q - 1);
    return m == null ? null : Bn.toOrig[Math.min(Bn.text.length - 1, m)] + 1;
  };
  let matched = 0;
  for (let i = 2; i < al.runs.length; i += 3) matched += al.runs[i];
  return {
    map, mapEnd,
    before: p => out(beforeNorm(al, A.toNorm[clamp(p)])),
    after: p => out(afterNorm(al, A.toNorm[clamp(p)])),
    overlap: contentOverlap(A.text, Bn.text),
    stats: { runs: al.runs.length / 3, matched, oldChars: A.text.length, newChars: Bn.text.length },
  };
}

/**
 * Worker 用：一次算好所有要换算的位置。queries: [{p, end?}]。
 * 返回 { overlap, stats, exact: Int32Array（对不上为 -1）, before: Int32Array, after: Int32Array }。
 */
export function alignQueries(oldText, newText, queries = []) {
  const al = alignProjections(oldText, newText);
  const n = queries.length, exact = new Int32Array(n), before = new Int32Array(n), after = new Int32Array(n);
  queries.forEach((q, i) => {
    const m = q?.end ? al.mapEnd(q.p) : al.map(q?.p);
    exact[i] = m == null ? -1 : m;
    before[i] = al.before(q?.p);
    after[i] = al.after(q?.p);
  });
  return { overlap: al.overlap, stats: al.stats, exact, before, after };
}
