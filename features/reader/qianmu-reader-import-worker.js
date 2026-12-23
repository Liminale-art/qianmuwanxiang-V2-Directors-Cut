// 伴读导入的 Worker：纯 CPU 的活放这里（TXT 编码试解与分章、各规则命中计数、SHA-256、重新导入的对位），主线程不卡。
// 只引入不碰 DOM 的叶子模块。消息：{id, op, payload} → {id, ok, value} | {id, ok:false, error}。
import { analyzeTxtBuffer, splitTxtUnits } from './qianmu-reader-txt.js';
import { sha256Hex } from './qianmu-reader-media.js';
import { alignQueries } from './qianmu-reader-reanchor.js';
import { matchRule } from './qianmu-reader-rules.js';

// 传 File／Blob 时 Worker 自己读：主线程不必为了发消息把整本书复制一遍。
const bytesOf = async (blob, buffer) => new Uint8Array(blob ? await blob.arrayBuffer() : buffer);

const OPS = {
  'txt-analyze': async ({ blob, buffer, encoding, rule, custom, fallbackChars }) => analyzeTxtBuffer(await bytesOf(blob, buffer), { encoding, rule, custom, fallbackChars }),
  'txt-split': ({ projection, rule, custom, fallbackChars, overrides }) => splitTxtUnits(projection, { rule, custom, fallbackChars, overrides }),
  sha256: async ({ blob, buffer }) => sha256Hex(await bytesOf(blob, buffer)),
  // 重新导入的对位（方案 6.2）：旧、新投影与要换算的位置 → 每个位置的精确／前一个／后一个对应位
  align: ({ old, next, queries }) => alignQueries(old, next, queries),
  // 阅读页的高亮规则（-rules.js）
  rule: ({ text, rule }) => matchRule(text, rule),
};

self.onmessage = async event => {
  const { id, op, payload } = event.data || {};
  try {
    if (!OPS[op]) throw new Error(`unknown op ${op}`);
    self.postMessage({ id, ok: true, value: await OPS[op](payload || {}) });
  } catch (error) {
    self.postMessage({ id, ok: false, error: { message: String(error?.message || error), name: String(error?.name || 'Error') } });
  }
};
