import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SearchIndex, measure, snippet, tokens } from '../src/index.ts';
import type { Doc, Settings } from '../src/index.ts';

const build = (docs: Doc[], opt = {}) => { const ix = new SearchIndex(opt); docs.forEach(d => ix.add(d)); return ix; };
const bodies = (...texts: string[]) => texts.map((body, i) => ({ id: `d${i + 1}`, title: '', body }));
const found = (ix: SearchIndex, q: string, typing = false) => ix.search(q, {}, typing).map(h => h.id).sort().join(' ');
const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

function randomFrom(seed: number) { // mulberry32
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Worked out by hand, with k1 1.2 and b 0.75. Three documents of 2, 4 and 1 words, 7/3 on average.
// "cat" is in two of them: idf = ln(1 + 1.5 / 2.5) = 0.470004.
// d1: 0.470004 * 1 * 2.2 / (1 + 1.2 * (0.25 + 0.75 * 2 * 3 / 7)) = 0.499177
// d2: 0.470004 * 2 * 2.2 / (2 + 1.2 * (0.25 + 0.75 * 4 * 3 / 7)) = 0.538146
test('scores match the formula worked out by hand', () => {
  const hits = build(bodies('cat sat', 'cat cat dog sat', 'dog')).search('cat');
  assert.deepEqual(hits.map(h => h.id), ['d2', 'd1']);
  near(hits[0].score, 0.538146, 1e-6);
  near(hits[1].score, 0.499177, 1e-6);
});

test('a term in every document still scores a little above nothing', () => {
  for (const h of build(bodies('cat', 'cat', 'cat')).search('cat')) assert.ok(h.score > 0);
});

test('a word in the title counts for as many as the boost says', () => {
  const ix = build([{ id: 'a', title: 'kiln', body: 'one two' }, { id: 'b', title: 'other', body: 'kiln two' }]);
  assert.equal(ix.search('kiln')[0].id, 'a');
  assert.equal(ix.search('kiln', { title: 0 })[0].id, 'b');
  const [a, b] = ['a', 'b'].map(id => ix.explain(id, 'kiln', { title: 1 }).score);
  near(a, b);
});

test('b at 0 ignores length, and k1 at 0 ignores how often', () => {
  const ix = build(bodies('cat', 'cat one two three four five', 'cat cat cat', 'dog'));
  const at = (id: string, s: Partial<Settings>) => ix.explain(id, 'cat', s).score;
  near(at('d1', { b: 0 }), at('d2', { b: 0 }));
  assert.ok(at('d1', { b: 1 }) > at('d2', { b: 1 }));
  near(at('d1', { k1: 0 }), at('d3', { k1: 0 }));
});

test('quotes ask for the words in order, across stop words and hyphens', () => {
  const ix = build(bodies('open a pull request', 'request a pull', 'a pull-request', 'pull. Request'), { stop: true });
  assert.equal(found(ix, '"pull request"'), 'd1 d3 d4');
  assert.equal(found(ix, 'pull request'), 'd1 d2 d3 d4');
  assert.equal(found(ix, '"request a pull"'), 'd2');
  assert.equal(found(ix, '"request pull"'), '');
  assert.equal(found(ix, '"the"'), '');
  assert.equal(found(ix, '"pull request'), 'd1 d3 d4'); // a quote not closed yet
  const split = build([{ id: 'x', title: 'pull', body: 'request' }]);
  assert.equal(found(split, '"pull request"'), '');
});

test('a minus leaves documents out', () => {
  const ix = build(bodies('red fish', 'blue fish', 'blue-green fish', 'fish green blue'), { stop: true });
  assert.equal(found(ix, 'fish -red'), 'd2 d3 d4');
  assert.equal(found(ix, 'fish -"blue green"'), 'd1 d2 d4');
  assert.equal(found(ix, 'fish -blue-green'), 'd1 d2 d4');
  assert.equal(found(ix, 'fish - red'), 'd1 d2 d3 d4');
  assert.equal(found(ix, 'fish -the -to-be'), 'd1 d2 d3 d4');
  assert.equal(found(ix, '-red'), '');
});

test('hyphenated words are found joined, apart or hyphenated', () => {
  const ix = build(bodies('pre-commit', 'precommit', 'pre commit', 'commit'));
  assert.equal(found(ix, 'precommit'), 'd1 d2');
  assert.equal(found(ix, 'pre-commit'), 'd1 d2 d3 d4');
});

test('the last word can be half typed, until the index knows it', () => {
  const ix = build(bodies('mapping tables', 'map of tables', 'relationship'));
  assert.equal(found(ix, 'relat'), '');
  assert.equal(found(ix, 'relat', true), 'd3');
  assert.equal(found(ix, 'mappi', true), 'd1 d2'); // both are the term "map"
  assert.equal(found(ix, 'relat ', true), '');     // a space ends the word
  assert.equal(found(ix, 'relat tables', true), 'd1 d2');
  assert.equal(found(ix, 'table', true), 'd1 d2');
  assert.equal(ix.search('relat', {}, true)[0].parts[0].term, 'relationship');
});

test('odd queries and odd names find nothing and break nothing', () => {
  const ix = build([{ id: '__proto__', title: 'constructor', body: 'toString' }, { id: 'empty', title: '', body: '' }]);
  for (const q of ['', ' ', '"', '""', '-', '--', '-"', 'zzz', '( ) *', '\\']) assert.deepEqual(ix.search(q, {}, true), []);
  assert.equal(found(ix, 'constructor'), '__proto__');
  assert.deepEqual(new SearchIndex().search('cat'), []);
});

const VOCAB = ['cat', 'cats', 'dog', 'pre-commit', 'plan', 'planned', 'the', 'of', 'query', 'queries', 'λογος', 'café', 'sat', 'mat', 'red', 'pre', 'commit'];
const text = (r: () => number, most: number) => Array.from({ length: Math.floor(r() * most) }, () => VOCAB[Math.floor(r() ** 2 * VOCAB.length)]).join(r() < 0.2 ? '. ' : ' ');
const corpus = (r: () => number) => Array.from({ length: 1 + Math.floor(r() * 12) }, (_, i) => ({ id: `doc${i}`, title: text(r, 5), body: text(r, 40) }));

// The formula again, straight from the text of every document, with no index anywhere.
function bruteForce(docs: Doc[], query: string, opt: { stem: boolean; stop: boolean }, { k1, b, title }: Settings) {
  const read = docs.map(d => [tokens(d.title, opt), tokens(d.body, opt)]);
  const size = (f: number, d: number) => read[d][f].filter(t => !t.joined).length;
  const mean = (f: number) => docs.reduce((n, _, d) => n + size(f, d), 0) / docs.length;
  const scores = new Map<string, number>();
  for (const term of new Set(tokens(query, opt).map(t => t.term))) {
    const having = read.filter(fields => fields.flat().some(t => t.term === term)).length;
    docs.forEach((doc, d) => {
      const weight = [title, 1].reduce((sum, boost, f) => {
        const times = read[d][f].filter(t => t.term === term).length;
        return times ? sum + boost * times / (1 - b + b * Math.max(1, size(f, d)) / (mean(f) || 1)) : sum;
      }, 0);
      if (!read[d].flat().some(t => t.term === term)) return;
      const idf = Math.log((docs.length - having + 0.5) / (having + 0.5) + 1);
      scores.set(doc.id, (scores.get(doc.id) ?? 0) + (weight && idf * weight * (k1 + 1) / (weight + k1)));
    });
  }
  return scores;
}

test('search over random documents agrees with a scorer that has no index', () => {
  let compared = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const r = randomFrom(seed), docs = corpus(r), opt = { stem: r() < 0.7, stop: r() < 0.5 };
    const settings = { k1: r() * 3, b: r(), title: Math.floor(r() * 5) }, query = text(r, 6).replaceAll('. ', ' ');
    const want = bruteForce(docs, query, opt, settings), got = build(docs, opt).search(query, settings);
    assert.deepEqual(got.map(h => h.id).sort(), [...want.keys()].sort(), `seed ${seed}: ${query}`);
    got.forEach((h, i) => {
      near(h.score, want.get(h.id)!);
      near(h.score, h.parts.reduce((n, p) => n + p.score, 0), 0);
      assert.ok(!i || got[i - 1].score >= h.score);
      compared++;
    });
  }
  assert.ok(compared > 1000, `${compared}`);
});

test('removing a document leaves the index as if it had never been added', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const r = randomFrom(seed + 1000), docs = corpus(r), gone = docs.filter(() => r() < 0.4), opt = { stop: r() < 0.5 };
    const ix = build(docs, opt);
    for (const d of gone) assert.equal(ix.remove(d.id), true);
    assert.deepEqual(ix.toJSON(), build(docs.filter(d => !gone.includes(d)), opt).toJSON());
  }
  assert.equal(new SearchIndex().remove('nobody'), false);
});

test('adding a document again replaces it', () => {
  const ix = build(bodies('cat sat'));
  ix.add({ id: 'd1', title: '', body: 'dog' });
  assert.deepEqual(ix.toJSON(), build(bodies('dog')).toJSON());
});

test('to JSON and back, and it goes on working', () => {
  const r = randomFrom(77), docs = corpus(r), ix = build(docs), back = SearchIndex.fromJSON(JSON.parse(JSON.stringify(ix)));
  assert.deepEqual(back.toJSON(), ix.toJSON());
  for (const q of ['cat plan', '"red cat"', 'pre-commit -dog', 'λογος']) assert.deepEqual(back.search(q), ix.search(q));
  assert.deepEqual(back.search('quer', {}, true), ix.search('quer', {}, true));
  for (const d of docs) back.remove(d.id);
  assert.deepEqual(back.toJSON(), new SearchIndex().toJSON());
  assert.throws(() => SearchIndex.fromJSON(JSON.parse('{}')), /not an index/);
});

const opt = { stem: true, stop: true };
test('a snippet picks the stretch with the most different terms and marks them', () => {
  const body = `kiln ${'word '.repeat(60)}the glazes went in\nthe kiln, glazed twice ${'word '.repeat(60)}`;
  const s = snippet(body, [{ term: 'kiln', idf: 2 }, { term: 'glaz', idf: 1 }], opt, 12);
  assert.deepEqual(s.marks.map(([a, b]) => s.text.slice(a, b)), ['glazes', 'kiln', 'glazed']);
  assert.equal(s.text.split(/\s+/).length, 12);
  assert.ok(s.before && s.after);
});

test('a snippet at the ends, of a short text, and with nothing to mark', () => {
  const all = snippet('A pre-commit hook.', [{ term: 'precommit', idf: 1 }, { term: 'commit', idf: 1 }], opt);
  assert.deepEqual(all, { text: 'A pre-commit hook.', marks: [[2, 12]], before: false, after: false });
  assert.deepEqual(snippet('one two three', [], opt, 2), { text: 'one two', marks: [], before: false, after: true });
  assert.deepEqual(snippet('one two kiln', [{ term: 'kiln', idf: 1 }], opt, 2), { text: 'two kiln', marks: [[4, 8]], before: true, after: false });
  assert.deepEqual(snippet('', [], opt), { text: '', marks: [], before: false, after: false });
});

test('the measures', () => {
  const ix = build(bodies('cat', 'cat dog', 'bird'));
  const m = measure(ix, [{ query: 'cat', relevant: ['d2'] }, { query: 'bird', relevant: ['d3'] }, { query: 'fish', relevant: ['d1'] }], 2);
  assert.deepEqual(m.rows.map(r => r.first), [2, 1, 0]);
  near(m.reciprocal, 0.5);
  near(m.precision, 1 / 3);
});
