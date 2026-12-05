# 千幕根目录功能地图

> 由 `scripts/generate-module-map.mjs` 生成，勿手改；新增或删除根目录文件后运行 `node scripts/generate-module-map.mjs`。
> 只是导航：文件仍平铺在根目录，分组按文件名前缀推断，“首行说明”取自文件开头注释（无则留空）。“发行”指是否列入 `release-files.json`。

根目录文件 93 个，其中 `qianmu-*` 模块 77 个。

## 入口、宿主与安装

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `LICENSE` | 是 |  |
| `index.js` | 是 | 千幕 (Qianmu) - SillyTavern third-party UI extension |
| `install-server-plugin.ps1` | 是 |  |
| `install-server-plugin.sh` | 是 |  |
| `install-yimu.ps1` | 否 |  |
| `install-yimu.sh` | 否 |  |
| `manifest.json` | 是 |  |
| `package.json` | 是 |  |
| `release-files.json` | 否 |  |
| `server-plugin.js` | 是 | 千幕 · SillyTavern Server Plugin |
| `style.css` | 是 |  |
| `update-server-plugin.sh` | 否 |  |

## 子目录（已归档的文件）

| 目录 | 跟踪文件数 |
| --- | --- |
| `.claude/` | 1 |
| `assets/brush/` | 3 |
| `assets/focus-sounds/` | 8 |
| `assets/logos/` | 5 |
| `assets/redact/` | 42 |
| `assets/ringtones/` | 49 |
| `assets/tab-icons/` | 2 |
| `bundle/` | 210 |
| `evaluation/` | 2 |
| `features/` | 630 |
| `scripts/` | 160 |
| `server/` | 66 |
| `tests/` | 1089 |
| `vendor/foliate-js-78914aef/` | 4 |
| `vendor/gifenc-1.0.3/` | 3 |
| `vendor/noble-hashes-2.4.0/` | 9 |
| `vendor/opencc-data-1.4.2/` | 5 |
| `vendor/zip-js-2.24.0/` | 3 |
| `workflows/` | 6 |
| `yimu/` | 74 |

## 文档

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `INSTALL-CANDIDATE.md` | 是 |  |
| `INSTALL-SERVER-PLUGIN.md` | 是 |  |
| `README.md` | 是 |  |
| `THIRD_PARTY_NOTICES.md` | 是 |  |

## 分镜（storyboard）（3）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-storyboard-capture-view.js` | 是 |  |
| `qianmu-storyboard-export-scope-view.js` | 是 |  |
| `qianmu-storyboard-utils.js` | 是 | 千幕·分镜 - 工具函数模块 |

## Comfy／RunningHub 出图（5）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-comfy-library-view.js` | 是 | Loaded only when opening the workflow library. Drafts never live in global ST settings. |
| `qianmu-comfy-pool-view.js` | 是 | Candidate maintenance is not a generation surface. Only explicit saved workflow versions may be enrolled. |
| `qianmu-comfy-route.js` | 是 | Lazy preparation may preserve same-account legacy originals. Saved graphs are |
| `qianmu-comfy-workbench.js` | 是 | Presentation-only, loaded on entry to the Comfy workbench. No network, storage or node execution. |
| `qianmu-runninghub-usage.js` | 是 | Task-level reported usage, never a price estimate or per-image sum. |

## 图库与图片（4）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-gallery-directory-view.js` | 是 |  |
| `qianmu-gallery-local-recipe-current.js` | 是 |  |
| `qianmu-gallery-recipe-review-view.js` | 是 |  |
| `qianmu-image-admission.js` | 是 |  |

## Vibe／NAI（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-vibe-library-view.js` | 是 |  |

## 正文辅助（prose）与蜂巢（5）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-prose-assistant-conversations.js` | 是 |  |
| `qianmu-prose-assistant-floor.js` | 是 |  |
| `qianmu-prose-assistant-native.js` | 是 |  |
| `qianmu-prose-assistant-panel.js` | 是 |  |
| `qianmu-prose-floor-tools.js` | 是 |  |

## 角色、世界与设定（2）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-character-archive-view.js` | 是 |  |
| `qianmu-world-shot.js` | 是 | World-camera preparation only. No autonomous inference, archive mutation or media submission. |

## 聊天、历史与保存（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-historical-gallery-consumer.js` | 是 | Optional read-only history consumer. The directory owns source validation; |

## 专注／阅读／文本（8）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-focus-dialogue-ui.js` | 是 |  |
| `qianmu-focus-dialogue.js` | 是 |  |
| `qianmu-focus-library-runtime.js` | 是 |  |
| `qianmu-focus-library-ui.js` | 是 |  |
| `qianmu-reader.js` | 是 | 千幕 · 伴读模块纯逻辑层（解析 / 分章 / 切片） |
| `qianmu-text-collection-owner.js` | 是 |  |
| `qianmu-text-collection-view.js` | 是 |  |
| `qianmu-text-collection.js` | 是 | Collection operations share the supplied page/account document session. |

## 合奏、配方与包（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-ensemble-ui.js` | 是 |  |

## 语音（TTS）（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-tts-favorites-sync.js` | 是 | 配音收藏（用户主动留存的音频）跟随 ST 账户走。 |

## 外观、主题、字体与图标（2）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-icon-renderer.js` | 是 | Icons by Iconsax - https://iconsax.io (Free License); familiar action subset Lucide 1.39.0 (ISC/MIT). See THIRD_PARTY_NOTICES.md. |
| `qianmu-style-recipe.js` | 是 |  |

## 模型、配置与账户（6）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-llm-output.js` | 是 | 千幕 · 对话模型输出能力协商。只生成请求选项，不发起网络请求。 |
| `qianmu-portable-connection.js` | 是 |  |
| `qianmu-st-account-storage.js` | 是 |  |
| `qianmu-st-context-sources.js` | 是 |  |
| `qianmu-st-menu-entry.js` | 是 |  |
| `qianmu-yimu-companion.js` | 是 | Optional, explicit companion sharing. This bridge never owns or migrates a reader archive. |

## 提示词、美术方向与剧场（8）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-film-editor-save.js` | 是 | One immutable, explicitly requested film save. Validation performs no writes. |
| `qianmu-plan-archive-write.js` | 是 | Immutable plan and recipe archive variants. Hashing finishes before the IndexedDB transaction. |
| `qianmu-production-packet.js` | 是 | 千幕·共享片场制片包。纯数据适配器：不读写 DOM、设置、聊天元数据或媒体二进制。 |
| `qianmu-prompt-card.js` | 是 | 幕后「提示词」卡：千幕各版块的提示词在前端可见、可改（用户 2026-11-26 定，形式照忆幕的总结提示词）。 |
| `qianmu-prompt-formats.js` | 是 |  |
| `qianmu-still-frame-instructions.js` | 是 |  |
| `qianmu-tag-complete.js` | 是 |  |
| `qianmu-tags.js` | 是 | Local writing aids. These functions never choose a generation target or invoke a model. |

## 基础设施（存储、日志、迁移、加载）（18）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-blobstore.js` | 是 | 千幕 · 通用二进制存储层（IndexedDB） |
| `qianmu-client-activity.js` | 是 | Shared by the two media clients. Their public operations return promises; |
| `qianmu-current-chat-source.js` | 是 |  |
| `qianmu-data-migrations.js` | 是 | 千幕 V2 兼容门面。 |
| `qianmu-document-session.js` | 是 | A page/account-owned view of one ST document. Panels subscribe/unsubscribe; |
| `qianmu-feature-runtime.js` | 是 |  |
| `qianmu-idle-migration-scheduler.js` | 是 | Shared scheduling only: importing a library's idle policy must not load a |
| `qianmu-idle-preload.js` | 是 | Code-only warming: no text reads, DOM construction, database access or model calls. |
| `qianmu-input-boundary.js` | 是 |  |
| `qianmu-json-input.js` | 是 | Shared scanner extracted from the existing storyboard package reader. |
| `qianmu-library-backup.js` | 是 | Original-file library formats. Keep import admission and export warnings aligned. |
| `qianmu-main-tabs.js` | 是 | Main-panel tabs only. The fixed shell owns the two equal gutters; scrolling |
| `qianmu-native-review-contract.js` | 是 |  |
| `qianmu-original-image-zip.js` | 是 | Plain ZIP, stored entries only: PKWARE APPNOTE 4.3.7/4.3.12/4.3.16. |
| `qianmu-release-version.js` | 是 | Read-only metadata for the exact official branch ST has already checked. |
| `qianmu-service-capabilities.js` | 是 |  |
| `qianmu-service-recovery-action.js` | 是 | Receipt of existing NAI service results only. No generation or task replay. |
| `qianmu-verified-progress-watch.js` | 是 | Only validated, live-scope progress may renew the idle deadline. A separate |

## 其他模块（12）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-browser-credentials.js` | 是 | API keys that must stay readable in the browser. |
| `qianmu-default-settings.js` | 是 | 千幕设置的出厂默认值与创作提示词默认值；index.js 读设置、补默认、导入配置时都用这一份。 |
| `qianmu-excerpt-studio.js` | 是 | 书摘成图 · 排版台：仿演示文稿的编辑页。页面画在影子根里（模板样式与 ST 互不影响）， |
| `qianmu-floor-count.js` | 是 | 楼层计数：和每个角色一共聊了多少层。只做计数，不读消息内容、不碰记忆与聊天本身。 |
| `qianmu-log-bodies-sidecar.js` | 是 | Full request/response text of Qianmu's recent API logs, kept out of ST's settings file. |
| `qianmu-pending-panel.js` | 是 | A small stand-in window shown the moment an entry is clicked, while the real panel's code, styles or |
| `qianmu-perf-probe.js` | 是 | Opt-in timing probe for "click → shown → ready" on a few surfaces (main tabs, notes, assistant, chat toolkit). |
| `qianmu-settings-persistence.js` | 是 | What Qianmu writes into ST's settings file, as opposed to what it keeps in memory. |
| `qianmu-settings-sidecars.js` | 是 | One place that assembles the side stores behind Qianmu's settings (see qianmu-settings-persistence.js). |
| `qianmu-sharp-avatars.js` | 是 | 头像清晰化：酒馆显示头像时取的是压缩过的缩略图（/thumbnail?type=avatar…），放大一点就糊。 |
| `qianmu-toast-liquid.js` | 是 | 「玻璃」提示框的液态折射。backdrop-filter 只能用 url(#…) 引用同一页面里的 SVG 滤镜， |
| `qianmu-touch-range.js` | 是 | 触屏滑杆防误触（用户 2026-12-02）：上下滑动面板时手指落在滑杆上，不再把值拖走。 |
