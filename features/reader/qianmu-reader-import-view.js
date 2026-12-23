// 导入预览（S2）：书名、作者、章数与字数、目录前 20 项、警告；TXT 另有分章规则（各规则的章数）、自写规则，编码拿不准时才出编码选择。
// 只出 HTML 串与读写表单的小函数；弹窗本身、Worker 调用由宿主做。界面不放解释小字（说明在交互说明书里）。

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ENCODING_LABELS = { 'utf-8': 'UTF-8', gb18030: 'GB18030', big5: 'Big5', 'utf-16le': 'UTF-16LE', 'utf-16be': 'UTF-16BE', shift_jis: 'Shift_JIS' };
const RULE_IDS = ['chapter', 'volume', 'english', 'numeric', 'cn-numeric'];

/** 会随规则、编码变化的那一块：数目、目录、警告。 */
export function importPreviewDynamic(preview) {
  const stats = [`${preview.chapterCount} 章`, `${Number(preview.charCount || 0).toLocaleString()} 字`];
  if (preview.footnotes) stats.push(`${preview.footnotes} 条注释`);
  if (preview.images) stats.push(`${preview.images} 张图`);
  const rows = (preview.rows || []).map(row => `<li class="sd-reader-intake-row${row.untoc ? ' is-untoc' : ''}" style="--depth:${Math.min(4, row.depth || 0)}"><span>${esc(row.label)}</span>${row.untoc ? '<em>未加入目录</em>' : ''}</li>`).join('');
  const more = preview.unitCount > (preview.rows || []).length ? '<li class="sd-reader-intake-row is-more" aria-hidden="true">…</li>' : '';
  const warnings = (preview.warnings || []).map(w => `<li>${esc(w)}</li>`).join('');
  return `<div class="sd-reader-intake-stats">${stats.join(' · ')}</div>
    <ol class="sd-reader-intake-toc">${rows}${more}</ol>
    ${warnings ? `<ul class="sd-reader-intake-warn">${warnings}</ul>` : ''}${preview.story ? `<div class="sd-reader-intake-sample">${preview.story.sample.map(part => `<p${part.user ? ' class="is-you"' : ''}>${esc(part.text)}</p>`).join('')}</div>` : ''}`;
}

function ruleOptions(preview) {
  const txt = preview.txt;
  const stats = new Map((txt.stats || []).map(s => [s.id, s]));
  const picked = txt.ruleChoice || 'auto';
  const autoLabel = txt.rule && txt.rule !== 'length' && stats.get(txt.rule) ? stats.get(txt.rule).label : '按字数';
  const opts = [`<option value="auto"${picked === 'auto' ? ' selected' : ''}>自动（${esc(autoLabel)}）</option>`];
  for (const id of RULE_IDS) {
    const s = stats.get(id);
    if (!s || !s.count) continue;
    opts.push(`<option value="${id}"${picked === id ? ' selected' : ''}>${esc(s.label)} · ${s.count}</option>`);
  }
  opts.push(`<option value="custom"${picked === 'custom' ? ' selected' : ''}>自定义</option>`);
  opts.push(`<option value="length"${picked === 'length' ? ' selected' : ''}>按字数</option>`);
  return opts.join('');
}

// 故事成书：楼层范围、分章、收不收用户说的话。
function storyFields(story) {
  if (!story) return '';
  const option = (value, label) => `<option value="${value}"${String(story.split) === String(value) ? ' selected' : ''}>${label}</option>`;
  return `<div class="sd-reader-intake-field"><span>楼层</span><input type="number" class="text_pole sd-reader-intake-from" min="1" max="${story.last}" value="${story.from}" aria-label="起始楼层"><i aria-hidden="true">–</i><input type="number" class="text_pole sd-reader-intake-to" min="1" max="${story.last}" value="${story.to}" aria-label="结束楼层"></div>
    <label class="sd-reader-intake-field"><span>分章</span><select class="text_pole sd-reader-intake-split">${story.days ? option('day', '按日子') : ''}${story.steps.map(step => option(step, `每 ${step} 层`)).join('')}</select></label>
    <label class="sd-reader-intake-check"><input type="checkbox" class="sd-reader-intake-you"${story.you ? ' checked' : ''}><span>收入我说的话</span></label>`;
}

/** 整个预览表单。custom：上次保存的自写规则（coread.txtRules）。 */
export function importPreviewMarkup(preview, custom = null) {
  const c = custom && typeof custom === 'object' ? custom : {};
  const txt = preview.txt;
  const encodings = txt && (txt.uncertain || txt.encodingChoice)
    ? `<label class="sd-reader-intake-field"><span>编码</span><select class="text_pole sd-reader-intake-encoding">${txt.encodings.map(e => `<option value="${e}"${e === txt.encoding ? ' selected' : ''}>${ENCODING_LABELS[e] || e}</option>`).join('')}</select></label>` : '';
  const txtBlock = txt ? `${encodings}
    <label class="sd-reader-intake-field"><span>分章</span><select class="text_pole sd-reader-intake-rule">${ruleOptions(preview)}</select></label>
    <div class="sd-reader-intake-custom"${txt.ruleChoice === 'custom' ? '' : ' hidden'}>
      <select class="text_pole sd-reader-intake-mode" aria-label="规则写法"><option value="simple"${c.mode !== 'regex' ? ' selected' : ''}>简单</option><option value="regex"${c.mode === 'regex' ? ' selected' : ''}>正则</option></select>
      <span class="sd-reader-intake-simple"${c.mode === 'regex' ? ' hidden' : ''}>
        <input type="text" class="text_pole sd-reader-intake-prefix" maxlength="20" value="${esc(c.prefix ?? '第')}" aria-label="前缀">
        <select class="text_pole sd-reader-intake-number" aria-label="序号"><option value="any"${!c.number || c.number === 'any' ? ' selected' : ''}>任意序号</option><option value="arabic"${c.number === 'arabic' ? ' selected' : ''}>数字</option><option value="chinese"${c.number === 'chinese' ? ' selected' : ''}>中文数字</option></select>
        <input type="text" class="text_pole sd-reader-intake-suffix" maxlength="20" value="${esc(c.suffix ?? '章')}" aria-label="后缀">
      </span>
      <input type="text" class="text_pole sd-reader-intake-regex"${c.mode === 'regex' ? '' : ' hidden'} maxlength="400" value="${esc(c.chapter || '')}" aria-label="正则">
    </div>
    <div class="sd-reader-intake-error" role="status" hidden></div>` : '';
  return `<div class="sd-reader-intake">
    <label class="sd-reader-intake-field"><span>书名</span><input type="text" class="text_pole sd-reader-intake-title" maxlength="120" value="${esc(preview.title)}"></label>
    <label class="sd-reader-intake-field"><span>作者</span><input type="text" class="text_pole sd-reader-intake-author" maxlength="80" value="${esc(preview.author)}"></label>
    ${txtBlock}${storyFields(preview.story)}
    <div class="sd-reader-intake-dynamic">${importPreviewDynamic(preview)}</div>
  </div>`;
}

/** 读表单：{title, author, rule, custom, encoding}。 */
export function readImportPreview(root) {
  const value = sel => root.querySelector(sel)?.value ?? '';
  const mode = value('.sd-reader-intake-mode') === 'regex' ? 'regex' : 'simple';
  const custom = mode === 'regex'
    ? { mode, chapter: value('.sd-reader-intake-regex').trim() }
    : { mode, prefix: value('.sd-reader-intake-prefix'), number: value('.sd-reader-intake-number') || 'any', suffix: value('.sd-reader-intake-suffix') };
  return {
    title: value('.sd-reader-intake-title').trim(), author: value('.sd-reader-intake-author').trim(),
    rule: value('.sd-reader-intake-rule') || 'auto', custom, encoding: value('.sd-reader-intake-encoding'),
    ...(root.querySelector('.sd-reader-intake-split') ? { story: { from: value('.sd-reader-intake-from'), to: value('.sd-reader-intake-to'), split: value('.sd-reader-intake-split'), you: root.querySelector('.sd-reader-intake-you')?.checked !== false } } : {}),
  };
}

/**
 * 绑定：规则、编码、自写规则一变就调 onChange(读出的表单)，它返回新的预览（或抛错）；输入框停 400 ms 再算。
 * 返回 { dispose, flush }。
 * 新预览只换动态那块与规则下拉的章数，不重画整张表单（输入焦点不丢）。
 */
export function bindImportPreview(root, onChange) {
  let timer = 0, seq = 0;
  const error = root.querySelector('.sd-reader-intake-error');
  const run = async () => {
    const mine = ++seq, form = readImportPreview(root);
    const custom = root.querySelector('.sd-reader-intake-custom');
    if (custom) custom.hidden = form.rule !== 'custom';
    const simple = root.querySelector('.sd-reader-intake-simple'), regex = root.querySelector('.sd-reader-intake-regex');
    if (simple) simple.hidden = form.custom.mode === 'regex';
    if (regex) regex.hidden = form.custom.mode !== 'regex';
    try {
      const preview = await onChange(form);
      if (mine !== seq || !preview) return;
      if (error) { error.hidden = true; error.textContent = ''; }
      root.querySelector('.sd-reader-intake-dynamic').innerHTML = importPreviewDynamic(preview);
      const select = root.querySelector('.sd-reader-intake-rule');
      if (select && preview.txt) { const picked = select.value; select.innerHTML = ruleOptions({ ...preview, txt: { ...preview.txt, ruleChoice: picked } }); }
    } catch (e) {
      if (mine !== seq || !error) return;
      error.hidden = false;
      error.textContent = e?.code === 'TXT_RULE_TIMEOUT' || e?.message === 'TXT_RULE_TIMEOUT' ? '规则太慢，已停止' : '规则无效';
    }
  };
  let pending = false;
  const soon = () => { clearTimeout(timer); pending = true; timer = setTimeout(() => { pending = false; run(); }, 400); };
  for (const sel of ['.sd-reader-intake-rule', '.sd-reader-intake-encoding', '.sd-reader-intake-mode', '.sd-reader-intake-number', '.sd-reader-intake-split', '.sd-reader-intake-you']) root.querySelector(sel)?.addEventListener('change', run);
  for (const sel of ['.sd-reader-intake-prefix', '.sd-reader-intake-suffix', '.sd-reader-intake-regex', '.sd-reader-intake-from', '.sd-reader-intake-to']) root.querySelector(sel)?.addEventListener('input', soon);
  return {
    dispose: () => clearTimeout(timer),
    // 确认时还在等的那次输入：立刻算掉（没有就什么都不做）
    flush: async () => { if (!pending) return; clearTimeout(timer); pending = false; await run(); },
  };
}
