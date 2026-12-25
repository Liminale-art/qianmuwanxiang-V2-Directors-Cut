// 故事成书的设置页（书架里的一整页，不弹窗）：左边是书名、作者、楼层、分章、我的话与状态栏规则，下面是可以点的章目；右边是正看着的那一章。
// 只出 HTML 串与读写表单的小函数；收楼层、成书由 qianmu-reader-import-flow.js 做。界面不放解释小字（说明在交互说明书里）。
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const seg = (name, value, options, label) => `<div class="sd-reader-story-seg" role="group" aria-label="${label}" data-name="${name}">${options.map(([key, text]) =>
  `<button type="button" data-value="${esc(key)}" aria-pressed="${String(key) === String(value)}">${esc(text)}</button>`).join('')}</div>`;

/** 状态栏规则那几行（增删时整块重画）：起始、结束、排除或保留（一个图标来回切）、去掉，同在一排。 */
export function storyMarksMarkup(marks) {
  const rows = marks.map((rule, index) => { const keep = rule.action === 'keep', name = keep ? '保留' : '排除';
    return `<li class="sd-reader-story-mark" data-index="${index}">
      <input type="text" class="sd-reader-minput sd-reader-story-mark-start" maxlength="80" value="${esc(rule.start)}" placeholder="起始" aria-label="起始标记">
      <input type="text" class="sd-reader-minput sd-reader-story-mark-end" maxlength="80" value="${esc(rule.end)}" placeholder="结束" aria-label="结束标记">
      <button type="button" class="sd-reader-story-mark-mode" data-action="${keep ? 'keep' : 'remove'}" title="${name}" aria-label="${name}"><i class="fa-solid ${keep ? 'fa-eye' : 'fa-eye-slash'}" aria-hidden="true"></i></button>
      <button type="button" class="sd-reader-story-mark-drop" title="去掉" aria-label="去掉这一条"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </li>`; }).join('');
  return `<ul class="sd-reader-story-marks">${rows}</ul>
    <button type="button" class="sd-reader-story-mark-add" title="添加" aria-label="添加一条"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>`;
}

/** 章目：每章一行，点了右边换成那一章。 */
export const storyTocMarkup = preview => (preview?.rows || []).map((row, index) =>
  `<li><button type="button" data-chapter="${index}"${index === preview.at ? ' aria-current="true"' : ''}><span>${esc(row.title)}</span><small>${Number(row.chars || 0).toLocaleString()}</small></button></li>`).join('');

/** 正看着的那一章：上面一条是前一章、章名（窄屏时点开章目）、后一章，下面是整章正文（与书里同一种小笺样子）。 */
export function storyPreviewMarkup(preview) {
  if (!preview || !preview.chapterCount) return '<div class="sd-reader-story-none">没有正文</div>';
  const { at, rows } = preview;
  const sample = preview.sample.map(part => `<div class="${part.user ? 'st-you' : 'st-floor'}">${part.xhtml}</div>`).join('');
  return `<div class="sd-reader-story-nav">
      <button type="button" data-chapter="${at - 1}" aria-label="上一章"${at <= 0 ? ' disabled' : ''}><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
      <button type="button" class="sd-reader-story-now" aria-expanded="false"><span>${esc(rows[at].title)}</span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>
      <button type="button" data-chapter="${at + 1}" aria-label="下一章"${at >= rows.length - 1 ? ' disabled' : ''}><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>
    </div>
    <div class="sd-reader-story-sample" tabindex="0" role="region" aria-label="${esc(rows[at].title)}"><input type="text" class="sd-reader-story-name" maxlength="60" data-key="${esc(rows[at].key)}" value="${esc(rows[at].title)}" placeholder="${esc(rows[at].name)}" aria-label="章名">${sample}</div>`;
}
export const storyStatsText = preview => (preview ? `${preview.chapterCount} 章 · ${Number(preview.charCount || 0).toLocaleString()} 字${preview.picCount ? ` · ${preview.picCount} 图` : ''}` : '');

/** 整页。hasPics：这个聊天里有图时才有「插图」一行。state: { title, author, you（用户的名字）, options: {from, to, split, you}, step（填的层数）, range: {min, max, fallback}, last, splits: [[value, label]], marks, preview } */
export function storyPageMarkup(state) {
  const { options } = state, custom = !['stage', 'day'].includes(options.split), you = `${state.you || '我'}之言`;
  return `<div class="sd-reader-story">
    <div class="sd-reader-story-head">
      <button type="button" class="sd-reader-collection-back sd-reader-story-back" title="返回书架" aria-label="返回书架"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>
      <div class="sd-reader-story-stats" role="status">${esc(storyStatsText(state.preview))}</div>
      <button type="button" class="sd-reader-story-make">合订成书</button>
      <i class="sd-reader-story-bar" aria-hidden="true"></i>
    </div>
    <div class="sd-reader-story-body">
      <div class="sd-reader-story-side">
        <div class="sd-reader-story-form">
          <label class="sd-reader-story-field"><span>书名</span><input type="text" class="sd-reader-minput sd-reader-story-title" maxlength="120" value="${esc(state.title)}"></label>
          <label class="sd-reader-story-field"><span>作者</span><input type="text" class="sd-reader-minput sd-reader-story-author" maxlength="80" value="${esc(state.author)}"></label>
          <div class="sd-reader-story-field"><span>楼层</span><input type="number" class="sd-reader-minput sd-reader-story-from" min="1" max="${state.last}" value="${options.from}" aria-label="起始楼层"><i aria-hidden="true">–</i><input type="number" class="sd-reader-minput sd-reader-story-to" min="1" max="${state.last}" value="${options.to}" aria-label="结束楼层"></div>
          <div class="sd-reader-story-field"><span>分章</span><div class="sd-reader-story-split">${state.splits.length > 1 ? seg('split', custom ? 'custom' : options.split, state.splits, '分章') : ''}<label class="sd-reader-story-steps"${custom ? '' : ' hidden'}><input type="number" class="sd-reader-minput sd-reader-story-step" min="${state.range.min}" max="${state.range.max}" value="${esc(state.step ?? '')}" placeholder="${state.range.fallback}" aria-label="每章层数"><span>层</span></label></div></div>
          <div class="sd-reader-story-field"><span class="sd-reader-story-who" title="${esc(you)}"><b>${esc(state.you || '我')}</b>之言</span>${seg('you', options.you ? '1' : '0', [['1', '收入'], ['0', '不收']], esc(you))}</div>
          ${state.hasPics ? `<div class="sd-reader-story-field"><span>插图</span>${seg('pics', options.pics ? '1' : '0', [['1', '收入'], ['0', '不收']], '插图')}</div>` : ''}
          <div class="sd-reader-story-field is-marks"><span>状态栏</span><div class="sd-reader-story-markbox">${storyMarksMarkup(state.marks)}</div></div>
        </div>
        <ol class="sd-reader-story-toc" aria-label="章节">${storyTocMarkup(state.preview)}</ol>
      </div>
      <div class="sd-reader-story-preview">${storyPreviewMarkup(state.preview)}</div>
    </div>
  </div>`;
}

const pressed = (root, name) => root.querySelector(`.sd-reader-story-seg[data-name="${name}"] > [aria-pressed="true"]`)?.dataset.value ?? '';
/** 读表单：{ title, author, story: {from, to, split（只有一种分法时为空）, you, pics}, marks }。 */
export function readStoryPage(root) {
  const value = sel => root.querySelector(sel)?.value ?? '';
  return {
    title: value('.sd-reader-story-title').trim(), author: value('.sd-reader-story-author').trim(),
    story: { from: value('.sd-reader-story-from'), to: value('.sd-reader-story-to'), split: pressed(root, 'split'), step: value('.sd-reader-story-step'), you: pressed(root, 'you') !== '0', pics: pressed(root, 'pics') === '1' },
    marks: [...root.querySelectorAll('.sd-reader-story-mark')].map(row => ({ start: row.querySelector('.sd-reader-story-mark-start').value, end: row.querySelector('.sd-reader-story-mark-end').value,
      action: row.querySelector('.sd-reader-story-mark-mode').dataset.action === 'keep' ? 'keep' : 'remove' })),
  };
}
