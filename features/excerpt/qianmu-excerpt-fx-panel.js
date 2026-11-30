// 书摘成图 · 属性页「效果」一节：给选中的图层加效果（菜单）、调参数、排先后、开关、删除，以及效果方案（存、套用、改名、删除）。
// 只管画控件；改动、算图与存设置都交给排版台（host）。效果从上到下依次作用。
import {EFFECTS, EFFECT_TYPES, EFFECT_LIMIT, nextSeed} from './qianmu-excerpt-effects.js';

// host：{ui: {make, button, textButton, icon}, append(node), slider, segmented, colorSwatch, openPop, closePop, menuRow, askText, askConfirm,
//   presets() → [{id, name, effects}], add(type), update(effectId, mutate, {draft, key}), commit(), move(effectId, step), remove(effectId),
//   savePreset(name), applyPreset(preset), renamePreset(id, name), deletePreset(id)}
export function buildFxSection(host, element, {disabled = false} = {}) {
    const {make, button, textButton, icon} = host.ui;
    const effects = element.props?.effects || [];
    const line = (label, ...controls) => { const node = make('div', 'qm-xs-row'); node.append(make('span', 'qm-xs-row-label', label), ...controls); return node; };
    const section = make('div', 'qm-xs-fxs');
    const tools = make('div', 'qm-xs-bar');
    const add = button('添加效果', 'plus', event => openAddMenu(event.currentTarget), {className: 'has-flyout'});
    add.setAttribute('aria-haspopup', 'menu');
    add.disabled = disabled || effects.length >= EFFECT_LIMIT;
    const presets = button('效果方案', 'fxPreset', event => openPresetMenu(event.currentTarget), {className: 'has-flyout'});
    presets.setAttribute('aria-haspopup', 'menu');
    presets.disabled = disabled;
    tools.append(add, presets);
    section.append(line('效果', tools));

    function openAddMenu(anchor) {
        const list = make('div', 'qm-xs-menu'); list.setAttribute('role', 'menu');
        for (const type of EFFECT_TYPES) {
            const item = host.menuRow(EFFECTS[type].label, () => { host.closePop(); host.add(type); });
            item.querySelector('button').prepend(icon(EFFECTS[type].icon));
            list.append(item);
        }
        host.openPop(anchor, list);
    }
    function openPresetMenu(anchor) {
        const list = make('div', 'qm-xs-menu'), saved = host.presets();
        for (const preset of saved) {
            const extra = [
                button('改名', 'edit', async () => {
                    const name = await host.askText(presets, '效果方案名称', preset.name, [], {maxLength: 20});
                    if (name) host.renamePreset(preset.id, name);
                }),
                button('删除', 'trash', async () => { if (await host.askConfirm(presets, `删除效果方案「${preset.name}」？`, '删除')) host.deletePreset(preset.id); }),
            ];
            const item = host.menuRow(preset.name, () => { host.closePop(); host.applyPreset(preset); }, {current: element.props?.fxPreset === preset.id, extra});
            list.append(item);
        }
        if (!saved.length) list.append(make('div', 'qm-xs-menu-empty', '还没有效果方案'));
        const foot = make('div', 'qm-xs-menu-foot');
        const save = textButton('存为效果方案', async () => {
            const name = await host.askText(presets, '效果方案名称', `效果 ${saved.length + 1}`, [], {maxLength: 20});
            if (name) host.savePreset(name);
        }, 'is-primary');
        save.disabled = !effects.length;
        foot.append(save);
        list.append(foot);
        host.openPop(anchor, list);
    }

    effects.forEach((effect, index) => {
        const entry = EFFECTS[effect.type];
        if (!entry) return;
        const card = make('div', `qm-xs-fx${effect.on === false ? ' is-off' : ''}`), head = make('div', 'qm-xs-fx-head');
        const toggle = button(effect.on === false ? '打开这个效果' : '关掉这个效果', effect.on === false ? 'eyeOff' : 'eye',
            () => host.update(effect.id, item => { item.on = item.on === false; }, {structural: true}), {className: 'qm-xs-flag'});
        toggle.setAttribute('aria-pressed', String(effect.on !== false));
        const name = make('span', 'qm-xs-fx-name');
        name.append(icon(entry.icon), make('span', '', entry.label));
        const up = button('往上挪', 'up', () => host.move(effect.id, -1)), down = button('往下挪', 'down', () => host.move(effect.id, 1));
        up.disabled = index === 0; down.disabled = index === effects.length - 1;
        head.append(toggle, name, up, down, button('删除这个效果', 'trash', () => host.remove(effect.id)));
        card.append(head);
        // 有参数只在某些选项下显示时，换选项要重画这张卡。
        const regroup = entry.params.some(param => param.when);
        for (const param of entry.params) {
            if (param.when && !param.when(effect)) continue;
            const key = `${element.id}:fx:${effect.id}:${param.key}`;
            if (param.kind === 'range') {
                const control = host.slider({value: effect[param.key], min: param.min, max: param.max, step: param.step, unit: param.unit, label: `${entry.label}${param.label}`},
                    value => host.update(effect.id, item => { item[param.key] = value; }, {draft: true, key}));
                for (const input of control.querySelectorAll('input')) input.addEventListener('change', () => host.commit());
                card.append(line(param.label, control));
            } else if (param.kind === 'seed') {
                // 种子不用滑杆：点一下换一个随机的，直接算原大。
                card.append(line(param.label, textButton('换一个', () => host.update(effect.id, item => { item[param.key] = nextSeed(item[param.key]); }, {key}))));
            } else if (param.kind === 'choice') {
                card.append(line(param.label, host.segmented(param.options.map(([value, label]) => ({value, label})), effect[param.key],
                    value => host.update(effect.id, item => { item[param.key] = value; }, {key, structural: regroup}))));
            } else if (param.kind === 'color') {
                const state = {solid: effect[param.key] || (param.none ? 'none' : param.value), grad: null, ref: effect.refs?.[param.key] || null};
                card.append(line(param.label, host.colorSwatch(`${entry.label}${param.label}`, state, next => host.update(effect.id, item => {
                    const solid = next.solid && next.solid !== 'none' ? next.solid : '';
                    item[param.key] = solid;
                    const refs = {...(item.refs || {})};
                    if (solid && next.ref) refs[param.key] = next.ref; else delete refs[param.key];
                    if (Object.keys(refs).length) item.refs = refs; else delete item.refs;
                }, {key}), {allowNone: param.none || false})));
            }
        }
        if (disabled) for (const control of card.querySelectorAll('button, input, select')) control.disabled = true;
        section.append(card);
    });
    host.append(section);
    return section;
}
