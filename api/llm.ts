// Vercel edge function. POST /api/llm with { task: 'claims' | 'step', ... } → one JSON object from an open-weight model on Groq.
// Prompts are built here, server-side, so this is not an open proxy: callers send data, never instructions.
// A visitor may send their own free Groq key in `x-groq-key`; otherwise the server's GROQ_API_KEY is used.
export const config = { runtime: 'edge' };

const BASE = 'https://api.groq.com/openai/v1';
// Each model has its own free-tier rate limit, so on a 429 we move down the list instead of waiting.
const MODELS = (process.env.LLM_MODELS || 'openai/gpt-oss-120b,llama-3.3-70b-versatile,openai/gpt-oss-20b,qwen/qwen3-32b,meta-llama/llama-4-scout-17b-16e-instruct')
  .split(',').map((s) => s.trim()).filter(Boolean);
const MAX_INPUT = 40_000;

export const CLAIMS_SYSTEM = `You extract checkable technical claims from a software project's README or a hackathon write-up.
A claim is something the code must contain if the text is honest: a feature it implements, a model/API/library it uses, an algorithm, a data store, tests, a metric, offline/real-time/on-device behaviour, security properties.
Skip: install steps, licences, thanks, roadmap/"coming soon" items, pure marketing with nothing to check.
For each claim:
- quote: copied CHARACTER-FOR-CHARACTER from the text, at most 25 words.
- claim: a short neutral statement of what must be true in the code, e.g. "Uses pgvector for semantic search over notes".
- kind: one of feature | ai | stack | data | testing | performance | security | other
- weight: 3 = headline claim a judge would care about most, 2 = notable, 1 = minor
- hints: 3 to 6 grep-friendly regexes (library names, imports, identifiers, file names, API hosts) that would appear in the code if true. Plain words are fine. Case is ignored.
Return at most MAX claims, most load-bearing first.
Return ONLY JSON: {"claims":[{"quote":"...","claim":"...","kind":"ai","weight":3,"hints":["openai","chat\\\\.completions"]}]}`;

export const STEP_SYSTEM = `You are an auditor deciding whether a codebase really backs ONE claim from its README. You see code only through tools.
Reply with exactly ONE JSON action per turn:
{"action":"grep","pattern":"<regex, case-insensitive>","why":"<short>"}
{"action":"read","path":"<path from the file list>","start":<line>,"end":<line>,"why":"<short>"}
{"action":"verdict","verdict":"proven|partial|unproven|contradicted","evidence":[{"path":"...","line":<n>,"snippet":"<exact text of that line>"}],"summary":"<one plain sentence for a judge>"}
How to judge:
- proven: code that actually does it is present and wired in (imported/called/routed). Cite the lines that do the work.
- partial: some of it exists (e.g. a dependency is installed but barely used, half the feature, only a stub path works).
- unproven: you looked and found nothing that implements it.
- contradicted: the code shows the opposite or fakes it: hardcoded/canned responses, Math.random or setTimeout standing in for "AI", mock data presented as live, a TODO where the feature should be, a different technology than claimed.
- A package.json/requirements entry, a comment, a README line or a config key alone is NOT proof of use.
Rules:
- Every evidence snippet must be copied exactly from one line you saw in a tool result, with that line's number. Citations are machine-checked; wrong ones are thrown out.
- Read before you cite when you can. Be efficient: you have at most STEPS actions in total, and the last one must be a verdict.
- Do not repeat a grep you already ran.`;

export const QUIZ_SYSTEM = `You are a university professor running a viva. The student claims they wrote this code. Write N multiple-choice questions that only the real author (or someone who truly read the code) could answer.
Good questions ask: what this function returns or does in a specific case, why a line is there, what happens if an input is empty/invalid, which value or branch is used, what a constant controls, what would break if a line were removed.
Bad questions: syntax trivia, guessable from names alone, anything that needs code outside the excerpt, opinions.
Rules:
- Answerable ONLY from the excerpt. Exactly one correct option. 4 options, each at most 14 words, similar length, plausible.
- line + snippet: the line number and the EXACT text of the one line that proves the answer (copied from the excerpt, without the number prefix). It is machine-checked.
- explain: one sentence, as the professor revealing the answer.
Return ONLY JSON: {"questions":[{"q":"...","options":["...","...","...","..."],"answer":0,"line":12,"snippet":"...","explain":"..."}]}`;

export const CHECK_SYSTEM = `You are a strict teaching assistant checking viva questions before they are used.
For each question, read the code excerpt and pick the index (0-3) of the single correct option.
Answer -1 if the excerpt does not settle it, if two options could be right, or if none is right.
Return ONLY JSON: {"answers":[0,-1,2]} in question order.`;

type Claim = { claim: string; quote: string; hints?: string[] };
type ClaimsReq = { task: 'claims'; repo: string; source: 'readme' | 'pasted'; text: string; max?: number };
type StepReq = { task: 'step'; repo: string; claim: Claim; files: string; seed: string; history: { action: string; result: string }[]; stepsLeft: number; steps: number };
type QuizReq = { task: 'quiz'; repo: string; path: string; excerpt: string; n?: number };
type CheckReq = { task: 'check'; repo: string; path: string; excerpt: string; questions: { q: string; options: string[] }[] };
type Req = ClaimsReq | StepReq | QuizReq | CheckReq;

const cut = (s: unknown, n: number) => String(s ?? '').slice(0, n);

export function buildMessages(r: Req): { role: string; content: string }[] {
  if (r.task === 'quiz') {
    const n = Math.max(1, Math.min(3, Number(r.n) || 2));
    return [
      { role: 'system', content: QUIZ_SYSTEM.replace('Write N', `Write ${n}`) },
      { role: 'user', content: `REPO: ${cut(r.repo, 200)}\nFILE: ${cut(r.path, 300)}\n\nEXCERPT (line| code)\n${cut(r.excerpt, 9_000)}` },
    ];
  }
  if (r.task === 'check') {
    const qs = (Array.isArray(r.questions) ? r.questions : []).slice(0, 4)
      .map((q, i) => `Q${i + 1}. ${cut(q?.q, 400)}\n${(Array.isArray(q?.options) ? q.options : []).slice(0, 4).map((o, j) => `  ${j}) ${cut(o, 200)}`).join('\n')}`).join('\n\n');
    return [
      { role: 'system', content: CHECK_SYSTEM },
      { role: 'user', content: `FILE: ${cut(r.path, 300)}\n\nEXCERPT (line| code)\n${cut(r.excerpt, 9_000)}\n\nQUESTIONS\n${qs}` },
    ];
  }
  if (r.task === 'claims') {
    const max = Math.max(3, Math.min(12, Number(r.max) || 8));
    return [
      { role: 'system', content: CLAIMS_SYSTEM.replace('MAX', String(max)) },
      { role: 'user', content: `REPO: ${cut(r.repo, 200)}\nSOURCE: ${r.source === 'pasted' ? 'write-up pasted by a judge' : 'the repo README'}\n\nTEXT\n${cut(r.text, 24_000)}` },
    ];
  }
  const steps = Math.max(2, Math.min(8, Number(r.steps) || 5));
  const msgs = [
    { role: 'system', content: STEP_SYSTEM.replace('STEPS', String(steps)) },
    {
      role: 'user',
      content: `REPO: ${cut(r.repo, 200)}\nCLAIM: ${cut(r.claim?.claim, 300)}\nREADME QUOTE: "${cut(r.claim?.quote, 300)}"\n\nFILES (★ = indexed for grep; others can still be read)\n${cut(r.files, 9_000)}\n\nFIRST SEARCH for the claim's hints\n${cut(r.seed, 4_000)}`,
    },
  ];
  for (const h of (r.history ?? []).slice(-8)) {
    msgs.push({ role: 'assistant', content: cut(h.action, 1_500) });
    msgs.push({ role: 'user', content: `TOOL RESULT\n${cut(h.result, 3_000)}` });
  }
  const left = Number(r.stepsLeft);
  msgs.push({ role: 'user', content: left <= 1 ? 'This is your LAST action. Reply with a verdict now.' : `You have ${left} actions left. Next action?` });
  return msgs;
}

function parseJson(s: string): unknown {
  const t = s.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('model did not return JSON');
}

export default async function handler(req: Request): Promise<Response> {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const key = req.headers.get('x-groq-key') || process.env.GROQ_API_KEY;
  if (!key) return json({ error: 'no_key', message: 'No Groq key on the server. Paste your own free key from console.groq.com.' }, 401);
  const raw = await req.text();
  if (raw.length > MAX_INPUT) return json({ error: 'too_large' }, 413);
  let body: Req;
  try { body = JSON.parse(raw); } catch { return json({ error: 'bad_json' }, 400); }
  if (!['claims', 'step', 'quiz', 'check'].includes((body as { task: string }).task)) return json({ error: 'bad_task' }, 400);

  const messages = buildMessages(body);
  let lastErr = '';
  for (const model of MODELS) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model, messages, temperature: 0.1, response_format: { type: 'json_object' },
          max_tokens: body.task === 'claims' || body.task === 'quiz' ? 4_000 : 2_000,
          ...(/gpt-oss/.test(model) ? { reasoning_effort: body.task === 'quiz' ? 'medium' : 'low' } : {}),
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!r.ok) { lastErr = `${model}: ${r.status} ${(await r.text()).slice(0, 200)}`; if (r.status === 401) return json({ error: 'no_key', message: 'The Groq key was rejected. Paste your own free key from console.groq.com.' }, 401); continue; }
      const d = (await r.json()) as { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } };
      const out = parseJson(d.choices?.[0]?.message?.content ?? '');
      return json({ ok: true, model, ms: Date.now() - t0, tokens: d.usage?.total_tokens ?? null, out });
    } catch (e) { lastErr = `${model}: ${(e as Error).message}`; }
  }
  return json({ error: 'llm_failed', message: lastErr }, 502);
}
