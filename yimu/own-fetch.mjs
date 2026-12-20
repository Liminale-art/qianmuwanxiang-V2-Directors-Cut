// 忆幕自己的模型请求（整理、存照、变量、连接测试）不是正文回复。有的扩展在 window.fetch 外面包一层，
// 盯着 ST 的模型请求做正文用的事（状态气泡、用量统计、改写请求参数）；它们比忆幕晚载入，
// 忆幕的请求就用载入那一刻的 fetch，从这些包装底下过去。那一刻的 fetch 记在共用的全局符号上：
// 装了千幕时千幕先记（载入更早），没装时忆幕的入口 loader.mjs 一开头记。
const KEY = Symbol.for('qianmu-yimu.fetch');
if (typeof globalThis[KEY] !== 'function' && typeof globalThis.fetch === 'function') Object.defineProperty(globalThis, KEY, { value: globalThis.fetch });

export const ownFetch = (input, init) => (globalThis[KEY] || globalThis.fetch).call(globalThis, input, init);
