import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stem, tokens } from '../src/text.ts';

const plain = { stem: false, stop: false };
const words = (text: string, opt = plain) => tokens(text, opt).map(t => `${t.word}@${t.at}`).join(' ');

test('words are letters and digits in any script, in lower case and without accents', () => {
  assert.equal(words('Café, NAÏVE  x2!'), 'cafe@0 naive@1 x2@2');
  assert.equal(words('cafe\u0301'), words('caf\u00e9'));
  assert.equal(words('Λόγος и мир 東京'), 'λογος@0 и@1 мир@2 東京@3');
  assert.equal(words('हिन्दी'), 'हिन्दी@0');
  assert.equal(words(' ... -- '), '');
});

test('apostrophes go, and so does a possessive s', () => {
  assert.equal(words("don't the dog's dogs’"), 'dont@0 the@1 dog@2 dogs@3');
});

test('a hyphenated word is there in parts and joined', () => {
  assert.equal(words('a pre-commit hook'), 'a@0 pre@1 commit@2 precommit@1 hook@3');
  assert.equal(words('valid_from'), 'valid@0 from@1 validfrom@0');
  assert.equal(words('one - two -three'), 'one@0 two@1 three@2');
  const joined = tokens('a pre-commit hook', plain).find(t => t.joined)!;
  assert.equal('a pre-commit hook'.slice(joined.start, joined.end), 'pre-commit');
});

test('stop words go but keep their place', () => {
  assert.equal(words('the state of the art', { stem: false, stop: true }), 'state@1 art@4');
});

test('the stem is the same for the forms of a word', () => {
  for (const group of ['cache caches cached caching', 'query queries', 'plan plans planned planning', 'index indexes indexed indexing', 'fall falls falling',
    'check checks checked checking', 'carry carries carried carrying', 'box boxes boxed', 'pass passes passed passing', 'model models', 'class classes', 'day days']) {
    const stems = new Set(group.split(' ').map(stem));
    assert.equal(stems.size, 1, `${group}: ${[...stems]}`);
  }
});

test('the stem leaves other words alone', () => {
  for (const w of ['string', 'thing', 'red', 'bed', 'need', 'status', 'analysis', 'bus', 'sha256', 'sql', 'λογος', 'run']) assert.equal(stem(w), w);
  for (const [a, b] of [['need', 'ned'], ['king', 'kings '], ['planet', 'plan']]) assert.notEqual(stem(a), stem(b));
});
