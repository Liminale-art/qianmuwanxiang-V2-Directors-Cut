// Only the live frame receives these rows. Story order is independent of the calendar filters.
const growthHost = document.getElementById('ym-growth');
const growthReading = { count: BATCH, rejected: false };
function paintGrowth() {
    const data = YM.raw.growth;
    const visible = !!data && !document.body.dataset.standalone;
    for (const el of document.querySelectorAll('[data-growth-nav]')) el.hidden = !visible;
    if (!visible) { growthHost.replaceChildren(); return; }
    const expanded = growthHost.querySelector('details')?.open;
    const rejected = data.rows.filter(item => item.rejected).length;
    if (!rejected) growthReading.rejected = false;
    const rows = data.rows.filter(item => item.rejected === growthReading.rejected);
    const lines = rows.slice(0, growthReading.count).map(item => {
        const when = [item.date, item.note, item.own && '手写', item.original && '手改'].filter(Boolean).join(' · ');
        return `<button type="button" class="ym-ring" data-ring="${esc(item.id)}">
            <span class="ym-ring-meta"><span>${esc(when)}</span><span>第 ${item.floor} 层</span></span>
            <span class="ym-ring-text">${esc(item.text)}</span></button>`;
    });
    const remaining = rows.length - lines.length;
    const hint = !data.enabled ? '年轮已关闭。可在忆幕设置的「心迹脉络」里开启。'
        : data.full ? '手写、手改和已否决的记录已占满上限。调高自我痕迹上限或撤回部分记录后可继续。'
        : !rows.length ? '还没有记下经历。可以自己补记，也可以等下次整理切片。' : '';
    growthHost.innerHTML = `<details ${expanded ? 'open' : ''}><summary>起初的他</summary>
        ${data.description || data.personality ? ['description', 'personality'].map(key => data[key]
            ? `<small>${key === 'description' ? '描述' : '性格'}</small><p data-card="${key}"></p>` : '').join('')
            : '<p>当前角色卡没有可读的描述或性格。</p>'}</details>
        <div class="ym-ring-tools">
        ${rejected ? `<button type="button" data-ring-toggle>${growthReading.rejected ? '返回经历' : '已否决 · ' + rejected}</button>` : ''}
        ${data.enabled && !data.full && !growthReading.rejected && YM.raw.tools.floors ? '<button type="button" data-ring-add>＋ 补记</button>' : ''}</div>
        ${hint ? `<p role="status">${hint}</p>` : ''}
        ${lines.length ? `<div class="ym-rings">${lines.join('')}</div>` : ''}
        ${remaining ? `<button type="button" data-ring-more>更多 · 还有 ${remaining} 条</button>` : ''}`;
    for (const p of growthHost.querySelectorAll('[data-card]')) p.textContent = data[p.dataset.card];
}

function openGrowthSheet(item) {
    if (document.getElementById('ym-sheet')) return;
    const dialog = document.createElement('dialog'), revision = YM.raw.growth.revision;
    dialog.id = 'ym-sheet'; dialog.className = 'ym-ring-sheet';
    const button = (action, label) => `<button type="button" data-action="${action}">${label}</button>`;
    const title = !item ? '补记经历' : item.rejected ? '已否决' : item.own ? '手写经历' : '修改摘录';
    dialog.setAttribute('aria-label', title);
    const last = YM.raw.tools.floors - 1;
    dialog.innerHTML = `<form class="ym-sheet-card">
        <div class="ym-sheet-head"><b>${title}</b>${item ? `<span>第 ${item.floor} 层</span>` : ''}</div>
        ${item?.original ? `<details><summary>${item.own ? '最初手写' : '正文原句'}</summary><p>${esc(item.originalDate)} ${esc(item.original)}</p></details>` : ''}
        ${item?.rejected ? `<p>${esc(item.date)} ${esc(item.text)}</p>` : `
        <label><span>经历</span><textarea name="text" rows="5" placeholder="那时发生了什么？" autofocus></textarea></label>
        <div class="ym-sheet-range"><label><span>故事日期</span><input name="date" maxlength="60" placeholder="可留空"></label>
        ${item ? '' : `<label><span>楼层 · 0–${last}</span><input name="floor" inputmode="numeric" value="${last}"></label>`}</div>
        <p class="ym-sheet-note">手写和手改只留在年轮里。手改后，原句也会暂停带入正文。</p>`}
        <div class="ym-ring-actions">${item?.rejected ? button('restore', '撤回否决') : item
            ? (item.original ? button('undo', '撤回修改') : '') + (item.own ? button('remove', '撤回手写') : button('reject', '否决此条')) : ''}</div>
        <p role="alert" hidden></p>
        <div class="ym-sheet-foot">${button('cancel', '返回')}${item?.rejected ? '' : '<button type="submit">存下</button>'}</div>
        </form>`;
    const form = dialog.querySelector('form'), error = dialog.querySelector('[role="alert"]');
    const text = form.elements.text, date = form.elements.date;
    if (text) { text.value = item?.text || ''; date.value = item?.date || ''; }
    const dirty = () => text && (text.value !== (item?.text || '') || date.value !== (item?.date || ''));
    const busy = () => dialog.hasAttribute('aria-busy');
    const finish = () => { dialog.close(); dialog.remove(); };
    const warn = message => { error.hidden = !message; error.textContent = message; };
    function send(action) {
        if (busy()) return;
        if (action === 'cancel') { if (!dirty() || confirm('放弃还没存下的修改？')) finish(); return; }
        const payload = { yimuHeart: 'growth', expectedRevision: revision, action, itemId: item?.id };
        if (action === 'add' || action === 'edit') {
            if (!text.value.trim() || [...text.value.trim()].length > 600) return warn('请填写 1–600 字的经历。');
            if (item && !dirty()) return finish();
            payload.text = text.value; payload.date = date.value;
            if (!item) {
                const value = form.elements.floor.value.trim();
                if (!/^\d+$/.test(value) || Number(value) > last) return warn(`楼层请填 0–${last} 的整数。`);
                payload.floor = Number(value) + 1;
            }
        } else if (action === 'remove' ? !confirm('撤回这条手写经历？撤回后无法恢复。') : dirty() && !confirm('放弃未保存的修改，继续操作？')) return;
        warn(''); dialog.setAttribute('aria-busy', 'true');
        for (const field of form.elements) field.disabled = true;
        window.yimuGrowthResult = message => {
            window.yimuGrowthResult = null;
            if (!message) { finish(); return; }
            dialog.removeAttribute('aria-busy');
            for (const field of form.elements) field.disabled = false;
            warn(message); error.scrollIntoView({ block: 'nearest' });
        };
        parent.postMessage(payload, '*');
    }
    form.addEventListener('submit', event => { event.preventDefault(); send(item ? 'edit' : 'add'); });
    form.addEventListener('click', event => { if (event.target.dataset.action) send(event.target.dataset.action); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); send('cancel'); });
    document.body.append(dialog); dialog.showModal();
}

growthHost.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !YM.raw.growth) return;
    if (button.hasAttribute('data-ring-add')) return openGrowthSheet(null);
    if (button.dataset.ring) {
        const item = YM.raw.growth.rows.find(row => row.id === button.dataset.ring);
        if (item) openGrowthSheet(item);
        return;
    }
    if (button.hasAttribute('data-ring-more')) growthReading.count += BATCH;
    else { growthReading.rejected = !growthReading.rejected; growthReading.count = BATCH; }
    paintGrowth();
});
window.yimuGrowthPosition = () => document.body.dataset.view === 'growth' ? {
    ...growthReading, expanded: growthHost.querySelector('details')?.open,
    offset: growthHost.getBoundingClientRect().top - document.querySelector('.pin').getBoundingClientRect().bottom,
} : null;
window.yimuRestoreGrowth = position => {
    Object.assign(growthReading, position);
    paintGrowth();
    growthHost.querySelector('details').open = position.expanded;
    const tab = document.querySelector('[data-view="growth"][role="tab"]');
    if (tab) tab.click();
    else document.body.dataset.view = 'growth';
    // The film masthead still precedes the sticky bar on first paint.
    const pin = document.querySelector('.pin');
    const bottom = parseFloat(getComputedStyle(pin).top) + pin.offsetHeight;
    window.scrollBy({ top: growthHost.getBoundingClientRect().top - bottom - Math.min(16, position.offset), behavior: 'instant' });
};
