#!/usr/bin/env node
// bm25-search index | search | eval
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULTS, SearchIndex } from './search.ts';
import type { Doc, Hit } from './search.ts';
import { measure } from './measure.ts';
import type { Judged } from './measure.ts';
import { snippet } from './snippet.ts';

const USAGE = `usage:
  bm25-search index <folder> [-o index.json] [--no-stem] [--stop-words]
  bm25-search search <index.json> "query" [-n 5] [--explain]
  bm25-search eval <index.json> <queries.json> [-k 3]

  search and eval also take --k1 ${DEFAULTS.k1}, --b ${DEFAULTS.b} and --title ${DEFAULTS.title}
  in a query: "these words in this order", -without`;

function readJson(path: string) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new Error(`cannot read ${path}: ${(e as Error).message}`); }
}

// A Markdown file is titled by its first heading, and anything else by its file name.
function readDoc(folder: string, file: string): Doc {
  const text = readFileSync(join(folder, file), 'utf8').replace(/^\uFEFF/, ''), id = file.replaceAll('\\', '/');
  const heading = /\.md$/i.test(file) && /^# +(.+)$/m.exec(text);
  if (!heading) return { id, title: basename(id).replace(/\.\w+$/, ''), body: text.trim() };
  return { id, title: heading[1].trim(), body: (text.slice(0, heading.index) + text.slice(heading.index + heading[0].length)).trim() };
}

function show(index: SearchIndex, hit: Hit, rank: number, explain: boolean) {
  const { doc } = index.docs.get(hit.id)!, s = snippet(doc.body, hit.parts, index.options);
  let text = '', at = 0;
  for (const [a, b] of s.marks) { text += `${s.text.slice(at, a)}[${s.text.slice(a, b)}]`; at = b; }
  console.log(`${rank}. ${doc.title}  (${hit.id})  ${hit.score.toFixed(3)}`);
  console.log(`   ${s.before ? '... ' : ''}${(text + s.text.slice(at)).replace(/\s+/g, ' ')}${s.after ? ' ...' : ''}`);
  if (explain) {
    const rows = [['word', 'term', 'docs', 'idf', 'title', 'body', 'weight', 'score'], ...hit.parts.map(p => [
      p.word, p.term, String(p.docs), p.idf.toFixed(3), ...([0, 1] as const).map(f => (p.tf[f] ? `${p.tf[f]} / ${p.length[f].toFixed(2)}` : '-')),
      p.weight.toFixed(3), p.score.toFixed(3)])];
    const wide = rows[0].map((_, c) => Math.max(...rows.map(r => r[c].length)));
    for (const r of rows) console.log(`     ${r.map((cell, c) => (c < 2 ? cell.padEnd(wide[c]) : cell.padStart(wide[c]))).join('  ')}`);
  }
  console.log();
}

try {
  const { values: opt, positionals: [command, path, query, ...rest] } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o', default: 'index.json' }, 'no-stem': { type: 'boolean', default: false }, 'stop-words': { type: 'boolean', default: false },
      n: { type: 'string', short: 'n', default: '5' }, explain: { type: 'boolean', default: false }, k: { type: 'string', short: 'k', default: '3' },
      k1: { type: 'string', default: String(DEFAULTS.k1) }, b: { type: 'string', default: String(DEFAULTS.b) }, title: { type: 'string', default: String(DEFAULTS.title) },
      help: { type: 'boolean', short: 'h', default: false }
    }
  });
  const number = (name: 'n' | 'k' | 'k1' | 'b' | 'title', least: number, most = Infinity) => {
    const v = Number(opt[name]);
    if (!(opt[name].trim() && v >= least && v <= most)) throw new Error(`--${name} has to be a number from ${least}${most < Infinity ? ` to ${most}` : ' up'}`);
    return v;
  };
  const settings = { k1: number('k1', 0), b: number('b', 0, 1), title: number('title', 0) };

  if (opt.help) console.log(USAGE);
  else if (command === 'index' && path && query === undefined) {
    const index = new SearchIndex({ stem: !opt['no-stem'], stop: opt['stop-words'] });
    const files = (readdirSync(path, { recursive: true }) as string[]).filter(f => /\.(md|txt)$/i.test(f)).sort();
    if (!files.length) throw new Error(`no .md or .txt files in ${path}`);
    for (const f of files) index.add(readDoc(path, f));
    writeFileSync(opt.out, JSON.stringify(index));
    console.log(`${index.docs.size} documents, ${index.terms.size} terms -> ${opt.out}`);
  } else if (command === 'search' && path && query !== undefined && !rest.length) {
    const index = SearchIndex.fromJSON(readJson(path)), hits = index.search(query, settings), n = number('n', 1);
    hits.slice(0, n).forEach((h, i) => show(index, h, i + 1, opt.explain));
    console.log(hits.length ? `${Math.min(n, hits.length)} of ${hits.length} found` : 'nothing found');
  } else if (command === 'eval' && path && query !== undefined && !rest.length) {
    const index = SearchIndex.fromJSON(readJson(path)), judged: Judged[] = readJson(query), k = number('k', 1);
    for (const j of judged) {
      for (const id of j.relevant) if (!index.docs.has(id)) throw new Error(`"${j.query}" expects ${id}, which is not in the index`);
    }
    const m = measure(index, judged, k, settings), wide = Math.max(5, ...m.rows.map(r => r.query.length));
    console.log(`${'query'.padEnd(wide)}  first  precision at ${k}`);
    for (const r of m.rows) console.log(`${r.query.padEnd(wide)}  ${String(r.first || '-').padStart(5)}  ${r.precision.toFixed(2)}`);
    console.log(`\n${m.rows.length} queries: mean reciprocal rank ${m.reciprocal.toFixed(3)}, mean precision at ${k} ${m.precision.toFixed(3)}`);
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (e) {
  console.error(`bm25-search: ${(e as Error).message}`);
  process.exitCode = 1;
}
