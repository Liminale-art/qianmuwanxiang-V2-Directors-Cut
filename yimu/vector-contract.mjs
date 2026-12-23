// Optional vector-candidate boundary. This module never stores originals,
// changes source state, or decides what is admitted to a generation request.
export const VECTOR_LIMITS = Object.freeze({ dimensions: 8192, candidates: 64, text: 20000 });

// 可选维度按型号认（服务商公开文档）；第一项是不指定时的默认维度。没列出的型号只有「默认」与「自定义」。
const DIMENSIONS = [
    [/qwen3\.7-text-embedding-flash/i, 1024, [1024, 768, 512, 256]],
    [/qwen3\.7-text-embedding/i, 1024, [2560, 2048, 1536, 1024, 768, 512, 256]],
    [/text-embedding-v4/i, 1024, [2048, 1536, 1024, 768, 512, 256, 128, 64]],
    [/text-embedding-v3/i, 1024, [1024, 768, 512, 256, 128, 64]],
    [/qwen3-embedding-8b/i, 4096, [4096, 2560, 2048, 1536, 1024, 768, 512, 256, 128, 64]],
    [/qwen3-embedding-4b/i, 2560, [2560, 2048, 1536, 1024, 768, 512, 256, 128, 64]],
    [/qwen3-embedding-0\.6b/i, 1024, [1024, 768, 512, 256, 128, 64]],
    [/text-embedding-3-large/i, 3072, [3072, 1024, 256]],
    [/text-embedding-3-small/i, 1536, [1536, 512]],
];
export function vectorDimensions(model) {
    const found = DIMENSIONS.find(([pattern]) => pattern.test(String(model || '')));
    return found ? { fallback: found[1], options: [...found[2]] } : { fallback: 0, options: [] };
}
// 存下的向量按「模型＋维度」认：维度不同不能混用。指定的正是默认维度时与不指定算同一份，不必重算。
export function vectorIdentity({ model = '', dimensions = 0 } = {}) {
    return dimensions > 0 && dimensions !== vectorDimensions(model).fallback ? `${model}@${dimensions}` : model;
}

const finite = value => typeof value === 'number' && Number.isFinite(value);
const cleanText = value => typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, VECTOR_LIMITS.text) : '';

export function normalizeVector(value) {
    if (!Array.isArray(value) || value.length < 1 || value.length > VECTOR_LIMITS.dimensions || value.some(value => !finite(value))) return null;
    const magnitude = Math.hypot(...value);
    if (!Number.isFinite(magnitude) || magnitude === 0) return null;
    return value.map(value => value / magnitude);
}

export function cosineSimilarity(left, right) {
    const a = normalizeVector(left), b = normalizeVector(right);
    if (!a || !b || a.length !== b.length) return null;
    return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

/** Rank already-filtered candidates; scores stay internal and are not UI facts. */
export function rankVectorCandidates(candidates = [], queryVector, { limit = 6 } = {}) {
    const query = normalizeVector(queryVector);
    if (!query) return [];
    const max = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, VECTOR_LIMITS.candidates)) : 6;
    const seen = new Set();
    return (Array.isArray(candidates) ? candidates : []).map(candidate => {
        if (!candidate?.id || seen.has(candidate.id)) return null;
        const score = cosineSimilarity(query, candidate.vector);
        if (score === null) return null;
        seen.add(candidate.id);
        return { candidate, score };
    }).filter(Boolean).sort((left, right) => right.score - left.score).slice(0, max).map(({ candidate, score }) => {
        const { vector, ...safe } = candidate;
        return { ...safe, score };
    });
}

/**
 * Invoke an explicitly supplied embedding/candidate provider. A missing
 * provider is a normal unavailable state, not an error and never blocks the
 * lexical path. Provider results are treated as read-only candidate data.
 */
export async function discoverVectorCandidates({ provider, query, candidates = [], context = {}, limit = 6, signal } = {}) {
    if (typeof provider !== 'function') return { status: 'unavailable', candidates: [], reason: '尚未配置向量候选接口' };
    const safeQuery = cleanText(query);
    const safeCandidates = (Array.isArray(candidates) ? candidates : []).slice(0, VECTOR_LIMITS.candidates).map(candidate => ({
        id: typeof candidate?.id === 'string' ? candidate.id : '',
        text: cleanText(candidate?.text),
        title: cleanText(candidate?.title),
        start: candidate?.start,
        end: candidate?.end,
    })).filter(candidate => candidate.id && candidate.text);
    try {
        const response = await provider(Object.freeze({ query: safeQuery, candidates: safeCandidates, context: Object.freeze({ ...context }), signal }));
        const vectorCandidates = Array.isArray(response) ? response : response?.candidates;
        if (!Array.isArray(vectorCandidates)) return { status: 'error', candidates: [], reason: '向量接口返回格式无效' };
        const allowed = new Map(safeCandidates.map(candidate => [candidate.id, candidate]));
        const normalized = vectorCandidates.map(candidate => {
            const base = allowed.get(candidate?.id);
            const score = candidate?.score;
            if (!base || !finite(score)) return null;
            return { ...base, vectorScore: score };
        }).filter(Boolean);
        const unique = [...new Map(normalized.map(candidate => [candidate.id, candidate])).values()]
            .sort((left, right) => right.vectorScore - left.vectorScore)
            .slice(0, Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 6, VECTOR_LIMITS.candidates)))
            .map(({ vectorScore, ...candidate }) => candidate);
        return { status: 'ready', candidates: unique };
    } catch (error) {
        // 调用方自己取消的请求不是接口故障：不记成「请求失败」。
        if (signal?.aborted) return { status: 'cancelled', candidates: [], reason: '本次候选请求已取消' };
        return { status: 'error', candidates: [], reason: error instanceof Error ? error.message : '向量候选接口不可用' };
    }
}

/**
 * Apply an explicitly supplied reranker to an already filtered candidate list.
 * The provider can only return ids and scores; source text and permissions stay
 * under the caller's control, and a malformed/failed response is a fallback.
 */
export async function discoverRerankCandidates({ provider, query, candidates = [], context = {}, limit = 6, signal } = {}) {
    if (typeof provider !== 'function') return { status: 'unavailable', candidates: [], reason: '尚未配置重排候选接口' };
    const safeQuery = cleanText(query);
    const safeCandidates = (Array.isArray(candidates) ? candidates : []).slice(0, VECTOR_LIMITS.candidates).map(candidate => ({
        id: typeof candidate?.id === 'string' ? candidate.id : '',
        text: cleanText(candidate?.text),
        title: cleanText(candidate?.title),
        start: candidate?.start,
        end: candidate?.end,
    })).filter(candidate => candidate.id && candidate.text);
    if (!safeQuery || !safeCandidates.length) return { status: 'ready', candidates: [] };
    try {
        const response = await provider(Object.freeze({ query: safeQuery, candidates: safeCandidates, context: Object.freeze({ ...context }), signal }));
        const ranks = Array.isArray(response) ? response : response?.candidates;
        if (!Array.isArray(ranks)) return { status: 'error', candidates: [], reason: '重排接口返回格式无效' };
        const allowed = new Map(safeCandidates.map(candidate => [candidate.id, candidate]));
        const normalized = ranks.map((rank, index) => {
            const id = typeof rank?.id === 'string' ? rank.id : Number.isSafeInteger(rank?.index) ? safeCandidates[rank.index]?.id : '';
            const base = allowed.get(id); const score = rank?.score ?? rank?.relevance_score;
            return base && finite(score) ? { ...base, rerankScore: score, index } : null;
        }).filter(Boolean).sort((left, right) => right.rerankScore - left.rerankScore || left.index - right.index);
        const unique = [...new Map(normalized.map(candidate => [candidate.id, candidate])).values()]
            .slice(0, Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 6, VECTOR_LIMITS.candidates)))
            .map(({ rerankScore, index, ...candidate }) => candidate);
        return { status: 'ready', candidates: unique };
    } catch (error) {
        if (signal?.aborted) return { status: 'cancelled', candidates: [], reason: '本次重排请求已取消' };
        return { status: 'error', candidates: [], reason: error instanceof Error ? error.message : '重排接口不可用' };
    }
}
