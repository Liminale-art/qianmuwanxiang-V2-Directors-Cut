// Display-only center components; callers own reading boundaries, filtering and guide state.
const share = (part, whole) => whole > 0 ? Math.max(0, Math.min(100, Math.round(part / whole * 100))) : 0;
const meterBar = (part, whole) => `<span class="sd-reader-meter" aria-hidden="true"><i style="width:${share(part, whole)}%"></i></span>`;
const countText = (n) => n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万` : String(n);

export function renderCoreadCenterStatusView({meta, progress, blocked, sliceCount}, htmlEscape) {
  return `<section class="sd-reader-center-status">
    <div class="sd-reader-center-book">
      <span class="sd-reader-center-book-icon"><i class="fa-solid fa-book"></i></span>
      <span class="sd-reader-center-book-copy">
        <b>${meta ? `《${htmlEscape(meta.title || '未命名')}》` : '尚未打开书籍'}</b>
        <small>已读 ${progress}% · ${sliceCount} 条记忆${blocked ? ` · ${blocked} 条读到后才用` : ''}</small>
        ${meterBar(progress, 100)}
      </span>
    </div>
  </section>`;
}

export function renderCoreadSpoilerGuardView({on, switchHtml}) {
  return `<label class="sd-reader-center-guard sd-reader-setup-guard${on ? ' is-protected' : ''}">
    <span><i class="fa-solid fa-shield-halved"></i><b>防全知剧透</b></span>
    ${switchHtml}
  </label>`;
}

export function renderCoreadGuideView({step, index, total}, htmlEscape) {
  return `<aside class="sd-reader-tour" role="dialog" aria-label="伴读快速引导">
    <div class="sd-reader-tour-icon"><i class="fa-solid ${step.icon}"></i></div>
    <div class="sd-reader-tour-copy">
      <span class="sd-reader-tour-count">${index + 1} / ${total}</span>
      <b>${htmlEscape(step.title)}</b>
      <p>${htmlEscape(step.text)}</p>
    </div>
    <div class="sd-reader-tour-actions">
      <button type="button" class="sd-reader-tour-skip" title="跳过引导">跳过</button>
      <button type="button" class="sd-reader-tour-prev" title="上一步"${index ? '' : ' disabled'}><i class="fa-solid fa-arrow-left"></i></button>
      <button type="button" class="sd-reader-tour-next" title="${index === total - 1 ? '完成' : '下一步'}"><i class="fa-solid ${index === total - 1 ? 'fa-check' : 'fa-arrow-right'}"></i></button>
    </div>
  </aside>`;
}

export function renderCoreadPackBarView(targetClass) {
  return `<section class="sd-reader-packbar${targetClass}">
    <span class="sd-reader-packbar-icon"><i class="fa-solid fa-box-open"></i></span>
    <span class="sd-reader-packbar-copy"><b>伴读数据打包</b><small>整包迁移与备份 · 不含 API 密钥</small></span>
    <span class="sd-reader-packbar-actions">
      <button type="button" class="sd-reader-pack-export" title="导出伴读数据打包"><i class="fa-solid fa-file-export"></i></button>
      <label class="sd-reader-pack-import" title="导入伴读数据打包"><i class="fa-solid fa-file-import"></i><input type="file" class="sd-reader-pack-import-input sd-reader-native-file" accept="application/zip,.zip,application/json,.json"></label>
    </span>
  </section>`;
}

export function renderCoreadSummaryItemsView(items, htmlEscape) {
  return items.map((it, i) => {
    return `
    <details class="sd-reader-promptblock sd-reader-sumitem" data-id="${htmlEscape(it.id)}">
      <summary class="sd-reader-promptblock-lab">
        <span><i class="fa-solid fa-comments"></i> ${htmlEscape(it.title)}</span>
        <span class="sd-reader-promptblock-acts" onclick="event.preventDefault()">
          <button type="button" class="sd-reader-mbtn sd-reader-sumitem-up" data-id="${htmlEscape(it.id)}" title="上移"${i === 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-up"></i></button>
          <button type="button" class="sd-reader-mbtn sd-reader-sumitem-down" data-id="${htmlEscape(it.id)}" title="下移"${i === items.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-chevron-down"></i></button>
          ${it.builtin ? '' : `<button type="button" class="sd-reader-mbtn sd-reader-sumitem-del" data-id="${htmlEscape(it.id)}" title="删除"><i class="fa-solid fa-trash"></i></button>`}
        </span>
      </summary>
      <div class="sd-reader-promptedit">
        <input class="sd-reader-minput sd-reader-sumitem-title" data-id="${htmlEscape(it.id)}" value="${htmlEscape(it.title)}" placeholder="提示词名">
        <textarea class="sd-reader-mtextarea sd-reader-sumitem-text" data-id="${htmlEscape(it.id)}" rows="8" placeholder="这条提示词要总结什么……">${htmlEscape(it.text)}</textarea>
      </div>
    </details>`;
  }).join('');
}

// 总结提示词卡里的组页签：对话总结／正文总结／阶段总结。tabs: [[kind, label]]。
export function renderCoreadPromptTabsView(tabs, active, htmlEscape) {
  return `<div class="sd-reader-sumtabs" role="group" aria-label="提示词分组">${tabs.map(([kind, label]) => `<button type="button" class="sd-reader-sumtab${kind === active ? ' active' : ''}" data-kind="${htmlEscape(kind)}" aria-pressed="${kind === active}">${htmlEscape(label)}</button>`).join('')}</div>`;
}

// 记忆档案页顶部：对话与正文各整理了多少（进度条）、记忆条数（有读位外的、装了忆幕时各多一格）、两个自动开关、关联伴读；
// 阶段总结没合成时写明原因并可重试。pendingChars 为 null（漫画）时没有正文进度；autoText 为 null（漫画）时没有「自动总结正文」。
export function renderCoreadMemoryOverviewView({msgsLen, cursor, memoryCount, pendingChars = null, readChars = 0, blockedN = 0,
  linkAvailable, linked, targetClass, autoDialog, autoText = null, stageFailure = ''}, htmlEscape) {
  const stat = (value, label, cls = '') => `<span${cls ? ` class="${cls}"` : ''}><b>${value}</b><small>${label}</small></span>`;
  const toggle = (cls, label, on) => `<div class="sd-reader-mrow"><span class="sd-reader-mrow-lab">${label}</span>${renderCoreadSwitchView(cls, on)}</div>`;
  const meter = (label, done, total, unit) => `<div class="sd-reader-memory-meter"><span>${label}</span>${meterBar(done, total)}<small>${total ? `已整理 ${countText(done)} / ${countText(total)} ${unit}` : '还没有'}</small></div>`;
  const read = Math.max(0, Math.floor(readChars));
  return `
    <section class="sd-reader-memory-overview${targetClass}">
      <div class="sd-reader-memory-stats">
        ${stat(memoryCount, '记忆')}
        ${blockedN ? stat(blockedN, '读到后才用') : ''}
        ${linkAvailable ? stat(linked ? '已关联' : '未关联', '关联伴读', 'sd-reader-yimu-linkstat') : ''}
      </div>
      <div class="sd-reader-memory-meters">
        ${meter('对话', Math.min(cursor, msgsLen), msgsLen, '条')}
        ${pendingChars == null ? '' : meter('正文', Math.max(0, read - pendingChars), read, '字')}
      </div>
      <div class="sd-reader-memory-switches">
        ${toggle('sd-reader-autodistill-en', '自动总结对话', autoDialog)}
        ${autoText == null ? '' : toggle('sd-reader-autotext-en', '自动总结正文', autoText)}
      </div>
      ${linkAvailable ? `<div class="sd-reader-memory-actions"><button type="button" class="sd-reader-mbtn sd-reader-yimu-link"><i class="fa-solid fa-link"></i>${linked ? '更新关联伴读' : '关联伴读'}</button></div>` : ''}
      ${stageFailure ? `<div class="sd-reader-mrow sd-reader-stage-failure"><span class="sd-reader-mrow-lab">阶段总结没有完成：${htmlEscape(stageFailure)}</span><button type="button" class="sd-reader-textbtn sd-reader-stage-retry">重试阶段总结</button></div>` : ''}
    </section>`;
}

export function renderCoreadSwitchView(cls, on) {
  return `<label class="sd-reader-mtoggle"><input type="checkbox" class="${cls}"${on ? ' checked' : ''}><span class="sd-reader-mtoggle-track"><span class="sd-reader-mtoggle-thumb"></span></span></label>`;
}

export const COREAD_MODEL_MANUAL = '__manual__';   // 有的接口没有模型目录（如只做重排的地址），名字要能自己填
export function renderCoreadModelRowView({kind, list, cur, placeholder}, htmlEscape) {
  const opts = list.length
    ? list.map((x) => `<option value="${htmlEscape(x)}"${x === cur ? ' selected' : ''}>${htmlEscape(x)}</option>`).join('')
    : `<option value="" disabled selected>— ${htmlEscape(placeholder || '选择模型')} —</option>`;
  return `<label class="sd-reader-mlab">模型</label>
    <select class="sd-reader-minput sd-reader-mem-modelpick" data-kind="${kind}">
      ${list.length ? `<option value="">— ${htmlEscape(placeholder || '选择模型')} —</option>` : ''}
      ${opts}
      <option value="${COREAD_MODEL_MANUAL}">手动填写…</option>
    </select>`;
}

export function renderCoreadProfileRowView({kind, list, sel}, htmlEscape) {
  return `
    <div class="sd-reader-mprofile">
      <select class="sd-reader-minput sd-reader-mem-profile" data-kind="${kind}">
        <option value="">— 载入预设 —</option>
        ${list.map((p) => `<option value="${htmlEscape(p.id)}"${p.id === sel ? ' selected' : ''}>${htmlEscape(p.name || p.model || '未命名')}</option>`).join('')}
      </select>
      <button type="button" class="sd-reader-mbtn sd-reader-mem-profile-del" data-kind="${kind}" title="删除选中预设"><i class="fa-solid fa-trash"></i></button>
    </div>`;
}

export function renderCoreadApiActionsView(kind) {
  return `
    <div class="sd-reader-mactions">
      <button type="button" class="sd-reader-mbtn sd-reader-mem-test" data-kind="${kind}"><i class="fa-solid fa-plug-circle-check"></i>测试连接</button>
      <button type="button" class="sd-reader-mbtn sd-reader-mem-fetch" data-kind="${kind}"><i class="fa-solid fa-rotate"></i>拉取模型</button>
      <button type="button" class="sd-reader-mbtn sd-reader-mem-save" data-kind="${kind}"><i class="fa-solid fa-bookmark"></i>保存预设</button>
    </div>`;
}

const sourceBadge = (slice, cards) => `<span class="sd-reader-src-badge ${cards.sourceClass(slice)}">${cards.sourceLabel(slice)}</span>`;
const wordChips = (words, htmlEscape) => words.map((k) => `<span class="sd-reader-slice-key on">${htmlEscape(k)}</span>`).join('');
const clockText = (at) => { const d = new Date(at), pad = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// 上一轮：几个数一眼看清从多少条里带了哪些，下面每条写明为什么带上它。flow 是生成那一刻记下的数，早先的记录没有就不显示。
export function renderCoreadLastInjectionView({last, injected, targetClass}, cards, htmlEscape) {
  const flow = last?.flow || {}, step = (n, label, cls = '') => `<span class="sd-reader-flow-step${cls}"><b>${n}</b><small>${label}</small></span>`;
  const chars = injected.reduce((sum, h) => sum + String(h.slice.summary || '').length, 0);
  const steps = [Number.isFinite(flow.total) ? step(flow.total, '全部记忆') : '', Number.isFinite(flow.usable) && flow.usable !== flow.total ? step(flow.usable, '读到这里可用') : '',
    Number.isFinite(flow.matched) ? step(flow.matched, '和话题有关') : '', step(injected.length, '带给书友', ' is-final')].filter(Boolean);
  const note = [flow.vectorNote ? `向量没有参与：${flow.vectorNote}` : '', flow.rerankNote ? `重排没有参与：${flow.rerankNote}` : ''].filter(Boolean);
  const facts = [chars ? `约 ${chars} 字` : '', flow.linked ? `另带忆幕故事记忆约 ${flow.linked} 字` : '', flow.vector ? '向量已参与' : '', flow.rerank ? '已重排' : ''].filter(Boolean);
  const why = (h) => h.recent ? '<span class="sd-reader-inj-why">最近的记忆，每次都带</span>'
    : `<span class="sd-reader-inj-why">${h.hits.length ? '提到了' : '内容相近'}</span>${wordChips(h.hits, htmlEscape)}${[Number.isFinite(h.near) ? `相似 ${h.near.toFixed(2)}` : '', Number.isFinite(h.rerank) ? `重排 ${h.rerank.toFixed(2)}` : ''].filter(Boolean).map((t) => `<span class="sd-reader-inj-why">${t}</span>`).join('')}`;
  return `
    <section class="sd-reader-mcard sd-reader-inj-last${targetClass}">
      <div class="sd-reader-mcard-head"><i class="fa-solid fa-clock-rotate-left"></i> 上一轮${last?.at ? `<small class="sd-reader-inj-time">${clockText(last.at)}</small>` : ''}</div>
      ${last ? `<div class="sd-reader-flow">${steps.join('<i class="fa-solid fa-chevron-right" aria-hidden="true"></i>')}</div>` : ''}
      ${facts.length ? `<div class="sd-reader-inj-facts">${facts.join(' · ')}</div>` : ''}
      ${note.map((text) => `<div class="sd-reader-inj-note"><i class="fa-solid fa-triangle-exclamation"></i>${htmlEscape(text)}</div>`).join('')}
      <div class="sd-reader-injslices">${injected.length ? injected.map((h) => `
        <article class="sd-reader-injslice inj">
          <div class="sd-reader-injslice-head">${sourceBadge(h.slice, cards)}<button type="button" class="sd-reader-inj-jump" data-id="${htmlEscape(h.slice.id)}" title="在记忆里查看此条" aria-label="在记忆里查看此条"><i class="fa-solid fa-eye"></i></button></div>
          <div class="sd-reader-injslice-full">${htmlEscape(h.slice.summary || '')}</div>
          <div class="sd-reader-injslice-keys">${why(h)}</div>
        </article>`).join('') : `<div class="sd-reader-mempty">${last ? '这一轮没有带记忆' : '尚无注入记录'}</div>`}</div>
    </section>`;
}

const PREVIEW_ROWS = 12;
// 现在开口：按关键词预估接着聊会想起哪些。前几条打勾的是会带上的，条越长越贴近话题。
export function renderCoreadInjectionPreviewView({recent, recall, words, recallCount, vectorEnabled}, cards, htmlEscape) {
  const top = Math.max(0, ...recall.map((h) => h.score || 0));
  const row = (h, on, bar) => `
      <div class="sd-reader-injrow${on ? ' is-on' : ''}">
        <i class="fa-solid ${on ? 'fa-circle-check' : 'fa-circle-minus'}" aria-label="${on ? '会带上' : '不带'}"></i>
        <span class="sd-reader-injrow-main"><span class="sd-reader-injrow-text">${htmlEscape(String(h.slice.summary || '').slice(0, 60))}</span>${bar}</span>
        ${sourceBadge(h.slice, cards)}
      </div>`;
  const rows = [...recent.map((h) => row(h, true, '<small>最近的记忆</small>')),
    ...recall.slice(0, PREVIEW_ROWS).map((h, i) => row(h, i < recallCount, meterBar(h.score || 0, top)))];
  const rest = recall.length - PREVIEW_ROWS;
  return `
    <details class="sd-reader-mcard" data-keep-open="inj-preview"${cards.open('inj-preview') ? ' open' : ''}>
      <summary class="sd-reader-mcard-head"><i class="fa-solid fa-comment-dots"></i> 现在开口<span class="sd-reader-inj-tag">会带 ${recent.length + Math.min(recallCount, recall.length)} 条</span></summary>
      ${vectorEnabled ? '<div class="sd-reader-inj-facts">按关键词预估，实际还会参考向量</div>' : ''}
      ${words.length ? `<div class="sd-reader-anchorbar"><span class="sd-reader-anchorbar-lab">聊到了</span>${wordChips(words, htmlEscape)}</div>` : ''}
      <div class="sd-reader-injrows">${rows.join('') || '<div class="sd-reader-mempty">没有会想起的记忆</div>'}</div>
      ${rest > 0 ? `<div class="sd-reader-inj-facts">还有 ${rest} 条不太相关</div>` : ''}
    </details>`;
}

export function renderCoreadInjectionDictionaryView({curBook, curBound, isDefaultBook, dictOptions}, htmlEscape) {
  let dictRows = '';
  if (curBook && curBook.pairs) {
    dictRows = Object.entries(curBook.pairs).map(([canon, aliases]) => `
      <div class="sd-reader-dict-row" data-bookid="${htmlEscape(curBook.id)}" data-canon="${htmlEscape(canon)}">
        <span class="sd-reader-dict-canon">${htmlEscape(canon)}</span>
        <span class="sd-reader-dict-aliases">
          ${(aliases || []).map((a) => `<span class="sd-reader-dict-alias">${htmlEscape(a)}</span>`).join('')}
        </span>
        <span class="sd-reader-dict-row-acts">
          <button type="button" class="sd-reader-dict-row-edit" title="编辑"><i class="fa-solid fa-pencil"></i></button>
          <button type="button" class="sd-reader-dict-row-del" title="删除"><i class="fa-solid fa-trash"></i></button>
        </span>
      </div>`).join('');
  }
  if (!dictRows) dictRows = '<div class="sd-reader-mempty">点下方「新增词条」添加。</div>';
  const dictBody = `
    <div class="sd-reader-dict-selector">
      <select class="sd-reader-minput sd-reader-dict-booksel">
        ${dictOptions}
      </select>
      ${curBook ? `<span class="sd-reader-dict-book-acts">
        ${isDefaultBook ? '' : `<button type="button" class="sd-reader-mbtn sd-reader-dictbook-rename" data-id="${htmlEscape(curBook.id)}" title="重命名词册"><i class="fa-solid fa-pen"></i></button>
        <button type="button" class="sd-reader-mbtn sd-reader-dictbook-delbtn" data-id="${htmlEscape(curBook.id)}" title="删除此词册"><i class="fa-solid fa-trash"></i></button>`}
      </span>` : ''}
    </div>
    <div class="sd-reader-dict-rows">${dictRows}</div>
    <div class="sd-reader-mactions">
      <button type="button" class="sd-reader-mbtn sd-reader-dictbook-add">新建词册</button>
      <button type="button" class="sd-reader-mbtn sd-reader-dict-addentry">新增词条</button>
      <button type="button" class="sd-reader-mbtn sd-reader-dictbook-bind">${curBound ? '解除绑定' : '用于这本书'}</button>
    </div>`;
  return dictBody;
}

export function renderCoreadInjectionSettingsView({recentInject, recallCount, scanN, dictPairCount, curBound, dictBody}, cards) {
  const num = (label, cls, value, min, max = '') => `<div class="sd-reader-mrow"><span class="sd-reader-mrow-lab">${label}</span><input type="number" class="sd-reader-minput sd-reader-num-narrow ${cls}" min="${min}"${max ? ` max="${max}"` : ''} step="1" value="${value}"></div>`;
  return `
    <div class="sd-reader-mcard">
      <div class="sd-reader-mcard-head"><i class="fa-solid fa-sliders"></i> 每次带多少</div>
      ${num('最近的记忆（条）', 'sd-reader-inj-recent', recentInject, 0)}
      ${num('和话题有关的记忆（条）', 'sd-reader-inj-recall', recallCount, 0)}
      ${num('话题看最近几条对话', 'sd-reader-inj-scan', scanN, 1, 50)}
    </div>
    <details class="sd-reader-mcard" data-keep-open="inj-dict"${cards.open('inj-dict') ? ' open' : ''}>
      <summary class="sd-reader-mcard-head"><i class="fa-solid fa-book-bookmark"></i> 检索词典 <span class="sd-reader-inj-tag">${dictPairCount}</span><span class="sd-reader-inj-tag${curBound ? ' on' : ''}">${curBound ? '已绑定' : '未绑定'}</span></summary>
      ${dictBody}
    </details>`;
}
