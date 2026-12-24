// 标签弹窗两张：管理标签（加、改名、换色、删）与给已选的书统一上标签。共用一片标签池；只出标记、接线与读回，存书、弹窗由宿主做。
import { normalizeTags, TAG_PALETTE } from './qianmu-reader-shelf.js';
import { bindColorPicker, COLOR_PICKER_INNER } from '../appearance/qianmu-color-picker.js';

const adder = `<div class="sd-reader-tagadd"><input type="text" class="sd-reader-tagadd-input" maxlength="120" placeholder="新标签" aria-label="新标签" enterkeyhint="done"><button type="button" class="sd-reader-tagadd-ok" title="添加" aria-label="添加标签"><i class="fa-solid fa-plus"></i></button></div>`;
const chipInner = (name, count, esc) => `<span class="sd-reader-tagpool-dot" aria-hidden="true"></span><b>${esc(name)}</b>${count ? `<small>${count}</small>` : ''}`;

/** 回车或点「＋」把输入框里的名字交出去；空着按回车不拦，照常确定弹窗。 */
function bindAdder(root, add) {
  const input = root.querySelector('.sd-reader-tagadd-input');
  const commit = () => { const names = normalizeTags(input.value); input.value = ''; if (names.length) add(names); };
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.key !== 'Enter' || !input.value.trim()) return;
    event.preventDefault(); event.stopPropagation(); commit();
  });
  root.querySelector('.sd-reader-tagadd-ok').addEventListener('click', () => { commit(); input.focus({ preventScroll: true }); });
  return commit;
}

export const tagBoardMarkup = () => `${adder}
  <div class="sd-reader-tagpool" role="group" aria-label="标签"></div>
  <div class="sd-reader-tagone" hidden>
    <div class="sd-reader-tagone-line"><input type="text" class="sd-reader-tagone-name" maxlength="20" aria-label="名字"><button type="button" class="sd-reader-tagone-del"></button></div>
    <div class="sd-reader-tagswatches" role="group" aria-label="颜色">${TAG_PALETTE.map(hex => `<button type="button" data-color="${hex}" style="--sd-swatch:${hex}" aria-label="${hex}"><span aria-hidden="true"></span></button>`).join('')}<button type="button" class="is-custom" title="自选颜色" aria-label="自选颜色" aria-expanded="false"><span aria-hidden="true"></span></button></div>
    <div class="sd-theme-custom-picker" hidden>${COLOR_PICKER_INNER}</div>
  </div>`;

/**
 * tags: [{ tag, count }]；tools: { esc, color(tag), icons(el) }。
 * 返回 { read(), dispose() }；read 给出 [{ from, to, color, remove, added }]，color 只在亲手选过时才有。
 */
export function bindTagBoard(root, tags, tools) {
  const { esc } = tools, find = name => root.querySelector(`.sd-reader-${name}`);
  const pool = find('tagpool'), one = find('tagone'), name = find('tagone-name'), del = find('tagone-del'), custom = root.querySelector('.is-custom'), picker = root.querySelector('.sd-theme-custom-picker');
  const items = tags.map(({ tag, count }) => ({ from: tag, to: tag, count, color: '', remove: false, added: false }));
  let current = null, wheel = null;
  const colorOf = item => item.color || tools.color(item.from);
  const paintPool = () => {
    pool.hidden = !items.length;
    pool.innerHTML = items.map((item, index) => `<button type="button" class="sd-reader-tagpool-chip${item.remove ? ' is-removed' : ''}" data-index="${index}" aria-pressed="${item === current}" style="--tag:${esc(colorOf(item))}">${chipInner(item.to, item.count, esc)}</button>`).join('');
  };
  const paintColor = () => {
    const hex = colorOf(current);
    pool.querySelector(`[data-index="${items.indexOf(current)}"]`)?.style.setProperty('--tag', hex);
    root.querySelectorAll('[data-color]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.color === hex)));
    custom.setAttribute('aria-pressed', String(!TAG_PALETTE.includes(hex)));
  };
  const paintOne = () => {
    one.hidden = !current;
    if (!current) return;
    name.value = current.to; name.disabled = current.remove; one.classList.toggle('is-removed', current.remove);
    const label = current.remove ? '恢复' : '删除';
    del.title = label; del.setAttribute('aria-label', label); del.innerHTML = `<i class="fa-solid ${current.remove ? 'fa-rotate-left' : 'fa-trash'}"></i>`;
    tools.icons?.(del); paintColor(); wheel?.set(colorOf(current));
  };
  const select = item => { current = item; paintPool(); paintOne(); };
  const setColor = hex => { if (!current) return; current.color = hex; paintColor(); };
  const commit = bindAdder(root, names => {
    let last = null;
    for (const tag of names) {
      last = items.find(item => item.to === tag);
      if (last) last.remove = false; else items.push(last = { from: tag, to: tag, count: 0, color: '', remove: false, added: true });
    }
    select(last); pool.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' });
  });
  pool.addEventListener('click', event => { const chip = event.target.closest('[data-index]'), item = chip && items[chip.dataset.index]; if (item) select(item === current ? null : item); });
  name.addEventListener('input', () => { if (!current) return; current.to = name.value.trim() || current.from; const label = pool.querySelector('[aria-pressed="true"] b'); if (label) label.textContent = current.to; });
  del.addEventListener('click', () => {
    if (current.added) { items.splice(items.indexOf(current), 1); select(null); return; }
    current.remove = !current.remove; paintPool(); paintOne();
  });
  root.querySelector('.sd-reader-tagswatches').addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button !== custom) { setColor(button.dataset.color); wheel?.set(button.dataset.color); return; }
    picker.hidden = !picker.hidden; custom.setAttribute('aria-expanded', String(!picker.hidden));
    if (!wheel) wheel = bindColorPicker(picker, { value: colorOf(current), onInput: setColor, onChange: setColor });
  });
  paintPool();
  return { read: () => { commit(); return items.map(({ count, ...item }) => item); }, dispose: () => wheel?.dispose() };
}

export const tagPickMarkup = () => `${adder}<div class="sd-reader-tagpool" role="group" aria-label="标签"></div>`;

/** 给几本书统一上标签：都有的亮着，只有几本有的半亮；没碰过的不动。read() 给出 { add, drop }。 */
export function bindTagPick(root, tags, books, tools) {
  const { esc } = tools, pool = root.querySelector('.sd-reader-tagpool');
  const items = tags.map(({ tag }) => { const has = books.filter(book => (book.tags || []).includes(tag)).length, was = has === 0 ? 'false' : has === books.length ? 'true' : 'mixed'; return { tag, was, now: was }; });
  const paint = () => {
    pool.hidden = !items.length;
    pool.innerHTML = items.map((item, index) => `<button type="button" class="sd-reader-tagpool-chip" data-index="${index}" aria-pressed="${item.now}" style="--tag:${esc(tools.color(item.tag))}">${chipInner(item.tag, 0, esc)}</button>`).join('');
  };
  const commit = bindAdder(root, names => {
    for (const tag of names) { const item = items.find(entry => entry.tag === tag); if (item) item.now = 'true'; else items.push({ tag, was: 'false', now: 'true' }); }
    paint();
  });
  pool.addEventListener('click', event => {
    const chip = event.target.closest('[data-index]'), item = chip && items[chip.dataset.index]; if (!item) return;
    item.now = item.now === 'mixed' ? 'true' : item.now === 'true' ? 'false' : item.was === 'mixed' ? 'mixed' : 'true';
    chip.setAttribute('aria-pressed', item.now);
  });
  paint();
  const changed = to => items.filter(item => item.now === to && item.was !== to).map(item => item.tag);
  return { read: () => { commit(); return { add: changed('true'), drop: changed('false') }; } };
}
