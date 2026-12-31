// ST scans lore after the generation interceptor. Observe that scan instead
// of running it again (a scan can consume effects or rewrite author's notes).
// Retain only the current single chat's last confirmed character material.
export function createGrowthLore(readCard) {
    let scan, last;
    const clear = () => { scan = last = null; };
    const same = (source, card) => card && source.description === card.description
        && source.personality === card.personality && source.world === card.world;
    function start(binding) {
        clear();
        const card = readCard(binding);
        if (card) scan = { binding, card };
    }
    function read(binding) {
        const card = readCard(binding);
        if (!card) return {};
        if (last && same(last.card, card) && readCard(last.binding)) return { ...card, lore: last.lore };
        return card;
    }
    const key = entry => JSON.stringify([entry.world, entry.uid]);
    function event(name, args) {
        if (name === 'GENERATION_STARTED' && !args[2]) { scan = null; return; }
        if (['CHAT_CHANGED', 'CHAT_LOADED', 'CHAT_DELETED', 'CHAT_RENAMED', 'WORLDINFO_UPDATED', 'WORLDINFO_SETTINGS_UPDATED'].includes(name)) return clear();
        if (name === 'GENERATION_STOPPED' || name === 'GENERATION_ENDED' || name === 'GENERATION_SETTLED') { scan = null; return; }
        if (!scan) return;
        if (name === 'WORLDINFO_ENTRIES_LOADED') {
            // A book linked to the card may also be global. ST loads it in
            // only one bucket. Extra character books are in characterLore.
            const { characterLore = [], globalLore = [], chatLore = [], personaLore = [] } = args[0] || {};
            const linked = [...characterLore];
            if (scan.card.world) for (const list of [globalLore, chatLore, personaLore]) {
                for (const row of list) if (row.world === scan.card.world) linked.push(row);
            }
            scan.raw = new Map(linked.filter(row => !row.disable && typeof row.content === 'string')
                .map(row => [key(row), row.content]));
        } else if (name === 'WORLD_INFO_ACTIVATED' && scan.raw) {
            scan.entries = [];
            for (const row of args[0] || []) {
                const raw = scan.raw.get(key(row));
                if (raw && !row.disable && typeof row.content === 'string' && row.content.trim())
                    scan.entries.push({ raw, rendered: row.content.trim() });
            }
        } else if (name === 'CHAT_COMPLETION_SETTINGS_READY' || name === 'GENERATE_AFTER_DATA') {
            const textMode = name === 'GENERATE_AFTER_DATA';
            if (textMode && (args[1] || typeof args[0]?.prompt !== 'string')) return;
            const current = scan;
            scan = null;
            if (!current.entries?.length || !same(current.card, readCard(current.binding))) return;
            const text = textMode ? [args[0].prompt] : (args[0]?.messages || []).flatMap(({content}) =>
                typeof content === 'string' ? [content] : Array.isArray(content) ? content.map(part => part?.text) : []);
            // Only use material that actually made it into the request. Keep
            // the author's original, never copy expanded persona macros.
            const lore = current.entries.filter(entry => text.some(value => typeof value === 'string' && value.includes(entry.rendered)))
                .map(entry => entry.raw);
            if (lore.length) last = { binding: current.binding, card: current.card, lore };
        }
    }
    return { read, start, clear, event };
}
