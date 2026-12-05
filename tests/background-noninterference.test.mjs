import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
const autoRefresh = await readFile(new URL('../features/director/qianmu-director-auto-refresh.js', import.meta.url), 'utf8');

test('message receipt releases the ST event immediately and starts automatic capture independently', () => {
  const events = source.slice(source.indexOf('function bindEvents()'), source.indexOf('function init()'));
  const refresh = events.slice(events.indexOf('const refreshHandler ='), events.indexOf('const rerenderHandler ='));
  assert.match(refresh, /const refreshHandler = \(messageIndex, generationType\) =>/);
  assert.doesNotMatch(refresh, /const refreshHandler = async|await /);
  const capture=refresh.indexOf('storyboardHandleAutomaticCapture(messageIndex,generationType)');
  assert.ok(capture>=0&&capture < refresh.indexOf('directorAutoRefresh?.received'));
  // Director refresh is handed to the chat-bound timer trigger, never run inline.
  assert.match(refresh, /directorAutoRefresh\?\.received\(messageIndex, generationType\);/);
  assert.match(autoRefresh, /schedule\(pending\);/);
  assert.match(autoRefresh, /timer = setTimer\(\(\) => \{ timer = null; void drain\(ticket\); \}, delay\)/);
  assert.match(events, /MESSAGE_RECEIVED[^\n]+refreshHandler/);
});

test('background director completion does not rebuild the open panel or stop live media', () => {
  const generate = source.slice(
    source.indexOf('async function generateDirectorPlan'),
    source.indexOf('// MIGRATED to qianmu-storyboard-utils.js'),
  );
  assert.match(generate, /const background = Boolean\(options\?\.background\)/);
  assert.match(generate, /if \(!background && settings === ownerSettings && ctx\(\)\.chat === chat\) \{[\s\S]*renderModal\(\);[\s\S]*renderFloatButton\(\);[\s\S]*\}/);
  assert.doesNotMatch(generate, /storyboardCloseFilmViewer|storyboardCloseVideoViewer|ttsStopPlayback|ttsStopChat/);
  const background = source.slice(source.indexOf('directorAutoRefresh = createDirectorAutoRefresh('), source.indexOf('const refreshHandler ='));
  assert.match(background, /run: \(\) => generateDirectorPlan\(false, true, \{ background: true \}\)/);
  for (const text of [background, autoRefresh]) {
    assert.doesNotMatch(text, /renderModal|scrollTop|\.pause\(|\.abort\(|storyboardClearWaitingQueue/);
  }
});

test('director bridge invalidation changes only ephemeral director state', () => {
  const reset = source.slice(
    source.indexOf('function resetDirectorNarrativeBridge'),
    source.indexOf('async function refreshDirectorCandidatePool'),
  );
  assert.match(reset, /directorNarrativeBridgeEpoch\+\+/);
  assert.match(reset, /directorProductionPacketState =/);
  assert.match(reset, /directorCandidatePoolState =/);
  assert.doesNotMatch(reset, /abort|close|pause|remove|scroll|render|storyboardQueue|tts|audio|video/i);
});

test('automatic capture failures are contained outside the ST message event', () => {
  const events = source.slice(source.indexOf('function bindEvents()'), source.indexOf('function init()'));
  const refresh = events.slice(events.indexOf('const refreshHandler ='), events.indexOf('const rerenderHandler ='));
  assert.match(refresh, /storyboardHandleAutomaticCapture\(messageIndex,generationType\)\.catch/);
  assert.match(refresh, /automatic storyboard capture failed/);
});
