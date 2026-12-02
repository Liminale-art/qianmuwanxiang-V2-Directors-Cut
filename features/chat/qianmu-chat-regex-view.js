// Regex tab of the chat toolkit (D-a list + D-b single toggle).
// Pure DOM over the actions handed in by qianmu-chat-regex.js; it stores nothing and never touches ST itself:
// a switch only calls actions.toggle(), which owns the write-back. Two sections (global / current preset),
// each in original order with adjacent same-family runs folded. A source that cannot be written shows a status dot.
// Rows show the script name only; page-level icon controls share one tool row (grouping has no view toggle since C-15 s9).
// C-12: a preset quick switch heads the page. C-16 s2: the native <select> became a custom button + role=listbox
// dropdown — the native one popped a full-page OS picker on mobile and couldn't match 幕外; a link mark shows which
// preset this chat is bound to. The popup closes on outside-pointerdown / Esc (listeners cleaned on re-render & dispose).
import { groupPresetNames } from '../../qianmu-st-context-sources.js?v=1.59.450';
import { renderWorldDirectory } from './qianmu-chat-world-view.js?v=1.59.654';
// C-15 s6: the dropdown groups version series the same way as 幕外目录 (groupPresetNames).
// C-15 s9: one list mode — original order with adjacent same-family runs folded under a header (no view toggle).

export function mountChatRegexView({ root, actions, notify = () => {} }) {
  const document = root.ownerDocument;
  let disposed = false;
  // 预设浮层挂的全局监听（点外收起 / Esc）；每次重绘与 dispose 前清掉，避免跨渲染累积。
  let presetCleanups = [];
  const clearPresetCleanups = () => { presetCleanups.splice(0).forEach(fn => { try { fn(); } catch { /* noop */ } }); };
  // C-18：双击就地改名（条目名、组名）。重绘会换掉所有节点，所以「正在改哪一个」「上一次点的是谁」都记在视图上。
  // 双击判定只认真实事件的 timeStamp（两次点同一目标且间隔 < 400ms），不用定时器。
  let lastState = null, renaming = '', lastTap = { key: '', at: 0 };
  // C-20：页面位置记忆。root 是被换掉内容的滚动容器：进编辑页、切页签再回来都会把 scrollTop 清 0，
  // 于是从编辑页返回列表时总是跳回顶部。这里自己记住列表的滚动位置（只在列表态、可见时记录），重绘后还原。
  let listScroll = 0, editorKey = '';
  const visible = () => !root.hidden;
  const rememberScroll = () => { if (!editorKey && visible()) listScroll = root.scrollTop || listScroll; };
  root.addEventListener?.('scroll', rememberScroll, { passive: true });
  const tapTwice = (key, event) => {
    const at = Number(event?.timeStamp);
    if (!Number.isFinite(at) || at <= 0) return false;
    const hit = lastTap.key === key && at - lastTap.at < 400;
    lastTap = hit ? { key: '', at: 0 } : { key, at };
    return hit;
  };
  const startRename = key => { if (renaming === key) return; renaming = key; render(lastState); };
  // 改名输入框：Enter / 失焦提交，Esc 取消；commit(to) 只在内容确有变化时调用。
  function renameField(key, value, label, commit, allowEmpty = false) {
    const field = el('input', 'qm-regex-group-input qm-regex-rename'); field.type = 'text';
    field.value = value; field.dataset.key = `rename:${key}`;
    field.setAttribute('aria-label', label);
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true; renaming = '';
      const to = String(field.value || '').trim();
      if (!ok || to === value || (!to && !allowEmpty)) { render(lastState); return; }
      Promise.resolve().then(() => commit(to)).then(result => { if (result === null || result === false) render(lastState); })
        .catch(error => { notify(error?.message || '改名失败', 'warning'); render(lastState); });
    };
    field.addEventListener('keydown', event => {
      if (event?.key === 'Enter') { event.preventDefault?.(); finish(true); }
      else if (event?.key === 'Escape') { event.preventDefault?.(); finish(false); }
    });
    field.addEventListener('blur', () => finish(true));
    field.addEventListener('click', event => event?.stopPropagation?.());
    return field;
  }
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function toggleButton(item, source, busy) {
    const key = `${source}:${item.id}`;
    const button = el('button', `qm-regex-switch${item.enabled ? ' is-on' : ''}`);
    button.type = 'button';
    button.dataset.key = key;
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-checked', String(item.enabled));
    button.setAttribute('aria-label', `${item.name}：${item.enabled ? '已启用，点按停用' : '已停用，点按启用'}`);
    if (busy) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
    button.append(el('span', 'qm-regex-knob'));
    button.addEventListener('click', () => {
      if (button.disabled) return;
      // C-25：先在本按钮上立即翻转（乐观显示），写回完成后的重绘以 ST 真实状态为准；失败时重绘会翻回。
      // 预设正则的写回经过 ST 异步保存，旧版要等写完重绘才看到变化，有时还需折叠再展开才更新。
      const next = !item.enabled;
      button.classList?.toggle?.('is-on', next);
      button.setAttribute('aria-checked', String(next));
      button.closest?.('.qm-regex-row')?.classList?.toggle?.('is-off', !next);
      Promise.resolve().then(() => actions.toggle({ source, id: item.id, name: item.name, enabled: next }))
        .catch(error => notify(error?.message || '正则开关写回失败', 'warning'));
    });
    return button;
  }

  // C-14e：一个分区/分组只给一个胶囊总开关——全部开着时为开（点按全部停用），否则点按全部启用；部分开着显示半态。
  function batchSwitch(items, source, label, pending) {
    const on = items.length > 0 && items.every(item => item.enabled);
    const mixed = !on && items.some(item => item.enabled);
    const button = el('button', `qm-regex-pill${on ? ' is-on' : ''}${mixed ? ' is-mixed' : ''}`); button.type = 'button';
    button.dataset.key = `batch:${source}:${label}`;
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-checked', String(on));
    const verb = on ? '已全部启用，点按全部停用' : mixed ? '部分启用，点按全部启用' : '已全部停用，点按全部启用';
    button.setAttribute('aria-label', `${label}：${verb}`); button.title = `${label}：${verb}`;
    if (items.some(item => pending.includes(`${source}:${item.id}`))) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
    button.append(el('span', 'qm-regex-pill-knob'));
    button.addEventListener('click', event => {
      event?.stopPropagation?.();
      if (button.disabled) return;
      Promise.resolve().then(() => actions.toggleMany({ source, items, enabled: !on }))
        .catch(error => notify(error?.message || '正则批量开关写回失败', 'warning'));
    });
    return button;
  }

  // C-14e：卡片与分组都可折叠；折叠态存在控制器里（视图不存状态），切页签回来仍保持。
  const isFolded = key => typeof actions.isFolded === 'function' && actions.isFolded(key);
  function foldButton(key, label, className, text) {
    const folded = isFolded(key);
    const button = el('button', `qm-regex-fold ${className}`); button.type = 'button';
    button.dataset.key = `fold:${key}`;
    button.setAttribute('aria-expanded', String(!folded));
    button.setAttribute('aria-label', `${label}：${folded ? '已折叠，点按展开' : '点按折叠'}`);
    const chevron = el('i', 'fa-solid fa-chevron-down qm-regex-fold-mark'); chevron.setAttribute('aria-hidden', 'true');
    button.append(chevron, el('span', 'qm-regex-fold-text', text));
    button.addEventListener('click', () => { try { actions.setFolded?.(key, !folded); } catch (error) { notify(error?.message || '折叠失败', 'warning'); } });
    return button;
  }

  function row(item, source, { writable = false, pending = [], bound = () => false, managing = false, selected = () => false, group = '', siblings = [], selectedKeys = [], picking = [], busy = [], duplicates = {} } = {}) {
    const node = el('div', 'qm-regex-row');
    node.dataset.id = item.id;
    // C-16 s1：结构性写回涉及本行 → 名前转圈、行内按钮全禁用，直到写回结束。
    const working = busy.includes(`${source}:${item.id}`);
    // C-18：在组内时，名字开头与组名相同的【标签】只是「属于本组」的记号，不重复显示。
    const ownTag = group && typeof actions.familyKey === 'function' && typeof actions.tagName === 'function' && actions.familyKey(item.name).tag === group ? group : '';
    const shown = ownTag ? actions.tagName(item.name, '') : item.name;
    const renameKey = `r:${source}:${item.id}`;
    const canRename = writable && !working && typeof actions.rename === 'function';
    let name;
    if (canRename && renaming === renameKey) {
      name = renameField(`${source}:${item.id}`, shown, `${item.name}：改名`,
        // C-19：分组由固定分组记录，名字不再需要【标签】兜底——按用户输入的原样保存。
        to => actions.rename({ source, id: item.id, name: item.name, to }));
      name.classList.add('qm-regex-name');
    } else name = el('span', 'qm-regex-name', working ? undefined : shown);
    if (working) {
      node.classList.add('is-busy'); node.setAttribute('aria-busy', 'true');
      const spin = el('i', 'fa-solid fa-spinner fa-spin qm-regex-busy-mark'); spin.setAttribute('aria-hidden', 'true');
      name.append(spin, document.createTextNode(` ${shown}`));
    }
    name.title = item.name;
    if (canRename && renaming !== renameKey) {
      name.classList.add('is-renamable'); name.title = `${item.name}（双击改名）`;
      name.addEventListener('dblclick', () => startRename(renameKey));
      name.addEventListener('click', event => { if (tapTwice(renameKey, event)) startRename(renameKey); });
    }
    // C-26：条目上不再显示「已绑定」小图标（开关开/关都显示反而混淆）——绑定静默生效，
    // 本聊天记了几条、清空入口放在「绑定此聊天」旁。
    // C-26：重复正则（查找表达式与替换内容都相同）——名字后加一个小标记，悬停看与哪几条重复。
    const dupes = duplicates?.[String(item.id)];
    if (Array.isArray(dupes) && dupes.length) {
      node.classList.add('is-duplicate');
      const dup = el('i', 'fa-solid fa-clone qm-regex-dup-mark');
      dup.setAttribute('aria-label', `与「${dupes.join('」「')}」查找与替换都相同`); dup.title = `与「${dupes.join('」「')}」查找与替换都相同`;
      name.append(document.createTextNode(' '), dup);
    }
    const key = `${source}:${item.id}`;
    const picked = writable && picking.some(p => p.source === source && String(p.id) === String(item.id));
    if (picked) node.classList.add('is-picking');
    const iconBtn = (cls, keyName, label, glyph, run, after) => {
      const b = el('button', `qm-regex-rowbtn ${cls}`); b.type = 'button';
      b.dataset.key = `${keyName}:${key}`;
      b.setAttribute('aria-label', `${item.name}：${label}`); b.title = label;
      const ic = el('i', `fa-solid ${glyph}`); ic.setAttribute('aria-hidden', 'true'); b.append(ic);
      if (working) b.disabled = true;
      b.addEventListener('click', () => { if (b.disabled) return; after?.(); Promise.resolve().then(run).catch(error => notify(error?.message || `${label}失败`, 'warning')); });
      return b;
    };
    // C-17 s3：移动图标常驻行首（管理态与非管理态都有）。管理态下若本行在多选内，整批同源选择一起拾起。
    const pickItems = () => {
      if (managing && selected(key) && selectedKeys.length > 1) {
        const picks = selectedKeys.map(k => { const [s, ...r] = String(k).split(':'); const id = r.join(':');
          const found = siblings.find(it => String(it.id) === id); return s === source && found ? { source, id, name: found.name } : null; }).filter(Boolean);
        if (picks.length) return picks;
      }
      return [{ source, id: item.id, name: item.name }];
    };
    const gripFor = () => {
      const grip = iconBtn('qm-regex-grip qm-regex-rowgrip' + (picked ? ' is-picking' : ''), 'pick', picked ? '放下（取消移动）' : '拾取移动', 'fa-up-down-left-right', () => actions.pickMove?.({ source, items: pickItems() }));
      grip.draggable = true;
      grip.addEventListener?.('dragstart', event => { try { actions.pickMove?.({ source, items: pickItems() }); event?.dataTransfer && (event.dataTransfer.effectAllowed = 'move'); } catch (_) {} });
      return grip;
    };
    if (managing && writable) {
      node.classList.add('is-managing');
      const on = selected(key);
      if (on) node.classList.add('is-selected');
      const check = el('button', `qm-regex-check${on ? ' is-on' : ''}`); check.type = 'button';
      check.dataset.key = `sel:${key}`;
      check.setAttribute('role', 'checkbox'); check.setAttribute('aria-checked', String(on));
      check.setAttribute('aria-label', `${item.name}：${on ? '已选，点按取消' : '点按选中'}`);
      const tick = el('i', 'fa-solid fa-check qm-regex-check-mark'); tick.setAttribute('aria-hidden', 'true');
      check.append(tick);
      check.addEventListener('click', () => { try { actions.setSelected?.(key, !on); } catch (error) { notify(error?.message || '选择失败', 'warning'); } });
      // 行尾图标：编辑 / 复制 / 删除；移动图标已挪到行首。拖拽与拾取走同一落定路径。
      // C-18：名字双击 = 就地改名（原先单击名字开编辑页，改由行尾的编辑图标负责）。
      const act = el('div', 'qm-regex-rowact');
      const openEdit = () => actions.openEditor?.({ source, id: item.id, name: item.name });
      act.append(
        iconBtn('', 'rowedit', '编辑', 'fa-pen', openEdit),
        iconBtn('', 'rowcopy', '复制', 'fa-copy', () => actions.copyMany?.({ items: [{ source, id: item.id, name: item.name }] })),
        iconBtn('is-danger', 'rowdel', '删除', 'fa-trash-can', () => { if (!confirmDelete(1)) return; return actions.removeMany?.({ items: [{ source, id: item.id, name: item.name }] }); }),
      );
      node.append(gripFor(), check, name, act);
      if (!item.enabled) node.classList.add('is-off');
      return node;
    }
    if (writable) {
      node.classList.add('is-writable');
      // C-17 s3：行尾 = [横向展开条][⋯][拨杆]。⋯ 在拨杆之前；点开后向左横向展开纯图标（编辑/复制/删除），
      // 点页面其他任何位置收起（document pointerdown，重绘/dispose 时清理），同一时刻只开一条。
      const strip = el('div', 'qm-regex-rowstrip');
      strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', `${item.name}：单条操作`);
      const menu = el('button', 'qm-regex-rowbtn qm-regex-rowmenu'); menu.type = 'button';
      menu.dataset.key = `rowmenu:${key}`;
      menu.setAttribute('aria-label', `${item.name}：更多操作`); menu.title = '更多操作';
      menu.setAttribute('aria-expanded', 'false');
      const mi = el('i', 'fa-solid fa-ellipsis'); mi.setAttribute('aria-hidden', 'true'); menu.append(mi);
      if (working) menu.disabled = true;
      const tail = el('div', 'qm-regex-rowtail');
      let closeStrip = null;
      const setOpen = open => {
        for (const n of [strip, tail]) { if (open) n.classList?.add('is-open'); else n.classList?.remove('is-open'); }
        menu.setAttribute('aria-expanded', String(open));
        if (!open) { const done = closeStrip; closeStrip = null; done?.(); return; }
        clearPresetCleanups();
        const outside = event => { const t = event?.target; if (t && typeof tail.contains === 'function' && tail.contains(t)) return; setOpen(false); };
        const onKey = event => { if (event?.key === 'Escape') setOpen(false); };
        document.addEventListener?.('pointerdown', outside, true);
        document.addEventListener?.('keydown', onKey);
        closeStrip = () => { document.removeEventListener?.('pointerdown', outside, true); document.removeEventListener?.('keydown', onKey); };
        presetCleanups.push(() => { if (closeStrip) setOpen(false); });
      };
      const close = () => setOpen(false);
      strip.append(
        iconBtn('', 'rowedit', '编辑', 'fa-pen', () => actions.openEditor?.({ source, id: item.id, name: item.name }), close),
        iconBtn('', 'rowcopy', '复制', 'fa-copy', () => actions.copyMany?.({ items: [{ source, id: item.id, name: item.name }] }), close),
        iconBtn('is-danger', 'rowdel', '删除', 'fa-trash-can', () => { if (!confirmDelete(1)) return; return actions.removeMany?.({ items: [{ source, id: item.id, name: item.name }] }); }, close),
      );
      menu.addEventListener('click', () => { if (menu.disabled) return; setOpen(!strip.classList?.contains('is-open')); });
      tail.append(strip, menu, toggleButton(item, source, working || pending.includes(key)));
      node.append(gripFor(), name, tail);
    } else {
      const dot = el('span', `qm-regex-dot${item.enabled ? ' is-on' : ''}`);
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', item.enabled ? '已启用' : '已停用');
      node.append(dot, name);
    }
    if (!item.enabled) node.classList.add('is-off');
    return node;
  }

  function list(items, mode, source, options) {
    const box = el('div', 'qm-regex-list');
    const picking = Array.isArray(options.picking) ? options.picking : [];
    // C-16 s3：拾取态时每张可写卡都显示落点——同源＝排序，异源（预设↔全局）＝移入。
    const pickingFrom = picking.length ? (picking[0]?.source || source) : '';
    // C-26：搜索中不显示落点（过滤后的列表不是真实相邻关系，落点位置会误导）。
    const dropHere = picking.length > 0 && options.writable && !(typeof options.query === 'string' && options.query.trim());
    const across = dropHere && pickingFrom !== source;
    if (!items.length) {
      // 空列表：异源拾取时仍给一个末尾落点（可把条目移入空的预设/全局），否则显示占位文案。
      if (dropHere) box.append(dropTarget(source, null, across));
      else box.append(el('p', 'qm-regex-empty', '没有正则脚本'));
      return box;
    }
    // 拾取态：每条前插「插入到此前」落点（拖拽也 drop 到这里），列表尾再补一个末尾落点。
    // C-18：组内的落点（成员之间、组内末尾）带上组名——落定的条目同时归入该组；组头之前的落点 = 组外。
    // C-22：组内落点带上该组移动前的成员 id——落进自动组时整组转成自定义，避免插入把它拆散。
    let memberIds = [];
    const rowOf = (item, group, inside = false) => {
      const node = row(item, source, { ...options, group });
      return dropHere ? [dropTarget(source, item, across, inside ? group : '', false, false, inside ? memberIds : []), node] : [node];
    };
    // C-15 s9：单一模式「原始顺序 + 相邻同类折叠」；C-22：自定义分组优先。
    // C-26：搜索——分组照常按完整列表计算（保证组头/归属不变），只过滤显示；有关键词时不显示落点、组强制展开。
    const q = typeof options.query === 'string' ? options.query.trim() : '';
    const hit = (item, label) => !q || typeof actions.matches !== 'function' || actions.matches(item, label, q);
    const allRuns = typeof actions.group === 'function' ? actions.group(items) : [{ key: '', label: '', items }];
    const runs = q ? allRuns.map(run => ({ ...run, items: run.items.filter(item => hit(item, run.label)) })).filter(run => run.items.length) : allRuns;
    if (q && !runs.length) { box.append(el('p', 'qm-regex-empty', '没有匹配的正则')); return box; }
    runs.forEach((group, runIndex) => {
      if (!group.label) { for (const item of group.items) box.append(...rowOf(item, '')); return; }
      const custom = group.custom === true;
      memberIds = group.items.map(it => it.id);
      const ids = memberIds;
      const key = `group:${source}:${group.key || group.label}`;
      const head = el('div', `qm-regex-group${isFolded(key) ? ' is-folded' : ''}${custom ? ' is-custom' : ''}`);
      // 落点放在组头前（折叠时也能插到组前）＝组外；组内首位另有一个归入本组的落点。
      if (dropHere) box.append(dropTarget(source, group.items[0], across));
      const members = () => {
        if (isFolded(key) && !q) return;
        group.items.forEach((item, i) => {
          if (i) { box.append(...rowOf(item, group.label, true)); return; }
          // C-19：组内首位落点——落在组头之后、首条之前，落定即归入本组并排到最前。
          if (dropHere) box.append(dropTarget(source, item, across, group.label, false, true, ids));
          box.append(row(item, source, { ...options, group: group.label }));
        });
        if (!dropHere) return;
        // 组内末尾落点：位置 = 下一段第一条之前（没有下一段 = 列表末尾），并归入本组。
        const after = runs[runIndex + 1]?.items?.[0] || null;
        box.append(dropTarget(source, after, across, group.label, true, false, ids));
      };
      // C-24：管理态与非管理态共用一套组头——整行可点折叠、双击组名改名；管理态额外在左侧放
      // [整组移动][本组全选]（与条目行的 [移动][勾选] 对齐），非管理态右侧是 [取消自定义][批量开关]。
      const managingHead = options.managing && options.writable;
      const renameKey = `g:${key}`;
      const canRename = options.writable && (typeof actions.renameGroup === 'function' || typeof actions.retag === 'function');
      const payload = group.items.map(it => ({ source, id: it.id, name: it.name }));
      const commitRename = to => (typeof actions.renameGroup === 'function'
        ? actions.renameGroup({ from: custom ? group.label : '', to, members: payload })
        : actions.retag({ items: payload, tag: to }));
      const editingName = canRename && renaming === renameKey;
      if (managingHead) {
        head.classList.add('is-managing');
        head.append(groupGrip(group, source, picking), groupCheck(source, group.items, options.selectedKeys || [], group.key || group.label, group.label));
      }
      if (editingName) {
        head.append(foldButton(key, group.label, 'qm-regex-group-label', ''), renameField(key, group.label, `分组「${group.label}」改名`, commitRename, custom));
        box.append(head);
        members();
        return;
      }
      if (managingHead) {
        const title = el('span', 'qm-regex-group-title', group.label);
        title.dataset.key = `gname:${source}:${group.key || group.label}`;
        title.title = '双击改名'; title.setAttribute('tabindex', '0');
        title.setAttribute('aria-label', `分组「${group.label}」：双击改名`);
        title.addEventListener('keydown', event => { if (event?.key === 'Enter' || event?.key === 'F2') { event.preventDefault?.(); startRename(renameKey); } });
        head.append(foldButton(key, group.label, 'qm-regex-group-label', ''), title, el('span', 'qm-regex-group-count', `（${group.items.length}）`));
      } else {
        head.append(foldButton(key, group.label, 'qm-regex-group-label', `${group.label}（${group.items.length}）`));
        if (custom && typeof actions.unfixGroup === 'function') {
          // C-22：自定义组可取消（回到按名字自动折叠）；组头只保留这一个状态控件。
          const unfix = el('button', 'qm-regex-rowbtn qm-regex-unfix'); unfix.type = 'button';
          unfix.dataset.key = `unfix:${source}:${group.label}`;
          unfix.setAttribute('aria-label', `取消自定义分组「${group.label}」（回到自动分组）`); unfix.title = '取消自定义分组（回到自动分组）';
          const ui = el('i', 'fa-solid fa-rotate-left'); ui.setAttribute('aria-hidden', 'true'); unfix.append(ui);
          unfix.addEventListener('click', event => { event?.stopPropagation?.(); try { actions.unfixGroup({ name: group.label, members: ids }); } catch (error) { notify(error?.message || '取消失败', 'warning'); } });
          head.append(unfix);
        }
        if (options.writable) head.append(batchSwitch(group.items, source, group.label, options.pending));
      }
      // C-16 s5：组头空白区（标题文字、计数间距）整体可折叠，不再只认小箭头。点到开关/移动/勾选等按钮则放行。
      // 双击改名：第二下到来时折叠态已被前一下（及箭头自己的监听）拨动过，按情况拨回原状并进入改名。
      const setFold = on => { try { actions.setFolded?.(key, on); } catch (error) { notify(error?.message || '折叠失败', 'warning'); } };
      head.addEventListener('click', event => {
        const t = event?.target, hit = sel => !!(t && typeof t.closest === 'function' && t.closest(sel));
        if (hit('.qm-regex-pill, input')) return;
        const twice = canRename && tapTwice(renameKey, event);
        if (twice) renaming = renameKey;
        if (hit('.qm-regex-fold')) { if (twice) setFold(isFolded(key)); return; }
        if (hit('button')) return;
        setFold(!isFolded(key));
      });
      box.append(head);
      members();
    });
    if (dropHere) box.append(dropTarget(source, null, across));
    return box;
  }

  // C-15 s7：拾取态落点。dropTarget 是独立「插入到此」节点：before 省略＝末尾落点；点按或 drop 都走 dropMove。
  // C-16 s3：across＝异源落点（把拾取条目移入另一来源），加 is-across 标记与「移入预设/全局」文案。
  // C-18：group 非空 = 组内落点（落定即归入该组）；tail = 组内末尾那一个，head 落点 = 组内首位。
  function dropTarget(source, before, across = false, group = '', tail = false, start = false, members = []) {
    const spot = el('button', `qm-regex-drop${across ? ' is-across' : ''}${tail ? ' is-group-end' : ''}${start ? ' is-group-start' : ''}`); spot.type = 'button';
    spot.dataset.key = tail ? `drop:${source}:groupend:${group}` : start ? `drop:${source}:groupstart:${group}` : before ? `drop:${source}:${before.id}` : `drop:${source}:end`;
    const dest = source === 'preset' ? '预设' : '全局';
    const label = tail ? `移到分组「${group}」末尾`
      : start ? `移到分组「${group}」首位`
      : across
      ? (before ? `移入${dest}「${before.name}」之前` : `移入${dest}末尾`)
      : (before ? `移动到「${before.name}」之前` : '移动到末尾');
    spot.setAttribute('aria-label', label); spot.title = label;
    const run = () => actions.dropMove?.({ source, before: before ? { id: before.id, name: before.name } : null, ...(group ? { group, members } : {}) });
    const go = () => { Promise.resolve().then(run).catch(error => notify(error?.message || '移动失败', 'warning')); };
    spot.addEventListener('click', go);
    spot.addEventListener('dragover', event => { event?.preventDefault?.(); });
    spot.addEventListener('drop', event => { event?.preventDefault?.(); go(); });
    return spot;
  }

  // C-17 s5：管理态全选复选框（all/some/none 三态）。卡头那个管整个来源；组头那个只管本组（scope = 组键）。
  function groupCheck(source, siblings, selectedKeys, scope = '', label = '') {
    const allKeys = siblings.map(item => `${source}:${item.id}`);
    const isAll = allKeys.length > 0 && allKeys.every(k => selectedKeys.includes(k));
    const isSome = !isAll && allKeys.some(k => selectedKeys.includes(k));
    const state = isAll ? 'all' : isSome ? 'some' : 'none';
    const b = el('button', `qm-regex-groupcheck qm-regex-groupcheck-${state}`); b.type = 'button';
    b.dataset.key = scope ? `groupcheck:${source}:${scope}` : `groupcheck:${source}`;
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-checked', isAll ? 'true' : isSome ? 'mixed' : 'false');
    const what = label ? `分组「${label}」` : '全选';
    b.setAttribute('aria-label', isAll ? `${what}（已全选 ${allKeys.length} 条，点按取消）` : `${what}（点按全选 ${allKeys.length} 条）`);
    b.title = isAll ? (label ? '取消选中本组' : '取消全选') : (label ? '选中本组' : '全选');
    const mark = el('i', 'fa-solid qm-regex-groupcheck-mark'); mark.setAttribute('aria-hidden', 'true');
    mark.classList.add(isSome ? 'fa-minus' : 'fa-check');
    b.append(mark);
    b.addEventListener('click', event => {
      event?.stopPropagation?.();
      try { actions.setSelected?.(allKeys, !isAll); } catch (error) { notify(error?.message || '全选失败', 'warning'); }
    });
    return b;
  }

  // C-15 s9：整组拾取/拖拽——载荷为全部成员（按显示顺序），落定沿用 dropMove（成员相对顺序不变）。
  function groupGrip(group, source, picking) {
    const members = group.items.map(it => ({ source, id: it.id, name: it.name }));
    const picked = picking.length === members.length && members.every(m => picking.some(p => p.source === source && String(p.id) === String(m.id)));
    const b = el('button', `qm-regex-rowbtn qm-regex-grip qm-regex-group-grip${picked ? ' is-picking' : ''}`); b.type = 'button';
    b.dataset.key = `gpick:${source}:${group.key || group.label}`;
    const label = picked ? '放下（取消移动）' : '整组拾取移动';
    b.setAttribute('aria-label', `分组「${group.label}」：${label}`); b.title = label;
    const ic = el('i', 'fa-solid fa-up-down-left-right'); ic.setAttribute('aria-hidden', 'true'); b.append(ic);
    b.draggable = true;
    b.addEventListener('click', () => { Promise.resolve().then(() => actions.pickMove?.({ source, items: members })).catch(error => notify(error?.message || '拾取失败', 'warning')); });
    b.addEventListener('dragstart', event => { try { actions.pickMove?.({ source, items: members }); event?.dataTransfer && (event.dataTransfer.effectAllowed = 'move'); } catch (_) {} });
    return b;
  }

  function section(title, note, items, mode, { unavailable = '', source = '', writable = false, pending = [], bound = () => false, managing = false, selected = () => false, siblings = [], selectedKeys = [], picking = [], busy = [], writing = false, query = '', duplicates = {}, extraHead = [] } = {}) {
    const key = `card:${source}`, folded = isFolded(key);
    const card = el('section', `qm-regex-card${folded ? ' is-folded' : ''}${managing && writable ? ' is-managing' : ''}`);
    // C-16 s1：结构性写回进行中整卡锁定（防重复点击），读屏也知道在忙。
    if (writing && writable) { card.classList.add('is-locked'); card.setAttribute('aria-busy', 'true'); }
    const head = el('header', 'qm-regex-card-head');
    const heading = el('h4', 'qm-regex-title');
    heading.append(foldButton(key, title, 'qm-regex-card-fold', title));
    head.append(heading);
    if (note) head.append(el('span', 'qm-regex-note', note));
    for (const node of extraHead) head.append(node);
    if (!unavailable && writable && !managing && items.length) head.append(batchSwitch(items, source, title, pending));
    if (!unavailable && writable && managing) {
      head.append(groupCheck(source, siblings, selectedKeys));
      if (typeof actions.importMany === 'function') head.append(importButton(source, title));
      head.append(newButton(source));
    }
    card.append(head);
    if (folded && !(query && query.trim())) return card;
    if (unavailable) card.append(el('p', 'qm-regex-empty', unavailable));
    else card.append(list(items, mode, source, { writable, pending, bound, managing, selected, siblings, selectedKeys, picking, busy, query, duplicates }));
    return card;
  }

  // C-17 s5：管理态卡头「导入」：从文件导入到本来源末尾（按钮在哪张卡，就导入到哪里）。
  function importButton(source, title) {
    const button = el('button', 'qm-regex-tool qm-regex-new-icon qm-regex-import'); button.type = 'button';
    button.dataset.key = `import:${source}`;
    button.setAttribute('aria-label', `导入正则到${title}`); button.title = `导入正则到${title}`;
    const ic = el('i', 'fa-solid fa-file-import'); ic.setAttribute('aria-hidden', 'true');
    button.append(ic);
    button.addEventListener('click', () => { Promise.resolve().then(() => actions.importMany({ source })).catch(error => notify(error?.message || '导入失败', 'warning')); });
    return button;
  }

  // 管理态卡头「新建」：开编辑子页的新建模式。
  function newButton(source) {
    const button = el('button', 'qm-regex-tool qm-regex-new qm-regex-new-icon'); button.type = 'button';
    button.dataset.key = `new:${source}`;
    button.setAttribute('aria-label', '新建正则'); button.title = '新建正则';
    const ic = el('i', 'fa-solid fa-plus'); ic.setAttribute('aria-hidden', 'true');
    button.append(ic);
    button.addEventListener('click', () => { try { actions.openEditor?.({ isNew: true, source }); } catch (error) { notify(error?.message || '新建失败', 'warning'); } });
    return button;
  }

  // Re-rendering swaps every node, so keep the keyboard focus on the same switch and the scroll offset.
  function focusedKey() {
    const active = document.activeElement;
    return active && typeof root.contains === 'function' && root.contains(active) ? active.dataset?.key || '' : '';
  }

  // C-17 s6：内联可折叠预设目录（目录组控件，不是浮层）。
  // 顶部一行「预设目录 [当前所选]」点按折叠/展开整个目录；展开后，版本系列各占一个可折叠行（组名 + 版本数 + 箭头），
  // 点开显示各版本（单选圆点 + 版本号标签）；孤立预设是一条单选行。
  // 展开态记在视图里（presetOpen），重绘后保持；含当前预设的组默认展开，其余默认收起。
  const presetOpen = new Map();
  // 多选删除：开着时目录里的预设变成勾选框（点按勾选，不切换），版本系列的组头前多一个整组勾选；
  // 底下一条「已选 N 个 · 删除 · 取消」，删除要点两下。勾选只活在视图里，重绘时去掉已不存在的名字。
  let presetPicking = false;
  const presetPicked = new Set();
  const CONFIRM_MS = 4000;
  function presetCheck(on, mixed = false) {
    const mark = el('i', `fa-solid ${mixed ? 'fa-minus' : 'fa-check'} qm-regex-check-mark`); mark.setAttribute('aria-hidden', 'true');
    const box = el('span', `qm-regex-check${on || mixed ? ' is-on' : ''}`); box.setAttribute('aria-hidden', 'true'); box.append(mark);
    return box;
  }
  function presetPickBar() {
    const bar = el('div', 'qm-regex-selbar qm-regex-preset-pickbar');
    bar.append(el('span', 'qm-regex-selbar-count', `已选 ${presetPicked.size} 个`));
    const icon = glyph => { const i = el('i', `fa-solid ${glyph}`); i.setAttribute('aria-hidden', 'true'); return i; };
    const remove = el('button', 'qm-regex-selact is-icon is-danger'); remove.type = 'button'; remove.dataset.key = 'preset-del';
    remove.setAttribute('aria-label', '删除所选预设'); remove.title = '删除所选预设'; remove.append(icon('fa-trash-can'));
    remove.disabled = !presetPicked.size;
    // 点两下才删：第一下换成对勾，几秒内不再点就复原。不弹对话框。
    let armed = false, timer = null;
    const disarm = () => { armed = false; clearTimeout(timer); timer = null; remove.removeAttribute?.('data-armed'); remove.title = '删除所选预设'; remove.setAttribute('aria-label', '删除所选预设'); remove.replaceChildren(icon('fa-trash-can')); };
    remove.addEventListener('click', () => {
      if (remove.disabled) return;
      if (!armed) {
        armed = true; remove.setAttribute('data-armed', 'true'); remove.title = '再点一次确认'; remove.setAttribute('aria-label', '再点一次确认删除'); remove.replaceChildren(icon('fa-check'));
        timer = setTimeout(disarm, CONFIRM_MS);
        return;
      }
      disarm(); remove.disabled = true;
      const names = [...presetPicked];
      Promise.resolve().then(() => actions.deletePresets(names))
        .then(count => { if (count) { presetPicked.clear(); presetPicking = false; } })
        .catch(error => notify(error?.message || '预设没删掉', 'warning'))
        .finally(() => { if (!disposed && lastState) render(lastState); });
    });
    const cancel = el('button', 'qm-regex-selact is-icon is-quiet'); cancel.type = 'button'; cancel.dataset.key = 'preset-pick-cancel';
    cancel.setAttribute('aria-label', '取消'); cancel.title = '取消'; cancel.append(icon('fa-xmark'));
    cancel.addEventListener('click', () => { presetPicking = false; presetPicked.clear(); render(lastState); });
    bar.append(remove, cancel);
    return bar;
  }
  // 名字尾巴上的版本串（「4.0-v0.4.2」）单独一段、不被省略号吃掉，只省略前面的名字。
  const TAIL = /(?:^|[s._-】]])((?:v|ver)?d+(?:.d+)+(?:[-_.s]+(?:v|ver)?d+(?:.d+)*)*)s*$/i;
  function nameLine(name, empty) {
    const line = el('span', 'qm-regex-half-value');
    if (!name) { line.classList.add('is-empty'); line.append(el('span', 'qm-regex-half-head', empty)); return line; }
    const m = TAIL.exec(name), head = m && m[1].length <= 18 ? name.slice(0, name.lastIndexOf(m[1])).replace(/[s._-]+$/, '') : '';
    if (!head) { line.append(el('span', 'qm-regex-half-head', name)); return line; }
    line.append(el('span', 'qm-regex-half-head', head), el('span', 'qm-regex-half-tail', m[1]));
    return line;
  }
  const worldUi = { form: null, renaming: '', armed: '', armTimer: 0, filter: '', picking: false, picked: new Set(), groupOpen: new Map() };
  // 预设栏：左边预设、右边世界书，各有一块靠边的色块；当前那一边划开占满整行、显示当前名，另一边只剩色块。
  // 停在哪一边、目录开没开，记在本机（只是界面习惯，读不到就从预设、收起开始）。
  const BAR_KEY = 'qianmu.chatToolkit.presetBar';
  const bar = (() => {
    try { const v = JSON.parse(globalThis.localStorage?.getItem(BAR_KEY) || 'null'); return { side: v?.side === 'world' ? 'world' : 'preset', open: v?.open === true }; }
    catch { return { side: 'preset', open: false }; }
  })();
  const saveBar = () => { try { globalThis.localStorage?.setItem(BAR_KEY, JSON.stringify(bar)); } catch { /* 存不下只是下次从默认开始 */ } };
  let worldLoaded = false;
  function barSegment(kind, { label, glyph, name, empty, marks = [], active, open }) {
    const seg = el('button', `qm-regex-half is-${kind}${active ? ' is-active' : ''}${open ? ' is-open' : ''}`); seg.type = 'button';
    seg.dataset.key = kind;
    seg.setAttribute('aria-expanded', String(open));
    seg.setAttribute('aria-label', active ? `${label}，当前：${name || empty}` : `切到${label}`);
    seg.title = active ? name || '' : label;
    const edge = el('span', 'qm-regex-half-edge'); edge.setAttribute('aria-hidden', 'true'); edge.append(el('i', `fa-solid ${glyph}`));
    const body = el('span', 'qm-regex-half-body');
    const cap = el('span', 'qm-regex-half-cap'); cap.append(el('span', '', label), ...marks);
    body.append(cap, nameLine(name, empty));
    seg.append(edge, body);
    return seg;
  }
  function presetDirectory(presets, binding, world) {
    const boundName = binding.enabled ? binding.preset || '' : '';
    const names = [...presets.names];
    if (presets.current && !names.includes(presets.current)) names.unshift(presets.current);
    for (const name of [...presetPicked]) if (!presets.names.includes(name)) presetPicked.delete(name);
    const canDelete = typeof actions.deletePresets === 'function';
    const picking = canDelete && presetPicking;
    const disabled = presets.busy || !names.length;
    const hasWorld = !!world && typeof actions.world?.apply === 'function';
    const side = hasWorld && bar.side === 'world' ? 'world' : 'preset';
    const worldOpen = side === 'world' && bar.open;
    const dirOpen = side === 'preset' && bar.open && !disabled;
    if (worldOpen && !worldLoaded) { worldLoaded = true; void actions.world.load(); }   // 上次停在展开的世界书：开面板时读一次
    const box = el('section', `qm-regex-card qm-regex-preset-box${dirOpen ? ' is-open' : ''}${worldOpen ? ' is-world' : ''}${picking ? ' is-picking' : ''}${hasWorld ? ' is-split' : ''}`);

    const triggerRow = el('div', 'qm-regex-preset-trigger-row');
    let trigger, half = null;
    if (hasWorld) {
      // 两边各一块靠边的色块：当前那边划开、显示当前名（名字过长只省略名字、版本号留着），另一边收成色块。
      // 点另一边的色块＝划过去并展开它的目录；点当前这边＝收起／展开目录。
      const pmarks = [];
      if (boundName) { const mark = el('i', `fa-solid fa-link qm-regex-preset-bound${boundName === presets.current ? '' : ' is-off'}`); mark.setAttribute('aria-hidden', 'true'); pmarks.push(mark); }
      trigger = barSegment('preset', { label: '预设', glyph: 'fa-sliders', name: presets.current, empty: '无预设', marks: pmarks, active: side === 'preset', open: dirOpen });
      trigger.classList.add('qm-regex-preset-trigger');
      if (disabled && side === 'preset') { trigger.disabled = true; if (presets.busy) trigger.setAttribute('aria-busy', 'true'); }
      const cur = world.ready ? world.schemes.find(x => x.id === world.current) : null;
      const wmarks = [];
      if (cur?.bound?.length) { const mark = el('i', 'fa-solid fa-link qm-regex-preset-bound'); mark.setAttribute('aria-hidden', 'true'); wmarks.push(mark); }
      if (cur && world.modified) wmarks.push(el('span', 'qm-world-dot'));
      half = barSegment('world', { label: '世界书', glyph: 'fa-book-atlas', name: cur?.name || '', empty: '未用方案', marks: wmarks, active: side === 'world', open: worldOpen });
      half.addEventListener('click', () => {
        if (side === 'world') bar.open = !bar.open; else { bar.side = 'world'; bar.open = true; }
        saveBar();
        if (bar.open) void actions.world.load();
        render(lastState);
      });
      triggerRow.append(trigger);
    } else {
    trigger = el('button', 'qm-regex-preset-trigger'); trigger.type = 'button';
    trigger.dataset.key = 'preset';
    trigger.setAttribute('aria-expanded', String(dirOpen));
    trigger.setAttribute('aria-label', `预设目录，当前：${presets.current || '无预设'}${boundName ? `，本聊天绑定：${boundName}` : ''}`);
    trigger.append(el('span', 'qm-regex-preset-title', '预设目录'),
      el('span', 'qm-regex-preset-current', presets.current || '（无预设）'));
    if (disabled) { trigger.disabled = true; if (presets.busy) trigger.setAttribute('aria-busy', 'true'); }
    triggerRow.append(trigger);
    }
    if (boundName && !hasWorld) {
      const mark = el('i', `fa-solid fa-link qm-regex-preset-bound${boundName === presets.current ? '' : ' is-off'}`);
      mark.setAttribute('aria-hidden', 'true');
      mark.title = boundName === presets.current ? '已是本聊天绑定的预设' : `本聊天绑定的是「${boundName}」`;
      triggerRow.append(mark);
    }
    if (canDelete && !disabled && side === 'preset') {
      const manage = el('button', `qm-regex-preset-manage${picking ? ' is-on' : ''}`); manage.type = 'button'; manage.dataset.key = 'preset-manage';
      manage.setAttribute('aria-pressed', String(picking));
      manage.setAttribute('aria-label', picking ? '退出多选' : '多选删除'); manage.title = picking ? '退出多选' : '多选删除';
      const mi = el('i', 'fa-solid fa-list-check'); mi.setAttribute('aria-hidden', 'true'); manage.append(mi);
      manage.addEventListener('click', () => { presetPicking = !picking; presetPicked.clear(); render(lastState); });
      triggerRow.append(manage);
    }
    if (half) triggerRow.append(half);

    const dir = el('div', 'qm-regex-preset-dir');
    dir.setAttribute('role', 'radiogroup');
    dir.setAttribute('aria-label', '预设列表');
    // 单选行：圆点 + 预设名（+ 版本号标签，仅版本系列的成员有）；本聊天绑定的那条带链环。多选时圆点换成勾选框，点按只勾选。
    const option = (name, tagText, shownName = name) => {
      const on = name === presets.current;
      const node = el('button', `qm-regex-preset-option${on ? ' is-current' : ''}`);
      node.type = 'button';
      node.dataset.value = name;
      if (picking) {
        const picked = presetPicked.has(name);
        node.dataset.key = `preset-pick:${name}`;
        node.classList.add('is-pick'); if (picked) node.classList.add('is-picked');
        node.setAttribute('role', 'checkbox'); node.setAttribute('aria-checked', String(picked));
        node.setAttribute('aria-label', `${name}${on ? '（正在用）' : ''}`); node.title = name;
        node.append(presetCheck(picked), el('span', 'qm-regex-preset-name', shownName));
        if (tagText !== undefined) node.append(el('span', 'qm-regex-preset-ver', tagText));
        node.addEventListener('click', () => { if (presetPicked.has(name)) presetPicked.delete(name); else presetPicked.add(name); render(lastState); });
        return node;
      }
      node.setAttribute('role', 'radio'); node.setAttribute('aria-checked', String(on));
      node.setAttribute('aria-label', `${name}${name === boundName ? '（本聊天绑定）' : ''}`); node.title = name;
      const dot = el('span', 'qm-regex-preset-radio'); dot.setAttribute('aria-hidden', 'true');
      node.append(dot, el('span', 'qm-regex-preset-name', shownName));
      if (tagText !== undefined) node.append(el('span', 'qm-regex-preset-ver', tagText));
      if (name === boundName) { const link = el('i', 'fa-solid fa-link qm-regex-preset-optbound'); link.setAttribute('aria-hidden', 'true'); node.append(link); }
      node.addEventListener('click', () => {
        if (!name || name === presets.current) return;
        Promise.resolve().then(() => actions.selectPreset(name))
          .catch(error => notify(error?.message || '预设切换失败', 'warning'));
      });
      return node;
    };
    for (const row of groupPresetNames(names)) {
      if (!row.grouped) { dir.append(option(row.name)); continue; }
      const key = `group:${row.base}`;
      const holdsCurrent = row.items.some(item => item.name === presets.current);
      const open = presetOpen.has(key) ? presetOpen.get(key) === true : holdsCurrent;
      const group = el('div', `qm-regex-preset-group${open ? ' is-open' : ''}${holdsCurrent ? ' has-current' : ''}`);
      const head = el('button', 'qm-regex-preset-group-head'); head.type = 'button';
      head.dataset.key = `preset-group:${row.base}`;
      head.setAttribute('aria-expanded', String(open));
      // family：同一家族下的几个系列（组名是共同前缀），行上显示各自的名字；否则是一个系列的各版本。
      const countText = `${row.items.length} 个${row.family ? '' : '版本'}`;
      head.setAttribute('aria-label', `${row.base}：${countText}`);
      const arrow = el('i', 'fa-solid fa-chevron-right qm-regex-preset-group-caret'); arrow.setAttribute('aria-hidden', 'true');
      head.append(el('span', 'qm-regex-preset-group-label', row.base), el('span', 'qm-regex-preset-group-count', countText), arrow);
      head.addEventListener('click', () => {
        const next = head.getAttribute('aria-expanded') !== 'true';
        presetOpen.set(key, next);
        head.setAttribute('aria-expanded', String(next));
        if (next) group.classList?.add('is-open'); else group.classList?.remove('is-open');
      });
      const body = el('div', 'qm-regex-preset-group-body');
      for (const item of row.items) body.append(option(item.name, item.versionText ? `v${item.versionText}` : row.family ? undefined : '原版', row.family ? item.label || item.name : row.base));
      if (picking) {
        // 整组勾选：组头前一个勾选框，点按把这一组的版本全勾上或全取消。
        const members = row.items.map(item => item.name), count = members.filter(name => presetPicked.has(name)).length;
        const all = count === members.length, some = count > 0 && !all;
        const pick = el('button', 'qm-regex-preset-group-pick'); pick.type = 'button'; pick.dataset.key = `preset-group-pick:${row.base}`;
        pick.setAttribute('role', 'checkbox'); pick.setAttribute('aria-checked', all ? 'true' : some ? 'mixed' : 'false');
        pick.setAttribute('aria-label', all ? `整组取消：${row.base}` : `整组选中：${row.base}`); pick.title = all ? '整组取消' : '整组选中';
        pick.append(presetCheck(all, some));
        pick.addEventListener('click', () => { for (const name of members) { if (all) presetPicked.delete(name); else presetPicked.add(name); } render(lastState); });
        const headRow = el('div', 'qm-regex-preset-group-row'); headRow.append(pick, head);
        group.append(headRow, body);
      } else group.append(head, body);
      dir.append(group);
    }
    if (picking) dir.append(presetPickBar());
    trigger.addEventListener('click', () => {
      if (trigger.disabled) return;
      if (side !== 'preset') { bar.side = 'preset'; bar.open = true; saveBar(); render(lastState); return; }
      const next = !dirOpen;
      bar.open = next; saveBar();
      if (hasWorld) { render(lastState); return; }
      trigger.setAttribute('aria-expanded', String(next));
      if (next) box.classList?.add('is-open'); else box.classList?.remove('is-open');
    });

    box.append(triggerRow, dir);
    if (worldOpen) box.append(renderWorldDirectory({ el, state: world, actions: actions.world, ui: worldUi, rerender: () => { if (!disposed && lastState) render(lastState); } }));
    return box;
  }

  // 编辑子页接管整个工具包面板（仿铃声列表的 lockPanel）：锁住当前高度，长表单内部滚动。
  function lockPanel(on) {
    const panel = root.closest?.('.sd-floor-panel');
    if (!panel?.classList) return;
    if (on) {
      if (!panel.classList.contains('qm-regex-subpage-open')) {
        const height = panel.getBoundingClientRect?.().height;
        if (height > 0) panel.style?.setProperty?.('--qm-regex-lock-h', `${Math.round(height)}px`);
      }
      panel.classList.add('qm-regex-subpage-open');
    } else {
      panel.classList.remove('qm-regex-subpage-open', 'qm-regex-field-full');
      panel.style?.removeProperty?.('--qm-regex-lock-h');
    }
  }

  // ST 原生正则编辑器的作用范围：1 用户输入 / 2 AI 输出 / 3 快捷命令 / 5 世界书 / 6 推理。
  const PLACEMENTS = Object.freeze([[1, '用户输入'], [2, 'AI 输出'], [3, '快捷命令'], [5, '世界书'], [6, '推理']]);
  const SUBSTITUTE = Object.freeze([[0, '不替换'], [1, '原样宏'], [2, '转义宏']]);

  // 可拖拽高度 + 一键展开的文本域。resize:vertical 由 CSS 给，展开按钮加/去 is-tall 类。
  // highlight=true 时在文本域后叠一层只读 <pre> 着色层（文字透明 + 光标可见），实现轻量语法高亮，无第三方依赖。
  // C-17 s2：全屏 = 铺满整个工具包面板（不是编辑器内容区）。面板加 qm-regex-field-full，编辑器让出定位基准，
  // 全屏层以面板为包含块 inset:0；同一时刻只允许一个全屏层。
  function expandButton(label, target) {
    const expand = el('button', 'qm-regex-expand'); expand.type = 'button';
    expand.dataset.key = 'editor-expand';
    expand.setAttribute('aria-label', `${label}：全屏`); expand.setAttribute('aria-pressed', 'false'); expand.title = '全屏';
    const ei = el('i', 'fa-solid fa-up-right-and-down-left-from-center'); ei.setAttribute('aria-hidden', 'true');
    expand.append(ei);
    expand.addEventListener('click', () => setFull(target, expand, !target.classList?.contains('is-full')));
    return expand;
  }
  function setFull(target, button, on) {
    const panel = root.closest?.('.sd-floor-panel');
    if (on) for (const other of root.querySelectorAll?.('.is-full') || []) if (other !== target) other.classList?.remove('is-full');
    target.classList?.toggle('is-full', on);
    panel?.classList?.toggle('qm-regex-field-full', on);
    // C-18：全屏层盖住整个面板，四角跟面板（= 当前主题）的圆角走；它不是面板的直接子节点，inherit 取不到。
    try {
      const radius = on && panel ? root.ownerDocument?.defaultView?.getComputedStyle?.(panel)?.borderRadius : '';
      if (radius) target.style?.setProperty?.('--qm-regex-full-radius', radius); else target.style?.removeProperty?.('--qm-regex-full-radius');
    } catch (_) {}
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? '退出全屏' : '全屏';
    const icon = button.querySelector?.('i');
    if (icon) icon.className = on ? 'fa-solid fa-down-left-and-up-right-to-center' : 'fa-solid fa-up-right-and-down-left-from-center';
  }
  function growTextarea(key, label, value, rows = 3, { highlight = false, bare = false } = {}) {
    const wrap = el('div', 'qm-regex-field');
    const area = el('textarea', `qm-regex-textarea${highlight ? ' is-code' : ''}`);
    area.id = `qm-regex-f-${key}`; area.dataset.key = `field:${key}`;
    area.value = value == null ? '' : String(value);
    area.setAttribute('rows', String(rows));
    if (bare) { area.setAttribute('aria-label', label); wrap.append(area); return { wrap, area }; }
    const bar = el('div', 'qm-regex-field-bar');
    const tag = el('label', 'qm-regex-field-label', label); tag.setAttribute('for', `qm-regex-f-${key}`);
    bar.append(tag, expandButton(label, wrap));
    if (!highlight) { wrap.append(bar, area); return { wrap, area }; }
    const box = el('div', 'qm-regex-codebox');
    const pre = el('pre', 'qm-regex-hl'); pre.setAttribute('aria-hidden', 'true');
    const paint = () => { try { pre.replaceChildren(...highlightSpans(area.value)); } catch (_) {} };
    paint();
    area.addEventListener('input', paint);
    area.addEventListener('scroll', () => { pre.scrollTop = area.scrollTop; pre.scrollLeft = area.scrollLeft; });
    box.append(pre, area);
    wrap.append(bar, box);
    return { wrap, area };
  }

  // 纯着色：{{宏}} / $1·$&·$<名> 反向引用 / \x 转义 / ()[]{} 分组 / .*+?|^$ 元字符；其余为普通文本。
  const HL_RE = /(\{\{[^}]*\}\})|(\$(?:\d+|&|<[^>]*>))|(\\[\s\S])|([()\[\]{}])|([.*+?|^$])/g;
  const HL_CLASS = ['qm-hl-macro', 'qm-hl-ref', 'qm-hl-esc', 'qm-hl-group', 'qm-hl-meta'];
  function highlightSpans(value) {
    const str = value == null ? '' : String(value);
    const nodes = [];
    const pushText = t => { if (t) nodes.push(document.createTextNode(t)); };
    let last = 0, m;
    HL_RE.lastIndex = 0;
    while ((m = HL_RE.exec(str))) {
      pushText(str.slice(last, m.index));
      const gi = [1, 2, 3, 4, 5].find(i => m[i] != null);
      const span = el('span', HL_CLASS[gi - 1], m[0]);
      nodes.push(span);
      last = m.index + m[0].length;
      if (m[0] === '') HL_RE.lastIndex++;   // 防零宽死循环
    }
    pushText(str.slice(last));
    pushText('​');   // 末行占位，防尾随换行塌陷
    return nodes;
  }

  // 编辑页分组候选：本来源已有的【标签】与自动折叠出的组名（去重，按出现顺序）。
  function groupChoices(state, source) {
    const items = state?.sources?.[source]?.items;
    if (!Array.isArray(items) || typeof actions.familyKey !== 'function') return [];
    const out = new Set();
    for (const item of items) { const tag = actions.familyKey(item?.name).tag; if (tag) out.add(tag); }
    if (typeof actions.group === 'function') for (const run of actions.group(items)) if (run.label) out.add(run.label);
    if (typeof actions.customGroupNames === 'function') for (const name of actions.customGroupNames()) out.add(name);
    return [...out];
  }

  function renderEditor(state) {
    const editing = state.editing;
    const isNew = editing.isNew === true;
    const source = editing.source;
    const base = isNew ? null : (typeof actions.readScript === 'function' ? actions.readScript({ source, id: editing.id, name: editing.name }) : null);
    if (!isNew && !base) { notify('这条正则已不存在，返回列表', 'warning'); try { actions.closeEditor?.(); } catch (_) {} return; }
    const data = base || {};
    root.closest?.('.sd-floor-panel')?.classList?.remove('qm-regex-field-full');
    const wrap = el('div', 'qm-regex-editor');
    const subhead = el('div', 'qm-regex-subhead');
    const back = el('button', 'qm-regex-back'); back.type = 'button';
    back.dataset.key = 'editor-back';
    back.setAttribute('aria-label', '返回正则列表');
    const bi = el('i', 'fa-solid fa-arrow-left'); bi.setAttribute('aria-hidden', 'true'); back.append(bi);
    back.addEventListener('click', () => { try { actions.closeEditor?.(); } catch (error) { notify(error?.message || '返回失败', 'warning'); } });
    subhead.append(back, el('h4', 'qm-regex-subtitle', isNew ? `新建${source === 'preset' ? '预设' : '全局'}正则` : '编辑正则'));

    const form = el('div', 'qm-regex-form');
    const nameField = el('input', 'qm-regex-input'); nameField.type = 'text';
    nameField.id = 'qm-regex-name'; nameField.dataset.key = 'field:scriptName';
    const origName = data.scriptName == null ? '' : String(data.scriptName);
    // C-22：分组不再写进名字。分组栏显示这条正则当前所在的组（手动归属优先，否则自动折叠出的组名），名字原样编辑。
    const fam = typeof actions.group === 'function';
    const origTag = (() => {
      if (isNew || !fam) return '';
      const items = state?.sources?.[source]?.items;
      const run = Array.isArray(items) ? actions.group(items).find(r => r.items.some(item => String(item.id) === String(editing.id))) : null;
      return run?.label || '';
    })();
    nameField.value = origName;
    nameField.placeholder = '脚本名称';
    const nameLabel = el('label', 'qm-regex-field-label', '脚本名称'); nameLabel.setAttribute('for', 'qm-regex-name');
    const nameWrap = el('div', 'qm-regex-field'); nameWrap.append(nameLabel, nameField);
    form.append(nameWrap);
    // C-22：分组栏 = 当前所在组；改成别的组名 = 设为自定义分组并挪到该组末尾；留空 = 回到自动分组。
    let groupField = null;
    if (fam) {
      groupField = el('input', 'qm-regex-input qm-regex-group-field'); groupField.type = 'text';
      groupField.id = 'qm-regex-group'; groupField.dataset.key = 'field:group';
      groupField.value = origTag; groupField.placeholder = '留空＝自动归类';
      const known = groupChoices(state, source);
      const groupLabel = el('label', 'qm-regex-field-label', '分组'); groupLabel.setAttribute('for', 'qm-regex-group');
      const groupWrap = el('div', 'qm-regex-field'); groupWrap.append(groupLabel, groupField);
      if (known.length) {
        // C-18：已有组做成一排可点的小标签（原生 datalist 的下拉带系统滚动条，样式改不了）。
        const chips = el('div', 'qm-regex-group-chips');
        chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', '已有分组');
        for (const name of known) {
          const chip = el('button', `qm-regex-group-chip${name === origTag ? ' is-on' : ''}`, name); chip.type = 'button';
          chip.dataset.key = `group-chip:${name}`;
          chip.addEventListener('click', () => {
            groupField.value = groupField.value.trim() === name ? '' : name;
            for (const other of chips.children) { if (other.textContent === groupField.value) other.classList?.add('is-on'); else other.classList?.remove('is-on'); }
          });
          chips.append(chip);
        }
        groupWrap.append(chips);
      }
      form.append(groupWrap);
    }

    const find = growTextarea('findRegex', '查找正则表达式', data.findRegex, 2, { highlight: true });
    const replace = growTextarea('replaceString', '替换为', data.replaceString, 3, { highlight: true });
    const trim = growTextarea('trimStrings', '修剪掉', (Array.isArray(data.trimStrings) ? data.trimStrings : []).join('\n'), 2);
    form.append(find.wrap, replace.wrap, trim.wrap);

    // 圆点式多选：选中显示实心圆点。作用范围与其他选项各自 3 等分列。
    const optButton = (keyName, value, label, on) => {
      const b = el('button', `qm-regex-opt${on ? ' is-on' : ''}`); b.type = 'button';
      b.dataset.key = `${keyName}:${value}`;
      b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', String(on));
      b.setAttribute('aria-label', label);
      const dot = el('span', 'qm-regex-opt-dot'); dot.setAttribute('aria-hidden', 'true');
      b.append(dot, el('span', 'qm-regex-opt-text', label));
      b.addEventListener('click', () => { const next = !b.classList?.contains('is-on'); if (next) b.classList?.add('is-on'); else b.classList?.remove('is-on'); b.setAttribute('aria-checked', String(next)); });
      return b;
    };

    // 作用范围多选（ST：placement）
    const placeSet = new Set((Array.isArray(data.placement) ? data.placement : [2]).map(Number));
    const placeField = el('div', 'qm-regex-field');
    placeField.append(el('span', 'qm-regex-field-label', '作用范围'));
    const placeGrid = el('div', 'qm-regex-optgrid qm-regex-optgrid-col');
    const placeChecks = new Map();
    for (const [value, label] of PLACEMENTS) { const b = optButton('place', value, label, placeSet.has(value)); placeChecks.set(value, b); placeGrid.append(b); }
    placeField.append(placeGrid);

    // 其他选项（ST：已禁用 / 在编辑时运行 / 仅影响显示 / 仅影响后端提示词）
    const flagDefs = [['disabled', '已禁用', data.disabled === true], ['runOnEdit', '在编辑时运行', data.runOnEdit !== false],
      ['markdownOnly', '仅影响显示', data.markdownOnly === true], ['promptOnly', '仅影响后端提示词', data.promptOnly === true]];
    const flagField = el('div', 'qm-regex-field');
    flagField.append(el('span', 'qm-regex-field-label', '其他选项'));
    const flagGrid = el('div', 'qm-regex-optgrid qm-regex-optgrid-col');
    const flagChecks = new Map();
    for (const [key, label, on] of flagDefs) { const b = optButton('flag', key, label, on); flagChecks.set(key, b); flagGrid.append(b); }
    flagField.append(flagGrid);
    // C-16 s6：作用范围与其他选项分左右两列。
    const optCols = el('div', 'qm-regex-optcols');
    optCols.append(placeField, flagField);
    form.append(optCols);

    // 正则表达式查找宏 + 深度：同排。深度合并为单一「深度」标签下的 min/max 两格。
    const subSel = el('select', 'qm-regex-select'); subSel.dataset.key = 'field:substituteRegex';
    for (const [value, label] of SUBSTITUTE) { const o = el('option', '', label); o.value = String(value); if (Number(data.substituteRegex || 0) === value) o.selected = true; subSel.append(o); }
    subSel.value = String(Number(data.substituteRegex || 0));
    const subLabel = el('label', 'qm-regex-field-label', '正则表达式查找宏'); subLabel.setAttribute('for', 'qm-regex-sub'); subSel.id = 'qm-regex-sub';
    const subWrap = el('div', 'qm-regex-field qm-regex-macro'); subWrap.append(subLabel, subSel);
    const depthMin = el('input', 'qm-regex-input qm-regex-depth'); depthMin.type = 'number'; depthMin.dataset.key = 'field:minDepth';
    depthMin.value = data.minDepth == null ? '' : String(data.minDepth); depthMin.placeholder = '最小';
    const depthMax = el('input', 'qm-regex-input qm-regex-depth'); depthMax.type = 'number'; depthMax.dataset.key = 'field:maxDepth';
    depthMax.value = data.maxDepth == null ? '' : String(data.maxDepth); depthMax.placeholder = '最大';
    const depthWrap = el('div', 'qm-regex-field qm-regex-depths');
    const depthPair = el('div', 'qm-regex-depth-pair'); depthPair.append(depthMin, depthMax);
    depthWrap.append(el('span', 'qm-regex-field-label', '深度'), depthPair);
    const macroRow = el('div', 'qm-regex-macro-row');
    macroRow.append(subWrap, depthWrap);
    form.append(macroRow);

    // C-16 s6：测试区——标题只写「测试」；输入框 + 按钮常驻，预览默认隐藏、运行后浮现；美化模式开关。拿当前表单字段跑纯函数，不写 ST。
    const testIn = growTextarea('testInput', '测试输入', '', 2, { bare: true });
    testIn.area.placeholder = '粘贴要测试的原文';
    const testOut = el('pre', 'qm-regex-testout', '');
    // C-17 s1：美化模式 = 把替换结果当 HTML 渲染（与 ST「仅影响显示」的信息栏类正则同感）。沙箱 iframe：
    // 不给 allow-scripts，脚本一律不跑；allow-same-origin 仅用于读内容高度自适应。
    const testFrame = el('iframe', 'qm-regex-testframe');
    testFrame.setAttribute('sandbox', 'allow-same-origin'); testFrame.setAttribute('title', '美化预览');
    testFrame.setAttribute('referrerpolicy', 'no-referrer'); testFrame.hidden = true;
    testFrame.addEventListener('load', () => {
      try {
        const doc = testFrame.contentDocument;
        const height = Math.max(doc?.documentElement?.scrollHeight || 0, doc?.body?.scrollHeight || 0);
        if (height > 0) testFrame.style?.setProperty?.('--qm-frame-h', `${Math.ceil(height) + 2}px`);
      } catch (_) {}
    });
    const testBtn = el('button', 'qm-regex-selact', '运行测试'); testBtn.type = 'button'; testBtn.dataset.key = 'editor-test';
    testBtn.setAttribute('aria-label', '用当前字段测试替换效果');
    const collect = () => ({
      scriptName: nameField.value.trim(),
      findRegex: find.area.value,
      replaceString: replace.area.value,
      trimStrings: trim.area.value.split('\n').map(s => s.trim()).filter(Boolean),
      placement: [...placeChecks].filter(([, b]) => b.classList?.contains('is-on')).map(([v]) => v),
      markdownOnly: flagChecks.get('markdownOnly').classList?.contains('is-on') === true,
      promptOnly: flagChecks.get('promptOnly').classList?.contains('is-on') === true,
      runOnEdit: flagChecks.get('runOnEdit').classList?.contains('is-on') === true,
      disabled: flagChecks.get('disabled').classList?.contains('is-on') === true,
      substituteRegex: Number(subSel.value) || 0,
      minDepth: depthMin.value === '' ? null : Number(depthMin.value),
      maxDepth: depthMax.value === '' ? null : Number(depthMax.value),
    });
    const showOut = text => {
      testFrame.hidden = true;
      testOut.hidden = false;
      testOut.textContent = text == null ? '' : String(text);
      if (testOut.textContent) testOut.classList?.remove('is-empty'); else testOut.classList?.add('is-empty');
    };
    const frameDoc = html => {
      let ink = '';
      try { ink = getComputedStyle(testOut).color || ''; } catch (_) {}
      const base = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>html{color-scheme:light dark}body{margin:8px;font:13px/1.55 system-ui,sans-serif;${ink ? `color:${ink};` : ''}word-break:break-word}</style>`;
      return base + String(html ?? '');
    };
    const showFrame = html => {
      testOut.hidden = true;
      testOut.classList?.add('is-empty');
      testFrame.style?.removeProperty?.('--qm-frame-h');
      testFrame.srcdoc = frameDoc(html);
      testFrame.hidden = false;
    };
    const hasOutput = () => !testOut.classList?.contains('is-empty') || testFrame.hidden === false;
    showOut('');
    // 美化模式：开启后按 HTML 渲染替换结果（沙箱 iframe，脚本不执行）；关闭 = 代码模式，显示替换后的原始文本。
    let beautify = false;
    const beautifyBtn = el('button', 'qm-regex-beautify'); beautifyBtn.type = 'button'; beautifyBtn.dataset.key = 'editor-beautify';
    beautifyBtn.setAttribute('role', 'switch'); beautifyBtn.setAttribute('aria-checked', 'false');
    beautifyBtn.setAttribute('aria-label', '美化模式'); beautifyBtn.title = '美化模式：按 HTML 渲染替换结果（脚本不执行）';
    const bbi = el('i', 'fa-solid fa-wand-magic-sparkles'); bbi.setAttribute('aria-hidden', 'true');
    beautifyBtn.append(bbi, el('span', 'qm-regex-beautify-text', '美化模式'));
    const runTest = () => {
      try {
        const preview = typeof actions.preview === 'function' ? actions.preview(collect(), testIn.area.value) : { ok: true, output: testIn.area.value };
        if (!preview.ok) { showOut(`⚠ ${preview.error || '正则无效'}`); return; }
        if (beautify) showFrame(preview.output); else showOut(preview.output);
      } catch (error) { showOut(`⚠ ${error?.message || '测试失败'}`); }
    };
    beautifyBtn.addEventListener('click', () => {
      beautify = !beautify;
      beautifyBtn.classList?.toggle('is-on', beautify);
      beautifyBtn.setAttribute('aria-checked', String(beautify));
      if (hasOutput()) runTest();
    });
    testBtn.addEventListener('click', runTest);
    const testHead = el('div', 'qm-regex-test-head');
    const testTitle = el('h5', 'qm-regex-test-title', '测试'); testTitle.dataset.key = 'editor-test-title';
    const testWrap = el('section', 'qm-regex-test');
    // C-17 s2：全屏图标紧跟「测试」标题，全屏的是整个测试区（输入 + 预览），去掉输入框上多余的「测试」小标题。
    const testLead = el('div', 'qm-regex-test-lead');
    testLead.append(testTitle, expandButton('测试', testWrap));
    testHead.append(testLead, beautifyBtn);
    const testBody = el('div', 'qm-regex-test-body');
    testBody.append(testIn.wrap, testBtn, testOut, testFrame);
    testWrap.append(testHead, testBody);
    form.append(testWrap);

    // 底部动作：取消（左）/ 保存（右），图标小按钮分置两端。
    const foot = el('div', 'qm-regex-editor-foot');
    const cancel = el('button', 'qm-regex-footbtn is-quiet', ''); cancel.type = 'button'; cancel.dataset.key = 'editor-cancel';
    cancel.setAttribute('aria-label', '取消'); cancel.title = '取消';
    const ci = el('i', 'fa-solid fa-xmark'); ci.setAttribute('aria-hidden', 'true'); cancel.append(ci);
    cancel.addEventListener('click', () => { try { actions.closeEditor?.(); } catch (error) { notify(error?.message || '取消失败', 'warning'); } });
    const save = el('button', 'qm-regex-footbtn is-primary', ''); save.type = 'button'; save.dataset.key = 'editor-save';
    save.setAttribute('aria-label', '保存'); save.title = '保存';
    const si = el('i', 'fa-solid fa-check'); si.setAttribute('aria-hidden', 'true'); save.append(si);
    save.addEventListener('click', () => {
      if (save.disabled) return;
      const script = collect();
      if (!script.scriptName) { notify('请先填写正则名称', 'warning'); return; }
      // C-20：保存与移动一样有等待态——按钮转圈、暂时锁住，避免用户以为没生效而反复点。
      const setBusy = on => {
        save.disabled = on; cancel.disabled = on;
        save.classList?.toggle('is-busy', on);
        save.setAttribute('aria-busy', String(on));
        save.title = on ? '保存中' : '保存';
        const glyph = el('i', on ? 'fa-solid fa-spinner fa-spin' : 'fa-solid fa-check');
        glyph.setAttribute('aria-hidden', 'true');
        save.replaceChildren(glyph);
      };
      setBusy(true);
      const run = isNew
        ? actions.insert({ source, script })
        : actions.saveScript({ source, id: editing.id, name: editing.name, script });
      // C-18 / C-20 / C-22：分组有变动时，保存后再设手动归属（留空＝回到自动分组）；两步都完成才关页面，期间保持等待态。
      const tag = groupField ? groupField.value.trim() : '';
      Promise.resolve().then(() => run).then(async result => {
        if (result === null) { setBusy(false); return; }
        const id = typeof result === 'string' && result ? result : editing.id;
        if (groupField && tag !== origTag && id && typeof actions.retag === 'function') await actions.retag({ items: [{ source, id, name: script.scriptName }], tag });
        setBusy(false);
        actions.closeEditor?.();
      }).catch(error => { setBusy(false); notify(error?.message || '保存失败', 'warning'); });
    });
    foot.append(cancel, save);

    wrap.replaceChildren(subhead, form, foot);
    root.replaceChildren(wrap);
  }

  function render(state) {
    if (disposed || !state) return;
    lastState = state;
    clearPresetCleanups();
    if (state.editing && typeof actions.saveScript === 'function') {
      // C-20：编辑页由它自己持有用户正在输入的内容。保存过程中的状态刷新（写回开始/结束）不再重建编辑页，
      // 否则会「闪一下」把用户刚填的内容和滚动位置抹掉，看着像保存失效。目标（来源/条目/名字）变了才重建。
      const key = `${state.editing.source}:${state.editing.isNew ? `new:${state.editing.source}` : `${state.editing.id}:${state.editing.name || ''}`}`;
      lockPanel(true);
      if (editorKey === key) return;
      if (!editorKey) rememberScroll();          // 进编辑页前记下列表位置
      editorKey = key;
      renderEditor(state);
      return;
    }
    if (editorKey) { editorKey = ''; }           // 离开编辑页：列表位置沿用进编辑前记下的
    lockPanel(false);
    const { view, sources } = state;
    const binding = state.binding && typeof state.binding === 'object' ? state.binding : { enabled: false, overrides: {} };
    // C-23：「已绑定」标记用与控制器相同的绑定键（预设正则带当前预设名），旧版缺预设名的键也认。
    const presetName = state.sources?.preset?.name || '';
    const bound = key => {
      if (!binding.enabled || !binding.overrides) return false;
      const has = k => Object.prototype.hasOwnProperty.call(binding.overrides, k);
      const [src, ...rest] = String(key).split(':');
      const real = typeof actions.bindingKey === 'function' ? actions.bindingKey(src, presetName, rest.join(':')) : key;
      return has(real) || has(key);
    };
    const pending = Array.isArray(state.pending) ? state.pending : [];
    const keep = focusedKey(), scroll = root.scrollTop;
    const tools = el('div', 'qm-regex-tools');
    // C-15 s9：视图切换按钮移除（单一模式）；控制器仍保留 setView 便于回退。
    // C-11d：绑定此聊天总开关。开着时，随手拨动任一开关即记入本聊天，进聊天自动套用。
    if (typeof actions.setBindingEnabled === 'function') {
      const bindBtn = el('button', `qm-regex-tool qm-regex-bind-toggle${binding.enabled ? ' is-on' : ''}`); bindBtn.type = 'button';
      bindBtn.dataset.key = 'bind';
      bindBtn.setAttribute('aria-pressed', String(binding.enabled === true));
      bindBtn.setAttribute('aria-label', `绑定此聊天：${binding.enabled ? '已开启，进聊天自动套用预设与正则' : '未开启'}`);
      bindBtn.title = binding.enabled ? '绑定此聊天（已开启：之后的正则开关改动自动记入本聊天）' : '绑定此聊天（开启时记住此刻的预设与全部正则开关，进聊天自动恢复）';
      const bg = el('i', 'fa-solid fa-link'); bg.setAttribute('aria-hidden', 'true');
      bindBtn.append(bg, el('span', 'qm-regex-tool-label', '绑定此聊天'));
      bindBtn.addEventListener('click', () => {
        if (bindBtn.disabled) return;
        Promise.resolve().then(() => actions.setBindingEnabled(!binding.enabled))
          .catch(error => notify(error?.message || '绑定切换失败', 'warning'));
      });
      tools.append(bindBtn);
      // C-27：绑定极简化——不显示已记条数、不提供逐条清空；开绑定即记下此刻的预设与全部开关，之后拨动静默覆盖。
    }
    // C-26：搜索——工具条下方一行输入框；按名字或组名过滤，搜索中组自动展开、不显示移动落点。
    let searchBox = null;
    if (typeof actions.setQuery === 'function') {
      searchBox = el('div', 'qm-regex-search');
      const input = el('input', 'qm-regex-search-input'); input.type = 'search';
      input.value = typeof state.query === 'string' ? state.query : '';
      input.placeholder = '搜索正则或组名'; input.dataset.key = 'search';
      input.setAttribute('aria-label', '搜索正则或组名');
      const si = el('i', 'fa-solid fa-magnifying-glass'); si.setAttribute('aria-hidden', 'true');
      // 输入法组字期间不刷新，避免中文输入被打断。
      let composing = false;
      input.addEventListener('compositionstart', () => { composing = true; });
      input.addEventListener('compositionend', () => { composing = false; actions.setQuery(input.value); });
      input.addEventListener('input', () => { if (!composing) actions.setQuery(input.value); });
      input.addEventListener('keydown', event => { if (event?.key === 'Escape' && input.value) { event.preventDefault?.(); actions.setQuery(''); } });
      searchBox.append(si, input);
    }
    const managing = state.managing === true;
    // C-19：管理栏三个开关只靠文字变色表示选中，不再给底色块（避免和卡片底色打架、也在三种主题下表现一致）。
    const selectedSet = new Set(Array.isArray(state.selected) ? state.selected : []);
    const selected = key => selectedSet.has(key);
    // C-15 s7：拾取移动——当前拾起的条目（同源）；视图据此在同源行前/列表尾显示插入位。
    const picking = Array.isArray(state.picking) ? state.picking : [];
    const g = sources.global, p = sources.preset;
    const anyWritable = g.writable === true || p.writable === true;
    // C-14f：管理态总开关（仅可写时出现）。进管理态后行变多选 + 排序 + 点名编辑，批量操作走底部工具条。
    // C-15 s5：回收站。C-16 s5：控件常显（即便为空），可写时就给入口；点按切到「已删除」列表，再点返回。
    const recycle = state.recycle && typeof state.recycle === 'object' ? state.recycle : { open: false, count: 0, items: [] };
    if (anyWritable && typeof actions.setManaging === 'function') {
      const manageBtn = el('button', `qm-regex-tool qm-regex-manage-toggle${managing ? ' is-on' : ''}`); manageBtn.type = 'button';
      manageBtn.dataset.key = 'manage';
      manageBtn.setAttribute('aria-pressed', String(managing));
      manageBtn.setAttribute('aria-label', `管理条目：${managing ? '已开启，可多选/排序/编辑' : '未开启'}`);
      manageBtn.title = managing ? '管理条目（已开启：多选、删除、复制、排序、改分组、新建、点名编辑）' : '管理条目（多选、删除、复制、排序、改分组、新建、点名编辑）';
      const mg = el('i', 'fa-solid fa-sliders'); mg.setAttribute('aria-hidden', 'true');
      manageBtn.append(mg, el('span', 'qm-regex-tool-label', '管理'));
      // C-16 s5 / C-19：回收站开着时点「管理」——先退出回收站再进管理；控制器保证两者互斥。
      manageBtn.addEventListener('click', () => {
        try { if (recycle.open) actions.setRecycle?.(false); actions.setManaging(!managing); }
        catch (error) { notify(error?.message || '管理切换失败', 'warning'); }
      });
      tools.append(manageBtn);
    }
    if (typeof actions.setRecycle === 'function' && anyWritable) {
      const binBtn = el('button', `qm-regex-tool qm-regex-recycle-toggle${recycle.open ? ' is-on' : ''}`); binBtn.type = 'button';
      binBtn.dataset.key = 'recycle';
      binBtn.setAttribute('aria-pressed', String(recycle.open));
      binBtn.setAttribute('aria-label', recycle.open ? '回收站：已打开，点按返回正则列表' : `回收站：${recycle.count} 条已删除，点按查看`);
      binBtn.title = recycle.open ? '回收站（返回正则列表）' : `回收站（${recycle.count} 条已删除，可还原）`;
      const bi = el('i', 'fa-solid fa-trash-can'); bi.setAttribute('aria-hidden', 'true');
      binBtn.append(bi, el('span', 'qm-regex-tool-label', recycle.open ? '返回' : `回收站 ${recycle.count}`));
      binBtn.addEventListener('click', () => { try { actions.setRecycle(!recycle.open); } catch (error) { notify(error?.message || '回收站切换失败', 'warning'); } });
      tools.append(binBtn);
    }
    // C-16 s1：写回 / 重绘聊天进行中的状态提示（工具行尾小转圈），让用户知道操作已被接收。
    if (state.writing === true || state.reloading === true) {
      const status = el('span', 'qm-regex-status');
      status.dataset.key = 'status';
      status.setAttribute('role', 'status');
      const si = el('i', 'fa-solid fa-spinner fa-spin'); si.setAttribute('aria-hidden', 'true');
      status.append(si, el('span', 'qm-regex-status-text', state.writing === true ? '写入中' : '刷新聊天中'));
      tools.append(status);
    }
    // C-17 s4：工具行独立成一张窄条卡（bind / manage / recycle），保持 space-between 排开。
    const toolsCard = el('section', 'qm-regex-card qm-regex-card-tools');
    toolsCard.append(tools);
    // 回收站视图：替换正则卡，显示「已删除」列表 + 还原；底部小字说明内存态。
    if (recycle.open) { root.replaceChildren(toolsCard, recycleList(recycle)); if (listScroll > 0) root.scrollTop = listScroll; return; }
    const busy = Array.isArray(state.busy) ? state.busy : [];
    const query = typeof state.query === 'string' ? state.query : '';
    const common = { pending, bound, managing, selected, selectedKeys: [...selectedSet], picking, busy, writing: state.writing === true, query };
    // C-17 s4：多选工具条套在置顶毛玻璃固钉层内（selbar 本身仍 sticky 0，方形毛玻璃撑着背景）。
    const globalCard = section('全局正则', g.available ? `${g.items.length} 条` : '', g.items, view,
      { unavailable: g.available ? '' : '未读取到全局正则（正则扩展可能未加载）', source: 'global', writable: g.writable === true, siblings: g.items, duplicates: g.duplicates || {}, ...common });
    // C-14e：预设名已在页顶快切里，卡内不再重复。C-26：未被允许运行时给醒目标记＋「允许」；出厂开关（保存/恢复）。
    const presetHead = [];
    if (p.available && p.items.length && !p.allowed && typeof actions.allowPreset === 'function') {
      const warn = el('span', 'qm-regex-allow');
      warn.setAttribute('role', 'status');
      warn.title = 'ST 对每个预设自带的正则有单独的「允许运行」开关；未允许时这些正则不会执行（开关显示不代表在运行）。';
      const allow = el('button', 'qm-regex-allow-btn', '允许'); allow.type = 'button'; allow.dataset.key = 'allow-preset';
      allow.setAttribute('aria-label', '允许当前预设的正则运行');
      allow.addEventListener('click', event => { event?.stopPropagation?.(); try { actions.allowPreset(); } catch (error) { notify(error?.message || '允许失败', 'warning'); } });
      warn.append(el('span', 'qm-regex-allow-text', '未允许运行'), allow);
      presetHead.push(warn);
    }
    if (p.available && p.writable && p.items.length && !managing && typeof actions.saveFactoryDefaults === 'function') {
      // C-27：出厂开关改为两个带小字的按钮——「存为默认设置」常驻；有默认值时再给「恢复默认」。
      // 保存中的等待态显示在各条开关上（控制器把预设正则标为 pending），按钮本身不转圈。
      const textBtn = (key, label, title, glyph, run) => {
        const b = el('button', `qm-regex-tool qm-regex-factory`); b.type = 'button'; b.dataset.key = key;
        b.setAttribute('aria-label', title); b.title = title;
        const i = el('i', `fa-solid ${glyph}`); i.setAttribute('aria-hidden', 'true');
        b.append(i, el('span', 'qm-regex-tool-label', label));
        if (state.writing === true) b.disabled = true;
        b.addEventListener('click', event => { event?.stopPropagation?.(); if (b.disabled) return; Promise.resolve().then(run).catch(error => notify(error?.message || `${label}失败`, 'warning')); });
        return b;
      };
      const tools = el('span', 'qm-regex-factory-group');
      tools.append(textBtn('factory-save', '存为默认设置', p.hasFactory ? '把当前开关重新存为本预设的默认设置（随预设导出）' : '把当前开关存为本预设的默认设置（随预设导出）', 'fa-floppy-disk',
        () => { if (p.hasFactory && !confirmFactory()) return null; return actions.saveFactoryDefaults(); }));
      if (p.hasFactory && typeof actions.restoreFactoryDefaults === 'function') {
        tools.append(textBtn('factory-restore', '恢复默认', '把本预设正则的开关恢复为默认设置', 'fa-arrow-rotate-left', () => actions.restoreFactoryDefaults()));
      }
      presetHead.push(tools);
    }
    const presetNote = p.available ? `${p.items.length} 条` : '';
    const presetCard = section('预设正则', presetNote, p.items, view,
      { unavailable: p.available ? '' : '当前 ST 版本不支持预设正则', source: 'preset', writable: p.writable === true, siblings: p.items, duplicates: p.duplicates || {}, extraHead: presetHead, ...common });
    if (p.available && p.items.length && !p.allowed) presetCard.classList.add('is-not-allowed');
    const presets = state.presets && typeof state.presets === 'object' ? state.presets : { available: false, names: [] };
    const head = presets.available && typeof actions.selectPreset === 'function' ? [presetDirectory(presets, binding, state.world || null)] : [];
    // 管理态选择工具条随状态条件渲染（撤销已并入回收站）。
    const dock = managing ? el('div', 'qm-regex-seldock') : null;
    if (dock) dock.append(selectionBar([...selectedSet], sources));
    // 预设目录与世界书目录各自有内滚动：重绘换了节点会回到顶上（之后往上滚就滚不动），记下再放回。
    const innerScroll = ['.qm-regex-preset-dir', '.qm-world-dir'].map(sel => [sel, root.querySelector?.(sel)?.scrollTop || 0]);
    root.replaceChildren(...head, toolsCard, ...(searchBox ? [searchBox] : []), ...(dock ? [dock] : []), globalCard, presetCard);
    for (const [sel, top] of innerScroll) { const node = top > 0 ? root.querySelector?.(sel) : null; if (node) node.scrollTop = top; }
    // C-20：回到列表时还原进编辑页前的位置（重绘时 root 可见，scrollTop 已归 0）。
    if (typeof listScroll === 'number' && listScroll > 0) root.scrollTop = listScroll;
    // 改名输入框出现时直接聚焦并全选。
    if (renaming) { const field = [...(root.querySelectorAll?.('.qm-regex-rename') || [])][0]; try { field?.focus?.(); field?.select?.(); } catch (_) {} if (!field) renaming = ''; return; }
    if (keep) {
      const back = [...(root.querySelectorAll?.('[data-key]') || [])].find(node => node.dataset.key === keep);
      back?.focus?.({ preventScroll: true });   // 位置已经放回了；不让聚焦再把它滚到别处（展开的书名在上方时会把列表拽回顶上）
      // C-26：搜索框重绘后光标放回末尾，连续输入不被打断。
      if ((keep === 'search' || keep === 'world-books-q') && back && typeof back.setSelectionRange === 'function') { const n = String(back.value || '').length; try { back.setSelectionRange(n, n); } catch (_) {} }
    }
  }

  // 多选工具条：全选/清空、删除（二次确认）、复制、复制到另一来源、移入分组、取消管理。
  function selectionBar(keys, sources) {
    const bar = el('div', 'qm-regex-selbar');
    const items = keys.map(key => {
      const [source, ...rest] = String(key).split(':'); const id = rest.join(':');
      const found = (sources?.[source]?.items || []).find(item => String(item.id) === id);
      return found ? { source, id, name: found.name } : null;
    }).filter(Boolean);
    const count = items.length;
    bar.append(el('span', 'qm-regex-selbar-count', `已选 ${count} 条`));
    // C-18：操作按钮改纯图标（名称留在 aria-label / title）。
    const act = (label, className, key, glyph, run) => {
      const b = el('button', `qm-regex-selact is-icon ${className}`); b.type = 'button';
      b.dataset.key = `sel-act:${key}`;
      b.setAttribute('aria-label', label); b.title = label;
      const ic = el('i', `fa-solid ${glyph}`); ic.setAttribute('aria-hidden', 'true'); b.append(ic);
      if (!count && key !== 'cancel') { b.disabled = true; }
      b.addEventListener('click', () => { if (b.disabled) return; Promise.resolve().then(() => run(items)).catch(error => notify(error?.message || `${label}失败`, 'warning')); });
      return b;
    };
    bar.append(
      // C-17 s5：导出选中条目（导入在各卡头，按钮在哪张卡就导入到哪里）。
      act('导出', '', 'export', 'fa-file-export', its => actions.exportMany({ items: its })),
      act('删除', 'is-danger', 'del', 'fa-trash-can', its => { if (!confirmDelete(its.length)) return; return actions.removeMany({ items: its }); }),
      act('复制', '', 'copy', 'fa-copy', its => actions.copyMany({ items: its })),
      // C-15 s9 / C-18：移入分组 = 真正归入该组（必要时写【标签】并挪到该组末尾）；留空 = 去掉标签回到自动归类。
      act('移入分组', '', 'group', 'fa-folder-plus', its => { const to = askGroup(); if (to === null) return; return typeof actions.retag === 'function' ? actions.retag({ items: its, tag: to }) : actions.regroup({ items: its, to }); }),
      act('取消', 'is-quiet', 'cancel', 'fa-xmark', () => actions.setManaging(false)),
    );
    return bar;
  }

  // 二次确认 / 分组名输入：优先用宿主的原生对话框；测试 fake DOM 无 window 时放行（默认不阻断）。
  function confirmDelete(n) {
    const confirm = root.ownerDocument?.defaultView?.confirm;
    return typeof confirm === 'function' ? confirm(`确定删除选中的 ${n} 条正则？可在回收站还原。`) : true;
  }
  function confirmFactory() {
    const confirm = root.ownerDocument?.defaultView?.confirm;
    return typeof confirm === 'function' ? confirm('把当前开关重新存为本预设的默认设置？') : true;
  }
  function askGroup() {
    const prompt = root.ownerDocument?.defaultView?.prompt;
    if (typeof prompt !== 'function') return '';
    const value = prompt('移入分组名（留空＝取消手动分组）：', '');
    return value === null ? null : String(value).trim();
  }

  // C-15 s5：回收站列表。样式同正则卡；每条尾部换成还原图标。顶部「全部还原」，底部内存态小字。
  function recycleList(recycle) {
    const card = el('section', 'qm-regex-card qm-regex-recycle');
    const head = el('header', 'qm-regex-card-head');
    head.append(el('h4', 'qm-regex-title', '已删除'));
    head.append(el('span', 'qm-regex-note', `${recycle.count} 条`));
    if (recycle.count && typeof actions.undoRemove === 'function') {
      const all = el('button', 'qm-regex-tool qm-regex-recycle-all'); all.type = 'button';
      all.dataset.key = 'recycle-all';
      all.setAttribute('aria-label', `全部还原 ${recycle.count} 条`); all.title = '全部还原';
      const ic = el('i', 'fa-solid fa-rotate-left'); ic.setAttribute('aria-hidden', 'true');
      all.append(ic, el('span', 'qm-regex-tool-label', '全部还原'));
      all.addEventListener('click', () => { Promise.resolve().then(() => actions.undoRemove({})).catch(error => notify(error?.message || '还原失败', 'warning')); });
      head.append(all);
    }
    card.append(head);
    const box = el('div', 'qm-regex-list');
    if (!recycle.items.length) box.append(el('p', 'qm-regex-empty', '回收站是空的'));
    for (const entry of recycle.items) {
      const node = el('div', 'qm-regex-row qm-regex-trash-row');
      node.dataset.key = `trash:${entry.key}`;
      const name = el('span', 'qm-regex-name', entry.name); name.title = entry.name;
      // C-16 s5：预设来源的归属改为灰色小字组名（独立 span），不再用「（预设「X」）」括号拼名。
      let origin = null;
      if (entry.source === 'preset') {
        origin = el('span', 'qm-regex-trash-origin', entry.preset || '预设');
        origin.title = entry.preset ? `来自预设「${entry.preset}」` : '来自预设';
      }
      const restore = el('button', 'qm-regex-trash-restore'); restore.type = 'button';
      restore.dataset.key = `restore:${entry.key}`;
      restore.setAttribute('aria-label', `还原「${entry.name}」`); restore.title = '还原';
      const ri = el('i', 'fa-solid fa-rotate-left'); ri.setAttribute('aria-hidden', 'true');
      restore.append(ri);
      restore.addEventListener('click', () => { Promise.resolve().then(() => actions.undoRemove({ keys: [entry.key] })).catch(error => notify(error?.message || '还原失败', 'warning')); });
      node.append(name, ...(origin ? [origin] : []), restore);
      box.append(node);
    }
    card.append(box);
    card.append(el('p', 'qm-regex-recycle-note', '刷新或重启 ST 后自动清空'));
    return card;
  }

  function dispose() { disposed = true; clearPresetCleanups(); lockPanel(false); root.replaceChildren?.(); }
  return Object.freeze({ render, dispose });
}
