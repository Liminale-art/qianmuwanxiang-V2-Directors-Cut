// A standalone ST surface. All story/model/user text is rendered as text, never HTML.
import { stageGroups, planStageRange } from './layers.mjs';
import { createStoryView } from './story-view.mjs';
import { mountCompanionView } from './companion-view.mjs';
import { createBackupView } from './backup-view.mjs';
import { manualRangeDefault, planManualRange, summaryCoverage, manualBatchFloors, MANUAL_BATCH_FLOORS, MANUAL_BATCH_LIMIT } from './core.mjs';
import { mountTheme } from './theme.mjs';
import { createYimuIcon } from './icons.mjs';
import { mountApiView } from './api-view.mjs';
import { FRONTEND_VERSION, DEFAULTS, effectiveSettings, validateSettings, canUndoText, shownFloor, floorField, floorValue, recallCooldownOf } from './contract.mjs';
import { orderedEntries as timelineEntries, memoryTitle, MEMORY_TITLE_LIMIT } from './timeline.mjs';
import { mountYimuNavigation } from './nav.mjs';
import { mountYimuVersionBadge } from './release-version.mjs';
import { mountPromptView } from './prompt-view.mjs';
import { mountContextRulesView } from './context-view.mjs';
import { renderSceneLabels, editableMemoryText, editedMemoryValue } from './scene-view.mjs';
import { mountRetrievalView } from './retrieval-view.mjs';
import { mountManageView } from './manage-view.mjs';
import { mountHeartView, heartEmpty } from './heart-view.mjs';
import { mountVariableView } from './variable-view.mjs';
import { mountDayView } from './day-view.mjs';
import { mountLetterView } from './letter-view.mjs';
import { mountRecollectView } from './recollect-view.mjs';
import { memoryWarmth, FADING, SUNKEN } from './decay.mjs';
import { GROWTH_DEFAULT, GROWTH_MAX, protectedTrace, validGrowthLimit } from './growth-contract.mjs';
import { sourceRanges } from './budget.mjs';

const SETTINGS = [
    ['budget', '记忆注入上限', 'number', 0],
    ['maxSlices', '每次最多注入切片', 'number', 0],
    ['recallCooldownEnabled', '召回冷却', 'checkbox'],
    ['recallCooldown', '召回冷却间隔层', 'number', 0],
    ['recent', '正文保留层数', 'number', 0],
    ['trigger', '自动总结触发', 'number', 0],
    ['triggerFloors', '自动总结触发楼层数', 'number', 0],
    ['summarySlices', '每次总结最多切片', 'number', 0],
    ['sliceChars', '每条切片字数上限', 'number', 0],
    ['stageAuto', '自动阶段总结', 'checkbox'],
    ['stageBasis', '阶段整理方式', 'select'],
    ['stageThreshold', '阶段总结触发', 'number', 0],
    ['stageRecent', '保留最近记忆切片', 'number', 0],
    ['stageChars', '每条阶段总结字数上限', 'number', 0],
    ['diary', '心间存照', 'checkbox'],
    ['diaryChars', '存照字数上限', 'number', 10],
    ['diaryInject', '存照随记忆带入', 'checkbox'],
    ['chronicle', '关系年表', 'checkbox'],
    ['chronicleChars', '年表字数上限', 'number', 20],
    ['thoughts', '心迹', 'checkbox'],
    ['thoughtChars', '心迹字数上限', 'number', 20],
    ['thoughtCooldown', '心迹与存照间隔层数', 'number', 1],
    ['thoughtInject', '心迹随记忆带入', 'checkbox'],
    ['variables', '变量记录', 'checkbox'],
    ['variableBy', '由谁记录', 'select'],
    ['recollect', '私忆存录', 'checkbox'],
    ['recollectFloors', '每几层存录一次', 'number', 0],
    ['recollectMax', '每次最多带入片段', 'number', 1],
    ['recollectKeep', '最多保留片段', 'number', 100],
    ['recollectCooldown', '带入后冷却层数', 'number', 0],
    ['letters', '来信', 'checkbox'],
    ['letterChars', '信件字数上限', 'number', 50],
    ['letterCatchup', '补写错过的现实来信（回溯天数）', 'number', 0],
    ['letterMemory', '写现实信时参考以往的现实来信', 'checkbox'],
    ['companionShareCustom', '允许伴读使用自定义切片', 'checkbox'],
];
// 私忆「每几层存录一次」留空（0）＝跟着自动总结一起存录。
const BLANK_ZERO = new Set(['budget', 'recollectFloors']);
// 「每次最多注入切片」0 表示不限，按普通数字显示。
const STAGE_BASES = [{ id: 'tokens', name: '记忆切片 token 数' }, { id: 'slices', name: '记忆切片份数' }];
// 变量记录由谁记：忆幕（回复落定后用忆幕的模型读这一层）或正文模型（回复末尾顺带写）。
const VARIABLE_WRITERS = [{ id: 'yimu', name: '忆幕' }, { id: 'main', name: '正文模型' }];
const SELECT_OPTIONS = { stageBasis: STAGE_BASES, variableBy: VARIABLE_WRITERS };
const STAGE_THRESHOLDS = { tokens: 20000, slices: 12 };
const sourceStart = entry => entry.source?.start ?? entry.source?.ranges?.[0]?.start ?? Infinity;
const memoryText = entry => entry.kind === 'excerpt' ? typeof entry.quoteText === 'string' ? entry.quoteText : '' : entry.text;
const INSTALL_GUIDE = 'https://github.com/Liminale-art/qianmuwanxiang-V2-Directors-Cut/blob/refactor/storyboard-modularization/yimu/README.md#安装与更新';

export function sourceLabel(entry) {
    const prefix = entry?.origin?.binding?.file ? `${entry.origin.binding.file} · ` : '';
    return prefix + localSourceLabel(entry);
}

function localSourceLabel(entry) {
    if (!entry?.source) return entry?.placement ? `自定义切片 · 第 ${shownFloor(entry.placement.fromFloor)} 层后` : '自定义切片';
    if (entry.kind === 'excerpt') return `回查补充 · 第 ${shownFloor(entry.source.start)} 层`;
    if (entry.kind === 'stage') {
        const ranges = [];
        for (const range of [...(entry.source.ranges || [])].sort((a, b) => a.start - b.start)) {
            const previous = ranges.at(-1);
            if (previous && range.start <= previous.end + 1) previous.end = Math.max(previous.end, range.end);
            else ranges.push({ start: range.start, end: range.end });
        }
        return `阶段摘要 · 第 ${ranges.map(range => range.start === range.end ? shownFloor(range.start) : `${shownFloor(range.start)}–${shownFloor(range.end)}`).join('、')} 层`;
    }
    return `第 ${shownFloor(entry.source.start)}–${shownFloor(entry.source.end)} 层`;
}

export function orderedEntries(entries = [], entryOrder = []) {
    return timelineEntries(entries, entryOrder).filter(entry => entry.status !== 'deleted');
}

export function groupMemoryEntries(entries = [], invalidSourceIds = [], entryOrder = []) {
    const records = orderedEntries(entries, entryOrder).map(entry => entry.status === 'active' && invalidSourceIds.includes(entry.id) ? { ...entry, status: 'invalid' } : entry);
    const byId = new Map(records.map(entry => [entry.id, entry])), assigned = new Set(), children = new Map();
    for (let i = 0; i < records.length; i++) {
        const stage = records[i];
        if (stage.kind !== 'stage' || stage.status !== 'active') continue;
        const parents = stage.source?.parents || [];
        const valid = parents.length > 0 && parents.every(parent => {
            const fine = byId.get(parent.id);
            return ['summary', 'manual'].includes(fine?.kind) && fine.revision === parent.revision && fine.status === 'active' && (fine.kind === 'manual' || !fine.edited) && !assigned.has(fine.id);
        });
        if (!valid) { records[i] = { ...stage, status: 'invalid' }; continue; }
        const nested = orderedEntries(parents.map(parent => byId.get(parent.id)), entryOrder);
        children.set(stage.id, nested);
        for (const fine of nested) assigned.add(fine.id);
    }
    return records.filter(entry => !assigned.has(entry.id)).map(entry => ({ entry, children: children.get(entry.id) || [] }));
}

export function shortcutStatus(state = {}) {
    const neutral = message => ({ tone: 'neutral', message });
    if (state.service?.status !== 'ok') return neutral(state.service?.status === 'mismatch' ? '服务有可用更新'
        : state.service?.status === 'error' ? '服务未连接' : '服务尚未就绪');
    const actionError = state.backup?.error || state.story?.error || state.companion?.error;
    if (actionError) return { tone: 'failed', message: `执行失败：${actionError}` };
    if (!state.snapshot || !state.document) return neutral('当前没有适用的单人聊天');
    if (state.loading) return neutral('正在读取记忆');
    if (state.sourceAvailable === false) return neutral('当前聊天来源尚未通过核对');
    if (state.error) return { tone: 'failed', message: `执行失败：${state.error}` };
    if (!state.document.enabled || state.paused) return neutral('此聊天未启用忆幕');
    if (state.document.movedTo) return neutral('此聊天记忆已迁移');
    if (state.snapshot.mainApi !== 'openai') return neutral('当前连接不适用原文替换');
    return { tone: 'ready', message: state.busy ? '正在处理' : '正常' };
}

export function createView({ onAction, getGrowthCard, getHeartState, connectionApi, letterApi = null, onReadLetter = () => false, journal = null, floors = () => null, document = globalThis.document, saveDelayMs = 300,
    onNotice = (message, tone = 'success') => (document.defaultView?.toastr || globalThis.toastr)?.[tone]?.(message) } = {}) {
    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const button = (label, action, className = '') => {
        const node = el('button', `ym-button ${className}`.trim(), label);
        node.type = 'button';
        node.setAttribute('aria-label', label);
        node.addEventListener('click', action);
        return node;
    };
    const iconButton = (label, icon, action, className = '') => {
        const node = button(label, action, `ym-icon-button ${className}`.trim());
        node.replaceChildren(createYimuIcon(icon, { document })); node.title = label;
        return node;
    };
    const field = (caption, input) => {
        const label = el('label', 'ym-field');
        label.append(el('span', '', caption), input);
        return label;
    };
    const textarea = (label, value = '') => {
        const node = el('textarea', 'ym-textarea');
        node.setAttribute('aria-label', label);
        node.value = value;
        node.rows = 5;
        return node;
    };
    const appendMemoryText = (container, entry, missingNotice = true) => {
        const text = memoryText(entry);
        if (entry.kind === 'excerpt' && !text.trim()) {
            if (missingNotice) container.append(el('p', 'ym-inline-warning', '原文来源暂不可用，此补充暂不使用。'));
            return;
        }
        if (entry.kind === 'excerpt' && typeof entry.quoteSpeaker === 'string' && entry.quoteSpeaker.trim()) {
            container.append(el('p', 'ym-muted ym-quote-speaker', entry.quoteSpeaker));
        }
        container.append(el('p', 'ym-memory-text', text));
    };

    let state = {}, opened = false, destroyed = false, returnFocus = null;
    let scopeKey = '', scopeGeneration = 0, localError = '', localErrorPage = '', noticePage = '', seenNotice = '';
    let settingsTimer = null, settingsSaving = false, settingsDraftRevision = null, settingsSaveFailed = false;
    let currentPage = 'overview', manualAfterId = null, openMenuId = null, draggingId = null, dragGeneration = 0;
    const pageScroll = new Map(), pageFocus = new Map(), pages = new Map(), navButtons = new Map();
    const pageTitles = { overview: '导览', memory: '记忆', state: '状态', retrieval: '检索', manage: '管理', settings: '设置', manual: '自定义切片' };
    const pageParents = { manual: 'memory' };
    const edits = new Map(), cards = new Map(), groups = new Map(), settingDraft = new Map();
    const pendingButtons = new Set();
    // Keep the main surface in a body-level grid layer, matching Qianmu's
    // modal geometry while leaving notes and ST toasts above it by z-index.
    const backdrop = el('div', 'ym-dialog-backdrop');
    backdrop.id = 'yimu-overlay';
    backdrop.setAttribute('aria-hidden', 'true');
    const dialog = el('div', 'ym-dialog');
    dialog.id = 'yimu-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-label', '忆幕');
    const shell = el('section', 'ym-shell');
    const header = el('header', 'ym-header');
    const heading = el('div', 'ym-heading');
    const pageTitle = el('h2', '', '忆幕');
    heading.append(el('span', 'ym-logo'), pageTitle);
    const versionBadge = mountYimuVersionBadge(heading, { document, version: FRONTEND_VERSION,
        onNotice: message => { localError = ''; state.status = message; noticePage = currentPage; seenNotice = message; updateStatus(); },
    });
    const backButton = iconButton('返回', 'back', () => navigate(pageParents[currentPage] || 'overview'), 'ym-back ym-small');
    backButton.hidden = true;
    const closeButton = iconButton('关闭忆幕', 'close', () => close(), 'ym-close');
    // 心迹与观察日记的入口：面板右上角、关闭按钮前的一支羽毛笔。点开就是全屏的独立页面（自带两套主题，不跟随忆幕的主题）。
    const heart = mountHeartView({ document, getFloors: floors, getGrowthCard, getState: getHeartState || (() => state),
        onAction: (type, payload) => type === 'heartGrowth' ? onAction(type, payload) : dispatch(type, payload), onNotice });
    const heartEntry = iconButton('心迹与心间存照', 'loveletter', () => heart.enter(), 'ym-heart-entry');
    const headerActions = el('div', 'ym-actions ym-header-actions');
    const letterEntry = iconButton('来信', 'mail', () => showLetters(), 'ym-letter-entry'); letterEntry.hidden = true;
    headerActions.append(backButton, letterEntry, heartEntry, closeButton);
    header.append(heading, headerActions);
    const nav = el('nav', 'ym-nav-shell'); nav.setAttribute('aria-label', '忆幕页面');
    const navigation = mountYimuNavigation(nav, { document, tabs: ['overview', 'memory', 'state', 'retrieval', 'manage', 'settings'].map(name => [name, pageTitles[name]]), onNavigate: navigate });
    for (const [name, item] of navigation.buttons) navButtons.set(name, item);
    const scroller = el('div', 'ym-scroll');
    const serviceStatus = el('section', 'ym-card ym-service-card');
    serviceStatus.setAttribute('aria-label', '忆幕服务状态'); serviceStatus.setAttribute('aria-live', 'polite');
    const serviceHeading = el('div', 'ym-service-heading'), serviceBadge = el('span', 'ym-service-badge');
    serviceHeading.append(el('h3', '', '后端服务支持'), serviceBadge);
    serviceStatus.append(serviceHeading);
    const status = el('p', 'ym-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const main = el('div', 'ym-content');
    const interfaceCard = el('section', 'ym-card ym-interface-settings');
    const shortcutToggle = el('input', 'ym-switch'); shortcutToggle.type = 'checkbox';
    shortcutToggle.setAttribute('aria-label', '显示输入栏快捷入口');
    const shortcutLabel = el('label', 'ym-switch-row');
    shortcutLabel.append(el('span', 'ym-setting-title', '显示输入栏快捷入口'), shortcutToggle); interfaceCard.append(shortcutLabel);
    shortcutToggle.addEventListener('change', async () => {
        if (!await dispatch('uiSettings', { showShortcut: shortcutToggle.checked }, shortcutToggle)) {
            shortcutToggle.checked = state.ui?.showShortcut === true;
        }
    });
    const backup = createBackupView({ document, pageMode: true, compact: true, onNotice, onAction: (type, payload) => onAction?.(type, payload) });
    const retrieval = mountRetrievalView({ document, vectorApi: connectionApi, onNotice,
        onVectorAction: (type, payload) => onAction?.(type, payload),
        onToggleVector: enabled => dispatch('settings', { global: false, values: { vectorEnabled: enabled }, expectedRevision: state.document?.configRevision ?? 0 }),
        onToggleRerank: enabled => dispatch('settings', { global: false, values: { rerankEnabled: enabled }, expectedRevision: state.document?.configRevision ?? 0 }) });
    const unsubscribeRetrieval = connectionApi?.subscribe?.(() => retrieval.render(state)) || (() => {});
    for (const name of Object.keys(pageTitles)) {
        const page = el('section', 'ym-page'); page.dataset.page = name; page.id = `ym-page-${name}`;
        page.hidden = name !== currentPage;
        if (navButtons.has(name)) { page.setAttribute('role', 'tabpanel'); page.setAttribute('aria-labelledby', `ym-tab-${name}`); }
        else page.setAttribute('aria-label', pageTitles[name]);
        pages.set(name, page); main.append(page);
    }
    scroller.append(status, main);
    // 询问层：盖在面板上，答完才收起。旧的未总结楼层很多时，自动总结先问要不要从首层开始。
    const backlogLayer = el('div', 'ym-ask'); backlogLayer.hidden = true;
    const backlogCard = el('div', 'ym-card ym-ask-card'); backlogCard.setAttribute('role', 'alertdialog'); backlogCard.setAttribute('aria-label', '是否从首层总结');
    const backlogYes = button('是', () => dispatch('backlogChoice', { fromStart: true }, backlogYes), 'ym-primary ym-small');
    const backlogNo = button('否', () => dispatch('backlogChoice', { fromStart: false }, backlogNo), 'ym-small');
    const backlogButtons = el('div', 'ym-ask-actions'); backlogButtons.append(backlogYes, backlogNo);
    backlogCard.append(el('p', 'ym-ask-title', '当前未总结楼层超出80层，是否从首层总结？'), el('p', 'ym-muted ym-ask-note', '选否则从开启的当前层开始计算'), backlogButtons);
    backlogLayer.append(backlogCard);
    shell.append(header, nav, scroller, backlogLayer);
    dialog.append(shell);
    // Center through the same body-level grid layer as Qianmu's main panel.
    // Keeping the dialog inside it avoids browser-specific dialog placement.
    backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
    backdrop.append(dialog);
    document.body.append(backdrop);
    const theme = mountTheme(dialog, { document });

    const context = el('div', 'ym-context');
    const chatName = el('span', 'ym-chat-name');
    const installGuide = el('a', 'ym-install-link ym-small'); installGuide.append(createYimuIcon('help', { document })); installGuide.title = '安装说明';
    installGuide.setAttribute('href', INSTALL_GUIDE); installGuide.setAttribute('target', '_blank');
    installGuide.setAttribute('rel', 'noopener noreferrer'); installGuide.setAttribute('aria-label', '忆幕安装说明');
    serviceStatus.append(installGuide);
    context.append(chatName);
    const overview = el('section', 'ym-card ym-overview ym-hero');
    const overviewFile = el('p', 'ym-muted ym-overview-file');
    const heroTop = el('div', 'ym-hero-top'), heroText = el('div', 'ym-hero-text');
    const avatar = el('img', 'ym-avatar'); avatar.alt = ''; avatar.hidden = true;
    avatar.addEventListener('error', () => { avatar.hidden = true; });
    const stats = el('div', 'ym-stats'), statValues = [], statCards = [];
    for (const label of ['记忆切片', '已整理层', '未整理层']) {
        const stat = el('div', 'ym-card ym-stat'), value = el('b', '', '0');
        stat.append(value, el('span', '', label)); statValues.push(value); statCards.push(stat); stats.append(stat);
    }
    chatName.className += ' ym-overview-name';
    heroText.append(context, overviewFile); heroTop.append(heroText, avatar);
    const enableCard = el('section', 'ym-card ym-hero-switches');
    const enabled = el('input', 'ym-switch');
    enabled.type = 'checkbox';
    enabled.setAttribute('aria-label', '启用忆幕');
    const enableLabel = el('label', 'ym-switch-row');
    enableLabel.append(el('span', '', '启用忆幕'), enabled);
    const automatic = el('input', 'ym-switch'); automatic.type = 'checkbox';
    automatic.setAttribute('aria-label', '自动总结');
    const automaticLabel = el('label', 'ym-switch-row'); automaticLabel.append(el('span', '', '自动总结'), automatic);
    enableCard.append(enableLabel, automaticLabel);
    // 自动总结从第一层算起，不从开启那一层算起（用户 2026-11-21）。旧楼超出 80 层时由运行时先问一次（见下面的询问层）。
    const freshScope = () => {
        if (state.document?.initialRange) return undefined;
        const total = state.snapshot?.messages?.length || 0;
        return { start: 1, end: total, total };
    };
    enabled.addEventListener('change', () => dispatch('enable', { enabled: enabled.checked, ...(enabled.checked && freshScope() ? { range: freshScope() } : {}) }, enabled));
    automatic.addEventListener('change', () => dispatch('autoSummary', { value: automatic.checked, ...(automatic.checked && freshScope() ? { initialRange: freshScope() } : {}) }, automatic));
    const summarizeRangeForm = el('form', 'ym-manual-range');
    // 不用浏览器自带的表单校验：它在这个面板里拦下提交时不显示任何提示（例如楼层上限还停在聊天变长之前），
    // 用户只看到点了没反应。范围是否有效由下面的提交处理自己判断并给出原因。
    summarizeRangeForm.noValidate = true;
    const summarizeStart = el('input', 'ym-range-input'), summarizeEnd = el('input', 'ym-range-input');
    for (const input of [summarizeStart, summarizeEnd]) { input.type = 'number'; input.min = '0'; input.step = '1'; input.required = true; }
    // 未总结区间只作为灰字占位，不写进输入框：打开面板时看一眼范围，真要总结自己填。
    summarizeStart.placeholder = summarizeEnd.placeholder = '待填';
    summarizeStart.setAttribute('aria-label', '手动总结开始楼层'); summarizeEnd.setAttribute('aria-label', '手动总结结束楼层');
    // 开始与暂停是同一个位置上的文字按钮，并在「每批 N 层」那一组的末尾（图标按钮在这里显得突兀，用户 11-19 改回文字）。
    const summarizeSubmit = button('开始', () => summarizeRangeForm.requestSubmit(), 'ym-primary ym-small ym-manual-run');
    summarizeSubmit.setAttribute('aria-label', '开始总结');
    // Pausing lets the running batch finish and save, then stops before the next one.
    const summarizePause = button('暂停', () => dispatch('pauseManual', {}, summarizePause), 'ym-small ym-manual-run');
    summarizePause.hidden = true;
    // Layout: title with live progress, then the floor range and floors per batch as two
    // matching groups, then one full-width action (Start, or Pause while running).
    const manualHead = el('div', 'ym-manual-head');
    const manualLabel = el('span', 'ym-manual-label');
    manualLabel.append(el('strong', '', '手动总结'));
    const rangeGroup = el('div', 'ym-manual-group ym-manual-floors');
    rangeGroup.append(el('span', '', '楼层'), summarizeStart, el('span', 'ym-range-separator', '—'), summarizeEnd);
    // Floors per batch belong to the manual card only; automatic settings never shape it.
    const batchInput = el('input', 'ym-range-input');
    batchInput.type = 'number'; batchInput.min = '1'; batchInput.max = String(MANUAL_BATCH_LIMIT); batchInput.step = '1'; batchInput.required = true;
    batchInput.setAttribute('aria-label', '手动总结每批层数'); batchInput.value = String(MANUAL_BATCH_FLOORS);
    const batchGroup = el('div', 'ym-manual-group ym-manual-batch');
    batchGroup.append(el('span', '', '每批'), batchInput, el('span', '', '层'), summarizeSubmit, summarizePause);
    const batchProgress = el('span', 'ym-muted ym-manual-progress'); batchProgress.setAttribute('role', 'status');
    manualHead.append(manualLabel, batchProgress);
    const manualFields = el('div', 'ym-manual-fields');
    manualFields.append(rangeGroup, batchGroup);
    const savedBatchFloors = () => manualBatchFloors(state.ui?.manualBatchFloors);
    const typedBatchFloors = () => /^\d+$/.test(batchInput.value.trim()) ? manualBatchFloors(Number(batchInput.value)) === Number(batchInput.value) ? Number(batchInput.value) : null : null;
    batchInput.addEventListener('change', async () => {
        const value = typedBatchFloors();
        if (value === null) { batchInput.value = String(savedBatchFloors()); localError = `每批层数请填 1–${MANUAL_BATCH_LIMIT} 的整数。`; localErrorPage = currentPage; updateStatus(); return; }
        if (value === savedBatchFloors()) return;
        if (!await dispatch('uiSettings', { manualBatchFloors: value }, batchInput)) batchInput.value = String(savedBatchFloors());
    });
    const summarizeNotice = el('p', 'ym-muted'); summarizeNotice.hidden = true; summarizeNotice.setAttribute('role', 'status');
    summarizeRangeForm.append(manualHead, manualFields, summarizeNotice);
    summarizeRangeForm.addEventListener('submit', async event => {
        event.preventDefault();
        const range = { start: floorValue(summarizeStart.value), end: floorValue(summarizeEnd.value) };
        const batchFloors = typedBatchFloors();
        if (batchFloors === null) { localError = `每批层数请填 1–${MANUAL_BATCH_LIMIT} 的整数。`; localErrorPage = currentPage; updateStatus(); return; }
        // 楼层从 0 开始显示：共 N 层时可填 0 到 N−1。填错时直接说可填的范围。
        const total = state.snapshot?.messages?.length || 0;
        if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 1 || range.end < range.start || range.end > total) {
            localError = total ? `楼层请填 ${shownFloor(1)}–${shownFloor(total)} 之间，开始不大于结束。` : '当前聊天还没有可总结的楼层。'; localErrorPage = currentPage; updateStatus(); return;
        }
        try {
            const plan = planManualRange(state.document, state.snapshot?.messages || [], rangePreviewSettings(), range, { batchFloors });
            if (plan.range.start !== range.start || plan.range.end !== range.end) {
                summarizeStart.value = floorField(plan.range.start); summarizeEnd.value = floorField(plan.range.end);
                summarizeNotice.textContent = `已有切片覆盖 ${shownFloor(plan.range.start)}–${shownFloor(plan.range.end)} 层，已调整范围，请确认后开始。`;
                summarizeNotice.hidden = false; return;
            }
            summarizeNotice.hidden = true;
            // 提交后什么都不改写：用户填的楼层数就停在那里，直到下一次重新打开面板。
            await dispatch('summarizeRange', { range, expectedRange: plan.range, batchFloors }, summarizeSubmit);
        } catch (error) { localError = error.message; localErrorPage = currentPage; updateStatus(); }
    });
    for (const input of [summarizeStart, summarizeEnd]) input.addEventListener('input', () => { summarizeNotice.hidden = true; });
    // 未总结区间只写成灰字占位，从不写进输入框。
    // 用户填了什么就一直留着：提交之后也不改回未总结范围的数字；只有重新打开面板或换聊天时才重算占位。
    let pendingRange = null, pendingRangeKey = null;
    function syncManualDefault({ force = false } = {}) {
        const messages = state.snapshot?.messages || [];
        const key = `${scopeKey}|${messages.length}|${(state.document?.entries || []).length}`;
        if (!force && key === pendingRangeKey) return;
        pendingRangeKey = key;
        const suggested = manualRangeDefault(state.document, messages, state.invalidSourceIds || []);
        pendingRange = suggested && !suggested.complete ? suggested : null;
        // 两个框各显示自己那一头的楼层号：「楼层 26 — 32」，而不是两边都写整段范围。
        summarizeStart.placeholder = pendingRange ? String(shownFloor(pendingRange.start)) : '待填';
        summarizeEnd.placeholder = pendingRange ? String(shownFloor(pendingRange.end)) : '待填';
        // 聊天被删层后填的值可能超出当前楼层：清空，让位给新的灰字范围。正在输入的框不动。
        const total = messages.length;
        const stale = input => input !== document.activeElement
            && input.value !== '' && (floorValue(input.value) > Math.max(total, 1) || input === summarizeEnd && floorValue(input.value) > total);
        if (stale(summarizeStart) || stale(summarizeEnd)) summarizeStart.value = summarizeEnd.value = '';
    }
    overview.append(heroTop);
    const manualSummaryCard = el('section', 'ym-card ym-manual-summary'); manualSummaryCard.append(summarizeRangeForm);

    const settings = el('section', 'ym-settings');
    const settingsForm = el('form', 'ym-settings-form'), controls = new Map();
    const settingGroups = new Map(), titleSwitches = new Map();
    for (const [name, title, keys] of [
        ['budget', '记忆注入上限', ['budget', 'maxSlices', 'recallCooldownEnabled', 'recallCooldown']],
        ['basic', '切片总结', ['recent', 'trigger', 'triggerFloors', 'summarySlices', 'sliceChars']],
        ['stage', '阶段总结', ['stageAuto', 'stageBasis', 'stageThreshold', 'stageRecent', 'stageChars']],
        ['heart', '心迹脉络', ['diary', 'diaryChars', 'diaryInject', 'chronicle', 'chronicleChars', 'thoughts', 'thoughtChars', 'thoughtCooldown', 'thoughtInject']],
        ['variables', '变量记录', ['variables', 'variableBy']],
        ['recollect', '私忆存录', ['recollect', 'recollectFloors', 'recollectMax', 'recollectKeep', 'recollectCooldown']],
        ['letters', '来信', ['letters', 'letterChars', 'letterCatchup', 'letterMemory']],
        ['extra', '附加功能', ['companionShareCustom']],
    ]) {
        const group = el('section', `ym-card ym-settings-group${name === 'budget' ? ' ym-budget-group' : ''}${name === 'extra' ? ' ym-extra-settings' : ''}`);
        const heading = el('h3', 'ym-setting-title', title);
        group.append(heading);
        if (name === 'recollect' || name === 'letters') titleSwitches.set(name, heading);
        const body = el('div', 'ym-settings-form'); group.append(body);
        settingsForm.append(group); for (const key of keys) settingGroups.set(key, body);
    }
    for (const [key, label, type, min] of SETTINGS) {
        const input = type === 'textarea' ? textarea(label) : el(type === 'select' ? 'select' : 'input');
        input.setAttribute('aria-label', label);
        if (type !== 'textarea' && type !== 'select') input.type = type;
        if (type === 'checkbox') input.className = 'ym-switch';
        if (min !== undefined) { input.min = String(min); input.step = '1'; }
        if (type === 'number') input.placeholder = key === 'budget' ? '留空自动' : key === 'recollectFloors' ? '跟随总结' : String(DEFAULTS[key] ?? '');
        const readInput = event => {
            if (settingsDraftRevision === null || settingsSaveFailed) settingsDraftRevision = state.document?.configRevision ?? 0;
            settingsSaveFailed = false;
            const value = type === 'checkbox' ? input.checked : type === 'number' ? input.value.trim() === '' ? null : Number(input.value) : input.value;
            const oldBasis = settingValue('stageBasis') || 'tokens';
            if (key === 'stageBasis' && value !== oldBasis) settingDraft.set('stageThreshold', STAGE_THRESHOLDS[value]);
            settingDraft.set(key, value);
            localError = ''; updateStatus();
            if (key === 'stageBasis') updateSettings();
            if (key === 'recallCooldownEnabled') updateControls();
            clearTimeout(settingsTimer);
            if (event.type === 'change' || type === 'select' || type === 'checkbox') void saveChangedSettings();
            else settingsTimer = setTimeout(() => { settingsTimer = null; void saveChangedSettings(); }, saveDelayMs);
        };
        input.addEventListener('input', readInput);
        input.addEventListener('change', readInput);
        input.addEventListener('blur', () => { clearTimeout(settingsTimer); void saveChangedSettings(); });
        if (titleSwitches.has(key)) {
            const heading = titleSwitches.get(key);
            const toggle = el('label', 'ym-switch-row');
            const text = el('span', '', label);
            toggle.append(text, input); heading.replaceChildren(toggle);
            controls.set(key, { input, type, min, label: text });
            continue;
        }
        const row = el('div', `ym-setting-row${type === 'checkbox' ? ' ym-setting-boolean' : type === 'number' ? ' ym-setting-numeric' : type === 'select' ? ' ym-setting-select' : ''}${key === 'chronicle' || key === 'thoughts' ? ' ym-setting-divide' : ''}`);
        const labelNode = field(label, input);
        // 卡片标题已是「记忆注入上限」，行内标题写明这一项是什么：与切片总结卡同样左标题、右输入框。
        if (key === 'budget') labelNode.children[0].textContent = '最大注入Token值';
        row.append(labelNode);
        // 心迹脉络卡里三块各管各的：观察日记、关系年表、心迹之间用一道线隔开（见上面的类名）。
        // 设置页不带说明小字（用户 2026-11-26：前端保持精简，作用写进说明书）。
        settingGroups.get(key).append(row);
        controls.set(key, { input, type, min, label: labelNode.children[0] });
    }
    // Recording requires a deliberate choice for this story. It must not be
    // lifted into the account defaults along with the other summary settings.
    const growth = el('input', 'ym-switch');
    growth.type = 'checkbox';
    const growthLabel = '年轮 · 记录本聊天的人物对比';
    growth.setAttribute('aria-label', growthLabel);
    const growthRow = el('div', 'ym-setting-row ym-setting-boolean ym-setting-divide');
    growthRow.append(field(growthLabel, growth));
    settingGroups.get('thoughtInject').append(growthRow);
    growth.addEventListener('change', () => dispatch('growth', { value: growth.checked, errorPage: 'settings' }, growth));
    const growthLimit = el('input'), growthInject = el('input', 'ym-switch');
    growthLimit.type = 'number';
    growthLimit.min = '1'; growthLimit.max = String(GROWTH_MAX); growthLimit.step = '1';
    growthLimit.placeholder = String(GROWTH_DEFAULT);
    growthInject.type = 'checkbox';
    for (const [control, label, kind] of [[growthLimit, '自我痕迹上限', 'numeric'], [growthInject, '年轮随记忆带入正文', 'boolean']]) {
        const row = el('div', 'ym-setting-row ym-setting-' + kind);
        control.setAttribute('aria-label', label);
        row.append(field(label, control));
        settingGroups.get('thoughtInject').append(row);
    }
    growthInject.addEventListener('change', () => dispatch('growthInject', { value: growthInject.checked, errorPage: 'settings' }, growthInject));
    let limitEdit = null;
    growthLimit.addEventListener('input', () => { limitEdit ??= state.document?.configRevision ?? 0; });
    growthLimit.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); growthLimit.blur(); }
    });
    growthLimit.addEventListener('change', () => {
        const doc = state.document;
        const expectedRevision = limitEdit ?? doc?.configRevision ?? 0;
        limitEdit = null;
        if (!doc || growthLimit.disabled) return updateControls();
        const value = growthLimit.value.trim() === '' ? GROWTH_DEFAULT : Number(growthLimit.value);
        if (growthLimit.validity?.badInput || !validGrowthLimit(value)) {
            localError = `自我痕迹上限请填 1 到 ${GROWTH_MAX} 的整数`; localErrorPage = 'settings';
            updateStatus(); updateControls(); return;
        }
        localError = ''; updateStatus();
        if (value === (doc.growthLimit ?? GROWTH_DEFAULT)) return updateControls();
        const count = doc.heart?.selfTraces?.length ?? 0;
        const payload = { value, expectedRevision, errorPage: 'settings' };
        if (count > value) {
            const keep = doc.heart.selfTraces.filter(protectedTrace).length;
            if (keep > value) {
                localError = `有 ${keep} 条手写、手改或已否决的记录，上限至少要留 ${keep} 条。`;
                localErrorPage = 'settings'; updateStatus(); return updateControls();
            }
            if (!document.defaultView?.confirm?.(`保留 ${value} 条自我痕迹？手写、手改和已否决的记录会保留，较早的 ${count - value} 条自动摘录将被删除，无法撤销。`)) return updateControls();
            payload.trimRevision = doc.revision;
        }
        void dispatch('growthLimit', payload, growthLimit);
    });
    async function saveChangedSettings() {
        clearTimeout(settingsTimer); settingsTimer = null;
        if (destroyed || settingsSaving || settingsSaveFailed || !state.document || !settingDraft.size) return;
        const values = Object.fromEntries(settingDraft), generation = scopeGeneration;
        const expectedRevision = settingsDraftRevision ?? state.document.configRevision ?? 0;
        for (const [key, value] of Object.entries(values)) {
            const control = controls.get(key);
            if (control?.type === 'number' && value !== null && (!Number.isSafeInteger(value) || value < control.min)) {
                localError = `请填写不小于 ${control.min} 的整数。`; localErrorPage = 'settings'; updateStatus(); return;
            }
        }
        try { validateSettings(values); } catch (error) {
            const invalid = Object.entries(values).find(([key, value]) => { try { validateSettings({ [key]: value }); return false; } catch { return true; } });
            localError = `${invalid ? `${controls.get(invalid[0])?.label.textContent || invalid[0]}：` : ''}${error.message}`; localErrorPage = 'settings'; updateStatus(); return;
        }
        settingsSaving = true;
        let saved = false;
        try {
            saved = await dispatch('settings', { global: false, values, expectedRevision });
            if (saved && generation === scopeGeneration) {
                for (const [key, value] of Object.entries(values)) if (settingDraft.get(key) === value) settingDraft.delete(key);
                // 存好之后以面板此刻拿到的修订号为准，不按「上次 +1」推：全局类设置一次保存会让聊天这边连进两个修订
                // （先存进聊天、再升到全局并从聊天里清掉），按 +1 接着存会被误判成「另一设备修改」。
                settingsDraftRevision = settingDraft.size ? state.document?.configRevision ?? expectedRevision + 1 : null;
                updateSettings();
            } else if (generation === scopeGeneration) settingsSaveFailed = true;
        } finally {
            settingsSaving = false;
            // Drain only newer deliberate edits after success, never loop a failed write.
            if (!destroyed && settingDraft.size && (saved || generation !== scopeGeneration)) void saveChangedSettings();
        }
    }
    settingsForm.addEventListener('submit', event => { event.preventDefault(); void saveChangedSettings(); });
    settings.append(settingsForm);
    const apiSection = el('section', 'ym-connection-settings');
    const apiView = connectionApi ? mountApiView(apiSection, { api: connectionApi, document, accountOnly: true, onNotice,
        onLegacyChange: values => dispatch('settings', { global: false, values, expectedRevision: state.document?.configRevision ?? 0 }),
    }) : null;
    apiSection.hidden = !connectionApi;
    // 写信用的连接自成一卡（用户 2026-12-25）：跟随 ST 当前 API，或自定义。
    const letterApiSection = el('section', 'ym-connection-settings');
    const letterApiView = letterApi ? mountApiView(letterApiSection, { api: letterApi, document, accountOnly: true, onNotice, title: '信件API', subject: '写信', modes: [['st', '跟随SillyTavern当前API'], ['external', '自定义API']] }) : null;
    letterApiSection.hidden = !letterApi;

    const controlsRow = el('div', 'ym-actions');
    const retry = button('重新总结失败部分', () => dispatch('retry', {}, retry));
    const addManual = iconButton('插入自定义切片', 'plus', () => openManual());
    const stageButton = iconButton('阶段总结', 'layers', () => {
        stageFormGeneration++;
        if (!stageForm.hidden) { stageForm.hidden = true; stageButton.setAttribute('aria-expanded', 'false'); return; }
        const eligible = stageEligible();
        stageStart.value = floorField(eligible.find(entry => entry.source)?.source.start || 1);
        stageEnd.value = floorField(Math.max(1, (state.snapshot?.messages?.length || 0) - (currentSettings().recent || DEFAULTS.recent)));
        stageForm.hidden = false; stageButton.setAttribute('aria-expanded', 'true'); updateStageRange(); stageStart.focus();
    });
    stageButton.setAttribute('aria-expanded', 'false'); stageButton.setAttribute('aria-controls', 'ym-stage-form');
    controlsRow.append(retry);
    const stageForm = el('form', 'ym-card ym-stage-form'); stageForm.hidden = true; stageForm.id = 'ym-stage-form';
    const stageStart = el('input'), stageEnd = el('input');
    for (const input of [stageStart, stageEnd]) { input.type = 'number'; input.min = '0'; input.step = '1'; input.required = true; }
    stageStart.setAttribute('aria-label', '阶段摘要开始楼层'); stageEnd.setAttribute('aria-label', '阶段摘要结束楼层');
    const stageFields = el('div', 'ym-two-columns');
    stageFields.append(field('开始楼层', stageStart), field('结束楼层', stageEnd));
    const stageHint = el('p', 'ym-inline-warning'); stageHint.hidden = true;
    const stageSubmit = button('开始阶段总结', () => stageForm.requestSubmit(), 'ym-primary');
    let includeCustom = false, stageRequest = null, stageFormGeneration = 0;
    const stageCustom = button('包含自定义切片', () => {
        includeCustom = !includeCustom; stageCustom.setAttribute('aria-pressed', String(includeCustom)); updateStageRange();
    }, 'ym-toggle-tag'); stageCustom.setAttribute('aria-pressed', 'false');
    const stageActions = el('div', 'ym-actions ym-stage-actions');
    stageActions.append(stageSubmit, stageCustom);
    stageForm.append(stageFields, stageHint, stageActions);
    for (const input of [stageStart, stageEnd]) input.addEventListener('input', updateStageRange);
    stageForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (!updateStageRange()) return;
        const start = floorValue(stageStart.value), end = floorValue(stageEnd.value);
        let plan;
        try {
            plan = planStageRange(state.document, rangePreviewSettings(), { start, end, includeCustom, recentCutoff: state.snapshot.messages.length - currentSettings().recent });
            if (plan.expanded) { stageStart.value = floorField(plan.range.start); stageEnd.value = floorField(plan.range.end); stageHint.textContent = '已对齐完整切片范围，请确认后开始'; stageHint.hidden = false; return; }
        } catch (error) { localError = error.message; localErrorPage = currentPage; updateStatus(); return; }
        const request = { scope: scopeGeneration, form: stageFormGeneration, includeCustom };
        const result = dispatch('stage', { start, end, includeCustom, expectedRange: plan.range }, stageSubmit);
        stageRequest = request; updateStageRange();
        if (await result) {
            if (request.scope === scopeGeneration && request.form === stageFormGeneration
                && includeCustom === request.includeCustom && stageStart.value === floorField(start) && stageEnd.value === floorField(end)) {
                stageForm.hidden = true; stageButton.setAttribute('aria-expanded', 'false');
            }
        }
        if (stageRequest === request) { stageRequest = null; updateStageRange(); }
    });
    const manualForm = el('form', 'ym-card ym-manual-form');
    manualForm.hidden = true;
    const manualInput = textarea('自定义切片内容');
    const manualTitle = el('input', 'ym-custom-title-input'); manualTitle.setAttribute('aria-label', '自定义切片名称'); manualTitle.placeholder = '自定义切片'; manualTitle.maxLength = MEMORY_TITLE_LIMIT;
    const manualSave = iconButton('保存自定义切片', 'save', () => manualForm.requestSubmit(), 'ym-primary');
    manualSave.disabled = true;
    manualInput.addEventListener('input', () => { manualSave.disabled = pendingButtons.has(manualSave) || !manualInput.value.trim(); });
    const manualActions = el('div', 'ym-actions');
    manualActions.append(manualSave, iconButton('取消自定义切片', 'close', () => { manualForm.hidden = true; navigate('memory'); }));
    manualForm.append(manualTitle, manualActions, manualInput);
    manualForm.addEventListener('submit', async event => {
        event.preventDefault();
        const text = manualInput.value.trim(), title = manualTitle.value.trim(); if (!text) return;
        if (await dispatch('manual', { text, title, afterId: manualAfterId, scenes: [] }, manualSave)) {
            if (manualInput.value.trim() === text && manualTitle.value.trim() === title) {
                manualInput.value = ''; manualTitle.value = ''; manualForm.hidden = true;
                if (currentPage === 'manual') navigate('memory');
            }
            manualSave.disabled = !manualInput.value.trim();
        }
    });
    const list = el('div', 'ym-list');
    // 记忆列表：最新的在最上面，每页 PAGE_SIZE 条（钉住的不占名额，每页都在最前），底部一条翻页栏。
    const PAGE_SIZE = 15;
    let pageNumber = 1, pageCount = 1, revealId = null;
    const goToPage = value => {
        const next = Math.min(pageCount, Math.max(1, Math.trunc(Number(value)) || 1));
        if (next !== pageNumber) { pageNumber = next; renderEntries(); applyFilter(); scroller.scrollTop = 0; }
        else pageInput.value = String(pageNumber);
    };
    const pager = el('nav', 'ym-pager'); pager.setAttribute('aria-label', '记忆翻页'); pager.hidden = true;
    const pagePrev = iconButton('上一页', 'back', () => goToPage(pageNumber - 1)), pageNext = iconButton('下一页', 'back', () => goToPage(pageNumber + 1));
    pagePrev.className += ' ym-small'; pageNext.className += ' ym-small ym-pager-next';
    const pageInput = el('input', 'ym-pager-input'); pageInput.type = 'text'; pageInput.inputMode = 'numeric'; pageInput.setAttribute('aria-label', '页码');
    pageInput.addEventListener('change', () => goToPage(pageInput.value));
    pageInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault?.(); goToPage(pageInput.value); } });
    const pageTotal = el('span', 'ym-pager-total');
    const pageTop = iconButton('回到顶部', 'up', () => { scroller.scrollTop = 0; }); pageTop.className += ' ym-small ym-pager-top';
    const pageSpot = el('span', 'ym-pager-spot'); pageSpot.append(pageInput, pageTotal);
    pager.append(pagePrev, pageSpot, pageNext, pageTop);
    const deleted = el('details', 'ym-card ym-memory ym-deleted');
    const deletedTitle = el('summary', 'ym-memory-head', '已删除的记忆'), deletedBody = el('div', 'ym-deleted-body');
    deleted.append(deletedTitle, deletedBody);
    const lastUsed = el('section', 'ym-last-used');
    const usedBody = el('div', 'ym-used-body'); lastUsed.append(usedBody);
    const story = createStoryView({ document, pageMode: true, onNotice, onAction: (type, payload) => onAction?.(type, payload) });
    const companion = mountCompanionView({ document, el, button, pageMode: true, onNotice, onAction: (type, payload) => dispatch(type, payload) });
    // 标签规则放在工具卡里（原「记忆备份」的位置）；记忆备份搬去「管理」页。
    const contextRulesView = mountContextRulesView({ document, bare: true,
        onSave: rules => {
            const global = !state.document;
            return dispatch('settings', { global, quiet: true, values: { contextRules: rules },
                expectedRevision: global ? state.defaults?.revision ?? 0 : state.document?.configRevision ?? 0 });
        },
        onError: error => { localError = error?.message || '标签规则设置未保存'; localErrorPage = 'overview'; updateStatus(); },
    });
    const routes = el('div', 'ym-tools'), toolCards = new Map();
    let toolRow = null, toolPanels = null, toolGroup = null, toolIndex = 0;
    for (const [name, title, icon, body] of [
        ['used', '记忆调阅', 'eye', lastUsed], ['story', '故事续接', 'book', story.node],
        ['companion', '关联伴读', 'link', companion.element], ['rules', '标签规则', 'settings', contextRulesView.element],
    ]) {
        if (toolIndex++ % 2 === 0) {
            toolGroup = el('div', 'ym-tool-group'); toolRow = el('div', 'ym-tool-row'); toolPanels = el('div', 'ym-folder-panels'); toolGroup.append(toolRow, toolPanels); routes.append(toolGroup);
        }
        const group = toolGroup, side = (toolIndex - 1) % 2 ? 'right' : 'left';
        const card = el('section', 'ym-card ym-tool-card'); card.dataset.tool = name; card.open = false;
        const summary = button(`展开${title}`, () => {
            const open = !card.open;
            for (const sibling of toolCards.values()) if (sibling.group === group) setToolOpen(sibling, false);
            setToolOpen(card, open); group.dataset.side = open ? side : '';
        }, 'ym-tool-summary');
        summary.replaceChildren();
        summary.append(createYimuIcon(icon, { document }), el('strong', '', title));
        summary.append(createYimuIcon('expand', { document }));
        const content = el('section', 'ym-folder-body ym-tool-body'); content.id = `ym-tool-panel-${name}`; content.hidden = true;
        content.append(body); summary.setAttribute('aria-controls', content.id); summary.setAttribute('aria-expanded', 'false');
        card.append(summary); card.panel = content; card.button = summary; card.group = group;
        toolCards.set(name, card); toolRow.append(card); toolPanels.append(content);
    }
    const toolbar = el('div', 'ym-memory-toolbar');
    const search = el('input'); search.type = 'search'; search.placeholder = '搜索记忆'; search.setAttribute('aria-label', '搜索记忆');
    const filter = el('select'); filter.setAttribute('aria-label', '筛选记忆');
    for (const [value, label] of [['all', '全部记忆'], ['summary', '记忆切片'], ['stage', '阶段总结'], ['manual', '自定义切片'], ['attention', '待确认处理']]) {
        const option = el('option', '', label); option.value = value; filter.append(option);
    }
    filter.value = 'all';
    // 筛选是一个图标按钮：原生下拉透明地盖在图标上，点图标就是点下拉，键盘与读屏照常可用。
    const filterBox = el('span', 'ym-button ym-icon-button ym-filter-box'); filterBox.title = '筛选记忆';
    filterBox.append(createYimuIcon('filter', { document }), filter);
    const syncFilter = () => { filterBox.dataset.active = String(filter.value !== 'all'); };
    // 多选删除：进入后点卡片即选中，再点「删除所选」（两下确认）。
    let selecting = false, deleteArmed = false, deleteTimer = null;
    const selectedIds = new Set();
    const selectToggle = iconButton('多选删除', 'select', () => setSelecting(!selecting));
    const selectBar = el('div', 'ym-select-bar'); selectBar.hidden = true;
    const selectCount = el('span', 'ym-muted', '');
    const selectDelete = button('删除所选', async () => {
        if (!selectedIds.size || selectDelete.disabled) return;
        if (!deleteArmed) {
            deleteArmed = true; selectDelete.textContent = `确认删除 ${selectedIds.size} 条`;
            clearTimeout(deleteTimer); deleteTimer = setTimeout(() => { deleteArmed = false; updateSelection(); }, 4000);
            return;
        }
        clearTimeout(deleteTimer); deleteArmed = false;
        const ids = [...selectedIds];
        for (const entryId of ids) {
            // 逐条走已有的删除（可在「已删除的记忆」里撤回）；某一条删不了就停下并说明，前面删掉的保留。
            const entry = state.document?.entries.find(item => item.id === entryId);
            if (!entry || entry.status === 'deleted') { selectedIds.delete(entryId); continue; }
            if (!await dispatch('entry', { entryId, action: 'delete' })) break;
            selectedIds.delete(entryId);
        }
        if (!selectedIds.size) setSelecting(false); else updateSelection();
    }, 'ym-small ym-danger');
    const selectCancel = button('取消', () => setSelecting(false), 'ym-small');
    selectBar.append(selectCount, selectDelete, selectCancel);
    function updateSelection() {
        for (const id of [...selectedIds]) if (!cards.has(id) || state.document?.entries.find(entry => entry.id === id)?.status === 'deleted') selectedIds.delete(id);
        for (const [id, item] of cards) item.node.dataset.ymSelected = String(selecting && selectedIds.has(id));
        selectBar.hidden = !selecting; selectToggle.setAttribute('aria-pressed', String(selecting));
        selectCount.textContent = `已选 ${selectedIds.size} 条`;
        if (!deleteArmed) selectDelete.textContent = '删除所选';
        selectDelete.disabled = !selectedIds.size || Boolean(state.busy);
    }
    function setSelecting(on) {
        selecting = Boolean(on); deleteArmed = false; clearTimeout(deleteTimer);
        if (!selecting) selectedIds.clear();
        if (state.document) renderEntries();
        list.dataset.ymSelecting = String(selecting);
        updateSelection();
    }
    // 多选时点卡片的任何位置都是「选中／取消」，不触发卡片里原有的按钮与展开。
    list.addEventListener('click', event => {
        if (!selecting) return;
        const card = event.target.closest?.('.ym-memory');
        const id = card?.dataset?.entryId;
        if (!id) return;
        event.preventDefault(); event.stopPropagation();
        if (selectedIds.has(id)) selectedIds.delete(id); else selectedIds.add(id);
        deleteArmed = false; updateSelection();
    }, true);
    toolbar.append(search, filterBox, stageButton, selectToggle, addManual);
    search.addEventListener('input', () => { renderEntries(); applyFilter(); }); filter.addEventListener('change', () => { syncFilter(); renderEntries(); applyFilter(); });
    syncFilter();
    const noMatch = el('p', 'ym-muted', '没有符合条件的记忆。'); noMatch.hidden = true;
    const streamPreview = el('section', 'ym-card ym-stream-preview');
    const streamTitle = el('h3', 'ym-setting-title', '正在整理');
    const streamOutput = el('div', 'ym-stream-output'); streamOutput.setAttribute('role', 'status'); streamOutput.setAttribute('aria-live', 'polite');
    streamPreview.append(streamTitle, streamOutput); streamPreview.hidden = true;
    const promptContainer = el('section', 'ym-prompt-section');
    const promptView = mountPromptView(promptContainer, { document, showTitle: false,
        onSave: (config, meta = {}) => dispatch('settings', { global: true, quiet: true, values: { prompts: config },
            expectedRevision: meta.revision ?? state.defaults?.revision ?? 0 }),
        onError: error => { localError = error?.message || '提示词保存未完成'; localErrorPage = 'overview'; updateStatus(); },
    });
    const promptFolder = el('section', 'ym-card ym-tool-card ym-prompt-folder');
    const promptTitle = button('展开总结提示词', () => {
        promptContainer.hidden = !promptContainer.hidden; promptTitle.setAttribute('aria-expanded', String(!promptContainer.hidden));
        promptFolder.setAttribute('data-open', String(!promptContainer.hidden));
    }, 'ym-tool-summary');
    promptTitle.replaceChildren(createYimuIcon('edit', { document }), el('strong', '', '总结提示词'));
    promptTitle.setAttribute('aria-expanded', 'false'); promptContainer.hidden = true; promptContainer.className += ' ym-tool-body';
    promptFolder.append(promptTitle, promptContainer);
    pages.get('overview').append(overview, enableCard, manualSummaryCard, stats, routes, promptFolder);
    pages.get('memory').append(controlsRow, toolbar, selectBar, stageForm, streamPreview, list, noMatch, deleted);
    const footer = el('div', 'ym-memory-footer');
    footer.append(pager); shell.append(footer);
    pages.get('retrieval').append(retrieval.element);
    // 状态页：变量记录（用户 2026-11-30）。
    const variablesView = mountVariableView({ document, onAction: (type, payload) => dispatch(type, payload) });
    // 同一页里还有「亲历」（角色记忆）。页顶一行与记忆页同样：最前是「私忆｜变量」两段切换（用户 2026-12-24：私忆在前），然后搜索、补记（对当前那一段）；
    // 两段各记各的搜索词；停在哪一段只在这次打开里记着。
    const recollectView = mountRecollectView({ document, onAction: (type, payload) => dispatch(type, payload) });
    // 日子表：故事里的与现实里的（用户 2026-12-10 采纳）。
    const daysView = mountDayView({ document, onAction: (type, payload) => dispatch(type, payload) });
    const lettersView = mountLetterView({ document, onRead: item => onReadLetter(item.id), onAction: (type, payload) => dispatch(type, payload) });
    const stateViews = { variables: variablesView, recollect: recollectView, days: daysView, letters: lettersView }, stateQuery = { variables: '', recollect: '', days: '', letters: '' };
    let stateShown = 'recollect', previousState = 'recollect';
    const stateBar = el('div', 'ym-memory-toolbar ym-state-toolbar');
    const stateSeg = el('div', 'ym-state-seg'); stateSeg.setAttribute('role', 'tablist'); stateSeg.setAttribute('aria-label', '状态页');
    const stateSearch = el('input'); stateSearch.type = 'search';
    const stateAdd = iconButton('补记', 'plus', () => stateViews[stateShown].add());
    const syncStateBar = () => {
        const label = { variables: '搜索变量', recollect: '搜索私忆', days: '搜索日子', letters: '搜索来信' }[stateShown];
        stateSearch.placeholder = label; stateSearch.setAttribute('aria-label', label); stateSearch.value = stateQuery[stateShown];
        stateAdd.disabled = !stateViews[stateShown].canAdd(); stateAdd.hidden = stateShown === 'letters';
        const waiting = lettersView.unread() > 0;
        if (waiting) letterEntry.dataset.unread = 'true'; else delete letterEntry.dataset.unread;
        for (const tab of stateSeg.children) if (tab.dataset.view === 'letters') { if (waiting) tab.dataset.unread = 'true'; else delete tab.dataset.unread; }
    };
    const showState = name => {
        if (stateShown === 'letters' && name !== 'letters') lettersView.collapse();
        if (name !== 'letters') previousState = name;
        stateShown = name;
        for (const [key, view] of Object.entries(stateViews)) view.element.hidden = key !== name;
        for (const tab of stateSeg.children) tab.setAttribute('aria-selected', String(tab.dataset.view === name));
        syncStateBar();
    };
    for (const [name, label] of [['recollect', '私忆'], ['variables', '变量'], ['days', '日子'], ['letters', '来信']]) {
        const tab = el('button', 'ym-state-seg-tab', label); tab.type = 'button'; tab.dataset.view = name; tab.setAttribute('role', 'tab');
        tab.addEventListener('click', () => { showState(name); stateViews[name].shown?.(); }); stateSeg.append(tab);
    }
    stateSearch.addEventListener('input', () => { stateQuery[stateShown] = stateSearch.value; stateViews[stateShown].setQuery(stateSearch.value); });
    stateBar.append(stateSeg, stateSearch, stateAdd);
    pages.get('state').append(stateBar, recollectView.element, variablesView.element, daysView.element, lettersView.element); showState('recollect');
    const manage = mountManageView({ document, journal, describeSkip, backup, onNotice, onAction: (type, payload) => dispatch(type, payload) });
    pages.get('manage').append(manage.element);
    pages.get('settings').append(apiSection, letterApiSection, interfaceCard, settings, serviceStatus);
    pages.get('manual').append(manualForm);

    // 记忆卡上的「从这里关联伴读」：到总览打开关联伴读一卡，列出伴读记录，这次关联记在那一层之后。
    function linkFromEntry(floor) {
        closeMore();
        navigate('overview');
        const card = toolCards.get('companion');
        if (card && !card.open) card.button.click();
        card?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        void dispatch('companionList', { anchorFloor: floor });
    }
    function setToolOpen(card, open) {
        card.open = open; card.panel.hidden = !open; card.button.setAttribute('aria-expanded', String(open)); card.setAttribute('data-open', String(open));
    }
    function showLetters() { navigate('state'); showState('letters'); lettersView.shown(); }
    function navigate(name) {
        if (!pages.has(name) || name === currentPage) return;
        if (currentPage === 'state' && stateShown === 'letters') showState(previousState);
        pageScroll.set(currentPage, scroller.scrollTop || 0);
        pageFocus.set(currentPage, document.activeElement);
        currentPage = name; updateNavigation(); updateStatus(); scroller.scrollTop = pageScroll.get(name) || 0;
        if (name === 'manage') manage.shown();
        const focus = pageFocus.get(name);
        if (focus?.isConnected && !focus.disabled && !focus.closest('[hidden]')) focus.focus();
        else (pageParents[name] ? backButton : navButtons.get(name))?.focus();
    }
    function updateNavigation() {
        footer.hidden = currentPage !== 'memory';
        for (const [name, page] of pages) page.hidden = name !== currentPage;
        for (const [name, item] of navButtons) {
            const selected = name === (pageParents[currentPage] || currentPage);
            item.setAttribute('aria-selected', String(selected)); item.tabIndex = selected ? 0 : -1;
        }
        nav.hidden = Boolean(pageParents[currentPage]); backButton.hidden = !pageParents[currentPage];
        pageTitle.textContent = pageParents[currentPage] ? pageTitles[currentPage] : '忆幕';
        navigation.select(pageParents[currentPage] || currentPage);
    }
    function applyFilter() {
        // A filtered top-level slice may become a stage child after a background update.
        for (const item of cards.values()) item.node.hidden = false;
        const query = search.value.trim().toLocaleLowerCase(), kind = filter.value;
        const matches = entry => (!query || `${sourceLabel(entry)} ${memoryText(entry)}`.toLocaleLowerCase().includes(query))
            && (kind === 'all' || entry.kind === kind || kind === 'manual' && entry.edited
                || kind === 'attention' && (entry.status === 'invalid' || entry.candidate || entry.conflicts?.length));
        let visible = 0;
        for (const group of groupMemoryEntries(state.document?.entries, state.invalidSourceIds, state.document?.entryOrder)) {
            const item = cards.get(group.entry.id); if (!item) continue;
            const show = matches(group.entry) || group.children.some(matches) || edits.has(group.entry.id) || group.children.some(child => edits.has(child.id));
            item.node.hidden = !show; if (show) visible++;
            const nested = groups.get(group.entry.id);
            if (nested && (query || kind !== 'all') && group.children.some(matches)) nested.node.open = true;
        }
        noMatch.hidden = visible > 0 || cards.size === 0;
    }
    function updateOverview() {
        const doc = state.document, total = state.snapshot?.messages?.length || 0;
        overviewFile.textContent = state.snapshot?.binding?.file || '';
        overviewFile.title = state.snapshot?.binding?.file || '';
        overviewFile.hidden = !state.snapshot?.binding?.file;
        stats.hidden = false; overview.dataset.empty = String(!doc);
        const avatarUrl = state.snapshot?.avatarUrl;
        if (avatarUrl && avatar.getAttribute('src') !== avatarUrl) { avatar.setAttribute('src', avatarUrl); avatar.hidden = false; }
        else if (!avatarUrl) { avatar.removeAttribute('src'); avatar.hidden = true; }
        const coverage = doc && state.sourceAvailable !== false ? currentCoverage() : null;
        statValues[0].textContent = coverage ? String(coverage.sliceCount) : '0';
        statValues[1].textContent = coverage ? String(coverage.organizedFloors) : '0';
        statValues[2].textContent = coverage ? String(coverage.pendingFloors) : '0';
        // 未整理层：全部还没被总结的楼层，保留层与最新几层也算。
        statCards[2].title = coverage ? coverage.pendingRange ? `第 ${shownFloor(coverage.pendingRange.start)}–${shownFloor(coverage.pendingRange.end)} 层之间还有未总结的楼层` : '全部楼层都已总结' : '';
        stats.setAttribute('aria-disabled', String(!doc));
        for (const [name, card] of toolCards) {
            card.hidden = false; card.button.disabled = name !== 'rules' && !doc;
            card.panel.hidden = !card.open;
        }
    }
    function currentSettings() { return effectiveSettings(state.document, state.defaults); }
    // The view confirms source boundaries only. The runtime resolves the actual
    // selected connection and checks its input capacity before any model call.
    function rangePreviewSettings() { return { ...currentSettings(), inputCapacity: Number.MAX_SAFE_INTEGER }; }
    function currentCoverage() {
        const doc = state.document;
        return summaryCoverage({ ...doc, entries: (doc?.entries || []).map(entry => state.invalidSourceIds?.includes(entry.id)
            && entry.status === 'active' ? { ...entry, status: 'invalid' } : entry) }, state.snapshot?.messages || [], currentSettings());
    }
    async function dispatch(type, payload = {}, sourceButton) {
        if (destroyed || sourceButton?.disabled || pendingButtons.has(sourceButton)) return false;
        const generation = scopeGeneration;
        const actionPage = currentPage;
        localError = ''; updateStatus();
        if (sourceButton) { pendingButtons.add(sourceButton); sourceButton.disabled = true; }
        try {
            const result = await onAction?.(type, payload);
            if (destroyed || generation !== scopeGeneration) return false;
            return result !== false;
        } catch (error) {
            if (generation === scopeGeneration) { localError = error?.message || '操作未完成，请重试。'; localErrorPage = actionPage; updateStatus(); }
            return false;
        } finally {
            pendingButtons.delete(sourceButton);
            if (sourceButton?.isConnected && generation === scopeGeneration) sourceButton.disabled = false;
            if (!destroyed) updateControls();
        }
    }

    function updateStatus() {
        const service = state.service || {};
        // A newer published service is a soft notice; the running one stays usable.
        const upgradable = service.status === 'ok' && typeof service.latest === 'string' && service.latest !== '';
        serviceBadge.textContent = upgradable ? '有可用更新' : ({ok:'正常',mismatch:'有可用更新',error:'未连接',checking:'检查中'})[service.status] || '待检测';
        serviceBadge.dataset.tone = upgradable ? 'warning' : service.status === 'ok' ? 'ready' : service.status === 'error' ? 'error' : 'warning';
        serviceBadge.title = upgradable ? `服务端 v${service.version || '?'} → v${service.latest}，可按安装说明更新` : '';
        installGuide.dataset.highlight = upgradable || service.status === 'mismatch' ? 'true' : 'false';
        const sourceWarning = state.snapshot && state.document && state.sourceAvailable === false && !state.loading
            ? '当前聊天原件尚未通过核对，记忆暂不参与生成。' : '';
        // The homepage has a dedicated empty state, not an error for normal navigation.
        const memoryPage = ['overview', 'memory', 'manual'].includes(currentPage);
        const error = !state.snapshot && state.error === '请先打开一个角色的聊天' ? '' : (memoryPage || currentPage === 'settings' && state.errorPage === 'settings') ? state.error : '';
        const needsChoice = (state.document?.entries || []).some(entry => entry.candidate || entry.conflicts?.length);
        const notice = typeof state.status === 'string' && !/^(已保存|本轮整理已完成|阶段总结已完成)$/.test(state.status)
            && (/(请.*确认|两版|无法|失败|不支持)/.test(state.status) || noticePage === currentPage && seenNotice === state.status)
            && (!/两版/.test(state.status) || needsChoice) ? state.status : '';
        const text = (localError && (!localErrorPage || localErrorPage === currentPage) ? localError : '') || error
            || (memoryPage ? sourceWarning : '') || (memoryPage || noticePage === currentPage && seenNotice === state.status ? notice : '');
        status.textContent = typeof text === 'string' ? text : String(text?.message || '');
        status.hidden = !status.textContent;
        status.className = `ym-status${localError || state.error ? ' ym-error' : ''}`;
    }
    function updateControls() {
        const available = Boolean(state.document && state.snapshot && !state.loading);
        main.hidden = false;
        enableCard.hidden = summarizeRangeForm.hidden = settings.hidden = false;
        enabled.disabled = !available;
        enabled.checked = Boolean(state.document?.enabled && !state.paused);
        automatic.checked = state.document?.autoSummary === true;
        // Toggling automatic summary changes the chat epoch, which would discard a
        // running manual batch; keep it locked until the manual run pauses or ends.
        const manualJob = state.manualJob || null;
        automatic.disabled = !available || !enabled.checked || Boolean(manualJob);
        growth.checked = state.document?.growth === true;
        growth.disabled = !available || (!enabled.checked && !growth.checked) || Boolean(manualJob || state.busy || pendingButtons.has(growth));
        const growthBusy = growth.disabled || !growth.checked || !enabled.checked || pendingButtons.has(growthInject) || pendingButtons.has(growthLimit);
        growthLimit.disabled = growthInject.disabled = growthBusy;
        growthInject.checked = growth.checked && state.document?.growthInject === true;
        if (limitEdit === null && !pendingButtons.has(growthLimit)) growthLimit.value = String(state.document?.growthLimit ?? GROWTH_DEFAULT);
        // Older chats enabled before this version may still lack a starting point; switching
        // automatic summary on again records it (nothing is written without that click).
        automatic.title = manualJob ? '手动总结进行中，暂停或完成后可切换自动总结'
            : state.document?.autoSummary && !state.document.initialRange ? '自动总结尚未确定起点，请关闭后重新开启一次' : '';
        const total = state.snapshot?.messages?.length || 0;
        summarizeStart.max = summarizeEnd.max = String(Math.max(0, total - 1));
        const canSummarize = available && state.document.enabled && !state.paused && state.sourceAvailable !== false;
        summarizeStart.disabled = summarizeEnd.disabled = !available;
        summarizeSubmit.disabled = !canSummarize || Boolean(state.busy) || !total;
        summarizeSubmit.hidden = Boolean(manualJob);
        summarizePause.hidden = !manualJob;
        if (manualJob && !pendingButtons.has(summarizePause)) summarizePause.disabled = manualJob.pausing === true;
        summarizePause.textContent = manualJob?.pausing ? '暂停中' : '暂停';
        batchProgress.textContent = manualJob ? `已完成 ${manualJob.done}／${manualJob.total} 批${manualJob.pausing ? '，本批完成后暂停' : ''}` : '';
        if (document.activeElement !== batchInput && !pendingButtons.has(batchInput)) batchInput.value = String(savedBatchFloors());
        batchInput.disabled = !available || Boolean(manualJob);
        // 旧楼超出 80 层：自动总结停着等回答。
        const ask = state.backlogAsk && state.document?.enabled && state.document.autoSummary ? state.backlogAsk : null;
        backlogLayer.hidden = !ask;
        stageButton.disabled = !available;
        stageButton.title = !enabled.checked ? '请先启用忆幕后开始总结' : '';
        updateStageRange();
        retry.hidden = !(state.failedWork && state.document?.enabled);
        retry.textContent = state.failedWork?.kind === 'stage' ? '重试阶段总结' : '重新总结失败部分';
        retry.disabled = !canSummarize || Boolean(state.busy);
        // 一条切片在模型返回里成形了才显示一条；还在往外吐字的那一片不显示（整段原始输出看「管理 → 日志」）。
        const forming = Array.isArray(state.streamSlices) ? state.streamSlices : [];
        const receiving = Boolean(state.busy) && (forming.length > 0 || Boolean(state.streamPreview));
        streamPreview.hidden = !receiving;
        streamTitle.textContent = forming.length ? `正在整理 · 已成 ${forming.length} 片` : '正在整理';
        if (streamOutput.dataset.ymCount !== String(receiving ? forming.length : -1)) {
            streamOutput.dataset.ymCount = String(receiving ? forming.length : -1);
            streamOutput.replaceChildren(...forming.map(slice => {
                const item = el('div', 'ym-stream-slice');
                const range = Number.isSafeInteger(slice.start) && Number.isSafeInteger(slice.end) ? `第 ${shownFloor(slice.start)}–${shownFloor(slice.end)} 层` : '';
                item.append(el('strong', '', [range, slice.title].filter(Boolean).join(' · ') || '记忆切片'), el('p', 'ym-memory-text', slice.text));
                return item;
            }));
        }
        addManual.disabled = !available;
        // 心迹入口：读到了记忆、而这个聊天还没有存照、印象、心迹、年表时不显示（第一次有了才出现）；
        // 读不到记忆（服务端待更新等）时照常显示，入口不跟着消失。
        search.disabled = filter.disabled = !available; heartEntry.hidden = !state.snapshot || heartEmpty(state);
        letterEntry.hidden = !state.snapshot || !(currentSettings().letters === true || state.document?.letters?.items.length);
        selectToggle.disabled = !available || Boolean(state.busy) && !selecting;
        // 冷却开关关着时，间隔层数那一格变灰（值照存）。
        for (const [key, control] of controls) control.input.disabled = !available || key === 'recallCooldown' && settingValue('recallCooldownEnabled') !== true;
        for (const redo of list.querySelectorAll('[data-ym-redo]')) {
            const active = state.activeEntryId === redo.dataset.ymRedo && state.busy;
            redo.disabled = !active && (!canSummarize || Boolean(state.busy));
            const entry = state.document?.entries.find(item => item.id === redo.dataset.ymRedo);
            const label = `${active ? '停止总结' : '重新总结'}${sourceLabel(entry)}`;
            redo.title = label; redo.setAttribute('aria-label', label);
            redo.replaceChildren(createYimuIcon(active ? 'stop' : 'refresh', { document }));
        }
        for (const item of pendingButtons) {
            // A running redo reuses this button as Stop while its first promise
            // is still pending; do not let the duplicate-submit guard lock Stop.
            item.disabled = !(state.busy && item.dataset.ymRedo === state.activeEntryId);
        }
        dialog.setAttribute('aria-busy', state.loading ? 'true' : 'false');
    }
    function settingValue(key) {
        if (settingDraft.has(key)) return settingDraft.get(key) ?? effectiveSettings(null, state.defaults)[key] ?? DEFAULTS[key];
        return currentSettings()[key] ?? DEFAULTS[key] ?? '';
    }
    function updateSettings() {
        for (const [key, control] of controls) {
            const value = settingValue(key);
            if (control.type === 'select') {
                // Recreating a focused native select resets its selection on mobile.
                if (!control.input.children.length) control.input.replaceChildren(...(SELECT_OPTIONS[key] || []).map(profile => {
                    const option = el('option', '', profile.name || profile.id); option.value = profile.id; return option;
                }));
                control.input.value = String(value);
            }
            if (control.type === 'checkbox') control.input.checked = Boolean(value);
            else if (document.activeElement !== control.input) control.input.value = BLANK_ZERO.has(key) && Number(value) === 0 ? '' : String(value);
        }
        apiView?.render({ settings: currentSettings(),
            profiles: state.profiles || [], snapshot: state.snapshot, isGlobal: true,
            overrides: state.document?.settings || {}, showFollow: false });
        // 设置都是全局的：提示词与标签规则直接读写全局默认，一次保存只走一趟、只刷新一次（不再先存聊天、再升全局、再清聊天）。
        const global = true;
        promptView.render({ settings: state.defaults?.values || DEFAULTS, snapshot: state.snapshot,
            scope: 'global', revision: state.defaults?.revision ?? 0, global,
            // 编辑区只在还没读到设置时锁住；后台整理忙碌时照常可写，草稿等空下来再存，不让编辑区一闪一闪地变灰。
            disabled: !state.defaults || state.loading || state.busy, locked: !state.defaults || state.loading });
        contextRulesView.render({ settings: global ? state.defaults?.values || DEFAULTS : currentSettings(),
            disabled: !state.defaults || state.loading || state.busy });
    }
    function stageEligible(start = 1, end = Infinity) {
        if (!state.document || !state.snapshot) return [];
        const recent = state.document.settings?.recent ?? state.defaults?.values?.recent ?? DEFAULTS.recent;
        const entries = state.document.entries.map(entry => entry.status === 'active' && state.invalidSourceIds?.includes(entry.id)
            ? { ...entry, status: 'invalid' } : entry);
        return stageGroups({ ...state.document, entries }, { start, end: Math.min(end, state.snapshot.messages.length - recent) }).flat();
    }
    function updateStageRange() {
        const locked = Boolean(stageRequest || state.busy);
        for (const control of [stageStart, stageEnd, stageCustom]) control.disabled = locked;
        const start = floorValue(stageStart.value), end = floorValue(stageEnd.value);
        const bounds = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end;
        let plan = null, reason = '';
        try { if (bounds && state.document && state.snapshot) plan = planStageRange(state.document, rangePreviewSettings(), { start, end, includeCustom, recentCutoff: state.snapshot.messages.length - currentSettings().recent }); }
        catch (error) { reason = error.message; }
        const valid = Boolean(plan?.parents?.length >= 2);
        stageHint.textContent = ''; stageHint.hidden = true;
        stageSubmit.title = valid ? '' : reason || '请选择至少两份切片的完整范围';
        stageSubmit.disabled = !valid || locked || !state.document?.enabled || Boolean(state.paused || state.loading) || state.sourceAvailable === false;
        return valid && !locked;
    }
    function entryAction(entry, action, extra = {}, sourceButton) {
        closeMore();
        return dispatch('entry', { entryId: entry.id, expectedRevision: entry.revision, action, ...extra }, sourceButton);
    }
    function openManual(afterId = null) {
        manualAfterId = afterId;
        manualForm.hidden = false; navigate('manual'); manualInput.focus(); closeMore();
    }
    function closeMore() {
        if (!openMenuId) return;
        const card = cards.get(openMenuId)?.node;
        if (card) card.className = String(card.className).replace(/\s*\bym-menu-open\b/g, '');
        card?.querySelector('.ym-more-actions')?.setAttribute('hidden', '');
        card?.querySelector('[data-ym-more]')?.setAttribute('aria-expanded', 'false');
        openMenuId = null;
    }
    // above：拖到某张卡片上，是落在它「上方」。列表最新在上，上方就是时间上紧跟在它之后。
    async function moveEntry(entryId, beforeId = null, { above = false } = {}) {
        const doc = state.document;
        if (!doc || state.busy) return;
        if (above && beforeId) {
            const target = doc.entries.find(item => item.id === beforeId);
            const targetBlock = new Set([beforeId, ...(target?.kind === 'stage' ? target.source.parents.map(ref => ref.id) : [])]);
            for (const quote of doc.entries.filter(item => item.kind === 'excerpt' && targetBlock.has(item.parent?.id))) targetBlock.add(quote.id);
            const sequence = (doc.entryOrder || doc.entries.map(item => item.id)).filter(id => id !== entryId);
            const last = Math.max(...sequence.map((id, index) => targetBlock.has(id) ? index : -1));
            if (last < 0) return;
            beforeId = sequence[last + 1] ?? null;
        }
        const entry = doc.entries.find(item => item.id === entryId);
        const block = new Set([entryId, ...(entry?.kind === 'stage' ? entry.source.parents.map(ref => ref.id) : [])]);
        for (const quote of doc.entries.filter(item => item.kind === 'excerpt' && block.has(item.parent?.id))) block.add(quote.id);
        if (beforeId && block.has(beforeId)) return;
        const current = doc.entryOrder || doc.entries.map(item => item.id), moved = current.filter(id => block.has(id));
        const order = current.filter(id => !block.has(id));
        const target = beforeId ? order.indexOf(beforeId) : order.length;
        if (target < 0) return;
        order.splice(target, 0, ...moved);
        closeMore();
        await dispatch('reorder', { entryOrder: order, movedId: entryId, expectedRevision: doc.revision });
    }
    // 记忆眼下的流动状态（只看自动切片：自定义、改过的、钉住的不参与）。冷却＝刚带入过、这几层内不再仅因沾边重复带入；
    // 淡去／沉底按剧情走了多少层算。依据是本机记下的「上次带入的楼层」，与选记忆用的是同一份。
    function memoryMark(entry) {
        if (entry.kind !== 'summary' || entry.status !== 'active' || entry.pinned || entry.edited || entry.origin) return null;
        const total = state.snapshot?.messages?.length || 0;
        if (!total) return null;
        const settings = currentSettings(), last = Number(state.recalledAt?.[entry.id]), used = Number.isFinite(last) && last > 0;
        const cooldown = recallCooldownOf(settings);
        if (cooldown > 0 && used && total - last > 0 && total - last <= cooldown) return { id: 'cool', text: '冷却' };
        const warmth = memoryWarmth(entry, { floor: total, lastUsedFloor: used ? last : null, settings });
        return warmth === FADING ? { id: 'fading', text: '淡去' } : warmth === SUNKEN ? { id: 'sunken', text: '沉底' } : null;
    }
    const entryRange = entry => entry.source?.start !== undefined ? `# ${shownFloor(entry.source.start)}-${shownFloor(entry.source.end)}`
        : entry.kind === 'stage' ? localSourceLabel(entry).replace('阶段摘要 · 第 ', '# ').replace(' 层', '') : '';
    const entryName = entry => entry.kind === 'excerpt' ? '回查补充' : memoryTitle(entry);
    // 注入预览的一条：楼层号＋切片名
    function usedHeading(entry) {
        const heading = el('strong', 'ym-used-title'), range = entryRange(entry), name = entryName(entry);
        if (range) heading.append(el('small', 'ym-entry-range', range));
        if (name) heading.append(el('span', 'ym-entry-name', name));
        heading.title = [sourceLabel(entry), name].filter(Boolean).join(' · ');
        return heading;
    }
    function entryHeading(entry) {
        const heading = el('h3', `ym-entry-title${entry.kind === 'manual' ? ' ym-custom-name' : ''}`);
        const range = entryRange(entry);
        if (range) heading.append(el('small', 'ym-entry-range', range));
        const title = entryName(entry);
        heading.append(el('span', 'ym-entry-name', title));
        if (entry.status === 'excluded') heading.append(el('small', 'ym-entry-mark ym-mark-excluded', '屏蔽'));
        const mark = memoryMark(entry);
        if (mark) { const tag = el('small', `ym-entry-mark ym-mark-${mark.id}`, mark.text); heading.append(tag); }
        // 向量状态点：索引数过之后，还没有向量的那几条标一个空心点（同步中是实心淡点）。有向量的不标，免得满屏都是点。
        const index = state.vectorIndex, unindexed = ['ready', 'partial', 'syncing', 'empty', 'error'].includes(index?.status) && Array.isArray(index.missing) && index.missing.includes(entry.id);
        if (unindexed) { const dot = el('small', `ym-entry-vector${index.syncing ? ' ym-vector-syncing' : ''}`); dot.title = index.syncing ? '向量同步中' : '还没有向量'; dot.setAttribute('aria-label', dot.title); heading.append(dot); }
        heading.title = `${sourceLabel(entry)}${title ? ` · ${title}` : ''}${mark ? ` · ${mark.text}` : ''}${unindexed ? ' · 还没有向量' : ''}`;
        return heading;
    }
    function renderCard(entry, existing) {
        const signature = `${JSON.stringify(entry)}|${memoryMark(entry)?.id || ''}`;
        if (existing?.signature === signature) return existing;
        const card = existing?.node || el('details', 'ym-card ym-memory');
        card.className = `ym-card ym-memory${entry.kind === 'stage' ? ' ym-stage' : ''}${entry.status === 'excluded' ? ' ym-excluded' : ''}${entry.status === 'invalid' ? ' ym-source-stale' : ''}`;
        card.dataset.ymStatus = entry.status || 'active';
        card.dataset.entryId = entry.id;
        const editing = edits.get(entry.id);
        // Replace saved text / conflict choices independently of an active editor.
        // Keeping the editor connected preserves focus, IME and unsaved revisions.
        for (const child of [...card.children]) if (child !== editing?.form && child !== groups.get(entry.id)?.node) child.remove();
        const content = el('div', 'ym-memory-content');
        const top = el('summary', 'ym-memory-head');
        top.append(entryHeading(entry));
        if (entry.kind === 'manual' && entry.placementVerified === false) content.append(el('p', 'ym-inline-warning', '叙事位置已变化，请重新定位'));
        if (entry.status === 'excluded') top.title = '已屏蔽注入';
        // 正文变了：切片里第一排一条提示，带一个确认按钮。确认＝这条切片照旧可用，换上现在的原文指纹，回到正常、不再高亮。
        if (entry.status === 'invalid' && entry.kind === 'summary' && entry.source && !entry.origin) {
            const note = el('div', 'ym-source-note');
            const confirm = iconButton('确认切片仍适用', 'check', () => entryAction(entry, 'acceptSource', {}, confirm));
            note.append(el('span', '', '正文发生变化，请确认切片'), confirm);
            content.append(note);
        }
        if (entry.scenes?.length) { const scenes = el('div', 'ym-scenes'); renderSceneLabels(scenes, entry.scenes, { document }); content.append(scenes); }
        card.insertBefore(content, card.children[0] || null); card.insertBefore(top, content);
        // A stage becomes invalid when its parent slices or their source move;
        // that is dependency state, not a change to the stage text itself.
        // Keep the status border for quiet review, but do not repeat a source
        // warning inside the stage card.
        if (entry.status === 'invalid' && entry.kind === 'excerpt' && memoryText(entry).trim()) content.append(el('p', 'ym-inline-warning', '正文发生变化'));
        appendMemoryText(content, entry);
        const actions = el('div', 'ym-actions ym-entry-actions'), fixed = el('div', 'ym-fixed-actions');
        actions.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
        fixed.addEventListener('click', event => event.stopPropagation());
        if (entry.kind === 'manual') {
            const drag = iconButton('拖动自定义切片', 'drag', () => {});
            drag.className += ' ym-custom-drag';
            drag.setAttribute('draggable', 'true'); drag.draggable = true;
            drag.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
            drag.addEventListener('dragstart', event => { draggingId = entry.id; dragGeneration = scopeGeneration; event.dataTransfer?.setData('text/plain', entry.id); event.stopPropagation(); });
            drag.addEventListener('dragend', () => { draggingId = null; });
            drag.disabled = Boolean(state.busy); top.insertBefore(drag, top.children[0]);
        }
        const edit = iconButton('编辑', 'edit', () => startEdit(entry, card));
        edit.setAttribute('aria-label', `编辑${sourceLabel(entry)}`);
        edit.disabled = entry.kind === 'excerpt' && !memoryText(entry).trim();
        if (entry.source && entry.kind !== 'excerpt' && !entry.origin) {
            const running = state.busy && state.activeEntryId === entry.id;
            const redo = iconButton(running ? '停止总结' : '重新总结', running ? 'stop' : 'refresh', () => {
                const stopping = state.busy && state.activeEntryId === entry.id;
                return dispatch(stopping ? 'stop' : 'redo', { entryId: entry.id, expectedRevision: entry.revision }, stopping ? undefined : redo);
            });
            redo.setAttribute('aria-label', running ? '停止总结' : `重新总结${sourceLabel(entry)}`);
            redo.dataset.ymRedo = entry.id;
            redo.disabled = !running && (Boolean(state.busy) || !state.document?.enabled || Boolean(state.paused) || state.sourceAvailable === false);
            redo.title = !state.document?.enabled ? '请先启用忆幕' : state.sourceAvailable === false ? '原文尚未通过核对' : state.busy ? '正在整理此聊天' : '重新总结';
            fixed.append(redo);
        }
        const remove = iconButton('删除', 'trash', () => entryAction(entry, 'delete', {}, remove));
        remove.setAttribute('aria-label', `删除${sourceLabel(entry)}`);
        const moreActions = el('div', 'ym-more-actions');
        moreActions.hidden = true;
        const more = iconButton(`更多${sourceLabel(entry)}`, 'more', () => {
            const wasOpen = openMenuId === entry.id; closeMore();
            // 菜单横向展开时占掉标题的位置：标题与菜单二选一（窄屏一行放不下两样）。
            if (!wasOpen) { openMenuId = entry.id; card.className = `${card.className} ym-menu-open`; moreActions.hidden = false; more.setAttribute('aria-expanded', 'true'); }
        }); more.dataset.ymMore = ''; more.setAttribute('aria-expanded', 'false');
        const insert = iconButton('插入自定义切片', 'plus', () => openManual(entry.id));
        const use = iconButton(entry.status === 'excluded' ? '取消注入屏蔽' : '将此切片注入屏蔽', entry.status === 'excluded' ? 'eye-off' : 'eye', () => entryAction(entry, entry.status === 'excluded' ? 'restore' : 'exclude', {}, use));
        const up = iconButton('上移切片', 'up', () => {
            const order = orderedEntries(state.document.entries, state.document.entryOrder).filter(item => item.kind !== 'excerpt');
            // 列表最新在上：往上挪就是往更新的方向挪。
            const index = order.findIndex(item => item.id === entry.id); if (index >= 0 && index < order.length - 1) void moveEntry(entry.id, order[index + 2]?.id);
        });
        const down = iconButton('下移切片', 'down', () => {
            const order = orderedEntries(state.document.entries, state.document.entryOrder).filter(item => item.kind !== 'excerpt');
            const index = order.findIndex(item => item.id === entry.id); if (index > 0) void moveEntry(entry.id, order[index - 1].id);
        });
        moreActions.append(edit, insert, use);
        // 从正文发起「关联伴读」（用户 2026-11-17 定的入口）：正文写到两人读了某本书，就在那条记忆上关联，读过的内容记在这一层之后。
        const linkFloor = sourceRanges(entry).reduce((max, range) => Math.max(max, Number(range?.end) || 0), 0);
        if (linkFloor && entry.kind !== 'excerpt') moreActions.append(iconButton('从这里关联伴读', 'link', () => linkFromEntry(linkFloor)));
        // 钉住：永不沉底、固定在上方；不提高带入优先级。已屏蔽或已删除的不能钉住。钉子立起＝钉住，斜 45 度＝没钉。
        if (entry.kind !== 'excerpt' && !['excluded', 'deleted'].includes(entry.status)) {
            const pinning = !entry.pinned;
            const pin = iconButton(entry.pinned ? '取消钉住' : '钉住这条记忆', 'pin', async () => {
                const done = await entryAction(entry, pinning ? 'pin' : 'unpin', {}, pin);
                if (done !== false) onNotice(pinning ? '已钉住，这条记忆常驻为活跃' : '已取消钉住', 'success');
            });
            pin.className += ' ym-pin'; if (entry.pinned) pin.dataset.ymPinned = 'true';
            moreActions.append(pin);
        }
        if (entry.kind === 'manual') moreActions.append(up, down);
        if (canUndoText(entry)) {
            const undo = iconButton('撤回上次修改', 'back', () => entryAction(entry, 'undoText', {}, undo)); moreActions.append(undo);
        }
        if (entry.status === 'invalid' && entry.edited) {
            const keep = iconButton('保留为自定义切片', 'book', () => entryAction(entry, 'keepManual', {}, keep)); moreActions.append(keep);
        }
        moreActions.append(remove);
        actions.append(fixed, moreActions, more); top.append(actions);
        if (editing) {
            card.open = true;
            content.hidden = true;
            top.append(editing.actions);
        }
        if (!existing) {
            card.addEventListener('dragover', event => { if (draggingId && dragGeneration === scopeGeneration && draggingId !== card.dataset.entryId) event.preventDefault(); });
            card.addEventListener('drop', event => { if (draggingId && dragGeneration === scopeGeneration && draggingId !== card.dataset.entryId) { event.preventDefault(); event.stopPropagation(); void moveEntry(draggingId, card.dataset.entryId, { above: true }); draggingId = null; } });
        }
        actions.hidden = Boolean(editing);
        if (entry.candidate) {
            const candidate = el('section', 'ym-candidate');
            candidate.append(el('h4', '', '新版摘要 · 待确认'));
            if (typeof entry.candidate.title === 'string' && entry.candidate.title !== (entry.title || '')) candidate.append(el('p', 'ym-candidate-name', `名称：${entry.candidate.title || '自定义切片'}`));
            candidate.append(el('p', 'ym-memory-text', entry.candidate.text));
            const choice = el('div', 'ym-actions');
            const accept = button('采用候选', () => entryAction(entry, 'acceptCandidate', {}, accept));
            const reject = button('保留原修订', () => entryAction(entry, 'discardCandidate', {}, reject));
            choice.append(accept, reject); candidate.append(choice); content.append(candidate);
        }
        for (const conflict of entry.conflicts || []) {
            const candidate = el('section', 'ym-candidate');
            candidate.append(el('h4', '', '另一份待确认修改'));
            if (typeof conflict.title === 'string' && conflict.title !== (entry.title || '')) candidate.append(el('p', 'ym-candidate-name', `名称：${conflict.title || '自定义切片'}`));
            candidate.append(el('p', 'ym-memory-text', conflict.text));
            const choice = el('div', 'ym-actions');
            const accept = button('采用此版本', () => entryAction(entry, 'acceptConflict', { conflictId: conflict.id }, accept));
            const reject = button('保留已保存版本', () => entryAction(entry, 'discardConflict', { conflictId: conflict.id }, reject));
            choice.append(accept, reject); candidate.append(choice); content.append(candidate);
        }
        return { node: card, signature };
    }
    function startEdit(entry, card) {
        if (edits.has(entry.id)) { edits.get(entry.id).form.querySelector('textarea')?.focus(); return; }
        const text = editableMemoryText(entry);
        if (entry.kind === 'excerpt' && !text.trim()) return;
        closeMore(); card.open = true;
        const form = el('form', 'ym-edit-form'), input = textarea('编辑记忆内容', text);
        const titleInput = entry.kind === 'manual' ? el('input', 'ym-custom-title-input') : null;
        if (titleInput) { titleInput.setAttribute('aria-label', '编辑自定义切片名称'); titleInput.value = entry.title || ''; titleInput.placeholder = '自定义切片'; titleInput.maxLength = MEMORY_TITLE_LIMIT; }
        const save = iconButton('保存修订', 'save', () => form.requestSubmit());
        const finishEdit = () => {
            if (edits.get(entry.id) !== draft) return;
            edits.delete(entry.id);
            const item = cards.get(entry.id);
            if (item) item.signature = null;
            renderEntries();
        };
        const cancel = iconButton('取消编辑', 'close', finishEdit);
        const actions = el('div', 'ym-actions ym-edit-actions'); actions.append(save, cancel);
        actions.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
        if (titleInput) form.append(titleInput);
        form.append(input);
        const draft = { form, entry, actions }; edits.set(entry.id, draft);
        card.querySelector('.ym-memory-content').hidden = true;
        card.querySelector('.ym-memory-head').append(actions);
        card.append(form); input.focus();
        input.addEventListener('input', () => { save.disabled = pendingButtons.has(save) || !input.value.trim(); });
        form.addEventListener('submit', async event => {
            event.preventDefault(); const value = input.value.trim(), title = titleInput?.value.trim(); if (!value) return;
            const edited = editedMemoryValue(value, draft.entry);
            if (titleInput) edited.title = title;
            if (await dispatch('edit', { entryId: entry.id, expectedRevision: draft.entry.revision, ...edited }, save)) {
                if (edits.get(entry.id) !== draft) return;
                if (input.value.trim() === value && titleInput?.value.trim() === title) finishEdit();
                else draft.entry = state.document?.entries.find(item => item.id === entry.id) || draft.entry;
            }
        });
        card.querySelector('.ym-entry-actions')?.setAttribute('hidden', '');
    }
    // 钉住的固定在上方：先从阶段嵌套里取出来，再在整个列表里排到最前。
    const pinnedFirst = groups => groups.map(group => ({ ...group,
        children: group.children.filter(child => !child.pinned) }))
        .sort((a, b) => Number(Boolean(b.entry.pinned)) - Number(Boolean(a.entry.pinned)));
    function renderEntries() {
        const source = groupMemoryEntries(state.document?.entries, state.invalidSourceIds, state.document?.entryOrder);
        const pinned = (state.document?.entries || []).filter(entry => entry.pinned && entry.status === 'active');
        const tree = pinnedFirst([
            ...pinned.filter(entry => !source.some(group => group.entry.id === entry.id && group.entry.kind !== 'stage')).map(entry => ({ entry, children: [] })),
            ...source,
        ]);
        // 倒序分页：钉住的在最前，其余最新的在上，一页 PAGE_SIZE 条；阶段里的细切片同样最新在上。
        // 搜索、筛选或多选时要在全部记忆里找，所以全画、不分页。正在编辑的条目始终保留。
        const pinnedCount = tree.findIndex(group => !group.entry.pinned) < 0 ? tree.length : tree.findIndex(group => !group.entry.pinned);
        const newestFirst = tree.slice(pinnedCount).reverse().map(group => ({ ...group, children: [...group.children].reverse() }));
        const everything = Boolean(search.value.trim()) || filter.value !== 'all' || selecting;
        pageCount = Math.max(1, Math.ceil(newestFirst.length / PAGE_SIZE));
        if (revealId) {
            const at = newestFirst.findIndex(group => group.entry.id === revealId || group.children.some(child => child.id === revealId));
            if (at >= 0) pageNumber = Math.floor(at / PAGE_SIZE) + 1;
            revealId = null;
        }
        pageNumber = Math.min(pageCount, Math.max(1, pageNumber));
        const shownTree = [...tree.slice(0, pinnedCount), ...(everything ? newestFirst : newestFirst.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE))];
        pager.hidden = everything || pageCount <= 1;
        pageInput.value = String(pageNumber); pageTotal.textContent = `/ ${pageCount}`;
        pagePrev.disabled = pageNumber <= 1; pageNext.disabled = pageNumber >= pageCount;
        const entries = shownTree.flatMap(group => [group.entry, ...group.children]);
        const present = new Set();
        const hasEditor = node => [...edits.values()].some(edit => {
            for (let current = edit.form; current; current = current.parentNode) if (current === node) return true;
            return false;
        });
        const place = (node, parent, index) => {
            // A newly created/invalidated stage must not detach a focused fine editor.
            // Its grouping catches up when editing finishes, not in the middle of IME input.
            if (node.isConnected && node.parentNode !== parent && hasEditor(node)) return;
            if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null);
        };
        for (const entry of entries) {
            present.add(entry.id);
            const item = renderCard(entry, cards.get(entry.id));
            cards.set(entry.id, item);
        }
        for (let index = 0; index < shownTree.length; index++) {
            const group = shownTree[index], item = cards.get(group.entry.id);
            place(item.node, list, index);
            if (group.entry.kind !== 'stage') continue;
            let nested = groups.get(group.entry.id);
            if (!nested && group.children.length) {
                const node = el('details', 'ym-stage-children'), title = el('summary'), body = el('div', 'ym-list ym-fine-list');
                node.append(title, body); nested = { node, title, body }; groups.set(group.entry.id, nested); item.node.append(node);
            }
            if (nested) for (let i = 0; i < group.children.length; i++) place(cards.get(group.children[i].id).node, nested.body, i);
        }
        for (const [id, item] of cards) if (!present.has(id)) {
            // A remote deletion must not erase a draft still being edited locally.
            if (hasEditor(item.node)) continue;
            item.node.remove(); cards.delete(id);
        }
        for (const [id, group] of groups) {
            const active = shownTree.some(item => item.entry.id === id && item.children.length > 0);
            const count = group.body.children.length;
            group.title.textContent = `${active ? '记忆切片' : '编辑中的切片'}（${count}）`;
            group.node.hidden = !count;
            if (!active && count && hasEditor(group.node)) group.node.open = true;
            if (!present.has(id) && !hasEditor(group.node)) { group.node.remove(); groups.delete(id); }
        }
        const removed = (state.document?.entries || []).filter(entry => entry.status === 'deleted' && !entry.discarded && !entry.replacedBy)
            .sort((a, b) => (b.deletedRevision || 0) - (a.deletedRevision || 0)).slice(0, 10);
        deleted.hidden = !removed.length;
        deletedTitle.textContent = `已删除的记忆（${removed.length}）`;
        // Quiet re-reads emit the same rows; rebuilding would drop focus from Undo.
        const deletedSignature = JSON.stringify(removed);
        if (deletedBody.dataset.ymSignature !== deletedSignature) {
            deletedBody.dataset.ymSignature = deletedSignature;
            const openDeleted = new Set([...deletedBody.children].filter(item => item.open).map(item => item.dataset.entryId));
            deletedBody.replaceChildren(...removed.map(entry => {
                const item = el('details', 'ym-card ym-memory ym-deleted-entry');
                item.dataset.entryId = entry.id; item.open = openDeleted.has(entry.id);
                const title = el('summary', 'ym-memory-head'), body = el('div', 'ym-memory-content');
                title.append(entryHeading(entry)); appendMemoryText(body, entry);
                const undo = button('撤回', () => entryAction(entry, 'undo', {}, undo), 'ym-undo-tag');
                undo.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
                undo.setAttribute('aria-label', `撤回删除${sourceLabel(entry)}`);
                undo.disabled = !entry.history?.length;
                title.append(undo); item.append(title, body); return item;
            }));
        }
        applyFilter();
    }
    // 把守卫回退代码翻成大白话（为什么没注入 + 怎么办）。只用于「记忆调阅」诊断显示。
    function describeSkip(reason) {
        const map = {
            'text-completion-boundary-unavailable': ['当前连接不是 Chat Completion（对话补全）模式，忆幕无法安全替换原文。', '请在 ST 把 API 切到“Chat Completion”类连接（OpenAI 兼容），文本补全/Text Completion 下忆幕不改写。'],
            'unsupported-tools-or-schema': ['本轮请求带了工具调用 / 函数 / 结构化输出等字段，忆幕不介入以免冲突。', '如非必要，关闭当前预设里的工具调用、函数、Web 搜索或 JSON Schema 后重试。'],
            'custom-prompt-rewrite': ['本轮请求不是普通的对话消息格式，忆幕无法替换原文。', '请确认 ST 的 API 类型是 Chat Completion。'],
            'unsupported-generation': ['续写、代写这类生成不做原文替换。', ''],
            'source-changed': ['准备记忆时聊天内容正在变化，本轮不做原文替换。', '通常下一轮即恢复。'],
            'plan-error': ['生成前整理记忆时出错，本轮没有使用记忆。', '如持续出现请反馈。'],
            'unsupported-message-shape': ['本轮消息结构不被忆幕支持（含非文本内容或额外字段）。', '多为多模态/图片消息，纯文本对话不受影响。'],
            'unsupported-tools': ['本轮上下文含工具消息（tool 角色），忆幕不介入。', '关闭工具调用相关功能后重试。'],
            'memory-does-not-fit': ['可注入的记忆在当前上下文预算内放不下。', '可在忆幕设置里收紧记忆预算，或先做阶段总结压缩体量。'],
            'recent-originals-missing': ['最近若干层原文未能逐字核对（可能刚编辑/翻页/未保存）。', '保存聊天后重新打开忆幕，或等自动核对完成再生成。'],
            'unverified-mapping': ['当前聊天与忆幕记录的原文对不上（编辑/删除/翻页导致）。', '这是安全保护：旧记忆已降级为只读，不会越权删正文。保存后重开忆幕可恢复替换权限。'],
            'unverified-hidden-floors': ['待隐藏楼层未通过核对。', '保存聊天后重新打开忆幕再试。'],
            'context-budget-exceeded': ['按 ST 真实分词复核后仍超出上下文预算。', '收紧记忆预算或压缩阶段总结后重试。'],
            'unknown-context-budget': ['无法读到当前连接的上下文容量。', '在 ST 为该连接正确设置上下文长度后重试。'],
            'unsupported-system-role': ['o1 系列模型的 system 处理方式特殊，忆幕本轮不介入。', '换用普通 Chat Completion 模型即可。'],
            'origin-reverify-failed': ['引用的上游原文在最终核对时不可用或已变化。', '稍后重试；忆幕宁可回退也不注入未经核对的原文。'],
            'source-or-route-changed': ['生成前聊天或连接发生了变化，本轮放弃改写。', '通常下一轮即恢复，无需处理。'],
            'source-unverified': ['生成前，当前聊天原件未能通过核对，本轮没有使用记忆。', '多为聊天正在保存，通常下一轮即恢复；若持续出现，请保存聊天后重新打开忆幕。'],
            'refresh-timeout': ['生成前读取记忆超时，本轮没有使用记忆。', '多为网络或服务器繁忙，通常下一轮即恢复。'],
            'different-route': ['最终请求的模型/渠道与准备时不一致。', '通常下一轮即恢复。'],
        };
        return map[reason] || ['本轮因一次安全守卫回退，未改写请求。', `原因代码：${reason}。如持续出现请反馈。`];
    }
    // 重开 ST 后从本机取回的上一轮记录带时间，避免被当成刚发生的。
    const roundTime = at => { const d = new Date(at), pad = n => String(n).padStart(2, '0'); return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    function updateUsed() {
        const use = state.lastUsed, skip = use ? null : state.lastSkip;
        const signature = JSON.stringify([use, skip, use && !use.entries ? (use.memoryIds || []).map(id => state.document?.entries.find(entry => entry.id === id) || null) : null]);
        if (usedBody.dataset.ymSignature === signature) return;
        usedBody.dataset.ymSignature = signature; usedBody.replaceChildren();
        if (!use) {
            if (!skip) { usedBody.append(el('p', 'ym-muted', '暂无注入记录')); return; }
            const [why, hint] = describeSkip(skip.reason);
            if (skip.offered) {
                // 保底生效：未做原文替换/隐藏旧楼，但记忆已随请求送达模型。
                const headline = el('p', 'ym-skip-head', '本轮以保底方式附加记忆，未隐藏旧楼');
                headline.title = `原因代码：${skip.reason}`; usedBody.append(headline);
                usedBody.append(el('p', 'ym-muted', '记忆已作为附加资料加入本轮请求，但未替换/隐藏旧楼原文。'));
                usedBody.append(el('p', 'ym-muted', why));
                if (hint) usedBody.append(el('p', 'ym-muted', hint));
                return;
            }
            const headline = el('p', 'ym-skip-head', '本轮未改写请求，已回退到 ST 原上下文');
            headline.title = `原因代码：${skip.reason}`; usedBody.append(headline);
            usedBody.append(el('p', 'ym-muted', why));
            if (hint) usedBody.append(el('p', 'ym-muted', hint));
            return;
        }
        // 只留一条总 token；每条只写楼层号与切片名，正文点箭头去记忆页看（用户 2026-12-25）。
        if (Number.isFinite(use.tokens)) usedBody.append(el('p', 'ym-muted', `本次注入约 ${use.tokens} token${use.semantic ? ' · 向量参与排序' : ''}${use.rerank ? ' · 已重排' : ''}`));
        if (!use.semantic && use.semanticNote) usedBody.append(el('p', 'ym-muted', `向量未参与：${use.semanticNote}`));
        if (!use.rerank && use.rerankNote) usedBody.append(el('p', 'ym-muted', `重排未参与：${use.rerankNote}`));
        const usedEntries = use.entries || (use.memoryIds || []).map(id => state.document?.entries.find(entry => entry.id === id)).filter(Boolean);
        for (const entry of usedEntries) {
            const item = el('div', 'ym-used-entry');
            const head = el('div', 'ym-used-head');
            head.append(usedHeading(entry));
            // 这一条这一轮的相似度与重排分数（有才显示）。
            const hit = use.scores?.[entry.id];
            if (hit) head.append(el('small', 'ym-used-score', [Number.isFinite(hit.semantic) ? `相似 ${hit.semantic.toFixed(2)}` : '', Number.isFinite(hit.rerank) ? `重排 ${hit.rerank.toFixed(2)}` : ''].filter(Boolean).join(' · ')));
            if (entry.id) head.append(iconButton('在记忆里查看此条', 'back', () => {
                search.value = ''; filter.value = 'all'; revealId = entry.id; syncFilter(); renderEntries(); applyFilter();
                navigate('memory');
                (document.defaultView?.requestAnimationFrame?.bind(document.defaultView) || (fn => setTimeout(fn, 0)))(() => {
                    const target = cards.get(entry.id)?.node;
                    if (!target) return;
                    // 定位到的那一条连同它所在的阶段一起展开，再渐隐渐显两次，好认出是哪一条。
                    for (let node = target; node && node !== list; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
                    target.scrollIntoView({ block: 'center' });
                    target.focus?.();
                    target.classList.remove('ym-located'); void target.offsetWidth; target.classList.add('ym-located');
                    target.addEventListener('animationend', () => target.classList.remove('ym-located'), { once: true });
                });
            }, 'ym-jump'));
            item.append(head);
            usedBody.append(item);
        }
    }
    function render(nextState) {
        if (destroyed) return;
        state = nextState || {};
        const key = JSON.stringify(state.snapshot?.binding || null);
        if (key !== scopeKey) {
            scopeKey = key; scopeGeneration++; limitEdit = null;
            if (stateShown === 'letters') showState(previousState);
            for (const item of cards.values()) item.node.remove();
            cards.clear(); edits.clear(); groups.clear(); settingDraft.clear(); settingsDraftRevision = null; settingsSaveFailed = false;
            clearTimeout(settingsTimer); settingsTimer = null;
            stageForm.hidden = true; stageButton.setAttribute('aria-expanded', 'false'); includeCustom = false; stageCustom.setAttribute('aria-pressed', 'false');
            stageRequest = null; stageFormGeneration++;
            manualForm.hidden = true; manualInput.value = ''; manualTitle.value = ''; localError = ''; manualAfterId = null; draggingId = null; closeMore();
            // 换聊天或重新打开：清掉用户填的范围，重算灰字占位。
            summarizeStart.value = ''; summarizeEnd.value = ''; summarizeNotice.hidden = true;
            syncManualDefault({ force: true });
            for (const card of toolCards.values()) setToolOpen(card, false);
            search.value = ''; filter.value = 'all'; pageScroll.clear(); pageFocus.clear(); pageNumber = 1; setSelecting(false);
            // Backup browsing is account-scoped; other pages belong to the opened chat.
            currentPage = 'overview';
            scroller.scrollTop = 0;
        }
        syncManualDefault();
        chatName.textContent = state.snapshot?.name || '请选择一个聊天打开';
        shortcutToggle.checked = state.ui?.showShortcut === true;
        story.render(state);
        companion.render(state);
        backup.render(state);
        updateStatus(); updateControls(); updateSettings(); renderEntries(); updateOverview(); retrieval.render(state); variablesView.render(state); recollectView.render(state); daysView.render(state); lettersView.render(state); syncStateBar(); updateNavigation();
        if (!stageForm.hidden) updateStageRange();
        updateUsed(); updateSelection(); syncFilter(); manage.render(state); heart.update();
    }
    function open() {
        if (destroyed || opened) return;
        theme.sync(); navigation.refresh(); Promise.resolve(versionBadge.check?.()).then(() => { if (!destroyed) updateStatus(); }).catch(() => {});
        returnFocus = document.activeElement;
        opened = true;
        backdrop.hidden = false;
        backdrop.setAttribute('data-open', '');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('open', '');
        closeButton.focus();
    }
    function close() {
        if (!opened) return;
        opened = false;
        if (stateShown === 'letters') showState(previousState);
        dialog.removeAttribute('open');
        backdrop.removeAttribute('data-open');
        backdrop.hidden = true;
        if (returnFocus?.isConnected) returnFocus.focus();
    }
    dialog.addEventListener('click', event => {
        if (openMenuId && !event.target.closest?.('.ym-entry-actions')) closeMore();
        if (event.target === dialog) close();
    });
    // 捕获阶段：管理页的小按钮会拦住冒泡，这里要在它们之前知道点到了哪里，好把「更多」收回。
    dialog.addEventListener('click', event => manage.clickedAt(event.target), true);
    dialog.addEventListener('keydown', event => {
        const ownerDialog = event.target.closest?.('dialog');
        if (ownerDialog && ownerDialog !== dialog) return;
        if (event.key === 'Escape' && openMenuId) { event.preventDefault(); event.stopPropagation(); closeMore(); return; }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (pageParents[currentPage]) navigate(pageParents[currentPage]); else close(); }
        if (event.key === 'Tab') {
            const focusable = [...dialog.querySelectorAll('button,input,textarea,select,summary,a[href],[tabindex="0"]')].filter(node => {
                if (node.disabled || node.closest('[hidden]')) return false;
                for (let parent = node.parentElement; parent && parent !== dialog; parent = parent.parentElement) {
                    if (parent.tagName === 'DETAILS' && !parent.open && node.closest('summary')?.parentElement !== parent) return false;
                }
                return true;
            });
            if (!focusable.length) return;
            const first = focusable[0], last = focusable.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
    });
    return {
        render, open, close, isOpen: () => opened, showLetters, heart,
        destroy() { if (destroyed) return; close(); destroyed = true; scopeGeneration++; clearTimeout(settingsTimer); clearTimeout(deleteTimer); letterApiView?.destroy(); manage.destroy(); heart.destroy(); variablesView.destroy(); recollectView.destroy(); daysView.destroy(); lettersView.destroy(); unsubscribeRetrieval(); theme.destroy(); navigation.destroy(); versionBadge.destroy(); promptView.destroy(); contextRulesView.destroy(); apiView?.destroy(); story.destroy(); backup.destroy(); retrieval.destroy(); backdrop.remove(); dialog.remove(); cards.clear(); edits.clear(); groups.clear(); },
    };
}

export function mountEntries(onOpen, { document = globalThis.document } = {}) {
    const owned = [], observers = [];
    let disposed = false;
    function make(id, label, className) {
        // This module owns these IDs only, not host or Qianmu nodes.
        document.getElementById(id)?.remove();
        const node = document.createElement(label ? 'a' : 'button');
        node.id = id; node.className = className;
        if (label) { node.tabIndex = 0; node.setAttribute('role', 'button'); }
        else node.type = 'button';
        node.setAttribute('aria-label', '忆幕'); node.title = '忆幕';
        const glyph = document.createElement('span'); glyph.className = `ym-logo${label ? ' extensionsMenuExtensionButton' : ''}`; glyph.setAttribute('aria-hidden', 'true');
        node.append(glyph);
        if (label) { const text = document.createElement('span'); text.textContent = label; node.append(text); }
        node.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            if (id === 'yimu-menu-entry') {
                const options = document.getElementById('options');
                if (options && document.defaultView?.getComputedStyle(options).display !== 'none') document.getElementById('options_button')?.click();
            }
            onOpen?.();
        });
        if (label) node.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); node.click(); }
        });
        owned.push(node); return node;
    }
    const menu = document.querySelector('#options .options-content') || document.getElementById('options');
    if (menu) {
        const entry = make('yimu-menu-entry', '忆幕', 'ym-menu-entry interactable');
        const qianmu = menu.querySelector('[data-qm-st-menu="true"]');
        if (qianmu) menu.insertBefore(entry, qianmu.nextSibling); else menu.append(entry);
        // Qianmu may finish its own lazy initialization after this extension.
        // Watch only this menu's direct children, not chat messages or the whole page.
        const Observer = document.defaultView?.MutationObserver;
        if (Observer) {
            const observer = new Observer(() => {
                if (!entry.isConnected) return;
                const anchor = menu.querySelector('[data-qm-st-menu="true"]');
                if (anchor && anchor.nextSibling !== entry) menu.insertBefore(entry, anchor.nextSibling);
            });
            observer.observe(menu, { childList: true }); observers.push(observer);
        }
    }
    const send = document.getElementById('send_but');
    const sendParent = document.getElementById('rightSendForm');
    const shortcut = sendParent ? make('yimu-send-entry', '', 'ym-send-entry interactable') : null;
    if (shortcut) { shortcut.hidden = true; sendParent.insertBefore(shortcut, send?.parentElement === sendParent ? send : null); }
    const dispose = () => { disposed = true; for (const observer of observers) observer.disconnect(); for (const node of owned) node.remove(); };
    dispose.update = (preferences = {}, state = {}) => {
        if (disposed || !shortcut) return;
        const status = shortcutStatus(state);
        shortcut.hidden = preferences.showShortcut !== true;
        shortcut.dataset.ymState = status.tone;
        const busy = Boolean(state.busy && /正在(?:整理|重试|核对)/.test(String(state.status || '')));
        // 「总结中」的呼吸跟着当前主题的强调色走：开始呼吸时从千幕面板（或其悬浮入口）读一次强调色，读不到用 ST 主题的引用色。
        if (busy && shortcut.dataset.ymBusy !== 'true') {
            let accent = '';
            try {
                const source = ['story-director-modal', 'story-director-float'].map(id => document.getElementById(id)).find(Boolean);
                const style = source && document.defaultView?.getComputedStyle?.(source);
                accent = String(style?.getPropertyValue('--qm-accent') || style?.getPropertyValue('--sd-accent') || '').trim();
            } catch { accent = ''; }
            if (accent) shortcut.style?.setProperty?.('--ym-entry-accent', accent); else shortcut.style?.removeProperty?.('--ym-entry-accent');
        }
        shortcut.dataset.ymBusy = String(busy);
        shortcut.title = `忆幕：${status.message}`;
        shortcut.setAttribute('aria-label', `忆幕：${status.message}`);
    };
    dispose.update();
    return dispose;
}
