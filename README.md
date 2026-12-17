# bm25-search

A small text search engine. It ranks documents with BM25, the formula most keyword search runs on,
and it can show you every number behind a score. When people put search in front of a language
model, this is the keyword half of it. The half that compares meanings is not here.

TypeScript, no dependencies, and the search itself has nothing from Node in it, so it runs in a
browser too.

## Use it

Not on npm. Clone it, then:

```
npm install
npm run build
npm link
```

There are twelve short notes for a made-up workshop in `examples/notes`. Index the folder, then search it:

```
$ bm25-search index examples/notes
12 documents, 355 terms -> index.json

$ bm25-search search index.json "tighten brake cable" --explain
1. Brake pads and cables  (brakes.md)  8.216
   ... tyre. If the lever comes back to the bar, [tighten] the [cable] at the caliper. Squeeze hard ten times afterwards, since a [cable] that slips is better found in the workshop than ...
     word     term     docs    idf     title      body  weight  score
     tighten  tighten     2  1.649         -  1 / 0.96   1.039  1.683
     brake    brak        1  2.159  1 / 1.07  1 / 0.96   3.848  3.621
     cable    cabl        2  1.649  1 / 1.07  2 / 0.96   4.887  2.912

2. When the bike will not shift  (gears.md)  3.926
   Most of the time it is the [cable] and not the gears. [Cables] stretch in their first month, so a new one needs [tightening] once. Turn the barrel adjuster half a turn ...
     word     term     docs    idf  title      body  weight  score
     tighten  tighten     2  1.649      -  1 / 0.99   1.006  1.654
     cable    cabl        2  1.649      -  2 / 0.99   2.012  2.272

2 of 2 found
```

`1 / 0.96` is one time, in a text slightly shorter than average. The scores in the last column add
up to the document's score.

A query can have `"words in this order"` and `-without`. Everything else is any of the words, and
the more and the rarer, the higher.

From code:

```ts
import { SearchIndex, snippet } from 'bm25-search';

const index = new SearchIndex({ stop: true });   // leave out words like "the"
index.add({ id: 'kiln', title: 'Using the kiln', body: '...' });
index.remove('kiln');

const hits = index.search('damp pots', { k1: 1.2, b: 0.75, title: 3 });
index.search('damp po', {}, true);               // the last word is still being typed
index.explain('kiln', 'damp pots');              // { score, parts: [{ term, idf, tf, ... }] }

const file = JSON.stringify(index);
SearchIndex.fromJSON(JSON.parse(file));
```

## The formula

For each word of the query, with `N` documents of which `n` have the word:

```
idf    = ln(1 + (N - n + 0.5) / (n + 0.5))
length = 1 - b + b * (words in this field / average words in this field)
weight = title boost * (times in title / title length) + times in body / body length
score  = idf * weight * (k1 + 1) / (weight + k1)
```

- `idf` makes a rare word worth more than a common one. The `1 +` keeps it above zero for a word that
  is in nearly everything. Without it such a word would count against a document.
- `k1` sets how soon repeating a word stops helping. At 0 once is as good as ten times.
- `b` sets how much a long document is marked down. At 0 length makes no difference.
- The title and the body are added up before the last line and not scored apart, so a word in both
  does not get its first-time bonus twice. With no title this is plain BM25.

## How text becomes terms

- A word is a run of letters and digits in any script. Case and accents go, so `Café` is `cafe`.
- A hyphenated word is kept in parts and joined: `pre-commit` is found by `pre`, `commit`, `precommit`
  and `pre-commit`. The same goes for `valid_from`.
- A light stemmer brings the forms of an English word together with five rules: drop a plural s,
  drop `ed` or `ing`, undo a doubled letter, drop a last `e`, turn a last `y` into `i`. `--no-stem` turns it off.
- `--stop-words` leaves out about sixty common English words. They still hold their place, so
  quoted phrases work across them.

## Is it any good

A search without a measure is a guess. `examples/queries.json` has twelve questions with the notes
I would want back for each, and `eval` scores the index against them:

```
$ bm25-search eval index.json examples/queries.json
query                               first  precision at 3
fix a hole in a tyre                    1  0.33
chain keeps jumping                     1  0.33
tighten a brake cable                   1  0.67
how hot should the first firing be      3  0.33
glazing pots                            1  0.33
why do my stitches loop                 1  0.33
needles for jeans                       1  0.67
sharpen a chisel                        1  0.33
gluing leather                          1  0.33
can I take a tool home                  1  0.33
burned my hand                          1  0.33
locking up at night                     1  0.33

12 queries: mean reciprocal rank 0.944, mean precision at 3 0.389
```

`first` is the place of the first note that was wanted. Most of these have only one right answer,
so 0.33 is the best they can do for precision at 3.

Without the stemmer the mean reciprocal rank drops to 0.792, so that earns its keep. With the title
boost at 0 it goes up to 0.958. Twelve questions over twelve notes is far too few to tune anything
by, and I left the boost alone.

The one it gets wrong is the one to learn from. The note says "goes to 1000 degrees" and never
says "hot". Keyword search cannot know those are about the same thing.

## Tests

`npm test`. Scores are checked against sums done by hand, and then against a second scorer that
has no index and goes through the text every time, over 300 made-up sets of documents. Removing a
document has to leave exactly the index you would have without it.

## Limits

- It finds words, not meanings. No synonyms and no spelling correction.
- The stemmer is for English and it is blunt. It misses `use` and `used`, and `ran`, and it puts
  `evening` with `even`.
- It needs spaces between words. Chinese, Japanese and Thai text comes through as whole runs.
- Everything is in memory, and the text is saved inside the index. It is for hundreds or thousands
  of documents, not millions.
- Phrases have to be within the title or within the body. There is no "near".
- The tests run on the TypeScript directly, which needs Node 22.18 or newer.
