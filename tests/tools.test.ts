import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grep, readLines, checkEvidence, settle, larpScore, quoteFound, safeRegex, type Files } from '../src/tools.ts';
import { parseRepo, isIndexable, rankPaths } from '../src/github.ts';
import { buildMessages } from '../api/llm.ts';

const files: Files = new Map([
  ['src/ai.ts', ['import OpenAI from "openai";', '', 'export async function ask(q: string) {', '  return client.chat.completions.create({ model: "gpt-4o", messages: [{ role: "user", content: q }] });', '}']],
  ['src/fake.ts', ['export function analyze() {', '  return new Promise((r) => setTimeout(() => r({ score: Math.random() }), 2000));', '}']],
]);

test('grep finds hits with path:line and reports zero hits', () => {
  const g = grep(files, 'chat\\.completions');
  assert.equal(g.hits, 1);
  assert.match(g.text, /src\/ai\.ts:4:/);
  assert.match(grep(files, 'pgvector').text, /0 hits/);
});

test('bad regex falls back to a literal search', () => {
  assert.ok(safeRegex('foo(').test('call foo(x)'));
});

test('readLines numbers lines and clamps', () => {
  const r = readLines(files, 'src/fake.ts', 2, 99);
  assert.match(r, /lines 2-3 of 3/);
  assert.match(r, /2\|\s+return new Promise/);
  assert.match(readLines(files, 'nope.ts', 1, 2), /not loaded/);
});

test('checkEvidence accepts real citations, tolerates ±2 lines, rejects invented ones', () => {
  const c = checkEvidence(files, [
    { path: 'src/ai.ts', line: 4, snippet: 'client.chat.completions.create' },
    { path: './src/ai.ts', line: 2, snippet: 'import OpenAI from "openai";' },
    { path: 'src/ai.ts', line: 3, snippet: 'embeddings.create(' },
    { path: 'src/rag.ts', line: 1, snippet: 'pgvector' },
    { path: 'src/ai.ts', line: 50, snippet: 'anything here' },
  ]);
  assert.deepEqual(c.map((x) => x.ok), [true, true, false, false, false]);
  assert.equal(c[1].line, 1);
  assert.match(c[3].reason!, /not in repo/);
});

test('a "proven" with no surviving citation is downgraded', () => {
  assert.deepEqual(settle('proven', checkEvidence(files, [{ path: 'x.ts', line: 1, snippet: 'zzzz' }])), { verdict: 'unproven', downgraded: true });
  assert.deepEqual(settle('contradicted', checkEvidence(files, [{ path: 'src/fake.ts', line: 2, snippet: 'Math.random()' }])), { verdict: 'contradicted', downgraded: false });
  assert.equal(settle('banana', []).verdict, 'unproven');
});

test('LARP score is weighted', () => {
  assert.equal(larpScore([{ verdict: 'proven', weight: 3 }, { verdict: 'unproven', weight: 1 }]), 25);
  assert.equal(larpScore([{ verdict: 'partial', weight: 2 }]), 50);
  assert.equal(larpScore([]), 0);
});

test('quoteFound ignores markdown and whitespace', () => {
  assert.ok(quoteFound('Built with **real-time**   sync', 'built with real-time sync'));
  assert.ok(!quoteFound('Built with sync', 'built with blockchain'));
});

test('parseRepo and file filters', () => {
  assert.deepEqual(parseRepo('https://github.com/a/b.git'), { owner: 'a', name: 'b' });
  assert.deepEqual(parseRepo('a/b'), { owner: 'a', name: 'b' });
  assert.equal(parseRepo('not a repo'), null);
  assert.ok(isIndexable('src/app.ts') && isIndexable('package.json') && isIndexable('.github/workflows/ci.yml'));
  assert.ok(!isIndexable('node_modules/x/index.js') && !isIndexable('package-lock.json') && !isIndexable('logo.png'));
  assert.equal(rankPaths(['docs/x.ts', 'src/a.ts', 'package.json'])[0], 'package.json');
});

test('server builds prompts itself and forces a verdict on the last step', () => {
  const m = buildMessages({ task: 'step', repo: 'a/b', claim: { claim: 'Uses RAG', quote: 'RAG' }, files: '★ src/a.ts', seed: '', history: [{ action: '{}', result: 'x' }], stepsLeft: 1, steps: 5 });
  assert.equal(m[0].role, 'system');
  assert.match(m.at(-1)!.content, /LAST action/);
  assert.match(buildMessages({ task: 'claims', repo: 'a/b', source: 'readme', text: 'hi', max: 99 })[0].content, /at most 12 claims/);
});
