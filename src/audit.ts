import { audit, type Claim, type Event, type Result } from './agent.ts';
import { blobUrl, type Repo } from './github.ts';
import { larpScore, larpLabel, type Verdict } from './tools.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const form = $<HTMLFormElement>('form'), input = $<HTMLInputElement>('repo'), go = $<HTMLButtonElement>('go');
const gk = $<HTMLInputElement>('gk'), gt = $<HTMLInputElement>('gt');
gk.value = localStorage.getItem('receipts.groq') ?? '';
gt.value = localStorage.getItem('receipts.gh') ?? '';
gk.onchange = () => localStorage.setItem('receipts.groq', gk.value.trim());
gt.onchange = () => localStorage.setItem('receipts.gh', gt.value.trim());

let repo: Repo | null = null;
let claims: Claim[] = [];
const results = new Map<string, Result>();
let footer = '';

const STAMP: Record<Verdict, string> = { proven: 'PROVEN', partial: 'PARTIAL', unproven: 'UNPROVEN', contradicted: 'CONTRADICTED' };

const QUIP: Record<Verdict, string> = { proven: 'Fine. It\'s real.', partial: 'Technically true. The worst kind of true.', unproven: 'We looked. We really did.', contradicted: 'The code would like a word.' };
const BUSY = ['Reading the README with one eyebrow up…', 'Asking the code for its side of the story…', 'Checking whether "blazingly fast" is in the room with us…', 'Looking behind the setTimeout…', 'Comparing the word "scalable" to reality…'];
let busy = 0;
function banter(n: number) { let i = 0; const tick = () => status(`Auditing ${n} claims. ${BUSY[i++ % BUSY.length]}`); clearInterval(busy); tick(); busy = window.setInterval(tick, 3500); }

function status(t: string | null) { const s = $('status'); s.hidden = !t; s.innerHTML = t ? `<span class="spin"></span>${esc(t)}` : ''; }
function error(t: string | null) { const e = $('err'); e.hidden = !t; e.innerHTML = t ?? ''; }

function itemHtml(c: Claim, i: number): string {
  return `<li class="item pending" id="it-${c.id}">
    <div class="it-top"><span class="it-n">${String(i + 1).padStart(2, '0')}</span><span class="it-claim">${esc(c.claim)}</span><span class="it-w">${'●'.repeat(c.weight)}${'○'.repeat(3 - c.weight)}</span><span class="stamp" id="st-${c.id}">CHECKING</span></div>
    <div class="it-quote">“${esc(c.quote)}”${c.quoteOk ? '' : ' <em class="warn" title="This quote is not word-for-word in the source text">paraphrased</em>'}</div>
    <div class="it-sum" id="sum-${c.id}"></div>
    <div class="it-ev" id="ev-${c.id}"></div>
    <details class="trace"><summary>agent trace <span id="tc-${c.id}">0</span></summary><ol id="tr-${c.id}"></ol></details>
  </li>`;
}

function updateTotal(final = false) {
  const done = claims.filter((c) => results.has(c.id));
  const score = larpScore(done.map((c) => ({ verdict: results.get(c.id)!.verdict, weight: c.weight })));
  $('score').textContent = done.length ? `${score}%` : '…';
  $('meter-fill').style.width = `${done.length ? score : 0}%`;
  $('meter-fill').className = score <= 15 ? 'ok' : score <= 40 ? 'mid' : 'bad';
  $('label').textContent = done.length ? `${larpLabel(score)}${final ? '' : ` · ${done.length}/${claims.length} checked`}` : '';
  const n = (v: Verdict) => done.filter((c) => results.get(c.id)!.verdict === v).length;
  $('tally').innerHTML = (['proven', 'partial', 'unproven', 'contradicted'] as Verdict[]).map((v) => `<span class="t-${v}">${n(v)} ${v}</span>`).join('');
}

function onEvent(e: Event) {
  switch (e.type) {
    case 'status': status(e.text); break;
    case 'repo':
      repo = e.repo;
      $('out').hidden = false;
      $('r-repo').innerHTML = `<a href="https://github.com/${esc(e.repo.owner)}/${esc(e.repo.name)}" target="_blank" rel="noopener">${esc(e.repo.owner)}/${esc(e.repo.name)}</a>`;
      $('r-meta').textContent = `${new Date().toLocaleString()} · branch ${e.repo.branch} · ${e.repo.paths.length} files${e.repo.truncated ? ' (tree truncated)' : ''}`;
      break;
    case 'indexed': footer = `${e.files} files indexed (${Math.round(e.bytes / 1024)} KB)`; $('r-foot').textContent = footer; break;
    case 'claims':
      claims = e.claims;
      $('items').innerHTML = claims.map(itemHtml).join('');
      banter(claims.length);
      updateTotal();
      break;
    case 'step': {
      const ol = document.getElementById(`tr-${e.id}`); if (!ol) break;
      const li = document.createElement('li');
      li.className = `s-${e.step.kind}`;
      li.innerHTML = `<div>${esc(e.step.label)}</div>${e.step.detail ? `<pre>${esc(e.step.detail)}</pre>` : ''}`;
      ol.appendChild(li);
      $(`tc-${e.id}`).textContent = String(ol.children.length);
      break;
    }
    case 'result': {
      results.set(e.id, e.result);
      const r = e.result;
      const it = $(`it-${e.id}`); it.className = `item v-${r.verdict}`;
      const st = $(`st-${e.id}`); st.textContent = STAMP[r.verdict]; st.title = r.downgraded ? `The model said "${r.modelVerdict}" but none of its citations checked out` : '';
      $(`sum-${e.id}`).innerHTML = `<b>${QUIP[r.verdict]}</b> ` + esc(r.summary) + (r.downgraded ? ` <em class="warn">downgraded from “${esc(r.modelVerdict)}”: no citation survived the check</em>` : '');
      $(`ev-${e.id}`).innerHTML = r.evidence.map((ev) => ev.ok
        ? `<a class="rcpt ok" href="${repo ? blobUrl(repo, ev.path, ev.line) : '#'}" target="_blank" rel="noopener"><span>✓ ${esc(ev.path)}:${ev.line}</span><code>${esc((ev.actual ?? ev.snippet).slice(0, 140))}</code></a>`
        : `<div class="rcpt bad" title="${esc(ev.reason ?? '')}"><span>✗ ${esc(ev.path)}:${ev.line} (${esc(ev.reason ?? 'rejected')})</span><code>${esc(ev.snippet.slice(0, 140))}</code></div>`).join('');
      updateTotal();
      break;
    }
    case 'usage': footer += ` · ${e.calls} LLM calls · ${e.tokens.toLocaleString()} tokens · ${e.models.join(', ')}`; break;
    case 'done': clearInterval(busy); footer += ` · ${(e.ms / 1000).toFixed(1)} s`; $('r-foot').textContent = footer; status(null); updateTotal(true); break;
  }
}

async function run(target: string) {
  error(null); results.clear(); claims = []; repo = null;
  $('items').innerHTML = ''; $('out').hidden = true; footer = '';
  go.disabled = true;
  const url = new URL(location.href); url.searchParams.set('repo', target); history.replaceState(null, '', url);
  try {
    await audit(target, {
      pasted: $<HTMLTextAreaElement>('pasted').value, groqKey: gk.value.trim() || undefined, ghToken: gt.value.trim() || undefined,
      maxClaims: Number($<HTMLSelectElement>('max').value), steps: Number($<HTMLSelectElement>('steps').value),
    }, onEvent);
  } catch (e) {
    clearInterval(busy); status(null);
    const msg = (e as Error).message;
    error((e as any).code === 'no_key' ? `${esc(msg)} <a href="https://console.groq.com/keys" target="_blank" rel="noopener">Get one free</a>, then paste it under settings.` : esc(msg));
    if ((e as any).code === 'no_key') ($('opts') as HTMLDetailsElement).open = true;
  } finally { go.disabled = false; }
}

form.onsubmit = (ev) => { ev.preventDefault(); run(input.value); };
document.querySelectorAll<HTMLButtonElement>('[data-ex]').forEach((b) => (b.onclick = () => { input.value = b.dataset.ex!; run(b.dataset.ex!); }));

$('copy').onclick = () => { navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied ✓'; };
$('md').onclick = () => {
  if (!repo) return;
  const done = claims.filter((c) => results.has(c.id));
  const score = larpScore(done.map((c) => ({ verdict: results.get(c.id)!.verdict, weight: c.weight })));
  const lines = [`## 🧾 Receipts for ${repo.owner}/${repo.name}: ${score}% LARP (${larpLabel(score)})`, ''];
  for (const c of done) {
    const r = results.get(c.id)!;
    lines.push(`- **${STAMP[r.verdict]}**: ${c.claim}. ${r.summary}`);
    for (const ev of r.evidence.filter((x) => x.ok)) lines.push(`  - [${ev.path}:${ev.line}](${blobUrl(repo, ev.path, ev.line)})`);
  }
  navigator.clipboard.writeText(lines.join('\n'));
  $('md').textContent = 'Copied ✓';
};

const q = new URLSearchParams(location.search).get('repo');
if (q) { input.value = q; run(q); }
