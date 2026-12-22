// 千幕 · 经 ST 后端 custom 渠道调用外部 OpenAI 兼容接口（伴读总结／对话／小助手／识图、台词提取、千幕主 API 目录与测试）。
// 地址、鉴权回退、请求体与目录解析统一走同目录的 qianmu-model-compat.js；回复解析走 qianmu-model-response.js。
// 流式与否完全由调用方传入的用户开关决定，本模块不做限制；渠道不支持流式时由上游自行回 JSON，解析器照常读取。
// 失败文字保持 “HTTP <状态> · <详情>” 形式，调用方据此判断是否回落浏览器直连。
import { resolveApiRoot, stProxyBody, chatPayload, probePayload, sendWithAuthFallback, sendWithStreamUsage, proxyPayloadError, stBlockedPrivateAddress,
  parseModelList, probeConnection, redactSecrets } from './qianmu-model-compat.js?v=1.59.484';
import { createModelResponseAccumulator, readModelResponse } from './qianmu-model-response.js?v=1.59.452';
import { qianmuChatCompletionText } from '../../qianmu-llm-output.js?v=1.59.202';
import { ownFetch } from './qianmu-own-fetch.js';

const GENERATE = '/api/backends/chat-completions/generate';
const STATUS = '/api/backends/chat-completions/status';
const isJson = response => /json/i.test(response.headers?.get?.('content-type') || '');

export function createStModelProxy({ fetchImpl = ownFetch, headers = () => ({}) } = {}) {
  // 返回 Response。ST 把上游失败包成 200 + {error}（流式失败时同样回 JSON），在此抛出交鉴权回退判断（Unauthorized 换裸 Key 重试一次）。
  async function post(path, apiUrl, apiKey, payload, signal, label) {
    const root = resolveApiRoot(apiUrl);
    return sendWithStreamUsage(root, payload?.stream === true, streamUsage => sendWithAuthFallback(apiKey, async authorization => {
      const response = await fetchImpl(path, { method: 'POST', signal,
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(stProxyBody(root, authorization, payload, { streamUsage })) });
      if (!response.ok) {
        const raw = String(await response.text().catch(() => '')).trim(), detail = stBlockedPrivateAddress(raw) || raw.slice(0, 300);
        throw Object.assign(new Error(`HTTP ${response.status}${detail ? ` · ${detail}` : ''}`), { status: response.status });
      }
      if (isJson(response)) {
        const problem = proxyPayloadError(await response.clone().json().catch(() => null), root);
        if (problem) { try { await response.body?.cancel(); } catch (_) {} throw new Error(`${label}：${problem}`); }
      }
      return response;
    }, { rejected: () => false }));
  }
  const postJson = async (...args) => (await post(...args)).json().catch(() => null);

  const guarded = run => async (options = {}) => {
    try { return await run(options); }
    catch (error) {
      if (error?.name !== 'AbortError') error.message = redactSecrets(error?.message, [options.apiKey]);
      throw error;
    }
  };

  // 非流式：只借解析器收敛多家回复形态（OpenAI／reasoning／Anthropic／Gemini／Cohere）；
  // 结束原因不在此拦截，保持伴读既有行为（截断的总结由上层 JSON 校验与重试处理）。
  function decodeJson(json, onReasoning, onUsage) {
    if (!json || typeof json !== 'object') throw new Error('上游模型未返回可用正文');
    const accumulator = createModelResponseAccumulator({ onReasoning });
    accumulator.consume(json, { streaming: false });
    const parsed = accumulator.snapshot().text;
    if (accumulator.snapshot().usage) onUsage?.(accumulator.snapshot().usage);   // 上游报了用量才转交，不估算
    // 强制函数调用等形态把正文放在 tool_calls.arguments 里，解析器不收，沿用旧的取文规则兜底。
    return String(parsed || '').trim() ? parsed : qianmuChatCompletionText(json);
  }

  // 流式：与非流式同一口径——模型给出了任何结束原因（含截断）都交还正文；连接中断、没有结束标记才算失败。
  async function decodeStream(response, { signal, onDelta, onReasoning, onUsage }) {
    try { const result = await readModelResponse(response, { stream: true, signal, onDelta, onReasoning }); if (result.usage) onUsage?.(result.usage); return result.text; }
    catch (error) {
      const partial = error?.modelResponse;
      if (error?.code === 'MODEL_OUTPUT_INCOMPLETE' && partial?.finishReason && String(partial.text || '').trim()) return partial.text;
      throw error;
    }
  }

  const generate = guarded(async ({ apiUrl, apiKey, model, messages, temperature, maxTokens = 0, stream = false, signal, onDelta, onReasoning, onUsage }) => {
    const response = await post(GENERATE, apiUrl, apiKey,
      chatPayload({ model, messages, temperature: temperature ?? 0.75, maxTokens, stream: Boolean(stream) }), signal, '上游模型请求失败');
    const text = stream && !isJson(response)
      ? await decodeStream(response, { signal, onDelta, onReasoning, onUsage })
      : decodeJson(await response.json().catch(() => null), onReasoning, onUsage);
    if (!String(text || '').trim()) throw new Error('上游模型未返回可用正文');
    if (stream && isJson(response)) onDelta?.(text);
    return text;
  });

  // 返回去重排序后的模型名；目录为空时返回空数组，由调用方决定提示。
  const listModels = guarded(async ({ apiUrl, apiKey, signal }) =>
    parseModelList(await postJson(STATUS, apiUrl, apiKey, {}, signal, '模型目录不可用')));

  // 1 token 生成探测：只确认能生成，不读取正文、不看结束原因。
  const probe = guarded(async ({ apiUrl, apiKey, model, signal }) => {
    await postJson(GENERATE, apiUrl, apiKey, probePayload(model), signal, '上游模型请求失败');
  });

  // 先查目录；目录失败或为空且已选模型时补一次 1 token 探测（统一网关 /models 503 不再误判）。
  // chatModel:false 用于向量／重排：这类模型不能用对话探测，只查目录。
  const testConnection = guarded(options => probeConnection({
    model: options.chatModel === false ? '' : options.model,
    listModels: async () => {
      const models = await listModels(options);
      if (!models.length) throw new Error('接口没返回模型列表');
      return models;
    },
    probe: () => probe(options),
  }));

  return { generate, listModels, probe, testConnection };
}
