# 🧾 Receipts: the viva game

**Can you defend your own code?** An AI professor reads a real GitHub repo and grills you on it. Every answer is checked against the actual lines. Bluffing costs a strike; "I don't know" doesn't. The more you LARP, the less you pass.

▶️ **Play: https://receipts-rho-one.vercel.app** · Built from this blank repo during LARPATHON (Dec 22, 2026, 11:45–18:00 IST).

## The real problem

I ship fast with AI. Then a viva, a lab eval or an interview asks *"walk me through this function"* about my own repo, and I freeze. I LARP as the author: I nod, I bluff, I guess. Everyone in my batch does it.

What actually works is boring: read your own code until you can explain it, and when you don't know, **say so** instead of bluffing, because a confident wrong answer burns more trust than an honest "I don't know". The game makes you feel the first part (a timer, a professor staring at you, your own code on screen) and rewards the second part.

## How to play

1. Pick **Daily viva #N** (same repo for everyone today) or **defend your own repo** (`owner/name`).
2. The professor opens with a jab about something really in the repo, then asks **8 timed questions**: 2 warm-ups built from the code straight away, then up to 6 that the AI writes from real excerpts while you play.
3. Answer with 1–4, or 0 for **"I don't know"**. After every answer you get the **receipt**: the real lines from the repo with the answer line highlighted, linked to GitHub.
4. You get a letter grade (A to E, BITS-style), a title (from *The Actual Author* to *Escorted Out by Security*), a LARP % and a shareable emoji grid. Daily runs build a streak.

### Scoring

| Answer | Points | Patience |
|---|---|---|
| 🟩 Right | +100, plus up to +50 for speed | – |
| ⬜ "I don't know" / time out | 0 | – |
| 🟥 Wrong (a bluff) | −50 | −1 ☕ |

Every third right answer in a row adds a **+50 streak bonus**. The **final question** comes from an external examiner and counts **double**, both ways.

**Swear on it** (S): if you're sure, swear before you answer. Right doubles the points, wrong costs two coffees.

**Challenge a friend:** copies a link with the same repo, warm-ups and surprise, and your score to beat. (The AI writes its questions fresh, so those can differ. Scores in links are on the honour system.)

**Excuses:** you get three, once each, for 25 points apiece. *"It works on my machine"* removes two wrong answers, *"My laptop is updating"* adds up to 15 seconds, and *"My teammate wrote that"* swaps the question.

**Pick your professor:** The Classic, The Nice One (not angry, just disappointed) or The Founder. Same rules, different damage.

**One surprise per viva:** a power cut you read through by torchlight, a coughing TA, a coffee refill or a phone call. None of them can cost you points, and a daily viva has the same one for everyone.

Run out of coffee (you start with three) and you're thrown out of the viva (grade capped at E). LARP % = bluffs / questions answered. Grade = share of questions right: A ≥ 90, A- ≥ 75, B ≥ 60, C ≥ 45, D ≥ 30, else E.

## The twist

It's your **own** code, or a real repo, not trivia. The game generates a fresh viva for **any public GitHub repo**, so it's endlessly replayable, and it doubles as actual revision before a real viva or interview. And it punishes LARPing (bluffs) harder than ignorance, which is the lesson.

## AI mode: how puzzles are made and checked

```
repo ─► GitHub API (2 calls) + raw files: up to 70 most telling source files
     ├─► code-built questions (no AI): "Which file is this line from?" and "Finish your own line" (blanked identifier)
     │     correct by construction: the answer key is the real file / the real identifier
     └─► 4 excerpts (~55 lines, each starting at a function/class declaration)
           ├─ Professor (LLM): writes 2 MCQs per excerpt + the line number and exact text that proves the answer
           ├─ Citation check (code): that text must really be on that line (±2) of that file, or the question is dropped
           └─ Blind TA (second LLM call): re-answers each question from the excerpt without seeing the key;
              if it picks a different option (or says "ambiguous"), the question is dropped
```

Only questions that pass **both** checks are asked. This runs in the background during the warm-ups, and a line under the question shows what the TA kept and binned; if the AI is slow, code-built questions fill in. Options are shuffled client-side (models like putting the answer first). Daily vivas seed the RNG with the date and repo, so everyone gets the same repo and code-built questions.

- **Free models:** open-weight `openai/gpt-oss-120b` on Groq's free tier (JSON mode, temp 0.1), falling back to `llama-3.3-70b-versatile`, `gpt-oss-20b`, `qwen3-32b`, `llama-4-scout` on rate limits.
- **Not an open proxy:** `api/llm.ts` (Vercel edge function) builds every prompt itself; the browser only sends code excerpts and questions, size-capped.
- **No key?** The game still runs as a code-only viva (the code-built questions). Players can paste their own free Groq key in Settings.

## Bonus: README audit

`/audit.html` runs the original Receipts auditor: it extracts every claim from a README and sends a tool-using agent (`grep` / `read`) into the code to prove or disprove each one, with machine-checked file:line citations.

## Run locally

```bash
npm install
npm test                                  # 16 unit tests (tools, citation checks, quiz engine, scoring)
GROQ_API_KEY=gsk_... npx vercel dev       # game + /api/llm on http://localhost:3000
```

Stack: Vite + TypeScript (no framework), Vercel edge function, GitHub REST + raw.githubusercontent.com, Groq.

## Known limits

- Public repos only; GitHub allows 60 unauthenticated API requests/hour per player (each viva uses 2).
- Reads at most 70 files / 1.5 MB, ranked toward `src/`, `api/` and declarations; huge monorepos get a partial view.
- The blind TA uses the same model family as the professor, so a shared misconception could slip through both; the citation check and the receipt shown after every answer are there so you can see for yourself.
- Repos with very little code (< 4 source files) can't fill a full viva.

MIT licence.
