import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

test('governed UI boundaries use the real ESM parser/linker without executing application code', async () => {
  const {stdout} = await promisify(execFile)(process.execPath,['--experimental-vm-modules',fileURLToPath(new URL('../scripts/check-focus-boundaries.mjs',import.meta.url))],{timeout:15000});
  const report=JSON.parse(stdout);
  assert.equal(report.modules,21);
  assert.equal('qianmu-reader-book-cleanup.js' in report.dependencies,false);
  assert.deepEqual(report.dependencies['features/reader/qianmu-reader-identity-view.js'],[]);
  assert.deepEqual(report.dependencies['features/reader/qianmu-reader-center-view.js'],['./qianmu-reader-link-sync.js','./qianmu-reader-recall-budget.js']);
  assert.deepEqual(report.dependencies['features/reader/qianmu-reader-panel-view.js'],[]);
  assert.deepEqual(report.dependencies['features/reader/qianmu-reader-library-view.js'],[]);
  assert.equal(report.linked,true);
  assert.equal(report.executed,false);
  assert.equal(report.negativeFixtures,13);
  assert.equal(report.nonExecutionFixture,true);
});
