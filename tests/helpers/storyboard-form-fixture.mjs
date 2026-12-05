// Real form renderers with isolated state; no ST globals, credentials, generation or persistence.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as storyboard from '../../features/storyboard/qianmu-storyboard.js';
import * as comfyView from '../../qianmu-comfy-workbench.js';
import * as compositionView from '../../features/composition/qianmu-composition-schemes-view.js';
import * as compositionSchemes from '../../features/composition/qianmu-composition-schemes.js';
import { normalizeOpenAIImageCompatibility, serializeOpenAICompatibleHeaders } from '../../features/model/qianmu-openai-image-compat.js';

const source = await readFile(new URL('../../index.js', import.meta.url), 'utf8');
const preparationGuardSource=(await readFile(new URL('../../features/storyboard/qianmu-storyboard-preparation-guard.js',import.meta.url),'utf8')).replace(/^export /gm,'');
const ensembleRouteSource=(await readFile(new URL('../../features/ensemble/qianmu-ensemble-route-view.js',import.meta.url),'utf8')).replace(/^export /gm,'');
export function storyboardFunctionSource(name) {
  const match = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source);
  if (!match) throw new Error(`Missing renderer: ${name}`);
  const tail = source.slice(match.index), next = tail.slice(1).search(/^(?:async )?function /m);
  const body=next < 0 ? tail : tail.slice(0, next + 1);
  return name==='storyboardCreatePreparationGuard'?preparationGuardSource+'\n'+body:name==='renderStoryboardRouting'?ensembleRouteSource+'\n'+body:body;
}

export function createStoryboardFormFixture({ family = 'novel', enabled = true, workflow = '', connection = {} } = {}) {
  const state = storyboard.createStoryboardDefaults();
  state.source = family; state.enabled = enabled;
  Object.assign(state.connections[family].draft, connection);
  if (family === 'comfy') state.profiles.comfy.comfyWorkflow = typeof workflow === 'string' ? workflow : JSON.stringify(workflow);
  for (const key of ['model', 'context', 'params', 'prompt', 'composition']) state.collapsedCards[key] = false;
  const globals = {
    ...storyboard,...compositionView,...compositionSchemes, normalizeOpenAIImageCompatibility, serializeOpenAICompatibleHeaders,
    settings: { apiProfiles: [] }, clone: structuredClone, uid: (() => { let id = 0; return () => `fixture-${++id}`; })(),
    htmlEscape: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    storyboardState: () => state, storyboardConnectionStatus: new Map(), storyboardDraftApiKeys: new Map(),
    storyboardComfyViewRuntime: comfyView, storyboardComfyViewError: '',
    storyboardSelectedArtistPreset: () => null, storyboardGalleryRecords: () => [], storyboardSafeUrl: () => '',
    STORYBOARD_NAI_QUALITY_DEFAULTS: {}, STORYBOARD_NAI_NEGATIVE_DEFAULTS: {}, STORYBOARD_GENERIC_PROMPT_DEFAULTS: { positive: '', negative: '' },
    storyboardCompilerTagRules: () => [{ name: 'think', action: 'remove' }, { name: 'thinking', action: 'remove' }],
    // Omit unrelated external data panels; form markup and all control styles remain production code.
    renderStoryboardProductionSources: () => '', renderStoryboardWorldbookCard: () => '', renderStoryboardQueue: () => '',
  };
  const context = vm.createContext(globals);
  const names = ['storyboardConnectionState', 'storyboardProviderProfile', 'renderStoryboardModelPicker', 'storyboardCompilerProfileOptions',
    'storyboardParseWorkflow', 'storyboardComfyOutputOptions', 'renderStoryboardModelCard', 'renderStoryboardComfyTransport', 'renderStoryboardAutomationCard', 'renderStoryboardContextCard', 'renderStoryboardCompilerContextPanel',
    'storyboardPromptDefaultsKey', 'storyboardProviderPromptDefaults', 'storyboardPromptLayerForArtist', 'storyboardParameterPresets',
    'renderStoryboardParameterPresets', 'renderStoryboardParameterVibes', 'renderStoryboardCompositionCard', 'renderStoryboardOpenAICompatibility',
    'renderStoryboardConnectionCompatibility', 'renderStoryboardImageOutputFields', 'renderStoryboardGenerationCard', 'renderStoryboardVariantControls', 'renderStoryboardCaptureSettings', 'renderStoryboardEngineModes', 'renderStoryboardComfyCreate', 'renderStoryboardModelCreate', 'renderStoryboardCreate', 'renderStoryboardNav'];
  vm.runInContext(names.map(storyboardFunctionSource).join('\n'), context);
  return { state, context, content: context.renderStoryboardCreate(state), nav: context.renderStoryboardNav(state) };
}
