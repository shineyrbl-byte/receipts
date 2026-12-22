import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, whereQuestion, blankQuestion, vetQuestions, toQuestion, grade, points, excerpts } from '../src/quiz.ts';
import type { Files } from '../src/tools.ts';

const mk = (name: string, n: number) => Array.from({ length: n }, (_, i) => i % 5 === 0 ? `export function ${name}Step${i}(input) {` : `  const ${name}Value${i} = computeThing${name}(input, ${i}) + offset${i};`);
const files: Files = new Map([['src/alpha.ts', mk('alpha', 40)], ['src/beta.ts', mk('beta', 40)], ['src/gamma.ts', mk('gamma', 40)], ['src/delta.ts', mk('delta', 40)]]);

test('rng is deterministic per seed (daily viva is the same for everyone)', () => {
  const a = rng('2026-12-22:x/y'), b = rng('2026-12-22:x/y');
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('where-question key is correct by construction', () => {
  const q = whereQuestion(files, rng('s'), 'w')!;
  assert.equal(q.options.length, 4);
  assert.ok(files.get(q.options[q.answer])!.some((l) => l.trim() === q.code));
});

test('blank-question: filling the blank with the key gives the real line', () => {
  const q = blankQuestion(files, rng('t'), 'b')!;
  const filled = q.code!.replace('_____', q.options[q.answer]);
  assert.equal(filled, files.get(q.path)![q.line - 1].trim());
});

test('AI questions survive only with a real citation and blind-check agreement', () => {
  const base = { q: 'What is added?', options: ['offset1', 'offset2', 'nothing', 'input'], answer: 0, explain: '' };
  const good = { ...base, line: 2, snippet: 'computeThingalpha(input, 1) + offset1' };
  const badCite = { ...base, line: 2, snippet: 'this is not in the file' };
  const disagree = { ...good };
  const { kept, rejected } = vetQuestions(files, 'src/alpha.ts', [good, badCite, disagree], [0, 0, 2]);
  assert.equal(kept.length, 1);
  assert.match(rejected[0].why, /citation/);
  assert.match(rejected[1].why, /blind check/);
  assert.equal(vetQuestions(files, 'src/alpha.ts', [good], null).kept.length, 0);
});

test('shuffled AI question keeps the right answer', () => {
  const x = { q: 'q', options: ['a', 'b', 'c', 'd'], answer: 2, line: 3, explain: '' };
  const q = toQuestion(files, 'src/alpha.ts', x, rng('z'), 'a');
  assert.equal(q.options[q.answer], 'c');
});

test('excerpts start at declarations', () => {
  const ex = excerpts(files, rng('e'), 2);
  assert.equal(ex.length, 2);
  assert.match(ex[0].lines[0], /function/);
});

test('scoring: bluffing costs more than not knowing', () => {
  assert.ok(points('wrong', 10, 20) < points('idk', 10, 20));
  assert.equal(points('right', 20, 20), 150);
  assert.equal(grade(95).letter, 'A');
  assert.equal(grade(10).letter, 'E');
});
