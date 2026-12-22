import path from 'node:path';

// 切片向量的账户内存储：一个聊天一份 vec-<与记忆文件同一个哈希>.json，放在同一个 .yimu 目录里。
// 向量是切片正文的派生物：键是「送去算向量的那段文字」的 SHA-256，正文一改键就变，旧向量自然用不上；
// 整份可以随时清空重算，所以不进备份、不带修订历史，也不参与记忆文件的任何校验。
// 一份文件只存一个模型的向量：模型或维度变了，整份换掉。
export const VECTOR_LIMITS = Object.freeze({ items: 8000, dims: 8192, put: 256, model: 200 });
const HASH = /^[a-f0-9]{64}$/, BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const encodedLength = dims => Math.ceil(dims * 4 / 3) * 4;
const emptyIndex = () => ({ schema: 1, revision: 0, model: '', dims: 0, items: {} });

export const vectorStorageName = chatName => chatName.replace(/^chat-/, 'vec-');

export function validateVectorIndex(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema !== 1) throw new Error('向量索引格式无效');
    const { revision, model, dims, items } = value;
    if (!Number.isSafeInteger(revision) || revision < 0 || typeof model !== 'string' || model.length > VECTOR_LIMITS.model
        || !Number.isSafeInteger(dims) || dims < 0 || dims > VECTOR_LIMITS.dims || !items || typeof items !== 'object' || Array.isArray(items)) throw new Error('向量索引格式无效');
    const keys = Object.keys(items);
    if (keys.length > VECTOR_LIMITS.items || keys.length && (!model || !dims)) throw new Error('向量索引格式无效');
    const length = encodedLength(dims);
    for (const key of keys) {
        const item = items[key];
        if (!HASH.test(key) || typeof item !== 'string' || item.length !== length || !BASE64.test(item)) throw new Error('向量索引格式无效');
    }
    return value;
}

export function createVectorHandlers({ io, context, prepare, exclusive, readFile, writeFile, normalizeStoreBinding, chatStorageName, fail }) {
    const nameOf = binding => vectorStorageName(chatStorageName(binding));
    const load = (ctx, name) => readFile(ctx, name, validateVectorIndex, emptyIndex);

    // 读：带上已知的修订号时，没变就只回一句「没变」，不把几兆向量再传一遍。
    async function vectorsRead(request, rawBinding, query = {}) {
        const binding = normalizeStoreBinding(rawBinding), ctx = context(request);
        await prepare(ctx);
        const { value } = await load(ctx, nameOf(binding));
        if (Number.isSafeInteger(query?.ifRevision) && query.ifRevision === value.revision && value.revision > 0) return { revision: value.revision, model: value.model, dims: value.dims, unchanged: true };
        return { revision: value.revision, model: value.model, dims: value.dims, items: value.items };
    }

    // 写：put 加入或替换，drop 去掉，reset 先清空。模型或维度与已存的不同，等同 reset。
    async function vectorsWrite(request, rawBinding, body = {}) {
        const binding = normalizeStoreBinding(rawBinding), ctx = context(request);
        const model = typeof body?.model === 'string' ? body.model.trim() : '', dims = body?.dims;
        const put = body?.put && typeof body.put === 'object' && !Array.isArray(body.put) ? body.put : {};
        const drop = Array.isArray(body?.drop) ? body.drop : [];
        const putKeys = Object.keys(put);
        if (!model || model.length > VECTOR_LIMITS.model || !Number.isSafeInteger(dims) || dims < 1 || dims > VECTOR_LIMITS.dims) fail('vectors', '向量的模型或维度无效', 400);
        if (putKeys.length > VECTOR_LIMITS.put || drop.length > VECTOR_LIMITS.items) fail('vectors', '一次写入的向量过多', 400);
        const length = encodedLength(dims);
        for (const key of putKeys) if (!HASH.test(key) || typeof put[key] !== 'string' || put[key].length !== length || !BASE64.test(put[key])) fail('vectors', '向量数据格式无效', 400);
        for (const key of drop) if (typeof key !== 'string' || !HASH.test(key)) fail('vectors', '向量标识无效', 400);
        await prepare(ctx);
        const name = nameOf(binding);
        return exclusive(ctx, name, async () => {
            const current = await load(ctx, name);
            const fresh = body?.reset === true || current.value.model !== model || current.value.dims !== dims;
            const items = fresh ? {} : { ...current.value.items };
            for (const key of drop) delete items[key];
            for (const key of putKeys) items[key] = put[key];
            const count = Object.keys(items).length;
            if (count > VECTOR_LIMITS.items) fail('vectors', '这个聊天的向量条数超过上限', 507);
            const changed = fresh ? Object.keys(current.value.items).length > 0 || putKeys.length > 0
                : putKeys.some(key => current.value.items[key] !== put[key]) || drop.some(key => Object.hasOwn(current.value.items, key));
            if (!changed) return { revision: current.value.revision, count, model: current.value.model || model, dims: current.value.dims || dims };
            const next = { schema: 1, revision: current.value.revision + 1, model, dims, items };
            await writeFile(ctx, name, next, current.fingerprint, validateVectorIndex);
            return { revision: next.revision, count, model, dims };
        });
    }

    // 记忆文件删掉时向量跟着删；聊天改名时向量跟着挪。都只是省一次重算，做不成不算失败。
    async function vectorsDiscard(ctx, chatName) {
        try { await io.unlink(path.join(ctx.folder, vectorStorageName(chatName))); } catch (caught) { if (caught?.code !== 'ENOENT') throw caught; }
    }
    async function vectorsFollow(ctx, fromChatName, toChatName) {
        const from = path.join(ctx.folder, vectorStorageName(fromChatName)), to = path.join(ctx.folder, vectorStorageName(toChatName));
        try { await io.lstat(to); return false; } catch (caught) { if (caught?.code !== 'ENOENT') throw caught; }
        try { await io.rename(from, to); return true; } catch (caught) { if (caught?.code === 'ENOENT') return false; throw caught; }
    }

    return { vectorsRead, vectorsWrite, vectorsDiscard, vectorsFollow };
}
