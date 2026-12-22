import { readModelResponse } from './qianmu-model-response.js?v=1.59.452';
import { resolveApiRoot, chatEndpoint, sendWithAuthFallback, sendWithStreamUsage, STREAM_USAGE_OPTIONS } from './qianmu-model-compat.js?v=1.59.484';

// 浏览器直连 OpenAI 兼容接口。地址按兼容层统一规则解析（裸域名补 /v1，/api/v3 等原路径保留，结尾 # 原样使用）；
// 401/403 时以裸 Key 重试一次。normalizeUrl / normalizeQianmuChatApiRoot 参数保留仅为兼容旧调用方，不再使用。
// 网络层失败（服务出错时没有放行跨域，浏览器只看得到「连不上」）时，可选的 diagnose 经 ST 后端做一次与「测试连接」相同的检查
// （先查模型目录，查不到再发 1 token 探测），把真正的原因写进报错；生成本身不改道重发，免得已在上游完成的一次被算两遍。
export async function callExternalModel(messages, onDelta, cfg, controller, { settings, createQianmuChatCompletionResponseFormat, diagnose }, fetchImpl = globalThis.fetch) {
  const apiUrl = cfg?.apiUrl ?? settings.apiUrl;
  const apiKey = cfg?.apiKey ?? settings.apiKey;
  const model = cfg?.model ?? settings.model;
  const temperature = cfg?.temperature ?? settings.temperature;
  if (!(String(apiUrl ?? '').trim() && apiKey && model)) throw new Error('INVALID_API_SETTINGS');
  const root = resolveApiRoot(apiUrl);
  const ac = controller || new AbortController();   // 调用方可传入独立句柄（幕外/推演各管各的）
  // stream/max_tokens 默认取全局设置，cfg 可逐调用覆盖（伴读总结卡自带 gen-params）
  const wantStream = cfg?.stream != null ? !!cfg.stream : !!settings.streamEnabled;
  const stream = wantStream && typeof onDelta === 'function';
  const body = { model, messages, temperature: Number(temperature ?? 0.75), stream };
  const maxTokens = Number(cfg?.maxTokens != null ? cfg.maxTokens : settings.maxOutputTokens || 0);
  if (maxTokens > 0) body.max_tokens = maxTokens;
  if (!stream && cfg?.jsonSchema) {
    const responseFormat = createQianmuChatCompletionResponseFormat(cfg.jsonSchema, {
      mode: cfg.structuredOutputMode ?? settings.structuredOutputMode,
      name: cfg.jsonSchemaName,
      strict: cfg.jsonSchemaStrict,
    });
    if (responseFormat) body.response_format = responseFormat;
  }
  if (await cfg?.guard?.() === false) throw new Error('生成所属的聊天或账户已变化');
  if (ac.signal.aborted) throw Object.assign(new Error('已取消生成'), { name: 'AbortError' });
  let res;
  try {
    res = await sendWithStreamUsage(root, stream, streamUsage => { const payload = JSON.stringify(streamUsage ? { ...body, stream_options: STREAM_USAGE_OPTIONS } : body); return sendWithAuthFallback(apiKey, authorization => fetchImpl(chatEndpoint(root), {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: payload,
      signal: ac.signal,
    })); });
  } catch (error) {
    // 只查网络层失败；Key 里有非法字符等本地 TypeError 原样报出。
    const unreachable = error instanceof TypeError && /Failed to fetch|NetworkError|Load failed|fetch failed|network/i.test(String(error.message || ''));
    if (!unreachable || ac.signal.aborted || typeof diagnose !== 'function') throw error;
    const explained = await explainUnreachable(error, signal => diagnose({ apiUrl, apiKey, model, signal }), ac.signal);
    if (ac.signal.aborted) throw Object.assign(new Error('已取消生成'), { name: 'AbortError' });
    throw explained;
  }
  const result = await readModelResponse(res, { stream, signal: ac.signal, guard: cfg?.guard,
    onDelta, onReasoning: cfg?.onReasoning, onResponse: cfg?.onResponse });
  return result.text;
}

const DIAGNOSE_TIMEOUT_MS = 15000;
// ST 代理的失败写成「HTTP 502 · {"error":{"message":…}}」，取出其中的原话。
function readable(text) {
  const match = /^HTTP (\d{3}) · ([\s\S]*)$/.exec(text);
  if (!match) return text;
  let detail = match[2].trim();
  try {
    const json = JSON.parse(detail);
    const said = [json?.error?.message, json?.error, json?.message].find(value => typeof value === 'string' && value.trim());
    if (said) detail = said.trim();
  } catch (_) {}
  return `HTTP ${match[1]}：${detail}`;
}
async function explainUnreachable(error, diagnose, signal) {
  const say = message => Object.assign(new Error(message), { code: 'MODEL_UNREACHABLE', cause: error });
  const probe = new AbortController(), stop = () => probe.abort();
  const timer = setTimeout(stop, DIAGNOSE_TIMEOUT_MS);
  signal.addEventListener('abort', stop, { once: true });
  try {
    await diagnose(probe.signal);
    return say('浏览器连不上模型接口，经 ST 后端能连上这个地址：这家服务可能不放行网页直接调用（跨域），可在 ST 里连上它，模型来源改用 SillyTavern 当前 API 设置');
  } catch (reason) {
    const text = String(reason?.message || '').trim();
    // ST 后端本身也连不上（未启动、断网）时查不出什么，保留原来的报错。
    if (!text || probe.signal.aborted || reason?.name === 'AbortError' || reason instanceof TypeError) return error;
    const found = readable(text);
    const auth = /\bUnauthorized\b|\bForbidden\b|HTTP 40[13]\b/i.test(found) ? '，请核对 Key 与权限' : '';
    return say(`浏览器连不上模型接口，经 ST 后端查到：${found.slice(0, 300)}${auth}`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
