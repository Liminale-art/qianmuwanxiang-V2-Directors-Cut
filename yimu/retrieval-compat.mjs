// 千幕 · 检索接口兼容层：向量（embeddings）与重排（rerank）请求的分批、限长、超时、重试、改走同源中转与错误说法。
// 忆幕 · 伴读共用。本文件不 import 任何模块；请求只经调用方传入的 fetch 与中转发出。
// 忆幕持逐字节副本 yimu/retrieval-compat.mjs（守卫：tests/model-compat-sync.test.mjs）。

export const RETRIEVAL_BATCH = 32;     // 一次向量请求最多几条输入（有的服务只收 32 条，多了整批回 400）
export const RETRIEVAL_CHARS = 2000;   // 每条输入最多几个字；查询截最后这么多字
export const RETRIEVAL_RELAY_ENDPOINT = '/api/plugins/qianmu-tts/retrieval/relay';
const MIN_CHARS = 200;
const MAX_ADAPT = 12;                  // 一次调用里因「太多／太长／接口不对／某一条不收」改小重发的总次数
const RETRY_DELAYS = [600, 1800];      // 限流、服务出错时的重试间隔；网络中断只重试一次
const MULTIMODAL_MODEL = /embedding[-_ ]?vision|multimodal/i;
const MULTIMODAL_HINT = /does not support this api|embeddings\/multimodal|multimodal/i;
const BATCH_HINT = /batch|too many|(?:array|list)\s*(?:size|length|count)|number of (?:inputs|items|texts|documents)|max(?:imum)?[ _]?(?:number of )?(?:items|inputs|texts)|maxItems|数组|条数|个数|数量/i;
const LENGTH_HINT = /tokens?\b|too long|too large|context length|sequence length|max(?:imum)?[ _]?(?:input[ _]?)?(?:length|tokens)|超长|过长|长度|字数/i;
const DIMENSION_HINT = /dimension|维度/i;
const MODEL_HINT = /model|模型|endpoint|接入点|not found|does not exist|permission|access denied|not (?:activated|enabled|available)|开通|权限/i;

const learned = new Map();             // 地址＋模型 → 这一会话里试出来的批量、长度、接口形式与是否改走中转
let relayAbsentUntil = 0;

function limitsOf(endpoint, model) {
  const key = `${endpoint}\n${model}`;
  let state = learned.get(key);
  if (!state) {
    state = { batch: RETRIEVAL_BATCH, chars: RETRIEVAL_CHARS, multimodal: MULTIMODAL_MODEL.test(model), flipped: false, relay: false };
    learned.set(key, state);
    if (learned.size > 64) learned.delete(learned.keys().next().value);
  }
  return state;
}
export function forgetRetrievalLimits() { learned.clear(); relayAbsentUntil = 0; }

const clean = value => String(value ?? '').replace(/\u0000/g, '').trim();
const isHigh = code => code >= 0xd800 && code <= 0xdbff;
const isLow = code => code >= 0xdc00 && code <= 0xdfff;
// 截字不切开代理对（表情等），否则发出去的是半个字符。
export function clipHead(value, max = RETRIEVAL_CHARS) {
  const text = clean(value);
  if (text.length <= max) return text;
  return text.slice(0, isHigh(text.charCodeAt(max - 1)) ? max - 1 : max);
}
export function clipTail(value, max = RETRIEVAL_CHARS) {
  const text = clean(value);
  if (text.length <= max) return text;
  const start = text.length - max;
  return text.slice(isLow(text.charCodeAt(start)) ? start + 1 : start);
}

function redact(message, secrets) {
  let out = String(message ?? '');
  for (const secret of secrets) {
    const value = String(secret ?? '').trim().replace(/^Bearer\s+/i, '');
    if (value.length >= 4) out = out.split(value).join('[已隐藏]');
  }
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]').replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[已隐藏]');
}

// 服务商的错误原文：OpenAI {error:{message}}、{message}、{msg}、FastAPI {detail:[{msg}]}、{header:{message}}、{base_resp:{status_msg}}，
// 都没有就取正文（去掉 HTML 标签）。
export function providerMessage(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  let json = null;
  try { json = JSON.parse(raw); } catch (_) {}
  let pick = '';
  if (json && typeof json === 'object') {
    const detail = Array.isArray(json.detail) ? json.detail.map(item => item?.msg).filter(Boolean).join('; ') : json.detail?.message ?? json.detail;
    pick = [json.error?.message, json.error, json.message, json.msg, detail, json.header?.message, json.base_resp?.status_msg, json.errors?.[0]?.message]
      .find(value => typeof value === 'string' && value.trim()) || '';
    if (!pick) pick = raw;
  } else pick = raw.replace(/<[^>]*>/g, ' ');
  return pick.replace(/\s+/g, ' ').trim().slice(0, 200);
}

const fault = (kind, message, extra = {}) => Object.assign(new Error(message), { code: `RETRIEVAL_${kind.toUpperCase()}`, kind, retried: true, ...extra });
function httpFault(label, status, detail) {
  const say = detail ? `：${detail}` : '';
  if (status === 401 || status === 403) return fault('auth', `${label}鉴权失败（HTTP ${status}）${say || '，请核对 Key 与权限'}`, { status });
  if (status === 402) return fault('rate', `${label}所在账户余额不足（HTTP 402）${say}`, { status });
  if (status === 404) return fault('missing', `${label}地址不存在（HTTP 404）${say}；请核对地址，这家服务也可能没有这类接口`, { status });
  if (status === 429) return fault('rate', `${label}被限流或额度不足（HTTP 429）${say}`, { status });
  if (status >= 500) return fault('server', `${label}服务出错（HTTP ${status}）${say}`, { status });
  return fault('request', `${label}拒绝了请求（HTTP ${status}）${say || '，请核对模型名与参数'}`, { status });
}
const abortError = signal => signal?.reason instanceof Error ? signal.reason : Object.assign(new Error('请求已取消'), { name: 'AbortError' });
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError(signal)); return; }
    const stop = () => { clearTimeout(timer); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

// 同源中转：千幕同源服务替浏览器发这一次请求。服务出错时不放行跨域的接口，浏览器只看得到「连不上」，
// 经服务端发出就能拿到真实的状态与原文。没装或版本旧（没有这条路由）时视为没有中转。
export function createRetrievalRelay({ fetchImpl, headers = () => ({}) } = {}) {
  return async (url, init) => {
    if (Date.now() < relayAbsentUntil) throw Object.assign(new Error('没有同源中转'), { relayAbsent: true });
    const response = await fetchImpl(RETRIEVAL_RELAY_ENDPOINT, { method: 'POST', cache: 'no-store', signal: init.signal,
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, authorization: init.headers?.Authorization || '', body: init.body }) });
    const mark = response.headers?.get?.('x-qianmu-relay') || '';
    if (mark === 'upstream') return response;
    const message = String(await response.text().catch(() => '')).trim().slice(0, 200);
    if (!mark) { relayAbsentUntil = Date.now() + 60000; throw Object.assign(new Error('没有同源中转'), { relayAbsent: true }); }
    throw Object.assign(new Error(message || '同源中转没有发出请求'), { relayKind: mark });
  };
}

function authList(key) {
  const value = String(key ?? '').trim();
  if (/[\r\n\0]/.test(value)) throw fault('request', 'Key 含有换行或控制字符');
  const bare = value.replace(/^Bearer\s+/i, '');
  return bare ? [`Bearer ${bare}`, bare] : [''];
}

// 发一次：直连；网络层失败（连不上、跨域被拦）时改走中转，走通了这个地址本会话就一直走中转。
async function exchange({ url, body, authorization, fetchImpl, relay, state, timeoutMs, signal, label }) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')); }, timeoutMs);
  const forward = () => controller.abort(abortError(signal));
  if (signal?.aborted) forward(); else signal?.addEventListener('abort', forward, { once: true });
  const init = { method: 'POST', cache: 'no-store', signal: controller.signal,
    headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: JSON.stringify(body) };
  const stopped = () => {
    if (signal?.aborted) return abortError(signal);
    if (timedOut) return fault('timeout', `${label}在 ${Math.round(timeoutMs / 1000)} 秒内没有返回`);
    return null;
  };
  try {
    let response = null, direct = null;
    if (!state.relay || typeof relay !== 'function') {
      try { response = await fetchImpl(url, init); }
      catch (error) { direct = stopped() || error; if (direct !== error) throw direct; }
    }
    if (!response) {
      if (typeof relay !== 'function') throw fault('network', `连不上${label}：网络中断、地址有误，或服务出错时没有放行跨域、浏览器读不到原因`);
      try { response = await relay(url, init); state.relay = true; }
      catch (error) {
        const halt = stopped(); if (halt) throw halt;
        if (error?.relayKind === 'timeout') throw fault('timeout', `${label}没有在服务端时限内返回`);
        // 旧版千幕后端服务不认 /reranks 这个结尾：说清楚要更新，别让人去改本来就对的地址。
        if (error?.relayKind === 'refused' && /\/reranks$/i.test(url) && /只能转发/.test(error.message)) {
          throw fault('outdated', `${label}要经千幕后端服务转发，当前后端版本偏旧、不认这个地址；请更新千幕后端服务并重启 ST`);
        }
        if (error?.relayKind === 'refused') throw fault('request', `${label}地址不能经服务端中转：${error.message}`);
        const tail = error?.relayAbsent ? '' : '，改经服务端也没连上';
        throw fault('network', `连不上${label}${tail}：网络中断、地址有误，或服务出错时没有放行跨域、浏览器读不到原因`);
      }
    }
    const text = await response.text();
    const after = Number(response.headers?.get?.('retry-after'));
    return { ok: response.ok, status: response.status, text, retryAfter: Number.isFinite(after) && after > 0 ? Math.min(8000, after * 1000) : 0 };
  } catch (error) {
    throw stopped() || error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

// 鉴权被拒（401/403）只换裸 Key 再试一次，两次都被拒时报标准写法（Bearer）那次的原话；
// 限流与服务出错按间隔重试两次，网络中断重试一次；retry: false（有人正等着回复）时一次不成就算了。
async function send(options) {
  const keys = authList(options.apiKey);
  let networkRetried = false;
  for (let attempt = 0; ; attempt++) {
    let result;
    try {
      let refused = null;
      for (let index = 0; index < keys.length; index++) {
        result = await exchange({ ...options, authorization: keys[index] });
        if (!(result.status === 401 || result.status === 403)) break;
        refused ||= result;
        if (index === keys.length - 1) result = refused;
      }
    } catch (error) {
      if (options.retry !== false && error?.kind === 'network' && !networkRetried && !options.signal?.aborted) {
        networkRetried = true; await pause(RETRY_DELAYS[0], options.signal); continue;
      }
      throw error;
    }
    if (options.retry !== false && (result.status === 429 || result.status >= 500) && attempt < RETRY_DELAYS.length) {
      await pause(result.retryAfter || RETRY_DELAYS[attempt], options.signal); continue;
    }
    return result;
  }
}

// 被拒（400／413／422）时怎么改：服务说了「太多」「太长」就记住更小的批量或长度（split／shorten）；
// 「这个模型不支持这个接口」就换接口（flip）；没说原因、也不像模型或权限问题时，把这一批对半拆开各发一次（bisect，不记），
// 好把真正不收的那一条找出来，别的照常取到。
function adaptation(status, detail, { size, longest, state }) {
  if (!state.flipped && MULTIMODAL_HINT.test(detail)) return 'flip';
  if (![400, 413, 422].includes(status)) return '';
  const many = BATCH_HINT.test(detail), long = LENGTH_HINT.test(detail), model = MODEL_HINT.test(detail);
  if (size > 1 && many) return 'split';
  if (long && longest > MIN_CHARS) return 'shorten';
  if (size > 1 && !model && (!long || status === 413)) return 'bisect';
  return '';
}

// 兼容 OpenAI {data:[{index,embedding}]}、方舟多模态 {data:{embedding}}、{embeddings:[[...]]}、{embeddings:[{values}]}、
// {output:{embeddings:[{text_index,embedding}]}}；按 index 归位，取不到的位置为 null。
export function parseEmbeddings(json, count) {
  const out = new Array(count).fill(null);
  const data = json?.data;
  const rows = Array.isArray(data) ? data : data && typeof data === 'object' ? [data]
    : Array.isArray(json?.embeddings) ? json.embeddings : Array.isArray(json?.output?.embeddings) ? json.output.embeddings : [];
  rows.forEach((row, position) => {
    const index = Number.isSafeInteger(row?.index) ? row.index : Number.isSafeInteger(row?.text_index) ? row.text_index : position;
    const vector = Array.isArray(row) ? row : Array.isArray(row?.embedding) ? row.embedding : Array.isArray(row?.values) ? row.values : null;
    if (index >= 0 && index < count && vector?.length && vector.every(Number.isFinite)) out[index] = vector;
  });
  return out;
}

const parseJson = (text, label) => { try { return JSON.parse(text); } catch (_) { throw fault('format', `${label}返回的不是 JSON`); } };

// 取向量：texts 与返回等长，取不到的为 null。分批（默认 32 条一批、两批同时发），每条截到 2000 字；
// 服务回「太多／太长」就对半再发，回「这个模型不支持这个接口」就换多模态接口（或换回来）；试出来的限制本会话记住。
// onBatch(下标数组, 向量数组) 每批到了就回调；中途失败时错误带 partial（已拿到的部分）。
// onItemError(下标, 错误)：给了它，单独一条被服务拒收时只记这一条、其余照常；不给就整次失败。鉴权、限流、服务出错、超时、连不上总是整次失败。
export async function embedTexts({ root, apiKey = '', model, texts = [], fetchImpl, relay = null, timeoutMs = 15000, signal,
  label = '向量接口', secrets = [], clip = 'head', concurrency = 2, dimensions = 0, retry = true, onBatch, onItemError } = {}) {
  const list = Array.from(texts, value => String(value ?? ''));
  const out = new Array(list.length).fill(null);
  const state = limitsOf(root, model);
  const queue = [];
  const plan = indices => {
    const size = state.multimodal ? 1 : Math.max(1, state.batch);
    for (let at = 0; at < indices.length; at += size) queue.push(indices.slice(at, at + size));
  };
  plan(list.map((_, index) => index).filter(index => clean(list[index])));
  const hidden = [...secrets, apiKey];
  let adapted = 0, failure = null;
  const cut = value => clip === 'tail' ? clipTail(value, state.chars) : clipHead(value, state.chars);
  const runGroup = async group => {
    const size = state.multimodal ? 1 : Math.max(1, state.batch);
    if (group.length > size) { queue.unshift(...Array.from({ length: Math.ceil(group.length / size) }, (_, k) => group.slice(k * size, k * size + size))); return; }
    const inputs = group.map(index => cut(list[index]));
    const multimodal = state.multimodal;
    const url = multimodal ? `${root}/embeddings/multimodal` : `${root}/embeddings`;
    const body = { model, input: multimodal ? [{ type: 'text', text: inputs[0] }] : inputs, ...(dimensions > 0 ? { dimensions } : {}) };
    let result;
    try { result = await send({ url, body, apiKey, fetchImpl, relay, state, timeoutMs, signal, label, retry }); }
    catch (error) {
      // 一大批没在时限内回来：这一次照实失败（不拆开再等，免得把调用方拖住），之后的请求改用小一半的批（不低于 8 条）。
      if (error?.kind === 'timeout' && group.length > 8) state.batch = Math.min(state.batch, Math.max(8, Math.ceil(group.length / 2)));
      throw error;
    }
    if (result.ok) {
      const vectors = parseEmbeddings(parseJson(result.text, label), group.length);
      if (!vectors.some(Boolean)) throw fault('format', `${label}的返回里没有向量`);
      group.forEach((index, k) => { out[index] = vectors[k]; });
      onBatch?.(group, vectors);
      return;
    }
    const detail = redact(providerMessage(result.text), hidden);
    // 维度不被接受与哪一条、一批几条都无关：直接说，不拆批重发。
    if (dimensions > 0 && [400, 422].includes(result.status) && DIMENSION_HINT.test(detail)) throw fault('dimension', `${label}不接受 ${dimensions} 维：${detail}`, { status: result.status });
    const step = adapted < MAX_ADAPT ? adaptation(result.status, detail, { size: group.length, longest: Math.max(...inputs.map(item => item.length)), state }) : '';
    if (step) {
      adapted++;
      if (step === 'bisect') { const half = Math.ceil(group.length / 2); queue.unshift(group.slice(0, half), group.slice(half)); return; }
      if (step === 'flip') { state.multimodal = !state.multimodal; state.flipped = true; }
      else if (step === 'split') state.batch = Math.ceil(group.length / 2);
      else state.chars = Math.max(MIN_CHARS, Math.floor(Math.max(...inputs.map(item => item.length)) / 2));
      queue.unshift(group); return;
    }
    const problem = httpFault(label, result.status, detail);
    if (group.length === 1 && problem.kind === 'request' && typeof onItemError === 'function') { onItemError(group[0], problem); return; }
    throw problem;
  };
  const worker = async () => {
    while (queue.length && !failure) {
      const group = queue.shift();
      try { await runGroup(group); }
      catch (error) { failure ||= error; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, state.multimodal ? concurrency * 2 : concurrency) }, worker));
  if (failure) {
    if (signal?.aborted) throw abortError(signal);
    failure.message = redact(failure.message, hidden);
    failure.partial = out;
    throw failure;
  }
  return out;
}

// 重排接口的地址各家不一：多数是 …/rerank，有的是 …/reranks；百炼的向量在 /compatible-mode/v1 下，重排却在 /compatible-api/v1/reranks。
// 先试最可能的，回 404／405（没有这个地址，不会计费）再试下一个，试通的那个本会话记住。
function rerankAddresses(endpoint) {
  const root = endpoint.replace(/\/rerank(?:s|ing)?$/i, ''), list = [endpoint, `${root}/reranks`, `${root}/rerank`];
  const split = /^(.*)\/compatible-(?:mode|api)\/v1$/i.exec(root);
  if (split) list.unshift(`${split[1]}/compatible-api/v1/reranks`);
  return [...new Set(list)];
}

// 重排：返回 [{index, score}]（按服务给的顺序）。文档每条截 2000 字、查询截最后 2000 字；回「太长」就对半再发。
export async function rerankDocuments({ endpoint, apiKey = '', model, query, documents = [], topN, fetchImpl, relay = null, timeoutMs = 15000,
  signal, label = '重排接口', secrets = [], retry = true } = {}) {
  const docs = Array.from(documents, value => String(value ?? ''));
  if (!docs.length) return [];
  const state = limitsOf(endpoint, model), hidden = [...secrets, apiKey];
  const addresses = state.address ? [state.address] : rerankAddresses(endpoint);
  let missing = null;
  for (let adapted = 0; ;) {
    const sent = docs.map(value => clipHead(value, state.chars));
    const body = { model, query: clipTail(query, state.chars), documents: sent,
      top_n: Math.max(1, Math.min(Number.isSafeInteger(topN) ? topN : sent.length, sent.length)) };
    let result;
    try { result = await send({ url: addresses[0], body, apiKey, fetchImpl, relay, state, timeoutMs, signal, label, retry }); }
    catch (error) {
      // 换着试的地址没发出去时，仍报前面那个 404。
      if (missing && !signal?.aborted && ['outdated', 'network', 'request'].includes(error?.kind)) throw missing;
      if (!signal?.aborted) error.message = redact(error.message, hidden);
      throw error;
    }
    if (result.ok) {
      state.address = addresses[0];
      const json = parseJson(result.text, label);
      const rows = Array.isArray(json?.results) ? json.results : Array.isArray(json?.data) ? json.data : Array.isArray(json?.output?.results) ? json.output.results : null;
      if (!rows) throw fault('format', `${label}的返回里没有排序结果`);
      return rows.map(row => ({ index: Number.isSafeInteger(row?.index) ? row.index : -1, score: Number(row?.relevance_score ?? row?.score ?? row?.relevanceScore) }))
        .filter(row => row.index >= 0 && row.index < docs.length && Number.isFinite(row.score));
    }
    const detail = redact(providerMessage(result.text), hidden);
    if (result.status === 404 || result.status === 405) {
      // 有原话的那次最说明问题（比如模型不存在）；都没有就报第一次的。
      const problem = httpFault(label, result.status, detail);
      if (!missing || detail && !missing.detailed) missing = Object.assign(problem, { detailed: Boolean(detail) });
      addresses.shift();
      if (addresses.length) continue;
      throw missing;
    }
    state.address = addresses[0];
    const longest = Math.max(...sent.map(item => item.length));
    if (adapted < 4 && [400, 413, 422].includes(result.status) && longest > MIN_CHARS
      && (LENGTH_HINT.test(detail) || (!MODEL_HINT.test(detail) && !BATCH_HINT.test(detail)))) {
      state.chars = Math.max(MIN_CHARS, Math.floor(longest / 2)); adapted++; continue;
    }
    throw httpFault(label, result.status, detail);
  }
}

// 用户填的地址以 /reranking 或 /reranks 结尾时沿用这个名字，否则用 /rerank。
export const rerankEndpoint = (root, raw = '') => `${root}/${/\/(rerank(?:s|ing))\/*#?\s*$/i.exec(String(raw))?.[1].toLowerCase() || 'rerank'}`;
