// 千幕设置的出厂默认值与创作提示词默认值；index.js 读设置、补默认、导入配置时都用这一份。
import { CREATIVE_SYSTEM_PROMPT, CREATIVE_BLUEPRINT } from './features/creative/qianmu-creative-prompts.js?v=1.59.484';
import { createCreativeSchema } from './features/creative/qianmu-creative-contract.js?v=1.59.484';
import { DEFAULT_TTS_PROVIDER_ID, createTtsProviderDefaults } from './features/tts/qianmu-tts-providers.js';
import { createStoryboardDefaults } from './features/storyboard/qianmu-storyboard.js?v=1.59.440';

export const DEFAULT_BLUEPRINT = CREATIVE_BLUEPRINT;
export const DEFAULT_SYSTEM_PROMPT = CREATIVE_SYSTEM_PROMPT;
export const JSON_SCHEMA_TEXT = createCreativeSchema();

// World relation tones are visual metadata, not required narrative quotas.
export const FACTION_RELATION_KINDS = ['冲突', '同盟', '张力', '中立', '依附'];

export const PROSE_LAYOUT_DEFAULTS = Object.freeze({
  active: false,
  fontSize: 18,
  lineHeight: 1.8,
  paragraphGap: 0.45,
  indent: 2,
  contentWidth: 80,
  letterSpacing: 0,
  // 字重 0 = 跟随主题与字库本身；超过 0 才写成 CSS 数值。字体只提供几档时由浏览器就近取档，不另造字形。
  fontWeight: 0,
  horizontalOffset: 0,
  splitBreaks: false,
  justify: false,
  dropCap: false,                 // 首字下沉：每层角色回复的第一段
  minimal: false,                 // 极简阅读：顶栏盲区、正文穿透、输入区渐隐（只影响聊天页）
  selectionRevision: false,       // 正文修订：楼层修订图标与选字浮钮（工具包开关一律默认关）
  updatedAt: 0,
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  providerMode: 'external',
  apiUrl: '',
  apiKey: '',
  model: '',
  availableModels: [],
  apiProfiles: [],
  structuredOutputMode: 'none',
  temperature: 0.75,
  maxOutputTokens: 32000,
  contextBudget: 1000000,
  streamEnabled: false,
  floatingButton: true,
  floatSize: null,   // null=沿用原响应式默认（桌面48 / 移动44）；用户拖动滑块后保存明确像素值
  floatPosition: { x: null, y: null },
  proseLayout: { ...PROSE_LAYOUT_DEFAULTS },
  quickWheelEnabled: true,
  quickWheelScheme: 'custom',   // 兼容旧配置字段；蜂巢快捷盘从 1.27 起仅使用用户自定义入口
  quickWheelCustomOrder: ['dashboard', 'focus', 'notes', 'tts', 'coread', 'theater', 'imagegen', 'floor', 'usage'],
  quickWheelCustomEnabled: ['dashboard', 'focus', 'notes', 'tts', 'coread', 'theater', 'imagegen', 'floor', 'usage'],
  quickWheelDockedPlugins: [],
  quickWheelCustomExpanded: true,
  regexBindingDefaults: {},   // C-11d：正则绑定的全局默认基线 { 'global:<id>'|'preset:<预设名>:<id>': { enabled } }，每聊天覆盖存 chat_metadata
  regexGroupAssign: {},   // C-22：正则手动分组，见 regexGroupsRead
  theme: 'light',
  lastTab: 'dashboard',   // 面板上次停留的标签，二次打开恢复到此（校验回退 dashboard）
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  outputSchemaText: JSON_SCHEMA_TEXT,
  autoRefresh: false,
  autoRefreshEvery: 15,   // 兜底：上次推演以来满这么多层角色回复；忆幕整完一轮切片时隔 3 层就跑（推演重构 4.1）
  injectEnabled: true,
  injectDepth: 2,
  newcomerMode: false,
  worldChatterEnabled: false,   // 活幕·尘寰群生：世间百态喊话墙，随推演刷新、不进注入，默认关
  interludeEnabled: true,
  parallelSceneEnabled: true,
  geopoliticsEnabled: false,   // 活幕·势：势力/地缘格局与世界事件跨推演演进，作为世界回声上游源头，默认关
  geopoliticsView: 'map',      // 世界格局视图：map 星图 / list 势力列表
  geopoliticsRelationKinds: [...FACTION_RELATION_KINDS], // 关系分层显示偏好
  injectSections: { quests: true, nodes: true, npc: true, relations: true, world: true, geopolitics: true },   // 注入方向开关（控 token）
  promptRevision: 0,
  systemPromptHash: '',
  outputSchemaHash: '',
  systemPromptBackup: null,       // 「恢复上次」：模板更新覆盖前，自动备份用户上一份幕后提示词
  outputSchemaBackup: null,       // 「恢复上次」：同上，备份用户上一份输出格式
  // 幕后「提示词」卡：用户改过的栏目指引（只存覆盖，内置原文在 features/creative/qianmu-creative-prompts.js），以及整套预设
  promptOverrides: {},
  creativePromptPresets: [],      // [{ id, name, prompts }]
  creativePromptPresetSel: '',
  logHistory: [],
  logOpenState: {},               // API 与日志：按日志 ID 记忆展开状态，默认折叠
  videoH3: {
    region: 'global',
    budgetPolicy: {
      unit: 'usd',
      timezoneOffsetMinutes: 480,
      totalDailyLimitUnits: 0,
      automatic: { enabled: false, maxPerTaskUnits: 0, dailyLimitUnits: 0, perChatDailyLimitUnits: 0, maxDurationSeconds: 8 },
      manual: { requireCostConfirmation: true },
      highResolution: { requireExplicitConfirmation: true },
    },
  },  // 动态渠道只保存非敏感区域/费用偏好；凭据独立进入 ST 密钥库/浏览器凭据仓
  notes: { detached: false, position: { x: null, y: null }, panelSize: { width: null, height: null }, editorFontSize: 13, appearance: { tone: 'dark', edgeIndex: 0 } }, // 便笺入口由蜂巢选择统一控制；取消只隐藏，不删除内容和位置
  // 专注时钟：全局轻量状态，与聊天、推演和伴读存储完全隔离。运行态保存绝对截止时间，后台挂起/刷新后按真实时间续算。
  focusClock: {
    phase: 'focus',               // focus | shortBreak | longBreak
    status: 'idle',               // idle | running | paused
    activity: 'task',             // task | reading；伴读只保存轻量书目关联，不复制正文
    bookId: '',
    task: '',
    lock: null,                  // 本页确认的一轮强锁；按截止时间恢复，结束不自动再次上锁
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    longBreakEvery: 4,
    dailyGoal: 4,
    autoStartNext: false,
    soundEnabled: true,
    soundSource: 'builtin',       // builtin | url
    soundPreset: 'silverBell',
    soundUrl: '',
    voiceEnabledByChat: {},        // 每个聊天单独启用，避免切聊天后自动套用另一角色
    voiceCharacterAvatar: '',     // 普通专注留空跟随当前角色；伴读始终跟随书友
    voiceProfiles: {},            // character avatar -> provider -> explicit voice + enabled + revision
    voiceSetupTipSeen: false,
    readingExitPaused: false,     // 仅退出阅读造成的暂停允许回到原书时自动续计
    voiceMode: 'custom',          // 自定义播放保存原件；scene 显式选择后自动生成
    voiceFrequency: 'low',        // 长时专注至少一次中途陪伴；低30%/中50%/高75%决定候选点追加密度
    voiceSpeakerByChat: {},       // 每个聊天、当前配音 Provider 下由用户选择的角色名
    voiceRelationByChat: {},      // stranger | neutral | friend | partner | elder
    sessionToken: '',
    sessionVoiceCues: [],         // [{type,progress,text,cacheKey,played,speaker,providerId}]；不存 API Key/音色凭证
    remainingMs: 25 * 60 * 1000,
    endsAt: 0,
    runStartedAt: 0,
    sessionStartedAt: 0,
    sessionElapsedMs: 0,
    sessionPlannedMs: 25 * 60 * 1000,
    sessionBookId: '',
    sessionProgressStart: 0,
    focusCycle: 0,
    lastCompletionId: '',
    history: [],
  },
  // 分镜：千幕只保存工作台、人物档案与挂载偏好；API 密钥始终写入 SillyTavern 密钥库。
  // 真正的供应商请求由 ST 内置 Image Generation 负责，千幕不复制其网络层。
  imagegen: createStoryboardDefaults(),
  templates: [
    {
      id: 'default-free-blueprint',
      name: '通用自由剧本方案',
      folder: '',
      content: DEFAULT_BLUEPRINT,
      createdAt: new Date().toISOString(),
    },
  ],
  contextOptions: {
    includeChatHistory: true,
    contextDepth: 5,
    includeCharDesc: true,
    includeUserDesc: true,
    tagRules: [{ name: 'thinking', action: 'remove' }],
  },
  selectedPresetNamesByChat: {},
  selectedPresetItemsByChat: {},
  selectedPresetNames: {},        // 预设勾选全局（预设通常通用，不随聊天切换）
  selectedPresetItems: {},        // 预设条目勾选全局
  selectedWorldBookNamesByChat: {},
  selectedWorldBookItemsByChat: {},
  globalWorldBookNames: {},       // 「设为全局」的世界书：对所有聊天默认引用（仍可在单聊天里取消）
  enabledWorldBooksByChat: {},
  // 配音：正文交互/缓存/收藏等为 Provider 无关层；凭证、模型、音色等存入 providers.<id>。
  tts: {
    enabled: false,              // 总开关，默认关
    provider: DEFAULT_TTS_PROVIDER_ID,
    providers: {
      minimax: createTtsProviderDefaults('minimax'),
    },
    extractApiProfileId: '',     // 台词提取用哪个 API 预设（空=用当前主 API）
    cacheLimit: 200,             // 音频缓存条数上限（近似 LRU）
    injectInChat: true,          // 单句喇叭是否注入 ST 正文消息
    // 标签屏蔽/提取：提取台词前先清洗原始消息，剔除状态栏/思维链/HTML 等非台词噪音，省 token、提精度。
    // action: 'remove'=删除该标签整段；'extract'=只保留该标签内内容（extract 一旦存在则优先，其余 remove 忽略）。
    tagRules: [{ name: 'thinking', action: 'remove' }],
    stripHtml: true,             // 清洗后再剥裸 HTML 标签（状态栏/卡片等），默认开
    extractSchemes: {},          // {providerId:'provider'|'custom'|'library:<id>'}，默认跟随当前模型模板
    extractPrompts: {},          // 各 Provider 的用户自定义提示词
    extractPromptBackups: {},    // 各 Provider 覆盖前的上一份提示词
    guidanceSchemes: [],         // 台词指导方案库：[{ id, name, folder, content, createdAt }]
    testText: '你好，这是一段试听。',   // 统一试听台词
    npcEnabled: false,           // NPC 泛用音色：未在本聊天映射命中的说话人按原型库自动归类，默认关
  },
  theater: {
    instruction: '',
    apiProfileId: '',
    presetName: '',
    presetItems: {},
    scripts: [],
    favorites: [],
    lastOutput: null,
    readerFontScale: 'medium',
    useChatHistory: true,
    historyDepth: 4,
  },
  // 伴读电子书模块：与推演主体无关的独立模块，命名空间隔离在此，零侵入主流程。
  // 重数据（书正文/封面/会话/检索日志）在 IndexedDB(qianmu-blobstore)，此处只存轻量书目索引 + 阅读偏好。
  coread: {
    enabled: false,                 // 总开关，默认关
    books: [],                      // 轻量书目索引：[{ id, title, author, addedAt, chapterCount, charCount, tags:[], boundChar, progress, lastChapterIndex, lastOffset, ragEnabled }]，正文在 IndexedDB
    collections: [],                // 书架合集：[{id,name,bookIds:[],createdAt,updatedAt}]；正文仍按书独立存储
    libCollectionId: '',            // 当前打开的合集；空=书架根层
    page: 'home',                   // 伴读面板停在哪一页：home | shelf | stats
    homeCards: null,                // 首页几块的顺序与藏起来的 [{ id, hidden }]；空＝默认顺序全显示
    readLog: null,                  // 阅读记录（features/reader/qianmu-reader-log.js）：时长、读过的字、读完、最近的书友对话
    libViewMode: 'grid',            // 书架视图：grid | list
    tagColors: {},                  // 标签自选的颜色 { 标签: '#rrggbb' }；没选的按名字取色
    tagExtra: [],                   // 亲手建了还没用上的标签
    libSort: 'addedAt-desc',        // 排序：title/author/progress/addedAt × asc/desc
    libTags: [],                    // 当前标签筛选
    // 阅读排版的全局值（各项与「排版生效范围」见 features/reader/qianmu-reader-theme.js 的 TYPE_ITEMS）
    fontSizePx: 19,
    lineHeight: 1.9,
    paraSpacing: 1.0,               // 段间距（em 倍率）
    letterSpacing: 0,               // 字距（em）
    indent: 'book',                 // 缩进：book（跟随书）| 0–4 字
    headAlign: 'book',              // 标题对齐：book | start | center
    headSize: 'book',               // 标题字号：book | 正文字号的倍数
    bodyFont: '', quoteFont: '', headFont: '',    // 阅读页字体：空＝跟随千幕
    padTop: 0, padBottom: 0,        // 给主题底图让出的上下留白（屏高的百分之几）
    contentWidthRem: 42,            // 正文宽度（rem，滑动条 28–66）
    justify: false,                 // 两端对齐
    readerMode: 'paged',            // 阅读方式：paged（分页，点两侧翻页）| scroll
    writingMode: 'book',            // 排版方向：book（跟随书）| horizontal | vertical-rl | vertical-lr（竖排只在分页时生效）
    showNotes: '',                  // 注释放哪里：''（点注号弹窗）｜'end'（章末）｜'page'（页底）
    zhConvert: '',                  // 繁简：'' | t2s | s2t
    hlColor: '',                    // 划线颜色（空＝跟随主题强调色）；新划线快照此色
    readerPaper: 'follow',          // 当前主题 id：内置 follow | white | cream | green | mist | night，或自建主题的 id
    readerThemes: [],               // 自建主题 [{ id, name, paper, ink, type, own }]（features/reader/qianmu-reader-theme.js）
    readerThemeTweaks: {},          // 内置主题上的改动（颜色、主题上的排版值）
    typeScope: null,                // 排版生效范围 { def, items }
    readerRules: [],                // 高亮规则 [{ id, name, on, kind, pattern, style, color, pic?, theme? }]（features/reader/qianmu-reader-rules.js）
    readerSheet: null,              // 设置窗的位置与不透明度
    fallbackChapterChars: 2400,     // 分章失败时的字数兜底
    voiceCacheLimit: 100,           // 伴读语音条缓存上限（条），用户可自定义
    bgCustom: '',                   // 阅读背景自定义 CSS（DIY，1B 接线）
    bubbleCustom: '',               // 对话气泡自定义 CSS（DIY，1B 接线）
    drawerHeight: 320,              // 目录 / 笔记 / 书签共用抽屉高度(px)，可拖拽并记忆
    dialogHeight: 300,              // 伴读对话抽屉高度(px)，独立记忆
    dialogTipSeen: false,           // 首次打开对话抽屉时显示发送键手势提示
    retainedMemoryBooks: [],        // 已删正文但由用户选择保留的长期记忆书目轻档案
    // 幕伴小助手：独立于角色书友的工具型问答；默认只在本次 ST 页面会话保留历史。
    assistant: {
      apiProfileId: '',             // 千幕 API 预设；空则跟随千幕当前 API 设置
      historyMode: 'session',       // session | persistent | clear（关闭阅读即清空）
      plot: false,                  // 按情节问（R5）：检索已读内容代替整段可见正文
    },
    comic: {
      visionApiProfileId: '',       // 漫画识图与对话图片的模型来源：空＝跟随对话 API；st／main／custom 或千幕预设 id
      pagesPerBatch: 3,             // 每批识别几页
      batchSummary: false,          // 按批次识图并总结：读过的页凑满一批就自动识别、记入伴读档案
      liveFollow: false,            // 实时跟读：对话时书友直接看到当前页（两个都关＝只看漫画，不识图）
    },
    // 伴读设定层（1B·复用取材的拉取/呈现·选择独立·身份/人设默认跟随 ST 当前选择+千幕注入逻辑）
    companion: {
      worldBooks: [],               // 伴读专属选中的世界书名（独立于主线选择·条目级勾选另存）
      worldItems: {},               // 伴读专属世界书条目勾选 {bookName:{itemId:true/false}}（独立·条目级）
      presets: [],                  // 伴读专属选中的预设名（独立于主线·条目级勾选另存·方式同世界书）
      presetItems: {},              // 伴读专属预设条目勾选 {presetName:{itemId:true/false}}（独立·条目级）
      visiblePercent: 15,           // 书友可读纵深：当前进度往前 N%（占全书）·主控·直观贴进度条（3-60）
      visibleCharsBefore: 6000,     // 硬上限：进度前 N% 若超此字数则截到此（防超长篇撑爆上下文·进阶保险丝）
      replyLinesMin: 3,             // 每次回复条数下限（拆句后气泡数落在 [min,max] 区间·用户自填）
      replyLinesMax: 6,             // 每次回复条数上限
      recentDialogueCount: 200,     // 每次生成参考近期多少条以内的对话（双方气泡合计·无上限·用户自定义·默认200）
      chatCtxEnabled: false,        // 是否参考主线正文上下文（ST 聊天楼层·只计入 char 发言）
      chatCtxFloors: 3,             // 参考主线正文的楼层数（只计 char·默认3）
      foldWbOpen: true,             // 设定浮层：世界书下拉展开态（持久·跨重开书）
      foldItemsOpen: true,          // 设定浮层：世界书条目列展开态（持久·跨重开书）
      foldPresetOpen: true,         // 设定浮层：预设下拉展开态（持久·跨重开书）
      foldPresetItemsOpen: true,    // 设定浮层：预设条目列展开态（持久·跨重开书）
      proactive: { enabled: false, chapterEnd: true, pause: true, gapMinutes: 15, sound: '', volume: 80 },   // 书友主动开口：总开关、两种时机、与上一条对话的间隔、提示音（与聊天通知各选各的）
    },
    // 伴读中心配置容器：伴读设定 / 记忆档案 / 注入状态 / 模型与接口。
    memory: {
      moreTab: 'setup',             // 面板当前 tab：setup | records | inject | api
      // 对话 API：跟随 ST 当前连接（默认·最省），或 external：千幕当前设置／千幕预设／自定义
      dialogProvider: 'sillytavern',// sillytavern | external
      dialogApiProfileId: '',       // external 时：空＝千幕当前 API 设置；custom＝下面的 dialog*；其余为千幕预设 id
      // 向量检索 embedding 接口（1C 可选档·关键词档零算力不需此）
      vectorEnabled: false,
      vectorApiUrl: '',
      vectorApiKey: '',
      vectorModel: '',
      vectorDimensions: 0,          // 0＝按模型默认
      vectorModels: [],             // 拉取到的候选模型（datalist 建议用）
      vectorProfiles: [],           // 向量接口预设 [{id,name,apiUrl,apiKey,model,dimensions}]
      // 重排 rerank 接口（1C 可选档·配了才开）
      rerankEnabled: false,
      rerankApiUrl: '',
      rerankApiKey: '',
      rerankModel: '',
      rerankModels: [],
      rerankProfiles: [],
      // 总结 API（1C·蒸馏专用连接·与向量/重排一样是自定义 URL/Key/模型 + 预设·不再从对话/千幕拉）
      summaryApiUrl: '',
      summaryApiKey: '',
      summaryModel: '',
      summaryModels: [],            // 拉取到的候选模型
      summaryProfiles: [],          // 总结接口预设 [{id,name,apiUrl,apiKey,model}]
      // 对话／幕伴小助手／漫画识图的「模型来源」选「自定义」时用的接口，字段形状与总结接口相同
      ...Object.fromEntries(['dialog', 'assistant', 'vision'].flatMap(kind => [['ApiUrl', ''], ['ApiKey', ''], ['Model', ''], ['Models', []], ['Profiles', []]].map(([key, value]) => [kind + key, value]))),
      summaryTemperature: 1,        // 蒸馏温度（默认1）
      summaryMaxTokens: 30000,      // 最大输出（默认30000·0=不限）
      summaryContextChars: 100000,  // 每批送去总结的字数上限，含提示词（默认100000·0=不限·非 0 时不低于 2000；只会让批次变多，不截断）
      summaryStream: false,         // 流式（后台蒸馏体感有限·供代理兼容）
      // 记忆蒸馏（1C·关键词档全链路）
      // 总结提示词：三组可编辑条目 { dialog, book, comic, stage }，各组 [{id,builtin,order,title,text,enabled?}]；缺组由归一器填内置默认。
      // 开头说明、日期、输出格式与字数上限在 qianmu-reader.js 的 buildCoreadSummaryPrompt 里，不在条目中。
      summaryPrompts: null,
      readDateInSummary: false,     // 总结时是否记录「阅读/对话的年月日」（默认关·用户按需开）
      autoDistill: true,            // 自动蒸馏总开关
      distillEvery: 30,             // 每积累 N 条新的双方对话气泡触发一次自动蒸馏（用户已定：按气泡数计·默认30）
      // 正文伴读切片：把「已读正文」直接蒸成情节记忆·不依赖对话（解「读了但没短对话/想结合主线聊书」）
      autoDistillText: true,        // 边读边总结：只整理翻看过的内容，跳过的由用户手动补（默认开·用户 2026-12-24）
      distillTextEvery: 8000,       // 每往后读 N 字触发一次正文切片自动蒸馏（默认8000·仅 autoDistillText 开时生效）
      // 召回/注入（1C·用户已定：召回数与单切片字数留自定义·按切片数控不硬控 token）
      recallCount: 2,               // 每次「检索命中」注入的记忆切片数（默认2·用户可改）
      recentInject: 1,              // 近景切片注入数：最近 N 条切片无条件注入（不参与检索·防漏掉刚聊的·默认1·0=关）
      recallScanMessages: 8,        // 召回查询扫描最近 N 条对话（默认8）
      recallWait: 4,                // 书友回复前最多等几秒：伴读记忆与故事记忆共用，到点带着已有的发出（用户 2026-12-24 定 4 秒）
      sliceChars: 300,              // 每条对话切片字数上限（超过 1.5 倍整条不收）
      bookChars: 300,               // 每条书籍内容切片字数上限（同上）
      // 阶段总结（细切片之上加一层，原切片不删；用户 2026-11-26 定 100／20／800）
      stageAuto: true,              // 自动阶段总结
      stageTrigger: 100,            // 攒够多少条连续的切片合成一条阶段
      stageKeep: 20,                // 每种来源最近多少条不合
      stageChars: 800,              // 每条阶段总结字数上限（超过 1.5 倍整条不收）
      // 词典册（手动别称词典·全局·可编辑·空也能建）：[{id,name,pairs:{标准词:[别称...]}}]。
      // 哪份伴读档案用哪些词册，记在档案自己的 dictBound 里（见 coreadBoundDicts），随档案走。
      dictBooks: [],
      // 总结提示词预设：三组整套保存／切换。[{id,name,prompts}]
      promptPresets: [],
      promptPresetSel: '',   // 当前选中的预设 ID（重渲后固定显示）
      guideSeen: false,       // 首次打开伴读中心进入引导态；可从记忆档案末尾再次查看
    },
  },
});
