import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deck, twoWrong, streakBonus, title, LINES } from '../src/fun.ts';

test('the professor uses every line before repeating one', () => {
  const pick = deck();
  assert.equal(new Set(LINES.wrong.map(() => pick(LINES.wrong))).size, LINES.wrong.length);
  assert.ok(LINES.wrong.includes(pick(LINES.wrong)));
});
test('"It works on my machine" removes two options and never the right one', () => {
  for (let a = 0; a < 4; a++) for (let k = 0; k < 50; k++) {
    const w = twoWrong(4, a);
    assert.equal(new Set(w).size, 2); assert.ok(!w.includes(a));
  }
});
test('streak bonus lands on every third right answer', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(streakBonus), [0, 0, 0, 50, 0, 0, 50]);
});
test('titles match how the viva went', () => {
  assert.equal(title(8, 0, 0, false).title, 'The Actual Author');
  assert.equal(title(0, 0, 8, false).title, 'Honest Tourist');
  assert.equal(title(5, 3, 0, true).title, 'Escorted Out by Security');
  assert.equal(title(5, 3, 0, false).title, 'Chief LARP Officer');
  assert.equal(title(6, 1, 1, false).title, 'Suspiciously Competent');
});
