import { llm, pool } from './agent.ts';
import { loadRepo, fetchRaw, parseRepo, isIndexable, rankPaths, blobUrl, type Repo } from './github.ts';
import type { Files } from './tools.ts';
import { roasts, FALLBACK } from './roast.ts';
import { SWEAR, canSwear, challengeUrl, readChallenge, rivalry, secret, type Challenge, LINES, PROFS, EVENTS, ALL_TITLES, planEvent, type ProfId, type EventId, EXCUSES, EXCUSE_COST, deck, twoWrong, streakBonus, title, type ExcuseId, type Title } from './fun.ts';
import { play, isMuted, setMuted } from './sound.ts';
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
const FACE = { calm: '🧑‍🏫', hmm: '🤨', pleased: '😌', angry: '😤', shocked: '😳', done: '📝', external: '🕵️' };
const say = (mood: keyof typeof FACE, text: string) => { $('face').textContent = FACE[mood]; $('says').textContent = text; $('face').classList.remove('bump'); void $('face').offsetWidth; $('face').classList.add('bump'); };
const line = deck();
let prof: ProfId = (store.get('prof') ?? '') in PROFS ? (store.get('prof') as ProfId) : 'classic';
const lines = () => ({ ...LINES, ...PROFS[prof].lines });
function setProf(id: ProfId) {
  prof = id; store.set('prof', id); FACE.calm = PROFS[id].face;
  $('profs').innerHTML = (Object.keys(PROFS) as ProfId[]).map((k) => `<button type="button" data-prof="${k}" aria-pressed="${k === id}"><span>${PROFS[k].face}</span><b>${PROFS[k].name}</b><small>${PROFS[k].blurb}</small></button>`).join('');
  $('profs').querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => { setProf(b.dataset.prof as ProfId); $('open-face').textContent = FACE.calm; play('excuse'); $('profs').querySelector<HTMLButtonElement>('[aria-pressed=true]')!.focus(); }));
  $('open-face').textContent = FACE.calm;
}
setProf(prof);

const collected = (): Set<string> => { try { return new Set(JSON.parse(store.get('titles') ?? '[]')); } catch { return new Set(); } };
function renderShelf() {
  const have = collected();
  $('shelf').innerHTML = `<span>Titles collected ${ALL_TITLES.filter((t) => have.has(t.title)).length}/${ALL_TITLES.length}</span>` + ALL_TITLES.map((t) => have.has(t.title) ? `<i title="${esc(t.title)}">${t.emoji}</i>` : '<i class="locked" title="Still locked">?</i>').join('');
}
renderShelf();

// ---- building the viva -----------------------------------------------------------------------------------
// The player never waits for the AI: code-built questions are ready as soon as the files are, so the viva opens with
// those while the professor and TA write and vet the AI questions in the background.
type Loaded = { repo: Repo; files: Files; kb: number };
type Viva = Loaded & {
  seed: string; event: { at: number; id: EventId }; built: Question[]; ai: Question[]; asked: Question[]; aiAsked: number; roast: string;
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

async function build(target: string, daily: boolean, fixedSeed?: string): Promise<Viva> {
  const ref = parseRepo(target);
  if (!ref) throw new Error('Use owner/name or a github.com link.');
  show('s-load'); $('log').innerHTML = ''; $('ticker').textContent = '';
  $('load-title').textContent = `${ref.owner}/${ref.name}`;
  log('The professor is putting on reading glasses.');
  const loaded = await load(target);
  log(`Read ${loaded.files.size} files (${loaded.kb} KB). The professor sighed twice.`);

  const seed = fixedSeed ?? (daily ? `${today}:${loaded.repo.owner}/${loaded.repo.name}` : `${Date.now()}:${Math.random()}`);
  const r = rng(seed);
  if (`${loaded.repo.owner}/${loaded.repo.name}`.toLowerCase() === 'shineyrbl-byte/receipts') log('Wait. This is my own source code. I feel exposed.');
  const jabs = roasts(loaded.files, loaded.repo.truncated ? null : loaded.repo.paths);
  const v: Viva = { ...loaded, seed, event: planEvent(rng(`${seed}:event`)), built: [], ai: [], asked: [], aiAsked: 0, roast: jabs[0] ?? FALLBACK, stats: { made: 0, rejected: 0, noKey: false }, pending: true, done: Promise.resolve(), wake: () => {}, ready: Promise.resolve() };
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
/** A spare question for "My teammate wrote that". It replaces the current one, so the viva doesn't get longer. */
function spare(v: Viva): Question | undefined {
  const q = v.built.shift() ?? (v.aiAsked < MAX_AI ? v.ai.shift() : undefined);
  if (q?.kind === 'ai') v.aiAsked++;
  if (q) v.asked[v.asked.length - 1] = q;
  return q;
}
const hasSpare = (v: Viva) => v.built.length > 0 || (v.ai.length > 0 && v.aiAsked < MAX_AI);
/** How many questions this viva will have, as far as we know now. */
const total = (v: Viva) => (v.pending ? TOTAL : Math.min(TOTAL, v.asked.length + v.built.length + Math.min(v.ai.length, MAX_AI - v.aiAsked)));

// ---- playing --------------------------------------------------------------------------------------------
let current: Question, advancing = false, score = 0, patience = PATIENCE, timer = 0, left = 0, limit = 0, answered = false;
let grid: string[] = [], dailyRun = false, currentTarget = '';
let streak = 0, final = false, heckled = 0, excusesLeft = new Set<ExcuseId>(), result: Title;
let sworn = false, rival: Challenge | null = null;

function hud() {
  $('hearts').innerHTML = Array.from({ length: PATIENCE }, (_, i) => `<span class="${i < patience ? '' : 'lost'}">☕</span>`).join('');
  $('score').textContent = String(score);
  $('rival').textContent = rival ? ` / ${rival.beat} to beat` : '';
  $('qno').textContent = `${viva.asked.length}/${total(viva)}`;
}

function runTimer() {
  const bar = $('timebar');
  bar.style.transition = 'none'; bar.style.width = `${100 * left / limit}%`; void bar.offsetWidth;
  bar.style.transition = `width ${left}s linear`; bar.style.width = '0%';
  clearInterval(timer);
  timer = window.setInterval(() => {
    left -= 0.25;
    if (left <= 0) return answer(-2);
    if (heckled < 1 && left <= limit / 2) { heckled = 1; say(final ? 'external' : 'hmm', line(lines().half)); }
    if (heckled < 2 && left <= 5) { heckled = 2; say(final ? 'external' : 'hmm', line(lines().hurry)); }
    if (left <= 5 && Number.isInteger(left)) play('tick');
  }, 250);
}

let hinted = false, lightsOn = 0;
const torch = (e: PointerEvent) => { $('dark').style.setProperty('--x', `${e.clientX}px`); $('dark').style.setProperty('--y', `${e.clientY}px`); };
function lights() { clearTimeout(lightsOn); $('dark').hidden = true; document.removeEventListener('pointermove', torch); document.removeEventListener('pointerdown', torch); }

/** The viva's one surprise. */
function surprise() {
  let id = viva.event.id;
  if (id === 'refill' && patience >= PATIENCE) id = 'phone'; // nothing to refill
  if (id === 'refill') { patience++; hud(); renderSwear(); }
  if (id === 'phone') { limit += 10; left = limit; runTimer(); }
  if (id === 'hint') {
    hinted = true;
    const b = document.querySelector<HTMLButtonElement>(`.opt[data-i="${twoWrong(current.options.length, current.answer)[0]}"]`)!;
    b.disabled = true; b.classList.add('gone'); renderExcuses();
  }
  if (id === 'blackout') {
    const box = $('q-text').getBoundingClientRect();
    $('dark').style.setProperty('--x', `${box.left + 120}px`); $('dark').style.setProperty('--y', `${box.top + 20}px`);
    $('dark').hidden = false;
    document.addEventListener('pointermove', torch); document.addEventListener('pointerdown', torch);
    lightsOn = window.setTimeout(lights, 8000); // always comes back, so nobody loses a question to it
  }
  $('event').textContent = EVENTS[id].banner; $('event').hidden = false;
  say('hmm', EVENTS[id].says); play(id === 'blackout' ? 'final' : 'excuse');
}

function renderSwear() {
  const b = $<HTMLButtonElement>('swear');
  b.disabled = answered || !canSwear(patience);
  b.setAttribute('aria-pressed', String(sworn));
  b.innerHTML = sworn ? '<b>🤞 Under oath.</b> Right: points ×2 · wrong: two ☕' : canSwear(patience) ? '<b><kbd>S</kbd> Swear on it?</b> Right: points ×2 · wrong: two ☕' : '<b>Swear on it?</b> You need two ☕ to swear on';
  document.body.classList.toggle('sworn', sworn && !answered);
}
function swear() {
  if (answered || !canSwear(patience)) return;
  sworn = !sworn;
  if (sworn) { say(final ? 'external' : 'shocked', line(SWEAR.on)); play('final'); }
  renderSwear();
}

function renderExcuses() {
  $('excuses').innerHTML = (Object.keys(EXCUSES) as ExcuseId[]).map((id) => {
    const e = EXCUSES[id];
    const off = answered || !excusesLeft.has(id) || (id === 'teammate' && !hasSpare(viva)) || (id === 'machine' && hinted);
    return `<button data-excuse="${id}" class="${excusesLeft.has(id) ? '' : 'used'}" ${off ? 'disabled' : ''}><b><kbd>${e.key}</kbd> "${e.label}"</b><small>${e.does}</small></button>`;
  }).join('');
  $('excuses').querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => excuse(b.dataset.excuse as ExcuseId)));
}

function excuse(id: ExcuseId) {
  if (answered || !excusesLeft.has(id) || (id === 'teammate' && !hasSpare(viva)) || (id === 'machine' && hinted)) return;
  excusesLeft.delete(id);
  score -= EXCUSE_COST;
  play('excuse');
  if (id === 'machine') twoWrong(current.options.length, current.answer).forEach((i) => { const b = document.querySelector<HTMLButtonElement>(`.opt[data-i="${i}"]`)!; b.disabled = true; b.classList.add('gone'); });
  if (id === 'update') { left = Math.min(limit, left + 15); heckled = 0; runTimer(); }
  if (id === 'teammate') ask(spare(viva)!, true);
  say(final ? 'external' : 'hmm', EXCUSES[id].reply);
  hud(); renderExcuses();
}

function ask(q: Question, swapped = false) {
  current = q;
  const first = viva.asked.length === 1;
  answered = false; heckled = 0; hinted = false; sworn = false; lights(); $('event').hidden = true;
  if (!swapped) final = viva.asked.length > 1 && viva.asked.length >= total(viva);
  document.body.classList.toggle('final', final);
  hud(); renderExcuses(); renderSwear();
  $('reveal').hidden = true;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  $('q-kind').textContent = (final ? 'Final question ×2 · ' : '') + (q.kind === 'ai' ? `AI professor · ${q.path}` : q.kind === 'where' ? 'Warm-up · where is it?' : 'Warm-up · finish the line');
  $('q-text').textContent = q.q;
  $('q-code').hidden = !q.code;
  $('q-code').textContent = q.code ?? '';
  $('opts').innerHTML = q.options.map((o, i) => `<button class="opt" data-i="${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button>`).join('')
    + `<button class="opt idk" data-i="-1"><kbd>0</kbd><span>I don't know (no strike)</span></button>`;
  $('opts').querySelectorAll<HTMLButtonElement>('.opt').forEach((b) => (b.onclick = () => answer(Number(b.dataset.i))));
  if (final) { say('external', lines().final); if (!swapped) play('final'); }
  else say(first ? 'calm' : 'hmm', first ? viva.roast : line(q.kind === 'ai' ? lines().askAi : lines().askCode));
  if (location.hash === '#demo') document.body.dataset.answer = String(q.answer); // lets the demo-video recorder play a scripted run
  limit = q.kind === 'ai' ? 30 : 20; left = limit;
  runTimer();
  if (!swapped && !final && viva.asked.length === viva.event.at) surprise();
}

function answer(i: number) {
  if (answered) return;
  answered = true; clearInterval(timer); lights();
  const q = current;
  const outcome = i === -2 ? 'timeout' : i === -1 ? 'idk' : i === q.answer ? 'right' : 'wrong';
  streak = outcome === 'right' ? streak + 1 : 0;
  const bonus = streakBonus(streak);
  const p = points(outcome, left, limit) * (final ? 2 : 1) * (sworn ? 2 : 1) + bonus;
  score += p;
  if (outcome === 'wrong') patience = Math.max(0, patience - (sworn ? 2 : 1));
  grid.push(outcome === 'right' ? '🟩' : outcome === 'wrong' ? '🟥' : '⬜');
  $('timebar').style.transition = 'none';
  $('opts').querySelectorAll<HTMLButtonElement>('.opt').forEach((b) => {
    const k = Number(b.dataset.i); b.disabled = true;
    if (k === q.answer) b.classList.add('right'); else if (k === i) b.classList.add('wrong');
  });
  const mood = final ? 'external' : outcome === 'right' ? 'pleased' : outcome === 'wrong' ? (patience <= 0 ? 'angry' : 'shocked') : 'hmm';
  say(mood, line(sworn && outcome === 'right' ? SWEAR.right : sworn && outcome === 'wrong' && patience > 0 ? SWEAR.wrong : bonus ? lines().streak : outcome !== 'wrong' ? lines()[outcome] : patience <= 0 ? lines().out : patience === 1 ? lines().lastCup : lines().wrong));
  play(bonus ? 'streak' : outcome === 'timeout' ? 'idk' : outcome);
  hud(); renderExcuses(); renderSwear();
  // the receipt: the real lines from the repo, with the answer line marked
  const w = q.window;
  $('rv-head').innerHTML = `<b>${outcome === 'right' ? `+${p}${bonus ? ' · streak bonus 🔥' : ''}${sworn ? ' · sworn ×2 🤞' : ''}` : outcome === 'wrong' ? `${p} · ${sworn ? 'perjury' : 'bluff'}` : '0'}</b> ${esc(q.explain)}`;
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
  document.body.classList.remove('final');
  show('s-end');
  window.scrollTo({ top: 0 });
  const right = grid.filter((g) => g === '🟩').length, wrong = grid.filter((g) => g === '🟥').length;
  const pct = Math.round(100 * right / Math.max(1, grid.length));
  const g = grade(patience <= 0 ? Math.min(pct, 29) : pct);
  const larp = grid.length ? Math.round(100 * wrong / grid.length) : 0;
  result = title(right, wrong, grid.length - right - wrong, patience <= 0);
  $('g-title').textContent = `${result.emoji} ${result.title}`;
  const have = collected();
  $('g-new').hidden = have.has(result.title);
  store.set('titles', JSON.stringify([...have.add(result.title)]));
  renderShelf();
  $('g-rival').hidden = !rival;
  $('g-rival').textContent = rival ? rivalry(score, rival.beat) : '';
  $('g-remark').textContent = `"${result.remark}"`;
  $('g-excuses').textContent = `${3 - excusesLeft.size} of 3`;
  const good = patience > 0 && pct >= 75;
  setTimeout(() => play('stamp'), 450);
  setTimeout(() => play(good ? 'win' : 'lose'), 800);
  if (good) confetti();
  $('g-letter').textContent = g.letter;
  $('g-note').textContent = patience <= 0 ? 'Thrown out of the viva. No coffee left.' : g.note;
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

function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = Array.from({ length: 36 }, () => `<i style="left:${Math.random() * 100}%;animation-delay:${Math.random() * 0.9}s;animation-duration:${2 + Math.random() * 1.6}s">${['🧾', '☕', '🎓', '🟩'][Math.floor(Math.random() * 4)]}</i>`).join('');
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4800);
}

function shareText() {
  return `🧾 Receipts viva${dailyRun ? ` #${dayNo}` : ''}: ${viva.repo.owner}/${viva.repo.name}\n${result.emoji} ${result.title}\nGrade ${$('g-letter').textContent} · ${score} pts · LARP ${$('g-larp').textContent}\n${grid.join('')}\n${location.origin}${dailyRun ? '' : `/?repo=${viva.repo.owner}/${viva.repo.name}`}`;
}

async function start(target: string, daily: boolean, challenge: Challenge | null = null) {
  const run = ++runId;
  $('err').hidden = true;
  dailyRun = daily; currentTarget = target; rival = challenge;
  score = 0; patience = PATIENCE; grid = []; streak = 0; final = false; excusesLeft = new Set(Object.keys(EXCUSES) as ExcuseId[]);
  try {
    const v = await build(target, daily, challenge?.seed);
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
  play(o.bluff ? 'wrong' : 'right');
  $('open-says').textContent = o.says; $('open-says').classList.add('reply');
  $('open-rule').textContent = `${o.bluff ? '🟥' : '⬜'} ${o.rule}`;
  $('open-rule').className = `open-rule ${o.bluff ? 'bad' : 'good'}`;
  document.querySelectorAll<HTMLElement>('[data-open]').forEach((x) => x.classList.toggle('picked', x === b));
  load(dailyRepo).catch(() => { /* the real start reports errors */ }); // likely next click, so have it ready
}));

// ---- wiring ---------------------------------------------------------------------------------------------
$<HTMLFormElement>('form').onsubmit = (ev) => { ev.preventDefault();
  const typed = $<HTMLInputElement>('repo').value, s = secret(typed);
  if (s) { $('open-face').textContent = FACE.hmm; $('open-says').textContent = s; $('open-says').classList.add('reply'); play('wrong'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  start(typed, false);
};
$('swear').onclick = swear;
$('daily').onclick = () => start(dailyRepo, true);
document.querySelectorAll<HTMLButtonElement>('[data-ex]').forEach((b) => (b.onclick = () => start(b.dataset.ex!, false)));
$('next').onclick = next;
const renderMute = () => { $('mute').textContent = isMuted() ? '🔇' : '🔊'; $('mute').setAttribute('aria-label', isMuted() ? 'Turn sound on' : 'Turn sound off'); };
$('mute').onclick = () => { setMuted(!isMuted()); renderMute(); play('right'); };
renderMute();
$('again').onclick = () => start(currentTarget, false);
$('home').onclick = () => { show('s-start'); };
$('dare').onclick = () => {
  const url = challengeUrl(location.origin, { repo: `${viva.repo.owner}/${viva.repo.name}`, seed: viva.seed, beat: score });
  navigator.clipboard.writeText(`${result.emoji} I got ${score} (${result.title}) defending ${viva.repo.owner}/${viva.repo.name}. Your turn: ${url}`);
  $('dare').textContent = 'Dare copied ✓'; setTimeout(() => ($('dare').textContent = 'Challenge a friend'), 1500);
};
$('share').onclick = () => { navigator.clipboard.writeText(shareText()); $('share').textContent = 'Copied ✓'; setTimeout(() => ($('share').textContent = 'Copy result'), 1500); };
document.addEventListener('keydown', (e) => {
  if ($('s-play').hidden || (e.target as HTMLElement).tagName === 'INPUT' || e.metaKey || e.ctrlKey || e.altKey) return;
  const ex = (Object.keys(EXCUSES) as ExcuseId[]).find((id) => EXCUSES[id].key.toLowerCase() === e.key.toLowerCase());
  if (ex) return excuse(ex);
  if (e.key.toLowerCase() === 's' && !e.repeat) return swear();
  if (!answered && /^[0-4]$/.test(e.key)) { const n = Number(e.key); if (n === 0) answer(-1); else if (n <= current.options.length && !document.querySelector(`.opt.gone[data-i="${n - 1}"]`)) answer(n - 1); }
  else if (answered && e.key === 'Enter') { e.preventDefault(); next(); }
});
const q = new URLSearchParams(location.search).get('repo');
const dared = readChallenge(location.search);
if (dared) { // a friend's dare: show it first, so accepting it is a choice (and the click lets sound play)
  $('dared').hidden = false;
  $('dared-text').textContent = `A friend scored ${dared.beat} on ${dared.repo} and thinks you can't beat it.`;
  $('accept').onclick = () => start(dared.repo, false, dared);
} else if (q) { $<HTMLInputElement>('repo').value = q; start(q, false); }
