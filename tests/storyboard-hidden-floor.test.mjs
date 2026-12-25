// 楼层被忆幕（或用户）藏起来再放出来，还是同一层：画在上面的图不能变成「原楼层已删除」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoryboardMessageReference as ref, resolveStoryboardMessageReference as resolve } from '../features/storyboard/qianmu-storyboard.js';

const floor = (n, extra = {}) => ({ name: n % 2 ? '甲' : '乙', is_user: !(n % 2), is_system: false, mes: `第${n}层`, send_date: `2026-03-04T10:0${n}:00Z`, extra: {}, ...extra });
const at = (reference, chat) => { const { state, floor: found } = resolve(reference, chat, { chatKey: 'c' }); return [state, found]; };

test('藏起来的楼层照样认得，藏着时画的图放出来后也认得；同一条消息反复藏放不串', () => {
  const chat = [0, 1, 2, 3].map(n => floor(n)), shown = [1, 2].map(n => ref({ message: chat[n], chatKey: 'c', floor: n }));
  for (const n of [1, 2]) { chat[n].is_system = true; chat[n].extra = { yimu_hidden: true }; }
  assert.deepEqual(shown.map(item => at(item, chat)), [['active', 1], ['active', 2]]);
  const hidden = ref({ message: chat[1], chatKey: 'c', floor: 1 });
  assert.equal(hidden.role, 'system'); assert.deepEqual(at(hidden, chat), ['active', 1]);
  chat[1].is_system = false;
  assert.deepEqual([at(hidden, chat), at(shown[0], chat)], [['active', 1], ['active', 1]]);
  chat[1].mes = '改过'; assert.deepEqual([at(hidden, chat), at(shown[0], chat)], [['stale', 1], ['stale', 1]]);
});

test('藏着的楼层真删了还是删了；角色说的与我说的不会因为藏起来就混成一条', () => {
  const chat = [0, 1, 2].map(n => floor(n)), saved = ref({ message: chat[1], chatKey: 'c', floor: 1 });
  assert.deepEqual(at(saved, [chat[0], chat[2]]), ['orphaned', null]);
  const twin = { ...chat[1], is_user: true, is_system: true };
  assert.deepEqual(at(saved, [chat[0], twin]), ['orphaned', null]);
});
