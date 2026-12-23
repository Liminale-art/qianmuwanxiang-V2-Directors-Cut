// 故事成书的设置页（书架里的一整页，不弹窗）：左边是书名、作者、楼层、分章、我的话与状态栏规则，右边是这本书读起来的样子与目录。
// 只出 HTML 串与读写表单的小函数；收楼层、成书由 qianmu-reader-import-flow.js 做。界面不放解释小字（说明在交互说明书里）。
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const seg = (name, value, options, label) => `<div class="sd-reader-story-seg" role="group" aria-label="${label}" data-name="${name}">${options.map(([key, text]) =>
  `<button type="button" data-value="${esc(key)}" aria-pressed="${String(key) === String(value)}">${esc(text)}</button>`).join('')}</div>`;

/** 状态栏规则那几行（增删时整块重画）。 */
export function storyMarksMarkup(marks, candidates = []) {
  const rows = marks.map((rule, index) => `<li class="sd-reader-story-mark" data-index="${index}">
      <input type="text" class="sd-reader-minput sd-reader-story-mark-start" maxlength="80" value="${esc(rule.start)}" placeholder="起始" aria-label="起始标记">
      <input type="text" class="sd-reader-minput sd-reader-story-mark-end" maxlength="80" value="${esc(rule.end)}" placeholder="结束" aria-label="结束标记">
      ${seg('action', rule.action, [['remove', '屏蔽'], ['keep', '保留']], '怎么处理')}
      <button type="button" class="sd-reader-story-mark-drop" title="去掉" aria-label="去掉这一条"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </li>`).join('');
  const chips = candidates.map(item => `<button type="button" class="sd-reader-story-found" data-start="${esc(item.start)}" data-end="${esc(item.end)}" title="加入">${esc(item.start)}</button>`).join('');
  return `<ul class="sd-reader-story-marks">${rows}</ul>
    <div class="sd-reader-story-finds">${chips}<button type="button" class="sd-reader-story-mark-add" title="添加" aria-label="添加一条"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></div>`;
}

/** 右边那一块：样章在上（与书里同一种小笺样子），目录在下。 */
export function storyPreviewMarkup(preview) {
  if (!preview || !preview.chapterCount) return '<div class="sd-reader-story-none">没有正文</div>';
  const sample = preview.sample.map(part => `<div class="${part.user ? 'st-you' : 'st-floor'}">${part.xhtml}</div>`).join('');
  return `<div class="sd-reader-story-sample">${sample}</div>
    <ol class="sd-reader-story-toc">${preview.rows.map(row => `<li>${esc(row)}</li>`).join('')}${preview.more ? '<li aria-hidden="true">…</li>' : ''}</ol>`;
}
export const storyStatsText = preview => (preview ? `${preview.chapterCount} 章 · ${Number(preview.charCount || 0).toLocaleString()} 字` : '');

/** 整页。state: { title, author, options: {from, to, split, you}, custom（分章选的是自定义）, step（填的层数）, range: {min, max, fallback}, last, splits: [[value, label]], marks, candidates, preview } */
export function storyPageMarkup(state) {
  const { options } = state;
  return `<div class="sd-reader-story">
    <div class="sd-reader-story-head">
      <button type="button" class="sd-reader-collection-back sd-reader-story-back" title="返回书架" aria-label="返回书架"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>
      <div class="sd-reader-story-stats" role="status">${esc(storyStatsText(state.preview))}</div>
      <button type="button" class="sd-reader-story-make">成书</button>
      <i class="sd-reader-story-bar" aria-hidden="true"></i>
    </div>
    <div class="sd-reader-story-body">
      <div class="sd-reader-story-form">
        <label class="sd-reader-story-field"><span>书名</span><input type="text" class="sd-reader-minput sd-reader-story-title" maxlength="120" value="${esc(state.title)}"></label>
        <label class="sd-reader-story-field"><span>作者</span><input type="text" class="sd-reader-minput sd-reader-story-author" maxlength="80" value="${esc(state.author)}"></label>
        <div class="sd-reader-story-field"><span>楼层</span><input type="number" class="sd-reader-minput sd-reader-story-from" min="1" max="${state.last}" value="${options.from}" aria-label="起始楼层"><i aria-hidden="true">–</i><input type="number" class="sd-reader-minput sd-reader-story-to" min="1" max="${state.last}" value="${options.to}" aria-label="结束楼层"></div>
        <div class="sd-reader-story-field is-top"><span>分章</span><div class="sd-reader-story-split">${seg('split', state.custom ? 'custom' : options.split, state.splits, '分章')}<input type="number" class="sd-reader-minput sd-reader-story-step" min="${state.range.min}" max="${state.range.max}" value="${esc(state.step ?? '')}" placeholder="${state.range.fallback}" aria-label="每章层数"${state.custom ? '' : ' hidden'}></div></div>
        <div class="sd-reader-story-field"><span>我的话</span>${seg('you', options.you ? '1' : '0', [['1', '收入'], ['0', '不收']], '我说的话')}</div>
        <div class="sd-reader-story-field is-top"><span>状态栏</span><div class="sd-reader-story-markbox">${storyMarksMarkup(state.marks, state.candidates)}</div></div>
      </div>
      <div class="sd-reader-story-preview" aria-live="polite">${storyPreviewMarkup(state.preview)}</div>
    </div>
  </div>`;
}

const pressed = (root, name) => root.querySelector(`.sd-reader-story-seg[data-name="${name}"] > [aria-pressed="true"]`)?.dataset.value ?? '';
/** 读表单：{ title, author, story: {from, to, split, you}, marks }。 */
export function readStoryPage(root) {
  const value = sel => root.querySelector(sel)?.value ?? '';
  return {
    title: value('.sd-reader-story-title').trim(), author: value('.sd-reader-story-author').trim(),
    story: { from: value('.sd-reader-story-from'), to: value('.sd-reader-story-to'), split: pressed(root, 'split'), step: value('.sd-reader-story-step'), you: pressed(root, 'you') !== '0' },
    marks: [...root.querySelectorAll('.sd-reader-story-mark')].map(row => ({ start: row.querySelector('.sd-reader-story-mark-start').value, end: row.querySelector('.sd-reader-story-mark-end').value,
      action: pressed(row, 'action') === 'keep' ? 'keep' : 'remove' })),
  };
}
