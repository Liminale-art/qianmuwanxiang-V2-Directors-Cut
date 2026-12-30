import test from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintMessages } from '../yimu/contract.mjs';
import { renderMemoryPrompt } from '../yimu/core.mjs';
import { buildBudgetedMessages, fallbackPrompt, byteBudget, tokenEstimate, BUDGET_ELASTICITY, BOOK_LAYER_SHARE, captureCore, memoryMessage, payloadSupport, withdrawMemoryShadow } from '../yimu/budget.mjs';

async function fixture({ count = 12, length = 512, type = 'normal', namesBehavior = 0 } = {}) {
    const source = { messages: Array.from({ length: count }, (_, i) => ({
        name: i % 2 ? 'Actor' : 'User', is_user: !(i % 2),
        mes: 'Floor ' + (i + 1) + ': ' + 'x'.repeat(length), send_date: 'date-' + i,
    })) };
    const core = structuredClone(source.messages); if (type === 'swipe') core.pop();
    core.forEach((message, index) => { message.index = index; });
    const { processed } = captureCore(core, source, { type, namesBehavior, userName: 'User' });
    const sourceHashes = await fingerprintMessages(source.messages);
    const payload = { type, model: 'custom-text-model', chat_completion_source: 'custom', max_tokens: 1024,
        messages: [{ role: 'system', content: 'Fixed character and world rules.' },
            { role: 'developer', content: 'Fixed additional instructions.' },
            ...processed.map(item => structuredClone(item.request))],
    };
    const entry = (id, start, end, text = 'A verified event summary.') => ({
        id, kind: 'summary', status: 'active', text,
        source: { start, end, hashes: sourceHashes.slice(start - 1, end) },
    });
    const options = { entries: [entry('slice-1', 1, 3)], sourceHashes, processed, recent: 5, budget: 8192,
        contextTokens: 32768, responseTokens: 1024 };
    return { source, core, processed, sourceHashes, payload, options, entry };
}

test('a baked 保底 memory shadow never produces a second memory block on the success path', async () => {
    const f = await fixture();
    // Simulate the slot ST baked before assembly: a standalone <yimu_memory> system
    // message right after the fixed prompts (ST IN_PROMPT end placement).
    const shadow = memoryMessage(f.options.entries, []);
    f.payload.messages.splice(2, 0, structuredClone(shadow));
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true);
    assert.equal(result.messages.filter(message => message.content.includes('<yimu_memory>')).length, 1,
        'only the authoritative inline block survives, the baked shadow is stripped');
    // Recent originals remain verbatim; the fixed character prompt is untouched.
    assert.deepEqual(result.messages.slice(-5), f.processed.slice(-5).map(item => item.request));
    assert.equal(result.messages[0].content, 'Fixed character and world rules.');
});

test('withdrawMemoryShadow strips only the tagged block, never a squash-merged jailbreak', () => {
    const merged = { role: 'system', content: '越狱指令：务必保持风格。\n' + memoryMessage([], []).content };
    const standalone = memoryMessage([], []);
    const messages = [{ role: 'system', content: '固定设定' }, structuredClone(merged), { role: 'user', content: '正文' }, structuredClone(standalone)];
    assert.equal(withdrawMemoryShadow(messages), true);
    assert.equal(messages.length, 3, 'a standalone shadow message is removed entirely');
    assert.equal(messages[1].content, '越狱指令：务必保持风格。', 'a merged system prompt keeps its non-memory text');
    assert.ok(!messages.some(message => message.content.includes('<yimu_memory>')));
    assert.equal(withdrawMemoryShadow(messages), false, 'a second pass finds nothing to strip');
});

test('whole-request admission replaces only verified old source while preserving every recent floor and fixed prompt', async () => {
    const f = await fixture(), before = structuredClone({ payload: f.payload, source: f.source, core: f.core }), counted = [];
    const result = await buildBudgetedMessages(f.payload, f.options, { countTokens: async value => { counted.push(value); return 1200; } });
    assert.equal(result.applied, true); assert.deepEqual(result.removedFloors, [1, 2, 3]);
    assert.deepEqual(result.recentFloors, [8, 9, 10, 11, 12]); assert.equal(result.sourceReplacement, true);
    assert.deepEqual(result.messages.slice(0, 2), f.payload.messages.slice(0, 2));
    assert.equal(result.messages.filter(message => message.content.includes('<yimu_memory>')).length, 1);
    const memory = result.messages.find(message => message.content.includes('<yimu_memory>')).content;
    for (const rule of ['旧气氛不固定当前基调', '遵循用户设定', '近期原文文风', '不照搬摘要腔', '不改手动修订含义']) assert.ok(memory.includes(rule), rule);
    assert.deepEqual(result.messages.slice(-5), f.payload.messages.slice(-5));
    assert.deepEqual(f.payload, before.payload); assert.deepEqual(f.source, before.source); assert.deepEqual(f.core, before.core);
    assert.equal(counted.length, 1); assert.deepEqual(JSON.parse(counted[0]), result.messages);
    assert.equal(result.requestTokens, 1200, 'the host tokenizer result is authoritative when available');
    assert.equal(result.countingMethod, 'st-tokenizer'); assert.equal(result.estimated, true);
});

test('500-floor synthetic history uses complete sources while preserving the configured recent tail, not a hard-coded five', async () => {
    const f = await fixture({ count: 500, length: 256 }), before = structuredClone(f.source);
    f.options.recent = 10;
    f.options.contextTokens = 65536;
    f.options.budget = 32768;
    // 条数上限 0＝不限：这条用例验证的是「只要放得下就整条带上」，不受默认的每次条数上限影响。
    f.options.maxSlices = 0;
    f.options.entries = Array.from({ length: 98 }, (_, i) => f.entry(`large-${i}`, i * 5 + 1, i * 5 + 5));
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true);
    assert.equal(result.entries.length, 98);
    assert.deepEqual(result.removedFloors, Array.from({ length: 490 }, (_, i) => i + 1));
    assert.deepEqual(result.recentFloors, Array.from({ length: 10 }, (_, i) => 491 + i));
    assert.deepEqual(result.messages.slice(-10), f.payload.messages.slice(-10));
    assert.ok(result.requestTokens + result.responseTokens <= result.contextTokens);
    assert.deepEqual(f.source, before);
});

test('manual additions fit spare space without requiring any source removal and preserve meaning verbatim', async () => {
    const f = await fixture(), text = '手动修订：她并不知道那封信。\n“计划”不代表“已经发生”。';
    f.options.entries = [{ id: 'manual', kind: 'manual', source: null, text }];
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true); assert.equal(result.reason, 'memory-added'); assert.deepEqual(result.removedFloors, []);
    const encoded = result.messages.find(message => message.content.startsWith('<yimu_memory>')).content;
    assert.ok(encoded.includes(JSON.stringify(text)));
    assert.deepEqual(result.messages.filter(message => !message.content.startsWith('<yimu_memory>')), f.payload.messages);
});

test('stage ranges and fine slices are mutually exclusive even if caller supplies overlapping candidates', async () => {
    const f = await fixture();
    const first = f.entry('first', 1, 2), second = f.entry('second', 4, 5);
    const stage = { id: 'stage', kind: 'stage', text: 'Combined stage.', source: {
        ranges: [first.source, second.source], parents: [{ id: first.id, revision: 1 }, { id: second.id, revision: 1 }],
    } };
    f.options.entries = [stage, first, second, f.entry('third', 6, 7)];
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.deepEqual(result.entries.map(entry => entry.id), ['stage', 'third']);
    assert.deepEqual(result.removedFloors, [1, 2, 4, 5, 6, 7]);
    assert.ok(result.messages.some(message => message.content === f.processed[2].request.content));
});

test('a slice crossing the recent boundary replaces only its floors outside the kept window; one wholly inside is skipped', async () => {
    const f = await fixture(); f.options.entries = [f.entry('overlap', 6, 8), f.entry('old', 1, 2), f.entry('inside', 9, 10)];
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.deepEqual(result.entries.map(entry => entry.id).sort(), ['old', 'overlap']);
    assert.deepEqual(result.removedFloors, [1, 2, 6, 7]); assert.deepEqual(result.messages.slice(-5), f.payload.messages.slice(-5));
    assert.ok(result.messages.some(message => message.content === f.processed[7].request.content), 'floor 8 sits in the kept window and stays as raw text');
    assert.ok(!result.messages.some(message => message.content === f.processed[5].request.content));
});

test('swipe protects the actual visible tail, not the removed assistant floor', async () => {
    const f = await fixture({ type: 'swipe' }); f.options.entries = [f.entry('allowed', 1, 6), f.entry('forbidden', 7, 7)];
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.deepEqual(result.recentFloors, [7, 8, 9, 10, 11]); assert.deepEqual(result.removedFloors, [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(result.entries.map(entry => entry.id), ['allowed']);
});

test('expired or malformed source fingerprints never replace source', async () => {
    const f = await fixture(), stale = f.entry('stale', 1, 3);
    stale.source.hashes[0] = '0'.repeat(64);
    f.options.entries = [stale, { ...f.entry('broken', 4, 5), source: { start: 4, end: 5, hashes: [] } }];
    const before = JSON.stringify(f.payload), result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, false); assert.equal(JSON.stringify(f.payload), before);
});

test('already-truncated old prefix can contribute memory without falsely claiming source removal', async () => {
    const f = await fixture(); f.payload.messages.splice(2, 6);
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true); assert.deepEqual(result.removedFloors, []);
    assert.equal(result.sourceReplacement, false); assert.deepEqual(result.messages.slice(-5), f.payload.messages.slice(-5));
});

test('repeated messages no longer block hiding: floors align in order, and prompt post-processing is allowed', async () => {
    // 多次「继续」：内容完全相同的楼层，按顺序一一对上。
    const f = await fixture();
    for (const index of [0, 2, 4, 8, 10]) f.source.messages[index].mes = '继续';
    const core = structuredClone(f.source.messages); core.forEach((message, index) => { message.index = index; });
    const { processed } = captureCore(core, f.source, { namesBehavior: 0, userName: 'User' });
    const sourceHashes = await fingerprintMessages(f.source.messages);
    const payload = { ...f.payload, custom_prompt_post_processing: 'strict', messages: [...f.payload.messages.slice(0, 2), ...processed.map(item => structuredClone(item.request))] };
    const entries = [{ id: 'slice-1', kind: 'summary', status: 'active', text: 'A verified event summary.', source: { start: 1, end: 3, hashes: sourceHashes.slice(0, 3) } }];
    const result = await buildBudgetedMessages(payload, { ...f.options, entries, sourceHashes, processed });
    assert.equal(result.applied, true); assert.deepEqual(result.removedFloors, [1, 2, 3]);
    assert.deepEqual(result.messages.slice(-5), processed.slice(-5).map(item => item.request), 'recent originals stay verbatim, duplicates included');
    assert.equal(result.messages.filter(message => message.content === '继续').length, 3, 'only the two summarised duplicates were removed');
    // 请求末尾多出一条与最新楼层相同的消息：照样对齐。
    const extra = await fixture(); extra.payload.messages.push(structuredClone(extra.payload.messages.at(-1)));
    assert.equal((await buildBudgetedMessages(extra.payload, extra.options)).applied, true);
});

test('missing recent originals, a replaced middle floor and reordered history all preserve original request', async () => {
    for (const mutate of [
        f => f.payload.messages.pop(),
        f => { [f.payload.messages[4], f.payload.messages[5]] = [f.payload.messages[5], f.payload.messages[4]]; },
        f => { f.payload.messages[6].content = 'other plugin replaced a middle source'; },
    ]) {
        const f = await fixture(); mutate(f); const before = JSON.stringify(f.payload);
        assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
        assert.equal(JSON.stringify(f.payload), before);
    }
});

test('all fixed prompts and reply reservation count toward admission, not merely the memory text', async () => {
    const f = await fixture(); f.payload.messages[0].content = 'x'.repeat(80000);
    const before = JSON.stringify(f.payload);
    assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
    assert.equal(JSON.stringify(f.payload), before);
    f.payload.messages[0].content = 'fixed';
    f.options.responseTokens = f.options.contextTokens - 100;
    assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
});

test('native token count higher than the byte guard rejects the transaction without partial writes', async () => {
    const f = await fixture(), before = JSON.stringify(f.payload);
    const result = await buildBudgetedMessages(f.payload, f.options, { countTokens: async () => 40000 });
    assert.equal(result.reason, 'context-budget-exceeded'); assert.equal(JSON.stringify(f.payload), before);
});

test('counter errors and bounded timeout use explicit conservative estimated admission', async () => {
    for (const countTokens of [async () => { throw Error('unavailable'); }, () => new Promise(() => {}), async () => NaN]) {
        const f = await fixture();
        const result = await buildBudgetedMessages(f.payload, f.options, { countTokens, countTimeoutMs: 5 });
        assert.equal(result.applied, true); assert.equal(result.nativeRequestTokens, null);
        assert.equal(result.countingMethod, 'utf8-estimate'); assert.equal(result.estimated, true);
        assert.equal(result.requestTokens, tokenEstimate(result.messages));
        assert.equal(tokenEstimate(result.messages), Math.ceil(byteBudget(result.messages) / 2), 'the estimate is half the byte size, not the byte size itself');
    }
});

test('multiple full summaries may together compress an initially oversized request into budget', async () => {
    const f = await fixture({ length: 1000 });
    f.options.contextTokens = 5200; f.options.responseTokens = 1000;
    f.options.entries = [f.entry('first', 1, 3), f.entry('second', 4, 6)];
    assert.ok(tokenEstimate(f.payload.messages) > 4200);
    const onlyFirst = await buildBudgetedMessages(f.payload, { ...f.options, entries: [f.options.entries[0]] });
    assert.equal(onlyFirst.applied, false);
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true); assert.deepEqual(result.removedFloors, [1, 2, 3, 4, 5, 6]);
    assert.ok(result.requestTokens + result.responseTokens <= result.contextTokens);
});

test('later oversized manual addition does not discard an earlier valid complete selection', async () => {
    const f = await fixture({ length: 200 });
    f.options.contextTokens = 6000; f.options.responseTokens = 1000;
    f.options.entries.push({ id: 'large-manual', kind: 'manual', source: null, text: 'm'.repeat(12000) });
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true); assert.deepEqual(result.entries.map(entry => entry.id), ['slice-1']);
    assert.deepEqual(result.removedFloors, [1, 2, 3]);
});

test('fallback memory obeys the slice count, explicit and automatic budgets, and the book allowance', async () => {
    const f = await fixture();
    const first = f.entry('first', 1, 2), second = f.entry('second', 3, 4, '乙'.repeat(1200));
    const offer = (settings, capacity = 65536, entries = [first, second]) => fallbackPrompt({
        entries, settings, entryOrder: [], prompt: renderMemoryPrompt(entries),
    }, capacity, renderMemoryPrompt);
    const one = renderMemoryPrompt([first]);
    const limit = tokenEstimate([{role: 'system', content: one}]);
    assert.equal(offer({budget: 1}), '');
    assert.equal(offer({budget: 0, maxSlices: 1}), one);
    assert.equal(offer({budget: limit}), one);
    assert.equal(offer({budget: 0}, limit * 8), one);
    assert.equal(offer({budget: 0, maxSlices: 0}), renderMemoryPrompt([first, second]));
    const book = { ...second, companion: { layer: 'book', title: '书页' } };
    assert.equal(offer({budget: 3000}, 65536, [first, book]), one);
});

test('a later rejected slice keeps its originals and cannot contribute a growth quote', async () => {
    const f = await fixture({ length: 200 });
    const first = await buildBudgetedMessages(f.payload, f.options);
    f.options.contextTokens = first.requestTokens + f.options.responseTokens + 200;
    f.options.entries.push(f.entry('unfit', 4, 6, 'x'.repeat(4000)));
    const growth = { current: () => true, pick(entries, hashes, recent) {
        assert.deepEqual(entries.map(e => e.id), ['slice-1']);
        assert.deepEqual(hashes, f.sourceHashes);
        assert.deepEqual(recent, first.recentFloors);
        return { text: '<yimu_growth>当时的原句</yimu_growth>', ids: ['growth:a'] };
    } };
    const result = await buildBudgetedMessages(f.payload, f.options, { growth });
    assert.deepEqual(result.growthIds, ['growth:a']);
    assert.deepEqual(result.removedFloors, first.removedFloors);
    assert.deepEqual(result.messages.slice(2, 6), f.payload.messages.slice(5, 9));
    const block = result.messages.find(m => m.content.includes('<yimu_memory>'));
    assert.match(block.content, /<\/yimu_memory>\n\n<yimu_growth>/);
    assert.equal(result.tokens, tokenEstimate([block]));
    assert.equal(result.requestTokens, tokenEstimate(result.messages));
    assert.ok(result.tokens > first.tokens);
});

test('year-ring material yields to the memory and reply budgets and to a card change while counting', async () => {
    const f = await fixture();
    const first = await buildBudgetedMessages(f.payload, f.options);
    const pick = () => ({ text: '<yimu_growth>一次例外</yimu_growth>', ids: ['growth:a'] });
    for (const reason of ['memory', 'context', 'tokenizer', 'card']) {
        let current = true, countedExtra = false;
        const growth = { pick, current: () => current };
        const options = { ...f.options };
        if (reason === 'memory') options.budget = first.tokens;
        if (reason === 'context') options.contextTokens = options.responseTokens + first.requestTokens;
        const countTokens = async value => {
            if (value.includes('yimu_growth')) {
                countedExtra = true;
                if (reason === 'card') current = false;
                else if (reason === 'tokenizer') return options.contextTokens;
            }
            return first.requestTokens;
        };
        const result = await buildBudgetedMessages(f.payload, options, { growth, countTokens });
        assert.equal(countedExtra, ['card', 'tokenizer'].includes(reason));
        assert.equal(result.growthIds, undefined, reason);
        assert.deepEqual(result.messages, first.messages, reason);
        assert.equal(result.tokens, first.tokens, reason);
        assert.equal(result.requestTokens, first.requestTokens, reason);
    }
});

test('one memory block is counted once across multiple slices and the cap applies even before the first fit', async () => {
    const f = await fixture({ length: 1000 });
    f.options.contextTokens = 5200;
    f.options.entries.push(f.entry('second', 4, 6));
    const limited = await buildBudgetedMessages(f.payload, { ...f.options, maxSlices: 1 });
    assert.equal(limited.applied, false);
    const full = await buildBudgetedMessages(f.payload, { ...f.options, contextTokens: 32768 }, { lazyCount: true });
    assert.equal(full.entries.length, 2);
    assert.equal(full.requestTokens, tokenEstimate(full.messages));
});

test('the memory budget stretches by a quarter to carry one complete entry, and never cuts an entry to fit', async () => {
    const f = await fixture();
    const manual = { id: 'manual', kind: 'manual', source: null, text: '记'.repeat(400) };
    const need = tokenEstimate([memoryMessage([manual])]);
    f.options.entries = [manual];
    f.options.budget = Math.ceil(need / BUDGET_ELASTICITY);
    const stretched = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(stretched.applied, true, 'an entry just over the line is carried whole');
    assert.ok(stretched.messages.some(message => message.content.includes('记'.repeat(400))), 'the text is complete');
    f.options.budget = Math.floor(need / BUDGET_ELASTICITY) - 20;
    const refused = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(refused.applied, false, 'beyond the stretch it is left out, not shortened');
});

test('memory cap admits complete entries only rather than cutting manual wording', async () => {
    const f = await fixture();
    f.options.entries = [{ id: 'manual', kind: 'manual', source: null, text: 'm'.repeat(5000) }];
    f.options.budget = 1000;
    assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
});

test('tools, multimodal, provider rewrites and unknown message shapes keep original payload byte-equivalent', async () => {
    for (const mutate of [
        f => { f.payload.tools = []; },
        f => { f.payload.functions = [{ name: 'tool' }]; },
        f => { f.payload.enable_web_search = true; },
        f => { f.payload.request_images = true; },
        f => { f.payload.system_prompt = 'a second prompt path'; },
        f => { f.payload.json_schema = {}; },
        f => { f.payload.messages[2].content = [{ type: 'text', text: 'text' }]; },
        f => { f.payload.messages[2].reasoning_content = 'reason'; },
    ]) {
        const f = await fixture(); mutate(f); const before = JSON.stringify(f.payload);
        assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
        assert.equal(JSON.stringify(f.payload), before);
    }
});

test('source files or media are not claimed covered by plain chat-body summaries', async () => {
    const f = await fixture(); f.processed[1].external = true;
    assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
});

test('name formatting follows the known ST content/name modes and remains exact', async () => {
    for (const namesBehavior of [-1, 0, 1, 2]) {
        const f = await fixture({ namesBehavior });
        const result = await buildBudgetedMessages(f.payload, f.options);
        assert.equal(result.applied, true); assert.deepEqual(result.messages.slice(-5), f.payload.messages.slice(-5));
        if (namesBehavior === 1) assert.equal(f.processed[0].request.name, 'User');
        if (namesBehavior === 2) assert.match(f.processed[0].request.content, /^User: Floor 1/);
    }
});

test('hidden source floors retain original numbering and cannot be silently summarized as visible raw', async () => {
    const f = await fixture(); f.source.messages[1].is_system = true;
    const core = structuredClone(f.source.messages.filter(message => !message.is_system)).map((m, index) => ({ ...m, index }));
    const captured = captureCore(core, f.source);
    assert.equal(captured.processed[1].floor, 3);
    f.options.processed = captured.processed;
    f.options.sourceHashes = await fingerprintMessages(f.source.messages);
    f.options.entries = [{ ...f.entry('has-hidden', 1, 3), source: { start: 1, end: 3, hashes: f.options.sourceHashes.slice(0, 3) } }];
    f.payload.messages = captured.processed.map(item => item.request);
    assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
    f.options.hiddenFloors = captured.hiddenFloors;
    const admitted = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(admitted.applied, true);
    assert.deepEqual(admitted.removedFloors, [1, 3], 'hidden originals are never manufactured into visible prompt removals');
    assert.deepEqual(admitted.messages.slice(-5), f.payload.messages.slice(-5));
    assert.equal(f.source.messages[1].is_system, true);
});

test('hidden-floor proof does not bypass media/tool exclusions or recent raw protection', async () => {
    const f = await fixture(); f.source.messages[1].is_system = true; f.source.messages[1].extra = { file: { name: 'private.txt' } };
    const core = structuredClone(f.source.messages.filter(message => !message.is_system)).map((m, index) => ({ ...m, index }));
    const captured = captureCore(core, f.source);
    assert.deepEqual(captured.hiddenFloors, []);
    f.options.processed = captured.processed; f.options.hiddenFloors = captured.hiddenFloors;
    f.options.sourceHashes = await fingerprintMessages(f.source.messages);
    f.options.entries = [{ ...f.entry('media', 1, 3), source: { start: 1, end: 3, hashes: f.options.sourceHashes.slice(0, 3) } }];
    f.payload.messages = captured.processed.map(item => item.request);
    assert.equal((await buildBudgetedMessages(f.payload, f.options)).applied, false);
    assert.equal((await buildBudgetedMessages(f.payload, { ...f.options, hiddenFloors: [1] })).reason, 'unverified-hidden-floors');
});

test('cancellation during complete-request counting discards the candidate transaction', async () => {
    const f = await fixture(); let active = true;
    const before = JSON.stringify(f.payload);
    const result = await buildBudgetedMessages(f.payload, f.options, {
        isCurrent: () => active, countTokens: async () => { active = false; return 100; },
    });
    assert.equal(result.reason, 'cancelled'); assert.equal(JSON.stringify(f.payload), before);
});

test('unsupported core name format and malformed budget have explicit non-mutating fallbacks', async () => {
    const f = await fixture();
    assert.equal(captureCore(f.core, f.source, { namesBehavior: 99 }).reason, 'unsupported-name-format');
    assert.equal(payloadSupport({ prompt: 'text only' }), 'not-chat-completion');
    for (const responseTokens of [0, -1, NaN, 1.1, 40000]) {
        assert.equal((await buildBudgetedMessages(f.payload, { ...f.options, responseTokens })).reason, 'unknown-context-budget');
    }
    assert.ok(byteBudget([memoryMessage(f.options.entries)]) > 0);
});

// ---- linked reading memories (关联伴读) ----
const reading = (id, layer, text) => ({ id: `companion_${id}`, kind: 'manual', status: 'active', text, source: null, edited: true, revision: 1,
    companion: { book: 'scope::book', layer, kind: layer === 'book' ? 'book' : 'dialog', title: '合成书', readTo: 10, readLabel: '第2章 · 30%', sourceId: id,
        anchor: null, seq: 1, keywords: [], charName: '角色', userName: '用户' } });

test('book content takes at most 30% of the memory budget, while exchanges and story memories are not held to that share', async () => {
    const f = await fixture();
    assert.equal(BOOK_LAYER_SHARE, 0.3);
    f.options.entries = [f.entry('slice-1', 1, 3), reading('d', 'shared', 'd'.repeat(1500)), reading('b1', 'book', 'b'.repeat(1500)), reading('b2', 'book', 'c'.repeat(1500)), reading('b3', 'book', 'e'.repeat(1500))];
    assert.ok(tokenEstimate([memoryMessage(f.options.entries)]) <= f.options.budget, 'everything together would fit the whole budget');
    const result = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(result.applied, true);
    assert.deepEqual(result.entries.map(item => item.id).sort(), ['companion_b1', 'companion_b2', 'companion_d', 'slice-1'], 'the third book slice crosses the 30% share and is left out whole');
    assert.deepEqual(result.removedFloors, [1, 2, 3], 'reading memories never change which story floors are replaced');
    const memory = result.messages.find(message => message.content.includes('<yimu_memory>')).content;
    assert.match(memory, /共读书中内容 ·《合成书》· 只读到 第2章 · 30%/); assert.match(memory, /标注「共读书中内容」的条目是两人一起读的书/);
    f.options.entries = [f.entry('slice-1', 1, 3), ...['d1', 'd2', 'd3', 'd4'].map(id => reading(id, 'shared', id.repeat(750)))];
    const shared = await buildBudgetedMessages(f.payload, f.options);
    assert.equal(shared.entries.length, 5);
    assert.doesNotMatch(shared.messages.find(message => message.content.includes('<yimu_memory>')).content, /标注「共读书中内容」/);
});

test('the 25% elasticity stays a property of the whole memory block, not of the book share', async () => {
    const f = await fixture(), budget = 2000;
    let text = 'x';
    while (tokenEstimate([memoryMessage([f.entry('slice-1', 1, 3, text)])]) < budget * 1.2) text += 'x'.repeat(40);
    const small = reading('b', 'book', '读'.repeat(40));
    f.options.budget = budget; f.options.entries = [f.entry('slice-1', 1, 3, text), small];
    const tight = await buildBudgetedMessages(f.payload, f.options);
    assert.deepEqual(tight.entries.map(item => item.id), ['slice-1'], 'a book slice inside its own share is still refused when the whole block would exceed budget x 1.25');
    assert.ok(tokenEstimate([memoryMessage([f.entry('slice-1', 1, 3, text), small])]) > budget * BUDGET_ELASTICITY);
    f.options.entries = [f.entry('slice-1', 1, 3), small];
    assert.deepEqual((await buildBudgetedMessages(f.payload, f.options)).entries.map(item => item.id).sort(), ['companion_b', 'slice-1']);
    // Just over the share is refused although the whole block has plenty of room: the share itself is not elastic.
    f.options.entries = [f.entry('slice-1', 1, 3), reading('big', 'book', 'y'.repeat(1300))];
    assert.deepEqual((await buildBudgetedMessages(f.payload, f.options)).entries.map(item => item.id), ['slice-1']);
});

test('preset options handled on the server side never switch memory off: prefill, extra request body and post-processing', async () => {
    for (const mutate of [
        f => { f.payload.assistant_prefill = '好的，'; },
        f => { f.payload.custom_include_body = 'thinking:\n  type: enabled'; },
        f => { f.payload.custom_exclude_body = 'frequency_penalty'; },
        f => { f.payload.custom_prompt_post_processing = 'semi'; },
        f => { f.payload.messages.push({ role: 'assistant', content: '好的，' }); },   // 预设把前缀补全放成最后一条消息
    ]) {
        const f = await fixture(); mutate(f);
        const result = await buildBudgetedMessages(f.payload, f.options);
        assert.equal(result.applied, true); assert.deepEqual(result.removedFloors, [1, 2, 3]);
        assert.equal(payloadSupport(f.payload), null);
    }
});
