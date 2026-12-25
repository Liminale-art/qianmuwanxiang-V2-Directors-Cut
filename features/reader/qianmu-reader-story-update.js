// 故事书跟回原聊天：续写到最新（聊天往后写了，划线、读位、记忆对到新的一版），从聊天补正文（别的设备上成的书，本机只有书目）。
// 只在用户点的时候做，来源聊天要正开着。选项用成书时存下的那份（recipe）；换正文、对位、写库在 qianmu-reader-reimport.js。
import { collectStoryFloors, normalizeStoryMarks, storyChapters, storyOptions } from './qianmu-reader-story-book.js';
import { storyPictureSource } from './qianmu-reader-story-pictures.js';
import { createSlicer } from './qianmu-reader-tree.js';
import { assembleStory, fabProgress, parseHtmlDocument, tellMissedPictures } from './qianmu-reader-import-flow.js';
import { nextImageBase, refillBook, replaceBook } from './qianmu-reader-reimport.js';

/** 这本书是不是从这个聊天来的。聊天改过名的认内部编号。 */
export const isStoryOf = (book, origin) => !!book && !!origin && (book.avatar || '') === (origin.avatar || '')
  && ((!!book.file && book.file === origin.file) || (!!book.integrity && book.integrity === origin.integrity));

/** 存下的成书选项 → 成书页的表单。latest：末尾放到聊天的最后一层。 */
export const recipeForm = (recipe, latest) => ({ split: Number(recipe.split) > 0 ? 'custom' : recipe.split, step: recipe.split, you: recipe.you, pics: recipe.pics, titles: recipe.titles, from: recipe.from, ...(latest ? {} : { to: recipe.to }) });

const STALE = 'STORY_STALE';
async function rebuild(bookId, story, recipe, { latest, ...book }, host) {
  const check = () => { if (!story.isCurrent()) throw new Error(STALE); }, slice = createSlicer(), marks = normalizeStoryMarks(recipe.marks), pics = [];
  check();
  // 忆幕这会儿给不出阶段（没开、没装）时用成书时的那份
  let stages = recipe.stages || [];
  if (latest && recipe.split === 'stage') {
    try { const now = await story.stages(); if (now?.length) stages = now; } catch (error) { host.warn('story stages unavailable', error); }
    check();
  }
  const floors = await collectStoryFloors(story.chat, { pics, pictures: recipe.pics && story.pictures ? storyPictureSource(story.pictures) : null, tagRules: story.tagRules, marks, format: story.format, parseHtml: parseHtmlDocument,
    pause: async () => { await slice(); check(); }, onProgress: ({ done, total }) => fabProgress(done / total / 2) });
  const options = storyOptions({ floors, stages, lastFloor: story.chat.length }, recipeForm(recipe, latest)), chapters = storyChapters(floors, options);
  if (!chapters.length) return null;
  return assembleStory(bookId, story, { floors, pics, options, chapters, marks, ...book }, host, ratio => fabProgress(0.5 + ratio / 2));
}

async function run(verb, host, work) {
  try { return await work(); }
  catch (error) {
    if (error?.message === STALE) host.toast(`聊天已经换了，没有${verb}。`, 'warning');
    else { host.warn(`story book ${verb} failed`, error); host.toast(error?.code === 'READER_BOOK_CHANGED' ? `这本书刚在别处改过，没有${verb}，请重试。` : `${verb}失败。`, 'error'); }
    return false;
  } finally { fabProgress(null); }
}

/** 续写到最新。story：当前聊天（与成书页同一份）。返回书换没换。 */
export const continueStoryBook = (bookId, story, host) => run('续写', host, async () => {
  const meta = host.coread().books.find(book => book.id === bookId);
  if (!meta) return false;
  if (host.isOpen(bookId)) { host.toast('请先关上这本书。', 'warning'); return false; }
  const old = await host.blobStore.getBook(bookId);
  if (!old?.chapters?.length) { host.toast('这本书在本机没有正文，请先打开它补全。', 'warning'); return false; }
  const recipe = meta.story?.split ? meta.story : old.source?.story || meta.story;
  const made = await rebuild(bookId, story, recipe, { latest: true, title: meta.title, author: meta.author || '', imageBase: await nextImageBase(bookId, old, host) }, host);
  if (!made) { host.toast('选的楼层里没有正文。', 'warning'); return false; }
  const { built, source } = made;
  if (built.record.sig === old.sig) { host.toast(`《${meta.title}》已经是最新。`, 'info'); return false; }
  const grown = built.record.units.length - (old.units?.length || 0);
  // 别的设备先续写过、本机还是旧正文：划线与读位已经在那一版上，照它的选项重建出那一版来对位
  const elsewhere = !!meta.projSig && old.sig !== meta.projSig, settled = built.record.sig === meta.projSig;
  const theirs = elsewhere && !settled && meta.story?.split ? await rebuild(bookId, story, meta.story, { latest: false, title: meta.title }, host) : null;
  const base = theirs?.built.record.sig === meta.projSig ? theirs.built.record : old;
  if (!await replaceBook(bookId, { old, built, source }, host, { okButton: '续写', quiet: true, keepReach: true, settled, base, extra: { story: made.recipe } })) return false;
  host.toast(`已续写《${meta.title}》：${built.record.units.length} 章${grown > 0 ? `，多了 ${grown} 章` : ''}。`, 'success');
  tellMissedPictures(made.missed, host);
  return true;
});

/** 从聊天补正文：照成书时的选项与楼层重收一遍，聊天没变就与原来那份一字不差。 */
export const refillStoryBook = (bookId, story, host) => run('补全', host, async () => {
  const meta = host.coread().books.find(book => book.id === bookId);
  if (!meta) return false;
  const made = await rebuild(bookId, story, meta.story, { latest: false, title: meta.title, author: meta.author || '', withCover: !meta.hasCover }, host);
  if (!made) { host.toast('选的楼层里没有正文。', 'warning'); return false; }
  await refillBook(bookId, made, host, { extra: { story: made.recipe } });
  tellMissedPictures(made.missed, host);
  return true;
});
