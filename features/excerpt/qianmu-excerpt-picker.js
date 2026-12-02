// 书摘成图 · 挑选浮层：插入摘录（收藏／划线／笔记，按段打勾，可跨几条）、选头像（这条摘录的角色、人设、角色）与从分镜图库选图。
// 只画界面；读来源、写稿件都交给调用方。ui：排版台的 {make, button, textButton, icon}。
const LIST_STEP = 60;

// sources：[{key, label, load()}]（见 qianmu-excerpt-sources.js）；onConfirm({text, origins})；onCancel()。
export function buildExcerptPicker({ui, sources, onConfirm, onCancel}) {
    const {make, button, textButton, icon} = ui;
    const box = make('div', 'qm-xs-source'), loaded = new Map(), picks = new Map();
    let tab = 0, query = '', folder = '', item = null, shown = LIST_STEP, generation = 0;
    const tabs = make('div', 'qm-xs-seg qm-xs-source-tabs');
    tabs.setAttribute('role', 'tablist');
    sources.forEach((source, index) => {
        const node = make('button', '', source.label); node.type = 'button';
        node.setAttribute('role', 'tab');
        node.addEventListener('click', () => { if (tab === index) return; tab = index; folder = ''; item = null; shown = LIST_STEP; render(); });
        tabs.append(node);
    });
    tabs.hidden = sources.length < 2;
    const tools = make('div', 'qm-xs-source-bar'), search = make('input'), folders = make('select', 'qm-xs-select');
    search.type = 'search'; search.placeholder = '搜索'; search.setAttribute('aria-label', '搜索摘录');
    folders.setAttribute('aria-label', '文件夹');
    search.addEventListener('input', () => { query = search.value; item = null; shown = LIST_STEP; render(); });
    folders.addEventListener('change', () => { folder = folders.value; item = null; shown = LIST_STEP; render(); });
    tools.append(search, folders);
    const body = make('div', 'qm-xs-source-body');
    const count = make('span', 'qm-xs-source-count');
    const confirm = textButton('插入', () => {
        const chosen = [...picks.values()].filter(pick => pick.set.size);
        if (!chosen.length) return;
        const text = chosen.map(pick => [...pick.set].sort((a, b) => a - b).map(index => pick.item.paragraphs[index]).join('\n')).join('\n');
        onConfirm({text, origins: chosen.map(pick => pick.item.origin).filter(Boolean)});
    }, 'is-primary');
    const foot = make('div', 'qm-xs-ask-row qm-xs-source-foot');
    foot.append(count, textButton('取消', () => onCancel()), confirm);
    box.append(tabs, tools, body, foot);
    const keyOf = (source, entry) => `${source.key}\u0000${entry.id}`;
    const picked = () => [...picks.values()].reduce((sum, pick) => sum + pick.set.size, 0);
    function load(source) {
        if (!loaded.has(source.key)) {
            loaded.set(source.key, Promise.resolve().then(() => source.load()).catch(error => {
                console.warn('[千幕] 插入摘录：来源读不出', source.key, error);
                loaded.delete(source.key);
                return null;
            }));
        }
        return loaded.get(source.key);
    }
    function paintFoot() {
        const total = picked();
        count.textContent = total ? `已选 ${total} 段` : '';
        confirm.disabled = !total;
    }
    async function render() {
        const run = ++generation, source = sources[tab];
        [...tabs.children].forEach((node, index) => node.setAttribute('aria-selected', String(index === tab)));
        paintFoot();
        if (!source) return;
        const data = await load(source);
        if (run !== generation) return;
        if (!data) { body.replaceChildren(make('div', 'qm-xs-menu-empty', '读不出来，关掉再试一次')); folders.hidden = true; return; }
        folders.hidden = !data.folders.length || !!item;
        if (data.folders.length && folders.options.length !== data.folders.length + 1) {
            folders.replaceChildren(...[{id: '', name: '全部'}, ...data.folders].map(entry => { const option = make('option', '', entry.name); option.value = entry.id; return option; }));
        }
        folders.value = folder;
        search.hidden = !!item;
        if (item) { renderItem(source, item); return; }
        const list = data.list(query, folder || null), rows = make('div', 'qm-xs-source-list');
        for (const entry of list.slice(0, shown)) {
            const row = make('button', 'qm-xs-source-row'); row.type = 'button';
            const marks = picks.get(keyOf(source, entry))?.set.size || 0;
            row.append(make('span', 'qm-xs-source-title', entry.title), make('span', 'qm-xs-source-preview', entry.preview));
            if (marks) { row.classList.add('is-picked'); row.append(make('span', 'qm-xs-source-badge', String(marks))); }
            row.addEventListener('click', () => { item = entry; render(); });
            rows.append(row);
        }
        if (!list.length) rows.append(make('div', 'qm-xs-menu-empty', query ? '没有找到' : '这里还没有'));
        if (list.length > shown) rows.append(textButton('显示更多', () => { shown += LIST_STEP; render(); }, 'is-wide'));
        body.replaceChildren(rows);
    }
    function renderItem(source, entry) {
        const key = keyOf(source, entry);
        const head = make('div', 'qm-xs-source-head');
        head.append(button('返回', 'prev', () => { item = null; render(); }), make('span', 'qm-xs-source-title', entry.title));
        const list = make('div', 'qm-xs-source-list');
        entry.paragraphs.forEach((text, index) => {
            const node = make('button', 'qm-xs-source-para', text); node.type = 'button';
            node.setAttribute('aria-pressed', String(!!picks.get(key)?.set.has(index)));
            node.addEventListener('click', () => {
                const pick = picks.get(key) || {item: entry, set: new Set()};
                if (pick.set.has(index)) pick.set.delete(index); else pick.set.add(index);
                if (pick.set.size) { if (!picks.has(key)) picks.set(key, pick); } else picks.delete(key);
                node.setAttribute('aria-pressed', String(pick.set.has(index)));
                paintFoot();
            });
            list.append(node);
        });
        if (!entry.paragraphs.length) list.append(make('div', 'qm-xs-menu-empty', '这条没有文字'));
        body.replaceChildren(head, list);
        head.querySelector('button')?.focus?.();
    }
    void render();
    return {node: box, focus: () => search.focus()};
}

// 从分镜图库选图：搜索（与图库自己的搜索同一套匹配：提示词、标签、角色、合集名……）与合集筛选，下面是缩略图格子。
// gallery：{records（新的在前）, src(record) → 图的地址, browse() → {collections: [{id, name}], memberships(record) → 合集编号, match(record, query)}}
// （只读，见 index.js 的 excerptGallery；browse 要算合集与出处，打开浮层时才算一次）；onPick(record)。
const GALLERY_STEP = 40;
export function buildGalleryPicker({ui, gallery, onPick}) {
    const {make, textButton} = ui;
    const box = make('div', 'qm-xs-source qm-xs-gallery'), tools = make('div', 'qm-xs-source-bar'), search = make('input'), sets = make('select', 'qm-xs-select');
    const grid = make('div', 'qm-xs-gallery-grid');
    search.type = 'search'; search.placeholder = '搜索'; search.setAttribute('aria-label', '搜索图库');
    sets.setAttribute('aria-label', '合集');
    let browse = null;
    try { browse = gallery.browse?.() || null; }
    catch (error) { console.warn('[千幕] 书摘成图：图库的合集与搜索没算出来，只列图', error); }
    const collections = Array.isArray(browse?.collections) ? browse.collections : [];
    sets.append(...[{id: '', name: '全部'}, ...collections].map(entry => { const option = make('option', '', entry.name); option.value = entry.id; return option; }));
    sets.hidden = !collections.length;
    tools.append(search, sets);
    let shown = GALLERY_STEP, timer = 0;
    function paint() {
        const query = search.value.trim(), set = sets.value;
        const list = (gallery?.records || []).filter(record => (!set || browse.memberships(record).includes(set))
            && (!query || (browse ? browse.match(record, query) : String(record.prompt || '').toLocaleLowerCase().includes(query.toLocaleLowerCase()))));
        const tiles = list.slice(0, shown).map(record => {
            const tile = make('button', 'qm-xs-gallery-tile'); tile.type = 'button';
            tile.setAttribute('aria-label', '选这张图');
            const img = make('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer'; img.src = gallery.src(record);
            tile.append(img);
            tile.addEventListener('click', () => onPick(record));
            return tile;
        });
        grid.replaceChildren(...tiles);
        if (!list.length) grid.append(make('div', 'qm-xs-menu-empty', query || set ? '没有找到' : '图库里还没有图'));
        if (list.length > shown) grid.append(textButton('显示更多', () => { shown += GALLERY_STEP; paint(); }, 'is-wide'));
    }
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { shown = GALLERY_STEP; paint(); }, 160); });
    sets.addEventListener('change', () => { shown = GALLERY_STEP; paint(); });
    paint();
    box.append(tools, grid);
    return {node: box, focus: () => search.focus()};
}

// 选头像：两段「USER／CHAR」，下面是那一段的名单（可搜）；这条摘录相关的角色排在名单顶上、带小标签（用户 2026-12-02）。
// current：当前的绑定；onPick(绑定)；thumb({kind, file}) → 缩略图地址。
// related：{users: [{name, file, bind}], chars: [{name, file, bind}]}，本摘录相关的人设与角色（bind 是选它时的绑定）。
export function buildAvatarPicker({ui, characters, personas = [], related = {}, current = null, thumb, onPick}) {
    const {make} = ui;
    const TABS = [['user', 'USER'], ['char', 'CHAR']];
    const sameBind = (a, b) => Boolean(a && b) && a.avatar === b.avatar && (a.file || '') === (b.file || '') && (a.kind || '') === (b.kind || '') && (a.from || '') === (b.from || '');
    let tab = current?.avatar === 'user' || (current?.avatar === 'pick' && current.kind === 'user') ? 'user' : 'char';
    const box = make('div', 'qm-xs-source qm-xs-avatars'), list = make('div', 'qm-xs-source-list'), search = make('input');
    search.type = 'search'; search.placeholder = '搜索'; search.setAttribute('aria-label', '搜索');
    const tabs = make('div', 'qm-xs-seg qm-xs-source-tabs'); tabs.setAttribute('role', 'tablist');
    const tabNodes = TABS.map(([key, label]) => {
        const node = make('button', '', label); node.type = 'button'; node.setAttribute('role', 'tab');
        node.addEventListener('click', () => { if (tab === key) return; tab = key; search.value = ''; paint(); });
        tabs.append(node);
        return [key, node];
    });
    const row = (label, bind, face = null, on = false, tag = '') => {
        const node = make('button', `qm-xs-avatar-row${on ? ' is-current' : ''}`); node.type = 'button';
        const pic = make('span', 'qm-xs-avatar-face');
        if (face) { const img = make('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = thumb(face); pic.append(img); }
        node.append(pic, make('span', 'qm-xs-avatar-name', label));
        if (tag) node.append(make('span', 'qm-xs-avatar-tag', tag));
        node.addEventListener('click', () => onPick(bind));
        return node;
    };
    const isPick = (kind, file) => current?.avatar === 'pick' && (current.kind === 'user' ? 'user' : 'char') === kind && current.file === file;
    function paint() {
        for (const [key, node] of tabNodes) node.setAttribute('aria-selected', String(key === tab));
        const needle = search.value.trim().toLocaleLowerCase();
        const hit = item => !needle || item.name.toLocaleLowerCase().includes(needle);
        const rows = [], kind = tab === 'user' ? 'user' : 'char';
        // 本摘录相关的排最前；同一个头像在下面的名单里不再列一遍。
        const top = (tab === 'user' ? related.users : related.chars) || [];
        const shown = new Set();
        for (const item of top.filter(hit)) {
            if (item.file) shown.add(item.file);
            rows.push(row(item.name, item.bind, item.file ? {kind, file: item.file} : null, sameBind(current, item.bind), '本摘录相关角色'));
        }
        if (tab === 'user') {
            if (!needle) rows.push(row('当前人设', {avatar: 'user'}, null, current?.avatar === 'user'));
            for (const item of personas.filter(item => hit(item) && !shown.has(item.file)).slice(0, 200)) rows.push(row(item.name, {avatar: 'pick', kind: 'user', file: item.file, name: item.name}, {kind: 'user', file: item.file}, isPick('user', item.file)));
        }
        if (tab === 'char') for (const item of characters.filter(item => hit(item) && !shown.has(item.file)).slice(0, 200)) rows.push(row(item.name, {avatar: 'pick', file: item.file, name: item.name}, {kind: 'char', file: item.file}, isPick('char', item.file)));
        list.replaceChildren(...rows);
        if (!rows.length) list.append(make('div', 'qm-xs-menu-empty', needle ? '没有找到' : tab === 'user' ? '还没有人设' : '还没有角色'));
    }
    search.addEventListener('input', paint);
    paint();
    box.append(tabs, search, list);
    return {node: box, focus: () => search.focus()};
}
