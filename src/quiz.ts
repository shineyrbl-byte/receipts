// Builds a viva: questions about a repo's own code. Two kinds:
//  - "where"/"blank": built by code from the real files, so the answer key is correct by construction.
//  - "ai": an LLM professor writes questions from a numbered excerpt; each is kept only if (1) its cited line really
//    says what it quoted and (2) a second, blind LLM pass picks the same answer. Otherwise it is thrown away.
import type { Files } from './tools.ts';
import { checkEvidence } from './tools.ts';

export type Question = {
  id: string; kind: 'where' | 'blank' | 'ai'; path: string; q: string; code?: string; options: string[]; answer: number;
  line: number; explain: string; window: { start: number; lines: string[] };
};

export function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
const pick = <T>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
export function shuffle<T>(r: () => number, a: T[]): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

const SOURCE = /\.(ts|tsx|js|jsx|mjs|py|go|rs|java|kt|swift|rb|php|cs|c|cc|cpp|vue|svelte|dart)$/i;
const BORING = /^\s*(import|from|export \{|#include|using |package |\/\/|#|\*|\/\*|\}|\)|\]|<\/|return;?$|else|try|"use)/;

export function sourceFiles(files: Files): string[] {
  return [...files.keys()].filter((p) => SOURCE.test(p) && !/(test|spec|\.d\.ts$|config|setup)/i.test(p) && (files.get(p)!.length >= 15));
}

/** A line that identifies its file: long enough, has an identifier, and appears in only one file. */
function distinctiveLines(files: Files, path: string): number[] {
  const lines = files.get(path)!;
  const out: number[] = [];
  lines.forEach((l, i) => {
    const t = l.trim();
    if (t.length < 28 || t.length > 110 || BORING.test(t) || !/[a-z][A-Za-z0-9_]{3,}\s*[(=.:]/.test(t)) return;
    for (const [p, ls] of files) if (p !== path && ls.some((x) => x.trim() === t)) return;
    out.push(i);
  });
  return out;
}

const win = (lines: string[], i: number, before = 3, after = 3) => {
  const start = Math.max(0, i - before);
  return { start: start + 1, lines: lines.slice(start, Math.min(lines.length, i + after + 1)) };
};

export function whereQuestion(files: Files, r: () => number, id: string): Question | null {
  const src = sourceFiles(files);
  if (src.length < 4) return null;
  for (let tries = 0; tries < 12; tries++) {
    const path = pick(r, src);
    const cand = distinctiveLines(files, path);
    if (!cand.length) continue;
    const i = pick(r, cand);
    const others = shuffle(r, src.filter((p) => p !== path)).slice(0, 3);
    const options = shuffle(r, [path, ...others]);
    const lines = files.get(path)!;
    return { id, kind: 'where', path, q: 'Which file did you write this line in?', code: lines[i].trim(), options, answer: options.indexOf(path), line: i + 1,
      explain: `It's ${path}, line ${i + 1}.`, window: win(lines, i) };
  }
  return null;
}

const KEYWORDS = new Set('const let var function return await async import export from class new this true false null undefined if else for while def self None True False elif print len range str int float list dict type interface extends implements public private static void string number boolean any package func struct fn mut pub use impl match'.split(' '));

export function blankQuestion(files: Files, r: () => number, id: string): Question | null {
  const src = sourceFiles(files);
  for (let tries = 0; tries < 12 && src.length; tries++) {
    const path = pick(r, src);
    const lines = files.get(path)!;
    const idents = new Set<string>();
    lines.forEach((l) => (l.match(/\b[A-Za-z_][A-Za-z0-9_]{4,}\b/g) ?? []).forEach((w) => !KEYWORDS.has(w) && idents.add(w)));
    const cand = distinctiveLines(files, path).filter((i) => (lines[i].match(/\b[A-Za-z_][A-Za-z0-9_]{4,}\b/g) ?? []).some((w) => !KEYWORDS.has(w)));
    if (!cand.length || idents.size < 6) continue;
    const i = pick(r, cand);
    const words = (lines[i].match(/\b[A-Za-z_][A-Za-z0-9_]{4,}\b/g) ?? []).filter((w) => !KEYWORDS.has(w));
    const word = words.sort((a, b) => b.length - a.length)[0];
    const pool = shuffle(r, [...idents].filter((w) => w !== word && !lines[i].includes(w) && Math.abs(w.length - word.length) < 8));
    if (pool.length < 3) continue;
    const options = shuffle(r, [word, ...pool.slice(0, 3)]);
    const code = lines[i].trim().replace(new RegExp(`\\b${word}\\b`), '_____');
    return { id, kind: 'blank', path, q: `Finish your own line from ${path}:`, code, options, answer: options.indexOf(word), line: i + 1,
      explain: `The missing name is ${word}.`, window: win(lines, i) };
  }
  return null;
}

/** A ~50-line window that starts at a function/class declaration, for the AI professor to read. */
export function excerpts(files: Files, r: () => number, count: number): { path: string; start: number; text: string; lines: string[] }[] {
  const decl = /^\s*(export\s+)?(default\s+)?(async\s+)?(function\b|def\b|class\b|func\b|fn\b|pub fn\b|(const|let)\s+\w+\s*=\s*(async\s*)?\(|[\w<>[\]]+\s+\w+\s*\([^)]*\)\s*\{)/;
  const scored = sourceFiles(files).map((p) => {
    const ls = files.get(p)!;
    const decls = ls.map((l, i) => (decl.test(l) ? i : -1)).filter((i) => i >= 0);
    const s = (/(^|\/)(src|app|api|lib|server|core|game|engine|agent)\//i.test(p) ? 3 : 0) + Math.min(decls.length, 8) + (ls.length > 60 ? 2 : 0) + r();
    return { p, decls, s };
  }).filter((x) => x.decls.length).sort((a, b) => b.s - a.s);
  return scored.slice(0, count).map(({ p, decls }) => {
    const lines = files.get(p)!;
    const start = pick(r, decls);
    const end = Math.min(lines.length, start + 55);
    const slice = lines.slice(start, end);
    return { path: p, start: start + 1, lines: slice, text: slice.map((l, i) => `${String(start + 1 + i).padStart(4)}| ${l.slice(0, 180)}`).join('\n') };
  });
}

type RawQ = { q?: unknown; options?: unknown; answer?: unknown; line?: unknown; snippet?: unknown; explain?: unknown };

/** Keep an AI question only if it is well-formed, its citation is real, and the blind checker agrees on the answer. */
export function vetQuestions(files: Files, path: string, raw: RawQ[], checker: number[] | null): { kept: RawQ[]; rejected: { q: string; why: string }[] } {
  const kept: RawQ[] = [], rejected: { q: string; why: string }[] = [];
  raw.forEach((x, i) => {
    const q = String(x?.q ?? '');
    const opts = Array.isArray(x?.options) ? x.options.map(String) : [];
    const a = Number(x?.answer);
    if (!q || opts.length !== 4 || new Set(opts.map((o) => o.toLowerCase().trim())).size !== 4 || !(a >= 0 && a <= 3)) { rejected.push({ q, why: 'malformed' }); return; }
    const ev = checkEvidence(files, [{ path, line: Number(x.line), snippet: String(x.snippet ?? '') }])[0];
    if (!ev.ok) { rejected.push({ q, why: `citation failed: ${ev.reason}` }); return; }
    if (!checker || checker[i] !== a) { rejected.push({ q, why: checker ? `blind check picked ${checker[i]}, key says ${a}` : 'no blind check' }); return; }
    kept.push({ ...x, line: ev.line });
  });
  return { kept, rejected };
}

export function toQuestion(files: Files, path: string, x: RawQ, r: () => number, id: string): Question {
  const opts = (x.options as unknown[]).map(String);
  const correct = opts[Number(x.answer)];
  const options = shuffle(r, opts);
  const lines = files.get(path)!;
  const line = Number(x.line);
  return { id, kind: 'ai', path, q: String(x.q), options, answer: options.indexOf(correct), line, explain: String(x.explain ?? ''), window: win(lines, line - 1, 4, 4) };
}

export type Grade = { letter: string; note: string };
/** BITS-style letter grades. */
export function grade(pct: number): Grade {
  if (pct >= 90) return { letter: 'A', note: 'You actually wrote this.' };
  if (pct >= 75) return { letter: 'A-', note: 'Convincing. Mostly.' };
  if (pct >= 60) return { letter: 'B', note: 'You read it once. Probably.' };
  if (pct >= 45) return { letter: 'C', note: 'The AI wrote it, didn\'t it?' };
  if (pct >= 30) return { letter: 'D', note: 'See me after class.' };
  return { letter: 'E', note: 'Full LARP. Repeat the course.' };
}

/** Points: right = 100 + up to 50 for speed; "I don't know" = 0; wrong (a bluff) = -50 and a strike. */
export function points(outcome: 'right' | 'idk' | 'wrong' | 'timeout', secondsLeft: number, total: number): number {
  if (outcome === 'right') return 100 + Math.round(50 * Math.max(0, secondsLeft) / total);
  if (outcome === 'wrong') return -50;
  return 0;
}
