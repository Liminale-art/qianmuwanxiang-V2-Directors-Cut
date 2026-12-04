import test from 'node:test';
import assert from 'node:assert/strict';
import {currentRuntimeUrl,importCurrentRuntime,productionImports} from './helpers/current-runtime.mjs';

const root = new URL('../', import.meta.url);
for (const module of [
    'features/ensemble/qianmu-ensemble-handoff.js', 'features/ensemble/qianmu-ensemble-history.js',
    'features/storyboard/qianmu-storyboard-stream-source.js', 'features/storyboard/qianmu-storyboard-stream-coverage.js',
    'features/storyboard/qianmu-storyboard-continuation-proof.js', 'features/storyboard/qianmu-storyboard-floor-take.js',
]) test(`private runtime ${module} has one address shared by actual consumers and fixtures`, async () => {
    const expected = currentRuntimeUrl(module).href, target = new URL(module, root).href;
    const imports = productionImports().filter(({url}) => url.href.split('?')[0] === target);
    for (const {file,url} of imports) assert.equal(url.href,expected,`${file} splits ${module}'s private state`);
    assert.ok(imports.length,`${module} must still have real production consumers`);
    assert.strictEqual(await import(expected),await importCurrentRuntime(module));
});
