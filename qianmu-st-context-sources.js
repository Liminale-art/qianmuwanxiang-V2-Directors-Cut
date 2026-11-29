import { isNoisePresetName, normalizePresetEntries, parseAnyString, parseNameSource, uniqueClean } from './qianmu-storyboard-utils.js?v=1.59.456';

// Read-only ST extension APIs. Never expose module-private state on window or patch host files.
// CC prompt material deliberately uses the openai manager, not a text-completion sampling preset.
const attempt = (read, fallback) => { try { return read(); } catch (_) { return fallback; } };
const manager = context => attempt(() => context.getPresetManager?.('openai'), null);
const presetNames = names => uniqueClean(names).filter(name => !isNoisePresetName(name));
const copyPrompts = value => {
    const rows = structuredClone(normalizePresetEntries(Array.isArray(value) ? value : value?.prompts));
    const orders = Array.isArray(value?.prompt_order) ? value.prompt_order : null;
    // ST chat completion uses global dummy 100001 (100000 is the older default list).
    // Never concatenate every character/order list or treat unlisted inventory prompts as enabled.
    const order = orders && (orders.every(row => row?.identifier != null)
        ? orders : (orders.find(row => String(row?.character_id) === '100001')
            || orders.find(row => String(row?.character_id) === '100000'))?.order || []);
    const byId = new Map((order || []).map((row, index) => [String(row?.identifier), { row, index }]));
    for (const row of rows) {
        row.enabled = order ? byId.get(String(row.identifier))?.row.enabled === true
            : row.enabled === true && row.disable !== true;
    }
    return order ? rows.sort((a, b) => (byId.get(String(a.identifier))?.index ?? Infinity) - (byId.get(String(b.identifier))?.index ?? Infinity)) : rows;
};
const copyWorld = (value, name) => structuredClone(Array.isArray(value) ? value : Object.values(value?.entries || value?.[name]?.entries || {}))
    .map(row => row && typeof row === 'object' && !Array.isArray(row) ? { ...row, enabled: row.enabled !== false && row.disable !== true } : row);
const namesOnly = values => [...new Set((Array.isArray(values) ? values : []).filter(value => typeof value === 'string' && value.trim()))];
const headers = (context, globals) => context.getRequestHeaders?.() || { 'Content-Type': 'application/json', 'X-CSRF-Token': globals.document?.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || globals.token || '' };

// Context picker presentation helper. ST exposes preset names as a flat list,
// while users commonly keep versioned copies side by side. Names in the wild
// also carry a family prefix (【照见】), a dotted version in the middle/end and
// trial labels such as “(试吃1)”. Strip those decorations for the grouping key,
// but keep the concrete original name as the selectable row.
function parsePresetVersionName(name) {
    const value = String(name || '').trim();
    if (!value) return null;
    const prefixMatch = value.match(/^((?:【[^】]*】|\[[^\]]*\])\s*)+/);
    const prefix = String(prefixMatch?.[0] || '');
    let body = value.slice(prefix.length).trim();
    // Parenthesised suffixes are release labels, not part of the series name.
    // Remove more than one so “Name 4.8 (试吃1) (NSFW)” remains groupable.
    let stripped = '';
    while (stripped !== body) {
        stripped = body;
        body = body.replace(/\s*(?:\([^()]*\)|（[^（）]*）|\[[^\[\]]*\]|【[^】]*】)\s*$/g, '').trim();
    }
    let versionText = '';
    let version = null;
    const matches = [...body.matchAll(/(?:^|[\s._-])(?:v|ver|version|版本)?\s*(\d+(?:\.\d+){0,3})(?=$|[\s._-])/gi)];
    let match = matches.at(-1);
    // A release can append another numeric label, e.g. "5.1.3 5.5".
    // Walk back across adjacent numeric suffixes to the actual series version;
    // stop at words so a model name such as "Claude-3.5-Sonnet" stays intact.
    for (let index = matches.length - 2; index >= 0; index -= 1) {
        const previous = matches[index];
        const between = body.slice(previous.index + previous[0].length, match.index);
        if (!/^[\s._-]*$/.test(between)) break;
        match = previous;
    }
    // Row label inside a group: the original name without its version run, so
    // trailing labels such as “(试吃1)” still tell sibling rows apart.
    let label = value;
    if (match) {
        const last = matches.at(-1), rest = value.slice(prefix.length).trim();
        // The whole adjacent numeric run is the version (“4.0-v0.4.2”), so
        // sibling builds that share the first number still sort and read apart.
        const run = matches.slice(matches.indexOf(match));
        versionText = run.length > 1
            ? rest.slice(match.index, last.index + last[0].length).replace(/^[\s._-]*(?:v|ver|version|版本)?\s*/i, '').trim()
            : match[1];
        version = run.flatMap(item => item[1].split('.').map(Number));
        label = `${prefix}${rest.slice(0, match.index).replace(/[\s._-]+$/, '')} ${rest.slice(last.index + last[0].length)}`.replace(/\s+/g, ' ').trim();
        // match.index points at the delimiter (or the beginning for a bare
        // version), so slicing there removes both the delimiter and an
        // optional “v / version / 版本” marker from the series base.
        body = body.slice(0, match.index).replace(/[\s._-]+$/, '').trim();
    }
    const core = body.replace(/[\s._·-]+$/, '').trim();
    // “【名】4.0-v0.4.2”: the bracket label is the series name itself.
    if (!core && !(prefix.trim() && version)) return null;
    const key = `${prefix.trim()} ${core}`.trim().replace(/[\s._·-]+/g, ' ').toLocaleLowerCase();
    return { name: value, base: `${prefix}${core}`.trim(), key, version, versionText, label: label || value };
}

// Family stem: what a person reads as “the same preset family”. A leading
// bracket label wins (【星河合唱】…), otherwise the name's head: the leading
// CJK run for CJK names, or the text before the first hard separator or
// version number for Latin names (spaces stay part of a Latin name).
const CJK_RUN = /^[㐀-鿿豈-﫿]+/u;
function presetFamilyStem(name) {
    const value = String(name || '').normalize('NFKC').trim();
    const bracket = value.match(/^\s*(?:【([^】]*)】|\[([^\]]*)\])/);
    let text = String(bracket ? (bracket[1] ?? bracket[2]) : value).trim();
    const cjk = text.match(CJK_RUN);
    if (cjk) text = cjk[0];
    else {
        text = text.split(/\s*[-_|/·、：:—–~+()（）【】[\]]\s*/)[0];
        const number = text.search(/(?:^|\s)(?:v|ver|version)?\s*\d/i);
        if (number >= 0) text = text.slice(0, number);
        text = text.trim();
    }
    if (text.length < 2) return null;
    return { text, key: text.toLocaleLowerCase(), cjk: !!cjk };
}

// Families whose stems contain one another are one family (【星河】 and
// 【星河合唱】). The shorter stem needs two CJK characters or three Latin
// characters, so a one-word prefix cannot swallow unrelated presets.
function presetFamilyRoots(stems) {
    const roots = new Map(), display = new Map();
    for (const stem of [...stems.values()].sort((a, b) => a.key.length - b.key.length)) {
        let root = stem.key;
        for (const candidate of new Set(roots.values())) {
            if (stem.key.startsWith(candidate) && candidate.length >= (CJK_RUN.test(candidate) ? 2 : 3)) { root = candidate; break; }
        }
        roots.set(stem.key, root);
        if (!display.has(root)) display.set(root, stem.text);
    }
    return { roots, display };
}

const comparePresetVersions = (a, b) => {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const delta = (b[index] || 0) - (a[index] || 0);
        if (delta) return delta;
    }
    return 0;
};

/**
 * Return flat picker rows and family groups without changing the underlying
 * preset names used for selection or context reads.  A grouped row is
 * `{grouped:true, base, family, items:[{name,label,version,versionText}]}`:
 * `family:false` is one version series (base = series name), `family:true`
 * holds several series of one family (base = the shared stem).  Singleton
 * rows retain `{grouped:false, name}`.  Exported so the grouping contract can
 * be checked without a DOM or live ST connection.
 */
export function groupPresetNames(names) {
    const rows = namesOnly(names).map((name, index) => ({ name, index, parsed: parsePresetVersionName(name), stem: presetFamilyStem(name) }));
    const stems = new Map(rows.filter(row => row.stem).map(row => [row.stem.key, row.stem]));
    const { roots, display } = presetFamilyRoots(stems);
    const groupKey = row => row.stem ? `family:${roots.get(row.stem.key)}` : row.parsed ? `series:${row.parsed.key}` : '';
    const groups = new Map();
    for (const row of rows) {
        const key = groupKey(row);
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const groupedRows = new Set();
    const result = [];
    for (const row of rows) {
        const key = groupKey(row), siblings = groups.get(key) || [];
        // A name with no family stem groups only by its version series, and
        // only when that series has an explicit version. Lone rows stay flat.
        if (siblings.length < 2 || (key.startsWith('series:') && !siblings.some(item => item.parsed.version))) {
            result.push({ grouped: false, name: row.name });
            continue;
        }
        if (groupedRows.has(key)) continue;
        groupedRows.add(key);
        const series = new Map();
        for (const item of siblings) {
            const seriesKey = item.parsed?.key || `name:${item.name}`;
            if (!series.has(seriesKey)) series.set(seriesKey, series.size);
        }
        const seriesOf = item => series.get(item.parsed?.key || `name:${item.name}`);
        const items = [...siblings].sort((a, b) => {
            const bySeries = seriesOf(a) - seriesOf(b);
            if (bySeries) return bySeries;
            if (!a.parsed?.version && !b.parsed?.version) return a.index - b.index;
            if (!a.parsed?.version) return 1;
            if (!b.parsed?.version) return -1;
            return comparePresetVersions(a.parsed.version, b.parsed.version) || a.index - b.index;
        }).map(item => ({
            name: item.name,
            label: item.parsed?.label || item.name,
            version: item.parsed?.version ? [...item.parsed.version] : [],
            versionText: item.parsed?.versionText || '',
        }));
        const family = series.size > 1;
        result.push({ grouped: true, base: family ? display.get(key.slice('family:'.length)) : row.parsed.base, family, items });
    }
    return result;
}

export function stCurrentPresetName(context, globals = globalThis) {
    const chat = context.chatCompletionSettings || {};
    const names = [attempt(() => manager(context)?.getSelectedPresetName(), ''), chat.preset_settings_openai, chat.preset_settings, chat.name, chat.preset, chat.presetName, chat.preset_name];
    if (typeof context.getPresetManager !== 'function') names.push(globals.power_user?.preset_settings, globals.oai_settings?.preset_settings_openai,
        globals.oai_settings?.preset_settings, globals.textgenerationwebui_settings?.preset, globals.novelai_settings?.preset, context.preset_settings, context.settings?.preset_settings);
    return presetNames(names.flatMap(parseAnyString))[0] || '';
}

export function stCurrentPresetEntries(context) {
    return Array.isArray(context.chatCompletionSettings?.prompts) ? copyPrompts(context.chatCompletionSettings) : [];
}

export function stPresetNames(context, globals = globalThis) {
    const current = stCurrentPresetName(context, globals);
    if (typeof context.getPresetManager === 'function') {
        const names = attempt(() => manager(context)?.getAllPresets(), []);
        return presetNames([current, ...namesOnly(names)]);
    }
    const sources = [globals.preset_names, globals.presetNames, globals.oai_settings?.presets, globals.oai_settings?.preset_names,
        globals.textgenerationwebui_presets, globals.novelai_presets, globals.power_user?.presets, context.preset_names, context.presetNames, context.presets,
        attempt(() => globals.TavernHelper?.getPresetNames?.(), [])];
    return presetNames([current, ...sources.flatMap(parseNameSource)]);
}

export function stPresetEntries(context, name, globals = globalThis) {
    if (!name) return [];
    if (name === stCurrentPresetName(context, globals) && Array.isArray(context.chatCompletionSettings?.prompts)) return stCurrentPresetEntries(context);
    if (typeof context.getPresetManager === 'function') {
        const preset = attempt(() => manager(context)?.getCompletionPresetByName?.(name), null);
        // Missing/empty official data is authoritative; do not resurrect an old helper/global snapshot.
        return preset ? copyPrompts(preset) : [];
    }
    const helper = attempt(() => globals.TavernHelper?.getPreset?.(name), null);
    if (helper?.prompts || Array.isArray(helper)) return copyPrompts(helper);
    for (const pool of [globals.presets, globals.oai_settings?.presets, globals.power_user?.presets, context.presets]) {
        const preset = (pool && Object.hasOwn(pool, name) ? pool[name] : null) || (Array.isArray(pool) ? pool.find(row => row?.name === name) : null);
        if (preset?.prompts || Array.isArray(preset)) return copyPrompts(preset);
    }
    return [];
}

export async function stWorldBookEntries(context, name, globals = globalThis, {strict = false} = {}) {
    const failure = () => Object.assign(new Error('世界书未能完整读取，请刷新后重试；未发送不完整上下文。'), {code:'storyboard_context_unavailable'});
    const checked = value => {
        if (strict && !Array.isArray(value) && !(value?.entries && typeof value.entries === 'object') && !(value?.[name]?.entries && typeof value[name].entries === 'object')) throw failure();
        const rows = copyWorld(value, name);
        if (strict && rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)
            || ['content','text'].some(key => Object.hasOwn(row,key) && typeof row[key] !== 'string'))) throw failure();
        return rows;
    };
    if (!name) return [];
    if (typeof context.loadWorldInfo === 'function') {
        try { return checked(await context.loadWorldInfo(name)); }
        catch (_) { if (strict) throw failure(); globals.console?.warn('[千幕] ST 世界书读取未完成，请重新刷新取材。'); return []; }
    }
    for (const read of [() => globals.TavernHelper?.getWorldbook?.(name), () => globals.getWorldbook?.(name)]) {
        try { const value = await read(); if (value) return checked(value); } catch (_) { /* Older optional helpers may be unavailable. */ }
    }
    try {
        const response = await globals.fetch('/api/worldinfo/get', { method: 'POST', headers: headers(context, globals), body: JSON.stringify({ name }) });
        if (response.ok) return checked(await response.json());
    } catch (_) { globals.console?.warn('[千幕] 世界书读取未完成，请重新刷新取材。'); }
    if (strict) throw failure();
    return [];
}

export async function stWorldBookNames(context, globals = globalThis) {
    if (typeof context.getWorldInfoNames === 'function') {
        try { return namesOnly(await context.getWorldInfoNames()); }
        catch (_) { globals.console?.warn('[千幕] ST 世界书目录读取未完成，请重新刷新取材。'); return []; }
    }
    // Older hosts: this official endpoint is POST, and its file_id (not display name) opens the file.
    try {
        const response = await globals.fetch('/api/worldinfo/list', { method: 'POST', headers: headers(context, globals), body: '{}' });
        if (response.ok) {
            const data = await response.json();
            if (Array.isArray(data)) return namesOnly(data.map(row => typeof row === 'string' ? row : row && Object.hasOwn(row, 'file_id') ? row.file_id : row?.name));
            if (Array.isArray(data?.world_names || data?.worldNames)) return namesOnly(data.world_names || data.worldNames);
        }
    } catch (_) { /* No settings dump or global promotion is used to recover a missing directory API. */ }
    let helper = [];
    try { helper = parseAnyString(await globals.TavernHelper?.getWorldbookNames?.()); } catch (_) {}
    return namesOnly([...helper, ...parseAnyString(globals.world_names), ...parseAnyString(globals.world_info_names)]);
}
