// The professor's opening line: a jab built by code from real facts about the repo, so it is always true and needs no AI.
import type { Files } from './tools.ts';

const count = (files: Files, re: RegExp, only = /./) => {
  let n = 0;
  for (const [p, lines] of files) if (only.test(p)) for (const l of lines) if (re.test(l)) n++;
  return n;
};
const base = (p: string) => p.split('/').pop()!;

/** Every jab that is true for this repo, most specific first. `paths` is the full file list (null if GitHub truncated it). */
export function roasts(files: Files, paths: string[] | null): string[] {
  const out: string[] = [];
  const names = [...files.keys()];
  const sus = names.find((p) => /(^|[-_. ])(final|old|copy|backup|new|temp|tmp)\d*\.\w+$/i.test(base(p)));
  if (sus) out.push(`You have a file called ${base(sus)}. I have so many questions. I'll start with these.`);
  const todos = count(files, /(\/\/|#|\/?\*).*\b(TODO|FIXME|HACK|XXX)\b/);
  if (todos >= 2) out.push(`${todos} TODO comments. I admire a student who plans to understand it later.`);
  if (paths && !paths.some((p) => /(test|spec)/i.test(p))) out.push('I looked for your tests. I am still looking.');
  const big = names.filter((p) => /\.(ts|tsx|js|jsx|mjs|py|go|rs|java|rb|php|cs|c|cc|cpp|vue|svelte)$/i.test(p)).sort((a, b) => files.get(b)!.length - files.get(a)!.length)[0];
  if (big && files.get(big)!.length >= 500) out.push(`${base(big)} is ${files.get(big)!.length} lines long. Did you write it, or did it happen to you?`);
  const anys = count(files, /(:|\bas)\s*any\b/, /\.tsx?$/);
  if (anys >= 5) out.push(`"any" on ${anys} lines. TypeScript is not a suggestion box.`);
  const logs = count(files, /\bconsole\.log\(/, /\.(ts|tsx|js|jsx|mjs|vue|svelte)$/);
  if (logs >= 5) out.push(`${logs} console.logs. So that is how you test.`);
  const utils = names.find((p) => /^(utils?|helpers?|misc|common)\.\w+$/i.test(base(p)));
  if (utils) out.push(`${base(utils)}. The junk drawer. Every student has one.`);
  return out;
}

export const FALLBACK = 'So. You built this? Let\'s see.';
