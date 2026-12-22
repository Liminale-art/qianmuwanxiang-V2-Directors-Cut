// 切片向量在浏览器这一侧：当前聊天的向量从忆幕服务端读进内存，新算出来的攒一小会儿成批存回去。
// 键是送去算向量的那段正文的 SHA-256，所以换设备、重开页面后同一段正文直接用存下的向量，正文改了就对不上、自然重算。
// 一份索引只装一个模型的向量：模型或维度变了，整份换掉。这里不发向量请求，也不决定哪些记忆进请求。
const HEX = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, '0'));

export function encodeVector(vector) {
    const bytes = new Uint8Array(Float32Array.from(vector).buffer);
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
    return btoa(binary);
}

export function decodeVector(encoded, dims) {
    let binary;
    try { binary = atob(encoded); } catch { return null; }
    if (binary.length !== dims * 4) return null;
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
    const vector = new Float32Array(bytes.buffer);
    return vector.every(Number.isFinite) ? vector : null;
}

export async function textHash(value) {
    const subtle = globalThis.crypto?.subtle ?? (typeof process !== 'undefined' && process.versions?.node ? (await import('node:crypto')).webcrypto.subtle : null);
    if (!subtle) throw new Error('当前页面缺少安全指纹能力，请使用 HTTPS 或本机地址');
    const bytes = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(String(value))));
    let hex = '';
    for (const byte of bytes) hex += HEX[byte];
    return hex;
}

const bindingId = binding => binding ? JSON.stringify([binding.avatar, binding.file]) : '';

export function createVectorIndex({ client, onChange = () => {}, flushDelayMs = 1200, chunk = 64, hash = textHash,
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = timer => clearTimeout(timer) } = {}) {
    let key = '', binding = null, model = '', dims = 0, revision = 0, loaded = false, loading = null, error = '', reset = false, timer = null;
    let items = new Map(), dirty = new Set(), dropped = new Set(), saving = Promise.resolve();
    const hashes = new Map();
    const changed = () => { try { onChange(status()); } catch (caught) { console.warn('[忆幕] 向量状态没有送到界面', caught); } };
    const status = () => ({ open: Boolean(key), loaded, model, dims, count: items.size, pending: dirty.size + dropped.size, revision, error });

    async function hashOf(value) {
        const known = hashes.get(value);
        if (known) return known;
        const made = await hash(value);
        hashes.set(value, made);
        if (hashes.size > 12000) hashes.delete(hashes.keys().next().value);
        return made;
    }
    // 存进来的先留着 base64，用到哪条才解哪条。解不开的当作没有。
    function vectorAt(id) {
        const held = items.get(id);
        if (typeof held !== 'string') return held || null;
        const vector = decodeVector(held, dims);
        if (vector) items.set(id, vector); else items.delete(id);
        return vector;
    }
    const adopt = (result, merge) => {
        if (result.unchanged) return;
        if (!merge || result.model !== model || result.dims !== dims) { items = new Map(); model = result.model || ''; dims = result.dims || 0; }
        for (const [id, encoded] of Object.entries(result.items || {})) if (!items.has(id) && !dropped.has(id)) items.set(id, encoded);
        revision = result.revision;
    };

    // 打开一个聊天的索引。换聊天时，上一个聊天还没存的向量先发出去，再读新的。
    function open(next) {
        const id = bindingId(next);
        if (!id) return Promise.resolve(status());
        if (id === key) return loading || Promise.resolve(status());
        flush();
        key = id; binding = structuredClone(next); model = ''; dims = 0; revision = 0; loaded = false; error = ''; reset = false;
        items = new Map(); dirty = new Set(); dropped = new Set();
        const task = (async () => {
            try {
                const result = await client.vectorsRead(next, {});
                if (key !== id) return status();
                adopt(result, false); loaded = true;
            } catch (caught) {
                if (key !== id) return status();
                // 读不到存下的向量不挡着用：这一次全部重新算，算出来的照样存回去。
                loaded = true; error = String(caught?.message || caught).slice(0, 200);
            } finally { if (loading === task) loading = null; }
            changed();
            return status();
        })();
        loading = task;
        return task;
    }

    // 别的设备可能刚存过新的向量：按修订号问一次，没变就不再传一遍。
    async function refresh() {
        if (!key || loading) return loading || status();
        const id = key;
        try {
            const result = await client.vectorsRead(binding, { ifRevision: revision });
            if (key === id && !reset) { adopt(result, true); error = ''; }
        } catch (caught) { if (key === id) error = String(caught?.message || caught).slice(0, 200); }
        changed();
        return status();
    }

    async function lookup(wanted, texts) {
        const found = new Map();
        if (!key) return found;
        const id = key;
        if (loading) await loading;
        if (key !== id || wanted !== model) return found;
        for (const value of texts) {
            const vector = vectorAt(await hashOf(value));
            if (key !== id) return new Map();
            if (vector) found.set(value, vector);
        }
        return found;
    }

    async function remember(wanted, value, vector) {
        if (!key || !wanted || !vector?.length) return;
        const id = key;
        if (loading) await loading;
        const made = await hashOf(value);
        if (key !== id) return;
        if (wanted !== model || vector.length !== dims) {
            items = new Map(); dirty = new Set(); dropped = new Set(); model = wanted; dims = vector.length; reset = true;
        }
        items.set(made, Float32Array.from(vector)); dirty.add(made); dropped.delete(made);
        schedule();
    }

    // 只留这些正文的向量：切片删了、改了之后，旧正文的向量从索引里去掉。
    async function retain(texts) {
        if (!key || !loaded) return 0;
        const id = key, keep = new Set();
        for (const value of texts) keep.add(await hashOf(value));
        if (key !== id) return 0;
        let removed = 0;
        for (const held of [...items.keys()]) if (!keep.has(held)) { items.delete(held); dirty.delete(held); dropped.add(held); removed++; }
        if (removed) schedule();
        return removed;
    }

    async function coverage(wanted, texts) {
        const distinct = [...new Set(texts)];
        return { total: distinct.length, indexed: (await lookup(wanted, distinct)).size };
    }

    function schedule() {
        if (timer !== null) return;
        timer = setTimer(() => { timer = null; flush(); }, flushDelayMs);
    }

    // 把攒着的改动发给服务端。发的是此刻的一份快照，所以换了聊天也不会丢、不会串。
    function flush() {
        if (timer !== null) { clearTimer(timer); timer = null; }
        if (!key || !model || !dims || !(dirty.size || dropped.size || reset)) return saving;
        const id = key, target = binding, batch = { model, dims, reset, drop: [...dropped], put: [...dirty].map(held => [held, encodeVector(vectorAt(held))]) };
        dirty = new Set(); dropped = new Set(); reset = false;
        saving = saving.then(async () => {
            let sent = 0, first = true;
            try {
                do {
                    const part = batch.put.slice(sent, sent + chunk);
                    const result = await client.vectorsWrite(target, { model: batch.model, dims: batch.dims, put: Object.fromEntries(part),
                        ...(first ? { drop: batch.drop, ...(batch.reset ? { reset: true } : {}) } : {}) });
                    sent += part.length; first = false;
                    if (key === id) { revision = result.revision; error = ''; }
                } while (sent < batch.put.length);
            } catch (caught) {
                // 没存成的留在内存里照常用，下次有新向量或再同步时一并重发。
                if (key === id) {
                    error = String(caught?.message || caught).slice(0, 200);
                    if (batch.model === model && batch.dims === dims) {
                        for (const [held] of batch.put.slice(sent)) if (items.has(held)) dirty.add(held);
                        if (first) { for (const held of batch.drop) if (!items.has(held)) dropped.add(held); reset ||= batch.reset; }
                    }
                }
            }
            if (key === id) changed();
        });
        return saving;
    }

    // 清空当前聊天存下的向量（服务端那份一起清）。
    function clear() {
        if (!key) return saving;
        const had = items.size;
        items = new Map(); dirty = new Set(); dropped = new Set();
        if (model && dims) reset = true;
        return flush().then(() => had);
    }

    // 账户里那份被整份换过（导入）之后，丢开内存里的重新读。
    const reload = () => { const target = binding; if (!target) return Promise.resolve(status()); key = ''; return open(target); };

    return { open, reload, refresh, lookup, remember, retain, coverage, flush, clear, status, settled: () => saving };
}
