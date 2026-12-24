import test from 'node:test';
import assert from 'node:assert/strict';
import { embedTexts, rerankDocuments, createRetrievalRelay, clipHead, clipTail, parseEmbeddings, providerMessage, rerankEndpoint,
  forgetRetrievalLimits, RETRIEVAL_RELAY_ENDPOINT } from '../features/model/qianmu-retrieval-compat.js';

const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
const vectorsFor = body => json({ data: body.input.map((text, index) => ({ index, embedding: [text.length, 1] })) });
function recorder(answer) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.Authorization, body });
    return answer(body, calls.length, url, init);
  };
  return { calls, fetchImpl };
}
const base = { root: 'https://embed.example/v1', apiKey: 'embed-secret', model: 'embed-fixture' };

test('embedding requests go out in batches of at most 32 and come back in input order', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(body => vectorsFor(body));
  const texts = Array.from({ length: 70 }, (_, index) => '字'.repeat(index + 1));
  const out = await embedTexts({ ...base, texts, fetchImpl, concurrency: 1 });
  assert.deepEqual(calls.map(call => call.body.input.length), [32, 32, 6]);
  assert.deepEqual(out.map(vector => vector[0]), texts.map(text => text.length));
  assert.equal(calls[0].url, 'https://embed.example/v1/embeddings');
  assert.equal(calls[0].auth, 'Bearer embed-secret');
});

test('every input is cut to 2000 characters without splitting a surrogate pair', async () => {
  assert.equal(clipHead('a'.repeat(2500)).length, 2000);
  assert.equal(clipTail(`${'头'.repeat(10)}${'尾'.repeat(2000)}`), '尾'.repeat(2000));
  const emoji = `${'a'.repeat(1999)}😀`;
  assert.equal(clipHead(emoji), 'a'.repeat(1999));
  assert.equal(clipTail(`😀${'b'.repeat(1999)}`), 'b'.repeat(1999));
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(body => vectorsFor(body));
  await embedTexts({ ...base, texts: ['x'.repeat(9000)], fetchImpl });
  assert.equal(calls[0].body.input[0].length, 2000);
  await embedTexts({ ...base, texts: [`开头${'y'.repeat(3000)}结尾`], fetchImpl, clip: 'tail' });
  assert.ok(calls[1].body.input[0].endsWith('结尾'));
});

test('a too-many-inputs rejection halves the batch and the smaller size is remembered', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(body => body.input.length > 10
    ? json({ error: { message: 'batch size is invalid, it should not be larger than 10' } }, 400) : vectorsFor(body));
  const texts = Array.from({ length: 20 }, (_, index) => `片${index}`);
  const out = await embedTexts({ ...base, texts, fetchImpl, concurrency: 1 });
  assert.ok(out.every(Boolean));
  assert.deepEqual(calls.map(call => call.body.input.length), [20, 10, 10]);
  calls.length = 0;
  await embedTexts({ ...base, texts, fetchImpl, concurrency: 1 });
  assert.deepEqual(calls.map(call => call.body.input.length), [10, 10], 'the learned size is used straight away');
});

test('a too-long rejection shortens the inputs and keeps the shorter length', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(body => body.input.some(text => text.length > 512)
    ? json({ code: 20015, message: 'input must have less than 512 tokens' }, 400) : vectorsFor(body));
  const out = await embedTexts({ ...base, texts: ['长'.repeat(1800)], fetchImpl });
  assert.ok(out[0]);
  assert.deepEqual(calls.map(call => call.body.input[0].length), [1800, 900, 450]);
});

test('a model that only works on the multimodal endpoint is switched over and its object-shaped reply is read', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder((body, _n, url) => url.endsWith('/embeddings')
    ? json({ error: { code: 'InvalidParameter', message: 'The model or endpoint ep-fixture does not support this api.' } }, 400)
    : json({ data: { embedding: [0.5, 0.5], object: 'embedding' } }));
  const out = await embedTexts({ ...base, model: 'ep-fixture', texts: ['甲', '乙'], fetchImpl, concurrency: 1 });
  assert.deepEqual(out, [[0.5, 0.5], [0.5, 0.5]]);
  assert.equal(calls[0].url, 'https://embed.example/v1/embeddings');
  assert.deepEqual(calls.slice(1).map(call => [call.url, call.body.input]), [
    ['https://embed.example/v1/embeddings/multimodal', [{ type: 'text', text: '甲' }]],
    ['https://embed.example/v1/embeddings/multimodal', [{ type: 'text', text: '乙' }]],
  ]);
  forgetRetrievalLimits();
  const named = recorder(() => json({ data: { embedding: [1, 0] } }));
  await embedTexts({ ...base, model: 'doubao-embedding-vision-251215', texts: ['丙'], fetchImpl: named.fetchImpl });
  assert.equal(named.calls[0].url, 'https://embed.example/v1/embeddings/multimodal', 'vision models go to the multimodal endpoint first');
});

test('an auth rejection retries once with the bare key and reports the provider reason without the key', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(() => json({ code: 30014, data: null, message: 'Token is invalid: embed-secret' }, 401));
  await assert.rejects(embedTexts({ ...base, texts: ['测'], fetchImpl }), error => {
    assert.equal(error.kind, 'auth');
    assert.match(error.message, /^向量接口鉴权失败（HTTP 401）：Token is invalid/);
    assert.doesNotMatch(error.message, /embed-secret/);
    return true;
  });
  assert.deepEqual(calls.map(call => call.auth), ['Bearer embed-secret', 'embed-secret']);
});

test('when both key forms are refused the Bearer reason is reported; a 402 says the balance ran out', async () => {
  forgetRetrievalLimits();
  const both = recorder((body, n) => n === 1 ? json({ message: 'account disabled' }, 403) : json({ message: 'Token is invalid.' }, 401));
  await assert.rejects(embedTexts({ ...base, texts: ['测'], fetchImpl: both.fetchImpl }), error => error.message === '向量接口鉴权失败（HTTP 403）：account disabled');
  forgetRetrievalLimits();
  const bare = recorder((body, n) => n === 1 ? json({ message: 'Token is invalid.' }, 401) : vectorsFor(body));
  assert.ok((await embedTexts({ ...base, texts: ['测'], fetchImpl: bare.fetchImpl }))[0], 'a provider that only takes the bare key still works');
  forgetRetrievalLimits();
  const broke = recorder(() => json({ code: 30001, message: 'Sorry, your account balance is insufficient', data: null }, 402));
  await assert.rejects(rerankDocuments({ endpoint: 'https://embed.example/v1/rerank', apiKey: 'k', model: 'r', query: 'q', documents: ['d'], fetchImpl: broke.fetchImpl }), error => {
    assert.equal(error.kind, 'rate');
    assert.match(error.message, /^重排接口所在账户余额不足（HTTP 402）：Sorry, your account balance is insufficient$/);
    return true;
  });
  assert.equal(broke.calls.length, 1, 'no retry for an empty balance');
});

test('rate limits are retried after a pause; a model error is not retried and keeps the provider text', async () => {
  forgetRetrievalLimits();
  const limited = recorder((body, n) => n === 1 ? json({ message: 'rate limited' }, 429, { 'retry-after': '0.05' }) : vectorsFor(body));
  assert.ok((await embedTexts({ ...base, texts: ['甲'], fetchImpl: limited.fetchImpl }))[0]);
  assert.equal(limited.calls.length, 2);
  forgetRetrievalLimits();
  const wrong = recorder(() => json({ code: 20012, message: 'Model does not exist. Please check it carefully.' }, 400));
  await assert.rejects(embedTexts({ ...base, texts: ['甲'], fetchImpl: wrong.fetchImpl }), /拒绝了请求（HTTP 400）：Model does not exist/);
  assert.equal(wrong.calls.length, 1);
});

test('a network-level failure goes through the same-origin relay, which then carries the rest of the session', async () => {
  forgetRetrievalLimits();
  let direct = 0;
  const fetchImpl = async () => { direct++; throw new TypeError('Failed to fetch'); };
  const relayed = [];
  const relay = async (url, init) => { relayed.push({ url, auth: init.headers.Authorization }); return vectorsFor(JSON.parse(init.body)); };
  assert.ok((await embedTexts({ ...base, texts: ['甲'], fetchImpl, relay }))[0]);
  assert.ok((await embedTexts({ ...base, texts: ['乙'], fetchImpl, relay }))[0]);
  assert.equal(direct, 1, 'after the relay worked the direct call is skipped');
  assert.deepEqual(relayed.map(item => item.url), ['https://embed.example/v1/embeddings', 'https://embed.example/v1/embeddings']);
  forgetRetrievalLimits();
  await assert.rejects(embedTexts({ ...base, texts: ['甲'], fetchImpl }), error => error.kind === 'network' && /连不上向量接口/.test(error.message));
});

test('a relay that carries an auth rejection surfaces the real status instead of a network error', async () => {
  forgetRetrievalLimits();
  const fetchImpl = async () => { throw new TypeError('Failed to fetch'); };
  const relay = async () => json({ error: { code: 'AuthenticationError', message: 'the API key or AK/SK in the request is missing or invalid' } }, 401);
  await assert.rejects(embedTexts({ ...base, texts: ['甲'], fetchImpl, relay }), /向量接口鉴权失败（HTTP 401）：the API key or AK\/SK/);
});

test('a timed-out batch fails at once with the waiting time, and later calls use smaller batches', async () => {
  forgetRetrievalLimits();
  const sizes = [];
  const hang = async (url, init) => new Promise((resolve, reject) => {
    const body = JSON.parse(init.body);
    sizes.push(body.input.length);
    if (body.input.length <= 16) { resolve(vectorsFor(body)); return; }
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });
  const texts = Array.from({ length: 32 }, (_, index) => `片${index}`);
  await assert.rejects(embedTexts({ ...base, texts, fetchImpl: hang, timeoutMs: 30, concurrency: 1 }),
    error => error.kind === 'timeout' && /^向量接口在 0 秒内没有返回$/.test(error.message));
  assert.deepEqual(sizes, [32], 'no re-sending while the caller waits');
  assert.ok((await embedTexts({ ...base, texts, fetchImpl: hang, timeoutMs: 30, concurrency: 1 })).every(Boolean));
  assert.deepEqual(sizes, [32, 16, 16]);
});

test('a caller cancellation is thrown as-is and a mid-way failure carries what arrived', async () => {
  forgetRetrievalLimits();
  const controller = new AbortController();
  const reason = new Error('忆幕任务已取消');
  const slow = async (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  const pending = embedTexts({ ...base, texts: ['一'], fetchImpl: slow, signal: controller.signal });
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  forgetRetrievalLimits();
  const { fetchImpl } = recorder((body, n) => n === 1 ? vectorsFor(body) : json({ message: 'Model does not exist' }, 400));
  const texts = Array.from({ length: 40 }, (_, index) => `片${index}`);
  const seen = [];
  await assert.rejects(embedTexts({ ...base, texts, fetchImpl, concurrency: 1, onBatch: indices => seen.push(...indices) }), error => {
    assert.equal(error.partial.filter(Boolean).length, 32);
    return true;
  });
  assert.equal(seen.length, 32);
});

test('reply shapes from several providers are read by index', () => {
  assert.deepEqual(parseEmbeddings({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }, 2), [[1], [2]]);
  assert.deepEqual(parseEmbeddings({ data: { embedding: [3, 4] } }, 1), [[3, 4]]);
  assert.deepEqual(parseEmbeddings({ embeddings: [[5], [6]] }, 2), [[5], [6]]);
  assert.deepEqual(parseEmbeddings({ embeddings: [{ values: [7] }] }, 1), [[7]]);
  assert.deepEqual(parseEmbeddings({ output: { embeddings: [{ text_index: 0, embedding: [8] }] } }, 1), [[8]]);
  assert.deepEqual(parseEmbeddings({ data: [{ index: 0, embedding: ['x'] }] }, 1), [null]);
  assert.equal(providerMessage('{"header":{"code":45000000,"message":"get resource id empty"}}'), 'get resource id empty');
  assert.equal(providerMessage('{"detail":[{"msg":"field required"}]}'), 'field required');
  assert.equal(providerMessage('<html><body><h1>502 Bad Gateway</h1></body></html>'), '502 Bad Gateway');
});

test('rerank sends a bounded request, maps scores by index and shortens on a length rejection', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(body => body.documents.some(text => text.length > 1000)
    ? json({ message: 'documents too long' }, 413)
    : json({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }, { index: 7, relevance_score: 1 }] }));
  const ranked = await rerankDocuments({ endpoint: 'https://rank.example/v1/rerank', apiKey: 'rank-secret', model: 'rank-fixture',
    query: `${'前'.repeat(3000)}最近`, documents: ['甲'.repeat(1500), '乙'], topN: 9, fetchImpl });
  assert.deepEqual(ranked, [{ index: 1, score: 0.9 }, { index: 0, score: 0.1 }]);
  assert.equal(calls[0].body.top_n, 2);
  assert.ok(calls[0].body.query.endsWith('最近') && calls[0].body.query.length === 2000);
  assert.deepEqual(calls.map(call => call.body.documents[0].length), [1500, 750]);
  forgetRetrievalLimits();
  const missing = recorder(() => new Response('404 page not found', { status: 404 }));
  await assert.rejects(rerankDocuments({ endpoint: 'https://ark.example/api/v3/rerank', model: 'x', query: 'q', documents: ['d'], fetchImpl: missing.fetchImpl }),
    /重排接口地址不存在（HTTP 404）：404 page not found；请核对地址，这家服务也可能没有这类接口/);
  assert.equal(rerankEndpoint('https://rank.example/v1', 'https://rank.example/v1/reranking'), 'https://rank.example/v1/reranking');
  assert.equal(rerankEndpoint('https://rank.example/v1', 'https://rank.example/v1'), 'https://rank.example/v1/rerank');
});

test('the relay client posts to the plugin route and tells a missing plugin from an unreachable upstream', async () => {
  forgetRetrievalLimits();
  const posted = [];
  const relay = createRetrievalRelay({ headers: () => ({ 'X-CSRF-Token': 'token' }), fetchImpl: async (url, init) => {
    posted.push({ url, init });
    return json({ data: [] }, 200, { 'x-qianmu-relay': 'upstream' });
  } });
  const response = await relay('https://embed.example/v1/embeddings', { headers: { Authorization: 'Bearer k' }, body: '{"input":[]}' });
  assert.equal(response.status, 200);
  assert.equal(posted[0].url, RETRIEVAL_RELAY_ENDPOINT);
  assert.equal(posted[0].init.headers['X-CSRF-Token'], 'token');
  assert.deepEqual(JSON.parse(posted[0].init.body), { url: 'https://embed.example/v1/embeddings', authorization: 'Bearer k', body: '{"input":[]}' });
  const absent = createRetrievalRelay({ fetchImpl: async () => new Response('Not Found', { status: 404 }) });
  await assert.rejects(absent('https://embed.example/v1/embeddings', { headers: {}, body: '{}' }), error => error.relayAbsent === true);
  forgetRetrievalLimits();
  const down = createRetrievalRelay({ fetchImpl: async () => new Response('服务端也连不上：ENOTFOUND', { status: 502, headers: { 'x-qianmu-relay': 'network' } }) });
  await assert.rejects(embedTexts({ ...base, texts: ['甲'], fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, relay: down }),
    /连不上向量接口，改经服务端也没连上/);
});

test('one input the service refuses without saying why is found by halving; the rest still arrive', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(body => body.input.includes('坏') ? json({ code: 20015, message: 'The parameter is invalid. Please check again.' }, 400) : vectorsFor(body));
  const texts = ['一', '二', '坏', '四', '五', '六'];
  const refused = [];
  const out = await embedTexts({ ...base, texts, fetchImpl, concurrency: 1, onItemError: (index, error) => refused.push([index, error.kind]) });
  assert.deepEqual(refused, [[2, 'request']]);
  assert.deepEqual(out.map(Boolean), [true, true, false, true, true, true]);
  assert.deepEqual(calls.map(call => call.body.input.length), [6, 3, 2, 1, 3], 'halving stays local to this call');
  calls.length = 0;
  await embedTexts({ ...base, texts: ['一', '二'], fetchImpl });
  assert.deepEqual(calls.map(call => call.body.input.length), [2], 'the batch size is not lowered by a refused item');
  await assert.rejects(embedTexts({ ...base, texts, fetchImpl, concurrency: 1 }), /拒绝了请求（HTTP 400）：The parameter is invalid/, 'without onItemError the call fails');
});

test('rerank finds the provider address: compatible-mode roots go to compatible-api/reranks, others fall back after a 404', async () => {
  const ask = (endpoint, fetchImpl, extra = {}) => rerankDocuments({ endpoint, apiKey: 'k', model: 'r', query: 'q', documents: ['d'], fetchImpl, ...extra });
  const ok = () => json({ results: [{ index: 0, relevance_score: 0.5 }] });
  forgetRetrievalLimits();
  const bailian = recorder(ok), root = 'https://maas.example/compatible-mode/v1';
  assert.deepEqual(await ask(`${root}/rerank`, bailian.fetchImpl), [{ index: 0, score: 0.5 }]);
  assert.deepEqual(bailian.calls.map(call => call.url), ['https://maas.example/compatible-api/v1/reranks']);
  const seen = [], plural = async url => { seen.push(url); return url.endsWith('/reranks') ? ok() : new Response('', { status: 404 }); };
  await ask('https://rank.example/v1/rerank', plural); await ask('https://rank.example/v1/rerank', plural);
  assert.deepEqual(seen, ['https://rank.example/v1/rerank', 'https://rank.example/v1/reranks', 'https://rank.example/v1/reranks'], '试通的地址记住');
  // 模型不存在也可能回 404：两处都不通时报有原话的那次。
  await assert.rejects(ask('https://none.example/v1/rerank', async url => url.endsWith('/rerank') ? json({ message: 'model gone' }, 404) : new Response('', { status: 404 })), /HTTP 404）：model gone/);
  // 鉴权失败不换地址。
  const denied = recorder(() => json({ message: 'bad key' }, 401));
  await assert.rejects(ask('https://auth.example/v1/rerank', denied.fetchImpl), /鉴权失败/);
  assert.equal(new Set(denied.calls.map(call => call.url)).size, 1);
  // 旧版后端不认 /reranks：直说要更新后端。
  const blocked = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(ask(`${root}2/compatible-mode/v1/rerank`, blocked, { relay: async () => { throw Object.assign(new Error('只能转发向量或重排接口'), { relayKind: 'refused' }); } }), /请更新千幕后端服务并重启 ST/);
  assert.equal(rerankEndpoint('https://a.example/v1', 'https://a.example/v1/reranks'), 'https://a.example/v1/reranks');
});

test('a rejected dimension is reported once, without splitting the batch', async () => {
  forgetRetrievalLimits();
  const { calls, fetchImpl } = recorder(() => json({ error: { message: 'dimensions 300 is invalid' } }, 400));
  await assert.rejects(embedTexts({ ...base, texts: ['甲', '乙', '丙'], dimensions: 300, fetchImpl }), /不接受 300 维：dimensions 300 is invalid/);
  assert.equal(calls.length, 1); assert.equal(calls[0].body.dimensions, 300);
});

test('with someone waiting for a reply a failed request is not tried again', async () => {
  let calls = 0; const fetchImpl = async () => { calls++; return new Response('{"error":{"message":"down"}}', { status: 500 }); };
  await assert.rejects(embedTexts({ root: 'https://once.example/v1', model: 'm', texts: ['a'], fetchImpl, retry: false })); assert.equal(calls, 1);
  await assert.rejects(rerankDocuments({ endpoint: 'https://once.example/v1/rerank', model: 'm', query: 'q', documents: ['a'], fetchImpl, retry: false })); assert.equal(calls, 2);
});
