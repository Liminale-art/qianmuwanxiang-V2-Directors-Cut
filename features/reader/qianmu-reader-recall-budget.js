// 伴读回复前的准备时限：伴读记忆与故事记忆共用一个截止时间，到点带着已有的发出，绝不一段接一段地加。
export const RECALL_WAIT = Object.freeze({ min: 1, max: 20, fallback: 4 });
export const RERANK_MIN_MS = 800;   // 剩下的时间不够这么多，就不发重排

export function recallWaitSeconds(value) {
  const seconds = Number(value);
  if (value === '' || value == null || !Number.isFinite(seconds)) return RECALL_WAIT.fallback;
  return Math.max(RECALL_WAIT.min, Math.min(RECALL_WAIT.max, Math.round(seconds * 10) / 10));
}

export function createRecallBudget(seconds, now = () => Date.now()) {
  const startedAt = now(), deadline = startedAt + recallWaitSeconds(seconds) * 1000;
  const left = () => Math.max(0, deadline - now());
  return Object.freeze({
    deadline, left, spent: () => Math.max(0, now() - startedAt),
    // 到点就抛 RECALL_TIMEOUT；work 自己继续跑完（晚到的失败不再冒出来）。onLate 用来真的取消请求。
    async within(work, onLate = null) {
      const pending = Promise.resolve(work);
      pending.catch(() => {});
      let timer;
      try {
        return await Promise.race([pending, new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(Object.assign(new Error('没在限时内返回'), { code: 'RECALL_TIMEOUT' }));
            onLate?.();
          }, left());
        })]);
      } finally { clearTimeout(timer); }
    },
  });
}

// 故事记忆这一轮的经过，存进「上一轮」：带了哪几条、为什么，或没带的原因。
export function storyTrace(linked = {}) {
  const items = (Array.isArray(linked.items) ? linked.items : []).map((item) => ({ ...item, hits: [...(item.hits || [])] }));
  return { items, chars: linked.text ? linked.text.length : 0, reason: linked.active && linked.text ? '' : linked.active ? 'empty' : linked.reason || 'failed',
    ...(linked.stale ? { stale: true } : {}), ...(linked.vector ? { vector: true } : {}), ...(linked.rerank ? { rerank: true } : {}),
    ...(linked.vectorNote ? { vectorNote: linked.vectorNote } : {}), ...(linked.rerankNote ? { rerankNote: linked.rerankNote } : {}) };
}

const REASONS = Object.freeze({
  off: '这个聊天没有开启忆幕', source: '忆幕还没核对好故事原文', unlinked: '这本书没有关联到当前的故事聊天', story: '没有打开关联的故事聊天',
  timeout: '读取超时', changed: '途中换了聊天或改了记忆', empty: '没有和话题有关的', long: '相关的记忆太长，放不下', failed: '读取出错',
});

/** 「上一轮」里的故事记忆一段。没装忆幕（absent）时整段不出现。 */
export function renderCoreadStoryTraceView(story, htmlEscape) {
  if (!story || story.reason === 'absent') return '';
  const facts = [story.items.length ? `${story.items.length} 条 · 约 ${story.chars} 字` : '', story.vector ? '向量已参与' : '', story.rerank ? '已重排' : '', story.stale ? '用的是上次核对过的记忆' : ''].filter(Boolean);
  const notes = [story.reason ? `没有带：${REASONS[story.reason] || REASONS.failed}` : '',
    story.vectorNote ? `向量没有参与：${story.vectorNote}` : '', story.rerankNote ? `重排没有参与：${story.rerankNote}` : ''].filter(Boolean);
  const why = (item) => [`<span class="sd-reader-inj-why">${htmlEscape(item.why || '')}</span>`,
    ...(item.hits || []).map((word) => `<span class="sd-reader-slice-key on">${htmlEscape(word)}</span>`),
    ...[Number.isFinite(item.near) ? `相似 ${item.near.toFixed(2)}` : '', Number.isFinite(item.rerank) ? `重排 ${item.rerank.toFixed(2)}` : ''].filter(Boolean).map((text) => `<span class="sd-reader-inj-why">${text}</span>`)].join('');
  return `
    <section class="sd-reader-mcard sd-reader-inj-story">
      <div class="sd-reader-mcard-head"><i class="fa-solid fa-link"></i> 上一轮的故事记忆</div>
      ${facts.length ? `<div class="sd-reader-inj-facts">${facts.join(' · ')}</div>` : ''}
      ${notes.map((text) => `<div class="sd-reader-inj-note"><i class="fa-solid fa-circle-info"></i>${htmlEscape(text)}</div>`).join('')}
      ${story.items.length ? `<div class="sd-reader-injslices">${story.items.map((item) => `
        <article class="sd-reader-injslice inj">
          <div class="sd-reader-injslice-head"><span class="sd-reader-src-badge">${htmlEscape(item.label || '')}</span></div>
          <div class="sd-reader-injslice-full">${htmlEscape(item.text || '')}</div>
          <div class="sd-reader-injslice-keys">${why(item)}</div>
        </article>`).join('')}</div>` : ''}
    </section>`;
}
