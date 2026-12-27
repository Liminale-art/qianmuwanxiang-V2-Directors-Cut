// Development only. One local status block, independent of plans, tests and deployment.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const PLAN = '千幕V2进度清单.md';
export const HANDOFF_DOCUMENTS = [PLAN, '千幕V2交接文档.md', '千幕V2实测流程.md', '千幕V2开发总纲.md', '千幕V2开发机制.md', '千幕V2实测清单.md'];
const START = '<!-- qianmu:status -->', END = '<!-- /qianmu:status -->';
const sha = /^[a-f0-9]{40}$/, version = /^\d+\.\d+\.\d+$/;
const fail = code => { throw Object.assign(Error('Project handoff check failed: ' + code), { code }); };
function privateFile(file) {
  return /^(千幕V2.*\.(md|txt)|AGENTS\.md|DESIGN\.md|忆幕.*\.(md|json)|竞品.*\.json)$/i.test(file.replaceAll('\\','/').replace(/^\.\//,''));
}

export function checkVersions({manifest, pkg, entry, front, service, contract}) {
  const q = manifest.version, f = front.version, s = service.version;
  if (!version.test(q) || q !== pkg.version || q !== entry.match(/const VERSION = '([\d.]+)'/)?.[1]) fail('runtime_version_mismatch');
  if (!version.test(f) || !version.test(s) || f !== contract.match(/const FRONTEND_VERSION = '([\d.]+)'/)?.[1] ||
      s !== contract.match(/const SERVICE_VERSION = '([\d.]+)'/)?.[1] ||
      [front.js, ...(front.css ? [front.css] : [])].some(src => !src?.endsWith('?v=' + f))) fail('yimu_version_mismatch');
  return { q, f, s };
}

function block(plan) {
  if (plan.split(START).length !== 2 || plan.split(END).length !== 2 || plan.indexOf(START) >= plan.indexOf(END)) fail('snapshot_ambiguous');
  if ((plan.match(/^## ★ 任务总表\s*$/gm) || []).length !== 1) fail('task_table_ambiguous');
  if (plan.indexOf(END) > plan.indexOf('## ★ 任务总表')) fail('snapshot_overlaps_tasks');
  return plan.slice(plan.indexOf(START), plan.indexOf(END) + END.length);
}
export function recordStatus(plan, {head, branch, versions, remote, checkedAt, subject}) {
  if (!sha.test(head) || !branch || !subject || !checkedAt || /[\r\n]/.test(subject) || subject.includes('<!--')) fail('node_invalid');
  if (remote && !sha.test(remote)) fail('remote_invalid');
  const old = block(plan), {q, f, s} = versions;
  const rows = [START, '- 本地分支　' + branch, '- 本地提交　' + head, '- 代码版本　千幕 ' + q + ' ／ 忆幕前端 ' + f + ' ／ 忆幕服务端 ' + s,
    '- 最近提交　' + subject, '- 远端分支　' + (remote ? (remote === head ? '与本地一致 ' : '与本地不同 ') + remote : '未核验'),
    '- 核对时间　' + checkedAt, END];
  return plan.replace(old, () => rows.join(plan.includes('\r\n') ? '\r\n' : '\n'));
}
export function checkProjectHandoff({head, branch, versions, subject, documents, trackedPaths = [], releasePaths = [], requireDocuments = false, remote}) {
  if (!sha.test(head)) fail('head_invalid');
  if (trackedPaths.some(privateFile)) fail('private_document_tracked');
  if (releasePaths.some(privateFile)) fail('private_document_released');
  const count = HANDOFF_DOCUMENTS.filter(file => typeof documents[file] === 'string').length;
  if (!count && !requireDocuments) return {status:'private-documents-unavailable'};
  if (count !== HANDOFF_DOCUMENTS.length) fail('private_documents_incomplete');
  const plan = documents[PLAN], status = block(plan);
  const checkedAt = status.match(/^- 核对时间　(.+)$/m)?.[1];
  if (!Number.isFinite(Date.parse(checkedAt))) fail('snapshot_time_invalid');
  const previous = status.match(/^- 远端分支　.*?([a-f0-9]{40})$/m)?.[1];
  if (plan !== recordStatus(plan, {head, branch, versions, subject, checkedAt, remote:remote ?? previous})) fail('snapshot_stale');
  if (!/^## 五、/m.test(documents[HANDOFF_DOCUMENTS[1]]) || !/^## 九、收工状态/m.test(documents[HANDOFF_DOCUMENTS[1]])) fail('handoff_sections_missing');
  if (remote && remote !== head) fail('remote_head_differs');
  return {status:'consistent', head, versions, checkedDocuments:count, remote:remote ? 'verified' : 'not-queried'};
}

// Explicit local handoff command only. A plain check or --record never pushes.
export function pushRecordedHead(args, git) {
  if (args.branch !== 'refactor/storyboard-modularization') fail('wrong_delivery_branch');
  checkProjectHandoff({...args, requireDocuments:true});
  if (git(['rev-parse','HEAD']) !== args.head || git(['branch','--show-current']) !== args.branch) fail('changed_during_check');
  try {
    git(['push','origin',args.head + ':refs/heads/' + args.branch]);
    return true;
  } catch { return false; } // Still read the remote: the acknowledgement may have been lost.
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const git = args => execFileSync('git', ['-c','core.quotepath=false',...args], {cwd:root, encoding:'utf8', timeout:30000, stdio:['ignore','pipe','pipe']}).trim();
  const read = file => readFile(path.join(root,file),'utf8'), json = async file => JSON.parse(await read(file));
  const versions = checkVersions({manifest:await json('manifest.json'),pkg:await json('package.json'),entry:await read('index.js'),
    front:await json('yimu/manifest.json'),service:await json('yimu/package.json'),contract:await read('yimu/contract.mjs')});
  const push = process.argv.includes('--push');
  const record = push || process.argv.includes('--record'), verify = push || process.argv.includes('--remote');
  const head = git(['rev-parse','HEAD']), branch = git(['branch','--show-current']), subject = git(['log','-1','--format=%s']);
  const documents = {};
  for (const file of HANDOFF_DOCUMENTS) try { documents[file] = await read(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const args = {head, branch, subject, versions, documents, trackedPaths:git(['ls-files']).split('\n'),
    releasePaths:(await json('release-files.json')).files, requireDocuments:record || process.argv.includes('--require-docs')};
  if (record || verify) {
    if (branch !== 'refactor/storyboard-modularization') fail('wrong_delivery_branch');
    if (git(['diff','--name-only','HEAD','--','manifest.json','package.json','index.js','yimu/contract.mjs','yimu/manifest.json','yimu/package.json'])) fail('uncommitted_versions');
  }
  const pushed = !push || pushRecordedHead(args, git);
  if (verify) {
    try { args.remote = git(['ls-remote','--exit-code','origin','refs/heads/' + branch]).split(/\s/)[0]; }
    catch { args.remote = undefined; }
  }
  if (record) {
    const old = documents[PLAN];
    if (!old) fail('private_documents_incomplete');
    const updated = recordStatus(old, {...args, checkedAt:new Date().toISOString()});
    documents[PLAN] = updated;
    checkProjectHandoff({...args, remote:undefined});
    if (git(['rev-parse','HEAD']) !== head || git(['branch','--show-current']) !== branch || await read(PLAN) !== old) fail('changed_during_check');
    const file = path.join(root, PLAN), tmp = file + '.' + process.pid + '.tmp';
    await writeFile(tmp, updated, {encoding:'utf8', flag:'wx'});
    await rename(tmp, file);
    documents[PLAN] = await read(PLAN);
  }
  if (verify && !args.remote) fail('remote_unverified');
  if (!pushed) fail(args.remote === head ? 'push_ack_missing_remote_matches' : 'push_failed');
  console.log(JSON.stringify(checkProjectHandoff(args)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(JSON.stringify({status:'failed',code:error.code || 'handoff_read_failed'})); process.exitCode = 1; });
}
