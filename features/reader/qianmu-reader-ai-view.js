// AI 补缺（R5）的标记：目录里展开的章节大纲、「大纲」页、「人物」页、人物卡、抽取后的预览。纯函数，esc 是转义函数。
// 界面不放说明小字；按钮只有图标与必要的短名，用法写在交互说明书里。

const icon = (name, cls = '') => `<i class="fa-solid ${name}${cls ? ` ${cls}` : ''}"></i>`;
const dots = '<span class="sd-reader-ai-dots"><span></span><span></span><span></span></span>';
const points = (list, esc) => `<ul class="sd-reader-ai-points">${list.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`;

/** 目录里一章展开后的大纲：state 是 outlineState 的结果；busy 时显示进行中，点停止可取消。 */
export function outlineBodyHtml(state, busy, esc) {
  const stale = state.status === 'stale';
  const act = busy
    ? `<button type="button" class="sd-reader-ai-act is-busy" data-ol-act="stop" title="停止">${icon('fa-stop')}</button>`
    : `<button type="button" class="sd-reader-ai-act${stale ? ' is-stale' : ''}" data-ol-act="regen" title="重写本章大纲">${icon('fa-rotate')}</button>`;
  const body = state.points?.length ? points(state.points, esc) : busy ? dots : '';
  return `<div class="sd-reader-ai-head">${busy && state.points?.length ? dots : ''}${act}</div>${body}`;
}

/** 「大纲」页（理大纲）。progress：{done, total} 进行中的步数。 */
export function bookOutlineHtml(state, busy, progress, esc) {
  const count = busy && progress?.total > 1 ? `<span class="sd-reader-ai-count">${progress.done}/${progress.total}</span>` : '';
  if (!state.sections.length) {
    return `<div class="sd-reader-ai-empty">${busy
      ? `${dots}${count}<button type="button" class="sd-reader-ai-act is-busy" data-book-act="stop" title="停止">${icon('fa-stop')}</button>`
      : `<button type="button" class="sd-btn sd-reader-ai-start" data-book-act="run">${icon('fa-diagram-project')}<span>理大纲</span></button>`}</div>`;
  }
  const act = busy
    ? `${count}<button type="button" class="sd-reader-ai-act is-busy" data-book-act="stop" title="停止">${icon('fa-stop')}</button>`
    : `<button type="button" class="sd-reader-ai-act${state.status === 'stale' ? ' is-stale' : ''}" data-book-act="run" title="重新理大纲">${icon('fa-diagram-project')}</button>`;
  return `<div class="sd-reader-ai-head">${busy ? dots : ''}${act}</div><div class="sd-reader-ai-book">${state.sections.map(s => `<section>${s.title ? `<h4>${esc(s.title)}</h4>` : ''}${points(s.points, esc)}</section>`).join('')}</div>`;
}

const relationLine = (r, esc) => `<li><b>${esc(r.name)}</b><span>${esc(r.relation)}</span></li>`;

/** 一张人物卡的内容（人物页展开、正文里点名字弹出共用）。 */
export function personCardHtml(p, esc) {
  return `<div class="sd-reader-person-card">
    <div class="sd-reader-person-name">${esc(p.name)}</div>
    ${p.aliases.length ? `<div class="sd-reader-person-alias">${p.aliases.map(esc).join('、')}</div>` : ''}
    ${p.identity ? `<p class="sd-reader-person-id">${esc(p.identity)}</p>` : ''}
    ${p.relations.length ? `<ul class="sd-reader-person-rel">${p.relations.map(r => relationLine(r, esc)).join('')}</ul>` : ''}
  </div>`;
}

/** 「人物」页：此刻能看的人物（出场先后）；open 是展开着的那位，armed 是按过一下删除、等第二下的那位。 */
export function peopleHtml(people, { busy, progress, open, armed }, esc) {
  const count = busy && progress?.total > 1 ? `<span class="sd-reader-ai-count">${progress.done}/${progress.total}</span>` : '';
  const act = busy
    ? `${dots}${count}<button type="button" class="sd-reader-ai-act is-busy" data-people-act="stop" title="停止">${icon('fa-stop')}</button>`
    : `<button type="button" class="sd-reader-ai-act" data-people-act="run" title="抽取人物">${icon('fa-user-plus')}</button>`;
  if (!people.length) {
    return `<div class="sd-reader-ai-empty">${busy ? act : `<button type="button" class="sd-btn sd-reader-ai-start" data-people-act="run">${icon('fa-user-plus')}<span>抽取人物</span></button>`}</div>`;
  }
  return `<div class="sd-reader-ai-head">${act}</div><div class="sd-reader-people">${people.map(p => `
    <div class="sd-reader-person${p.id === open ? ' is-open' : ''}" data-person="${esc(p.id)}">
      <div class="sd-reader-person-row">
        <button type="button" class="sd-reader-person-toggle" data-people-act="toggle"><b>${esc(p.name)}</b>${p.aliases.length ? `<em>${p.aliases.map(esc).join('、')}</em>` : ''}</button>
        <button type="button" class="sd-reader-ai-act${p.id === armed ? ' is-armed' : ''}" data-people-act="delete" title="${p.id === armed ? '确认删除' : '删除'}">${icon('fa-trash')}</button>
      </div>
      ${p.id === open ? personCardHtml(p, esc) : ''}
    </div>`).join('')}</div>`;
}

/** 抽取后的预览：每人一行，默认都勾上；新出场的标「新」。 */
export function peoplePreviewHtml(items, esc) {
  return `<div class="sd-reader-people-preview">
    <h3>人物卡</h3>
    ${items.map((item, i) => `<label class="sd-reader-people-pick">
      <input type="checkbox" data-pick="${i}" checked>
      <span>${personCardHtml(item.person, esc)}${item.isNew ? '<em class="sd-reader-people-new">新</em>' : ''}</span>
    </label>`).join('')}
  </div>`;
}
