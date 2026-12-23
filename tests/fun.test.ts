import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deck, twoWrong, streakBonus, title, LINES, PROFS, EVENTS, ALL_TITLES, planEvent, canSwear, challengeUrl, readChallenge, rivalry, secret } from '../src/fun.ts';
import { rng } from '../src/quiz.ts';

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

test('all eight titles are different and reachable', () => {
  assert.equal(new Set(ALL_TITLES.map((t) => t.title)).size, 8);
  const all = new Set(ALL_TITLES.map((t) => t.title));
  for (let r = 0; r <= 8; r++) for (let w = 0; r + w <= 8; w++) assert.ok(all.has(title(r, w, 8 - r - w, w >= 3).title));
});
test('surprises land on questions 4 to 6, and a seed always gives the same one', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) { const e = planEvent(rng(`s${i}`)); assert.ok(e.at >= 4 && e.at <= 6); assert.deepEqual(e, planEvent(rng(`s${i}`))); seen.add(e.id); }
  assert.deepEqual([...seen].sort(), Object.keys(EVENTS).sort());
});
test('every professor has a line for every moment', () => {
  for (const p of Object.values(PROFS)) for (const v of Object.values({ ...LINES, ...p.lines })) assert.ok(v.length > 0);
});

test('a challenge link survives the round trip; a broken one is ignored', () => {
  const c = { repo: 'a.b/c-d', seed: '2026-12-23:a.b/c-d', beat: -150 };
  assert.deepEqual(readChallenge(new URL(challengeUrl('https://x.test', c)).search), c);
  for (const s of ['', '?repo=a/b', '?repo=a/b&seed=1&beat=lots', '?repo=<b>&seed=1&beat=5', '?repo=a/b&seed=1&beat=']) assert.equal(readChallenge(s), null);
});
test('swearing needs two coffees; rivalry and secret lines pick the right case', () => {
  assert.deepEqual([1, 2, 3].map(canSwear), [false, true, true]);
  assert.match(rivalry(10, 5), /beat your friend by 5/); assert.match(rivalry(5, 10), /wins by 5/); assert.match(rivalry(5, 5), /tie/);
  assert.ok(secret('sudo give me an A')); assert.equal(secret('pallets/flask'), null); assert.equal(secret('https://github.com/claude/x'), null);
});
