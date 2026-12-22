# 🧾 Receipts

**The README says it. The code has to prove it.**

Live: **https://receipts-rho-one.vercel.app** · Built from this blank repo during LARPATHON (Dec 22, 2026, 11:45–18:00 IST).

Hackathon judges, recruiters and reviewers read a lot of READMEs that say "real-time RAG pipeline with fine-tuned models" over a repo that is a `setTimeout` and a hardcoded JSON file. Receipts is a LARP detector: paste a public GitHub repo and an AI auditor checks every claim against the actual source, then prints a receipt.

- Each claim gets a stamp: **PROVEN**, **PARTIAL**, **UNPROVEN** or **CONTRADICTED** (faked: canned responses, `Math.random()` as "AI", mock data shown as live).
- Every verdict comes with **file:line receipts** that link to the exact line on GitHub.
- **Code checks the AI's citations, not the AI.** If a cited path, line or snippet isn't really in the repo, the receipt is struck through. A "proven" with no surviving receipt is downgraded to unproven, so the auditor can't LARP either.
- Weighted **LARP %** (headline claims count 3×), a shareable link (`?repo=owner/name`) and a Markdown export for review comments.
- **Write-up mode:** paste a Devpost description, pitch or résumé bullets and check *those* claims against the repo.

## How it works

```
repo URL ─► GitHub API (repo + recursive tree: 2 calls) ─► raw files: up to 90 most telling source/config files, 1.8 MB
README or pasted write-up ─► /api/llm task=claims ─► claims {verbatim quote, claim, kind, weight 1-3, grep hints}
                                                     └─ quote checked against the text (flagged "paraphrased" if not found)
for each claim (3 in parallel):
   seed grep over the hints
   loop ≤ N steps:  /api/llm task=step ─► {grep pattern} | {read path start end} | {verdict + evidence[]}
                    tools run in the browser over the in-memory index; read can open any file in the tree on demand
   checkEvidence(): path exists? line in range? snippet really on that line (±2)?  ─► settle() verdict
LARP % = 1 − Σ weight·points / Σ weight     (proven 1, partial 0.5, unproven/contradicted 0)
```

- **Models:** open-weight models on Groq's OpenAI-compatible API: `openai/gpt-oss-120b` first, falling back to `llama-3.3-70b-versatile`, `gpt-oss-20b`, `qwen3-32b`, `llama-4-scout` on rate limits. JSON mode, temperature 0.1.
- **Not an open proxy:** the edge function (`api/llm.ts`) builds every prompt server-side; the browser only sends data (claim, file list, tool results), and inputs are size-capped.
- **Agent tools** (`src/tools.ts`): `grep` (case-insensitive regex, capped hits per file), `read` (numbered lines, max 70), `checkEvidence`, `settle`, `larpScore`. All pure functions with unit tests.
- **Frontend:** Vite + TypeScript, no framework. Runs the agent loop client-side so every grep/read streams into the visible "agent trace".

## Run locally

```bash
npm install
npm test                      # 9 unit tests
GROQ_API_KEY=gsk_... npx vercel dev   # app + /api/llm on http://localhost:3000
```

No server key? Paste your own free Groq key (console.groq.com) under **settings** in the app; it stays in your browser's localStorage. A GitHub token there lifts the 60 requests/hour limit.

## Limits (honest ones)

- Indexes at most 90 files / 1.8 MB, ranked toward `src/`, `api/`, configs; the auditor can still `read` any other file. Huge monorepos get a partial view.
- Static reading only: it can't prove runtime behaviour like "handles 10k req/s" and will say unproven rather than guess.
- An LLM judges whether code *implements* a claim. Citations are machine-checked, but the judgement is still a judgement. Read the receipts.

MIT licence.
