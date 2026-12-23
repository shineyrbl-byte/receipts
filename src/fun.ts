// The professor's personality: lines, excuses (lifelines) and end-of-viva titles. Pure data and functions, no DOM.
export const LINES = {
  right: ['Hm. Correct.', 'Fine. You did read it.', 'Lucky, or you know it.', 'Correct. Don\'t get comfortable.', 'Good. That one was yours.', 'Correct. I had the red pen ready and everything.', 'Yes. I am as surprised as you are.'],
  wrong: ['Interesting. That is not what your code does.', 'You wrote this? Really?', 'Confidently wrong. My favourite.', 'That\'s a bluff. I have the receipts.', 'Wrong. And you sounded so sure.', 'Your code disagrees with you. I side with the code.', 'I\'m going to drink this coffee very slowly.'],
  lastCup: ['One coffee left. Choose your next words carefully.', 'This is my last cup. It is also yours.'],
  out: ['Out. Leave the laptop. It deserves better.', 'We\'re done. I\'m out of coffee and you\'re out of excuses.'],
  idk: ['Honest. I respect that more than a bluff.', 'At least you\'re not LARPing.', 'Noted. Read it tonight.', 'Better than guessing. Moving on.', '"I don\'t know." The three bravest words in engineering.'],
  timeout: ['Silence is also an answer. A bad one.', 'Time. I aged during that.', 'I\'ll take that as "no idea".', 'Were you waiting for autocomplete?'],
  streak: ['You\'re on a roll. Who is feeding you answers?', 'That\'s a streak. Show me your other tab.'],
  askCode: ['Quick one.', 'You typed this. Allegedly.', 'This should be easy. For the author.', 'Warm-up. Try not to pull anything.', 'Look familiar? It should.'],
  askAi: ['Explain this part of your code.', 'I read this bit twice. Your turn.', 'I wrote this one specially.', 'Now a real question.', 'Tell me what this does. Not what you hope it does.'],
  half: ['Take your time. I\'m paid by the hour.', 'You\'re squinting. That\'s never good.', 'Should I ask your AI instead?', 'I can hear you scrolling.', 'The author would have answered by now.'],
  hurry: ['Tick. Tock.', 'Any second now.', 'Say something. Anything. Actually, not anything.'],
  final: 'I\'m the external examiner. I flew in for this. Double points.',
};

export type Lines = typeof LINES;
export type ProfId = 'classic' | 'nice' | 'founder';
/** Who runs the viva. Each keeps the same rules and overrides whichever lines suit them. */
export const PROFS: Record<ProfId, { face: string; name: string; blurb: string; lines: Partial<Lines> }> = {
  classic: { face: '🧑‍🏫', name: 'The Classic', blurb: 'Has seen every excuse', lines: {} },
  nice: { face: '🥹', name: 'The Nice One', blurb: 'Not angry. Just disappointed', lines: {
    right: ['Oh, well done! I told the others you could do it.', 'Yes! I\'m putting this one on my fridge.', 'Correct! I never doubted you. They did.', 'Lovely. Have a biscuit.'],
    wrong: ['Oh. No. That\'s okay. I\'ll just write... "tries hard".', 'I believed you. I want you to know that.', 'It\'s fine. I\'m fine. Next one.', 'I told my mother about you.'],
    lastCup: ['I\'ve only one coffee left. I\'m not upset. I\'m just quiet.'],
    out: ['I\'m going to go and look out of a window for a while.'],
    idk: ['Thank you for being honest with me. It means a lot.', 'That\'s okay! Not knowing is where knowing starts.', 'See? That wasn\'t so hard.'],
    timeout: ['Did you fall asleep? Do you need a blanket?', 'No rush. Well. There was a rush. It\'s over now.'],
    streak: ['I\'m not crying. It\'s the whiteboard marker.'],
    askCode: ['A nice easy one for you.', 'You\'ll love this. You wrote it!', 'Deep breath. You\'ve got this. Probably.'],
    askAi: ['This one\'s tricky. I\'ve said a little prayer.', 'Just tell me what you see. No wrong answers. Three wrong answers.'],
    half: ['Take all the time you need. You have half of it left.', 'I\'m smiling supportively.', 'Would a hug help? The rules say no.'],
    hurry: ['I don\'t want to pressure you. The clock does.'],
  } },
  founder: { face: '🤑', name: 'The Founder', blurb: 'Dropped out to disrupt vivas', lines: {
    right: ['Huge. Let\'s circle back and monetise that.', 'Correct. You\'re hired. It\'s unpaid.', 'Love it. Shipping that answer to prod.', 'Big if true. And it is true.'],
    wrong: ['Wrong, but the confidence? Fundable.', 'That\'s not a bug, that\'s your whole personality.', 'We call that a pivot.', 'I\'d put that in the pitch deck. I wouldn\'t ship it.'],
    lastCup: ['We have one coffee of runway left.'],
    out: ['We\'re going in a different direction. It\'s the door.'],
    idk: ['Radical transparency. I hate it. Respect.', 'Great, let\'s take that offline.', 'You\'ll never raise a seed round like that.'],
    timeout: ['Speed is a feature. You don\'t have it.', 'My smartwatch says I\'ve lost interest.'],
    streak: ['Up and to the right! Somebody screenshot this graph.'],
    askCode: ['Quick sync on this line.', 'Low-hanging fruit. Pick it.', 'Explain it like I\'m an investor.'],
    askAi: ['Deep dive time. I didn\'t read it either.', 'Walk me through the moat here.', 'What does this do, and can it be a subscription?'],
    half: ['I have a hard stop. It\'s you.', 'Have you tried asking it to be a 10x answer?', 'I\'m replying to emails while you think.'],
    hurry: ['Move fast. Break something. Just click.'],
  } },
};

export type EventId = 'blackout' | 'hint' | 'refill' | 'phone';
/** One surprise per viva. None of them can cost the player anything. */
export const EVENTS: Record<EventId, { banner: string; says: string }> = {
  blackout: { banner: '🔦 Power cut! Use your torch until the lights come back', says: 'Nobody panic. The viva continues.' },
  hint: { banner: '🤫 The TA coughs loudly at one wrong answer', says: 'Is somebody coughing? Ignore that.' },
  refill: { banner: '☕ The canteen delivers. One coffee restored', says: 'Ah. I feel briefly generous.' },
  phone: { banner: '📱 The professor\'s phone rings. +10 seconds', says: 'Hello? No, I\'m busy ruining someone\'s afternoon.' },
};
/** Which question (4th to 6th) gets the surprise, and which one it is. Seeded, so a daily viva is the same for everyone. */
export function planEvent(rand: () => number): { at: number; id: EventId } {
  const ids = Object.keys(EVENTS) as EventId[];
  return { at: 4 + Math.floor(rand() * 3), id: ids[Math.floor(rand() * ids.length)] };
}

export type Excuse = { key: string; label: string; does: string; reply: string };
export const EXCUSE_COST = 25;
export const EXCUSES: Record<'machine' | 'update' | 'teammate', Excuse> = {
  machine: { key: 'Q', label: 'It works on my machine', does: 'removes 2 wrong answers', reply: 'Then we shall grade your machine. Two options gone.' },
  update: { key: 'W', label: 'My laptop is updating', does: '+15 seconds', reply: 'Of course it is. Fifteen seconds.' },
  teammate: { key: 'E', label: 'My teammate wrote that', does: 'new question', reply: 'How convenient. Try this one, then.' },
};
export type ExcuseId = keyof typeof EXCUSES;

/** Picks lines at random without repeating one until the whole set has been used. */
export function deck(rand: () => number = Math.random) {
  const used = new Map<string[], Set<string>>();
  return (set: string[]): string => {
    let seen = used.get(set);
    if (!seen || seen.size >= set.length) used.set(set, (seen = new Set()));
    const fresh = set.filter((l) => !seen!.has(l));
    const line = fresh[Math.floor(rand() * fresh.length)];
    seen.add(line);
    return line;
  };
}

/** The two wrong options "It works on my machine" removes; never the right one. */
export function twoWrong(count: number, answer: number, rand: () => number = Math.random): number[] {
  const wrong = Array.from({ length: count }, (_, i) => i).filter((i) => i !== answer);
  while (wrong.length > 2) wrong.splice(Math.floor(rand() * wrong.length), 1);
  return wrong;
}

/** +50 for every third right answer in a row. */
export const streakBonus = (run: number) => (run > 0 && run % 3 === 0 ? 50 : 0);

export type Title = { emoji: string; title: string; remark: string };
export function title(right: number, wrong: number, idk: number, thrownOut: boolean): Title {
  const n = Math.max(1, right + wrong + idk);
  if (thrownOut) return { emoji: '🚪', title: 'Escorted Out by Security', remark: 'Please collect your repo at reception.' };
  if (right === n) return { emoji: '👑', title: 'The Actual Author', remark: 'I checked for an earpiece. There wasn\'t one.' };
  if (idk === n) return { emoji: '🧳', title: 'Honest Tourist', remark: 'You were lovely company. You know nothing.' };
  if (wrong / n >= 0.35) return { emoji: '🎭', title: 'Chief LARP Officer', remark: 'A stunning performance. None of it was true.' };
  if (right / n >= 0.75) return { emoji: '🕶️', title: 'Suspiciously Competent', remark: 'I will be watching your commits.' };
  if (idk / n >= 0.5) return { emoji: '🧘', title: 'Certified Vibe Coder', remark: 'You trust the code. The code does not trust you.' };
  if (right / n >= 0.45) return { emoji: '⇥', title: 'Senior Tab-Key Engineer', remark: 'You accepted the suggestions. Some of them stayed with you.' };
  return { emoji: '🔍', title: 'Survivor of Git Blame', remark: 'Your name is on it. That\'s about all we could prove.' };
}

/** Every title there is to collect, in the order the home page shows them. */
export const ALL_TITLES: Title[] = [title(8, 0, 0, false), title(7, 1, 0, false), title(4, 2, 2, false), title(3, 2, 3, false), title(2, 2, 4, false), title(5, 3, 0, false), title(0, 0, 8, false), title(0, 3, 0, true)];

/** "Swear on it": double points if right, two coffees if wrong. Needs two coffees, so there is always something to lose. */
export const canSwear = (patience: number) => patience >= 2;
export const SWEAR = {
  on: ['On your honour? Oh, this will be good.', 'Under oath. Let the record show they were smiling.'],
  right: ['Sworn, and true. I need to sit down.', 'You swore on it and meant it. Unheard of.'],
  wrong: ['You swore on that. On THAT.', 'Perjury. Before lunch.'],
};

export type Challenge = { repo: string; seed: string; beat: number };
/** A link that gives a friend the same repo, warm-ups and surprise. (The AI still writes its questions fresh.) */
export function challengeUrl(origin: string, c: Challenge): string {
  return `${origin}/?${new URLSearchParams({ repo: c.repo, seed: c.seed, beat: String(c.beat) })}`;
}
export function readChallenge(search: string): Challenge | null {
  const q = new URLSearchParams(search);
  const repo = q.get('repo') ?? '', seed = q.get('seed') ?? '', beat = q.get('beat') ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !seed || seed.length > 200 || !/^-?\d{1,5}$/.test(beat)) return null;
  return { repo, seed, beat: Number(beat) };
}
export function rivalry(score: number, beat: number): string {
  if (score > beat) return `You beat your friend by ${score - beat}. Tell them gently. Or don't.`;
  if (score === beat) return 'An exact tie. I suspect you two share a laptop.';
  return `Your friend wins by ${beat - score}. They will bring this up at dinner.`;
}

/** Lines for people who type things into the repo box that are not a repo. */
export function secret(input: string): string | null {
  const s = input.trim().toLowerCase();
  if (/^sudo\b/.test(s)) return 'You are not in the sudoers file. This incident will be reported to your parents.';
  if (/^(chatgpt|claude|copilot|gemini|cursor)$/.test(s)) return 'Yes, I assumed they wrote it. I meant YOUR repo.';
  if (/^(help|please|pls)$/.test(s)) return 'There is no help. There is only owner/name.';
  if (/^rm\s+-rf/.test(s)) return 'Deleting the evidence only makes me curious.';
  if (/^(hi|hello|hey)$/.test(s)) return 'Good morning. Sit. Repo, please.';
  if (/^your-name\/your-repo$/.test(s)) return 'That is the example. You copied the example. This explains a lot.';
  return null;
}
