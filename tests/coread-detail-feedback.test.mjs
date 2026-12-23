import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {createCoreadPanelFixture} from './helpers/coread-panel-fixture.mjs';

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');

const deletion = source.slice(source.indexOf('async function coreadConfirmDelete'), source.indexOf('/* ── 进入/退出阅读器'));
assert.match(deletion, /deleteReaderBookData[\s\S]*archiveSlices:[\s\S]*coreadArchiveDialogSlices/, '删书在事务内归档长期切片，保留记忆行为由真实数据库测试覆盖');
assert.match(deletion, /deleteReaderBookData\(bookId, \{\s*deleteMemory,[\s\S]*retainedMemoryBooks/, '记忆删除只作用于本机档案，默认保留轻档案');
assert.doesNotMatch(deletion, /世界书|coreadPurgeBookMemory/, '删书不再清理世界书');
assert.match(deletion, /okButton: '删除', cancelButton: '取消'/, '删书只问一次，按钮就是删除与取消');
assert.doesNotMatch(deletion, /是否一并删除|联网后会自动补删/, '不再第二次追问记忆，账户补删静默');

const libraryBinding = source.slice(source.indexOf('function bindLibraryViewEvents'), source.indexOf('function bindReaderStageEvents'));
const deleteRequest = source.slice(source.indexOf('async function coreadRequestDeleteBooks'), source.indexOf('async function coreadDeleteBook'));
assert.match(deleteRequest, /等 \$\{ids\.length\} 本书/, '批量删书提示必须只展示首本书与总数');
assert.doesNotMatch(deleteRequest, /\.join\('、'\)/, '批量删书提示不得罗列全部书名');
assert.match(libraryBinding, /coreadRequestDeleteBooks\(\[el\.dataset\.book\]\)/, '单本删除复用带原确认归属的入口');
assert.match(libraryBinding, /coreadRequestDeleteBooks\(ids, collections\.map\(check => check\.dataset\.collection\)\)/, '批量删除复用同一入口并明确传递合集，不能展开成内部书目');

assert.match(createCoreadPanelFixture().renderReaderVoiceClips(), /声音抽屉是空的/, '语音条空白态必须使用约定短文案');
assert.match(source, /支持 EPUB、MOBI、TXT/, '空书架必须提示可导入格式');
assert.match(source, /sd-reader-noteedit-quote'\)\.textContent = text;/, '长笔记摘录必须完整显示，不得按字符截断');
assert.doesNotMatch(source, /text:\s*String\(text \|\| ''\)\.slice\(/, '新建摘录不得截断用户选择的长文本');
// S3：选区由书视图按投影偏移换出（view.selection），工具条在 features/reader/qianmu-reader-tools.js
const tools = readFileSync(new URL('../features/reader/qianmu-reader-tools.js', import.meta.url), 'utf8'), view = readFileSync(new URL('../features/reader/qianmu-reader-view.js', import.meta.url), 'utf8');
assert.match(view, /function selectionOf\(\) \{[\s\S]*pointToOffset\(unit\.map, r\.startContainer[\s\S]*pointToOffset\(unit\.map, r\.endContainer[\s\S]*text: text\.slice\(from, to\)/, '跨段长文本必须保留完整摘录，并按选区两端的位置划线');
assert.match(tools, /pendingRange = \{ ch: sel\.ch, from: sel\.from, to: sel\.to \}[\s\S]*deps\.addHighlight\(text, 'mark', range\)/, '划线按选区区间存位置');
assert.doesNotMatch(source, /selectionSegments/, '划线不再按逐段文字匹配');

const library = source.slice(source.indexOf('function sortedLibraryBooks'), source.indexOf('function bindReaderStageEvents'));
assert.match(readFileSync(new URL('../features/reader/qianmu-reader-shelf.js', import.meta.url), 'utf8'), /field: 'lastReadAt', name: '最近阅读'/, '书架必须提供最近阅读排序');
assert.match(source, /async function coreadOpenBook[^]*meta\.lastReadAt = Date\.now\(\)/, '成功打开书籍时必须更新最近阅读时间');
assert.match(library, /sd-reader-card-edit/, '书架必须提供书名与作者编辑按钮');
assert.match(library, /coreadEditBookInfo\(el\.dataset\.book\)/, '书架编辑按钮必须接通书名与作者保存逻辑');
const bookEdit = source.slice(source.indexOf('async function coreadEditBookInfo'), source.indexOf('async function coreadConfirmDelete'));
assert.match(bookEdit, /blobStore\.updateBookMetadata[^]*current\.title = patch\.title/, '正文元信息提交完成后才更新当前书架；行为与失败口径另有执行测试');
assert.doesNotMatch(bookEdit, /blobStore\.(getBook|putBook)\(/, '编辑元信息不得再回填打开弹窗时的整本旧正文');

console.log('Coread detail feedback contract OK');
