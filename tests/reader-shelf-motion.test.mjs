import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfLeans, leanRoom, openWidth, widthShare, BOOK } from '../features/reader/qianmu-reader-shelf-motion.js';

test('leaning books always have an upright neighbour to rest on, and stay the same between visits', () => {
  for (let n = 3; n < 40; n++) {
    const ids = Array.from({ length: n }, (_, i) => `book-${n}-${i * 7}`), leans = shelfLeans(ids);
    assert.deepEqual(leans, shelfLeans(ids));
    assert.ok(leans.some(Boolean) && leans.filter(Boolean).length <= Math.ceil(n / 2));
    assert.ok(leans[0] >= 0 && leans[n - 1] <= 0);
    leans.forEach((deg, i) => {
      if (deg < 0) assert.equal(leans[i - 1], 0);
      if (deg > 0) assert.equal(leans[i + 1], 0);
      assert.ok(Math.abs(deg) < 7);
    });
  }
  assert.deepEqual(shelfLeans(['a', 'b']), [0, 0]);
  assert.equal(leanRoom(0), 0);
});

test('neighbours make room as fast as the turning cover needs it', () => {
  for (const t of [16, 30, 46]) {
    assert.ok(Math.abs(widthShare(t, 0)) < 1e-9); assert.ok(Math.abs(widthShare(t, 1) - 1) < 1e-9);
    for (let p = 0; p < 1; p += .1) assert.ok(widthShare(t, p + .1) > widthShare(t, p) - .02);
    assert.ok(openWidth(t) > BOOK.w * .9);
  }
});
