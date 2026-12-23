import { llm, pool } from './agent.ts';
import { loadRepo, fetchRaw, parseRepo, isIndexable, rankPaths, blobUrl, type Repo } from './github.ts';
import type { Files } from './tools.ts';
import { roasts, FALLBACK } from './roast.ts';
import { rng, whereQuestion, blankQuestion, excerpts, vetQuestions, toQuestion, grade, points, shuffle, type Question } from './quiz.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const show = (id: string) => document.querySelectorAll<HTMLElement>('.screen').forEach((s) => (s.hidden = s.id !== id));

// Daily viva: everyone gets the same repo (and the same code-built questions) on the same day.
const DAILY = ['pmndrs/zustand', 'karpathy/minGPT', 'sindresorhus/ky', 'psf/requests', 'pallets/flask', 'expressjs/express', 'axios/axios', 'pallets/click', 'tiangolo/typer', 'honojs/hono'];
const today = new Date().toISOString().slice(0, 10);
const dayNo = Math.floor((Date.parse(today) - Date.parse('2026-12-22')) / 86_400_000) + 1;
const dailyRepo = DAILY[((dayNo % DAILY.length) + DAILY.length) % DAILY.length];
$('daily-repo').textContent = dailyRepo;
$('day-no').textContent = String(dayNo);

const PATIENCE = 3, TOTAL = 8, MAX_AI = 6;
const store = { get: (k: string) => localStorage.getItem(`receipts.${k}`), set: (k: string, v: string) => localStorage.setItem(`receipts.${k}`, v) };
const gk = $<HTMLInputElement>('gk');
gk.value = store.get('groq') ?? '';
gk.onchange = () => store.set('groq', gk.value.trim());
const renderStats = () => { $('stats').textContent = `Streak ${store.get('streak') ?? 0} · best ${store.get('best') ?? '-'} · vivas ${store.get('played') ?? 0}`; };
renderStats();

// ---- professor -------------------------------------------------------------------------------------------
const FACE = { calm: '🧑‍🏫', hmm: '🤨', pleased: '😌', angry: '😤', shocked: '😳', done: '📝' };
const LINES = {
  right: ['Hm. Correct.', 'Fine. You did read it.', 'Lucky, or you know it. Next.', 'Correct. Don\'t get comfortable.', 'Good. That one was yours.'],
  wrong: ['Interesting. That is not what your code does.', 'You wrote this? Really?', 'Confidently wrong. My favourite.', 'That\'s a bluff. I have the receipts.', 'Wrong. And you sounded so sure.'],
  idk: ['Honest. I respect that more than a bluff.', 'At least you\'re not LARPing.', 'Noted. Read it tonight.', 'Better than guessing. Moving on.'],
  timeout: ['Silence is also an answer. A bad one.', 'Time. Next question.', 'I\'ll take that as "no idea".'],
};
const say = (mood: keyof typeof FACE, text: string) => { $('face').textContent = FACE[mood]; $('says').textContent = text; $('face').classList.remove('bump'); void $('face').offsetWidth; $('face').classList.add('bump'); };
const any = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

// ---- building the viva -----------------------------------------------------------------------------------
// The player never waits for the AI: code-built questions are ready as soon as the files are, so the viva opens with
// those while the professor and TA write and vet the AI questions in the background.
type Loaded = { repo: Repo; files: Files; kb: number };
type Viva = Loaded & {
  built: Question[]; ai: Question[]; asked: Question[]; aiAsked: number; roast: string;
  stats: { made: number; rejected: number; noKey: boolean }; pending: boolean; done: Promise<void>; wake: () => void; ready: Promise<void>;
};
let viva: Viva, runId = 0;

function log(text: string, cls = '') { const li = document.createElement('li'); li.className = cls; li.textContent = text; $('log').appendChild(li); li.scrollIntoView({ block: 'nearest' }); }

const cache = new Map<string, Promise<Loaded>>();
/** Load a repo's files once per visit, so a preload or a rematch is instant. */
function load(target: string): Promise<Loaded> {
  const ref = parseRepo(target);
  if (!ref) return Promise.reject(new Error('Use owner/name or a github.com link.'));
  const id = `${ref.owner}/${ref.name}`.toLowerCase();
  let p = cache.get(id);
  if (!p) {
    p = (async () => {
      const repo = await loadRepo(ref.owner, ref.name, store.get('gh') || undefined);
      const got = new Map<string, string[]>();
      const cand = rankPaths(repo.paths.filter(isIndexable)).slice(0, 70);
      let bytes = 0;
      await pool(cand, 16, async (path) => {
        if (bytes > 1_500_000) return;
        try { const t = await fetchRaw(repo, path); bytes += t.length; got.set(path, t.split('\n')); } catch { /* skip */ }
      });
      // Downloads finish in any order; restore the ranked order so a seeded (daily) viva is the same for everyone.
      const files: Files = new Map(cand.filter((path) => got.has(path)).map((path) => [path, got.get(path)!]));
      return { repo, files, kb: Math.round(bytes / 1024) };
    })();
    cache.set(id, p);
    p.catch(() => cache.delete(id));
  }
  return p;
}

const ticker = (v: Viva, text: string) => { if (v === viva) $('ticker').textContent = text; };

/** Professor writes 2 questions per excerpt → TA re-answers them blind → keep only agreeing + cited ones. */
async function writeAiQuestions(v: Viva, ex: ReturnType<typeof excerpts>, r: () => number) {
  const key = gk.value.trim() || undefined;
  const name = `${v.repo.owner}/${v.repo.name}`;
  await pool(ex, 4, async (e) => {
    if (v.stats.noKey) return;
    try {
      const out = await llm({ task: 'quiz', repo: name, path: e.path, excerpt: e.text, n: 2 }, key);
      const raw = Array.isArray(out?.questions) ? out.questions.slice(0, 3) : [];
      const chk = await llm({ task: 'check', repo: name, path: e.path, excerpt: e.text, questions: raw.map((x: any) => ({ q: x.q, options: x.options })) }, key);
      const { kept, rejected } = vetQuestions(v.files, e.path, raw, Array.isArray(chk?.answers) ? chk.answers.map(Number) : null);
      kept.forEach((x) => v.ai.push(toQuestion(v.files, e.path, x, r, `ai${v.stats.made}-${v.ai.length}`)));
      v.stats.made += raw.length; v.stats.rejected += rejected.length;
      ticker(v, `📖 ${e.path}: professor wrote ${raw.length}, TA kept ${kept.length}${rejected.length ? `, binned ${rejected.length}` : ''}.`);
      v.wake();
    } catch (err) {
      if ((err as any).code === 'no_key') { v.stats.noKey = true; ticker(v, 'No AI key: the TA is running a code-only viva. Add a free Groq key in Settings for the full professor.'); }
      else ticker(v, `Professor got distracted: ${(err as Error).message}`);
    }
  });
}

async function build(target: string, daily: boolean): Promise<Viva> {
  const ref = parseRepo(target);
  if (!ref) throw new Error('Use owner/name or a github.com link.');
  show('s-load'); $('log').innerHTML = ''; $('ticker').textContent = '';
  $('load-title').textContent = `${ref.owner}/${ref.name}`;
  log('The professor is putting on reading glasses.');
  const loaded = await load(target);
  log(`Read ${loaded.files.size} files (${loaded.kb} KB). The professor sighed twice.`);

  const r = rng(daily ? `${today}:${loaded.repo.owner}/${loaded.repo.name}` : `${Date.now()}:${Math.random()}`);
  const jabs = roasts(loaded.files, loaded.repo.truncated ? null : loaded.repo.paths);
  const v: Viva = { ...loaded, built: [], ai: [], asked: [], aiAsked: 0, roast: jabs[0] ?? FALLBACK, stats: { made: 0, rejected: 0, noKey: false }, pending: true, done: Promise.resolve(), wake: () => {}, ready: Promise.resolve() };
  // All seeded picks happen before any AI call, so its timing can't change a daily viva's code-built questions.
  for (let i = 0; v.built.length < TOTAL && i < 40; i++) {
    const q = (i % 2 ? blankQuestion : whereQuestion)(v.files, r, `b${i}`);
    if (q && !v.built.some((b) => b.code === q.code)) v.built.push(q);
  }
  const ex = excerpts(v.files, r, 4);
  viva = v;
  const arm = () => { v.ready = new Promise((res) => { v.wake = () => { res(); arm(); }; }); };
  arm();
  ticker(v, '📖 The professor is reading ahead and writing harder questions…');
  v.done = writeAiQuestions(v, ex, r).finally(() => { v.pending = false; v.wake(); });
  if (v.built.length < 3) { // tiny repo: the AI has to carry it, so this one does wait
    log('Not much code here. The professor has to write every question…');
    await v.done;
    if (v.built.length + v.ai.length < 3) throw new Error('Not enough source code in that repo to run a viva. Try one with more code.');
  }
  return v;
}

/** Two warm-ups, then AI questions (max 6) as they become ready; code-built ones fill any gap. Null = viva over. */
async function draw(v: Viva): Promise<Question | null> {
  if (v.asked.length >= TOTAL) return null;
  for (;;) {
    let q: Question | undefined;
    if (v.asked.length < 2) q = v.built.shift();
    if (!q && v.aiAsked < MAX_AI) { q = v.ai.shift(); if (q) v.aiAsked++; }
    q ??= v.built.shift();
    if (q) { v.asked.push(q); return q; }
    if (!v.pending || v.aiAsked >= MAX_AI) return null;
    say('hmm', 'One moment. I am writing something unpleasant.');
    await v.ready;
  }
}
/** How many questions this viva will have, as far as we know now. */
const total = (v: Viva) => (v.pending ? TOTAL : Math.min(TOTAL, v.asked.length + v.built.length + Math.min(v.ai.length, MAX_AI - v.aiAsked)));

// ---- playing --------------------------------------------------------------------------------------------
let current: Question, advancing = false, score = 0, patience = PATIENCE, timer = 0, left = 0, limit = 0, answered = false;
let grid: string[] = [], dailyRun = false, currentTarget = '';

function hud() {
  $('hearts').innerHTML = Array.from({ length: PATIENCE }, (_, i) => `<span class="${i < patience ? '' : 'lost'}">☕</span>`).join('');
  $('score').textContent = String(score);
  $('qno').textContent = `${viva.asked.length}/${total(viva)}`;
}

function ask(q: Question) {
  current = q;
  const first = viva.asked.length === 1;
  answered = false;
  hud();
  $('reveal').hidden = true;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  $('q-kind').textContent = q.kind === 'ai' ? `AI professor · ${q.path}` : q.kind === 'where' ? 'Warm-up · where is it?' : 'Warm-up · finish the line';
  $('q-text').textContent = q.q;
  $('q-code').hidden = !q.code;
  $('q-code').textContent = q.code ?? '';
  $('opts').innerHTML = q.options.map((o, i) => `<button class="opt" data-i="${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button>`).join('')
    + `<button class="opt idk" data-i="-1"><kbd>0</kbd><span>I don't know (no strike)</span></button>`;
  $('opts').querySelectorAll<HTMLButtonElement>('.opt').forEach((b) => (b.onclick = () => answer(Number(b.dataset.i))));
  say(first ? 'calm' : 'hmm', first ? viva.roast : q.kind === 'ai' ? 'Explain this part of your code.' : 'Quick one.');
  if (location.hash === '#demo') document.body.dataset.answer = String(q.answer); // lets the demo-video recorder play a scripted run
  limit = q.kind === 'ai' ? 30 : 20; left = limit;
  clearInterval(timer);
  const bar = $('timebar');
  bar.style.transition = 'none'; bar.style.width = '100%'; void bar.offsetWidth;
  bar.style.transition = `width ${limit}s linear`; bar.style.width = '0%';
  timer = window.setInterval(() => { left -= 0.25; if (left <= 0) answer(-2); }, 250);
}

function answer(i: number) {
  if (answered) return;
  answered = true; clearInterval(timer);
  const q = current;
  const outcome = i === -2 ? 'timeout' : i === -1 ? 'idk' : i === q.answer ? 'right' : 'wrong';
  const p = points(outcome, left, limit);
  score += p;
  if (outcome === 'wrong') patience--;
  grid.push(outcome === 'right' ? '🟩' : outcome === 'wrong' ? '🟥' : '⬜');
  $('timebar').style.transition = 'none';
  $('opts').querySelectorAll<HTMLButtonElement>('.opt').forEach((b) => {
    const k = Number(b.dataset.i); b.disabled = true;
    if (k === q.answer) b.classList.add('right'); else if (k === i) b.classList.add('wrong');
  });
  const mood = outcome === 'right' ? 'pleased' : outcome === 'wrong' ? (patience <= 0 ? 'angry' : 'shocked') : 'hmm';
  say(mood, any(LINES[outcome]));
  hud();
  // the receipt: the real lines from the repo, with the answer line marked
  const w = q.window;
  $('rv-head').innerHTML = `<b>${outcome === 'right' ? `+${p}` : outcome === 'wrong' ? `${p} · bluff` : '0'}</b> ${esc(q.explain)}`;
  $('rv-code').innerHTML = w.lines.map((l, k) => `<div class="${w.start + k === q.line ? 'hit' : ''}"><i>${w.start + k}</i>${esc(l) || ' '}</div>`).join('');
  const a = $<HTMLAnchorElement>('rv-link'); a.href = blobUrl(viva.repo, q.path, q.line); a.textContent = `${q.path}:${q.line} on GitHub ↗`;
  $('reveal').hidden = false;
  $('next').textContent = patience <= 0 ? 'Viva over →' : viva.asked.length >= total(viva) ? 'Get my grade →' : 'Next question →';
  $('next').focus({ preventScroll: true });
  requestAnimationFrame(() => $('reveal').scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
}

async function next() {
  if (advancing) return;
  if (patience <= 0) return finish();
  advancing = true;
  const q = await draw(viva);
  advancing = false;
  if (q) ask(q); else finish();
}

function finish() {
  show('s-end');
  const right = grid.filter((g) => g === '🟩').length, wrong = grid.filter((g) => g === '🟥').length;
  const pct = Math.round(100 * right / Math.max(1, grid.length));
  const g = grade(patience <= 0 ? Math.min(pct, 29) : pct);
  const larp = grid.length ? Math.round(100 * wrong / grid.length) : 0;
  $('g-letter').textContent = g.letter;
  $('g-note').textContent = patience <= 0 ? 'Thrown out of the viva. Three bluffs.' : g.note;
  $('g-repo').textContent = `${viva.repo.owner}/${viva.repo.name}`;
  $('g-score').textContent = String(score);
  $('g-larp').textContent = `${larp}%`;
  $('g-grid').textContent = grid.join('');
  $('g-ai').textContent = viva.stats.made ? `AI professor wrote ${viva.stats.made} questions; the TA's blind re-check and the citation check threw out ${viva.stats.rejected}.` : viva.stats.noKey ? 'Code-only viva (no AI key).' : viva.pending ? 'You were out before the AI professor finished writing.' : 'Code-only viva (the AI professor was unavailable).';
  const played = Number(store.get('played') ?? 0) + 1; store.set('played', String(played));
  if (dailyRun && store.get('lastDaily') !== today) {
    const y = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    store.set('streak', String(store.get('lastDaily') === y ? Number(store.get('streak') ?? 0) + 1 : 1));
    store.set('lastDaily', today);
  }
  if (score > Number(store.get('best') ?? -1e9)) store.set('best', String(score));
  renderStats();
  say('done', '');
}

function shareText() {
  return `🧾 Receipts viva${dailyRun ? ` #${dayNo}` : ''}: ${viva.repo.owner}/${viva.repo.name}\nGrade ${$('g-letter').textContent} · ${score} pts · LARP ${$('g-larp').textContent}\n${grid.join('')}\n${location.origin}${dailyRun ? '' : `/?repo=${viva.repo.owner}/${viva.repo.name}`}`;
}

async function start(target: string, daily: boolean) {
  const run = ++runId;
  $('err').hidden = true;
  dailyRun = daily; currentTarget = target;
  score = 0; patience = PATIENCE; grid = [];
  try {
    const v = await build(target, daily);
    const q = await draw(v);
    if (run !== runId || !q) return;
    show('s-play'); ask(q);
  } catch (e) {
    if (run !== runId) return;
    show('s-start');
    $('err').hidden = false; $('err').textContent = (e as Error).message;
  }
}

// ---- cold open: one click teaches the only rule that matters ------------------------------------------------
const OPENERS: Record<string, { mood: keyof typeof FACE; says: string; bluff: boolean; rule: string }> = {
  all: { mood: 'angry', bluff: true, says: 'Every line. Wonderful. Recite line 40.', rule: 'That was a bluff. In the viva it costs 50 points and one ☕. Three and you\'re thrown out.' },
  bit: { mood: 'hmm', bluff: true, says: 'It helped "a bit". The way the sea is a bit wet.', rule: 'Still a bluff. In the viva it costs 50 points and one ☕. Three and you\'re thrown out.' },
  idk: { mood: 'pleased', bluff: false, says: 'An honest student. I should have you framed.', rule: '"I don\'t know" costs nothing. Remember that when the timer is running.' },
};
document.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((b) => (b.onclick = () => {
  const o = OPENERS[b.dataset.open!];
  $('open-face').textContent = FACE[o.mood];
  $('open-face').classList.remove('bump'); void $('open-face').offsetWidth; $('open-face').classList.add('bump');
  $('open-says').textContent = o.says; $('open-says').classList.add('reply');
  $('open-rule').textContent = `${o.bluff ? '🟥' : '⬜'} ${o.rule}`;
  $('open-rule').className = `open-rule ${o.bluff ? 'bad' : 'good'}`;
  document.querySelectorAll<HTMLElement>('[data-open]').forEach((x) => x.classList.toggle('picked', x === b));
  load(dailyRepo).catch(() => { /* the real start reports errors */ }); // likely next click, so have it ready
}));

// ---- wiring ---------------------------------------------------------------------------------------------
$<HTMLFormElement>('form').onsubmit = (ev) => { ev.preventDefault(); start($<HTMLInputElement>('repo').value, false); };
$('daily').onclick = () => start(dailyRepo, true);
document.querySelectorAll<HTMLButtonElement>('[data-ex]').forEach((b) => (b.onclick = () => start(b.dataset.ex!, false)));
$('next').onclick = next;
$('again').onclick = () => start(currentTarget, false);
$('home').onclick = () => { show('s-start'); };
$('share').onclick = () => { navigator.clipboard.writeText(shareText()); $('share').textContent = 'Copied ✓'; setTimeout(() => ($('share').textContent = 'Copy result'), 1500); };
document.addEventListener('keydown', (e) => {
  if ($('s-play').hidden || (e.target as HTMLElement).tagName === 'INPUT') return;
  if (!answered && /^[0-4]$/.test(e.key)) { const n = Number(e.key); if (n === 0) answer(-1); else if (n <= current.options.length) answer(n - 1); }
  else if (answered && e.key === 'Enter') { e.preventDefault(); next(); }
});
const q = new URLSearchParams(location.search).get('repo');
if (q) { $<HTMLInputElement>('repo').value = q; start(q, false); }
