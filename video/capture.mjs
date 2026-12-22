// Records a real, live viva (real GitHub repo, real Groq calls) as CDP screencast frames + scene marks.
// Run from the repo root: node video/capture.mjs   (Playwright is borrowed from another local project's node_modules.)
import { chromium } from '/Users/avishasrivastava/moss-and-moon/node_modules/playwright/index.mjs';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';

const URL = process.env.URL || 'https://receipts-rho-one.vercel.app/#demo';
const REPO = process.env.REPO || 'shineyrbl-byte/hearsay';
const b = await chromium.launch({ channel: 'chrome', headless: false });
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
const p = await ctx.newPage();
await p.goto(URL); await p.waitForTimeout(1200);
rmSync('video/raw', { recursive: true, force: true }); mkdirSync('video/raw', { recursive: true });

const cdp = await ctx.newCDPSession(p);
const frames = [];
cdp.on('Page.screencastFrame', async (f) => {
  const name = `video/raw/f${String(frames.length).padStart(5, '0')}.jpg`;
  writeFileSync(name, Buffer.from(f.data, 'base64')); frames.push({ name, t: f.metadata.timestamp });
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

const marks = [];
const now = () => frames.length ? frames[frames.length - 1].t : Date.now() / 1000;
const t = () => Date.now() / 1000;
const W = (ms) => p.waitForTimeout(ms);
const start = (k) => { marks.push({ k, start: t() }); console.log('start', k); };
const end = () => { marks[marks.length - 1].end = t(); };
const ans = async () => Number(await p.evaluate(() => document.body.dataset.answer));
const kind = () => p.evaluate(() => document.getElementById('q-kind').textContent);
const press = (k) => p.keyboard.press(k);
const playing = () => p.evaluate(() => !document.getElementById('s-play').hidden && !!document.getElementById('reveal').hidden);

// 1. the problem: start screen
start('problem'); await W(4500);
await p.mouse.wheel(0, 260); await W(2600); await p.mouse.wheel(0, -260); await W(2200); end();

// 2. any repo → professor writes, TA checks
start('build');
await p.click('#repo'); await p.keyboard.type(REPO, { delay: 55 }); await W(400); await press('Enter');
await p.waitForSelector('#s-play:not([hidden])', { timeout: 90_000 });
await W(600); end();

// 3. warm-ups with receipts
start('warmup');
await W(2600); await press(String((await ans()) + 1)); await W(3800);
await press('Enter'); await W(1600); await press(String((await ans()) + 1)); await W(2200); end();
await press('Enter'); await W(500);

// skip ahead (off camera) to the first AI question
for (let i = 0; i < 6 && !(await kind()).startsWith('AI'); i++) { await press(String((await ans()) + 1)); await W(400); await press('Enter'); await W(500); }

// 4. AI professor, answered right
start('ai-right'); await W(2400); await press(String((await ans()) + 1)); await W(3200); end();
await press('Enter'); await W(500);
// 5. a bluff
start('bluff'); await W(1800); await press(String(((await ans()) + 1) % 4 + 1)); await W(3400); end();
await press('Enter'); await W(500);
// 6. honest "I don't know"
start('idk'); await W(1800); await press('0'); await W(4200); end();
await press('Enter'); await W(500);

// finish the rest off camera
for (let i = 0; i < 8; i++) {
  if (!(await p.evaluate(() => !document.getElementById('s-play').hidden))) break;
  await press(String((await ans()) + 1)); await W(350); await press('Enter'); await W(450);
}
await p.waitForSelector('#s-end:not([hidden])');
// 7. the result slip
start('end'); await W(2500); await p.hover('#share'); await W(3200); await p.hover('#again'); await W(2500); end();

await cdp.send('Page.stopScreencast');
await W(300);
writeFileSync('video/raw/frames.json', JSON.stringify(frames));
writeFileSync('video/marks.json', JSON.stringify(marks, null, 1));
const slip = await p.evaluate(() => ({ grade: document.getElementById('g-letter').textContent, grid: document.getElementById('g-grid').textContent, ai: document.getElementById('g-ai').textContent }));
console.log(JSON.stringify(slip), frames.length, 'frames');
await b.close();
