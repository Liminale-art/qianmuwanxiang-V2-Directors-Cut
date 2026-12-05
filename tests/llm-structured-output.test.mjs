import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  QIANMU_STRUCTURED_SCHEMA_MAX_BYTES,
  createQianmuChatCompletionResponseFormat,
  normalizeQianmuChatApiRoot,
  normalizeQianmuStructuredOutputMode,
  parseQianmuDialoguePayload,
  qianmuChatCompletionError,
  qianmuChatCompletionText,
} from '../qianmu-llm-output.js';

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['schema', 'items'],
  properties: {
    schema: { type: 'string', const: 'qianmu.test.v1' },
    items: { type: 'array', items: { type: 'string' } },
  },
};

assert.equal(normalizeQianmuStructuredOutputMode(undefined), 'none');
assert.equal(normalizeQianmuStructuredOutputMode('json_object'), 'none');
assert.equal(normalizeQianmuStructuredOutputMode('json_schema'), 'json_schema');
assert.equal(createQianmuChatCompletionResponseFormat(schema, { mode: 'none' }), null, '兼容模式不得添加未知请求字段');

const format = createQianmuChatCompletionResponseFormat(schema, {
  mode: 'json_schema', name: 'qianmu.test/response', strict: true,
});
assert.deepEqual(format, {
  type: 'json_schema',
  json_schema: {
    name: 'qianmu_test_response',
    strict: true,
    schema,
  },
});
assert.notEqual(format.json_schema.schema, schema, '请求格式必须持有安全副本，不能被调用方事后篡改');
assert.equal(createQianmuChatCompletionResponseFormat({ type: 'array' }, { mode: 'json_schema' }), null);
assert.equal(createQianmuChatCompletionResponseFormat({ type: 'object', value: 'x'.repeat(QIANMU_STRUCTURED_SCHEMA_MAX_BYTES) }, { mode: 'json_schema' }), null, '过大 Schema 不得进入请求');

assert.equal(normalizeQianmuChatApiRoot('https://api.example.com/v1/chat/completions/'), 'https://api.example.com/v1');
assert.equal(normalizeQianmuChatApiRoot('https://api.example.com/api/v3'), 'https://api.example.com/api/v3');
assert.equal(qianmuChatCompletionText({ choices: [{ message: { content: [{ type: 'text', text: '{"lines":[]}' }] } }] }), '{"lines":[]}');
assert.equal(qianmuChatCompletionText({ choices: [{ message: { tool_calls: [{ function: { arguments: '{"lines":[]}' } }] } }] }), '{"lines":[]}');
assert.equal(qianmuChatCompletionError({ error: { message: 'invalid model' } }), 'invalid model');
assert.deepEqual(parseQianmuDialoguePayload('<think>{"wrong":true}</think>\n结果：```json\n{"lines":[{"speaker":"甲","text":"你好"}]}\n```'), {
  lines: [{ speaker: '甲', text: '你好' }],
});
assert.deepEqual(parseQianmuDialoguePayload('[{"speaker":"乙","text":"再见"}]'), {
  lines: [{ speaker: '乙', text: '再见' }],
});

// 设置默认值在 qianmu-default-settings.js，放在前面一起看（原本就在 index.js 前部）
const source = await readFile(new URL('../qianmu-default-settings.js', import.meta.url), 'utf8') + await readFile(new URL('../index.js', import.meta.url), 'utf8');
const external = await readFile(new URL('../features/model/qianmu-model-external.js', import.meta.url), 'utf8');
assert.match(source, /return callExternalModel\(messages, onDelta, cfg/);
assert.match(external, /if \(!stream && cfg\?\.jsonSchema\)[\s\S]*body\.response_format = responseFormat/, '结构化字段只能在明确提供 Schema 的非流式请求中出现');
assert.match(source, /structuredOutputMode: 'none'/, '全新安装必须默认兼容模式');
assert.match(source, /profile\.structuredOutputMode[\s\S]*normalizeQianmuStructuredOutputMode/, 'API 预设必须独立保存能力声明');
assert.match(source, /return runtime\.callStoryboardCompiler\(messages,profileId,requestOptions/, '编译器能力门面保持在按需模块');
assert.match(await readFile(new URL('../features/storyboard/qianmu-storyboard-compiler-transport.js',import.meta.url),'utf8'), /jsonSchema:requestOptions\.jsonSchema/, '分镜编译器必须传入严格 Schema');
const stProxy = await readFile(new URL('../features/model/qianmu-st-model-proxy.js', import.meta.url), 'utf8');
assert.match(stProxy, /const root = resolveApiRoot\(apiUrl\)[\s\S]*stProxyBody\(root,/, 'ST 代理生成前必须消除完整端点重复拼接');
assert.match(stProxy, /const problem = proxyPayloadError\(await response\.clone\(\)\.json\(\)[^\n]*\n\s*if \(problem\) \{[^\n]*throw new Error/, 'ST 代理返回 200 错误包时不得继续伪装成功');

console.log('LLM structured-output capability negotiation OK');
