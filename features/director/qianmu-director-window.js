// 幕后账本的窗（推演重构第 3 步）：世界页「此间一人」「各自人间」「关系暗涌」按人分组，
// 点一个人原地展开，每件事一行；点开看来龙去脉与给过正文的那几拍；行尾「⋯」改一句、搁置／继续、否掉／恢复。
// 落定、沉没与否掉的收进那个人底下的「已过去」。揭晓前不看开着时，还没浮现的事只显示一句占位和状态。
// 这里只把账本排成要显示的样子并拼出 HTML，不读写 ST、不存盘；改动由 index.js 调 ledgerUserPatch 存。
import { currentLedger, foldAffair, isOpenAffair, ledgerOwnerKey, ledgerStateLabel } from './qianmu-director-ledger.js?v=1.59.720';

const canonical = value => String(value || '').trim().normalize('NFKC').replace(/\s+/gu, '').toLocaleLowerCase();
export const LEDGER_HIDDEN_TITLE = '一件还没浮现的事';

/**
 * 照当前正文取账本，排成窗：{ character: [...], npc: [...], relation: [...] }，每组 { key, owner, open, past }。
 * options：{ characterNames, spoilerGuard }
 */
export function ledgerWindow(raw, chat, options = {}) {
  const { ledger } = currentLedger(raw, chat);
  const characters = new Set((options.characterNames || []).map(canonical));
  const beats = new Map();
  for (const beat of ledger.beats) beats.set(beat.affair, [...(beats.get(beat.affair) || []), beat]);
  const groups = new Map();
  for (const affair of ledger.affairs) {
    const view = foldAffair(affair), given = (beats.get(view.id) || []).sort((a, b) => a.floor - b.floor);
    const revealed = view.shown || given.some(beat => beat.check?.used);
    const item = { ...view, beats: given, past: !isOpenAffair(view), hidden: options.spoilerGuard === true && !revealed, label: ledgerStateLabel(view),
      seq: Number(view.id.slice(1)) || 0 };
    const key = ledgerOwnerKey(view.owner);
    const kind = view.owner.length > 1 ? 'relation' : characters.has(canonical(view.owner[0])) ? 'character' : 'npc';
    const group = groups.get(key) || { key, kind, owner: view.owner, open: [], past: [], seq: item.seq };
    (item.past ? group.past : group.open).push(item);
    group.seq = Math.min(group.seq, item.seq);
    groups.set(key, group);
  }
  const result = { character: [], npc: [], relation: [] };
  for (const group of [...groups.values()].sort((a, b) => a.seq - b.seq)) {
    group.open.sort((a, b) => a.priority - b.priority || b.floor - a.floor || a.seq - b.seq);
    group.past.sort((a, b) => b.floor - a.floor || b.seq - a.seq);
    result[group.kind].push(group);
  }
  return result;
}

export const ledgerWindowEmpty = view => !view || !['character', 'npc', 'relation'].some(kind => view[kind].length);

// 窗的 HTML。helpers：{ esc, paragraph(item, group) → 可勾选写入的最近一步, entry(item) → 造物之眼入口, busy }
export function renderLedgerGroups(groups, kind, helpers) {
  return groups.map((group, index) => renderLedgerPerson(group, kind, index, helpers)).join('');
}

function renderLedgerPerson(group, kind, index, helpers) {
  const { esc } = helpers, name = group.owner.join(' · '), longLine = helpers.longLine?.(group) || '';
  const lead = group.open[0];
  const leadTitle = lead ? (lead.hidden ? LEDGER_HIDDEN_TITLE : lead.title) : '';
  const leadHtml = leadTitle ? `<p class="sd-ledger-lead">${esc(leadTitle)}</p>` : '';
  const heading = kind === 'character'
    ? `<h4><span class="sd-character-title">${esc(name)}</span></h4>${leadHtml}`
    : `<span class="sd-npc-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><div class="sd-npc-heading"><div class="sd-npc-name-row"><h4>${esc(name)}</h4></div>${leadHtml}</div>`;
  const past = group.past.length ? `<details class="sd-ledger-past" data-acc="ledger-past-${esc(group.key)}">
      <summary>已过去 ${group.past.length}</summary>
      ${group.past.map(item => renderLedgerAffair(item, group, helpers)).join('')}
    </details>` : '';
  return `<details class="sd-item-card sd-item-fold sd-item-${kind === 'character' ? 'character' : 'npc'} sd-ledger-person" data-acc="ledger-person-${esc(group.key)}">
    <summary><div class="sd-item-summary-main">${heading}</div></summary>
    <div class="sd-item-detail">${longLine ? `<p class="sd-ledger-longline">${esc(longLine)}</p>` : ''}${group.open.map(item => renderLedgerAffair(item, group, helpers)).join('')}${past}</div>
  </details>`;
}

function renderLedgerAffair(item, group, helpers) {
  const { esc } = helpers, latest = item.steps.at(-1);
  const title = item.hidden ? LEDGER_HIDDEN_TITLE : item.title;
  const actions = [];
  if (!item.hidden && !item.vetoed) actions.push(['edit', '改一句']);
  if (!item.past) actions.push(item.state === '搁置' ? ['resume', '继续'] : ['hold', '搁置']);
  actions.push(item.vetoed ? ['restore', '恢复'] : item.past ? null : ['veto', '否掉']);
  const tools = actions.filter(Boolean).map(([act, label]) => `<button type="button" class="sd-btn sd-ledger-act" data-ledger-act="${act}"${helpers.busy ? ' disabled' : ''}>${label}</button>`).join('');
  const more = tools ? `<button type="button" class="sd-icon-btn sd-ledger-more" title="更多" aria-label="更多操作" aria-expanded="false"><i class="fa-solid fa-ellipsis"></i></button>` : '';
  const head = `<div class="sd-ledger-affair-head"><span class="sd-ledger-affair-title">${esc(title)}</span><span class="sd-ledger-state" data-state="${esc(item.vetoed ? '否掉' : item.state)}">${esc(item.label)}</span>${item.hidden ? '' : helpers.entry?.(item) || ''}${more}</div>`;
  const line = !item.hidden && latest ? `<p class="sd-ledger-latest">${esc(latest.text)}${latest.date ? `<time>${esc(latest.date)}</time>` : ''}</p>` : '';
  const toolRow = tools ? `<div class="sd-ledger-tools" hidden>${tools}</div>` : '';
  if (item.hidden) return `<div class="sd-ledger-affair is-hidden" data-affair="${esc(item.id)}">${head}${toolRow}</div>`;
  const steps = item.steps.map((step, index) => index === item.steps.length - 1 && !item.past && helpers.paragraph
    ? helpers.paragraph(item, group)
    : `<p class="sd-ledger-step">${esc(step.text)}</p>`);
  const meta = item.steps.map(step => [step.date, Number.isInteger(step.floor) ? `第 ${step.floor} 层` : ''].filter(Boolean).join(' · '));
  const history = item.steps.map((_, index) => `<li>${meta[index] ? `<span class="sd-ledger-when">${esc(meta[index])}</span>` : ''}${steps[index]}</li>`).join('');
  const beats = item.beats.map(beat => `<li><span class="sd-ledger-when">${esc([beat.date, `第 ${beat.floor} 层`].filter(Boolean).join(' · '))}</span><p class="sd-ledger-step">${esc(beat.way)}${beat.check ? `<span class="sd-ledger-used" data-used="${beat.check.used}">${beat.check.used ? '用上' : '没用上'}</span>` : ''}</p></li>`).join('');
  return `<details class="sd-ledger-affair${item.past ? ' is-past' : ''}" data-affair="${esc(item.id)}" data-acc="ledger-affair-${esc(item.id)}">
    <summary>${head}${line}</summary>
    ${toolRow}
    <div class="sd-ledger-history"><ol class="sd-ledger-steps">${history}</ol>${beats ? `<p class="sd-ledger-sub">给过正文</p><ol class="sd-ledger-beats">${beats}</ol>` : ''}</div>
  </details>`;
}
