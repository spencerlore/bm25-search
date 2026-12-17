import type { SearchIndex, Settings } from './search.ts';

export interface Judged { query: string; relevant: string[] } // the ids a person would want to see
export interface Measured {
  rows: { query: string; first: number; precision: number }[]; // first is 0 when nothing relevant came up
  precision: number; // the share of the first k places that hold something relevant
  reciprocal: number; // 1 for a relevant first result, 1/2 for a second, and 0 for none, on average
}

export function measure(index: SearchIndex, judged: Judged[], k: number, settings: Partial<Settings> = {}): Measured {
  const rows = judged.map(({ query, relevant }) => {
    const ids = index.search(query, settings).map(h => h.id);
    return {
      query, first: ids.findIndex(id => relevant.includes(id)) + 1,
      precision: ids.slice(0, k).filter(id => relevant.includes(id)).length / k
    };
  });
  const mean = (of: (r: (typeof rows)[0]) => number) => rows.reduce((n, r) => n + of(r), 0) / (rows.length || 1);
  return { rows, precision: mean(r => r.precision), reciprocal: mean(r => (r.first ? 1 / r.first : 0)) };
}
