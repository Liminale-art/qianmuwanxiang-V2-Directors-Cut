import test from 'node:test';
import assert from 'node:assert/strict';
import { callExternalModel } from '../features/model/qianmu-model-external.js';

const reply = () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } });
const deps = { settings: { temperature: 0.5 }, createQianmuChatCompletionResponseFormat: () => null };

async function call(apiUrl, replies = [reply()], apiKey = 'k-1234') {
  const calls = [];
  const text = await callExternalModel([], null, { apiUrl, apiKey, model: 'm' }, new AbortController(), deps, async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    return replies.shift();
  });
  return { text, calls };
}

test('storyboard direct calls keep vendor paths instead of forcing /v1', async () => {
  const cases = [
    ['https://ark.cn-beijing.volces.com/api/v3', 'https://ark.cn-beijing.volces.com/api/v3/chat/completions'],
    ['https://open.bigmodel.cn/api/paas/v4/', 'https://open.bigmodel.cn/api/paas/v4/chat/completions'],
    ['https://generativelanguage.googleapis.com/v1beta/openai', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'],
    ['https://api.deepseek.com', 'https://api.deepseek.com/v1/chat/completions'],
    ['https://relay.example/v1/chat/completions', 'https://relay.example/v1/chat/completions'],
    ['https://relay.example/custom/path#', 'https://relay.example/custom/path/chat/completions'],
  ];
  for (const [input, expected] of cases) assert.equal((await call(input)).calls[0].url, expected, input);
});

test('storyboard direct calls retry a rejected Bearer key once with the bare key', async () => {
  const { text, calls } = await call('https://relay.example/v1', [new Response('no', { status: 401 }), reply()], 'raw-key-9');
  assert.equal(text, 'ok');
  assert.deepEqual(calls.map(item => item.auth), ['Bearer raw-key-9', 'raw-key-9']);
});

test('missing settings still fail before any request', async () => {
  await assert.rejects(callExternalModel([], null, { apiUrl: '', apiKey: 'k', model: 'm' }, null, deps, async () => { throw new Error('sent'); }), /INVALID_API_SETTINGS/);
});

test('a network failure is explained through the ST backend without resending the generation', async () => {
  const unreachable = async () => { throw new TypeError('Failed to fetch'); };
  const diagnosed = [];
  const run = diagnose => callExternalModel([], null, { apiUrl: 'https://ark.example/api/v3', apiKey: 'k', model: 'm' }, new AbortController(),
    { ...deps, diagnose: async (options) => { diagnosed.push(options.apiUrl); return diagnose(); } }, unreachable);
  await assert.rejects(run(async () => { throw new Error('模型目录不可用：the API key in the request is missing or invalid'); }),
    error => error.code === 'MODEL_UNREACHABLE' && error.message === '浏览器连不上模型接口，经 ST 后端查到：模型目录不可用：the API key in the request is missing or invalid');
  await assert.rejects(run(async () => ['m']), error => error.code === 'MODEL_UNREACHABLE' && /经 ST 后端能连上这个地址/.test(error.message));
  await assert.rejects(run(async () => { throw new Error('上游模型请求失败：Unauthorized'); }),
    error => error.message === '浏览器连不上模型接口，经 ST 后端查到：上游模型请求失败：Unauthorized，请核对 Key 与权限');
  await assert.rejects(run(async () => { throw new Error('HTTP 502 · {"error":{"message":"Connection refused: connect ECONNREFUSED","code":"ECONNREFUSED"}}'); }),
    error => error.message === '浏览器连不上模型接口，经 ST 后端查到：HTTP 502：Connection refused: connect ECONNREFUSED');
  // ST 后端本身也连不上：保留原来的报错。
  await assert.rejects(run(async () => { throw new TypeError('Failed to fetch'); }), error => error instanceof TypeError && error.message === 'Failed to fetch');
  assert.deepEqual(diagnosed, Array(5).fill('https://ark.example/api/v3'));
  // 非网络层的本地错误、HTTP 错误都不查。
  await assert.rejects(callExternalModel([], null, { apiUrl: 'https://x.example/v1', apiKey: 'k', model: 'm' }, new AbortController(),
    { ...deps, diagnose: () => { throw new Error('should not run'); } }, async () => { throw new TypeError('Invalid header value'); }), /Invalid header value/);
  const controller = new AbortController();
  const cancelled = callExternalModel([], null, { apiUrl: 'https://x.example/v1', apiKey: 'k', model: 'm' }, controller,
    { ...deps, diagnose: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) }, unreachable);
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(cancelled, error => error.name === 'AbortError');
});
