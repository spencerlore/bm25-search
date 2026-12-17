import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = (p: string) => join(import.meta.dirname, '..', p);
const dir = mkdtempSync(join(tmpdir(), 'bm25-')), index = join(dir, 'index.json');
after(() => rmSync(dir, { recursive: true }));
const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, [here('src/cli.ts'), ...args], { encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, code: r.status };
};

test('index, search and eval over the notes in examples', () => {
  assert.match(run('index', here('examples/notes'), '-o', index).out, /^12 documents, \d+ terms/);
  const s = run('search', index, 'sharpen a chisel', '-n', '1', '--explain');
  assert.equal(s.err, '');
  assert.match(s.out, /^1\. Sharpening chisels and planes  \(sharpening\.md\)/);
  assert.match(s.out, /chisel +chisel +1 /);
  assert.match(run('search', index, 'zebra').out, /^nothing found/);
  const e = run('eval', index, here('examples/queries.json'));
  assert.equal(e.code, 0);
  assert.ok(Number(/mean reciprocal rank ([\d.]+)/.exec(e.out)![1]) > 0.9, e.out);
});

test('titles, folders inside folders, and files that are not text', () => {
  const notes = join(dir, 'notes');
  mkdirSync(join(notes, 'deep'), { recursive: true });
  writeFileSync(join(notes, 'a.md'), '\uFEFFintro\n\n# The Title\r\n\n## Not this\nbody');
  writeFileSync(join(notes, 'deep', 'plain.txt'), '# not a heading here');
  writeFileSync(join(notes, 'b.png'), 'nope');
  assert.match(run('index', notes, '-o', index).out, /^2 documents/);
  assert.match(run('search', index, 'title').out, /1\. The Title  \(a\.md\)/);
  assert.match(run('search', index, 'plain').out, /1\. plain  \(deep\/plain\.txt\)/);
});

test('mistakes are said plainly', () => {
  assert.equal(run().code, 2);
  assert.equal(run('search', index).code, 2);
  for (const args of [['search', 'nowhere.json', 'x'], ['index', dir + '/nothing'], ['search', index, 'x', '--b', '2'], ['search', index, 'x', '-n', 'few'], ['search', here('package.json'), 'x'], ['index', here('src')]]) {
    const r = run(...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /^bm25-search: /);
  }
});
