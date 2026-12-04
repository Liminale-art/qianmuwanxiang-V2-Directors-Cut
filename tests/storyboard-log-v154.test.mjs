import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { STORYBOARD_PIPELINE_LOG_LIMIT, normalizeStoryboardState } from '../features/storyboard/qianmu-storyboard.js';

const root = new URL('../', import.meta.url);
const source = await readFile(new URL('index.js', root), 'utf8');
const css = await readFile(new URL('style.css', root), 'utf8');

assert.equal(STORYBOARD_PIPELINE_LOG_LIMIT, 20);
assert.doesNotMatch(source, /sd-storyboard-log-search/, '分镜日志不应保留搜索框或搜索监听');
assert.doesNotMatch(source, /<p>\$\{htmlEscape\(log\.prompt/, '折叠日志不应直接展示发送提示词');
assert.doesNotMatch(source, /sd-storyboard-log-head|data-storyboard-log-filter/, '日志不保留标题卡或状态筛选入口');
assert.match(source, /<section class="sd-storyboard-log-maintenance"/, '收片、打包和手动管理直接呈现，不再要求展开管理区');
assert.doesNotMatch(source, /<details class="sd-storyboard-log-maintenance"|<summary>日志管理<\/summary>/);
assert.match(source, /const visiblePipelineIds = new Set\(state\.logs\.map[\s\S]*state\.pipelineLogs = state\.pipelineLogs\.filter/, '新增日志后必须同步移除不可见的管线缓存');
assert.match(source, /sd-storyboard-pipeline-stages/, '日志仍需保留阶段定位');
assert.match(source, /sd-storyboard-copy-log/, '日志仍需保留脱敏诊断复制');
assert.match(source, /schemaId: contractRequest\.schemaId,[\s\S]*messages: contractRequest\.messages/, '镜头规划日志必须保留实际注入消息');
assert.match(await readFile(new URL('features/storyboard/qianmu-storyboard-compiler-result.js',root),'utf8'), /initialResponse: rawText,[\s\S]*repairMessages,[\s\S]*repairResponse:[\s\S]*parsedStructure:/, '镜头规划日志必须区分原始返回、短修复注入与返回、结构结果');
assert.match(source, /state\.pendingCompilerStages = \[sanitizeStoryboardDiagnosticData\(\{/, '镜头规划轨迹必须在写入设置前完成脱敏');
assert.match(source, /type: 'safety_adaptation'[\s\S]*job\.safetyTrace\.input[\s\S]*job\.safetyTrace\.output/, '受限渠道的二次安全适配也必须保留独立诊断阶段');
assert.match(source, /type: 'prompt_compilation'[\s\S]*shotSpec:[\s\S]*compiledPrompt:/, '生图编译层必须作为独立阶段留痕');
assert.match(source, /storyboardPipelineStage\(log, 'provider_request', 'running', \{ request: gatewayRequest \}\)/, '模型请求阶段必须记录最终请求体并交由统一脱敏器处理');
assert.match(source, /transport,[\s\S]*response: data,[\s\S]*upstreamId:/, '模型返回必须记录传输路径和脱敏后的完整结构');
assert.match(source, /class="sd-storyboard-stage-toggle"[\s\S]*class="sd-storyboard-stage-detail" hidden/, '完整阶段详情必须按需展开，不能预先把长诊断灌入 DOM');
assert.match(source, /detail\.querySelector\('pre'\)\.textContent=storyboardStageText\(item\)/, '阶段详情必须用纯文本完整显示脱敏后的输入与输出');
assert.match(source, /detail\.querySelector\('pre'\)\.textContent=''/, '折叠阶段详情后必须释放长文本 DOM');
assert.match(source, /if\(log\)\{bindStoryboardLogExchange\(row,log,state\);bindStoryboardLogStages\(row,log,state\);\}/, '真实日志入口必须接入阶段和原文的按需绑定');
assert.match(css, /\.sd-storyboard-stage-detail pre \{[\s\S]*max-height: min\(54vh, 560px\)[\s\S]*overflow: auto[\s\S]*white-space: pre-wrap/, '完整日志应使用可滚动详情框而非截断文本');
assert.match(css, /\.sd-storyboard-log-tools \{ grid-template-columns: minmax\(0, 1fr\)/, '移除搜索后筛选栏必须独占一行');

const logs = Array.from({ length: 25 }, (_, index) => ({
  id: `log-${index}`, pipelineId: `pipe-${index}`, source: 'novel', status: 'success', queuedAt: index + 1,
}));
const pipelineLogs = Array.from({ length: 25 }, (_, index) => ({
  id: `pipe-${index}`, taskId: `task-${index}`, providerId: 'novel', status: 'success', finishedAt: index + 1,
}));
const normalized = normalizeStoryboardState({ logs, pipelineLogs });
assert.equal(normalized.logs.length, 20);
assert.equal(normalized.pipelineLogs.length, 20);
const visibleIds = new Set(normalized.logs.map((log) => log.pipelineId));
assert.ok(normalized.pipelineLogs.every((log) => visibleIds.has(log.id)), '持久化日志和管线日志必须一一对应');

console.log('Storyboard log v1.54.0 contract OK');
