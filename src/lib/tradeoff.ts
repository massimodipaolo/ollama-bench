/**
 * Speed vs quality trade-off (the speed vs quality chart): the models no other model beats on both speed and score
 * (the Pareto frontier), and what each one is the best at. Client-safe.
 */

export interface TradeoffPoint {
  x: number;
  score: number;
}

export type TradeoffRole = 'both' | 'quality' | 'speed' | 'between';

export interface Tradeoff<P extends TradeoffPoint> {
  /** best trade-off models, best score first (so slowest first); `role` says what each is the best at */
  frontier: (P & { role: TradeoffRole })[];
  /** every other model: another one is at least as fast and scores at least as well (and is better at one) */
  others: P[];
}

/**
 * Splits models into the best trade-offs and the rest. Speed is `x`: tokens/s (higher is faster), or a latency
 * (`lowerIsFaster`). A best trade-off model's score is the best of every model at least as fast: 'quality' for the
 * best score overall, 'speed' for the fastest, 'both' when one model is both, 'between' otherwise.
 */
export function tradeoff<P extends TradeoffPoint>(points: P[], lowerIsFaster = false): Tradeoff<P> {
  const faster = (a: P, b: P) => (lowerIsFaster ? a.x < b.x : a.x > b.x);
  const asFast = (a: P, b: P) => (lowerIsFaster ? a.x <= b.x : a.x >= b.x);
  const beats = (q: P, p: P) => asFast(q, p) && q.score >= p.score && (q.score > p.score || faster(q, p));
  const best = points.filter((p) => !points.some((q) => q !== p && beats(q, p)));
  const others = points.filter((p) => !best.includes(p));
  // best score first; among equal scores the faster first
  best.sort((a, b) => b.score - a.score || (faster(a, b) ? -1 : faster(b, a) ? 1 : 0));
  const frontier = best.map((p, i) => ({
    ...p,
    role: (best.length === 1 ? 'both' : i === 0 ? 'quality' : i === best.length - 1 ? 'speed' : 'between') as TradeoffRole,
  }));
  return { frontier, others };
}

/** Axis ticks for a log scale: 1, 2, 5 × 10^k inside [lo, hi] (only the powers of ten when that is too many). */
export function logTicks(lo: number, hi: number): number[] {
  const ticks: number[] = [];
  for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++)
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** k;
      if (v >= lo && v <= hi) ticks.push(Number(v.toPrecision(1)));
    }
  return ticks.length > 9 ? ticks.filter((v) => Number.isInteger(Math.log10(v))) : ticks;
}
