# 千幕根目录功能地图

> 由 `scripts/generate-module-map.mjs` 生成，勿手改；新增或删除根目录文件后运行 `node scripts/generate-module-map.mjs`。
> 只是导航：文件仍平铺在根目录，分组按文件名前缀推断，“首行说明”取自文件开头注释（无则留空）。“发行”指是否列入 `release-files.json`。

根目录文件 449 个，其中 `qianmu-*` 模块 433 个。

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
| `features/` | 272 |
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

## 分镜（storyboard）（103）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-director-auto-refresh.js` | 是 | A single, chat-bound pending trigger. This never saves, retries a model call, |
| `qianmu-director-candidate.js` | 是 | 千幕·导演候选池。只对叙事账本条目作确定性评估，不读取正文、媒体、存储或网络。 |
| `qianmu-director-decision.js` | 是 | 千幕·导演决策单。把用户确认后的候选转成下游唯一可消费凭据；不读写存储、媒体或网络。 |
| `qianmu-director-host-state.js` | 是 | Read-only ST lifecycle signals. This is an admission check, not a native-save |
| `qianmu-director-leave-guard.js` | 是 | Narrow UI protection, not a host save lock or a persistence receipt. |
| `qianmu-director-live.js` | 是 |  |
| `qianmu-director-navigation.js` | 是 | Deferred user navigation only. Keep immutable identities, not DOM elements or |
| `qianmu-director-save-confirmation.js` | 是 |  |
| `qianmu-director-work-order.js` | 是 | 千幕·导演工作单。下游工种只接收已批准决策的有限投影，不再解释原始推演文本。 |
| `qianmu-storyboard-bundle-configuration.js` | 是 |  |
| `qianmu-storyboard-bundle-resources.js` | 是 |  |
| `qianmu-storyboard-bundle-restore-runtime.js` | 是 |  |
| `qianmu-storyboard-bundle-restore-worker.js` | 是 |  |
| `qianmu-storyboard-bundle-restore.js` | 是 |  |
| `qianmu-storyboard-bundle-runtime.js` | 是 |  |
| `qianmu-storyboard-bundle-source.js` | 是 |  |
| `qianmu-storyboard-bundle-view.js` | 是 |  |
| `qianmu-storyboard-bundle-worker.js` | 是 |  |
| `qianmu-storyboard-bundle.js` | 是 |  |
| `qianmu-storyboard-capture-view.js` | 是 |  |
| `qianmu-storyboard-chat-evidence.js` | 是 |  |
| `qianmu-storyboard-compiler-diagnostics.js` | 是 | Safe summaries for preparation/stale-input exits use the existing log store. |
| `qianmu-storyboard-compiler-result.js` | 是 | Lazy compiler-result adapter. It owns no host state, event subscriptions or |
| `qianmu-storyboard-compiler-sources.js` | 是 |  |
| `qianmu-storyboard-compiler-transport.js` | 是 | Chosen-API adapter; diagnostics travel through existing response callbacks. |
| `qianmu-storyboard-complete-context.js` | 是 | Complete user-selected context goes only to the configured extraction API. |
| `qianmu-storyboard-connection-identity.js` | 是 |  |
| `qianmu-storyboard-continuation-host.js` | 是 | Observe only an explicit host continue. No polling, raw-token interpretation, |
| `qianmu-storyboard-continuation-proof.js` | 是 |  |
| `qianmu-storyboard-continuation.js` | 是 | Only an observed host "continue" may bridge reply generations. No text-only |
| `qianmu-storyboard-continuity-events.js` | 是 |  |
| `qianmu-storyboard-continuity-link.js` | 是 |  |
| `qianmu-storyboard-continuity-source.js` | 是 |  |
| `qianmu-storyboard-continuity-store.js` | 是 |  |
| `qianmu-storyboard-contract.js` | 是 |  |
| `qianmu-storyboard-delivery-drain.js` | 是 | Receive only the selected ST account's pending pictures into its current chat. |
| `qianmu-storyboard-environment-map.js` | 是 |  |
| `qianmu-storyboard-export-scope-view.js` | 是 |  |
| `qianmu-storyboard-export-scope.js` | 是 |  |
| `qianmu-storyboard-floor-capture.js` | 是 |  |
| `qianmu-storyboard-floor-take-receipt.js` | 是 | Compact chat metadata, independent of deletable gallery images. These receipts |
| `qianmu-storyboard-floor-take-scope.js` | 是 |  |
| `qianmu-storyboard-floor-take-source.js` | 是 |  |
| `qianmu-storyboard-floor-take.js` | 是 | A floor retake is an immutable receipt attached to the original jobs/images. |
| `qianmu-storyboard-focused-extraction.js` | 是 |  |
| `qianmu-storyboard-focused-input.js` | 是 | Compact representation, not summarization: every character of each selected |
| `qianmu-storyboard-inline-reading.js` | 是 | The reading surface has one vertical slot per narrative shot. Only versions |
| `qianmu-storyboard-legacy-vibes.js` | 是 |  |
| `qianmu-storyboard-limits.js` | 是 | Per-floor narrative shots are independent of provider variants and concurrency. |
| `qianmu-storyboard-link-review-view.js` | 是 |  |
| `qianmu-storyboard-link-review.js` | 是 |  |
| `qianmu-storyboard-mapping-contract.js` | 是 | Compact metadata only. Full receipts are verified and serialized in a short-lived Worker. |
| `qianmu-storyboard-mapping-registry.js` | 是 |  |
| `qianmu-storyboard-mapping-view.js` | 是 |  |
| `qianmu-storyboard-nav-lifecycle.js` | 是 | Preserve only the optional glass navigation, never page content or renderer-owned state. |
| `qianmu-storyboard-ordinary-continuation.js` | 是 | Old ordinary jobs retain their original revision and budget. A saved v2 |
| `qianmu-storyboard-ordinary-moment.js` | 是 |  |
| `qianmu-storyboard-original-recovery.js` | 是 | Bounded recovery of known original tasks. This coordinator has no submission, |
| `qianmu-storyboard-package-assets.js` | 是 |  |
| `qianmu-storyboard-package-draft.js` | 是 |  |
| `qianmu-storyboard-package-fields.js` | 是 |  |
| `qianmu-storyboard-package-history.js` | 是 |  |
| `qianmu-storyboard-package-input.js` | 是 |  |
| `qianmu-storyboard-package-journal.js` | 是 |  |
| `qianmu-storyboard-package-mutation.js` | 是 |  |
| `qianmu-storyboard-package-presets.js` | 是 |  |
| `qianmu-storyboard-package-relations.js` | 是 |  |
| `qianmu-storyboard-package-runtime.js` | 是 |  |
| `qianmu-storyboard-package-security.js` | 是 |  |
| `qianmu-storyboard-package-stage.js` | 是 |  |
| `qianmu-storyboard-package-worker.js` | 是 |  |
| `qianmu-storyboard-persona-world.js` | 是 | Binding metadata only. No host imports, worldbook reads, persistence or activation scan. |
| `qianmu-storyboard-preparation-guard.js` | 是 | Preparation input ownership only: no storage, model or startup side effects. |
| `qianmu-storyboard-queue-batch.js` | 是 | A prepared batch owns its jobs and takes only one queue permit at a time. |
| `qianmu-storyboard-queue-window.js` | 是 | Only the jobs already accepted by the ordinary queue occupy its eight slots. |
| `qianmu-storyboard-resource-origins.js` | 是 |  |
| `qianmu-storyboard-restore-storage-runtime.js` | 是 |  |
| `qianmu-storyboard-restore-storage-view.js` | 是 |  |
| `qianmu-storyboard-restore-storage-worker.js` | 是 |  |
| `qianmu-storyboard-restore-storage.js` | 是 |  |
| `qianmu-storyboard-result-inbox.js` | 是 | Only accepted original-image bytes cross an ST account switch. Recipes and |
| `qianmu-storyboard-source-proof.js` | 是 | Shared source primitives. Kept separate so ordinary and streaming source |
| `qianmu-storyboard-stream-attempt.js` | 是 |  |
| `qianmu-storyboard-stream-checkpoint-storage.js` | 是 |  |
| `qianmu-storyboard-stream-coverage.js` | 是 |  |
| `qianmu-storyboard-stream-final-storage.js` | 是 |  |
| `qianmu-storyboard-stream-final.js` | 是 |  |
| `qianmu-storyboard-stream-host.js` | 是 |  |
| `qianmu-storyboard-stream-jobs.js` | 是 | Consume one live compiler handoff without borrowing the editable workbench. |
| `qianmu-storyboard-stream-lineage.js` | 是 |  |
| `qianmu-storyboard-stream-moment.js` | 是 |  |
| `qianmu-storyboard-stream-readiness.js` | 是 | A readiness proof narrows an already captured source. It never discovers new |
| `qianmu-storyboard-stream-recovery.js` | 是 |  |
| `qianmu-storyboard-stream-reference.js` | 是 | Persist only a bounded source proof, never a second copy of private prose. |
| `qianmu-storyboard-stream-scheduler.js` | 是 |  |
| `qianmu-storyboard-stream-source.js` | 是 |  |
| `qianmu-storyboard-subject-evidence.js` | 是 |  |
| `qianmu-storyboard-subject-map.js` | 是 |  |
| `qianmu-storyboard-utils.js` | 是 | 千幕·分镜 - 工具函数模块 |
| `qianmu-storyboard-variant-recovery.js` | 是 |  |
| `qianmu-storyboard-worldbook-view.js` | 是 | Pure markup: the caller owns worldbook reads, draft selection and confirmation. |
| `qianmu-storyboard-worldbooks.js` | 是 |  |
| `qianmu-storyboard.js` | 是 |  |

## Comfy／RunningHub 出图（65）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-comfy-audit.js` | 是 | Static accounting for explicitly supported native Comfy nodes, never graph execution. |
| `qianmu-comfy-auto-binding.js` | 是 | Persist only the chosen pool version. This reference is not an automation switch or execution permission. |
| `qianmu-comfy-auto-runtime.js` | 是 | Request-scoped candidate preparation. No provider submission, workflow edits, permanent locks or LLM calls. |
| `qianmu-comfy-character-contract.js` | 是 | Engine-specific character recipes. This module never reads files, contacts Comfy or edits a saved workflow. |
| `qianmu-comfy-character-plan.js` | 是 | Optional preparation only. The caller must still run node readiness, output auditing and admission before dispatch. |
| `qianmu-comfy-character-readiness.js` | 是 | Read-only per-shot verification, using the same explicitly selected requester as generation. |
| `qianmu-comfy-classification.js` | 是 | Lightweight declarations; no candidate selection, storage, network or execution authority. |
| `qianmu-comfy-cloud-execution.js` | 是 | One original shot through the existing cloud client. No topology mutation, |
| `qianmu-comfy-cloud-protocol.js` | 是 | Cloud request plans only. No IO, credentials, workflow edits or automatic protocol fallback. |
| `qianmu-comfy-cloud-readiness-client.js` | 是 | Reuse the existing account-bound cloud request path, without journal writes |
| `qianmu-comfy-cloud-request.js` | 是 | Browser-safe projection of an already prepared storyboard gateway request. |
| `qianmu-comfy-cloud-upload-contract.js` | 是 | Metadata-only upload plans and replies. Neither function grants file access, |
| `qianmu-comfy-cloud-workflow.js` | 是 | Bind host-issued uploads only at reference slots in the ORIGINAL template. |
| `qianmu-comfy-console.js` | 是 | Explicit workflow metadata only. Never an API target, authentication source or workflow import. |
| `qianmu-comfy-delivery-store.js` | 是 | Lazy, bounded delivery journal. Never stores a workflow, prompt, image or Key. |
| `qianmu-comfy-library-backup.js` | 是 |  |
| `qianmu-comfy-library-view.js` | 是 | Loaded only when opening the workflow library. Drafts never live in global ST settings. |
| `qianmu-comfy-library.js` | 是 | Account-scoped workflow documents. No generation or connection credentials. |
| `qianmu-comfy-lock-runtime.js` | 是 | Scene claims surround, but never replace, the independent image-admission and provider gates. |
| `qianmu-comfy-lock-store.js` | 是 | Independent lazy metadata store; never opens or upgrades voice, media or previous storyboard stores. |
| `qianmu-comfy-native-contract.js` | 是 |  |
| `qianmu-comfy-native-migration.js` | 是 |  |
| `qianmu-comfy-native-store.js` | 是 |  |
| `qianmu-comfy-new-execution.js` | 是 | Fresh generation only. Never apply this projection to archived jobs or retry payloads. |
| `qianmu-comfy-pool-backup.js` | 是 |  |
| `qianmu-comfy-pool-native-contract.js` | 是 |  |
| `qianmu-comfy-pool-native-store.js` | 是 |  |
| `qianmu-comfy-pool-store.js` | 是 | Lazy, account-scoped selection configuration. No workflow graphs, media, credentials or execution permissions. |
| `qianmu-comfy-pool-view.js` | 是 | Candidate maintenance is not a generation surface. Only explicit saved workflow versions may be enrolled. |
| `qianmu-comfy-preflight.js` | 是 | Local configuration checks before LLM spending; no remote readiness or paid probe is implied. |
| `qianmu-comfy-prompt.js` | 是 | Final prompt projection for a classified workflow (fixed route or editable workbench). Never rewrites a graph. |
| `qianmu-comfy-queue.js` | 是 | Page-local ordering only, never provider authorization or a durable lease. |
| `qianmu-comfy-readiness.js` | 是 | Read-only legacy /object_info contract inspection. Never execute a workflow or a descriptor's remote route. |
| `qianmu-comfy-recovery-action.js` | 是 | Manual receipt of an existing image. Never submit a new generation request. |
| `qianmu-comfy-recovery-client.js` | 是 | Comfy delivery and single cloud acceptance. Selected file metadata only; |
| `qianmu-comfy-reference-contract.js` | 是 | Lightweight file receipts only. No image bytes, implicit avatars or network access. |
| `qianmu-comfy-references.js` | 是 | Explicitly selected, immutable ST files. Loaded only for Comfy reference work. |
| `qianmu-comfy-resource-backup.js` | 是 | Portable configuration only. No execution, connection authority, media upload or workflow rewriting. |
| `qianmu-comfy-results.js` | 是 | Shared native-Comfy result contract; no provider submission, storage or polling. |
| `qianmu-comfy-route-contract.js` | 是 | Lightweight, version-pinned route identity. Not a workflow, credential, permission or execution receipt. |
| `qianmu-comfy-route-view.js` | 是 |  |
| `qianmu-comfy-route.js` | 是 | Lazy preparation may preserve same-account legacy originals. Saved graphs are |
| `qianmu-comfy-scene-backup.js` | 是 |  |
| `qianmu-comfy-scene-branch-result.js` | 是 |  |
| `qianmu-comfy-scene-catalogue.js` | 是 |  |
| `qianmu-comfy-scene-directory-write.js` | 是 |  |
| `qianmu-comfy-scene-directory.js` | 是 |  |
| `qianmu-comfy-scene-journal.js` | 是 |  |
| `qianmu-comfy-scene-lock.js` | 是 | Pure lifecycle for a program-confirmed scene. No scope inference, workflow execution or storage. |
| `qianmu-comfy-scene-native-contract.js` | 是 |  |
| `qianmu-comfy-scene-native-store.js` | 是 |  |
| `qianmu-comfy-scene-preservation.js` | 是 |  |
| `qianmu-comfy-scene-result.js` | 是 | Ephemeral authority issued only by the validated original-image archive path. |
| `qianmu-comfy-scene-review.js` | 是 |  |
| `qianmu-comfy-scene-task-navigation.js` | 是 | Read-only navigation to an existing log. This is not an archive proof, |
| `qianmu-comfy-scene-view.js` | 是 |  |
| `qianmu-comfy-selection.js` | 是 | Pure selection contract. This module cannot open storage, call an LLM, mutate a graph or authorize execution. |
| `qianmu-comfy-storage-accounting.js` | 是 |  |
| `qianmu-comfy-storage.js` | 是 | On-demand metadata inventory. Does not load workflow documents, render galleries or submit requests. |
| `qianmu-comfy-submission.js` | 是 | Lazy, identity-only preparation. No workflow copy, storage or provider IO. |
| `qianmu-comfy-targets-view.js` | 是 | Lazy current-connection management. Never sends model keys or contacts Comfy. |
| `qianmu-comfy-workbench-binding.js` | 是 | Small workbench provenance only. Parameters and prompt additions remain editable, not pinned to recipe defaults. |
| `qianmu-comfy-workbench.js` | 是 | Presentation-only, loaded on entry to the Comfy workbench. No network, storage or node execution. |
| `qianmu-comfy-workflow.js` | 是 | Qianmu's explicit API Workflow input slots. No node-name guessing, network or persistence. |
| `qianmu-runninghub-usage.js` | 是 | Task-level reported usage, never a price estimate or per-image sum. |

## 图库与图片（5）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-gallery-catalog-management-view.js` | 是 |  |
| `qianmu-gallery-directory-view.js` | 是 |  |
| `qianmu-gallery-local-recipe-current.js` | 是 |  |
| `qianmu-gallery-recipe-review-view.js` | 是 |  |
| `qianmu-image-admission.js` | 是 |  |

## Vibe／NAI（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-vibe-library-view.js` | 是 |  |

## 正文辅助（prose）与蜂巢（36）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-assistant-history-manager.js` | 是 |  |
| `qianmu-assistant-history-transfer.js` | 是 |  |
| `qianmu-assistant-history-view.css` | 是 |  |
| `qianmu-assistant-history-view.js` | 是 |  |
| `qianmu-assistant-storage-client.js` | 是 |  |
| `qianmu-assistant-storage-contract.js` | 是 | Size observations of owned ST files, not a conversation export or authority to |
| `qianmu-hive-commands.js` | 是 | Shared built-in commands; no runtime state or network dependencies. |
| `qianmu-hive-ownership.js` | 是 | Built-in floating controls must never be captured as external plugin entries. |
| `qianmu-hive-theme-logo.js` | 是 | Mechanically traced from assets/logos/qianmulogo.png by scripts/trace-hive-theme-logo.mjs. |
| `qianmu-prose-assistant-context.js` | 是 |  |
| `qianmu-prose-assistant-conversation-list.js` | 是 |  |
| `qianmu-prose-assistant-conversations.js` | 是 |  |
| `qianmu-prose-assistant-floor.js` | 是 |  |
| `qianmu-prose-assistant-history-contract.js` | 是 |  |
| `qianmu-prose-assistant-history-runtime.js` | 是 |  |
| `qianmu-prose-assistant-history.js` | 是 |  |
| `qianmu-prose-assistant-library-transfer.js` | 是 | Whole-library backup of 场外特助 conversations through the ST account files only: no backend plugin. |
| `qianmu-prose-assistant-markdown.js` | 是 |  |
| `qianmu-prose-assistant-messages.js` | 是 |  |
| `qianmu-prose-assistant-native.js` | 是 |  |
| `qianmu-prose-assistant-panel.js` | 是 |  |
| `qianmu-prose-assistant-preferences.js` | 是 |  |
| `qianmu-prose-assistant-rename.js` | 是 |  |
| `qianmu-prose-assistant-request.js` | 是 |  |
| `qianmu-prose-assistant-session.js` | 是 |  |
| `qianmu-prose-assistant-source.js` | 是 |  |
| `qianmu-prose-assistant-storage.js` | 是 |  |
| `qianmu-prose-assistant-title.js` | 是 |  |
| `qianmu-prose-assistant-window.js` | 是 | Device-only geometry; no conversation content is stored here. |
| `qianmu-prose-assistant.css` | 是 | The detached assistant follows the API model card's type/control scale, not |
| `qianmu-prose-floor-entries.js` | 是 | Shared prose-floor helpers used by storyboard floor actions. |
| `qianmu-prose-floor-tools.js` | 是 |  |
| `qianmu-prose-hive.js` | 是 |  |
| `qianmu-prose-rich-compat.js` | 是 | A decorated message may contain ordinary prose before and after a rich card. |
| `qianmu-quick-dial.js` | 是 | 快捷轮盘：贴着千幕 logo 展开的半椭圆拨盘。 |
| `qianmu-quick-edge.js` | 是 | 拖出的快捷入口贴边：放到左右边上（或拖过边）就吸过去、藏一半，和千幕主入口一样。 |

## 角色、世界与设定（2）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-character-archive-view.js` | 是 |  |
| `qianmu-world-shot.js` | 是 | World-camera preparation only. No autonomous inference, archive mutation or media submission. |

## 聊天、历史与保存（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-historical-gallery-consumer.js` | 是 | Optional read-only history consumer. The directory owns source validation; |

## 专注／阅读／文本（63）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-focus-cue-records.js` | 是 | Keeps cue record identity and legacy favorite contracts; persistent storage stays with the host. |
| `qianmu-focus-dialogue-autosave.js` | 是 | Serial editor writes: never replace a live textarea or rebase over another editor. |
| `qianmu-focus-dialogue-ui.js` | 是 |  |
| `qianmu-focus-dialogue.js` | 是 |  |
| `qianmu-focus-drawer.js` | 是 | Owns only drawer DOM; closing does not cancel media or change records. |
| `qianmu-focus-events.js` | 是 | Bind controls only for a freshly rendered focus page; no application singleton or timers. |
| `qianmu-focus-export.js` | 是 | Weekly image generation owns no persistent state and downloads only after successful PNG encoding. |
| `qianmu-focus-history.js` | 是 |  |
| `qianmu-focus-library-backup.js` | 是 | Reuse the bounded strict JSON reader used by resource packages. No URLs or credentials in this format. |
| `qianmu-focus-library-editor.js` | 是 |  |
| `qianmu-focus-library-runtime.js` | 是 |  |
| `qianmu-focus-library-store.js` | 是 | Lazy, separate IndexedDB namespace. Never upgrades the shared reader/TTS database. |
| `qianmu-focus-library-ui.js` | 是 |  |
| `qianmu-focus-library.js` | 是 | Dedicated focus recordings, not narration favorites or chat identity. |
| `qianmu-focus-lock.js` | 是 | Focus locks are application navigation boundaries, not an OS/browser security mechanism. |
| `qianmu-focus-preparation.js` | 是 | Owns preparation tickets only; adapters keep provider requests, storage and identity resolution outside. |
| `qianmu-focus-runtime.js` | 是 | Own only timer/listener lifetimes. Session state, media and persistence stay with callers. |
| `qianmu-focus-scene-prompts.js` | 是 | PROMPT-PENDING-FOCUS-SCENE: revise in the unified prompt-writing unit, not in this UI iteration. |
| `qianmu-focus-session.js` | 是 | Session transitions only. The host owns normalization, persistence, media and navigation. |
| `qianmu-focus-sound.js` | 是 | Owns only the completion/preview sound, never character speech or narration. |
| `qianmu-focus-speech.js` | 是 | Own only focus speech admission and audio identity; the shared TTS channel stays with the host. |
| `qianmu-focus-time.js` | 是 | Presentation/calendar helpers only. No settings, timers, DOM or storage ownership. |
| `qianmu-focus-view.js` | 是 | Transient view inputs only: no settings ownership, persistence, timers or host access. |
| `qianmu-focus-voice-cache.js` | 是 | Focus owns bounded memory references; persistent audio remains in the shared store. |
| `qianmu-focus-voice.js` | 是 | Persistent focus voice identity is a character avatar, never a chat or display name. |
| `qianmu-narrative-context.js` | 是 | Optional provenance on existing records, not a second ledger or an authorization grant. |
| `qianmu-narrative-ledger.js` | 是 | 千幕·共享叙事账本。纯数据合同：不读写 DOM、聊天、存储或网络。 |
| `qianmu-notes-device.js` | 是 | Device-only layout. Never store note prose, ST account settings or sync state. |
| `qianmu-notes-native-client.js` | 是 |  |
| `qianmu-notes-panel-sync.js` | 是 | Optional account sync controls for the existing non-modal notes portal. |
| `qianmu-notes-sync-client.js` | 是 | Same-origin ST transport only. No provider URL, token, or note geometry is accepted. |
| `qianmu-notes-sync-contract.js` | 是 | Account-wide plain-text originals. Geometry and device presentation never enter this contract. |
| `qianmu-notes-sync-runtime.js` | 是 | Local-first note sessions. The transport is injected; this module performs no network request itself. |
| `qianmu-notes-sync-store.js` | 是 | Account-scoped durable notes and outbox. Never opens or migrates the legacy notes database. |
| `qianmu-notes-theme.js` | 是 | Notes live outside the main panel. Update only their theme-bearing attributes; |
| `qianmu-notes.js` | 是 | 千幕 · 轻量便笺数据层 |
| `qianmu-reader-center-view.js` | 是 | Display-only center components; callers own reading boundaries, filtering and guide state. |
| `qianmu-reader-chat-sync.js` | 是 | 伴读对话（陪读会话：消息、总结、游标）跟随 ST 账户走。 |
| `qianmu-reader-comic.js` | 是 | 伴读·漫画识图的纯逻辑：每本漫画一份记录（逐页画面稿、分段总结、人物表、阅读方向）， |
| `qianmu-reader-cover-sync.js` | 是 | 伴读封面跟随 ST 账户走（只同步缩略图；书籍正文不同步）。 |
| `qianmu-reader-identity-view.js` | 是 | Display-only inputs. Identity ownership, ST access and persistence stay with the caller. |
| `qianmu-reader-library-view.js` | 是 | Shelf cards only. Collection ownership, current metadata resolution, sorting and cover loading stay with the caller. |
| `qianmu-reader-notes-sync.js` | 是 | 伴读笔记（划线、批注、书签）跟随 ST 账户走。 |
| `qianmu-reader-package.js` | 是 | Reader packs contain original media, unlike the smaller configuration-only package. |
| `qianmu-reader-panel-view.js` | 是 | Display-only reading sidebars. Caller owns book, companion and search state; no persistence or DOM access. |
| `qianmu-reader.js` | 是 | 千幕 · 伴读模块纯逻辑层（解析 / 分章 / 切片） |
| `qianmu-text-collection-backup.js` | 是 |  |
| `qianmu-text-collection-capture.css` | 是 |  |
| `qianmu-text-collection-capture.js` | 是 |  |
| `qianmu-text-collection-editor.js` | 是 | Plain-text editing with real paragraphs. The browser owns caret movement, |
| `qianmu-text-collection-floor.css` | 是 | Only the collection's own message control. Inherit the ST toolbar theme. |
| `qianmu-text-collection-floor.js` | 是 |  |
| `qianmu-text-collection-host.js` | 是 |  |
| `qianmu-text-collection-markup.js` | 是 | 正文收藏「全文」的原文处理：标签规则（与取材同一套模型：屏蔽／提取）只作用在楼层原文上， |
| `qianmu-text-collection-organization-view.css` | 是 |  |
| `qianmu-text-collection-organization-view.js` | 是 |  |
| `qianmu-text-collection-organization.js` | 是 | Classification is part of the collection document, not a second index or |
| `qianmu-text-collection-owner.js` | 是 |  |
| `qianmu-text-collection-panel.css` | 是 |  |
| `qianmu-text-collection-panel.js` | 是 |  |
| `qianmu-text-collection-source.js` | 是 |  |
| `qianmu-text-collection-view.js` | 是 |  |
| `qianmu-text-collection.js` | 是 | Collection operations share the supplied page/account document session. |

## 合奏、配方与包（47）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-bundle-carrier-contract.js` | 是 |  |
| `qianmu-bundle-carrier-native-contract.js` | 是 |  |
| `qianmu-bundle-carrier-native-raw.js` | 是 |  |
| `qianmu-bundle-carrier-native-store.js` | 是 |  |
| `qianmu-bundle-carrier-restore-contract.js` | 是 |  |
| `qianmu-bundle-carrier-restore.js` | 是 |  |
| `qianmu-bundle-carrier-storage-contract.js` | 是 |  |
| `qianmu-bundle-carrier-store.js` | 是 |  |
| `qianmu-bundle-carrier.js` | 是 |  |
| `qianmu-bundle-carriers-contract.js` | 是 |  |
| `qianmu-bundle-carriers.js` | 是 |  |
| `qianmu-bundle-mapping-contract.js` | 是 |  |
| `qianmu-bundle-mapping-restore.js` | 是 |  |
| `qianmu-bundle-mappings.js` | 是 |  |
| `qianmu-bundle-subject-map.js` | 是 |  |
| `qianmu-bundle-user-alias-contract.js` | 是 |  |
| `qianmu-bundle-user-alias.js` | 是 |  |
| `qianmu-creative-contract.js` | 是 | Pure output contract. It checks structure and explicit empty/duplicate items, |
| `qianmu-creative-prompts.js` | 是 | Approved creative text. Editorial and implementation notes are deliberately excluded. |
| `qianmu-creative-runtime.js` | 是 | Creative defaults and one-request state. No storage, network or model calls. |
| `qianmu-creative-social.css` | 是 | Scoped fictional forum/chat reading surfaces. All three families use the |
| `qianmu-creative-social.js` | 是 | Read-only fictional social panels. Reactions are bounded, session-local UI state: |
| `qianmu-ensemble-bindings.js` | 是 |  |
| `qianmu-ensemble-continuation.js` | 是 |  |
| `qianmu-ensemble-diagnostics.js` | 是 | Read-only, bounded projection of an already verified selection. Never use a |
| `qianmu-ensemble-editor.js` | 是 |  |
| `qianmu-ensemble-handoff.js` | 是 |  |
| `qianmu-ensemble-history.js` | 是 | Cross-floor descriptive style anchors, confined to the compiler's borrowed |
| `qianmu-ensemble-host.js` | 是 |  |
| `qianmu-ensemble-origin.js` | 是 | Descriptive style provenance, not an admission receipt or scene-continuity |
| `qianmu-ensemble-plan-storage.js` | 是 |  |
| `qianmu-ensemble-preparation.js` | 是 |  |
| `qianmu-ensemble-record.js` | 是 | Descriptive persisted data only. Loading a plan never imports a live execution session. |
| `qianmu-ensemble-recovery.js` | 是 |  |
| `qianmu-ensemble-route-view.js` | 是 |  |
| `qianmu-ensemble-scene-lock.js` | 是 | Request-local continuity constraints for the expression stage. The caller |
| `qianmu-ensemble-selection.js` | 是 | Pure, request-scoped style selection. This is not narrative planning, model |
| `qianmu-ensemble-storage.js` | 是 |  |
| `qianmu-ensemble-target-picker.js` | 是 |  |
| `qianmu-ensemble-ui.js` | 是 |  |
| `qianmu-ensemble-view.js` | 是 |  |
| `qianmu-recipe-archive-client.js` | 是 |  |
| `qianmu-recipe-archive-contract.js` | 是 | Lossless JSON recipe transport. This is not proof that a model/workflow can still run. |
| `qianmu-recipe-batch-contract.js` | 是 | Selector-only batches. References prove saved recipe copies, not permission to |
| `qianmu-recipe-restore-client.js` | 是 |  |
| `qianmu-recipe-restore-contract.js` | 是 |  |
| `qianmu-recipe-storage.js` | 是 |  |

## 语音（TTS）（1）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-tts-favorites-sync.js` | 是 | 配音收藏（用户主动留存的音频）跟随 ST 账户走。 |

## 外观、主题、字体与图标（22）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-appearance-actions.js` | 是 |  |
| `qianmu-appearance-portals.js` | 是 |  |
| `qianmu-appearance-runtime.js` | 是 |  |
| `qianmu-appearance-session.js` | 是 |  |
| `qianmu-appearance-settings.js` | 是 | Additive preferences: settings.theme remains the user's last classic choice. |
| `qianmu-font-account-sync.js` | 是 |  |
| `qianmu-font-builtins.js` | 是 | Reserved registry for fonts shipped by a future Qianmu release.  Built-ins |
| `qianmu-font-faces-sidecar.js` | 是 | Where the heavy part of the font catalogue lives, so that it is not rewritten with every ST settings save. |
| `qianmu-font-library-state.js` | 是 |  |
| `qianmu-font-library-view.js` | 是 |  |
| `qianmu-font-library.css` | 是 | Layout only: window, header, button and card materials share the main panel. |
| `qianmu-font-library.js` | 是 |  |
| `qianmu-font-local-store.js` | 是 | Local font bytes stay in this browser/account. The background account-sync |
| `qianmu-font-package.js` | 是 | Font ZIP v2: metadata is validated before writes; local originals are read one at a time. |
| `qianmu-font-runtime.js` | 是 | FontFace, not an external stylesheet, is the only path by which catalog CSS |
| `qianmu-font-sources.js` | 是 | Only validated font faces reach the runtime. Short original inputs remain inert edit metadata. |
| `qianmu-icon-renderer.js` | 是 | Icons by Iconsax - https://iconsax.io (Free License); familiar action subset Lucide 1.39.0 (ISC/MIT). See THIRD_PARTY_NOTICES.md. |
| `qianmu-style-recipe.js` | 是 |  |
| `qianmu-theme-menu.js` | 是 |  |
| `qianmu-theme-palette.js` | 是 | Pure, opaque sRGB palette tokens for the optional Qianmu theme studies. |
| `qianmu-theme-skins.css` | 是 | Optional skins over the real renderers. Load after style.css. |
| `qianmu-theme-surfaces.js` | 是 |  |

## 模型、配置与账户（35）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-account-file-cleanup.js` | 是 | 账户文件旧版本的盘点与清理（S5）的浏览器端。只访问本站固定的配套后端路由；后端没装或版本旧时返回 null，界面上就不出现这一项。 |
| `qianmu-account-identity.js` | 是 | Account identity is shared by ordinary tools as well as image generation. |
| `qianmu-account-local-store.js` | 是 | Shared lazy IndexedDB account-document transactions. Callers own schema, namespace and database. |
| `qianmu-account-mirror.js` | 是 | Mirrors a set of records kept in this browser to ST account files, so they follow the ST account to other |
| `qianmu-api-quick.css` | 是 | 千幕 API 快切。入口、快选、面板一套固定的简洁样式，颜色全取 ST 当前主题（--SmartTheme*），不跟千幕主题；单色，强调色即正文色。 |
| `qianmu-api-quick.js` | 是 | 千幕 API 快切：入口放在 ST「API 连接」面板的「发送测试消息」旁（千幕图标＋小字），前面一个折叠小箭头展开快速切换； |
| `qianmu-config-apply.js` | 是 | Synchronous configuration handoff only; independent originals are never read/deleted. |
| `qianmu-config-connections.js` | 是 | Configuration-package policy only. Never scan/rewrite user prose, prompt text or media. |
| `qianmu-config-export.js` | 是 |  |
| `qianmu-config-undo-action.js` | 是 |  |
| `qianmu-config-undo.js` | 是 |  |
| `qianmu-llm-output.js` | 是 | 千幕 · 对话模型输出能力协商。只生成请求选项，不发起网络请求。 |
| `qianmu-mapping-import-contract.js` | 是 |  |
| `qianmu-mapping-import.js` | 是 |  |
| `qianmu-mapping-journal-native.js` | 是 |  |
| `qianmu-mapping-native-contract.js` | 是 |  |
| `qianmu-memory-context.js` | 是 | Read-only interoperability with gaga-dog-summary schema 6/7. |
| `qianmu-model-compat.js` | 是 | 千幕 · 模型接口兼容层：地址、鉴权、ST 代理请求体、错误文字与模型目录的唯一标准。 |
| `qianmu-model-external.js` | 是 |  |
| `qianmu-model-host.js` | 是 |  |
| `qianmu-model-picker.js` | 是 |  |
| `qianmu-model-response.js` | 是 | Request-local response decoding. Never subscribes to host generation events. |
| `qianmu-openai-image-compat.js` | 是 | 千幕 · 自定义（兼容 OpenAI）生图能力档。 |
| `qianmu-portable-connection.js` | 是 |  |
| `qianmu-st-account-storage.js` | 是 |  |
| `qianmu-st-context-sources.js` | 是 |  |
| `qianmu-st-menu-entry.js` | 是 |  |
| `qianmu-st-model-proxy.js` | 是 | 千幕 · 经 ST 后端 custom 渠道调用外部 OpenAI 兼容接口（伴读总结／对话／小助手／识图、台词提取、千幕主 API 目录与测试）。 |
| `qianmu-storage-backup-view.js` | 是 |  |
| `qianmu-storage-card.js` | 是 | 数据管理卡：占用总览（按类别分色块）＋「备份：导出／导入」＋「清理：扫描并清理／按聊天清理」。 |
| `qianmu-storage-cleanup-session.js` | 是 | One local cleanup at a time. Invalidating a session stops future work, not |
| `qianmu-storage-gallery-check.js` | 是 |  |
| `qianmu-storage-library-transfer.js` | 是 | 数据管理卡里「资料库」各行的整库导出／恢复。 |
| `qianmu-storage-transfer.js` | 是 | 数据管理的统一导出／导入。 |
| `qianmu-yimu-companion.js` | 是 | Optional, explicit companion sharing. This bridge never owns or migrates a reader archive. |

## 提示词、美术方向与剧场（14）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-art-directions.js` | 是 | Program-owned visual defaults, not scene facts or an extra model request. |
| `qianmu-artist-prompt-layer.js` | 是 | Frozen syntax boundaries, not ownership of matching words elsewhere in a scene. |
| `qianmu-artist-prompt-review.js` | 是 |  |
| `qianmu-classic-palettes.js` | 是 | Existing classic descriptors and hive fills, shared without changing their values. |
| `qianmu-composition-schemes-view.js` | 是 |  |
| `qianmu-composition-schemes.js` | 是 | Named still-frame policies. Bindings carry their own policy so a standalone |
| `qianmu-film-editor-save.js` | 是 | One immutable, explicitly requested film save. Validation performs no writes. |
| `qianmu-plan-archive-write.js` | 是 | Immutable plan and recipe archive variants. Hashing finishes before the IndexedDB transaction. |
| `qianmu-production-packet.js` | 是 | 千幕·共享片场制片包。纯数据适配器：不读写 DOM、设置、聊天元数据或媒体二进制。 |
| `qianmu-prompt-card.js` | 是 | 幕后「提示词」卡：千幕各版块的提示词在前端可见、可改（用户 2026-11-26 定，形式照忆幕的总结提示词）。 |
| `qianmu-prompt-formats.js` | 是 |  |
| `qianmu-still-frame-instructions.js` | 是 |  |
| `qianmu-tag-complete.js` | 是 |  |
| `qianmu-tags.js` | 是 | Local writing aids. These functions never choose a generation target or invoke a model. |

## 基础设施（存储、日志、迁移、加载）（22）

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
| `qianmu-mutation-journal-body.js` | 是 |  |
| `qianmu-mutation-journal-native.js` | 是 |  |
| `qianmu-native-review-contract.js` | 是 |  |
| `qianmu-original-image-zip.js` | 是 | Plain ZIP, stored entries only: PKWARE APPNOTE 4.3.7/4.3.12/4.3.16. |
| `qianmu-release-version.js` | 是 | Read-only metadata for the exact official branch ST has already checked. |
| `qianmu-resource-journal-contract.js` | 是 |  |
| `qianmu-resource-journal-native.js` | 是 |  |
| `qianmu-service-capabilities.js` | 是 |  |
| `qianmu-service-recovery-action.js` | 是 | Receipt of existing NAI service results only. No generation or task replay. |
| `qianmu-verified-progress-watch.js` | 是 | Only validated, live-scope progress may renew the idle deadline. A separate |

## 其他模块（16）

| 文件 | 发行 | 首行说明 |
| --- | --- | --- |
| `qianmu-browser-credentials.js` | 是 | API keys that must stay readable in the browser. |
| `qianmu-default-settings.js` | 是 | 千幕设置的出厂默认值与创作提示词默认值；index.js 读设置、补默认、导入配置时都用这一份。 |
| `qianmu-excerpt-backup.js` | 是 | 书摘成图稿的备份：当前账户的成图稿、插图与背景原图，加上设置里的方案与自建模板（它们引用同一批图）。 |
| `qianmu-excerpt-studio.css` | 是 | 书摘成图 · 排版台。颜色跟随千幕当前主题；页面本身的样式在影子根里，与这里无关。 |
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
| `qianmu-usage-tracker.js` | 是 | 使用时长：按现实时间统计「在酒馆里真正在用」的时间，与故事内容无关。 |
| `qianmu-usage-view.js` | 是 | 「微醺记录」面板：现实里在酒馆待了多久。上面一张热力格（一列一周，越深待得越久），紧跟着最近聊过的那位（点进去是常客名单）， |
