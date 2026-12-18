import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { hashText } from '../qianmu-storyboard-utils.js';
import { CREATIVE_IDENTITY, CREATIVE_SYSTEM_PROMPT, CREATIVE_BLUEPRINT, creativeSectionGuidance } from '../features/creative/qianmu-creative-prompts.js';
import { createCreativeSchema, validateCreativePlan, pruneInvalidCreativeItems, projectCreativeContinuity } from '../features/creative/qianmu-creative-contract.js';
import { upgradeCreativeDefaults, upgradeCreativeBlueprint, selectCreativeOptions, recentInterludeHint, mergeCreativeRepair } from '../features/creative/qianmu-creative-runtime.js';
import { directorSectionStatus } from '../features/director/qianmu-director-live.js';

const next = { systemPrompt: CREATIVE_SYSTEM_PROMPT, outputSchemaText: createCreativeSchema(), blueprint: CREATIVE_BLUEPRINT };
// 1.59.687 shipped defaults (before the ledger replaced three sections): older defaults are rebuilt from these.
const v687 = JSON.parse(fs.readFileSync(new URL('./fixtures/creative-defaults-v1.59.687.json', import.meta.url), 'utf8'));

test('exact shipped v463 relationship defaults migrate without overwriting DIY prose, backups or saved plans', () => {
  // Reconstruct only the replaced sentence and verify against hashes measured
  // from bc3eeb0f before editing; unlike a hash stub, this checks the actual text.
  const previous = {
    systemPrompt: v687.systemPrompt
      .replace(CREATIVE_IDENTITY, CREATIVE_IDENTITY.replaceAll('我', '你'))
      .replace('using only the specified forum, phone, fourth_wall or vignette form.', 'using only the specified forum, phone or fourth_wall form.')
      .replace('A fourth_wall card uses the diary form. Diary contains', 'A fourth_wall card uses exactly the selected diary or scene form. Diary contains')
      .replace('A vignette (人间小传) is one third-person short story about an already encountered person other than USER and CHAR; it does not inherit diary quotas.', 'Scene is third-person prose and does not inherit diary quotas.')
      .replace(
        'named participants each. Choose participants for the relationship and its narrative value; do not add people merely to vary group sizes.',
        'named participants each; use a mixed set with at least one two-person relation and one three-person relation, rather than producing three entries of the same shape.'),
    outputSchemaText: v687.outputSchemaText.replace('Selected for this run: forum, phone, fourth_wall or vignette', 'Selected for this run: forum, phone or fourth_wall').replace(
      'Every relation uses an array of 2–3 exact participant names, chosen for the relationship and its narrative value rather than a required mix of group sizes; at least two relations include neither USER nor CHAR.',
      'Every relation uses an array of 2–3 exact participant names; across the three minimum relations include both a two-person and a three-person relation, and at least two relations include neither USER nor CHAR.'),
  };
  assert.equal(hashText(previous.systemPrompt), '473373cb');
  assert.equal(hashText(previous.outputSchemaText), '8c9d7978');
  for (const marker of [undefined, '__legacy__', 'applied']) {
    const settings = { ...previous,
      appliedPromptDefaultHash: marker === 'applied' ? hashText(previous.systemPrompt) : marker,
      appliedSchemaDefaultHash: marker === 'applied' ? hashText(previous.outputSchemaText) : marker,
      systemPromptBackup: previous.systemPrompt, outputSchemaBackup: previous.outputSchemaText,
      templates: [{ id: 'my-template', content: '我的关系写作偏好' }],
      plan: { relation_undercurrents: [{ parties: ['甲', '乙'], tension: '原文保留' }] }, history: [{ text: '旧历史原文' }] };
    const before = structuredClone(settings);
    upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    for (const field of ['systemPromptBackup', 'outputSchemaBackup', 'templates', 'plan', 'history']) assert.deepEqual(settings[field], before[field]);
    const after = structuredClone(settings);
    upgradeCreativeDefaults(settings, next);
    assert.deepEqual(settings, after, 'initialization is idempotent');
    const edited = { ...before, systemPrompt: previous.systemPrompt + '\n我的补充。', outputSchemaText: previous.outputSchemaText + '\n我的格式。' };
    const privateText = structuredClone(edited);
    upgradeCreativeDefaults(edited, next);
    assert.equal(edited.systemPrompt, privateText.systemPrompt);
    assert.equal(edited.outputSchemaText, privateText.outputSchemaText);
    for (const field of ['systemPromptBackup', 'outputSchemaBackup', 'templates', 'plan', 'history']) assert.deepEqual(edited[field], privateText[field]);
  }
});

test('known defaults migrate, custom identity/schema/templates and backups survive repeated initialization', () => {
  const old = 'known installed default';
  const settings = { systemPrompt: old, appliedPromptDefaultHash: hashText(old), outputSchemaText: 'my schema',
    appliedSchemaDefaultHash: '__legacy__', systemPromptBackup: 'backup identity', outputSchemaBackup: 'backup schema',
    templates: [{ id: 'default-free-blueprint', content: 'my edited built-in' }, { id: 'mine', content: 'custom library' }] };
  upgradeCreativeDefaults(settings, next);
  assert.equal(settings.systemPrompt, next.systemPrompt);
  assert.equal(settings.outputSchemaText, 'my schema');
  assert.equal(settings.templates[0].content, 'my edited built-in');
  assert.equal(settings.templates[1].content, 'custom library');
  settings.systemPrompt = 'my new identity';
  upgradeCreativeDefaults(settings, next);
  assert.equal(settings.systemPrompt, 'my new identity');
  assert.equal(settings.systemPromptBackup, 'backup identity');
  assert.equal(settings.outputSchemaBackup, 'backup schema');
});
test('unknown older text is retained rather than guessing that it was a default', () => {
  const settings = { systemPrompt: 'unknown old prompt', outputSchemaText: 'unknown old schema' };
  upgradeCreativeDefaults(settings, next);
  assert.equal(settings.systemPrompt, 'unknown old prompt');
  assert.equal(settings.outputSchemaText, 'unknown old schema');
  const blank = {}; upgradeCreativeDefaults(blank, next);
  assert.equal(blank.systemPrompt, next.systemPrompt);
  assert.equal(blank.outputSchemaText, next.outputSchemaText);
});
test('exact v443 fingerprints upgrade markerless defaults without matching edited identity or schema', () => {
  // The fingerprints were measured from the shipped v443 strings. Stub only the
  // hash input here so this regression need not bundle another retired prompt.
  const fingerprints = { 'v443-system': '91ad6303', 'v443-schema': '1bc3cd38' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v443-system', outputSchemaText: 'v443-schema', appliedPromptDefaultHash: marker,
      appliedSchemaDefaultHash: marker, systemPromptBackup: 'user backup', outputSchemaBackup: 'format backup' };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.systemPromptBackup, 'user backup');
    assert.equal(settings.outputSchemaBackup, 'format backup');
    settings.systemPrompt = 'v443-system with a user edit';
    settings.outputSchemaText = 'v443-schema with a user edit';
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, 'v443-system with a user edit');
    assert.equal(settings.outputSchemaText, 'v443-schema with a user edit');
  }
});

test('exact v444 fingerprints upgrade prompt, schema and built-in blueprint without replacing edits', () => {
  const fingerprints = { 'v444-system': 'a4c1bafd', 'v444-schema': '241c5ebc', 'v444-blueprint': '1d95c305' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v444-system', outputSchemaText: 'v444-schema', appliedPromptDefaultHash: marker,
      appliedSchemaDefaultHash: marker, systemPromptBackup: 'old manual draft', outputSchemaBackup: 'old manual format',
      templates: [{ id: 'default-free-blueprint', content: 'v444-blueprint' }, { id: 'mine', content: 'v444-blueprint' }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint);
    assert.equal(settings.templates[1].content, 'v444-blueprint');
    assert.equal(settings.systemPromptBackup, 'old manual draft');
    assert.equal(settings.outputSchemaBackup, 'old manual format');
    const store = { blueprint: 'v444-blueprint', appliedBlueprintDefaultHash: marker };
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 445);
    assert.equal(store.blueprint, next.blueprint);
    const edited = { systemPrompt: 'v444-system with an edit', outputSchemaText: 'v444-schema with an edit',
      templates: [{ id: 'default-free-blueprint', content: 'v444-blueprint with an edit' },
        { id: 'default-free-blueprint', content: 'v444-blueprint', edited: true }] };
    const original = structuredClone(edited);
    sandbox.upgradeCreativeDefaults(edited, next);
    assert.equal(edited.systemPrompt, original.systemPrompt);
    assert.equal(edited.outputSchemaText, original.outputSchemaText);
    assert.deepEqual(edited.templates, original.templates);
    const customStore = { blueprint: 'v444-blueprint with an edit', appliedBlueprintDefaultHash: '1d95c305' };
    sandbox.upgradeCreativeBlueprint(customStore, next.blueprint, 445);
    assert.equal(customStore.blueprint, 'v444-blueprint with an edit');
  }
});
test('chat blueprint marker never authorizes replacing edited or unknown text', () => {
  for (const edited of [true, false]) {
    const store = { blueprint: 'user work', blueprintEdited: edited, blueprintRevision: 0 };
    upgradeCreativeBlueprint(store, next.blueprint, 2);
    assert.equal(store.blueprint, 'user work');
  }
  const store = { blueprint: 'known older blueprint', appliedBlueprintDefaultHash: hashText('known older blueprint') };
  upgradeCreativeBlueprint(store, next.blueprint, 2);
  assert.equal(store.blueprint, next.blueprint);
});
test('interlude and phone mode are frozen once per request without restricting side-page owners to source names', () => {
  let calls = 0;
  const input = { chat: [{ name: '用户别名', is_user: true }, { name: '陈警官', mes: '同事周青正在群聊里询问线索。' }],
    personaNames: ['本名'], characterName: '陈警官', sourceText: '手机 群聊', narrativeText: '周青正在群聊里询问线索。', random: () => { calls++; return 2.5 / 7; } };
  const options = selectCreativeOptions({}, input);
  assert.equal(calls, 1); assert.equal(options.interludeType, 'phone'); assert.equal(options.phoneViewType, 'chat'); assert.equal(options.phoneConversationKind, 'group'); assert.ok(Object.isFrozen(options));
  assert.ok(options.personaNames.includes('用户别名'));
  assert.equal(options.eligiblePhoneOwners, undefined);
  assert.equal(options.phoneSourceText, undefined);
  for (let repeat = 0; repeat < 2; repeat++) {
    assert.match(creativeSectionGuidance(options), /固定为 group（群聊）/);
    assert.match(createCreativeSchema(options), /"conversation_kind": "group"/);
  }
  assert.equal(calls, 1, 'rendering guidance and schema cannot resample the request');
  const forum = selectCreativeOptions({}, { ...input, narrativeText: '', sourceText: '旧时客栈，众人围炉看戏。' });
  assert.equal(forum.interludeType, 'forum'); assert.equal(forum.phoneViewType, null); assert.equal(forum.phoneConversationKind, null); assert.equal(calls, 1);
  const off = selectCreativeOptions({ interludeEnabled: false }, input);
  assert.equal(off.interludeType, null); assert.equal(off.phoneViewType, null); assert.equal(off.phoneConversationKind, null); assert.equal(calls, 1);
  const noSpeakerLabel = selectCreativeOptions({}, { chat: [], sourceText: '手机可用', narrativeText: '小余刚把发酵缸洗净。她的手机又响了。', random: () => 2.5 / 7 });
  assert.equal(noSpeakerLabel.interludeType, 'phone', 'prose-only supporting characters are not excluded by chat speaker labels');
  const noNarrative = selectCreativeOptions({}, { chat: [{ name: '陈警官' }], sourceText: '手机', random: () => .9 });
  assert.equal(noNarrative.interludeType, 'phone', 'era evidence permits an invented side-page owner without pretending a speaker label is source proof');
  for (const [draws, type, kind, count] of [[[1.5 / 5], 'phone', 'direct', 1], [[2.5 / 5], 'phone', 'group', 1], [[.1], 'forum', null, 1]]) {
    let selected = 0;
    const value = selectCreativeOptions({}, { sourceText: '手机', random: () => draws[selected++] });
    assert.equal(value.interludeType, type); assert.equal(value.phoneConversationKind, kind); assert.equal(selected, count);
  }
});

test('character scope accepts multiple confirmed CHARs, excludes USER, and respects an unavailable group scope', () => {
  const options = selectCreativeOptions({}, { characterName: '群聊显示名', characterNames: [' 陈警官 ', '林医生', '陈警官', '玩家'], personaNames: ['玩家'] });
  assert.deepEqual(options.characterNames, ['陈警官', '林医生']);
  assert.deepEqual(selectCreativeOptions({}, { characterName: '陈警官' }).characterNames, ['陈警官']);
  assert.deepEqual(selectCreativeOptions({}, { characterName: '群聊显示名', characterNames: [] }).characterNames, []);
  assert.deepEqual(selectCreativeOptions({}, { characterName: '玩家', personaNames: ['玩家'] }).characterNames, []);
});
test('repair adds only missing entries and clears resolved limitations without rewriting valid entries', () => {
  const first = { subject: '街坊', title: '已通过', description: '已有完整情境' };
  const plan = { quests: [first], limitations: [{ field: 'quests', missing: 4, reason: '材料未说明后续联系' }] };
  const additions = Array.from({ length: 6 }, (_, i) => ({ subject: '街坊', title: `补充${i}`, description: `独立情境${i}` }));
  mergeCreativeRepair(plan, { quests: additions, npc_updates: [{ name: '不在修复范围' }] }, [{ field: 'quests', missing: 4 }]);
  assert.equal(plan.quests.length, 5); assert.equal(plan.quests[0], first);
  assert.equal(plan.npc_updates, undefined); assert.deepEqual(plan.limitations, []);
});
test('range repair selects original valid entries; invalid selection cannot discard records', () => {
  const entries = Array.from({ length: 7 }, (_, i) => ({ name: `组织${i}`, agenda: `诉求${i}` }));
  const issue = { field: 'factions', excess: 1, max: 6, validIndices: entries.map((_, i) => i) };
  const plan = { factions: [...entries] };
  mergeCreativeRepair(plan, { keep_indices: { factions: [0, 1, 2, 3, 4, 4] } }, [issue]);
  assert.equal(plan.factions.length, 7);
  mergeCreativeRepair(plan, { keep_indices: { factions: [0, 1, 2, 3, 4, 6] } }, [issue]);
  assert.equal(plan.factions.length, 6); assert.equal(plan.factions.at(-1), entries[6]);
  assert.equal(entries.length, 7);
});
test('optional relation array and invalid cards can be repaired without touching good siblings', () => {
  const plan = { parallel_scene: { title: '另一幕', content: '已通过正文' }, interlude: null };
  const patch = { parallel_scene: { title: '禁止覆写', content: '不应替换' }, interlude: { type: 'theater', title: '戏台', content: '新片段' }, faction_relations: [] };
  mergeCreativeRepair(plan, patch, [{ field: 'interlude', missing: 1 }, { field: 'faction_relations', missing: 0 }]);
  assert.equal(plan.parallel_scene.title, '另一幕'); assert.equal(plan.interlude.title, '戏台'); assert.deepEqual(plan.faction_relations, []);
});

const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const between = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
test('real world merger keeps full records and never advances or closes events by round count', () => {
  let id = 0;
  const sandbox = { uid: prefix => `${prefix}${++id}`, sanitizeEventStage: value => value || '酝酿',
    FACTION_TRENDS: ['rising', 'stable', 'declining', 'turbulent'], FACTION_SCALES: ['城邦内', '区域性', '跨区域', '全局性'], FACTION_RELATION_KINDS: ['同盟'] };
  vm.createContext(sandbox);
  vm.runInContext(between('function resolveFactionKey(', 'function buildPlanDigest('), sandbox);
  const long = '完整的过往与选择。'.repeat(50);
  const store = { factions: [{ id: 'old', name: '旧组织', agenda: long, trend: 'declining', scale: '全局性' }], worldEvents: [{ id: 'case', title: '未结案', stage: '酝酿', status: 'active', essence: long }] };
  sandbox.mergeGeopolitics(store, { world_events: [{ id: 'case', title: '未结案', stage: '酝酿', touched: 'advance', essence: long }] });
  assert.equal(store.worldEvents[0].stage, '酝酿'); assert.equal(store.worldEvents[0].essence, long);
  for (let round = 0; round < 20; round++) sandbox.mergeGeopolitics(store, {});
  assert.equal(store.factions.length, 1); assert.equal(store.factions[0].agenda, long);
  assert.equal(store.worldEvents[0].status, 'active');
  store.worldEvents[0].status = 'closed';
  sandbox.mergeGeopolitics(store, { factions: [{ id: 'unknown', name: '旧组织', standing: '仍在变动' }], world_events: [{ id: 'unknown', title: '未结案', content: '明确保留的完整局势' }] });
  assert.equal(store.factions.length, 1); assert.equal(store.factions[0].trend, 'declining'); assert.equal(store.factions[0].scale, '全局性');
  assert.equal(store.worldEvents.length, 1); assert.equal(store.worldEvents[0].status, 'closed'); assert.equal(store.worldEvents[0].essence, '明确保留的完整局势');
});
test('real injection includes CHAR dynamics but not fun, parallel or old review comments', () => {
  const sandbox = { settings: { injectSections: {}, geopoliticsEnabled: false }, snip: value => String(value || ''), INJ_LEN: {}, buildGeopoliticsDigest: () => '' };
  vm.createContext(sandbox);
  vm.runInContext(between('function buildPlanDigest(', '// 当前真正注入的文本'), sandbox);
  const text = sandbox.buildPlanDigest({ character_dynamics: [{ title: '夜班', content: '秦铎正在与同事重新核查证言。' }],
    npc_updates: [{ title: '门房', content: '门房拒收了那封来路不明的信。' }], relation_undercurrents: [{ parties: '甲、乙', content: '甲保留着尚未说明的顾虑。' }],
    parallel_scene: { content: 'PARALLEL_SECRET' }, interlude: { content: 'PHONE_SECRET' }, director_comment: ['OLD_COMMENT'] });
  assert.match(text, /此间一人/); assert.match(text, /重新核查证言/);
  assert.doesNotMatch(text, /PARALLEL_SECRET|PHONE_SECRET|OLD_COMMENT|导演系统/);
  assert.match(text, /门房拒收/); assert.match(text, /尚未说明的顾虑/);
  assert.match(sandbox.buildPlanDigest({ character_dynamics: [{ title: '未言', hidden_agenda: '保留调查的时间' }] }), /保留调查的时间/);
});

test('relation display removes awareness decoration while preserving full tension and escaped aliases', () => {
  const sandbox = { directorSectionStatus, htmlEscape: value => String(value ?? '').replaceAll('<', '&lt;'), renderDirectorWorldEntryLink: () => '' };
  vm.createContext(sandbox);
  const notice = source.slice(source.indexOf('function renderDirectorSectionNotice('));
  vm.runInContext(notice.slice(0, notice.indexOf('\nfunction ', 1)), sandbox);
  const tail = source.slice(source.indexOf('function renderRelationUndercurrentsCard('));
  vm.runInContext(tail.slice(0, tail.indexOf('\nfunction ', 1)), sandbox);
  const content = '双方正在等待进一步的证据，暂未改变原有立场。'.repeat(12);
  const html = sandbox.renderRelationUndercurrentsCard({ relation_undercurrents: [{ parties: '<甲>、乙', content, tone: '关切与戒备并存', user_awareness: '只听说了最初的争执' }] });
  assert.ok(html.includes(content)); assert.doesNotMatch(html, /只听说了最初的争执/); assert.match(html, /&lt;甲>/);
  assert.match(html, /关切与戒备并存/);
});

test('exact v445 defaults migrate to v446 while edited defaults, templates and backups survive', () => {
  const fingerprints = { 'v445-system': '39271a80', 'v445-schema': '3826d107', 'v445-blueprint': '261d4a1a' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v445-system', outputSchemaText: 'v445-schema', appliedPromptDefaultHash: marker,
      appliedSchemaDefaultHash: marker, systemPromptBackup: 'manual backup', outputSchemaBackup: 'manual format',
      templates: [{ id: 'default-free-blueprint', content: 'v445-blueprint' }, { id: 'mine', content: 'v445-blueprint' }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt); assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint); assert.equal(settings.templates[1].content, 'v445-blueprint');
    assert.equal(settings.systemPromptBackup, 'manual backup'); assert.equal(settings.outputSchemaBackup, 'manual format');
    const store = { blueprint: 'v445-blueprint', appliedBlueprintDefaultHash: marker };
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 446); assert.equal(store.blueprint, next.blueprint);
    const custom = { systemPrompt: 'v445-system edited', outputSchemaText: 'v445-schema edited', templates: [{ id: 'default-free-blueprint', content: 'v445-blueprint edited' }] };
    sandbox.upgradeCreativeDefaults(custom, next);
    assert.equal(custom.systemPrompt, 'v445-system edited'); assert.equal(custom.outputSchemaText, 'v445-schema edited');
    assert.equal(custom.templates[0].content, 'v445-blueprint edited');
  }
});

test('nested direction repairs keep anchors and valid entries, selecting excess without rewrites', () => {
  const first = { horizon: 'near', title: '来信', content: '送信人按约敲门。' };
  const second = { horizon: 'far', title: '另一条路', content: '数周后另一个条件可能变化。' };
  const plan = { story_status: { title: '原标题', current_arc: '原主线', cycle: '仲夏', directions: [first] } };
  mergeCreativeRepair(plan, { story_status: { title: '不应覆写', directions: [second, { title: '多余', content: '不应加上' }] } }, [{ field: 'story_status', missing: 1 }]);
  assert.deepEqual(plan.story_status, { title: '原标题', current_arc: '原主线', cycle: '仲夏', directions: [first, second] });
  assert.equal(plan.story_status.directions[0], first);
  const third = { title: '第三', content: '三' }, fourth = { title: '第四', content: '四' };
  plan.story_status.directions.push(third, fourth);
  const issue = { field: 'story_status', excess: 1, max: 3, validIndices: [0, 1, 2, 3] };
  mergeCreativeRepair(plan, { keep_indices: { story_status: [0, 1, 1] } }, [issue]);
  assert.equal(plan.story_status.directions.length, 4);
  mergeCreativeRepair(plan, { keep_indices: { story_status: [0, 2, 3] } }, [issue]);
  assert.deepEqual(plan.story_status.directions, [first, third, fourth]);
  assert.equal(plan.story_status.title, '原标题');
});

test('duplicate horizons are repaired by adding the missing horizon without rewriting the valid prose', () => {
  const near = { horizon: 'near', title: '等船', content: '茶摊老板把钥匙留给了送信人。' };
  const sourcePlan = { story_status: { cycle: '傍晚', directions: [near, { horizon: 'near', title: '等信', content: '这一近线不能顶替远线。' }] } };
  const options = { interludeEnabled: false, parallelSceneEnabled: false };
  const { plan } = pruneInvalidCreativeItems(sourcePlan, options);
  const issues = validateCreativePlan(plan, options).filter(issue => issue.field === 'story_status');
  assert.equal(issues[0].missing, 1);
  const far = { horizon: 'far', title: '渡口易主', content: '租期届满后，旧日托付改变了渡口接班人的选择。' };
  mergeCreativeRepair(plan, { story_status: { directions: [far] } }, issues, options);
  assert.deepEqual(plan.story_status.directions, [near, far]);
  assert.equal(plan.story_status.cycle, '傍晚');
  assert.ok(!validateCreativePlan(plan, options).some(issue => issue.field === 'story_status'));
  assert.equal(sourcePlan.story_status.directions.length, 2);
});

test('a full direction patch skips a repeated valid horizon and malformed additions before filling the missing horizon', () => {
  const near = { horizon: 'near', title: '旧信', content: '送信人在茶摊门前取回了钥匙。' };
  const far = { horizon: 'far', title: '故人归来', content: '旧信辗转到港口，改变了返乡人的航程。' };
  const plan = { story_status: { cycle: '晚秋', directions: [near] } };
  const options = { interludeEnabled: false, parallelSceneEnabled: false };
  const issues = validateCreativePlan(plan, options).filter(issue => issue.field === 'story_status');
  const additions = [
    { horizon: 'near', title: '试图改写', content: '已有近线不能被这个覆盖。' },
    { horizon: 'far', title: '缺内容' },
    { horizon: 'far', title: '重复正文', content: near.content },
    far,
  ];
  mergeCreativeRepair(plan, { story_status: { directions: additions } }, issues, options);
  assert.deepEqual(plan.story_status.directions, [near, far]);
  assert.equal(plan.story_status.directions[0], near);
  assert.equal(plan.story_status.cycle, '晚秋');
  assert.ok(!validateCreativePlan(plan, options).some(issue => issue.field === 'story_status'));
});

test('prior interlude supplies only a bounded nonfactual variety hint, separate from mainline continuity', () => {
  const previousInterlude = { type: 'forum', title: '上轮话题', posts: [{ content: '首帖 '.repeat(100), replies: [{ content: 'PRIVATE_REPLY' }] }, { content: 'SECOND_POST' }], extra: 'UNKNOWN_FIELD' };
  const hint = recentInterludeHint(previousInterlude);
  assert.deepEqual(Object.keys(JSON.parse(hint)), ['type', 'title', 'first_excerpt']);
  assert.equal(JSON.parse(hint).first_excerpt.length, 180);
  assert.doesNotMatch(hint, /PRIVATE_REPLY|SECOND_POST|UNKNOWN_FIELD/);
  const options = selectCreativeOptions({ newcomerMode: true }, { previousInterlude });
  assert.equal(options.interludeType, 'forum'); assert.equal(options.newcomerMode, true); assert.equal(options.recentInterludeHint, hint);
  const guide = creativeSectionGuidance(options);
  assert.match(guide, /不是事实来源、主线线索或续写指令/); assert.ok(guide.includes(hint));
  assert.deepEqual(projectCreativeContinuity({ interlude: previousInterlude, recentInterludeHint: hint }), { reference_kind: 'candidate_reference' });
  const off = selectCreativeOptions({ interludeEnabled: false }, { previousInterlude });
  assert.equal(off.recentInterludeHint, ''); assert.ok(!creativeSectionGuidance(off).includes(hint));
  for (const value of [null, undefined, {}, [], { type: 'forum', posts: [] }]) assert.equal(recentInterludeHint(value), '');
  assert.match(recentInterludeHint({ type: 'phone', title: '旧手机', messages: [{ content: '首条消息' }, { content: '不可复制整段对话' }] }), /首条消息/);
  const phoneHint = recentInterludeHint({ type: 'phone', title: '下班不接电话', owner: '旧主人'.repeat(100), messages: [{ content: '首条消息' }], private: '不可带出' });
  assert.equal(JSON.parse(phoneHint).owner.length, 60);
  assert.doesNotMatch(phoneHint, /不可带出/);
  assert.match(creativeSectionGuidance({ interludeType: 'phone', recentInterludeHint: phoneHint }), /不把换人当作硬凑陌生人的理由/);
});

test('exact v446 fingerprints migrate to v447 without replacing edited defaults, templates or backups', () => {
  const fingerprints = { 'v446-system': 'bba2effb', 'v446-schema': '51ab8d18', 'v446-blueprint': '1d8cdeb6' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v446-system', outputSchemaText: 'v446-schema', appliedPromptDefaultHash: marker,
      appliedSchemaDefaultHash: marker, systemPromptBackup: 'manual draft', outputSchemaBackup: 'manual format',
      templates: [{ id: 'default-free-blueprint', content: 'v446-blueprint' }, { id: 'mine', content: 'v446-blueprint' }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint);
    assert.equal(settings.templates[1].content, 'v446-blueprint');
    assert.equal(settings.systemPromptBackup, 'manual draft');
    assert.equal(settings.outputSchemaBackup, 'manual format');
    const store = { blueprint: 'v446-blueprint', appliedBlueprintDefaultHash: marker };
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 447);
    assert.equal(store.blueprint, next.blueprint);
    const edited = { systemPrompt: 'v446-system edited', outputSchemaText: 'v446-schema edited',
      templates: [{ id: 'default-free-blueprint', content: 'v446-blueprint edited' }, { id: 'default-free-blueprint', content: 'v446-blueprint', edited: true }] };
    const original = structuredClone(edited);
    sandbox.upgradeCreativeDefaults(edited, next);
    assert.equal(edited.systemPrompt, original.systemPrompt); assert.equal(edited.outputSchemaText, original.outputSchemaText);
    assert.deepEqual(edited.templates, original.templates);
    const customStore = { blueprint: 'v446-blueprint edited', appliedBlueprintDefaultHash: '1d8cdeb6' };
    sandbox.upgradeCreativeBlueprint(customStore, next.blueprint, 447);
    assert.equal(customStore.blueprint, 'v446-blueprint edited');
  }
});

test('exact v449 markerless defaults upgrade once while edits, user templates and backups remain intact', () => {
  const fingerprints = { 'v449-system': 'b7f8c92b', 'v449-schema': '5e96c8fa', 'v449-blueprint': '352d7c3f' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = {
      systemPrompt: 'v449-system', outputSchemaText: 'v449-schema',
      ...(marker === undefined ? {} : { appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker }),
      systemPromptBackup: 'v449-system', outputSchemaBackup: 'manual schema backup',
      templates: [
        { id: 'default-free-blueprint', content: 'v449-blueprint' },
        { id: 'mine', content: 'v449-blueprint' },
        { id: 'default-free-blueprint', content: 'v449-blueprint', edited: true },
        { id: 'default-free-blueprint', content: 'v449-blueprint。' },
      ],
    };
    const preservedTemplates = structuredClone(settings.templates.slice(1));
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.appliedPromptDefaultHash, hashText(next.systemPrompt));
    assert.equal(settings.appliedSchemaDefaultHash, hashText(next.outputSchemaText));
    assert.equal(settings.templates[0].content, next.blueprint);
    assert.deepEqual(settings.templates.slice(1), preservedTemplates, 'content equality does not authorize upgrading user-owned or edited templates');
    assert.equal(settings.systemPromptBackup, 'v449-system', 'even an exact old-default backup is never upgraded');
    assert.equal(settings.outputSchemaBackup, 'manual schema backup');
    const afterDefaults = structuredClone(settings);
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.deepEqual(settings, afterDefaults, 'repeated initialization is idempotent');

    const store = { blueprint: 'v449-blueprint', blueprintBackup: 'manual chat draft',
      ...(marker === undefined ? {} : { appliedBlueprintDefaultHash: marker }) };
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 450);
    assert.equal(store.blueprint, next.blueprint);
    assert.equal(store.appliedBlueprintDefaultHash, hashText(next.blueprint));
    assert.equal(store.blueprintRevision, 450);
    assert.equal(store.blueprintBackup, 'manual chat draft');
    const afterStore = structuredClone(store);
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 450);
    assert.deepEqual(store, afterStore);

    const edited = { systemPrompt: 'v449-system。', outputSchemaText: 'v449-schema。',
      ...(marker === undefined ? {} : { appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker }),
      systemPromptBackup: 'manual prompt backup', outputSchemaBackup: 'v449-schema',
      templates: [{ id: 'default-free-blueprint', content: 'v449-blueprint。' }, { id: 'mine', content: 'v449-blueprint' }] };
    const editedText = structuredClone(edited);
    for (let pass = 0; pass < 2; pass++) {
      sandbox.upgradeCreativeDefaults(edited, next);
      assert.equal(edited.systemPrompt, editedText.systemPrompt);
      assert.equal(edited.outputSchemaText, editedText.outputSchemaText);
      assert.equal(edited.systemPromptHash, ''); assert.equal(edited.outputSchemaHash, '');
      assert.deepEqual(edited.templates, editedText.templates);
      assert.equal(edited.systemPromptBackup, editedText.systemPromptBackup);
      assert.equal(edited.outputSchemaBackup, editedText.outputSchemaBackup);
    }
    for (const customStore of [
      { blueprint: 'v449-blueprint。', ...(marker === undefined ? {} : { appliedBlueprintDefaultHash: marker }) },
      { blueprint: 'v449-blueprint。', appliedBlueprintDefaultHash: fingerprints['v449-blueprint'] },
      { blueprint: 'v449-blueprint', blueprintEdited: true },
    ]) {
      const originalText = customStore.blueprint;
      sandbox.upgradeCreativeBlueprint(customStore, next.blueprint, 450);
      sandbox.upgradeCreativeBlueprint(customStore, next.blueprint, 450);
      assert.equal(customStore.blueprint, originalText, 'one-character changes and explicit edit flags survive stale or absent markers');
    }
  }
});

test('exact v451 causal defaults and CHAR-emotion schema upgrade without overwriting author changes', () => {
  // Measured from shipped 7cfd314e; no retired prompt needs to ship in the package.
  const fingerprints = { 'v451-system': 'e2441079', 'v451-schema': 'd3522824', 'v451-blueprint': '321cc304' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v451-system', outputSchemaText: 'v451-schema',
      appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      systemPromptBackup: 'v451-system', outputSchemaBackup: 'v451-schema',
      templates: [{ id: 'default-free-blueprint', content: 'v451-blueprint' }, { id: 'mine', content: 'v451-blueprint' }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint);
    assert.equal(settings.templates[1].content, 'v451-blueprint');
    assert.equal(settings.systemPromptBackup, 'v451-system');
    assert.equal(settings.outputSchemaBackup, 'v451-schema');
    const store = { blueprint: 'v451-blueprint', appliedBlueprintDefaultHash: marker, blueprintBackup: 'kept' };
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 452);
    assert.equal(store.blueprint, next.blueprint); assert.equal(store.blueprintBackup, 'kept');
    for (const edited of [false, true]) {
      const author = { systemPrompt: 'v451-system。', outputSchemaText: 'v451-schema。',
        templates: [{ id: 'default-free-blueprint', content: 'v451-blueprint。', edited }] };
      const before = structuredClone(author);
      sandbox.upgradeCreativeDefaults(author, next);
      assert.equal(author.systemPrompt, before.systemPrompt); assert.equal(author.outputSchemaText, before.outputSchemaText);
      assert.deepEqual(author.templates, before.templates);
      const custom = { blueprint: 'v451-blueprint。', blueprintEdited: edited, appliedBlueprintDefaultHash: fingerprints['v451-blueprint'] };
      sandbox.upgradeCreativeBlueprint(custom, next.blueprint, 452);
      assert.equal(custom.blueprint, 'v451-blueprint。');
    }
  }
});

test('exact v452 defaults migrate for concise NPC labels while edits and saved backups survive', () => {
  // Measured from shipped 6218463e before changing the default schema.
  const fingerprints = { 'v452-system': 'c3b76978', 'v452-schema': '2013edaf', 'v452-blueprint': '87904bd2' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v452-system', outputSchemaText: 'v452-schema',
      appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      systemPromptBackup: 'v452-system', outputSchemaBackup: 'v452-schema',
      templates: [{ id: 'default-free-blueprint', content: 'v452-blueprint' }, { id: 'mine', content: 'v452-blueprint' }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt);
    assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint);
    assert.equal(settings.templates[1].content, 'v452-blueprint');
    assert.equal(settings.systemPromptBackup, 'v452-system');
    assert.equal(settings.outputSchemaBackup, 'v452-schema');
    const after = structuredClone(settings);
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.deepEqual(settings, after);
    const author = { systemPrompt: 'v452-system。', outputSchemaText: 'v452-schema。',
      appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      templates: [{ id: 'default-free-blueprint', content: 'v452-blueprint。' }] };
    const original = structuredClone(author);
    sandbox.upgradeCreativeDefaults(author, next);
    assert.equal(author.systemPrompt, original.systemPrompt);
    assert.equal(author.outputSchemaText, original.outputSchemaText);
    assert.deepEqual(author.templates, original.templates);
  }
});

test('exact v453 defaults migrate without replacing edited templates, saved cards or backups', () => {
  // Fingerprints measured from the shipped 33122e8a defaults before this change.
  const fingerprints = { 'v453-system': 'c3b76978', 'v453-schema': '2776c64f', 'v453-blueprint': '87904bd2' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v453-system', outputSchemaText: 'v453-schema',
      appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      systemPromptBackup: 'v453-system', outputSchemaBackup: 'v453-schema',
      templates: [{ id: 'default-free-blueprint', content: 'v453-blueprint' }, { id: 'mine', content: 'v453-blueprint' }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt); assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint); assert.equal(settings.templates[1].content, 'v453-blueprint');
    assert.equal(settings.systemPromptBackup, 'v453-system'); assert.equal(settings.outputSchemaBackup, 'v453-schema');
    const after = structuredClone(settings); sandbox.upgradeCreativeDefaults(settings, next); assert.deepEqual(settings, after);
    const saved = { blueprint: 'v453-blueprint', blueprintBackup: 'v453-blueprint', plan: { interlude: { owner: '旧角色', conversation_kind: 'group', messages: ['原文保留'] } }, history: [{ owner: '历史原文' }] };
    const oldData = structuredClone(saved);
    sandbox.upgradeCreativeBlueprint(saved, next.blueprint, 454);
    assert.equal(saved.blueprint, next.blueprint); assert.equal(saved.blueprintBackup, oldData.blueprintBackup);
    assert.deepEqual(saved.plan, oldData.plan); assert.deepEqual(saved.history, oldData.history);
    const edited = { systemPrompt: 'v453-system。', outputSchemaText: 'v453-schema。', appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      templates: [{ id: 'default-free-blueprint', content: 'v453-blueprint。' }, { id: 'default-free-blueprint', content: 'v453-blueprint', edited: true }] };
    const before = structuredClone(edited); sandbox.upgradeCreativeDefaults(edited, next);
    assert.equal(edited.systemPrompt, before.systemPrompt); assert.equal(edited.outputSchemaText, before.outputSchemaText); assert.deepEqual(edited.templates, before.templates);
  }
});

test('exact v454 defaults migrate for narrative pacing while DIY, backups and saved content remain intact', () => {
  // Measured from bc64c50b, independently of whether that release reached a remote.
  const fingerprints = { 'v454-system': 'dd2092c1', 'v454-schema': 'f57a17f7', 'v454-blueprint': '40c652ba' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v454-system', outputSchemaText: 'v454-schema',
      appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      systemPromptBackup: 'v454-system', outputSchemaBackup: 'manual schema',
      templates: [{ id: 'default-free-blueprint', content: 'v454-blueprint' }, { id: 'mine', content: 'v454-blueprint' },
        { id: 'default-free-blueprint', content: 'v454-blueprint', edited: true }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt); assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint); assert.equal(settings.templates[1].content, 'v454-blueprint');
    assert.equal(settings.templates[2].content, 'v454-blueprint'); assert.equal(settings.systemPromptBackup, 'v454-system');
    assert.equal(settings.outputSchemaBackup, 'manual schema');
    const after = structuredClone(settings); sandbox.upgradeCreativeDefaults(settings, next); assert.deepEqual(settings, after);
    const store = { blueprint: 'v454-blueprint', appliedBlueprintDefaultHash: marker, blueprintBackup: 'v454-blueprint',
      plan: { story_status: { directions: [{ horizon: 'far', content: '旧候选原文。' }] } }, history: [{ text: '旧历史原文。' }] };
    const original = structuredClone(store);
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 455);
    assert.equal(store.blueprint, next.blueprint); assert.equal(store.blueprintBackup, original.blueprintBackup);
    assert.deepEqual(store.plan, original.plan); assert.deepEqual(store.history, original.history);
    const edited = { systemPrompt: 'v454-system。', outputSchemaText: 'v454-schema。', appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      templates: [{ id: 'default-free-blueprint', content: 'v454-blueprint。' }] };
    const before = structuredClone(edited);
    sandbox.upgradeCreativeDefaults(edited, next); sandbox.upgradeCreativeDefaults(edited, next);
    assert.equal(edited.systemPrompt, before.systemPrompt); assert.equal(edited.outputSchemaText, before.outputSchemaText);
    assert.deepEqual(edited.templates, before.templates);
    const manualStore = { blueprint: 'v454-blueprint。', appliedBlueprintDefaultHash: fingerprints['v454-blueprint'] };
    sandbox.upgradeCreativeBlueprint(manualStore, next.blueprint, 455); assert.equal(manualStore.blueprint, 'v454-blueprint。');
  }
});

test('exact v455 observation and pacing defaults migrate without rewriting private prompts or saved worlds', () => {
  // Measured from shipped c7110d38. Its schema was unchanged from v454.
  const fingerprints = { 'v455-system': '355e4aed', 'v455-schema': 'f57a17f7', 'v455-blueprint': '370762df' };
  const sandbox = { hashText: value => fingerprints[value] || hashText(value) };
  vm.createContext(sandbox);
  const runtime = fs.readFileSync(new URL('../features/creative/qianmu-creative-runtime.js', import.meta.url), 'utf8');
  vm.runInContext(runtime.replace(/^import .+;\r?$/gm, '').replace(/^export /gm, ''), sandbox);
  for (const marker of [undefined, '__legacy__']) {
    const settings = { systemPrompt: 'v455-system', outputSchemaText: 'v455-schema',
      appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
      systemPromptBackup: 'v455-system', outputSchemaBackup: 'v455-schema',
      templates: [{ id: 'default-free-blueprint', content: 'v455-blueprint' }, { id: 'mine', content: 'v455-blueprint' },
        { id: 'default-free-blueprint', content: 'v455-blueprint', edited: true }] };
    sandbox.upgradeCreativeDefaults(settings, next);
    assert.equal(settings.systemPrompt, next.systemPrompt); assert.equal(settings.outputSchemaText, next.outputSchemaText);
    assert.equal(settings.templates[0].content, next.blueprint); assert.equal(settings.templates[1].content, 'v455-blueprint');
    assert.equal(settings.templates[2].content, 'v455-blueprint'); assert.equal(settings.systemPromptBackup, 'v455-system');
    assert.equal(settings.outputSchemaBackup, 'v455-schema');
    const after = structuredClone(settings); sandbox.upgradeCreativeDefaults(settings, next); assert.deepEqual(settings, after);
    const store = { blueprint: 'v455-blueprint', appliedBlueprintDefaultHash: marker, blueprintBackup: 'v455-blueprint',
      plan: { interlude: { type: 'phone', view_type: 'moments', owner: '旧旁页人物' } },
      history: [{ chain_reactions: [{ spark: '旧起因', chain: '旧链原文' }] }], factions: [{ id: 'old', name: '旧组织' }], worldEvents: [{ title: '旧世界变化' }] };
    const beforeStore = structuredClone(store);
    sandbox.upgradeCreativeBlueprint(store, next.blueprint, 456);
    assert.equal(store.blueprint, next.blueprint);
    for (const field of ['blueprintBackup', 'plan', 'history', 'factions', 'worldEvents']) assert.deepEqual(store[field], beforeStore[field]);
    for (const edited of [false, true]) {
      const custom = { systemPrompt: 'v455-system。', outputSchemaText: 'v455-schema。', appliedPromptDefaultHash: marker, appliedSchemaDefaultHash: marker,
        templates: [{ id: 'default-free-blueprint', content: 'v455-blueprint。', edited }] };
      const before = structuredClone(custom); sandbox.upgradeCreativeDefaults(custom, next);
      assert.equal(custom.systemPrompt, before.systemPrompt); assert.equal(custom.outputSchemaText, before.outputSchemaText);
      assert.deepEqual(custom.templates, before.templates);
      const manualStore = { blueprint: 'v455-blueprint。', blueprintEdited: edited, appliedBlueprintDefaultHash: fingerprints['v455-blueprint'] };
      sandbox.upgradeCreativeBlueprint(manualStore, next.blueprint, 456); assert.equal(manualStore.blueprint, 'v455-blueprint。');
    }
  }
});
