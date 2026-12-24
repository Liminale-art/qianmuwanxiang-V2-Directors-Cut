// 伴读·三张对话类接口卡（对话、幕伴小助手、漫画识图）共用的「模型来源」：选项、存取、连接解析与卡片片段。
// 不读写存储、不发请求；index.js 只负责接线。
// 来源取值：st＝SillyTavern 当前连接；main＝千幕当前 API 设置；custom＝本卡自填（memory.<kind>ApiUrl／ApiKey／Model）；
// follow＝识图跟着说话的那一位走（书友用对话 API，小助手用小助手的）；其余为千幕预设方案的 id。

export const COREAD_API_KINDS = Object.freeze(['dialog', 'assistant', 'vision']);
export const COREAD_CONN_KINDS = Object.freeze(['vector', 'rerank', 'summary', ...COREAD_API_KINDS]);
const RESERVED = ['st', 'main', 'custom'];
const DEFAULT_SOURCE = { dialog: 'st', assistant: 'main', vision: 'follow' };

const listOf = value => (Array.isArray(value) ? value : []);
const filled = value => String(value ?? '').trim();

/** 此刻生效的来源。预设被删掉时回到这张卡的默认项，与下拉里显示的一致。 */
export function coreadApiSource(kind, { memory, assistant, comic, profiles } = {}) {
  let id = '';
  if (kind === 'dialog') id = memory?.dialogProvider === 'external' ? memory.dialogApiProfileId || 'main' : 'st';
  else id = (kind === 'vision' ? comic?.visionApiProfileId : assistant?.apiProfileId) || DEFAULT_SOURCE[kind];
  return id === DEFAULT_SOURCE[kind] || RESERVED.includes(id) || listOf(profiles).some(item => item?.id === id) ? id : DEFAULT_SOURCE[kind];
}

export function setCoreadApiSource(kind, value, { memory, assistant, comic } = {}) {
  const id = String(value || DEFAULT_SOURCE[kind]);
  if (kind === 'dialog') {
    memory.dialogProvider = id === 'st' ? 'sillytavern' : 'external';
    memory.dialogApiProfileId = id === 'st' || id === 'main' ? '' : id;
  } else {
    const stored = id === DEFAULT_SOURCE[kind] ? '' : id;
    if (kind === 'vision') comic.visionApiProfileId = stored; else assistant.apiProfileId = stored;
  }
}

/**
 * 解析成可用的连接：{ st: true } 走 SillyTavern；{ apiUrl, apiKey, model, temperature } 直连；null＝选了但没填完整，不悄悄换成别的模型。
 * main 为千幕当前 API 设置的连接（千幕用 ST 时为 null，也走 ST）；speaker 是识图「跟随」时跟谁。
 */
export function resolveCoreadApi(kind, state, { main = null, speaker = 'dialog' } = {}) {
  const source = coreadApiSource(kind, state);
  if (source === 'follow') return resolveCoreadApi(speaker, state, { main });
  if (source === 'st') return { st: true };
  if (source === 'main') return main || { st: true };
  const memory = state.memory || {};
  const from = source === 'custom'
    ? { apiUrl: memory[`${kind}ApiUrl`], apiKey: memory[`${kind}ApiKey`], model: memory[`${kind}Model`] }
    : listOf(state.profiles).find(item => item?.id === source);
  if (!filled(from?.apiUrl) || !filled(from.apiKey) || !filled(from.model)) return null;
  return { apiUrl: from.apiUrl, apiKey: from.apiKey, model: from.model, temperature: from.temperature };
}

/** 自填接口的四行：载入预设、URL、Key、模型与操作按钮；rows 由调用方给出共用行的画法。 */
export function renderCoreadConnFields(kind, memory, rows, esc, placeholder = '') {
  return `${rows.profile(kind, memory)}
      <label class="sd-reader-mlab">API URL</label><input class="sd-reader-minput sd-reader-${kind}-apiurl" value="${esc(memory[`${kind}ApiUrl`])}">
      <label class="sd-reader-mlab">API Key</label><input class="sd-reader-minput sd-reader-${kind}-apikey" type="password" placeholder="sk-..." value="${esc(memory[`${kind}ApiKey`])}">
      ${rows.model(kind, memory, placeholder)}
      ${rows.actions(kind)}`;
}

/** 「模型来源」下拉；选 ST 时下面写明当前连接，选自定义时展开自填接口。 */
export function renderCoreadApiSource(kind, state, { connLine = '', rows }, esc) {
  const source = coreadApiSource(kind, state), profiles = listOf(state.profiles);
  const option = (value, label) => `<option value="${esc(value)}"${value === source ? ' selected' : ''}>${esc(label)}</option>`;
  return `<label class="sd-reader-mlab">模型来源</label>
      <select class="sd-reader-minput sd-reader-api-source" data-kind="${kind}">
        ${kind === 'vision' ? option('follow', '跟随对话 API') : ''}
        ${option('st', '跟随 ST 当前连接')}
        ${option('main', '跟随千幕当前 API 设置')}
        ${profiles.length ? `<optgroup label="千幕预设方案">${profiles.map(item => option(item.id, item.name || item.model || '未命名API')).join('')}</optgroup>` : ''}
        ${option('custom', '自定义')}
      </select>
      ${source === 'st' && connLine ? `<div class="sd-reader-more-conn">${connLine}</div>` : ''}
      ${source === 'custom' ? renderCoreadConnFields(kind, state.memory, rows, esc) : ''}`;
}
