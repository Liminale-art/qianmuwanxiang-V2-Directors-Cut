// 导入 Worker 的客户端：同一组函数，Worker 建不起来（CSP、旧内核）或中途出错时在主线程跑，界面相同。
// 用户自写的正则配 3 秒超时：超时就终止 Worker（防灾难性回溯拖死页面），下次用时重建。主线程退路里无法打断同步正则，
// 只能靠行长上限（章名行不超过 40 字）把代价压住。
import { analyzeTxtBuffer, splitTxtUnits } from './qianmu-reader-txt.js';
import { sha256Hex } from './qianmu-reader-media.js';
import { alignQueries } from './qianmu-reader-reanchor.js';
import { matchRule } from './qianmu-reader-rules.js';

export const CUSTOM_RULE_TIMEOUT_MS = 3000;

const bytesOf = async (blob, buffer) => new Uint8Array(blob ? await blob.arrayBuffer() : buffer);

const LOCAL = {
  'txt-analyze': async ({ blob, buffer, encoding, rule, custom, fallbackChars }) => analyzeTxtBuffer(await bytesOf(blob, buffer), { encoding, rule, custom, fallbackChars }),
  'txt-split': ({ projection, rule, custom, fallbackChars }) => splitTxtUnits(projection, { rule, custom, fallbackChars }),
  sha256: async ({ blob, buffer }) => sha256Hex(await bytesOf(blob, buffer)),
  // 重新导入的对位（方案 6.2）：旧、新投影与要换算的位置 → 每个位置的精确／前一个／后一个对应位
  align: ({ old, next, queries }) => alignQueries(old, next, queries),
  rule: ({ text, rule }) => matchRule(text, rule),
};

export function createReaderImportClient({ WorkerClass = globalThis.Worker, url = new URL('./qianmu-reader-import-worker.js', import.meta.url), onFallback = () => {} } = {}) {
  let worker = null, broken = !WorkerClass, seq = 0;
  const pending = new Map();
  const failAll = error => { for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(error); } pending.clear(); };
  const spawn = () => {
    if (worker || broken) return worker;
    try {
      worker = new WorkerClass(url, { type: 'module', name: 'qianmu-reader-import' });
    } catch (error) {
      broken = true; worker = null; onFallback(error);
      return null;
    }
    worker.onmessage = event => {
      const { id, ok, value, error } = event.data || {};
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id); clearTimeout(job.timer);
      if (ok) job.resolve(value); else job.reject(Object.assign(new Error(error?.message || '导入失败'), { name: error?.name || 'Error' }));
    };
    // 模块载不进来（地址被拦、内核不支持 module worker）：之后都在主线程跑，在途的任务改到主线程重做
    worker.onerror = event => {
      event?.preventDefault?.();
      const jobs = [...pending.values()];
      pending.clear();
      worker?.terminate(); worker = null; broken = true; onFallback(event);
      for (const job of jobs) { clearTimeout(job.timer); runLocal(job.op, job.payload).then(job.resolve, job.reject); }
    };
    return worker;
  };
  const runLocal = async (op, payload) => {
    if (!LOCAL[op]) throw new Error(`unknown op ${op}`);
    return LOCAL[op](payload);
  };
  return {
    get usingWorker() { return !broken && !!WorkerClass; },
    /** op: 'txt-analyze' | 'txt-split' | 'sha256' | 'align'。payload 给 blob（File）时由 Worker 自己读，不在主线程复制整本书。 */
    run(op, payload = {}, { timeoutMs = 0 } = {}) {
      const target = spawn();
      if (!target) return runLocal(op, payload);
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const job = { resolve, reject, op, payload, timer: 0 };
        if (timeoutMs > 0) job.timer = setTimeout(() => {
          pending.delete(id);
          // 只有一种办法打断失控的正则：终止整个 Worker。其余在途任务一并失败，由调用方重试。
          worker?.terminate(); worker = null;
          failAll(Object.assign(new Error('TXT_RULE_TIMEOUT'), { code: 'TXT_RULE_TIMEOUT' }));
          reject(Object.assign(new Error('TXT_RULE_TIMEOUT'), { code: 'TXT_RULE_TIMEOUT' }));
        }, timeoutMs);
        pending.set(id, job);
        target.postMessage({ id, op, payload });
      });
    },
    dispose() { failAll(new Error('导入已取消')); worker?.terminate(); worker = null; },
  };
}
