import { createYimuIcon } from './icons.mjs';
import { shownFloor } from './contract.mjs';

// The retrieval page is deliberately a review surface, not a second memory store.
// It exposes optional retrieval enhancements without creating a second memory store.
export function mountRetrievalView({ document = globalThis.document, vectorApi = null, onToggleVector = null, onToggleRerank = null, onNotice = () => {} } = {}) {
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

    const statusCard = el('section', 'ym-card ym-retrieval-status-card');
    statusCard.append(el('h3', '', '检查链路'));
    const rows = new Map();
    for (const [id, title] of [['lexical', '关键词召回'], ['vector', '向量'], ['rerank', '重排']]) {
        const row = el('div', 'ym-retrieval-status-row');
        const name = el('span', 'ym-retrieval-status-name', title);
        const badge = el('span', 'ym-retrieval-badge');
        const detail = el('span', 'ym-retrieval-status-detail');
        row.append(name, badge, detail); statusCard.append(row); rows.set(id, { row, badge, detail });
    }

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
        const fields = el('div', 'ym-retrieval-provider-fields');
        fields.append(field('API URL', url), field('API Key', keyControl), field('模型', model));
        if (topN) fields.append(field('保留候选数', topN));

        const actions = el('div', 'ym-api-actions');
        let saveNameRow = null, saveName = null;
        const save = runButton('保存预设', 'save', () => {
            if (!saveNameRow) return;
            const config = read?.() || {};
            saveName.value = config.model || '';
            saveNameRow.hidden = false; saveName.focus();
        });
        const test = runButton('测试连接', 'link', async () => {
            if (!testConnection) return;
            try {
                const result = await testConnection();
                const facts = [result?.dimensions ? `${result.dimensions} 维` : '', Number.isFinite(result?.ms) ? `${(result.ms / 1000).toFixed(1)} 秒` : ''].filter(Boolean);
                onNotice(facts.length ? `连接可用（${facts.join('，')}）` : '连接可用', 'success');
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
            try { await savePreset?.(saveName.value); saveNameRow.hidden = true; onNotice('预设已保存', 'success'); renderCard(read?.() || {}); }
            catch (error) { onNotice(error?.message || '预设未保存', 'error'); }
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
        model.addEventListener('change', () => { void updateField(model, 'model'); });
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
            options(preset, Array.isArray(config.presets) ? [['', '载入预设'], ...config.presets.map(item => [item.id, item.name])] : [['', '载入预设']], config.selectedPreset || '');
            for (const [node, value] of [[url, config.apiUrl], [key, config.apiKey], ...(topN ? [[topN, config.topN]] : [])]) {
                if (document.activeElement !== node) node.value = value === undefined ? '' : String(value);
                node.disabled = !update; node.removeAttribute('aria-invalid');
            }
            preset.disabled = !loadPreset; removePreset.disabled = !deletePreset || !config.selectedPreset;
            test.disabled = !testConnection; fetch.disabled = !fetchModels; save.disabled = !savePreset;
            saveName.disabled = !savePreset; saveConfirm.disabled = !savePreset; saveCancel.disabled = !savePreset;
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
    root.append(statusCard, vector.card, rerank.card, timeoutCard, candidatesCard);

    const statusText = (badge, tone, detailText, readyLabel = '可用') => {
        badge.textContent = tone === 'ready' ? readyLabel : tone === 'planned' ? '待接入' : tone === 'off' ? '未启用' : '不可用';
        badge.dataset.tone = tone;
        return detailText;
    };
    // One short line per status; long runtime reasons stay out of the row text.
    const DETAILS = {
        vector: { ready: '已接入候选发现', skipped: '关键词候选已满，本批没取向量', unavailable: '未配置向量接口，已回退关键词召回', error: '向量请求失败，已回退关键词召回', off: '当前聊天未启用', planned: '等待本轮整理' },
        rerank: { ready: '已接入排序', unavailable: '未配置重排接口，保留原顺序', error: '重排请求失败，保留原顺序', off: '当前聊天未启用', planned: '等待本轮整理' },
    };
    const toneOf = status => status === 'ready' || status === 'skipped' ? 'ready' :status === 'error' || status === 'unavailable' ? 'error' : status === 'disabled' ? 'off' : 'planned';
    const sourceText = candidate => {
        const start = Number.isSafeInteger(candidate?.start) ? candidate.start : null;
        const end = Number.isSafeInteger(candidate?.end) ? candidate.end : null;
        return start === null ? '来源范围未知' : `第 ${shownFloor(start)}–${shownFloor(end ?? start)} 层`;
    };
    function render(state = {}) {
        const retrieval = state.retrieval || {};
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

        const lexical = rows.get('lexical');
        lexical.detail.textContent = statusText(lexical.badge, 'ready', '当前默认候选路径', '可召回');
        for (const id of ['vector', 'rerank']) {
            const row = rows.get(id), status = retrieval[id]?.status, tone = toneOf(status);
            row.detail.textContent = statusText(row.badge, tone, DETAILS[id][status] || DETAILS[id][tone]);
            // The provider's own error stays reachable on hover.
            row.detail.title = status === 'error' && typeof retrieval[id]?.reason === 'string' ? retrieval[id].reason : '';
        }

        const candidates = Array.isArray(retrieval.candidates) ? retrieval.candidates : [];
        const signature = JSON.stringify(candidates.map(candidate => [candidate.title, candidate.sourceLabel, candidate.start, candidate.end]));
        if (candidatesList.dataset.ymSignature !== signature) {
            candidatesList.dataset.ymSignature = signature;
            candidatesList.replaceChildren(...candidates.map(candidate => {
                const item = el('article', 'ym-retrieval-candidate');
                item.append(el('strong', '', candidate.title || '记忆切片'), el('span', 'ym-retrieval-candidate-source', `${candidate.sourceLabel || '忆幕'} · ${sourceText(candidate)}`));
                return item;
            }));
        }
        candidatesEmpty.hidden = candidates.length > 0;
    }
    return { element: root, render, destroy() { root.remove(); } };
}
