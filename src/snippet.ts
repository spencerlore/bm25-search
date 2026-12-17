import { tokens } from './text.ts';
import type { TextOptions } from './text.ts';

export interface Snippet {
  text: string;
  marks: [number, number][]; // where the matches are in it
  before: boolean;           // whether the document goes on either side
  after: boolean;
}

// The stretch of `size` words that says most about the match: every term found in it counts once
// at its idf, and a little more each time it comes again.
export function snippet(body: string, terms: { term: string; idf: number }[], opt: TextOptions, size = 32): Snippet {
  const all = tokens(body, { ...opt, stop: false }), words = all.filter(t => !t.joined);
  if (!words.length) return { text: '', marks: [], before: false, after: false };
  const worth = new Map(terms.map(t => [t.term, t.idf])), hits = all.filter(t => worth.has(t.term));

  let from = 0, to = 0, best = -1;
  hits.forEach((first, i) => {
    const met = new Set<string>();
    let score = 0, last = first.at;
    for (let j = i; j < hits.length && hits[j].at < first.at + size; j++) {
      score += worth.get(hits[j].term)! * (met.has(hits[j].term) ? 0.1 : 1);
      met.add(hits[j].term);
      last = hits[j].at;
    }
    if (score > best + 1e-9) { best = score; from = first.at; to = last; }
  });
  // put what was found in the middle, as far as the ends of the text allow
  from = Math.max(0, Math.min(from - ((size - (to - from + 1)) >> 1), words.length - size));
  to = Math.min(words.length, from + size) - 1;

  const start = from ? words[from].start : 0, end = to < words.length - 1 ? words[to].end : body.length;
  const marks: [number, number][] = [];
  for (const h of hits.filter(h => h.start >= start && h.end <= end).sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (!marks.length || h.start - start >= marks[marks.length - 1][1]) marks.push([h.start - start, h.end - start]);
  }
  return { text: body.slice(start, end).replace(/\s/g, ' ').trimEnd(), marks, before: from > 0, after: end < body.length };
}
