// 繁简转换（方案 5.8），只用在显示层：正文文本节点、目录、顶栏章名、注释弹窗、笔记列表里的摘录。
// 投影、笔记原文、复制的文字、发给模型的正文、搜索都保持原文。
//
// 数据是 OpenCC 词典生成的等长词条（vendor/opencc-data-*/，scripts/generate-opencc-data.mjs 生成），
// 所以转换前后每段文字长度不变，阅读视图的映射表、划线、选区不用另记偏移。
// 转换：自写的最长前向匹配，只在一段文字（一个文本节点）里匹配，跨标签的词组自然退回逐字。
// 按需加载：第一次选用前什么都不载；繁→简一块（约 36 KB），简→繁一块（约 1 MB），台湾、香港字形各一小块，
// 选了哪种才载哪几块。
export const ZH_MODES = Object.freeze(['', 't2s', 's2t', 's2tw', 's2hk']);

const CHUNKS = {
  t2s: () => import('../../vendor/opencc-data-1.4.2/t2s.js'),
  s2t: () => import('../../vendor/opencc-data-1.4.2/s2t.js'),
  tw: () => import('../../vendor/opencc-data-1.4.2/tw.js'),
  hk: () => import('../../vendor/opencc-data-1.4.2/hk.js'),
};
const PLAN = { t2s: ['t2s'], s2t: ['s2t'], s2tw: ['s2t', 'tw'], s2hk: ['s2t', 'hk'] };

/** 打包的词条串 → 一级转换 { map, first }。first：词首码元 → 以它开头的最长词条长度。 */
export function parseDict(packed) {
  const map = new Map(), first = new Map();
  for (const entry of String(packed || '').split(' ')) {
    if (!entry || entry.length % 2) continue;
    const half = entry.length / 2, key = entry.slice(0, half);
    map.set(key, entry.slice(half));
    const c = key.charCodeAt(0);
    if ((first.get(c) || 0) < half) first.set(c, half);
  }
  return { map, first };
}

/** 一级：最长前向匹配。 */
export function convertStage(stage, text) {
  const s = String(text), n = s.length;
  let out = '', from = 0, i = 0;
  while (i < n) {
    const max = stage.first.get(s.charCodeAt(i));
    if (max) {
      let len = Math.min(max, n - i), hit;
      for (; len > 0; len--) { hit = stage.map.get(s.substr(i, len)); if (hit !== undefined) break; }
      if (len > 0) { if (hit !== s.substr(i, len)) { out += s.slice(from, i) + hit; from = i + len; } i += len; continue; }
    }
    i++;
  }
  return from ? out + s.slice(from) : s;
}

/** 多级依次转换（s2tw = s2t 再台湾字形）。长度变了（数据坏了）就退回原文，保住坐标。 */
export function makeConverter(stages) {
  return text => {
    const s = String(text ?? '');
    let out = s;
    for (const stage of stages) out = convertStage(stage, out);
    return out.length === s.length ? out : s;
  };
}

const stageJobs = new Map(), converters = new Map();
const loadStage = name => {
  if (!stageJobs.has(name)) {
    const job = CHUNKS[name]().then(mod => parseDict(mod.default));
    job.catch(() => stageJobs.delete(name));   // 载入失败下次再载；错误交给调用方
    stageJobs.set(name, job);
  }
  return stageJobs.get(name);
};

/** mode 的转换函数（''／未知 → null）。第一次调用才载数据；载不到也返回 null（显示原文），不抛错。 */
export async function zhConverter(mode) {
  const plan = PLAN[mode];
  if (!plan) return null;
  try {
    if (!converters.has(mode)) converters.set(mode, makeConverter(await Promise.all(plan.map(loadStage))));
  } catch (error) {
    console.warn('[qianmu] 繁简数据载入失败', error);
    return null;
  }
  return converters.get(mode);
}
