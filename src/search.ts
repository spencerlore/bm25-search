import { tokens } from './text.ts';
import type { TextOptions, Token } from './text.ts';

export interface Doc { id: string; title: string; body: string }
export interface Settings {
  k1: number;    // how soon saying a word again stops helping
  b: number;     // how much a long document is marked down, from 0 for not at all to 1
  title: number; // how many words in the body one word in the title is worth
}
export const DEFAULTS: Settings = { k1: 1.2, b: 0.75, title: 3 };

export interface Part {
  word: string;             // as typed
  term: string;             // the term in the index it matched
  docs: number;             // how many documents have the term
  idf: number;
  tf: [number, number];     // times in the title, times in the body
  length: [number, number]; // length of each against the average, after b: over 1 is marked down
  weight: number;           // tf over length, added up with the title boost
  score: number;            // idf * weight * (k1 + 1) / (weight + k1)
}
export interface Hit { id: string; score: number; parts: Part[] }

interface Want { word: string; terms: string[] }
export interface Query { wants: Want[]; phrases: Token[][]; not: Token[][] }

// For each document that has a term, the places it has it: in the title, then in the body.
type Posting = [number[], number[]];
interface Entry { doc: Doc; length: [number, number] }
export interface Saved {
  format: 1; options: TextOptions; docs: [Doc, number, number][];
  terms: [string, [number, number[], number[]][]][]; words: [string, string, number][];
}

const bump = (m: Map<string, [string, number]>, word: string, term: string, by: number) => {
  const n = (m.get(word)?.[1] ?? 0) + by;
  if (n) m.set(word, [term, n]); else m.delete(word);
};

export class SearchIndex {
  readonly options: TextOptions;
  readonly docs = new Map<string, Entry>();
  readonly terms = new Map<string, Map<string, Posting>>();
  #words = new Map<string, [string, number]>(); // every word before its stem, for matching a half-typed one
  #total: [number, number] = [0, 0];

  constructor(options: Partial<TextOptions> = {}) {
    this.options = { stem: true, stop: false, ...options };
  }

  add(doc: Doc) {
    if (this.docs.has(doc.id)) this.remove(doc.id);
    const length: [number, number] = [0, 0];
    [doc.title, doc.body].forEach((text, field) => {
      for (const t of tokens(text, this.options)) {
        let docs = this.terms.get(t.term);
        if (!docs) this.terms.set(t.term, docs = new Map());
        let posting = docs.get(doc.id);
        if (!posting) docs.set(doc.id, posting = [[], []]);
        posting[field].push(t.at);
        bump(this.#words, t.word, t.term, 1);
        if (!t.joined) length[field]++;
      }
      this.#total[field] += length[field];
    });
    this.docs.set(doc.id, { doc: { id: doc.id, title: doc.title, body: doc.body }, length });
  }

  remove(id: string): boolean {
    const entry = this.docs.get(id);
    if (!entry) return false;
    for (const text of [entry.doc.title, entry.doc.body]) {
      for (const t of tokens(text, this.options)) {
        bump(this.#words, t.word, t.term, -1);
        const docs = this.terms.get(t.term);
        if (docs?.delete(id) && !docs.size) this.terms.delete(t.term);
      }
    }
    this.#total[0] -= entry.length[0]; this.#total[1] -= entry.length[1];
    return this.docs.delete(id);
  }

  // "in this order", -without, and plain words. With `typing`, the last word may be half of one.
  parse(text: string, typing = false): Query {
    const q: Query = { wants: [], phrases: [], not: [] };
    const want = (t: Token) => { if (!q.wants.some(w => w.terms[0] === t.term)) q.wants.push({ word: t.word, terms: [t.term] }); };
    let tail: Token | undefined;
    for (const m of text.matchAll(/((?<!\S)-)?(?:"([^"]*)"?|([^\s"]+))/gu)) {
      const found = tokens(m[2] ?? m[3], this.options), plain = found.filter(t => !t.joined);
      tail = undefined;
      if (m[1]) { if (plain.length) q.not.push(plain); continue; }
      if (m[2] !== undefined) { if (plain.length) q.phrases.push(plain); plain.forEach(want); continue; }
      found.forEach(want);
      if (m.index + m[0].length === text.length && found.length === 1) tail = found[0];
    }
    // A word the index knows is taken as it stands. One it does not know may still be being typed.
    if (typing && tail && !this.terms.has(tail.term)) {
      const terms = new Set<string>();
      for (const [word, [term]] of this.#words) if (word.startsWith(tail.word)) terms.add(term);
      const slot = q.wants.find(w => w.terms[0] === tail.term);
      if (slot && terms.size) slot.terms = [...terms].sort();
    }
    return q;
  }

  search(query: string | Query, settings: Partial<Settings> = {}, typing = false): Hit[] {
    const q = typeof query === 'string' ? this.parse(query, typing) : query, hits: Hit[] = [];
    const maybe = new Set(q.wants.flatMap(w => w.terms.flatMap(t => [...this.terms.get(t)?.keys() ?? []])));
    for (const id of maybe) {
      if (q.phrases.every(p => this.#inOrder(id, p)) && !q.not.some(p => this.#inOrder(id, p))) hits.push(this.explain(id, q, settings));
    }
    return hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  }

  // A document's score, word by word. `search` gets its scores from here, so the two cannot differ.
  explain(id: string, query: string | Query, settings: Partial<Settings> = {}): Hit {
    const q = typeof query === 'string' ? this.parse(query) : query, s = { ...DEFAULTS, ...settings };
    const parts: Part[] = [];
    for (const { word, terms } of q.wants) {
      let best: Part | undefined; // a half-typed word can match several terms, and the best one counts
      for (const term of terms) {
        const part = this.#part(id, word, term, s);
        if (part && (!best || part.score > best.score)) best = part;
      }
      if (best) parts.push(best);
    }
    return { id, score: parts.reduce((n, p) => n + p.score, 0), parts };
  }

  #part(id: string, word: string, term: string, { k1, b, title }: Settings): Part | undefined {
    const docs = this.terms.get(term), posting = docs?.get(id), entry = this.docs.get(id);
    if (!docs || !posting || !entry) return;
    const idf = Math.log(1 + (this.docs.size - docs.size + 0.5) / (docs.size + 0.5));
    const tf: [number, number] = [posting[0].length, posting[1].length];
    const against = (f: 0 | 1) => (this.#total[f] ? 1 - b + b * Math.max(1, entry.length[f]) * this.docs.size / this.#total[f] : 1);
    const length: [number, number] = [against(0), against(1)];
    const over = (f: 0 | 1) => (tf[f] ? tf[f] / length[f] : 0);
    const weight = title * over(0) + over(1);
    return { word, term, docs: docs.size, idf, tf, length, weight, score: weight ? idf * weight * (k1 + 1) / (weight + k1) : 0 };
  }

  // Whether the words stand next to each other, in the title or in the body.
  #inOrder(id: string, words: Token[]) {
    const places = words.map(w => this.terms.get(w.term)?.get(id));
    if (places.some(p => !p)) return false;
    return ([0, 1] as const).some(f => places[0]![f].some(at => places.every((p, i) => p![f].includes(at + words[i].at - words[0].at))));
  }

  toJSON(): Saved {
    const ids = [...this.docs.keys()], number = new Map(ids.map((id, i) => [id, i]));
    const by = <T>(a: [string, T], b: [string, T]) => (a[0] < b[0] ? -1 : 1);
    return {
      format: 1, options: this.options,
      docs: [...this.docs.values()].map(e => [e.doc, ...e.length]),
      terms: [...this.terms].sort(by).map(([term, docs]) => [term,
        [...docs].map(([id, p]): [number, number[], number[]] => [number.get(id)!, p[0], p[1]]).sort((a, b) => a[0] - b[0])]),
      words: [...this.#words].sort(by).map(([word, [term, n]]) => [word, term, n])
    };
  }

  static fromJSON(saved: Saved): SearchIndex {
    if (saved?.format !== 1) throw new Error('this is not an index bm25-search saved');
    const ix = new SearchIndex(saved.options), ids = saved.docs.map(d => d[0].id);
    for (const [doc, title, body] of saved.docs) {
      ix.docs.set(doc.id, { doc, length: [title, body] });
      ix.#total[0] += title; ix.#total[1] += body;
    }
    for (const [term, docs] of saved.terms) ix.terms.set(term, new Map(docs.map(([d, t, b]) => [ids[d], [t, b]])));
    for (const [word, term, n] of saved.words) ix.#words.set(word, [term, n]);
    return ix;
  }
}
