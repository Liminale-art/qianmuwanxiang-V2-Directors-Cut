import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

// 设置默认值在 qianmu-default-settings.js，放在前面一起看（原本就在 index.js 前部）
const source = await readFile(new URL('../qianmu-default-settings.js', import.meta.url), 'utf8') + await readFile(new URL('../index.js', import.meta.url), 'utf8');
const scenePrompt = await readFile(new URL('../features/focus/qianmu-focus-scene-prompts.js', import.meta.url), 'utf8');
const view = await readFile(new URL('../features/focus/qianmu-focus-view.js', import.meta.url), 'utf8');
const events = await readFile(new URL('../features/focus/qianmu-focus-events.js', import.meta.url), 'utf8');
const imageExport = await readFile(new URL('../features/focus/qianmu-focus-export.js', import.meta.url), 'utf8');
const cueRecords = await readFile(new URL('../features/focus/qianmu-focus-cue-records.js', import.meta.url), 'utf8');
const drawer = await readFile(new URL('../features/focus/qianmu-focus-drawer.js', import.meta.url), 'utf8');
const runtime = await readFile(new URL('../features/focus/qianmu-focus-runtime.js', import.meta.url), 'utf8');
const session = await readFile(new URL('../features/focus/qianmu-focus-session.js', import.meta.url), 'utf8');
const sound = await readFile(new URL('../features/focus/qianmu-focus-sound.js', import.meta.url), 'utf8');
const preparation = await readFile(new URL('../features/focus/qianmu-focus-preparation.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../style.css', import.meta.url), 'utf8');
for (const name of ['light.mp3', 'daylight.mp3', 'silver-bell.mp3', 'bright.mp3', 'horizon.mp3', 'sunrise.mp3']) {
  const file = await stat(new URL(`../assets/focus-sounds/${name}`, import.meta.url));
  assert.ok(file.size > 0, `内置提示音资源不能为空：${name}`);
}

assert.match(source, /focusClock:\s*\{[\s\S]*phase: 'focus'[\s\S]*status: 'idle'[\s\S]*endsAt: 0[\s\S]*history: \[\]/, '专注状态必须独立存入全局轻量设置');
assert.match(source, /\['focus', '专注'\]/, '专注时钟必须拥有独立顶层标签');
assert.match(source, /\['tts', '配音'\],\s*\['focus', '专注'\]/, '专注标签必须排列在配音之后');
assert.match(await readFile(new URL('../features/quick-wheel/qianmu-hive-commands.js',import.meta.url),'utf8'), /id: 'focus', label: '专注', icon: 'fa-hourglass-half'/, '蜂巢入口列表必须包含专注时钟');
assert.match(source, /case 'focus': return renderFocusClockTab\(\)/, '专注标签必须接入统一路由');

assert.match(source, /function focusClockRemainingMs[\s\S]*state\.endsAt - now/, '运行态必须按绝对截止时间计算，避免后台节流导致计时漂移');
assert.match(session, /function start[\s\S]*f\.endsAt = now \+ remaining/, '开始和继续必须写入真实截止时间');
assert.match(session, /function pause[\s\S]*f\.remainingMs = Math\.max\(0, f\.endsAt - now\)[\s\S]*f\.status = 'paused'/, '暂停必须把截止时间折算为剩余时长');
assert.match(source, /function focusClockRuntimeTick[\s\S]*focusClockRemainingMs\(f\) <= 0[\s\S]*focusClockComplete/, '后台恢复后必须立即结算到期阶段');
const tick = source.slice(source.indexOf('function focusClockRuntimeTick'), source.indexOf('function startFocusClockRuntime'));
assert.doesNotMatch(tick, /saveSettings/, '每秒刷新不得持续写入 ST 设置');
assert.match(source, /startFocusClockRuntime\(\)/, '扩展初始化时必须恢复专注时钟');
assert.match(source, /stopFocusClockRuntime\(\)/, '扩展停用或热更新时必须清理计时器');
assert.match(runtime, /stop\(\);[\s\S]*if \(state.status !== 'running'\) return;[\s\S]*setInterval\(tick, 500\)/, '闲置与暂停状态不得保留 500ms 常驻轮询');
assert.match(runtime, /if \(syncing\) return;[\s\S]*finally \{[\s\S]*syncing = false/, '启动恢复触发到期结算时不得递归建立两份 ticker');
assert.match(session, /function start[\s\S]*clock.reconcile\(\{ prepareVoice: false \}\)[\s\S]*function pause[\s\S]*clock.reconcile\(\{ prepareVoice: false \}\)/, '开始与暂停必须同步计时器生命周期且不得重复预生成语音');

assert.match(source, /activity: 'task'[\s\S]*bookId: ''/, '专注时钟必须支持普通任务与伴读两种活动');
assert.match(view, /data-focus-activity="reading"[\s\S]*sd-focus-book[\s\S]*进入阅读/, '伴读模式必须能够绑定并打开具体书籍');
assert.match(session, /progressStart:[\s\S]*progressEnd:/, '伴读专注完成记录必须保存阅读进度变化');
assert.match(await readFile(new URL('../features/reader/qianmu-reader-stage-view.js', import.meta.url), 'utf8'), /sd-reader-focus-btn[\s\S]*sd-reader-focus-mini/, '阅读页必须提供专注时钟入口与实时剩余时间');
assert.match(source, /已有另一段专注正在进行/, '阅读页不得擅自覆盖正在进行的其他书籍专注');
assert.match(source, /const returnTab = activeTab === 'focus' \? 'focus' : 'coread'[\s\S]*activeTab = 'coread'/, '从专注进入阅读器时必须切到伴读路由，防止计时重渲染卸载阅读页');
assert.match(source, /const returnTab = readerView\?\.returnTab === 'focus'[\s\S]*activeTab = returnTab/, '退出阅读器必须能够回到原专注页');

assert.match(source, /FOCUS_CLOCK_WEEK_ENTRY_LIMIT = 160/, '本周明细必须有异常容量保护');
assert.match(source, /historyBeforeCleanup[\s\S]*finishedAt \|\| item\.startedAt\) >= weekStart/, '不可见的往周记录必须在状态归一时自动清理');
assert.match(source, /function focusClockWeekStats\(state = focusClockState\(\)\) \{\s*return focusWeekStats\(state.history\);/, '本周统计使用独立只读投影；归一和保存仍归专注入口');
assert.match(imageExport, /function exportFocusWeekImage[\s\S]*canvas\.toBlob[\s\S]*千幕-本周专注/, '本周记录必须可导出独立 PNG 图片');
assert.match(session, /f\.focusCycle % f\.longBreakEvery === 0 \? 'longBreak' : 'shortBreak'/, '专注周期必须按用户设置进入小憩或长休');
assert.match(view, /sd-focus-settings-head[\s\S]*sd-focus-auto-next-wrap/, '自动下一阶段必须位于周期设置标题右侧');
assert.match(view, /sd-focus-sound-card[\s\S]*<h3>完成提示音<\/h3>/, '完成提示音必须使用独立卡片');
assert.match(source, /FOCUS_CLOCK_SOUND_PRESETS[\s\S]*light\.mp3[\s\S]*daylight\.mp3[\s\S]*silver-bell\.mp3[\s\S]*bright\.mp3[\s\S]*horizon\.mp3[\s\S]*sunrise\.mp3[\s\S]*merry-christmas-mr-lawrence\.mp3[\s\S]*farewell\.mp3/, '八个内置提示音全部随插件安装，不依赖第三方外链');
assert.match(source, /soundSource: 'builtin'[\s\S]*soundUrl: ''/, '提示音必须支持内置与外链方案');
assert.doesNotMatch(source, /data-focus-sound-source="file"|sd-focus-sound-file/, '本地提示音入口必须移除');
assert.match(view, /data-focus-sound-source="\$\{id\}"[\s\S]*sd-focus-sound-preview/, '提示音来源必须可切换并可试听');
assert.match(sound, /previewMode[\s\S]*audio\.paused[\s\S]*audio\.pause\(\)/, '试听按钮必须支持播放、暂停与继续');
assert.match(sound, /frame = requestAnimationFrame\(tick\)/, '试听播放进度必须逐帧刷新');
assert.match(source, /focusClockSound\(\).snapshot\(\)[\s\S]*--sd-sound-progress/, '试听环形进度读取播放器快照');
assert.match(events, /if \(nextUrl !== f\.soundUrl\)[\s\S]*sound\.reset/, '外链未变化时不得在每次点击试听时重建音频，否则暂停无法生效');
assert.match(source, /FOCUS_CLOCK_RELATIONS[\s\S]*stranger[\s\S]*neutral[\s\S]*friend[\s\S]*partner[\s\S]*elder/, '角色语音必须提供陌生、中性、朋友、伴侣、长者五档关系');
assert.match(source, /FOCUS_CLOCK_VOICE_FREQUENCIES[\s\S]*chance: \.3[\s\S]*chance: \.5[\s\S]*chance: \.75/, '长时角色语音必须按 30%、50%、75% 三档概率决定');
assert.match(source, /function focusClockMidCueProgresses[\s\S]*durationMinutes < 45[\s\S]*if \(!selected\.length\) selected\.push/, '长时角色语音必须保证至少一次中途陪伴');
assert.match(view, /\['url', '自定义'\]/, '完成提示音的自定义来源必须使用清晰文案');
assert.match(source, /voiceProfiles: \{\}/, '角色音色与启用状态按角色及Provider保存；关系仍保留原会话归属');
assert.match(source, /voiceEnabledByChat[\s\S]*voiceSpeakerByChat[\s\S]*voiceRelationByChat/, '旧聊天音色字段须保留，不破坏历史配置');
assert.match(scenePrompt, /你是“千幕专注场景”的角色短句编写器[\s\S]*不引用聊天正文[\s\S]*不得猜测正文情节/, '情景生成提示词必须与正文隔离并约束不 OOC');
assert.match(preparation, /async function prepare[\s\S]*voice.params[\s\S]*synthesize/, '角色语音必须在开始时冻结已绑定角色的音色参数并预生成缓存');
assert.match(drawer, /function open[\s\S]*sd-focus-cue-play[\s\S]*sd-focus-cue-regen[\s\S]*sd-focus-cue-fav[\s\S]*sd-focus-cue-download/, '专注角色语音必须通过二层抽屉提供重听、重生成、收藏和下载');
assert.match(session, /voiceText: completionCue\?\.text \|\| '', voiceCues: completedVoiceCues/, '完成记录必须持久化可回放的安全语音缓存索引');
assert.match(source, /function focusClockRecords[\s\S]*add: .*blobStore\.addFavorite/, '专注语音必须复用配音收藏夹存储');
assert.match(cueRecords, /storage\.add[\s\S]*source: 'focus'/, '专注收藏必须保留来源');
assert.match(cueRecords, /function fileBase[\s\S]*speaker[\s\S]*task[\s\S]*formatStamp/, '专注角色语音命名必须包含角色、任务与时间');
assert.match(source, /function focusClockPlayCompletionAlert[\s\S]*focusClockPlayDoneSound/, '角色语音失败必须回退普通完成提示音');
assert.match(view, /sd-focus-finale-card[\s\S]*sd-focus-finale-note/, '完成后必须提供可随记的片尾卡');
assert.match(css, /\.sd-focus-ring\s*\{[^}]*conic-gradient/, '主计时器必须使用清晰的环形进度视觉');
assert.match(css, /\.sd-focus-setting-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2/, '周期设置双端统一使用均匀两列网格');
assert.match(css, /@media \(max-width: 520px\)[\s\S]*\.sd-focus-setting-grid\s*\{[^}]*repeat\(2/, '移动端周期设置必须保持两列易读布局');
assert.match(css, /\.sd-reader-focus-btn\.active/, '伴读阅读页必须明确显示当前绑定的专注计时');
assert.match(css, /\.sd-focus-actions\s*\{[^}]*width:\s*min\(100%, 460px\)/, '暂停与结束按钮组必须和进入阅读区域同宽');
assert.match(css, /\.sd-focus-week-chart\s*\{[^}]*repeat\(7/, '本周记录必须以七日图表呈现');
assert.match(css, /\.sd-focus-voice-grid\s*\{[^}]*repeat\(2/, '角色与关系选择必须使用整齐双列布局');

console.log('Focus clock contract OK');
