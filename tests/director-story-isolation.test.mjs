import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { storyLines } from './helpers/story-lines.mjs';
import { captureCurrentChatSource } from '../qianmu-current-chat-source.js';
import { createYimuCompanionBridge } from '../qianmu-yimu-companion.js';
import { intentParams } from '../features/director/qianmu-director-intent.js';
import { scheduleBeat } from '../features/director/qianmu-director-beat.js';
import { currentLongLine, longLineVolumeText } from '../features/director/qianmu-director-longline.js';
import { ledgerAffairs, ledgerUserPatch } from '../features/director/qianmu-director-ledger.js';
import { validateNarrativeLedgerEntry, invalidateNarrativeLedgerEntries,
    canExposeNarrativeLedgerEntryToMainline } from '../features/narrative/qianmu-narrative-ledger.js';
import { inheritedSourceValid } from '../yimu/source-scope.mjs';
import { fingerprintMessages } from '../yimu/contract.mjs';

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
function between(start, end) {
    const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
    assert.ok(a >= 0 && b > a, start);
    return source.slice(a, b);
}
// Run the real director read, notification, preview and generation entry points.
const code = [
    between('function currentYimuStory(', 'function coreadAssistantConfig('),
    between('function directorPendingSave(', 'function directorInputStore('),
    between('function directorCastNames(', 'async function buildPrompt('),
    between('async function directorMemoryRead(', 'function directorSourceFingerprint('),
    between('function directorSummaryIsCurrent(', 'function getGenerateRaw('),
    between('let directorInjectionShown', 'function directorHistorySelection('),
].join('\n');

async function fixture(t) {
    const f = await storyLines(t);
    const requested = kind => f.trace.requests.push(kind);
    const director = vm.createContext({
        ctx: f.context, getChatStore: () => f.context().chatMetadata.story_director_liminale ?? {},
        yimuCompanionBridge: f.bridge, MODULE_NAME: 'story_director_liminale',
        initialized: true, settings: { enabled: true, injectEnabled: true }, console,
        directorUnconfirmedSaves: new WeakMap(), scheduleBeat, intentParams, currentLongLine, longLineVolumeText,
        directorAutoRefresh: { signal: () => requested('refresh') }, generateDirectorLongLine: () => requested('longline'),
        directorLongLineEvery: () => 1, longLineStageDue: () => true, busy: false, directorRun: null,
        saveMetadata: () => f.trace.writes.push('metadata'), snip: (s, n) => s.slice(0, n),
        getCharacterName: () => '林岚', getPersonaName: () => '访客', resolveMacro: async x => x,
    });
    vm.runInContext(code, director);
    const off = f.bridge.onSummary(director.directorSummarySignal);
    t.after(off);
    const memory = (growth = false) => director.directorMemoryRead({ text: '今晚有什么消息？' }, growth);
    return { ...f, director, memory };
}

const bytes = async line => Promise.all([line.memory, line.source].map(file => readFile(file, 'utf8')));

test('A → B → C links, shared names, header, letter pins and a common ledger anchor confer no story access', async t => {
    const { A, B, C, links, open, state, memory, director, trace } = await fixture(t);
    const before = await Promise.all([A, B, C].map(bytes));
    for (const [from, to] of [...links, [A, C], [C, B], [B, A]]) {
        await open(from);
        assert.ok((await memory()).text.includes(from.fact));
        await open(to);
        assert.equal(state.document.letters.pin, true);
        const result = await memory();
        assert.ok(result.text.includes(to.fact));
        for (const line of [A, B, C].filter(line => line !== to)) {
            assert.ok(!result.text.includes(line.fact));
            assert.ok(!trace.opens.includes(line.source) && !trace.opens.includes(line.memory));
        }
        assert.deepEqual(trace.reads, [to.binding]);
        assert.ok(trace.opens.includes(to.source) && trace.opens.includes(to.memory));
        assert.ok(!result.text.includes(A.privateThought) && !result.text.includes(A.proposal));
        if (to === A) assert.equal(state.document.recollect.fragments[0].text, A.privateThought);
        await director.applyDirectorInjection();
        const preview = trace.prompts.at(-1)[1];
        assert.equal(preview.includes(A.proposal), to === A);
        assert.deepEqual([trace.requests, trace.writes], [[], []]);
    }
    assert.deepEqual(await Promise.all([A, B, C].map(bytes)), before);
});

test('a host switch ahead of the memory panel skips the old read even with growth enabled', async t => {
    const { A, B, C, open, switchHost, memory, trace } = await fixture(t);
    for (const [from, to] of [[A, B], [B, C], [A, { binding: { ...A.binding, integrity: 'rebuilt' } }]]) {
        await open(from);
        switchHost(to);
        for (const growth of [false, true]) {
            assert.equal((await memory(growth)).status, 'none');
            assert.deepEqual(trace.reads, []);
        }
    }
});

test('the host requires a matching story receipt and skips unknown and transitional identities', async t => {
    const { B, C, open, context, director } = await fixture(t);
    await open(B);
    const bridge = createYimuCompanionBridge({ getStory: () => director.currentYimuStory() });
    let receipt, sent = [];
    bridge.api.setConsumer(async request => {
        sent.push(request.story);
        return { active: true, story: receipt, text: '本线资料' };
    });
    const host = context();
    host.groupId = 0;
    assert.equal((await bridge.consumeStory()).active, false);
    host.groupId = null;
    host.characters[0].chat = '切换中';
    assert.equal((await bridge.consumeStory()).active, false);
    assert.equal(sent.length, 0);
    host.characters[0].chat = B.binding.file;
    for (receipt of [undefined, C.binding, { ...B.binding, integrity: 'recreated' }]) {
        assert.deepEqual(await bridge.consumeStory(), { active: false, text: '' });
    }
    receipt = B.binding;
    assert.deepEqual(await bridge.consumeStory(), { active: true, text: '本线资料' });
    assert.deepEqual(sent, Array(4).fill(B.binding));
});

test('a late memory response is discarded even while the panel still has the same old snapshot', async t => {
    const { A, B, open, switchHost, api, memory, trace } = await fixture(t);
    await open(A);
    const original = api.read;
    api.read = async binding => {
        const result = await original(binding);
        switchHost(B);
        return result;
    };
    assert.equal((await memory()).status, 'none');
    assert.deepEqual(trace.reads, [A.binding]);
    assert.deepEqual([trace.requests, trace.writes], [[], []]);
});

test('summary events from another avatar cannot spend a generation on the same file and marker', async t => {
    const { A, B, C, open, bridge, trace, context: getContext } = await fixture(t);
    await open(C);
    const context = getContext();
    context.groupId = 0;
    bridge.api.summarized({ story: C.binding, kind: 'slice', end: 9 });
    context.groupId = null;
    context.characters[0].chat = 'not-yet-loaded';
    bridge.api.summarized({ story: C.binding, kind: 'slice', end: 9 });
    context.characters[0].chat = C.binding.file;
    for (const story of [A.binding, B.binding, { ...C.binding, integrity: 'rebuilt' }, { ...C.binding, avatar: '' }]) {
        for (const kind of ['slice', 'stage']) bridge.api.summarized({ story, kind, end: 9 });
    }
    assert.deepEqual([trace.requests, trace.writes], [[], []]);
    for (const kind of ['slice', 'stage']) bridge.api.summarized({ story: C.binding, kind, end: 9 });
    assert.deepEqual(trace.requests, ['refresh', 'longline']);
});

for (const preview of [true, false]) test('chat switch during macro resolution drops late ' + (preview ? 'preview' : 'injection'), async t => {
    const { A, B, open, switchHost, director, trace } = await fixture(t);
    await open(A);
    const original = structuredClone(A.metadata);
    const outgoing = [];
    director.resolveMacro = async name => { switchHost(B); return name; };
    if (preview) await director.applyDirectorInjection();
    else await director.qianmuDirectorInterceptor(outgoing, 0, () => {}, 'normal');
    assert.deepEqual(trace.prompts, [], 'stale work cannot clear a newer prompt either');
    assert.deepEqual(outgoing, []);
    assert.deepEqual(A.metadata, original, 'a discarded beat must not consume the original cooldown');
    assert.deepEqual([trace.requests, trace.writes], [[], []]);
});

test('edits and deletion expire inheritance even while the same story can retain old context', async t => {
    const { A, B, C, open, save, read, memory, trace, store, request } = await fixture(t);
    await open(A);
    const otherFiles = await Promise.all([B, C].map(bytes));
    const original = await read(A.binding);
    const plan = () => store.planStory(request, A.binding, { mode: 'continue' });
    assert.equal((await plan()).inheritedCount, 1);
    const edited = structuredClone(A.messages);
    edited[1].mes = '闸门仍开着。';
    const removed = A.messages.toSpliced(1, 1);
    for (const messages of [edited, removed]) {
        await save(A, messages);
        const fresh = await read(A.binding);
        assert.equal(fresh.document.revision, original.document.revision);
        assert.notEqual(fresh.sourceFingerprint, original.sourceFingerprint);
        assert.ok(fresh.invalidSourceIds.includes('first'));
        assert.equal((await plan()).inheritedCount, 0);
        // The local context deliberately retains changed summaries. It is not a fact feed.
        assert.ok((await memory()).text.includes(A.fact));
        await open(B);
        assert.ok(!(await memory()).text.includes(A.fact));
        await open(A);
    }
    await save(A);
    assert.equal((await plan()).inheritedCount, 1);
    await open(A);
    assert.ok((await memory()).text.includes(A.fact));
    await save(A, A.messages, { integrity: 'replacement' });
    assert.equal((await memory()).status, 'none');
    assert.deepEqual(await Promise.all([B, C].map(bytes)), otherFiles);
    assert.deepEqual([trace.requests, trace.writes], [[], []]);
});

test('an explicitly created branch keeps its parent coordinates and requires live source proof', async t => {
    const { A, B, C, request, store, read, save } = await fixture(t);
    const otherFiles = await Promise.all([B, C].map(bytes));
    const plan = await store.planStory(request, A.binding, { mode: 'branch', cutoff: 8 });
    assert.equal(plan.boundaries.length, 0);
    const branch = await store.createStory(request, A.binding, {
        id: 'fork_A', planId: plan.planId, mode: 'branch', cutoff: plan.cutoff, manualChoices: [], boundarySummaries: [],
    });
    assert.equal(branch.receipt.status, 'complete');
    assert.notDeepEqual(branch.binding, A.binding);
    const fresh = await read(branch.binding), doc = fresh.document;
    const inherited = doc.entries.find(row => row.text === A.fact);
    assert.deepEqual(inherited.origin.binding, A.binding);
    assert.equal(doc.lineage.cutoff, 8);
    assert.equal(doc.lineage.offset + doc.lineage.bridgeCount, plan.cutoff);
    const hashes = await fingerprintMessages(A.messages.slice(doc.lineage.offset, plan.cutoff));
    assert.equal(inheritedSourceValid(inherited, doc, hashes), true);
    assert.equal(inheritedSourceValid({ ...inherited, originVerified: undefined }, doc, hashes), false);
    assert.equal(inheritedSourceValid({ ...inherited, origin: { ...inherited.origin, unresolved: true } }, doc, hashes), false);
    await save(A, A.messages.map((row, i) => i === 1 ? { ...row, mes: '上游改文。' } : row));
    const changed = await read(branch.binding);
    assert.ok(changed.invalidSourceIds.includes(inherited.id));
    assert.equal(changed.document.entries.find(row => row.id === inherited.id).originVerified, false);
    assert.deepEqual(await Promise.all([B, C].map(bytes)), otherFiles);
});

test('a local preview is optional, vetoable and never a receipt of adoption, even when a beat was sent', async t => {
    const { A, B, open, memory, director, trace, context, switchHost } = await fixture(t);
    await open(A);
    const scope = captureCurrentChatSource({ getContext: context, epoch: () => 0 });
    t.after(() => scope.close());
    const store = A.metadata.story_director_liminale;
    const [affair] = ledgerAffairs(store.ledger);
    assert.equal(affair.title, A.proposal);
    await director.qianmuDirectorInterceptor([], 0, () => {}, 'normal');
    assert.ok(trace.prompts.at(-1)[1].includes(A.proposal));
    assert.equal(store.ledger.beats.length, 1);
    assert.equal(A.messages.some(row => row.mes.includes(A.proposal)), false);
    const veto = ledgerUserPatch(store.ledger, affair.id, { vetoed: true }, { floor: 9 });
    assert.equal(veto.changed, true);
    store.ledger = veto.ledger;
    await director.applyDirectorInjection();
    assert.equal(trace.prompts.at(-1)[1], '');
    assert.ok(!(await memory()).text.includes(A.proposal));
    switchHost(B);
    assert.equal(scope.isCurrent(), false);
    switchHost(A);
    assert.equal(scope.isCurrent(), false, 'reopening the original story cannot revive a cancelled scope');
    assert.deepEqual([trace.requests, trace.writes], [[], []]);
});

test('a versioned prose fact is viewer-specific, and a retracted revision cannot be reused', async t => {
    const { A, B, C } = await storyLines(t);
    const chatKey = A.binding.file, revisionId = (await fingerprintMessages(A.messages))[1];
    const narrativeContext = { schema: 'qianmu.narrative-context.v1', chatKey, claim: 'fact',
        branch: { kind: 'mainline', id: 'mainline' }, time: { layer: 'past', label: '昨夜' },
        knowledge: { knownBy: ['reader', 'gatekeeper'], hiddenFrom: ['boatman'] } };
    const result = validateNarrativeLedgerEntry({ owner: { chatKey },
        source: { kind: 'prose', recordId: 'msg-2', floor: 2, revisionId, narrativeContext },
        fact: { summary: A.fact }, temporalState: 'past', confidence: { state: 'confirmed', score: 1 },
        readerVisibility: { scope: 'mainline' }, continuity: { state: 'active' } }, chatKey);
    assert.ok(result.ok, result.issues.join(','));
    const fact = result.entry;
    assert.equal(canExposeNarrativeLedgerEntryToMainline(fact, 'reader'), true);
    assert.equal(canExposeNarrativeLedgerEntryToMainline(fact, 'boatman'), false);
    assert.equal(canExposeNarrativeLedgerEntryToMainline(fact, 'postman'), false);
    const ledger = { owner: { chatKey }, entries: [fact], revision: 1 };
    for (const line of [B, C]) {
        assert.equal(validateNarrativeLedgerEntry(fact, line.binding.file).ok, false);
        assert.equal(invalidateNarrativeLedgerEntries(ledger, { chatKey: line.binding.file, kind: 'source_deleted', floor: 2 }).issue, 'owner_chat_mismatch');
    }
    for (const event of [{kind: 'message_revised', recordId: 'msg-2'}, {kind: 'source_deleted', floor: 2},
        {kind: 'swipe_changed', revisionId}, {kind: 'manual', entryIds: [fact.entryId]}]) {
        const invalid = invalidateNarrativeLedgerEntries(ledger, { ...event, chatKey });
        assert.deepEqual(invalid.invalidatedEntryIds, [fact.entryId]);
        assert.equal(invalid.ledger.revision, 2);
        assert.equal(canExposeNarrativeLedgerEntryToMainline(invalid.ledger.entries[0], 'reader'), false);
        assert.deepEqual(invalid.ledger.entries[0].source, fact.source);
    }
});
