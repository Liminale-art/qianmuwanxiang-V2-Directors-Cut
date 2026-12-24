import { extractJson } from '../../qianmu-storyboard-utils.js?v=1.59.456';
import { PASTIME_CARD_TAG, splitPastimeReply, pastimeCustomCard } from '../creative/qianmu-creative-pastime.js?v=1.59.726';

const FIELDS = {
  story_status: ['命运之脉', ['title', 'summary', 'current_arc']],
  quests: ['预演', ['title', 'content', 'description', 'trigger']],
  affairs: ['幕后账本', ['title', 'owner', 'state', 'step']],
  character_dynamics: ['此间一人', ['title', 'name', 'content', 'description', 'current_goal', 'next_action']],
  npc_updates: ['各自人间', ['title', 'name', 'content', 'description', 'current_goal', 'next_action']],
  world_updates: ['世界回声', ['title', 'type', 'content', 'scope', 'timing']],
  chain_reactions: ['世事相牵', ['spark', 'chain', 'impact']],
  relation_undercurrents: ['关系暗涌', ['title', 'parties', 'surface', 'undercurrent', 'tension', 'content']],
  parallel_scene: ['未映之幕', ['title', 'content']],
  interlude: ['幕间拾趣', ['title', 'owner', 'character', 'content']],
  world_chatter: ['尘寰群生', ['who', 'where', 'text']],
  factions: ['世界格局', ['name', 'standing', 'agenda']],
  faction_relations: ['势力关系', ['a', 'b', 'kind', 'note']],
  world_events: ['世界事件', ['title', 'essence', 'content']],
};
const OBJECT_FIELDS = new Set(['story_status', 'parallel_scene', 'interlude']);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const interludeEntries = value => value.type === 'forum' || (value.type === 'phone' && ['moments', 'microblog'].includes(value.view_type))
  ? value.posts : value.type === 'phone' ? value.messages : value.type === 'fourth_wall' && value.form === 'diary' ? value.entries : null;
// Consume only closed known cards. Top-level extras stay read-only, just like array previews.
export function completeDirectorCards(source) {
  const text = String(source || ''), cards = [], stack = [];
  let string = false, escaped = false, tokenStart = -1, key = '', itemStart = -1, expectKey = false;
  const keys = new Set();
  for (let i = text.indexOf('{'); i >= 0 && i < text.length; i++) {
    const ch = text[i];
    if (string) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch !== '"') continue;
      string = false;
      if (stack.length === 1 && expectKey) {
        try { key = JSON.parse(text.slice(tokenStart, i + 1)); } catch (_) { return cards; }
        if (keys.has(key)) return []; // Duplicate top-level fields are ambiguous, not a second revision.
        keys.add(key); expectKey = false;
      }
    } else if (ch === '"') {
      string = true; tokenStart = i;
      if (stack.length === 2 && stack[1] === '[' && itemStart < 0) itemStart = i;
      continue;
    } else if (ch === '{' || ch === '[') {
      if (stack.length === 1 && ch === '{' && OBJECT_FIELDS.has(key)) itemStart = i;
      if (stack.length === 2 && stack[1] === '[' && itemStart < 0) itemStart = i;
      stack.push(ch);
      if (stack.length === 1) expectKey = true;
      continue;
    } else if (ch === '}' || ch === ']') {
      if (!stack.length || (ch === '}' ? '{' : '[') !== stack.at(-1)) return cards;
      // Only closing the outer item completes it; nested arrays/objects leave its start intact.
      if (stack.length === 2 && stack[1] === '[') { stack.pop(); itemStart = -1; continue; }
      stack.pop(); if (!stack.length) break;
      if (stack.length === 1 && ch === '}' && OBJECT_FIELDS.has(key) && itemStart >= 0) {
        add(text.slice(itemStart, i + 1), true); itemStart = -1;
      }
    } else if (stack.length === 1 && ch === ',') { key = ''; expectKey = true; continue; }
    else if (stack.length === 2 && stack[1] === '[' && ch === ',') { itemStart = -1; continue; }
    else continue;
    if (stack.length === 2 && stack[1] === '[' && itemStart >= 0) { add(text.slice(itemStart, i + 1)); itemStart = -1; }
  }
  function add(raw, objectField = false) {
    if (!Object.hasOwn(FIELDS, key)) return;
    if (OBJECT_FIELDS.has(key) !== objectField) return;
    let value; try { value = JSON.parse(raw); } catch (_) { return; }
    if (key === 'parallel_scene' && (!value || typeof value.content !== 'string' || !value.content.trim())) return;
    if (key === 'interlude') {
      if (!value || !['forum', 'theater', 'phone', 'fourth_wall', 'vignette'].includes(value.type)) return;
      if (value.type === 'fourth_wall' && value.form !== 'diary') return;
      const entries = interludeEntries(value);
      if (!(typeof value.content === 'string' && value.content.trim()) &&
        !(Array.isArray(entries) && entries.some(item => typeof item?.content === 'string' && item.content.trim()))) return;
    }
    const [label, fields] = FIELDS[key];
    const lines = value && !Array.isArray(value) && typeof value === 'object' ? fields.map(field => Array.isArray(value[field]) ? value[field].filter(x => typeof x === 'string').join(' · ') : typeof value[field] === 'string' ? value[field] : '').filter(Boolean) : [];
    if (key === 'story_status' && Array.isArray(value?.directions)) {
      for (const direction of value.directions) {
        if (typeof direction?.content === 'string' && direction.content.trim()) {
          lines.push([typeof direction.title === 'string' ? direction.title : '', direction.content].filter(Boolean).join('：'));
        }
      }
    }
    if (key === 'interlude') {
      const entries = interludeEntries(value);
      if (Array.isArray(entries)) for (const entry of entries) {
        if (typeof entry?.content === 'string' && entry.content.trim()) lines.push(entry.content);
      }
    }
    if (!lines.some(line => line.trim())) return;
    cards.push({ field: key, label, value, lines });
  }
  return cards;
}

// 逐张读卡只看 JSON 那部分：自定义卡的 HTML（CSS 里的括号与引号）不进括号配对。
const directorJsonText = log => log.creativeOptions?.interludeType === 'custom'
  ? splitPastimeReply(log.response, { custom: true, json: true }).json : log.response;

export function directorPreviewPlan(log) {
  if (!log || !(log.status === 'loading' || (['error', 'cancelled'].includes(log.status) && log.request))) return null;
  // 抽到自建的空白卡板时，卡在 JSON 之后的外层标记里：JSON 部分照常逐张读；那张卡要等结尾标记到了才算收到。
  const custom = log.creativeOptions?.interludeType === 'custom';
  const reply = custom ? splitPastimeReply(log.response, { custom: true, json: true }) : null;
  const cards = completeDirectorCards(directorJsonText(log));
  const customCard = custom && new RegExp(`</${PASTIME_CARD_TAG}\\s*>`, 'iu').test(String(log.response || ''))
    ? pastimeCustomCard(log.creativeOptions.customItem, reply.card) : null;
  // Do not manufacture an empty live plan. A stream has not produced a
  // renderable section until at least one complete top-level card closes.
  if (!cards.length && !customCard) return null;
  const plan = { _streamPreview: true, _generation: {
    status: log.status, completion: { finishReason: log.completion?.finishReason, interrupted: log.completion?.interrupted }, quality: log.quality, creativeOptions: log.creativeOptions,
  } };
  for (const card of cards) {
    if (OBJECT_FIELDS.has(card.field)) plan[card.field] = card.value;
    else (plan[card.field] ||= []).push(card.value);
  }
  if (customCard) plan.interlude = customCard;
  return plan;
}

const qualityIssues = log => Array.isArray(log?.quality) ? log.quality : Array.isArray(log?.quality?.issues) ? log.quality.issues : [];

export function directorSectionEnabled(plan, field, fallback = {}) {
  const options = plan?._generation?.creativeOptions || fallback;
  if (field === 'parallel_scene') return options.parallelSceneEnabled !== false;
  if (field === 'interlude') return options.interludeEnabled !== false;
  if (field === 'world_chatter') return Boolean(options.worldChatterEnabled);
  if (['factions', 'faction_relations', 'world_events'].includes(field)) return Boolean(options.geopoliticsEnabled);
  return true;
}

// Small in-place status, derived from the same recorded outcome as the log.
// Never infer a token limit or model refusal from an absent section alone.
export function directorSectionStatus(plan, field) {
  const generation = plan?._generation;
  if (!generation || !['error', 'cancelled'].includes(generation.status)) return '';
  const value = plan[field], hasContent = Array.isArray(value) ? value.length > 0 : Boolean(value);
  const affected = qualityIssues(generation).some(issue => issue?.field === field);
  if (!affected && (generation.quality || hasContent || ['faction_relations', 'world_updates'].includes(field))) return '';
  // Interruptions are represented once in the log failure panel; avoid
  // repeating a verbose notice inside every partially rendered section.
  if (generation.status === 'cancelled') return '';
  return '本幕返回不完整';
}

export function directorQualitySummary(log) {
  const fields = new Map();
  for (const issue of qualityIssues(log)) {
    if (!issue || !Object.hasOwn(FIELDS, issue.field)) continue;
    const previous = fields.get(issue.field) || { missing: 0, reason: '' };
    fields.set(issue.field, { missing: Math.max(previous.missing, Number.isInteger(issue.missing) ? issue.missing : 0), reason: previous.reason || (typeof issue.reason === 'string' ? issue.reason : '') });
  }
  return [...fields].map(([field, issue]) => `${FIELDS[field][0]}${issue.missing > 0 ? `缺 ${issue.missing} ${['parallel_scene', 'interlude'].includes(field) ? '张' : '条'}` : `：${issue.reason || '内容尚未符合要求'}`}`).join('；');
}

// Used only by the world-map's read-only streaming surface. Other pages reuse
// their ordinary field renderers, without an extra progress card or write actions.
export function renderDirectorLive(log, { fields = Object.keys(FIELDS), tasksOnly = false } = {}) {
  if (!log || log.status === 'success') return '';
  const plan = directorPreviewPlan(log);
  const cards = completeDirectorCards(directorJsonText(log)).filter(card => fields.includes(card.field) && (!tasksOnly || ['quests','chain_reactions'].includes(card.field))
    && (!log.creativeOptions || directorSectionEnabled(plan, card.field, log.creativeOptions)));
  const shown = new Set(cards.map(card => card.field));
  if (plan && log.status !== 'loading') for (const field of fields) {
    if ((!tasksOnly || ['quests', 'chain_reactions'].includes(field)) && directorSectionEnabled(plan, field) && directorSectionStatus(plan, field)) shown.add(field);
  }
  return [...shown].map(field => {
    const status = directorSectionStatus(plan, field);
    return `<section class="sd-card sd-plan-section"><div class="sd-director-notice-row"><h3>${escape(FIELDS[field][0])}</h3>${status ? `<span class="sd-muted sd-director-section-notice">${escape(status)}</span>` : ''}</div>${cards.filter(card => card.field === field).map(card => `<article class="sd-lib-row"><div class="sd-lib-main">${card.lines.map((line, i) => i === 0 ? `<h4>${escape(line)}</h4>` : `<p>${escape(line)}</p>`).join('')}</div></article>`).join('')}</section>`;
  }).join('');
}

export function modelFailureText(log) {
  const info = log.completion;
  const failed = ['error', 'cancelled'].includes(log.status) || info?.interrupted || Boolean(log.error);
  if (!failed) return log.error || '';
  const reason = info?.finishReason || '';
  const truncated = /^(length|max_tokens|max_output_tokens|model_length)$/i.test(reason);
  const finish = reason && (!truncated || log.status === 'cancelled') && !['stop', 'end_turn', 'stop_sequence', 'complete', 'completed', 'eos_token'].includes(reason.toLowerCase())
    ? `结束原因：${reason}` : '';
  const quality = log.hasValidContent !== false && log.response && directorQualitySummary(log);
  const missing = quality ? `缺失内容：${quality}` : '';
  let message = log.error || '本次推演未完成。';
  if (log.status === 'cancelled') message = '已中断。';
  else if (truncated) message = `回复被截断（${reason}）。`;
  else if (log.errorCode === 'MODEL_OUTPUT_INCOMPLETE') message = missing && !info?.interrupted ? '' : '回复未完整接收。';
  else if (String(log.errorCause || '').startsWith('JSON_PARSE_FAILED::')) message = '模型输出格式有误。';
  else if (log.errorCode === 'MODEL_HTTP_ERROR') {
    const status = /HTTP\s+(\d{3})/.exec(log.errorCause || log.error || '')?.[1];
    message = status ? `模型请求失败（HTTP ${status}）。` : '模型请求失败。';
  } else if (log.errorCode === 'MODEL_REMOTE_ERROR') message = '模型服务返回错误。';
  else if (log.errorCode === 'MODEL_PROTOCOL_ERROR') message = '模型响应格式异常。';
  return [...new Set([message, missing, finish].filter(Boolean))].join('\n');
}

export function parseDirectorFinal(raw) {
  try {
    // Use the shared conservative parser: it strips fenced JSON, removes
    // trailing commas, inserts only unambiguous delimiters outside strings,
    // and closes a genuinely truncated object at its last complete value.
    // This repairs common model formatting slips without asking another model
    // or silently inventing missing content.
    const value = extractJson(raw);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('不是对象');
    return value;
  } catch (error) {
    if (String(error?.message || '').startsWith('JSON_PARSE_FAILED::')) throw error;
    throw new Error(`JSON_PARSE_FAILED::${error?.message || String(error)}`);
  }
}

export function renderModelDiagnostics(log, { failure = false } = {}) {
  const info = log.completion;
  const failed = ['error', 'cancelled'].includes(log.status) || info?.interrupted || Boolean(log.error);
  const cause = log.errorCause || log.error || '';
  const internalShortfall = log.errorCode === 'MODEL_OUTPUT_INCOMPLETE' && !info?.interrupted && directorQualitySummary(log);
  const causeDetails = failed && !info?.rawTransport && log.status !== 'cancelled' && !internalShortfall
    && cause && cause !== 'USER_CANCELLED' && !modelFailureText(log).includes(cause) ? cause : '';
  // Failed transport facts are rendered only inside the existing failure box.
  // The bottom area retains optional reasoning and historical reply evidence.
  const transport = `${info?.compatibility ? `<p class="sd-muted">${escape(info.compatibility)}</p>` : ''}
    ${info?.rawTransport ? `<details class="sd-log-raw-error"><summary>${failed ? '原始服务响应' : '未解析的原始响应片段'}</summary><pre class="sd-term${failed ? ' sd-term-error' : ''}">${escape(info.rawTransport)}</pre></details>` : ''}`;
  if (failure) return failed ? `${transport}${causeDetails ? `<details class="sd-log-error-detail"><summary>错误详情</summary><pre class="sd-term sd-term-error">${escape(causeDetails)}</pre></details>` : ''}${log.repairError ? `<div class="sd-log-cap">历史补写错误</div><pre class="sd-term sd-term-error">${escape(log.repairError)}</pre>` : ''}` : '';
  return `${failed ? '' : transport}
    <details class="sd-log-reasoning" ${log.reasoning ? '' : 'hidden'}><summary>渠道返回的推理内容</summary><pre class="sd-term sd-term-reasoning">${escape(log.reasoning || '')}</pre></details>
    ${log.repairResponse || (!failed && log.repairError) ? `<div class="sd-log-cap">历史补写记录 · 独立模型回复</div><pre class="sd-term">${escape(log.repairResponse || log.repairError)}</pre>` : ''}`;
}

export function paintModelLog(root, log, renderEntry) {
  if (!root) return;
  const entry = [...root.querySelectorAll('.sd-log-entry')].find(node => node.dataset.acc === `log-${log.id}`);
  if (!entry) return;
  if (!entry.open) {
    if (renderEntry && log.status !== 'loading') {
      const template = entry.ownerDocument.createElement('template'); template.innerHTML = renderEntry(log, 0, false);
      const summary = template.content.firstElementChild?.querySelector('summary');
      if (summary) entry.querySelector('summary').innerHTML = summary.innerHTML;
    }
    return;
  }
  const request = entry?.querySelector('.sd-term-request');
  if (request && request._rawText !== log.request) { request.textContent = log.request || '暂无'; request._rawText = log.request; }
  const pre = entry?.querySelector('.sd-term-response');
  if (pre && pre._rawText !== log.response) {
    const follow = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24, top = pre.scrollTop;
    pre.textContent = log.response || '';
    pre._rawText = log.response;
    pre.scrollTop = follow ? pre.scrollHeight : top;
  }
  const thoughts = entry?.querySelector('.sd-term-reasoning');
  if (thoughts && log.reasoning) { thoughts.textContent = log.reasoning; thoughts.closest('details').hidden = false; }
  // Background completion updates only this log's status/diagnostics, preserving its raw-text node and scroll.
  if (entry && renderEntry && log.status !== 'loading') {
    const stamp = JSON.stringify([log.status, log.error, log.duration]);
    if (entry._modelFinal === stamp) return;
    const template = entry.ownerDocument.createElement('template'); template.innerHTML = renderEntry(log, 0);
    const fresh = template.content.firstElementChild;
    for (const selector of ['summary', '.sd-log-failure', '.sd-log-diagnostics']) {
      const target = entry.querySelector(selector), source = fresh?.querySelector(selector);
      if (!target || !source) continue;
      const open = [...target.querySelectorAll('details')].map(node => node.open);
      const positions = [...target.querySelectorAll('pre')].map(node => node.scrollTop);
      target.innerHTML = source.innerHTML;
      [...target.querySelectorAll('details')].forEach((node, i) => { node.open = open[i] || false; });
      [...target.querySelectorAll('pre')].forEach((node, i) => { node.scrollTop = positions[i] || 0; });
    }
    entry._modelFinal = stamp;
  }
}
