import { createYimuIcon } from './icons.mjs';
import { shownFloor } from './contract.mjs';
import { vectorDimensions, VECTOR_LIMITS } from './vector-contract.mjs';

// The retrieval page is deliberately a review surface, not a second memory store.
// It exposes optional retrieval enhancements without creating a second memory store.
export function mountRetrievalView({ document = globalThis.document, vectorApi = null, onToggleVector = null, onToggleRerank = null, onVectorAction = null, onNotice = () => {},
    saveFile = null } = {}) {
    if (!document?.createElement) throw new TypeError('忆幕检索页缺少文档容器');
    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const input = (label, type = 'text') => {
        const node = el('input'); node.type = type; node.setAttribute('aria-label', label); node.autocomplete = 'off';
        return node;
    };
    const field = (label, node) => {
        const row = el('label', 'ym-field'); row.append(el('span', '', label), node); return row;
    };
    const runButton = (label, glyph, action, iconOnly = false) => {
        const node = el('button', `ym-button${iconOnly ? ' ym-icon-button' : ''}`); node.type = 'button';
        node.setAttribute('aria-label', label); node.title = label;
        if (glyph) node.append(createYimuIcon(glyph, { document }));
        if (!iconOnly) node.append(el('span', '', label));
        node.addEventListener('click', () => { void action(); });
        return node;
    };
    const options = (node, items, value) => {
        const signature = JSON.stringify(items);
        if (node._ymOptions !== signature) {
            node.replaceChildren(...items.map(([id, label]) => { const option = el('option', '', label); option.value = id; return option; }));
            node._ymOptions = signature;
        }
        node.value = value;
    };
    const root = el('section', 'ym-retrieval-page');

    // 检查链路：三个节点连成一条线，颜色与形状说状态；正常时不写字，有问题才在下面各出一行。
    const statusCard = el('section', 'ym-card ym-retrieval-status-card'); statusCard.setAttribute('aria-label', '检查链路');
    const chain = el('ol', 'ym-retrieval-chain'), issues = el('div', 'ym-retrieval-issues'); issues.setAttribute('role', 'status');
    const issueLine = () => {
        const node = el('button', 'ym-retrieval-issue'); node.type = 'button'; node.hidden = true;
        node.setAttribute('aria-expanded', 'false');
        node.addEventListener('click', () => { node.setAttribute('aria-expanded', String(node.getAttribute('aria-expanded') !== 'true')); });
        return node;
    };
    const showIssue = (node, textValue, tone) => {
        if (node.textContent !== textValue) { node.textContent = textValue; node.setAttribute('aria-expanded', 'false'); }
        node.dataset.tone = tone; node.hidden = !textValue;
    };
    const steps = new Map();
    for (const [id, title] of [['lexical', '关键词'], ['vector', '向量'], ['rerank', '重排']]) {
        const step = el('li', 'ym-retrieval-step'), dot = el('span', 'ym-retrieval-dot'), issue = issueLine();
        dot.setAttribute('aria-hidden', 'true');
        step.append(dot, el('span', 'ym-retrieval-step-name', title));
        chain.append(step); issues.append(issue); steps.set(id, { step, title, issue });
    }
    statusCard.append(chain, issues);
    const TONE_TEXT = { ready: '正常', planned: '未参与', error: '出错', off: '未启用' };
    const setStep = (id, tone, detail = '', issueText = '') => {
        const { step, title, issue } = steps.get(id);
        step.dataset.tone = tone; step.title = detail || TONE_TEXT[tone];
        step.setAttribute('aria-label', `${title}：${detail || TONE_TEXT[tone]}`);
        showIssue(issue, issueText ? `${title}：${issueText}` : '', tone);
    };

    // 向量索引：条数与状态就是标题；同步、重建、导出导入、清空收在「更多」里，点开向下展开。
    const indexCard = el('section', 'ym-card ym-retrieval-index-card'); indexCard.setAttribute('aria-label', '向量索引');
    const indexHeading = el('div', 'ym-retrieval-card-heading');
    const indexBadge = el('span', 'ym-retrieval-badge');
    const chatToggle = input('这个聊天用向量', 'checkbox'); chatToggle.className = 'ym-switch';
    const indexCount = el('h3', 'ym-retrieval-index-count');
    const indexTitle = el('div', 'ym-retrieval-index-title'); indexTitle.append(indexCount, indexBadge);
    const moreButton = runButton('更多向量操作', 'more', () => {
        const open = indexActions.hidden;
        indexActions.hidden = !open; moreButton.setAttribute('aria-expanded', String(open));
    }, true);
    moreButton.setAttribute('aria-expanded', 'false');
    const indexTools = el('div', 'ym-retrieval-index-tools'); indexTools.append(moreButton, chatToggle);
    indexHeading.append(indexTitle, indexTools);
    const indexBar = el('div', 'ym-retrieval-index-bar'), indexFill = el('span'); indexBar.append(indexFill);
    const indexIssue = issueLine();
    const indexActions = el('div', 'ym-retrieval-index-actions'); indexActions.hidden = true;
    let indexBusy = false, lastState = {};
    const act = async (type, payload) => {
        if (!onVectorAction || indexBusy) return undefined;
        indexBusy = true; render(lastState);
        try { return await onVectorAction(type, payload); }
        catch (error) { onNotice(error?.message || '向量操作没有完成', 'error'); return undefined; }
        finally { indexBusy = false; render(lastState); }
    };
    const download = saveFile || ((name, textValue) => {
        const url = globalThis.URL.createObjectURL(new globalThis.Blob([textValue], { type: 'application/json' })), anchor = el('a');
        anchor.href = url; anchor.download = name; anchor.style.display = 'none';
        document.body.append(anchor); anchor.click(); anchor.remove();
        setTimeout(() => globalThis.URL.revokeObjectURL(url), 1000);
    });
    const importFile = input('导入向量文件', 'file'); importFile.accept = '.json,application/json'; importFile.hidden = true;
    importFile.addEventListener('change', async () => {
        const file = importFile.files?.[0]; if (!file) return;
        let data;
        try { data = JSON.parse(await file.text()); } catch { onNotice('这不是忆幕导出的向量文件', 'error'); return; }
        finally { importFile.value = ''; }
        await act('vectorImport', { data });
    });
    const syncButton = runButton('同步', 'refresh', () => act('vectorSync'));
    const rebuildButton = runButton('重建', 'rebuild', () => act('vectorRebuild'));
    const clearButton = runButton('清空', 'trash', () => act('vectorClear'));
    const exportButton = runButton('导出', 'download', async () => {
        const data = await act('vectorExport');
        if (!data?.items) return;
        download(`忆幕向量-${String(data.chat || '聊天').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}.json`, JSON.stringify(data));
        onNotice(`已导出 ${Object.keys(data.items).length} 条向量`, 'success');
    });
    const importButton = runButton('导入', 'upload', () => { if (!importFile.disabled) importFile.click(); });
    clearButton.className += ' ym-retrieval-clear';
    indexActions.append(syncButton, rebuildButton, exportButton, importButton, clearButton, importFile);
    indexCard.append(indexHeading, indexBar, indexIssue, indexActions);
    chatToggle.addEventListener('change', async () => {
        const on = chatToggle.checked;
        if (await act('vectorChat', { off: !on }) === undefined) chatToggle.checked = !on;
    });
    const INDEX_BADGE = { ready: ['已同步', 'ready'], partial: ['部分同步', 'planned'], syncing: ['同步中', 'planned'], empty: ['未同步', 'planned'], idle: ['未同步', 'planned'],
        unconfigured: ['未配置', 'off'], off: ['未启用', 'off'], error: ['出错', 'error'] };

    const waitInput = input('生成前等待向量（秒）', 'number');
    waitInput.min = '1'; waitInput.max = '10'; waitInput.step = '1';
    waitInput.addEventListener('change', async () => {
        if (!vectorApi?.updateSemanticWait) return;
        const value = waitInput.value.trim();
        try { await vectorApi.updateSemanticWait(value === '' ? '' : Math.trunc(Number(value))); waitInput.removeAttribute('aria-invalid'); }
        catch (error) { waitInput.setAttribute('aria-invalid', 'true'); waitInput.title = error.message; }
    });

    const timeoutCard = el('section', 'ym-card ym-retrieval-vector-card ym-retrieval-timeout-card');
    const timeoutHeading = el('div', 'ym-retrieval-card-heading');
    timeoutHeading.append(el('h3', '', '候选请求超时'));
    const timeoutInput = input('候选请求超时（秒）', 'number');
    timeoutInput.min = '5'; timeoutInput.max = '60'; timeoutInput.step = '1';
    const timeoutRow = el('label', 'ym-retrieval-timeout-field');
    timeoutRow.append(timeoutInput, el('span', 'ym-retrieval-unit', '秒'));
    timeoutInput.addEventListener('change', async () => {
        if (!vectorApi?.updateRetrievalTimeout) return;
        const value = timeoutInput.value.trim();
        try { await vectorApi.updateRetrievalTimeout(value === '' ? '' : Math.trunc(Number(value))); timeoutInput.removeAttribute('aria-invalid'); }
        catch (error) { timeoutInput.setAttribute('aria-invalid', 'true'); timeoutInput.title = error.message; }
    });
    timeoutHeading.append(timeoutRow);
    timeoutCard.append(timeoutHeading);
    const waitHeading = el('div', 'ym-retrieval-card-heading');
    const waitRow = el('label', 'ym-retrieval-timeout-field');
    waitRow.append(waitInput, el('span', 'ym-retrieval-unit', '秒'));
    waitHeading.append(el('h3', '', '生成前等待向量'), waitRow);
    timeoutCard.append(waitHeading);

    const providerCard = ({ kind, title, toggleLabel, read, update, savePreset, loadPreset, deletePreset, testConnection, fetchModels }) => {
        const card = el('section', 'ym-card ym-retrieval-vector-card ym-retrieval-provider');
        const heading = el('div', 'ym-retrieval-card-heading');
        const cardTitle = el('h3', '', title);
        const toggle = input(toggleLabel, 'checkbox'); toggle.className = 'ym-switch';
        heading.append(cardTitle, toggle);

        const preset = document.createElement('select'); preset.setAttribute('aria-label', `${title}预设`);
        const removePreset = runButton(`删除${title}预设`, 'trash', async () => {
            if (!preset.value || !deletePreset) return;
            try { await deletePreset(preset.value); onNotice('预设已删除', 'success'); }
            catch (error) { onNotice(error?.message || '预设未删除', 'error'); }
        }, true);
        const presetRow = el('div', 'ym-api-preset-row'); presetRow.append(preset, removePreset);

        const url = input('API URL', 'url');
        url.placeholder = 'https://example.com/v1';
        const key = input('API Key', 'password'); key.autocomplete = 'new-password';
        key.placeholder = '输入 API Key';
        const keyVisibility = runButton('显示 API Key', 'eye', () => {
            const visible = key.type === 'password';
            key.type = visible ? 'text' : 'password';
            keyVisibility.replaceChildren(createYimuIcon(visible ? 'eye-off' : 'eye', { document }));
            keyVisibility.setAttribute('aria-label', visible ? '隐藏 API Key' : '显示 API Key');
            keyVisibility.title = keyVisibility.getAttribute('aria-label');
        }, true);
        const keyControl = el('div', 'ym-password-control');
        keyControl.append(key, keyVisibility);
        const model = document.createElement('select'); model.setAttribute('aria-label', '模型');
        let modelChoices = [], renderCard = () => {};
        const topN = kind === 'rerank' ? input('保留候选数', 'number') : null;
        if (topN) { topN.min = '1'; topN.max = '64'; topN.step = '1'; }
        // 维度：按当前型号列出它支持的几档，也可以自己填。选「默认」时请求里不带这一项。
        const size = kind === 'vector' ? document.createElement('select') : null, customSize = size ? input('自定义维度', 'number') : null;
        let customOpen = false;
        if (size) {
            size.setAttribute('aria-label', '维度');
            customSize.min = '1'; customSize.max = String(VECTOR_LIMITS.dimensions); customSize.step = '1';
        }
        const sizeControl = size ? el('div', 'ym-retrieval-dimension') : null;
        sizeControl?.append(size, customSize);
        const fields = el('div', 'ym-retrieval-provider-fields');
        fields.append(field('API URL', url), field('API Key', keyControl), field('模型', model));
        if (sizeControl) fields.append(field('维度', sizeControl));
        if (topN) fields.append(field('保留候选数', topN));

        const actions = el('div', 'ym-api-actions');
        let saveNameRow = null, saveName = null, editingPreset = '', savingPreset = false;
        const save = runButton('保存预设', 'save', () => {
            if (!saveNameRow) return;
            const config = read?.() || {};
            saveName.value = config.presets?.find(item => item.id === editingPreset)?.name || config.model || '';
            saveNameRow.hidden = false; saveName.focus();
        });
        const test = runButton('测试连接', 'link', async () => {
            if (!testConnection) return;
            try {
                const result = await testConnection();
                const facts = [result?.dimensions ? `${result.dimensions} 维` : '', Number.isFinite(result?.ms) ? `${(result.ms / 1000).toFixed(1)} 秒` : ''].filter(Boolean);
                if (result?.requested) onNotice(`连接可用，但接口没按 ${result.requested} 维返回，实际 ${result.dimensions} 维`, 'warning');
                else onNotice(facts.length ? `连接可用（${facts.join('，')}）` : '连接可用', 'success');
            }
            catch (error) { onNotice(error?.message || '连接不可用', 'error'); }
        });
        const fetch = runButton('拉取模型', 'refresh', async () => {
            if (!fetchModels) return;
            try {
                const models = await fetchModels();
                modelChoices = Array.isArray(models) ? models : [];
                renderCard(read?.() || {});
                onNotice(modelChoices.length ? `已获取 ${modelChoices.length} 个模型` : '未获取到模型', modelChoices.length ? 'success' : 'warning');
            } catch (error) { onNotice(error?.message || '模型列表获取失败', 'error'); }
        });
        actions.append(test, fetch, save);
        saveName = input(`${title}预设名称`);
        const saveConfirm = runButton('确认保存预设', 'check', async () => {
            if (savingPreset || !savePreset) return;
            savingPreset = true; saveConfirm.disabled = true;
            try { await savePreset(saveName.value); saveNameRow.hidden = true; onNotice('预设已保存', 'success'); renderCard(read?.() || {}); }
            catch (error) { onNotice(error?.message || '预设未保存', 'error'); }
            finally { savingPreset = false; saveConfirm.disabled = false; }
        }, true);
        const saveCancel = runButton('取消保存预设', 'close', () => { saveNameRow.hidden = true; }, true);
        saveNameRow = el('div', 'ym-api-preset-name'); saveNameRow.append(saveName, saveConfirm, saveCancel); saveNameRow.hidden = true;

        const updateField = async (node, keyName) => {
            if (!update) return;
            try { await update({ [keyName]: node.type === 'number' ? Math.trunc(Number(node.value)) : node.value.trim() }); node.removeAttribute('aria-invalid'); }
            catch (error) { node.setAttribute('aria-invalid', 'true'); node.title = error.message; }
        };
        for (const [node, keyName] of [[url, 'apiUrl'], [key, 'apiKey'], ...(topN ? [[topN, 'topN']] : [])]) {
            node.addEventListener('change', () => { void updateField(node, keyName); });
        }
        model.addEventListener('change', () => { customOpen = false; void updateField(model, 'model'); });
        size?.addEventListener('change', () => {
            customOpen = size.value === 'custom';
            if (customOpen) { renderCard(read?.() || {}); customSize.focus(); return; }
            customSize.value = size.value; void updateField(customSize, 'dimensions');
        });
        customSize?.addEventListener('change', () => { if (customSize.value.trim()) void updateField(customSize, 'dimensions').then(() => { if (customSize.getAttribute('aria-invalid') !== 'true') customOpen = false; renderSize(read?.() || {}); }); });
        const renderSize = config => {
            if (!size) return;
            const known = vectorDimensions(config.model), current = config.dimensions || 0;
            const custom = customOpen || current > 0 && !known.options.includes(current);
            options(size, [['0', known.fallback ? `默认（${known.fallback}）` : '默认'], ...known.options.map(value => [String(value), String(value)]), ['custom', '自定义']], custom ? 'custom' : String(current));
            customSize.hidden = !custom;
            if (document.activeElement !== customSize && customSize.getAttribute('aria-invalid') !== 'true') customSize.value = current ? String(current) : '';
            size.disabled = customSize.disabled = !update;
        };
        preset.addEventListener('change', () => {
            if (!preset.value || !loadPreset) return;
            void loadPreset(preset.value).then(() => renderCard(read?.() || {})).catch(error => onNotice(error?.message || '预设未载入', 'error'));
        });

        card.append(heading, presetRow, fields, actions, saveNameRow);
        renderCard = (config = {}) => {
            const modelItems = [['', modelChoices.length ? '选择模型' : '先拉取模型列表']];
            if (config.model && !modelChoices.includes(config.model)) modelItems.push([config.model, config.model]);
            modelItems.push(...modelChoices.map(value => [value, value]));
            options(model, modelItems, config.model || '');
            model.disabled = !update;
            renderSize(config);
            if (config.selectedPreset) editingPreset = config.selectedPreset;
            options(preset, Array.isArray(config.presets) ? [['', '载入预设'], ...config.presets.map(item => [item.id, item.name])] : [['', '载入预设']], config.selectedPreset || '');
            for (const [node, value] of [[url, config.apiUrl], [key, config.apiKey], ...(topN ? [[topN, config.topN]] : [])]) {
                if (document.activeElement !== node) node.value = value === undefined ? '' : String(value);
                node.disabled = !update; node.removeAttribute('aria-invalid');
            }
            preset.disabled = !loadPreset; removePreset.disabled = !deletePreset || !config.selectedPreset;
            test.disabled = !testConnection; fetch.disabled = !fetchModels; save.disabled = !savePreset;
            saveName.disabled = !savePreset; saveConfirm.disabled = !savePreset || savingPreset; saveCancel.disabled = !savePreset;
        };
        return {
            card, toggle,
            render(config = {}) {
                renderCard(config);
            },
        };
    };

    const vector = providerCard({ kind: 'vector', title: '向量', toggleLabel: '启用向量',
        read: () => vectorApi?.vectorRead?.() || {}, update: vectorApi?.updateVector, savePreset: vectorApi?.saveVectorPreset,
        loadPreset: vectorApi?.loadVectorPreset, deletePreset: vectorApi?.deleteVectorPreset,
        testConnection: vectorApi?.testVectorConnection, fetchModels: vectorApi?.fetchVectorModels });
    const rerank = providerCard({ kind: 'rerank', title: '重排', toggleLabel: '启用重排',
        read: () => vectorApi?.rerankRead?.() || {}, update: vectorApi?.updateRerank, savePreset: vectorApi?.saveRerankPreset,
        loadPreset: vectorApi?.loadRerankPreset, deletePreset: vectorApi?.deleteRerankPreset,
        testConnection: vectorApi?.testRerankConnection, fetchModels: vectorApi?.fetchRerankModels });
    vector.toggle.addEventListener('change', async () => {
        const enabled = vector.toggle.checked;
        try { await onToggleVector?.(enabled); } catch { vector.toggle.checked = !enabled; }
    });
    rerank.toggle.addEventListener('change', async () => {
        const enabled = rerank.toggle.checked;
        try { await onToggleRerank?.(enabled); } catch { rerank.toggle.checked = !enabled; }
    });

    const candidatesCard = el('section', 'ym-card ym-retrieval-candidates');
    const candidatesTitle = el('h3', '', '最近一次候选');
    const candidatesList = el('div', 'ym-retrieval-candidate-list');
    const candidatesEmpty = el('p', 'ym-retrieval-empty', '暂无候选记录');
    candidatesCard.append(candidatesTitle, candidatesList, candidatesEmpty);
    root.append(indexCard, statusCard, vector.card, rerank.card, timeoutCard, candidatesCard);

    // 总结那一轮的候选发现结果：一行一句，后面跟服务商的原话。
    const DETAILS = {
        vector: { ready: '已接入候选发现', skipped: '关键词候选已满，本批没取向量', error: '向量请求失败，已回退关键词召回' },
        rerank: { ready: '已接入排序', error: '重排请求失败，保留原顺序' },
    };
    const sourceText = candidate => {
        const start = Number.isSafeInteger(candidate?.start) ? candidate.start : null;
        const end = Number.isSafeInteger(candidate?.end) ? candidate.end : null;
        return start === null ? '来源范围未知' : `第 ${shownFloor(start)}–${shownFloor(end ?? start)} 层`;
    };
    function render(state = {}) {
        lastState = state;
        const retrieval = state.retrieval || {};
        const index = state.vectorIndex || {}, hasChat = Boolean(state.document), vectorConfig = vectorApi?.vectorRead?.() || {};
        const chatOff = hasChat && vectorApi?.vectorChatOff?.(state.document.binding) === true;
        const [badgeText, badgeTone] = INDEX_BADGE[chatOff ? 'off' : index.status] || INDEX_BADGE.idle;
        indexBadge.textContent = badgeText; indexBadge.dataset.tone = badgeTone; indexBadge.hidden = !hasChat;
        const total = Number.isSafeInteger(index.total) ? index.total : 0, indexed = Math.min(total, Number.isSafeInteger(index.indexed) ? index.indexed : 0);
        indexCount.textContent = hasChat ? `已向量化 ${indexed}／${total}` : '未打开聊天';
        indexFill.style.width = `${total ? Math.round(indexed / total * 100) : 0}%`;
        indexBar.hidden = !hasChat || chatOff || !indexed && !index.syncing || indexed >= total;
        indexBadge.title = [index.model || vectorConfig.model, index.dims ? `${index.dims} 维` : ''].filter(Boolean).join(' · ');
        showIssue(indexIssue, !hasChat || chatOff ? '' : index.error || (index.refused ? `${index.refused} 条被接口拒收` : ''), index.error ? 'error' : 'planned');
        if (document.activeElement !== chatToggle) chatToggle.checked = hasChat && !chatOff;
        const usable = hasChat && Boolean(onVectorAction) && !indexBusy, configured = Boolean(vectorConfig.apiUrl && vectorConfig.model);
        chatToggle.disabled = !usable;
        syncButton.disabled = rebuildButton.disabled = !usable || !configured || index.syncing === true;
        clearButton.disabled = exportButton.disabled = !usable || !indexed;
        importButton.disabled = importFile.disabled = !usable;
        const waitConfig = vectorApi?.semanticWaitRead?.() || { seconds: 3 };
        if (document.activeElement !== waitInput) waitInput.value = String(waitConfig.seconds ?? 3);
        waitInput.disabled = !vectorApi?.updateSemanticWait; waitInput.removeAttribute('aria-invalid');
        const timeoutConfig = vectorApi?.retrievalTimeoutRead?.() || { seconds: 15 };
        if (document.activeElement !== timeoutInput) timeoutInput.value = String(timeoutConfig.seconds ?? 15);
        timeoutInput.disabled = !vectorApi?.updateRetrievalTimeout;
        timeoutInput.removeAttribute('aria-invalid');
        vector.render(vectorApi?.vectorRead?.() || {});
        rerank.render(vectorApi?.rerankRead?.() || {});
        vector.toggle.checked = Boolean(state.document?.settings?.vectorEnabled ?? state.defaults?.values?.vectorEnabled) && Boolean(state.document);
        vector.toggle.disabled = !state.document;
        rerank.toggle.checked = Boolean(state.document?.settings?.rerankEnabled ?? state.defaults?.values?.rerankEnabled) && Boolean(state.document);
        rerank.toggle.disabled = !state.document;

        setStep('lexical', hasChat ? 'ready' : 'off', hasChat ? '' : '未打开聊天');
        // 向量、重排说的是眼下的实际状态：开没开、接口填没填、上一轮生成用没用上（没用上时是什么原因）。
        const use = state.lastUsed || null, rerankConfig = vectorApi?.rerankRead?.() || {};
        const vectorEnabled = Boolean(state.document?.settings?.vectorEnabled ?? state.defaults?.values?.vectorEnabled ?? true);
        const rerankEnabled = Boolean(state.document?.settings?.rerankEnabled ?? state.defaults?.values?.rerankEnabled);
        const facts = {
            vector: { on: vectorEnabled && !chatOff, ready: configured, used: use?.semantic === true, note: use?.semanticNote || '', error: index.status === 'error' ? index.error || '向量请求失败' : '' },
            rerank: { on: rerankEnabled, ready: Boolean(rerankConfig.apiUrl && rerankConfig.model), used: use?.rerank === true, note: use?.rerankNote || '', error: '' },
        };
        steps.get('vector').step.dataset.active = String(hasChat && index.syncing === true);
        for (const id of ['vector', 'rerank']) {
            const { on, ready, used, note, error } = facts[id], summary = retrieval[id]?.status;
            // 没开的不翻旧账；开着的，总结时出的错最要紧，先说；其次是上一轮生成用没用上；再其次是总结那一轮的结果；都没有就说眼下的状态。
            if (!hasChat) setStep(id, 'off', '未打开聊天');
            else if (!on) setStep(id, 'off');
            else if (summary === 'error') {
                const reason = typeof retrieval[id]?.reason === 'string' ? retrieval[id].reason : '';
                setStep(id, 'error', DETAILS[id].error, reason ? `${DETAILS[id].error}（${reason}）` : DETAILS[id].error);
            }
            // 向量默认就开着，没填接口等于没用，索引卡的标签已写「未配置」；重排是自己打开的，没填要说。
            else if (!ready) setStep(id, id === 'vector' ? 'off' : 'planned', '接口未填', id === 'vector' ? '' : '接口未填');
            // 同步出错的原话已写在上面的索引卡里，这里只变色。
            else if (error) setStep(id, 'error', error);
            else if (used) setStep(id, 'ready', '上一轮已参与');
            else if (!note && DETAILS[id][summary]) setStep(id, 'ready', DETAILS[id][summary]);
            else if (note) setStep(id, 'planned', '上一轮未参与', `上一轮未参与，${note}`);
            else setStep(id, 'ready', '就绪');
        }

        const candidates = Array.isArray(retrieval.candidates) ? retrieval.candidates : [];
        const signature = JSON.stringify(candidates.map(candidate => [candidate.title, candidate.sourceLabel, candidate.start, candidate.end, candidate.semantic, candidate.rerank, candidate.used]));
        if (candidatesList.dataset.ymSignature !== signature) {
            candidatesList.dataset.ymSignature = signature;
            candidatesList.replaceChildren(...candidates.map(candidate => {
                const item = el('article', 'ym-retrieval-candidate');
                item.append(el('strong', '', candidate.title || '记忆切片'), el('span', 'ym-retrieval-candidate-source', [candidate.sourceLabel || '忆幕', Number.isFinite(candidate.start) ? sourceText(candidate) : '',
                    Number.isFinite(candidate.semantic) ? `相似 ${candidate.semantic.toFixed(2)}` : '', Number.isFinite(candidate.rerank) ? `重排 ${candidate.rerank.toFixed(2)}` : '', candidate.used ? '已带上' : ''].filter(Boolean).join(' · ')));
                return item;
            }));
        }
        candidatesEmpty.hidden = candidates.length > 0;
    }
    return { element: root, render, destroy() { root.remove(); } };
}
