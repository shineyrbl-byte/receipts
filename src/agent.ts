// Orchestrates an audit in the browser: load repo → index code → extract claims → one tool-using auditor per claim → checked verdicts.
import { loadRepo, fetchRaw, parseRepo, isIndexable, rankPaths, type Repo } from './github.ts';
import { grep, readLines, checkEvidence, settle, quoteFound, type Files, type CheckedEvidence, type Verdict } from './tools.ts';

export type Claim = { id: string; quote: string; claim: string; kind: string; weight: number; hints: string[]; quoteOk: boolean };
export type Step = { kind: 'grep' | 'read' | 'verdict' | 'error'; label: string; detail?: string };
export type Result = { verdict: Verdict; summary: string; evidence: CheckedEvidence[]; downgraded: boolean; modelVerdict: string };
export type Event =
  | { type: 'status'; text: string }
  | { type: 'repo'; repo: Repo }
  | { type: 'indexed'; files: number; bytes: number }
  | { type: 'claims'; claims: Claim[]; model: string }
  | { type: 'step'; id: string; step: Step }
  | { type: 'result'; id: string; result: Result }
  | { type: 'usage'; calls: number; tokens: number; models: string[] }
  | { type: 'done'; ms: number };

export type Options = { pasted?: string; groqKey?: string; ghToken?: string; maxClaims?: number; steps?: number };

const FILE_BUDGET = 90;
const BYTE_BUDGET = 1_800_000;

let calls = 0, tokens = 0;
const modelsUsed = new Set<string>();

export async function llm(body: unknown, groqKey?: string): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch('/api/llm', { method: 'POST', headers: { 'content-type': 'application/json', ...(groqKey ? { 'x-groq-key': groqKey } : {}) }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { calls++; tokens += d.tokens ?? 0; modelsUsed.add(d.model); return d.out; }
    if (r.status === 401) throw Object.assign(new Error(d.message || 'No Groq key'), { code: 'no_key' });
    if (attempt === 2) throw new Error(d.message || `LLM error ${r.status}`);
    await new Promise((res) => setTimeout(res, 2_500 * (attempt + 1)));
  }
}

export async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()!); }));
}

export async function audit(input: string, opt: Options, emit: (e: Event) => void): Promise<void> {
  const t0 = Date.now();
  calls = 0; tokens = 0; modelsUsed.clear();
  const ref = parseRepo(input);
  if (!ref) throw new Error('That does not look like a GitHub repo. Use owner/name or a github.com link.');
  emit({ type: 'status', text: `Loading ${ref.owner}/${ref.name}…` });
  const repo = await loadRepo(ref.owner, ref.name, opt.ghToken);
  emit({ type: 'repo', repo });

  // 1. The text whose claims we check.
  let text = opt.pasted?.trim() ?? '';
  if (!text) {
    if (!repo.readmePath) throw new Error('This repo has no README. Paste the write-up you want checked instead.');
    text = await fetchRaw(repo, repo.readmePath);
  }

  // 2. Index the code (most telling files first, under a budget).
  emit({ type: 'status', text: 'Indexing the code…' });
  const files: Files = new Map();
  const candidates = rankPaths(repo.paths.filter(isIndexable)).slice(0, FILE_BUDGET);
  let bytes = 0;
  await pool(candidates, 8, async (p) => {
    if (bytes > BYTE_BUDGET) return;
    try { const t = await fetchRaw(repo, p); bytes += t.length; files.set(p, t.split('\n')); } catch { /* skip */ }
  });
  const indexed = new Set(files.keys());
  emit({ type: 'indexed', files: files.size, bytes });

  // 3. Claims.
  emit({ type: 'status', text: 'Reading the claims…' });
  const c = await llm({ task: 'claims', repo: `${repo.owner}/${repo.name}`, source: opt.pasted ? 'pasted' : 'readme', text: text.slice(0, 24_000), max: opt.maxClaims ?? 8 }, opt.groqKey);
  const seen = new Set<string>();
  const claims: Claim[] = (Array.isArray(c?.claims) ? c.claims : [])
    .filter((x: any) => x && typeof x.claim === 'string' && x.claim.trim())
    .filter((x: any) => { const k = x.claim.toLowerCase().trim(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, opt.maxClaims ?? 8)
    .map((x: any, i: number) => ({
      id: `c${i + 1}`, claim: x.claim.trim(), quote: String(x.quote ?? '').trim(), kind: String(x.kind ?? 'other'),
      weight: [1, 2, 3].includes(Number(x.weight)) ? Number(x.weight) : 2,
      hints: (Array.isArray(x.hints) ? x.hints : []).map(String).filter(Boolean).slice(0, 6),
      quoteOk: quoteFound(text, String(x.quote ?? '')),
    }));
  if (!claims.length) throw new Error('No checkable claims found in that text.');
  emit({ type: 'claims', claims, model: [...modelsUsed].join(', ') });

  // 4. One auditor per claim.
  const fileList = rankPaths(repo.paths.filter((p) => !/(^|\/)(node_modules|\.git)\//.test(p))).slice(0, 260)
    .map((p) => `${indexed.has(p) ? '★' : ' '} ${p}`).join('\n') + (repo.paths.length > 260 ? `\n… ${repo.paths.length - 260} more files` : '');
  const steps = opt.steps ?? 5;

  await pool(claims, 3, async (cl) => {
    const seed = cl.hints.slice(0, 4).map((h) => grep(files, h, 5).text).join('\n\n') || '(no hints)';
    emit({ type: 'step', id: cl.id, step: { kind: 'grep', label: `First search: ${cl.hints.slice(0, 4).join(', ') || '(none)'}`, detail: seed } });
    const history: { action: string; result: string }[] = [];
    const greps = new Set<string>();
    for (let i = 0; i < steps; i++) {
      let a: any;
      try {
        a = await llm({ task: 'step', repo: `${repo.owner}/${repo.name}`, claim: { claim: cl.claim, quote: cl.quote, hints: cl.hints }, files: fileList, seed, history, stepsLeft: steps - i, steps }, opt.groqKey);
      } catch (e) {
        if ((e as any).code === 'no_key') throw e;
        emit({ type: 'step', id: cl.id, step: { kind: 'error', label: (e as Error).message } });
        break;
      }
      const action = JSON.stringify(a);
      if (a?.action === 'verdict') {
        const checked = checkEvidence(files, a.evidence);
        const s = settle(String(a.verdict), checked);
        emit({ type: 'step', id: cl.id, step: { kind: 'verdict', label: `Verdict: ${a.verdict}${s.downgraded ? ` → ${s.verdict} (no citation survived the check)` : ''}` } });
        emit({ type: 'result', id: cl.id, result: { verdict: s.verdict, summary: String(a.summary ?? ''), evidence: checked, downgraded: s.downgraded, modelVerdict: String(a.verdict) } });
        return;
      }
      let result: string;
      if (a?.action === 'grep' && a.pattern) {
        const key = String(a.pattern).toLowerCase();
        result = greps.has(key) ? `You already ran grep /${a.pattern}/. Try something else or give a verdict.` : grep(files, String(a.pattern)).text;
        greps.add(key);
        emit({ type: 'step', id: cl.id, step: { kind: 'grep', label: `grep /${a.pattern}/${a.why ? ` · ${a.why}` : ''}`, detail: result } });
      } else if (a?.action === 'read' && a.path) {
        const path = String(a.path).replace(/^\.?\//, '');
        if (!files.has(path) && repo.paths.includes(path)) {
          try { files.set(path, (await fetchRaw(repo, path)).split('\n')); } catch { /* reported below */ }
        }
        result = files.has(path) ? readLines(files, path, a.start, a.end) : `read ${path} → no such file. Pick a path from the file list.`;
        emit({ type: 'step', id: cl.id, step: { kind: 'read', label: `read ${path}:${a.start ?? 1}-${a.end ?? ''}${a.why ? ` · ${a.why}` : ''}`, detail: result } });
      } else {
        result = 'Invalid action. Reply with one JSON action: grep, read or verdict.';
      }
      history.push({ action, result });
    }
    emit({ type: 'result', id: cl.id, result: { verdict: 'unproven', summary: 'The auditor ran out of steps without finding code that backs this.', evidence: [], downgraded: false, modelVerdict: 'none' } });
  });

  emit({ type: 'usage', calls, tokens, models: [...modelsUsed] });
  emit({ type: 'done', ms: Date.now() - t0 });
}
