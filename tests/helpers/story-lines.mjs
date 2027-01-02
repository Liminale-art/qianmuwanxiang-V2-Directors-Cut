import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHost } from '../../yimu/host.mjs';
import { createYimuStore, chatStorageName } from '../../yimu/server-store.mjs';
import { fingerprintMessages } from '../../yimu/contract.mjs';
import { createCompanionActions } from '../../yimu/companion-runtime.mjs';
import { createYimuCompanionBridge } from '../../qianmu-yimu-companion.js';
import { applyLedgerDelta, ledgerAnchor } from '../../features/director/qianmu-director-ledger.js';
import { seedLegacyDefaults } from './yimu-legacy-defaults.mjs';

// A and B use the same card. B and C have the same filename and ST marker.
// Their last lines also match. None of those coincidences grants access.
export async function storyLines(t) {
    const base = await fs.realpath(os.tmpdir()), root = await fs.mkdtemp(path.join(base, 'qianmu-lines-'));
    t.after(async () => {
        const real = await fs.realpath(root);
        assert.equal(path.dirname(real), base);
        assert.match(path.basename(real), /^qianmu-lines-/);
        await fs.rm(real, { recursive: true });
    });
    const account = path.join(root, 'local'), chats = path.join(account, 'chats');
    const request = { user: { profile: { handle: 'local' }, directories: { root: account, chats } } };
    const trace = { opens: [], reads: [], writes: [], requests: [], prompts: [] };
    const fetcher = async url => { trace.requests.push(url); throw Error('Unexpected network access'); };
    const store = createYimuStore({ hostCwd: root, fetcher, io: { ...fs, open(file, ...args) {
        trace.opens.push(file);
        return fs.open(file, ...args);
    } } });
    await fs.mkdir(chats, { recursive: true });
    await seedLegacyDefaults(account);
    const read = binding => store.read(request, binding);
    let sequence = 0;
    const change = (line, op) => store.change(request, line.binding, { id: 'op_' + ++sequence, at: 5, ...op });
    function line(avatar, file, fact) {
        const binding = { avatar, file, integrity: 'cloned_header' };
        const source = path.join(chats, avatar.slice(0, -4), file + '.jsonl');
        const memory = path.join(account, '.yimu', chatStorageName(binding));
        const messages = Array.from({ length: 9 }, (_, i) => ({
            name: '林岚', is_user: false, is_system: false, mes: i === 1 ? fact : '第' + (i + 1) + '层。', send_date: 'day-' + i,
        }));
        return { binding, source, memory, messages, fact, metadata: { integrity: binding.integrity } };
    }
    const A = line('Lin.png', '上游', '北堤闸门已经关闭。');
    const B = line('Lin.png', '渡口', '渡船今晚停在南岸。');
    const C = line('Other.png', '渡口', '邮局明日照常开门。');
    A.privateThought = '我一直害怕有人认出我。';
    A.proposal = '打算烧掉名单';
    A.metadata.story_director_liminale = { ledger: applyLedgerDelta(null, [
        { owner: ['林岚'], title: A.proposal, state: '待浮现', step: '藏起了火柴。', ways: ['她按住衣袋。'] },
    ], { characterNames: ['林岚'], anchor: ledgerAnchor(A.messages.slice(0, 8)) }).ledger };
    // The topology is a scenario, not a permission. Nothing is registered globally.
    const links = [[A, B], [B, C]];
    async function save(line, messages = line.messages, header = line.metadata) {
        await fs.writeFile(line.source, [{ chat_metadata: header }, ...messages].map(row => JSON.stringify(row)).join('\n') + '\n');
    }
    for (const item of [A, B, C]) {
        await fs.mkdir(path.dirname(item.source), { recursive: true });
        await save(item);
        await change(item, { type: 'enable', expectedRevision: 0, enabled: true, range: { start: 1, end: 9, total: 9 } });
        const hashes = await fingerprintMessages(item.messages);
        await change(item, { type: 'append', expectedEpoch: 1, entry: { id: 'first', kind: 'summary',
            text: item.fact, source: { start: 1, end: 3, hashes: hashes.slice(0, 3) } } });
        await change(item, { type: 'letterPin', pin: true });
    }
    await change(A, { type: 'memEdit', who: '林岚', text: A.privateThought, floor: 2 });
    let context, active;
    const host = createHost({ getContext: () => context, fetcher });
    const state = {};
    const bridge = createYimuCompanionBridge({ getState: () => ({ story: active, available: true }) });
    const api = { read(binding) { trace.reads.push(binding); return read(binding); } };
    const reader = createCompanionActions({ state, host, api, lifecycle: () => ({}), bridge: () => bridge.api,
        change: (...args) => trace.writes.push(args) });
    reader.connect();
    t.after(() => reader.destroy());
    function switchHost(item) {
        active = item.binding;
        context = {
            characterId: 0, characters: [{ name: '林岚', avatar: active.avatar, chat: active.file }],
            chatId: active.file, chat: item.messages, chatMetadata: item.metadata, name1: '访客',
            mainApi: 'openai', chatCompletionSettings: { openai_max_context: 8192, openai_max_tokens: 512 },
            setExtensionPrompt: (...args) => trace.prompts.push(args), generateRaw: fetcher,
        };
    }
    async function open(item) {
        switchHost(item);
        Object.assign(state, await read(active), { snapshot: await host.snapshot() });
        for (const calls of Object.values(trace)) calls.length = 0;
    }
    return { A, B, C, links, state, api, trace, bridge, open, switchHost, context: () => context,
        read, save, change, store, request };
}
