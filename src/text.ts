// Text to terms. A word is a run of letters, digits and the marks that go with them, in any
// script. Lower case, accents off, apostrophes out, then a light stem.

export interface Token {
  word: string;  // as the index spells it, before the stem
  term: string;  // what is looked up
  at: number;    // which word of the text this is
  start: number; // where it is in the text
  end: number;
  joined?: true; // the whole of a hyphenated word, which is also there in parts
}

export interface TextOptions { stem: boolean; stop: boolean }

// Short on purpose. A common word hardly scores anyway, since nearly every document has it.
const STOP = new Set(('a an and are as at be but by for from had has have he her his i if in into is it its me my no nor not of on or our '
  + 'she so than that the their them then there these they this those to us was we were what when which who will with you your').split(' '));

const WORD = /[\p{L}\p{N}\p{M}]+(?:['’]\p{L}+)*/gu;

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase()
  .replace(/['’]s$/, '').replace(/['’]/g, '');

export function tokens(text: string, opt: TextOptions): Token[] {
  const out: Token[] = [];
  const put = (word: string, at: number, start: number, end: number, joined?: true) => {
    if (opt.stop && !joined && STOP.has(word)) return;
    out.push({ word, term: opt.stem ? stem(word) : word, at, start, end, ...(joined && { joined }) });
  };
  let run: Token[] = [], at = 0, last = -1;
  const join = () => {
    if (run.length > 1) put(run.map(t => t.word).join(''), run[0].at, run[0].start, run[run.length - 1].end, true);
    run = [];
  };
  for (const m of text.matchAll(WORD)) {
    const start = m.index, end = start + m[0].length, word = fold(m[0]);
    if (!(start === last + 1 && /[-_\u2010\u2011]/.test(text[last]))) join();
    put(word, at, start, end);
    run.push({ word, term: '', at, start, end });
    at++;
    last = end;
  }
  join();
  return out;
}

// A light stemmer for English endings, five rules in order:
//   1. drop a plural s                     rows > row, indexes > indexe (rule 4 finishes it)
//   2. drop ed or ing, if what is left has a vowel and three letters    checked > check
//   3. after rule 2, undouble the end      planned > plan, but not fall, pass or buzz
//   4. drop an e from the end              cache, caches and caching > cach
//   5. turn a y after a consonant into i   query and queries > queri
// The stem does not have to be a word. It only has to come out the same for all the forms.
export function stem(word: string): string {
  if (word.length < 4 || !/^[a-z]+$/.test(word)) return word;
  let w = word;
  if (/[^sui]s$/.test(w)) w = w.slice(0, -1);
  const cut = /^(.*[aeiouy].*)(?:ed|ing)$/.exec(w);
  if (cut && cut[1].length > 2 && !w.endsWith('eed')) {
    w = cut[1];
    if (w.length > 3 && /([^aeioulsz])\1$/.test(w)) w = w.slice(0, -1);
  }
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w.replace(/([^aeiou])y$/, '$1i');
}
