// 书摘成图 · 改字时选中几个字后浮在选区上方的小工具条（手机上贴在键盘上方／屏幕底部）：字色、加粗、斜体、底色、着重号、
// 下划线、波浪线、描边、清除。只管画按钮、亮起与摆放；改样式交给排版台（host.act）。按钮按下时不抢焦点，选区留在框里。

// 图标：与排版台同一套（24 格、只用描边）；带 qm-xs-ink 的一笔画成当前颜色。
export const STYLE_ICONS = Object.freeze({
    inkColor: '<path d="M6.5 16 12 3.5 17.5 16M8.6 11.5h6.8"/><path class="qm-xs-ink" d="M4.5 20.5h15" stroke-width="3"/>',
    bold: '<path d="M7 4h5.5a4 4 0 0 1 0 8H7zM7 12h6.5a4 4 0 0 1 0 8H7z"/>',
    italic: '<path d="M10 4h8M6 20h8M14 4l-4 16"/>',
    highlight: '<path d="m13.5 4.5 5 5-7 7H7v-4.5z"/><path d="m11 7 5 5"/><path class="qm-xs-ink" d="M4.5 20.5h15" stroke-width="3"/>',
    emphasis: '<path d="M6 4h12M12 4v10"/><path d="M7 19.5h.01M12 19.5h.01M17 19.5h.01" stroke-width="2.8"/>',
    underline: '<path d="M7 4v6.5a5 5 0 0 0 10 0V4M5 20h14"/>',
    wavy: '<path d="M7 4v5.5a5 5 0 0 0 10 0V4"/><path d="M3.5 19.5c1.4-1.8 2.9-1.8 4.3 0s2.9 1.8 4.2 0 2.9-1.8 4.2 0 2.9 1.8 4.3 0"/>',
    textStroke: '<path d="M4.5 20 10.8 4h2.4l6.3 16h-3l-1.5-4H9l-1.5 4zM10 13h4l-2-5.3z"/>',
    eraser: '<path d="M8.5 19.5 4 15l9.5-9.5 6.5 6.5-8 7.5zM9.2 9.8l6.5 6.5M8.5 19.5H20"/>',
    unlink: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/><path d="M4 4l16 16"/>',
});

// 工具条上的按钮：[动作, 名字, 图标]。颜色三项点开取色盘，其余是开关（清除除外）。
export const STYLE_ACTIONS = Object.freeze([
    ['color', '字色', 'inkColor'], ['bold', '加粗', 'bold'], ['italic', '斜体', 'italic'], ['bg', '底色', 'highlight'],
    ['emph', '着重号', 'emphasis'], ['underline', '下划线', 'underline'], ['wavy', '波浪线', 'wavy'], ['stroke', '描边', 'textStroke'], ['clear', '清除局部样式', 'eraser'],
]);

// host：{ui: {make, button}, act(action, anchor)}。返回 {node, sync(style, disabled), place(rect, frame, docked)}。
export function buildStyleBar(host) {
    const {make, button} = host.ui;
    const node = make('div', 'qm-xs-stylebar');
    node.setAttribute('role', 'toolbar'); node.setAttribute('aria-label', '局部样式');
    node.hidden = true;
    const buttons = new Map();
    for (const [action, label, iconName] of STYLE_ACTIONS) {
        const item = button(label, iconName, event => host.act(action, event.currentTarget), {keepFocus: true});
        if (action === 'color' || action === 'bg' || action === 'stroke') item.classList.add('has-flyout');
        buttons.set(action, item);
        node.append(item);
    }
    // 按钮按下时不让焦点离开正在改的框（取色盘自己会接走焦点）。
    node.addEventListener('pointerdown', event => event.preventDefault());
    // style：选中的字共同的样式（见 spanStyleAt）。颜色项那一笔画成选中的颜色，开关项亮起。
    function sync(style = {}, disabled = false) {
        const pressed = {bold: !!style.bold, italic: !!style.italic, emph: !!style.emph, underline: style.deco === 'underline', wavy: style.deco === 'wavy',
            color: !!style.color, bg: !!style.bg, stroke: !!style.stroke};
        for (const [action, item] of buttons) {
            item.disabled = disabled;
            if (action !== 'clear') item.setAttribute('aria-pressed', String(pressed[action]));
        }
        buttons.get('color').style.setProperty('--qm-ink', style.color || 'currentColor');
        buttons.get('bg').style.setProperty('--qm-ink', style.bg || 'currentColor');
    }
    // rect：选区在屏幕上的外框；frame：排版台的外框。docked（手机）：贴在可见区域底部（键盘弹出时在键盘上方）。
    // avoid：不要压住的一块（选中框上方的小工具条），压住时摆到它上面，上面放不下就摆到选区下面。
    function place(rect, frame, docked, viewport = null, avoid = null) {
        node.classList.toggle('is-docked', docked);
        if (docked) {
            const bottom = viewport ? viewport.offsetTop + viewport.height : frame.bottom;
            node.style.left = ''; node.style.top = `${Math.max(0, bottom - frame.top - node.offsetHeight - 8)}px`;
            return;
        }
        const width = node.offsetWidth, height = node.offsetHeight;
        let left = rect.left + rect.width / 2 - width / 2 - frame.left, top = rect.top - frame.top - height - 10;
        left = Math.min(Math.max(8, left), Math.max(8, frame.width - width - 8));
        const hits = at => avoid && avoid.width > 0 && left < avoid.right - frame.left && left + width > avoid.left - frame.left
            && at < avoid.bottom - frame.top && at + height > avoid.top - frame.top;
        if (hits(top)) top = avoid.top - frame.top - height - 6;
        if (top < 52) top = Math.max(rect.bottom, hits(rect.bottom - frame.top + 10) ? avoid.bottom : 0) - frame.top + 10;
        node.style.left = `${left}px`; node.style.top = `${top}px`;
    }
    return {node, sync, place, button: action => buttons.get(action)};
}
