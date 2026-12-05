import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
const blob = await readFile(new URL('../qianmu-blobstore.js', import.meta.url), 'utf8');

const observer = source.slice(source.indexOf('function ttsStartChat'), source.indexOf('function ttsStopChat'));
assert.match(observer, /MutationObserver\(\(records\) => ttsQueueMutationRecords\(records\)\)/, '聊天观察器必须把新增节点交给增量队列');
assert.doesNotMatch(observer, /MutationObserver\(\(\) => ttsScanDebounced/, '聊天新增楼层不得触发全聊天回扫');
assert.match(source, /ttsMessageEditedHandler = \(messageRef\)[\s\S]*ttsScheduleEditedMessage\(messageRef/, '正文编辑必须只重查对应楼层');
// Received messages only hand off to the auto-refresh scheduler; neither path rewrites chat metadata.
const refresh = source.slice(source.indexOf('const refreshHandler ='), source.indexOf('const rerenderHandler ='));
const autoRefresh = await readFile(new URL('../features/director/qianmu-director-auto-refresh.js', import.meta.url), 'utf8');
assert.match(refresh, /directorAutoRefresh\?\.received\(messageIndex, generationType\)/, '新消息必须只交给自动推演调度');
assert.doesNotMatch(refresh + autoRefresh, /saveMetadata|saveChat\w*\(/, '新消息未改变推演状态时不得重写整份聊天 metadata');

const queue = source.slice(source.indexOf('function ttsScheduleInitialScan'), source.indexOf('// 委托点击'));
assert.match(queue, /requestIdleCallback[\s\S]*cursor < 8/, '长聊天历史恢复必须先处理最新楼层并在空闲片继续');
assert.match(queue, /record\.addedNodes[\s\S]*ttsPendingMessageRoots/, 'MutationObserver 必须仅收集本轮新增消息');

assert.match(source, /TTS_LOCAL_LINE_LIMIT = 100[\s\S]*TTS_PORTABLE_LINE_LIMIT = 12/, '完整本机缓存与聊天轻量快照必须分层限额');
assert.ok(source.includes('blobStore.getTtsLineCache') && source.includes('blobStore.putTtsLineCache'), '台词列表必须按聊天分桶存入 IndexedDB');
assert.match(blob, /DB_VERSION = 16[\s\S]*STORE_TTS_LINES = 'tts_lines'[\s\S]*STORE_NOTES = 'notes'/, 'IndexedDB 必须包含台词缓存与固定便笺仓');

assert.doesNotMatch(source, /worldSyncMode|coreadSetWorldSyncMode|coreadRemoveSliceMirrors|\/getchatbook|\/createentry|\/setentryfield/, '伴读记忆只存千幕档案，不得创建或写入世界书');

console.log('Chat load performance contract OK');
