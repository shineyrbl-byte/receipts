// The auditor's tools (grep, read) and the citation checker. Pure functions over an in-memory file map, so they are unit-tested.

export type Files = Map<string, string[]>; // path → lines
export type Evidence = { path: string; line: number; snippet: string };
export type CheckedEvidence = Evidence & { ok: boolean; reason?: string; actual?: string };
export type Verdict = 'proven' | 'partial' | 'unproven' | 'contradicted';

export function safeRegex(pattern: string): RegExp {
  const p = String(pattern ?? '').slice(0, 200);
  try { return new RegExp(p, 'i'); } catch { return new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
}

export function grep(files: Files, pattern: string, maxHits = 14): { text: string; hits: number } {
  const re = safeRegex(pattern);
  const out: string[] = [];
  let hits = 0;
  const perFile = new Map<string, number>();
  for (const [path, lines] of files) {
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      hits++;
      const n = perFile.get(path) ?? 0;
      if (out.length < maxHits && n < 4) { out.push(`${path}:${i + 1}: ${lines[i].trim().slice(0, 160)}`); perFile.set(path, n + 1); }
    }
  }
  if (!hits) return { text: `grep /${pattern}/i → 0 hits in ${files.size} indexed files`, hits };
  return { text: `grep /${pattern}/i → ${hits} hit${hits === 1 ? '' : 's'}${hits > out.length ? ` (showing ${out.length})` : ''}\n${out.join('\n')}`, hits };
}

export function readLines(files: Files, path: string, start: number, end: number, maxLines = 70): string {
  const lines = files.get(path);
  if (!lines) return `read ${path} → file not loaded`;
  const s = Math.max(1, Math.floor(Number(start) || 1));
  const e = Math.min(lines.length, Math.max(s, Math.floor(Number(end) || s + 40)), s + maxLines - 1);
  const body = lines.slice(s - 1, e).map((l, i) => `${String(s + i).padStart(4)}| ${l.slice(0, 200)}`).join('\n');
  return `read ${path} lines ${s}-${e} of ${lines.length}\n${body}`;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** A citation survives only if the file exists and the snippet really is on (or within 2 lines of) the cited line. */
export function checkEvidence(files: Files, ev: Evidence[]): CheckedEvidence[] {
  return (Array.isArray(ev) ? ev : []).slice(0, 6).map((e) => {
    const path = String(e?.path ?? '').replace(/^\.?\//, '');
    const line = Math.floor(Number(e?.line));
    const snippet = String(e?.snippet ?? '');
    const lines = files.get(path);
    if (!lines) return { path, line, snippet, ok: false, reason: 'file not in repo or never opened' };
    if (!(line >= 1 && line <= lines.length)) return { path, line, snippet, ok: false, reason: `line ${line} out of range` };
    const want = norm(snippet).replace(/…$/, '');
    if (want.length < 4) return { path, line, snippet, ok: false, reason: 'snippet too short to check' };
    for (const d of [0, -1, 1, -2, 2]) {
      const l = lines[line - 1 + d];
      if (l !== undefined && (norm(l).includes(want) || (want.length > 30 && want.includes(norm(l)) && norm(l).length > 20))) {
        return { path, line: line + d, snippet, ok: true, actual: l.trim() };
      }
    }
    return { path, line, snippet, ok: false, reason: 'snippet not found at that line', actual: lines[line - 1]?.trim() };
  });
}

/** The model's verdict, adjusted by what the checker could confirm. */
export function settle(verdict: string, checked: CheckedEvidence[]): { verdict: Verdict; downgraded: boolean } {
  const v: Verdict = (['proven', 'partial', 'unproven', 'contradicted'] as const).includes(verdict as Verdict) ? (verdict as Verdict) : 'unproven';
  const good = checked.filter((c) => c.ok).length;
  if ((v === 'proven' || v === 'partial' || v === 'contradicted') && good === 0) return { verdict: 'unproven', downgraded: true };
  return { verdict: v, downgraded: false };
}

export const POINTS: Record<Verdict, number> = { proven: 1, partial: 0.5, unproven: 0, contradicted: 0 };

/** LARP % = weighted share of claims the code does not back. */
export function larpScore(results: { verdict: Verdict; weight: number }[]): number {
  const total = results.reduce((s, r) => s + r.weight, 0);
  if (!total) return 0;
  const backed = results.reduce((s, r) => s + r.weight * POINTS[r.verdict], 0);
  return Math.round(100 * (1 - backed / total));
}

export function larpLabel(score: number): string {
  if (score <= 15) return 'Certified real';
  if (score <= 40) return 'Light LARP';
  if (score <= 70) return 'Heavy LARP';
  return 'Full LARP';
}

/** Quote must appear in the source text (ignoring whitespace/case/markdown), or the claim is flagged as paraphrased. */
export function quoteFound(text: string, quote: string): boolean {
  const strip = (s: string) => norm(s.replace(/[*_`#>\[\]()]/g, ''));
  const q = strip(quote);
  return q.length > 3 && strip(text).includes(q);
}
