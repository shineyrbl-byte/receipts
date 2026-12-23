import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roasts } from '../src/roast.ts';

test('roasts only state facts that are true of the repo', () => {
  const files = new Map([['src/utils.ts', ['// TODO: understand this', 'const a = 1; // FIXME', 'const todoList = []']], ['src/app_final.py', ['x = 1']]]);
  const r = roasts(files, ['src/utils.ts', 'src/app_final.py']).join('\n');
  assert.match(r, /app_final\.py/);
  assert.match(r, /^2 TODO comments/m); // the todoList variable is not a comment
  assert.match(r, /tests/);
  assert.match(r, /utils\.ts/);
});

test('a clean repo gets no made-up jab', () => {
  const files = new Map([['src/app.ts', ['export const a = 1;']]]);
  assert.deepEqual(roasts(files, ['src/app.ts', 'tests/app.test.ts']), []);
  assert.deepEqual(roasts(files, null), []); // truncated listing: cannot claim there are no tests
});
