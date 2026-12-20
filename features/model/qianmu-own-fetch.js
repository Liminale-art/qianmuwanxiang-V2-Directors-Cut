// 千幕、忆幕自己的模型请求（推演、取景、伴读、小剧场、整理……）不是正文回复。
// 有的扩展在 window.fetch 外面包一层，盯着 ST 的模型请求做正文用的事（状态气泡、用量统计、改写请求参数）；
// 它们在千幕之后载入（载入顺序更靠后），千幕的请求就用载入那一刻的 fetch，从这些包装底下过去，不被当成正文。
// 记在一个共用的全局符号上：先载入的一方记下，忆幕也读这一份（没装千幕时忆幕的入口自己记）。
// 这个模块要在入口里静态引入、载入时就执行；等到按需加载时才执行就晚了。
const KEY = Symbol.for('qianmu-yimu.fetch');
if (typeof globalThis[KEY] !== 'function' && typeof globalThis.fetch === 'function') {
  Object.defineProperty(globalThis, KEY, { value: globalThis.fetch });
}

export const ownFetch = (input, init) => (globalThis[KEY] || globalThis.fetch).call(globalThis, input, init);
