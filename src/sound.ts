// Tiny synthesized sound effects (no audio files). The audio context is created on first use, always after a click or key.
type Note = [freq: number, at: number, len: number, type?: OscillatorType, to?: number];
const SOUNDS: Record<string, Note[]> = {
  right: [[660, 0, 0.09], [990, 0.08, 0.16]],
  wrong: [[196, 0, 0.16, 'sawtooth'], [139, 0.15, 0.3, 'sawtooth', 98]],
  idk: [[392, 0, 0.1], [330, 0.1, 0.16]],
  tick: [[1200, 0, 0.03, 'square']],
  excuse: [[330, 0, 0.12, 'triangle', 520], [520, 0.12, 0.14, 'triangle', 300]],
  streak: [[523, 0, 0.08], [659, 0.08, 0.08], [784, 0.16, 0.08], [1047, 0.24, 0.22]],
  final: [[147, 0, 0.35, 'sawtooth'], [156, 0.38, 0.6, 'sawtooth']],
  stamp: [[110, 0, 0.14, 'square', 45]],
  win: [[523, 0, 0.12], [523, 0.13, 0.12], [784, 0.26, 0.14], [1047, 0.42, 0.4]],
  lose: [[294, 0, 0.22, 'triangle'], [277, 0.24, 0.22, 'triangle'], [262, 0.48, 0.22, 'triangle'], [247, 0.72, 0.6, 'triangle', 220]],
};
let ctx: AudioContext | null = null;
let muted = localStorage.getItem('receipts.muted') === '1';
export const isMuted = () => muted;
export function setMuted(m: boolean) { muted = m; localStorage.setItem('receipts.muted', m ? '1' : '0'); }

export function play(name: string) {
  if (muted) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    for (const [f, at, len, type = 'sine', to] of SOUNDS[name] ?? []) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
      const peak = type === 'sawtooth' || type === 'square' ? 0.035 : 0.09;
      o.type = type; o.frequency.setValueAtTime(f, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len + 0.02);
    }
  } catch { /* no audio here: the game is fine silent */ }
}
