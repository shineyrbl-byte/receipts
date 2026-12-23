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
