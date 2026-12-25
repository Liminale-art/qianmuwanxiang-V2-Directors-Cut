// 书籍信息面板：封面与书名、作者在上，合集、标签在下，重新导入是一行安静的入口。只出标记与读写表单；存书、弹窗由宿主做。
import { normalizeTags } from './qianmu-reader-shelf.js';

const SUGGEST_LIMIT = 8;
const chip = (tag, { esc, color }) => `<span class="sd-reader-tagchip" data-tag="${esc(tag)}" style="--tag:${esc(color(tag))}">${esc(tag)}<button type="button" class="sd-reader-tagchip-drop" aria-label="去掉标签 ${esc(tag)}"><i class="fa-solid fa-xmark"></i></button></span>`;

/** model: { id, title, author, hasCover, stat, tags, allTags, collections: [{id,name}], collectionId, comicInfo, accept, story（故事书：续写代替重新导入） }；tools: { esc, color(tag), placeholder(title, author) } */
export function bookEditMarkup(model, tools) {
  const { esc } = tools, rest = model.allTags.filter(tag => !model.tags.includes(tag)).slice(0, SUGGEST_LIMIT);
  return `
    <div class="sd-reader-bookedit-top">
      <div class="sd-reader-card-cover sd-reader-bookedit-cover">${model.hasCover ? `<img class="sd-reader-cover-img" data-cover="${esc(model.id)}" alt="">` : ''}${tools.placeholder(model.title, model.author)}</div>
      <div class="sd-reader-bookedit-names">
        <label class="sd-reader-bookedit-line"><span>书名</span><input type="text" class="sd-reader-bookedit-title" maxlength="120" value="${esc(model.title)}"></label>
        <label class="sd-reader-bookedit-line"><span>作者</span><input type="text" class="sd-reader-bookedit-author" maxlength="80" value="${esc(model.author)}"></label>
        <small class="sd-reader-bookedit-stat">${esc(model.stat)}</small>
      </div>
    </div>
    <label class="sd-reader-bookedit-line"><span>合集</span><select class="sd-reader-bookedit-collection"><option value="">未分类</option>${model.collections.map(item => `<option value="${esc(item.id)}"${item.id === model.collectionId ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
    ${model.series === undefined ? '' : `<label class="sd-reader-bookedit-line"><span>系列</span><input type="text" class="sd-reader-bookedit-series" maxlength="60" value="${esc(model.series)}"></label>`}
    <div class="sd-reader-bookedit-line"><span>标签</span>
      <div class="sd-reader-bookedit-tagbox">${model.tags.map(tag => chip(tag, tools)).join('')}<input type="text" class="sd-reader-bookedit-taginput" maxlength="60" aria-label="添加标签" enterkeyhint="done"></div>
      ${rest.length ? `<div class="sd-reader-bookedit-suggest">${rest.map(tag => `<button type="button" data-tag="${esc(tag)}">${esc(tag)}</button>`).join('')}</div>` : ''}
    </div>
    ${model.comicInfo || ''}
    ${model.story ? '<button type="button" class="sd-reader-bookedit-reimport sd-reader-bookedit-continue"><i class="fa-solid fa-rotate"></i>续写到最新</button>' : model.accept ? `<label class="sd-reader-bookedit-reimport"><i class="fa-solid fa-rotate"></i>重新导入<input type="file" class="sd-reader-native-file" accept="${esc(model.accept)}"></label>` : ''}`;
}

const chipsOf = root => [...root.querySelectorAll('.sd-reader-tagchip')].map(el => el.dataset.tag);

/** 标签：回车、逗号或离开输入框就成一枚；空着按退格去掉最后一枚；下面一排是书架上已有的。 */
export function bindBookEdit(root, tools) {
  const box = root.querySelector('.sd-reader-bookedit-tagbox');
  if (!box) return;
  const input = box.querySelector('.sd-reader-bookedit-taginput'), suggest = root.querySelector('.sd-reader-bookedit-suggest');
  const paint = tags => {
    box.querySelectorAll('.sd-reader-tagchip').forEach(el => el.remove());
    input.insertAdjacentHTML('beforebegin', tags.map(tag => chip(tag, tools)).join(''));
    suggest?.querySelectorAll('button').forEach(button => { button.hidden = tags.includes(button.dataset.tag); });
    tools.icons?.(box);
  };
  const commit = () => { if (!input.value.trim()) return; paint(normalizeTags([...chipsOf(root), ...normalizeTags(input.value)])); input.value = ''; };
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && input.value.trim()) { event.preventDefault(); event.stopPropagation(); commit(); }
    else if (event.key === 'Backspace' && !input.value) paint(chipsOf(root).slice(0, -1));
  });
  input.addEventListener('input', event => { if (!event.isComposing && /[,，、;；]/.test(input.value)) commit(); });
  input.addEventListener('blur', commit);
  box.addEventListener('click', event => {
    const drop = event.target.closest('.sd-reader-tagchip-drop');
    if (drop) paint(chipsOf(root).filter(tag => tag !== drop.closest('.sd-reader-tagchip').dataset.tag));
    else if (event.target === box) input.focus();
  });
  suggest?.addEventListener('click', event => { const button = event.target.closest('button'); if (button) paint(normalizeTags([...chipsOf(root), button.dataset.tag])); });
}

export function readBookEdit(root) {
  const value = name => String(root.querySelector(`.sd-reader-bookedit-${name}`)?.value || '');
  const pending = root.querySelector('.sd-reader-bookedit-taginput');
  return { title: value('title').trim(), author: value('author').trim(), collectionId: value('collection'), series: root.querySelector('.sd-reader-bookedit-series') ? value('series').trim() : null,
    tags: pending ? normalizeTags([...chipsOf(root), ...normalizeTags(pending.value)]) : null };
}
