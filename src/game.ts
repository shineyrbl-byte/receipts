import { llm, pool } from './agent.ts';
import { loadRepo, fetchRaw, parseRepo, isIndexable, rankPaths, blobUrl, type Repo } from './github.ts';
import type { Files } from './tools.ts';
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

const PATIENCE = 3, TOTAL = 8;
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
let repo: Repo, files: Files, questions: Question[] = [];
let aiStats = { made: 0, kept: 0, rejected: [] as { q: string; why: string }[] };

function log(text: string, cls = '') { const li = document.createElement('li'); li.className = cls; li.textContent = text; $('log').appendChild(li); li.scrollIntoView({ block: 'nearest' }); }

async function build(target: string, daily: boolean) {
  const ref = parseRepo(target);
  if (!ref) throw new Error('Use owner/name or a github.com link.');
  show('s-load'); $('log').innerHTML = '';
  $('load-title').textContent = `${ref.owner}/${ref.name}`;
  log(`Opening github.com/${ref.owner}/${ref.name}…`);
  repo = await loadRepo(ref.owner, ref.name, store.get('gh') || undefined);
  files = new Map();
  const cand = rankPaths(repo.paths.filter(isIndexable)).slice(0, 70);
  let bytes = 0;
  await pool(cand, 8, async (p) => {
    if (bytes > 1_500_000) return;
    try { const t = await fetchRaw(repo, p); bytes += t.length; files.set(p, t.split('\n')); } catch { /* skip */ }
  });
  log(`Read ${files.size} files (${Math.round(bytes / 1024)} KB). The professor is flipping through them.`);

  const seed = daily ? `${today}:${repo.owner}/${repo.name}` : `${Date.now()}:${Math.random()}`;
  const r = rng(seed);
  aiStats = { made: 0, kept: 0, rejected: [] };

  // AI questions: 3 excerpts → professor writes 2 each → TA re-answers them blind → keep only agreeing + cited ones.
  const ai: Question[] = [];
  const ex = excerpts(files, r, 4);
  const key = gk.value.trim() || undefined;
  let aiDown = false;
  await pool(ex, 4, async (e) => {
    if (aiDown) return;
    log(`Professor reads ${e.path}:${e.start}-${e.start + e.lines.length - 1} and writes questions…`);
    try {
      const out = await llm({ task: 'quiz', repo: `${repo.owner}/${repo.name}`, path: e.path, excerpt: e.text, n: 2 }, key);
      const raw = Array.isArray(out?.questions) ? out.questions.slice(0, 3) : [];
      aiStats.made += raw.length;
      const chk = await llm({ task: 'check', repo: `${repo.owner}/${repo.name}`, path: e.path, excerpt: e.text, questions: raw.map((x: any) => ({ q: x.q, options: x.options })) }, key);
      const { kept, rejected } = vetQuestions(files, e.path, raw, Array.isArray(chk?.answers) ? chk.answers.map(Number) : null);
      kept.forEach((x) => ai.push(toQuestion(files, e.path, x, r, `ai${ai.length}`)));
      aiStats.kept += kept.length; aiStats.rejected.push(...rejected);
      log(`TA checked ${raw.length}: kept ${kept.length}${rejected.length ? `, threw out ${rejected.length} (${rejected.map((x) => x.why).join('; ')})` : ''}.`, rejected.length ? 'warn' : 'ok');
    } catch (err) {
      if ((err as any).code === 'no_key') { aiDown = true; log('No AI key: the TA will run a code-only viva. Add a free Groq key in settings for the full professor.', 'warn'); }
      else log(`Professor got distracted: ${(err as Error).message}`, 'warn');
    }
  });

  // Code-built questions fill the rest (and open the viva as a warm-up).
  const built: Question[] = [];
  for (let i = 0; built.length < TOTAL - Math.min(ai.length, 6) && i < 30; i++) {
    const q = (i % 2 ? blankQuestion : whereQuestion)(files, r, `b${i}`);
    if (q && !built.some((b) => b.code === q.code)) built.push(q);
  }
  const aiPick = shuffle(r, ai).slice(0, 6);
  questions = [...built.slice(0, 2), ...shuffle(r, [...aiPick, ...built.slice(2)])].slice(0, TOTAL);
  if (questions.length < 3) throw new Error('Not enough source code in that repo to run a viva. Try one with more code.');
  log(`Viva ready: ${questions.length} questions (${aiPick.length} by the AI professor, ${questions.length - aiPick.length} built from your code).`, 'ok');
  await new Promise((res) => setTimeout(res, 700));
}

// ---- playing --------------------------------------------------------------------------------------------
let qi = 0, score = 0, patience = PATIENCE, timer = 0, left = 0, limit = 0, answered = false;
let grid: string[] = [], dailyRun = false, currentTarget = '';

function hud() {
  $('hearts').innerHTML = Array.from({ length: PATIENCE }, (_, i) => `<span class="${i < patience ? '' : 'lost'}">☕</span>`).join('');
  $('score').textContent = String(score);
  $('qno').textContent = `${Math.min(qi + 1, questions.length)}/${questions.length}`;
}

function ask() {
  const q = questions[qi];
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
  say(qi === 0 ? 'calm' : 'hmm', qi === 0 ? 'So. You built this? Let\'s see.' : q.kind === 'ai' ? 'Explain this part of your code.' : 'Quick one.');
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
  const q = questions[qi];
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
  const a = $<HTMLAnchorElement>('rv-link'); a.href = blobUrl(repo, q.path, q.line); a.textContent = `${q.path}:${q.line} on GitHub ↗`;
  $('reveal').hidden = false;
  $('next').textContent = patience <= 0 ? 'Viva over →' : qi + 1 >= questions.length ? 'Get my grade →' : 'Next question →';
  $('next').focus({ preventScroll: true });
  requestAnimationFrame(() => $('reveal').scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
}

function next() {
  qi++;
  if (patience <= 0 || qi >= questions.length) return finish();
  ask();
}

function finish() {
  show('s-end');
  const right = grid.filter((g) => g === '🟩').length, wrong = grid.filter((g) => g === '🟥').length;
  const pct = Math.round(100 * right / questions.length);
  const g = grade(patience <= 0 ? Math.min(pct, 29) : pct);
  const larp = grid.length ? Math.round(100 * wrong / grid.length) : 0;
  $('g-letter').textContent = g.letter;
  $('g-note').textContent = patience <= 0 ? 'Thrown out of the viva. Three bluffs.' : g.note;
  $('g-repo').textContent = `${repo.owner}/${repo.name}`;
  $('g-score').textContent = String(score);
  $('g-larp').textContent = `${larp}%`;
  $('g-grid').textContent = grid.join('');
  $('g-ai').textContent = aiStats.made ? `AI professor wrote ${aiStats.made} questions; the TA's blind re-check and the citation check threw out ${aiStats.rejected.length}.` : 'Code-only viva (no AI key).';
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
  return `🧾 Receipts viva${dailyRun ? ` #${dayNo}` : ''}: ${repo.owner}/${repo.name}\nGrade ${$('g-letter').textContent} · ${score} pts · LARP ${$('g-larp').textContent}\n${grid.join('')}\n${location.origin}${dailyRun ? '' : `/?repo=${repo.owner}/${repo.name}`}`;
}

async function start(target: string, daily: boolean) {
  $('err').hidden = true;
  dailyRun = daily; currentTarget = target;
  qi = 0; score = 0; patience = PATIENCE; grid = [];
  try {
    await build(target, daily);
    show('s-play'); ask();
  } catch (e) {
    show('s-start');
    $('err').hidden = false; $('err').textContent = (e as Error).message;
  }
}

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
  if (!answered && /^[0-4]$/.test(e.key)) { const n = Number(e.key); if (n === 0) answer(-1); else if (n <= questions[qi].options.length) answer(n - 1); }
  else if (answered && e.key === 'Enter') { e.preventDefault(); next(); }
});
const q = new URLSearchParams(location.search).get('repo');
if (q) { $<HTMLInputElement>('repo').value = q; start(q, false); }
